// Central → "Planejar o dia": monta o plano de rotas a partir das visitas do SimpliRoute fora de rota (todas as do dia).
// carregar: visitas sem rota da data, todos os carros, habilidades, motoristas e rotas que já existem.
// otimizar: otimizador do SimpliRoute com a habilidade escolhida para cada carro: cada visita só entra no carro com a mesma habilidade.
// criar: grava a habilidade escolhida nos carros e cria o plano no SimpliRoute (como o roteirizador dele: cópias das visitas nas rotas).
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SR = "https://api.simpliroute.com", OPT = "https://optimizator.simpliroute.com";

async function rpc(fn: string, args: unknown, key = SRV) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
let TK = "";
async function tok() { if (!TK) { const t = await rpc("srv_sr_tokens", {}); TK = t?.conta || ""; if (!TK) throw new Error("Integração com o SimpliRoute não configurada."); } return TK; }
async function sr(metodo: string, path: string, corpo?: unknown) {
  const r = await fetch(/^https?:/.test(path) ? path : SR + path, { method: metodo, headers: { Authorization: "Token " + (await tok()), "Content-Type": "application/json" }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  const txt = await r.text();
  let j: any = null; try { j = txt ? JSON.parse(txt) : null; } catch { j = null; }
  if (!r.ok) throw new Error("SimpliRoute " + r.status + (txt ? ": " + txt.slice(0, 300) : ""));
  return j;
}
const arr = (x: any) => (Array.isArray(x) ? x : x?.results || []);
const hm = (t: unknown) => { const m = String(t ?? "").match(/(\d{1,2}):(\d{2})/); return m ? m[1].padStart(2, "0") + ":" + m[2] : ""; };
const min = (t: unknown) => { const m = String(t ?? "").match(/(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : null; };
const semCod = (s: string) => String(s || "").replace(/^\s*\d+\s*\|\s*/, "").trim();
const nz = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const LIXO = /\b(apt|apto|ap|bloco|bl|casa|lt|lote|fundos|interfone|entrada|condom|sala|loja|cobertura|port[aã]o|qd|quadra|rua|avenida|av|estrada|travessa)\b/i;
const bairro = (a: string) => {
  const p = String(a || "").split(" - ").map((s) => s.replace(/^[-\s]+|[-\s]+$/g, "")).filter(Boolean);
  for (let i = p.length - 1; i > 0; i--) if (/^[A-Z]{2}\b/.test(p[i])) { const b = p[i - 1].split(",")[0].trim(); if (b && !LIXO.test(b) && !/\d/.test(b)) return b; }
  for (let i = 1; i < p.length; i++) { const b = p[i].split(",")[0].trim(); if (b && !LIXO.test(b) && !/\d/.test(b)) return b; }
  return "";
};

async function visitasDia(dia: string) {
  let vs: any[] = [], next: string | null = `/v1/routes/visits/paginated/?planned_date=${dia}&page_size=500`;
  for (let i = 0; next && i < 20; i++) {
    const p: any = await sr("GET", /^https?:/.test(next) ? (() => { const u = new URL(next!); return u.pathname + u.search; })() : next);
    vs = vs.concat(p.results || []); next = p.next;
  }
  return vs;
}
async function skills() { const m = new Map<number, string>(); arr(await sr("GET", "/v1/routes/skills/")).forEach((k: any) => m.set(+k.id, String(k.skill || ""))); return m; }
async function veiculos() { return arr(await sr("GET", "/v1/routes/vehicles/")).filter((v: any) => v.status === "active" && !v.deleted); }
// local de saída e volta do carro com a habilidade escolhida: casa do profissional (se cadastrada) ou o do carro
const locais = (v: any, sks: number[], base: any) => {
  const casa = sks.map((s) => base?.[s]).find((c: any) => c?.lat && c?.lng);
  if (casa) return { ini: { end: casa.endereco || "", lat: +casa.lat, lng: +casa.lng }, fim: { end: casa.endereco || "", lat: +casa.lat, lng: +casa.lng } };
  return { ini: { end: v.location_start_address || "", lat: +v.location_start_latitude, lng: +v.location_start_longitude },
    fim: { end: v.location_end_address || v.location_start_address || "", lat: +(v.location_end_latitude || v.location_start_latitude), lng: +(v.location_end_longitude || v.location_start_longitude) } };
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const b = await req.json().catch(() => ({}));
    const ck = await rpc("eq_check", { p_token: b.token }, ANON);
    if (!ck?.ok) return out({ ok: false, erro: "sessao" });
    if (ck.perfil !== "logistica") return out({ ok: false, erro: "Só a Logística monta o plano de rotas." });
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(b.data || "")) ? b.data : "";
    if (!dia) return out({ ok: false, erro: "Escolha o dia." });

    if (b.acao === "carregar") {
      const [vs, sk, ves, base, drv, rts] = await Promise.all([visitasDia(dia), skills(), veiculos(), rpc("srv_prof_base", {}),
        sr("GET", "/v1/accounts/drivers/").catch(() => []), sr("GET", `/v1/routes/routes/?planned_date=${dia}`).catch(() => [])]);
      const naRota = vs.filter((v) => v.route);
      const chave = (v: any) => (String(v.reference || "") || "") + "|" + nz(v.title);
      const jaRot = new Set(naRota.map(chave));
      const sem = (v: any) => hm(v.window_start) === "00:00" && ["23:59", "00:00"].includes(hm(v.window_end));
      const fila = vs.filter((v) => !v.route).map((v) => ({
        id: v.id, titulo: String(v.title || "").trim(), endereco: v.address || "", bairro: bairro(v.address), lat: +v.latitude, lng: +v.longitude,
        de: sem(v) ? "" : hm(v.window_start), ate: sem(v) ? "" : hm(v.window_end),
        duracao: min(v.duration) ?? 30, ref: String(v.reference || ""), tipo: v.visit_type || "",
        skills: (v.skills_required || []).map((x: any) => +x), ja: jaRot.has(chave(v)),
      }));
      const habilidades = [...sk.entries()].map(([id, nome]) => ({ id, nome: semCod(nome), base: (base || {})[id] || null }))
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      const rotaDe = new Map<string, number>(); arr(rts).forEach((r: any) => { if (r.vehicle) rotaDe.set(String(r.vehicle), (rotaDe.get(String(r.vehicle)) || 0) + 1); });
      const carros = ves.map((v: any) => ({
        id: v.id, nome: v.name, grupo: v.reference_id || "", skills: (v.skills || []).map((x: any) => +x),
        inicio: { endereco: v.location_start_address, lat: +v.location_start_latitude, lng: +v.location_start_longitude },
        fim: { endereco: v.location_end_address || v.location_start_address, lat: +(v.location_end_latitude || v.location_start_latitude), lng: +(v.location_end_longitude || v.location_start_longitude) },
        turno: [hm(v.shift_start), hm(v.shift_end)], motorista: v.default_driver || null, rotas_no_dia: rotaDe.get(String(v.id)) || 0,
      })).sort((a: any, b: any) => String(a.nome).localeCompare(String(b.nome), "pt-BR", { numeric: true }));
      const motoristas = arr(drv).filter((d: any) => d.is_driver && d.status === "active").map((d: any) => ({ id: d.id, nome: d.name })).sort((a: any, b: any) => a.nome.localeCompare(b.nome, "pt-BR"));
      return out({ ok: true, dia, visitas: fila, em_rota: naRota.length, habilidades, carros, motoristas });
    }

    if (b.acao === "otimizar") {
      const ids = new Set((b.visitas || []).map((x: any) => String(x)));
      const [vs, ves, base] = await Promise.all([visitasDia(dia), veiculos(), rpc("srv_prof_base", {})]);
      const fila = vs.filter((v) => !v.route && ids.has(String(v.id)));
      const escolhidos = (b.carros || []) as any[];
      const vmap = new Map(ves.map((v: any) => [String(v.id), v]));
      const vehicles = escolhidos.map((c: any) => {
        const v: any = vmap.get(String(c.id)); if (!v) return null;
        const sks = (Array.isArray(c.skills) ? c.skills : (v.skills || [])).map((x: any) => +x).filter(Boolean);
        const lo = locais(v, sks, base);
        return { ident: String(v.id), location_start: { ident: "ini_" + v.id, lat: lo.ini.lat, lon: lo.ini.lng },
          location_end: { ident: "fim_" + v.id, lat: lo.fim.lat, lon: lo.fim.lng },
          shift_start: hm(c.inicio) || "07:30", shift_end: hm(c.fim) || "18:00", capacity: 100000, skills: sks.map((x: number) => String(x)),
          ...(c.max ? { max_visit: +c.max } : {}) };
      }).filter(Boolean);
      if (!vehicles.length) return out({ ok: false, erro: "Escolha ao menos um carro." });
      if (!fila.length) return out({ ok: false, erro: "Nenhuma visita escolhida está fora de rota." });
      const nodes = fila.map((v) => {
        const de = hm(v.window_start), ate = hm(v.window_end), sem = de === "00:00" && ["23:59", "00:00"].includes(ate);
        return { ident: String(v.id), lat: +v.latitude, lon: +v.longitude, duration: min(v.duration) ?? 30, load: 0,
          ...(sem || !de ? {} : { window_start: de }), ...(sem || !ate ? {} : { window_end: ate }),
          ...((v.skills_required || []).length ? { skills_required: (v.skills_required || []).map((x: any) => +x) } : {}) };
      });
      const corpo = { vehicles, nodes, balance: !!b.equilibrar, all_vehicles: false, join: false, open_ended: false, single_tour: true, fmv: 2.0 };
      const r = await fetch(OPT + "/vrp/optimize/sync", { method: "POST", headers: { Authorization: "Token " + (await tok()), "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
      if (!r.ok) return out({ ok: false, erro: "O otimizador do SimpliRoute não respondeu (" + r.status + "). Tente de novo." });
      const j = await r.json();
      const rotas = (j.vehicles || []).map((vh: any) => {
        const ns = (vh.tours?.[0]?.nodes || []).sort((a: any, b: any) => a.order - b.order);
        const vis = ns.filter((n: any) => !/^(ini|fim)_/.test(String(n.ident))).map((n: any) => ({ id: +n.ident, chegada: hm(n.arrival), saida: hm(n.departure) }));
        const c = escolhidos.find((x: any) => String(x.id) === String(vh.ident)) || {};
        const v: any = vmap.get(String(vh.ident)) || {};
        const sks = (Array.isArray(c.skills) ? c.skills : (v.skills || [])).map((x: any) => +x).filter(Boolean);
        const lo = locais(v, sks, base);
        return { carro: +vh.ident, skills: sks, ini: lo.ini, fim: lo.fim, saida: hm(ns[0]?.departure), volta: hm(ns[ns.length - 1]?.arrival), visitas: vis };
      }).filter((x: any) => x.visitas.length);
      const fora = [...(j.unattendedClientsNodes || []), ...(j.filteredClientsNodes || [])].map((n: any) => +(n.ident ?? n));
      return out({ ok: true, rotas, sem_encaixe: fora });
    }

    if (b.acao === "criar") {
      const rotas = (b.rotas || []) as any[];
      if (!rotas.length) return out({ ok: false, erro: "Nada para criar. Roteirize antes." });
      const [vs, ves, base] = await Promise.all([visitasDia(dia), veiculos(), rpc("srv_prof_base", {})]);
      const vmap = new Map(ves.map((v: any) => [String(v.id), v]));
      const pool = new Map(vs.filter((v) => !v.route).map((v) => [String(v.id), v]));
      const ocupados = new Set(arr(await sr("GET", `/v1/routes/routes/?planned_date=${dia}`).catch(() => [])).map((r: any) => String(r.vehicle)));
      const faltam: number[] = [];
      const routes = rotas.map((rt: any) => {
        const v: any = vmap.get(String(rt.carro)); if (!v) throw new Error("Carro não encontrado no SimpliRoute.");
        if (ocupados.has(String(v.id)) && !b.permitir_duplicado) throw new Error(`${v.name} já tem rota em ${dia.split("-").reverse().join("/")}. Tire esse carro ou apague a rota antiga no SimpliRoute.`);
        const visits = (rt.visitas || []).map((x: any, i: number) => {
          const o: any = pool.get(String(x.id)); if (!o) { faltam.push(+x.id); return null; }
          return { title: o.title, address: o.address, latitude: o.latitude, longitude: o.longitude, order: i + 1, load: o.load || 0,
            window_start: o.window_start, window_end: o.window_end, window_start_2: o.window_start_2, window_end_2: o.window_end_2,
            duration: o.duration || "00:30:00", contact_name: o.contact_name || "", contact_phone: o.contact_phone || "", contact_email: o.contact_email || "",
            reference: o.reference || "", notes: o.notes || "", planned_date: dia, visit_type: o.visit_type || null,
            skills_required: o.skills_required || [], skills_optional: o.skills_optional || [],
            estimated_time_arrival: (hm(x.chegada) || "08:00") + ":00", estimated_time_departure: (hm(x.saida) || hm(x.chegada) || "08:30") + ":00", request_status: "created" };
        }).filter(Boolean);
        const sks = (Array.isArray(rt.skills) ? rt.skills : (v.skills || [])).map((x: any) => +x).filter(Boolean);
        const lo = locais(v, sks, base);
        const r: any = { vehicle: v.id, planned_date: dia, estimated_time_start: (hm(rt.saida) || "07:30") + ":00", estimated_time_end: (hm(rt.volta) || "17:00") + ":00",
          location_start_address: lo.ini.end, location_start_latitude: lo.ini.lat.toFixed(6), location_start_longitude: lo.ini.lng.toFixed(6),
          location_end_address: lo.fim.end, location_end_latitude: lo.fim.lat.toFixed(6), location_end_longitude: lo.fim.lng.toFixed(6),
          visits, _skills: sks, _mudou: JSON.stringify([...(v.skills || [])].map((x: any) => +x).sort()) !== JSON.stringify([...sks].sort()), _lo: lo };
        if (rt.motorista) r.driver = +rt.motorista;
        return r;
      });
      if (faltam.length) return out({ ok: false, erro: `${faltam.length} visita(s) não estão mais na fila do SimpliRoute (já roteirizadas ou apagadas). Atualize e roteirize de novo.` });
      // grava no carro a habilidade escolhida (e a casa do profissional), para o SimpliRoute ficar igual ao plano
      const gravadas: string[] = [];
      for (const r of routes) {
        if (!r._mudou) continue;
        const corpo: any = { skills: r._skills, location_start_address: r._lo.ini.end, location_start_latitude: r._lo.ini.lat.toFixed(6), location_start_longitude: r._lo.ini.lng.toFixed(6),
          location_end_address: r._lo.fim.end, location_end_latitude: r._lo.fim.lat.toFixed(6), location_end_longitude: r._lo.fim.lng.toFixed(6) };
        await sr("PATCH", `/v1/routes/vehicles/${r.vehicle}/`, corpo); gravadas.push(String(r.vehicle));
      }
      routes.forEach((r: any) => { delete r._skills; delete r._mudou; delete r._lo; });
      const nome = String(b.nome || "").trim() || `Central · ${dia.split("-").reverse().join("/")}`;
      const p = await sr("POST", "/v1/plans/create-plan/", { name: nome, start_date: dia, end_date: dia, routes });
      const nv = routes.reduce((a: number, r: any) => a + r.visits.length, 0);
      await rpc("srv_plano_log", { p: { por: ck.nome, data: dia, equipe: "todas", plano: p?.id || null, nome, rotas: routes.length, visitas: nv, detalhe: { rotas: (p?.routes || []), carros: routes.map((r: any) => r.vehicle) } } });
      return out({ ok: true, plano: p?.id, nome, rotas: routes.length, visitas: nv, habilidades_gravadas: gravadas.length });
    }
    return out({ ok: false, erro: "Ação desconhecida." });
  } catch (e) {
    return out({ ok: false, erro: (e as Error).message || "Erro inesperado." });
  }
});
