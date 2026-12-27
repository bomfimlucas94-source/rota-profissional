// Minha Rota · localização da casa do paciente.
// enviar (motorista): GPS do celular na casa do paciente + referência (precisão até ±100 m; terceirizado com GPS ruim usa o Traccar); grava paciente, visita e rota para a Central conferir.
// aplicar (Logística): troca o pin da visita no SimpliRoute (e das próximas visitas do paciente) e guarda a localização confirmada.
// pin (Logística): aplica a localização já confirmada do paciente numa visita nova (alerta do Roteador).
// auto (cron, de hora em hora): correção permanente. Toda visita nova de paciente com localização confirmada,
//   de hoje até 10 dias à frente, recebe o pin confirmado se estiver a mais de 30 m dele. Responde só contagens.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SR = "https://api.simpliroute.com";

async function rpc(fn: string, args: unknown, key = SRV) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
let TK = "";
async function tok() { if (!TK) { const t = await rpc("srv_sr_tokens", {}); TK = t?.conta || ""; if (!TK) throw new Error("Integração com o SimpliRoute não configurada."); } return TK; }
async function sr(metodo: string, path: string, corpo?: unknown) {
  const r = await fetch(SR + path, { method: metodo, headers: { Authorization: "Token " + (await tok()), "Content-Type": "application/json" }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  const txt = await r.text();
  let j: any = null; try { j = txt ? JSON.parse(txt) : null; } catch { j = null; }
  if (!r.ok) throw new Error("SimpliRoute " + r.status);
  return j;
}
const c6 = (x: number) => (Math.round(x * 1e6) / 1e6).toFixed(6);
function dist(a: number, b: number, c: number, d: number) {
  const R = 6371000, r = (x: number) => x * Math.PI / 180, dl = r(c - a), dg = r(d - b);
  const h = Math.sin(dl / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(dg / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}
const nz = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/^\s*paciente\s*:\s*/, "").replace(/\s+/g, " ").trim();
const hojeSP = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const somaDia = (d: string, n: number) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
async function visitasDia(dia: string) {
  let vs: any[] = [], next: string | null = `/v1/routes/visits/paginated/?planned_date=${dia}&page_size=500`;
  for (let i = 0; next && i < 20; i++) {
    const p: any = await sr("GET", /^https?:/.test(next) ? (() => { const u = new URL(next!); return u.pathname + u.search; })() : next);
    vs = vs.concat(p.results || []); next = p.next;
  }
  return vs;
}
async function trocaPin(id: number, lat: number, lng: number) {
  await sr("PATCH", `/v1/routes/visits/${id}/`, { latitude: c6(lat), longitude: c6(lng) });
}
const FEITA = ["completed", "failed", "partial"];

async function auto() {
  const ls: any[] = (await rpc("srv_loc_todos", {})) || [];
  if (!ls.length) return { ok: true, pacientes: 0, corrigidas: 0 };
  const mapa = new Map<string, any>(); ls.forEach((l) => mapa.set(nz(l.paciente), l));
  const ini = hojeSP(); let corr = 0, falhas = 0; const porPac = new Map<string, number>();
  for (let i = 0; i <= 10; i++) {
    const vs = await visitasDia(somaDia(ini, i)).catch(() => []);
    for (const v of vs) {
      if (FEITA.includes(v.status)) continue;
      const l = mapa.get(nz(v.title)); if (!l) continue;
      if (v.latitude && v.longitude && dist(+v.latitude, +v.longitude, l.lat, l.lng) <= 30) continue;
      try { await trocaPin(+v.id, l.lat, l.lng); corr++; porPac.set(l.paciente, (porPac.get(l.paciente) || 0) + 1); } catch { falhas++; }
    }
  }
  for (const [p, n] of porPac) await rpc("srv_loc_auto_marca", { p_paciente: p, p_n: n });
  return { ok: true, pacientes: ls.length, corrigidas: corr, falhas };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const b = await req.json().catch(() => ({}));

    if (b.acao === "auto") return out(await auto());

    if (b.acao === "enviar") {
      const me = await rpc("srv_mot", { p_token: b.token });
      if (!me?.id) return out({ ok: false, erro: "sessao" });
      if (me.leitura) return out({ ok: false, erro: "Visualização da Logística: aqui só dá para ver." });
      let lat = +b.lat, lng = +b.lng, prec = b.prec != null ? Math.round(+b.prec) : null;
      if (!isFinite(lat) || !isFinite(lng) || !lat || !lng) return out({ ok: false, erro: "Não consegui a sua localização. Ligue o GPS e tente de novo." });
      // GPS do navegador impreciso (ex.: "localização aproximada"): terceirizado usa a posição precisa do Traccar do mesmo minuto
      if ((prec == null || prec > 50) && me.tipo === "terceiro") {
        const t = await rpc("srv_gps_recente", { p_mot: me.id, p_seg: 120 });
        if (t?.lat != null) { lat = +t.lat; lng = +t.lng; prec = t.prec != null ? +t.prec : 5; }
      }
      if (prec == null || prec > 100) return out({ ok: false, erro: "O GPS do celular está impreciso (± " + (prec ?? "?") + " m). Ative a localização precisa e envie de novo, de frente para a casa." });
      const v = await sr("GET", `/v1/routes/visits/${+b.visita}/`);
      if (!v || +v.driver !== +me.sr_id) return out({ ok: false, erro: "Visita não encontrada na sua rota." });
      const la = v.latitude != null ? +v.latitude : null, lo = v.longitude != null ? +v.longitude : null;
      const r = await rpc("srv_loc_salvar", { p: {
        motorista_id: me.id, motorista: me.nome, data: v.planned_date || hojeSP(), sr_visit_id: v.id, sr_route_id: v.route ? String(v.route) : null,
        paciente: String(v.title || "").trim(), ref: String(v.reference || ""), endereco: v.address || "", tipo_visita: v.visit_type || "",
        profissional: (String(v.notes || "").split("|")[1] || "").trim(), placa: me.turno?.placa || me.placa || "",
        lat_sr: la, lng_sr: lo, lat, lng, prec, dist_m: la != null && lo != null ? dist(la, lo, lat, lng) : null, nota: String(b.nota || "").slice(0, 300),
      } });
      if (!r?.ok) return out({ ok: false, erro: "Não consegui guardar a localização. Tente de novo." });
      await rpc("srv_int_log", { p_mot: me.id, p_acao: "localizacao_enviada", p_ok: true, p_det: JSON.stringify({ visita: v.id, envio: r.id }) });
      return out({ ok: true, id: r.id });
    }

    // Central: só a Logística
    const ck = await rpc("eq_check", { p_token: b.token }, ANON);
    if (!ck?.ok) return out({ ok: false, erro: "sessao" });
    if (ck.perfil !== "logistica") return out({ ok: false, erro: "Só a Logística corrige localizações." });

    if (b.acao === "aplicar") {
      const e = await rpc("srv_loc_get", { p_id: +b.id });
      if (!e) return out({ ok: false, erro: "Envio não encontrado." });
      if (e.status !== "pendente") return out({ ok: false, erro: "Este envio já foi tratado." });
      const feitas: number[] = [], falhas: number[] = [];
      try { await trocaPin(+e.sr_visit_id, e.lat, e.lng); feitas.push(+e.sr_visit_id); } catch { falhas.push(+e.sr_visit_id); }
      if (b.proximas) {
        const ini = hojeSP(), alvo = nz(e.paciente);
        for (let i = 0; i <= 14; i++) {
          const vs = await visitasDia(somaDia(ini, i)).catch(() => []);
          for (const v of vs) {
            if (+v.id === +e.sr_visit_id || FEITA.includes(v.status)) continue;
            if (nz(v.title) !== alvo) continue;
            if (v.latitude && dist(+v.latitude, +v.longitude, e.lat, e.lng) < 30) continue;
            try { await trocaPin(+v.id, e.lat, e.lng); feitas.push(+v.id); } catch { falhas.push(+v.id); }
          }
        }
      }
      await rpc("srv_loc_fechar", { p_id: e.id, p_status: "aplicada", p_por: ck.nome, p_n: feitas.length, p_obs: String(b.obs || "") });
      return out({ ok: true, corrigidas: feitas.length, falhas: falhas.length });
    }

    if (b.acao === "pin") {
      const l = await rpc("srv_loc_paciente", { p_nome: String(b.paciente || "") });
      if (!l) return out({ ok: false, erro: "Este paciente não tem localização confirmada." });
      await trocaPin(+b.visita, l.lat, l.lng);
      return out({ ok: true });
    }
    return out({ ok: false, erro: "Ação desconhecida." });
  } catch (e) {
    return out({ ok: false, erro: (e as Error).message || "Erro inesperado." });
  }
});
