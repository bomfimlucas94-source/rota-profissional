// Central → Roteador: ver e ajustar o endereço e o pin de uma visita no SimpliRoute.
// Só responde a quem tem sessão válida da Central (eq_check). O token do SimpliRoute fica no cofre do banco (sr_token_servico) e só é lido aqui.
// acoes: "ver" (endereço atual da visita), "buscar" (procura um endereço e devolve até 5 pontos), "salvar" (grava endereço e coordenadas na visita).
const SR = "https://api.simpliroute.com";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function rpc(fn: string, args: unknown, key: string) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
const noBR = (la: number, lo: number) => isFinite(la) && isFinite(lo) && la > -34 && la < 6 && lo > -74 && lo < -34;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    const { token, acao } = body;
    if (!token || !acao) return out({ ok: false, erro: "Pedido inválido." });
    const ck = await rpc("eq_check", { p_token: token }, ANON);
    if (!ck?.ok) return out({ ok: false, erro: "sessao" });

    if (acao === "buscar") {
      const q = String(body.q || "").trim().replace(/\s+/g, " ").slice(0, 200);
      if (q.length < 4) return out({ ok: false, erro: "Digite o endereço com rua e número." });
      const semNum = q.replace(/\b(n[ºo°.]?\s*)?\d+[a-zA-Z]?\b/gi, " ").replace(/\s+/g, " ").trim();
      const comCid = (t: string) => (/rio de janeiro|niter|duque de caxias|nova igua|s[aã]o gon[cç]alo/i.test(t) ? t : t + ", Rio de Janeiro, RJ");
      const vars: { t: string; aprox: boolean }[] = [{ t: comCid(q), aprox: false }, { t: q, aprox: false }];
      if (semNum.length >= 4 && semNum !== q) vars.push({ t: comCid(semNum), aprox: true });
      const dbg: string[] = [];
      const vistos = new Set<string>();
      const res: { txt: string; lat: number; lng: number; aprox: boolean }[] = [];
      const add = (txt: string, lat: number, lng: number, aprox: boolean) => {
        if (!noBR(lat, lng)) return;
        const k = lat.toFixed(4) + "," + lng.toFixed(4);
        if (vistos.has(k)) return;
        vistos.add(k);
        res.push({ txt: txt.slice(0, 160), lat, lng, aprox });
      };
      for (const v of vars) {
        if (res.length >= 5) break;
        try {
          const u = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=br&viewbox=-43.8,-22.7,-42.9,-23.1&q=" + encodeURIComponent(v.t);
          const r = await fetch(u, { headers: { "User-Agent": "SolarCuidados-CentralMinhaRota/1.0 (logistica@solarcuidados.log.br)", "Accept-Language": "pt-BR" } });
          if (r.ok) { const j = await r.json(); (Array.isArray(j) ? j : []).forEach((x: any) => add(String(x.display_name || ""), +x.lat, +x.lon, v.aprox)); dbg.push("N" + r.status + ":" + (Array.isArray(j) ? j.length : 0)); } else dbg.push("N" + r.status);
        } catch (_) { dbg.push("N:falhou"); }
        if (res.length >= 5) break;
        try {
          const u = "https://photon.komoot.io/api/?limit=5&lat=-22.93&lon=-43.3&q=" + encodeURIComponent(v.t);
          const r = await fetch(u, { headers: { "User-Agent": "SolarCuidados-CentralMinhaRota/1.0" } });
          if (r.ok) {
            const j = await r.json();
            (j?.features || []).forEach((f: any) => {
              const p = f.properties || {}, c = f.geometry?.coordinates || [];
              if (p.countrycode && String(p.countrycode).toUpperCase() !== "BR") return;
              add([p.name, p.housenumber, p.street, p.district || p.suburb, p.city].filter(Boolean).join(", "), +c[1], +c[0], v.aprox);
            });
            dbg.push("P" + r.status + ":" + (j?.features?.length || 0));
          } else dbg.push("P" + r.status);
        } catch (_) { dbg.push("P:falhou"); }
      }
      return out({ ok: true, res: res.slice(0, 6), dbg: dbg.join(" ") });
    }

    // acao "duracoes": lê os últimos N dias de visitas no SimpliRoute, calcula a mediana (baixa - chegada) por paciente e grava em app_rota.duracoes.
    if (acao === "duracoes") {
      const tk1 = await rpc("sr_token_servico", {}, SRV);
      if (!tk1) return out({ ok: false, erro: "Não consegui acessar o SimpliRoute." });
      const H1 = { Authorization: "Token " + tk1, "Content-Type": "application/json" };
      const dias = Math.max(7, Math.min(90, Number(body.dias) || 45));
      const lista: string[] = [];
      for (let i = 1; i <= dias; i++) lista.push(new Date(Date.now() - i * 86400000 - 3 * 3600000).toISOString().slice(0, 10));
      const porTit = new Map<string, number[]>();
      let lidas = 0, usadas = 0;
      const dia = async (d: string) => {
        let next: string | null = `/v1/routes/visits/paginated/?planned_date=${d}&page_size=500`;
        for (let i = 0; next && i < 6; i++) {
          const r = await fetch(SR + next, { headers: H1 });
          if (!r.ok) return;
          const p: any = await r.json();
          for (const v of p.results || []) {
            lidas++;
            if (!v.checkin_time || !v.checkout_time) continue;
            const m = (new Date(v.checkout_time).getTime() - new Date(v.checkin_time).getTime()) / 60000;
            if (!(m >= 3 && m <= 180)) continue;
            const t = String(v.title || "").trim();
            if (!t) continue;
            usadas++;
            const a = porTit.get(t) || []; a.push(m); porTit.set(t, a);
          }
          next = p.next ? (() => { const u = new URL(p.next); return u.pathname + u.search; })() : null;
        }
      };
      for (let i = 0; i < lista.length; i += 6) await Promise.all(lista.slice(i, i + 6).map((d) => dia(d).catch(() => {})));
      const itens = [...porTit.entries()].filter(([, a]) => a.length >= 2).map(([t, a]) => {
        a.sort((x, y) => x - y);
        const med = a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
        return { titulo: t, med: Math.round(med * 10) / 10, n: a.length };
      });
      const g = await rpc("eq_duracoes_gravar", { p_token: token, p_itens: itens }, ANON);
      return out({ ok: true, dias, lidas, usadas, pacientes: itens.length, gravado: g });
    }

    // acao "origens": só leitura. Devolve nomes e pontos de partida (centros de distribuição) de veículos, motoristas e rotas do SimpliRoute.
    if (acao === "origens") {
      const tk0 = await rpc("sr_token_servico", {}, SRV);
      if (!tk0) return out({ ok: false, erro: "Não consegui acessar o SimpliRoute." });
      const H0 = { Authorization: "Token " + tk0, "Content-Type": "application/json" };
      const dia = String(body.data || new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }));
      const pega = async (c: string) => { try { const r = await fetch(SR + c, { headers: H0 }); if (!r.ok) return { erro: r.status }; const j = await r.json(); return Array.isArray(j) ? j : (j?.results || j); } catch (e) { return { erro: String(e) }; } };
      const enxuga = (o: any) => { const x: any = {}; for (const k of Object.keys(o || {})) if (/name|^id$|_id$|location|address|lat|lng|lon|depot|origin|start|warehouse|center|skill/i.test(k)) x[k] = o[k]; return x; };
      const lista = (v: any) => Array.isArray(v) ? v.slice(0, 80).map(enxuga) : v;
      const [veic, veicPlano, mot, rotas, depos, whs] = await Promise.all([
        pega("/v1/routes/vehicles/"), pega(`/v1/plans/${dia}/vehicles/`), pega("/v1/accounts/drivers/"), pega(`/v1/routes/routes/?planned_date=${dia}`),
        pega("/v1/routes/depots/"), pega("/v1/routes/warehouses/"),
      ]);
      return out({ ok: true, veiculos: lista(veic), veiculos_plano: lista(veicPlano), motoristas: lista(mot), rotas: lista(rotas), depots: lista(depos), warehouses: lista(whs) });
    }

    const id = Number(body.visita);
    if (!Number.isInteger(id) || id <= 0) return out({ ok: false, erro: "Pedido inválido." });
    const tk = await rpc("sr_token_servico", {}, SRV);
    if (!tk) return out({ ok: false, erro: "Não consegui acessar o SimpliRoute." });
    const H = { Authorization: "Token " + tk, "Content-Type": "application/json" };

    if (acao === "ver") {
      const r = await fetch(`${SR}/v1/routes/visits/${id}/`, { headers: H });
      if (!r.ok) return out({ ok: false, erro: "SimpliRoute respondeu " + r.status });
      const v = await r.json();
      return out({ ok: true, endereco: String(v.address || ""), lat: v.latitude != null ? +v.latitude : null, lng: v.longitude != null ? +v.longitude : null, titulo: String(v.title || "") });
    }

    if (acao === "salvar") {
      const lat = Number(body.lat), lng = Number(body.lng), end = String(body.endereco || "").trim().slice(0, 200);
      if (!noBR(lat, lng)) return out({ ok: false, erro: "Coordenadas inválidas." });
      const dados: Record<string, string> = { latitude: lat.toFixed(6), longitude: lng.toFixed(6) };
      if (end) dados.address = end;
      const r = await fetch(`${SR}/v1/routes/visits/${id}/`, { method: "PATCH", headers: H, body: JSON.stringify(dados) });
      if (!r.ok) return out({ ok: false, erro: "O SimpliRoute não aceitou a alteração (" + r.status + ")." });
      return out({ ok: true });
    }
    return out({ ok: false, erro: "Pedido inválido." });
  } catch (e) {
    return out({ ok: false, erro: "Erro: " + (e as Error).message });
  }
});
