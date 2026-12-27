// Central → "Roteador": trata a rota criada no SimpliRoute (ordem, janelas de horário, duração) e devolve ao SimpliRoute.
// plano: todas as rotas do dia com as visitas, o nome dos profissionais (skills), a equipe (médica ou enfermagem)
//        e a última rota com os mesmos pacientes (para repetir a ordem). Com {cache:true} devolve a última leitura guardada
//        (abre na hora) e a Central pede a leitura nova em seguida.
// carregar: rotas do dia (lista) ou as visitas de uma rota, com as janelas do cadastro da Central, a última visita
//           de cada paciente (histórico das visitas) e os pedidos do Minha Rota.
// simular: horários previstos para a ordem proposta (tempo de deslocamento do SimpliRoute + espera pela janela).
// otimizar: sugere a ordem que respeita as janelas (otimizador do SimpliRoute, um carro só).
// aplicar: grava ordem, janelas e horários previstos em cada visita (só visitas ainda não atendidas) e registra quem fez.
// lists: janelas marcadas viram a nova janela do paciente no cadastro de janelas da Central.
// Visitas já atendidas ficam travadas no começo; numa rota iniciada a simulação parte da última visita feita.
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
async function sr(metodo: string, url: string, corpo?: unknown) {
  const r = await fetch(/^https?:/.test(url) ? url : SR + url, { method: metodo, headers: { Authorization: "Token " + (await tok()), "Content-Type": "application/json" }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  const txt = await r.text();
  let j: any = null; try { j = txt ? JSON.parse(txt) : null; } catch { j = null; }
  if (!r.ok) throw new Error("SimpliRoute " + r.status + (txt ? ": " + txt.slice(0, 200) : ""));
  return j;
}
// leituras do SimpliRoute reaproveitadas por alguns segundos (abrir a rota e simular logo em seguida não relê o dia inteiro);
// "aplicar" e "Atualizar" sempre leem de novo
const CACHE = new Map<string, { t: number; v: any }>();
let SEMCACHE = false;
async function memo(k: string, ttl: number, f: () => Promise<any>) {
  const c = CACHE.get(k);
  if (!SEMCACHE && c && Date.now() - c.t < ttl) return c.v;
  const v = await f(); CACHE.set(k, { t: Date.now(), v }); return v;
}
const arr = (x: any) => (Array.isArray(x) ? x : x?.results || []);
const hm = (t: unknown) => { const m = String(t ?? "").match(/(\d{1,2}):(\d{2})/); return m ? m[1].padStart(2, "0") + ":" + m[2] : ""; };
const min = (t: unknown) => { const m = String(t ?? "").match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/); return m ? +m[1] * 60 + +m[2] + (m[3] ? +m[3] / 60 : 0) : null; };
const fmt = (m: number) => { const x = Math.round(m); return String(Math.floor(x / 60) % 24).padStart(2, "0") + ":" + String(x % 60).padStart(2, "0"); };
// 00:00–23:59 é o "sem janela" do SimpliRoute: aparece vazio na Central
const janela = (a: unknown, b: unknown) => { const de = hm(a), ate = hm(b); return de === "00:00" && (ate === "23:59" || ate === "00:00") ? { de: "", ate: "" } : { de, ate }; };
const durMin = (d: unknown) => { const m = min(d); return m == null ? 30 : m; };
const feita = (s: string) => ["completed", "failed", "partial"].includes(String(s));
const agoraSP = () => { const d = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" })); return d.getHours() * 60 + d.getMinutes(); };
const hojeSP = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const semCod = (s: string) => String(s || "").replace(/^\s*\d+\s*\|\s*/, "").trim();
const LIXO = /\b(apt|apto|ap|bloco|bl|casa|lt|lote|fundos|interfone|entrada|condom|sala|loja|cobertura|port[aã]o|qd|quadra|rua|avenida|av|estrada|travessa)\b/i;
const bairro = (a: string) => {
  const p = String(a || "").split(" - ").map((s) => s.replace(/^[-\s]+|[-\s]+$/g, "")).filter(Boolean);
  for (let i = p.length - 1; i > 0; i--) if (/^[A-Z]{2}\b/.test(p[i])) { const b = p[i - 1].split(",")[0].trim(); if (b && !LIXO.test(b) && !/\d/.test(b)) return b; }
  for (let i = 1; i < p.length; i++) { const b = p[i].split(",")[0].trim(); if (b && !LIXO.test(b) && !/\d/.test(b)) return b; }
  return "";
};

async function visitasDia0(dia: string) {
  let vs: any[] = [], next: string | null = `/v1/routes/visits/paginated/?planned_date=${dia}&page_size=500`;
  for (let i = 0; next && i < 20; i++) {
    const p: any = await sr("GET", /^https?:/.test(next) ? (() => { const u = new URL(next!); return u.pathname + u.search; })() : next);
    vs = vs.concat(p.results || []); next = p.next;
  }
  return vs;
}
const visitasDia = (dia: string) => memo("vs" + dia, 90000, () => visitasDia0(dia));
const veiculosDia = (dia: string) => memo("ve" + dia, 90000, () => sr("GET", `/v1/plans/${dia}/vehicles/`).catch(() => []));
const skillsSR = () => memo("sk", 600000, () => sr("GET", "/v1/routes/skills/").catch(() => []));
async function rotasDia(dia: string) {
  const [rts, veics, vs] = await Promise.all([sr("GET", `/v1/routes/routes/?planned_date=${dia}`), veiculosDia(dia), visitasDia(dia)]);
  const meta = new Map<string, any>();
  arr(veics).forEach((v: any) => (v.routes || []).forEach((r: any) => meta.set(String(r.id), { veiculo: v.name || "", motorista: v.driver?.name || "" })));
  const medRefs = new Set(vs.filter((v) => v.visit_type === "med_visit" && v.reference).map((v) => String(v.reference)));
  const ehMed = (v: any) => v.visit_type === "med_visit" || (!v.visit_type && !!v.reference && medRefs.has(String(v.reference)));
  return arr(rts).map((r: any) => {
    const v = vs.filter((x) => String(x.route) === String(r.id));
    const m = meta.get(String(r.id)) || {};
    return { id: String(r.id), veiculo: m.veiculo || "", motorista: m.motorista || "", status: r.status, total: v.length, feitas: v.filter((x) => feita(x.status)).length, medica: v.some(ehMed), inicio: hm(r.estimated_time_start) };
  }).sort((a: any, b: any) => (+b.medica - +a.medica) || a.veiculo.localeCompare(b.veiculo, "pt-BR", { numeric: true }));
}
// equipe da visita pelo tipo no SimpliRoute; cópias sem tipo herdam pelo reference
function classificador(vs: any[]) {
  const tipoEq = (t: string) => t === "med_visit" ? "medica" : /enf|nurs|enferm/i.test(t) ? "enfermagem" : "";
  const porRef = new Map<string, string>();
  vs.forEach((v) => { const e = tipoEq(String(v.visit_type || "")); if (e && v.reference) porRef.set(String(v.reference), e); });
  return (v: any) => tipoEq(String(v.visit_type || "")) || (!v.visit_type && v.reference ? porRef.get(String(v.reference)) || "" : "");
}
async function plano(dia: string) {
  const [rts, veics, vs, skills] = await Promise.all([
    sr("GET", `/v1/routes/routes/?planned_date=${dia}`), veiculosDia(dia), visitasDia(dia), skillsSR(),
  ]);
  const skN = new Map<number, string>(); arr(skills).forEach((k: any) => skN.set(k.id, semCod(k.skill)));
  const meta = new Map<string, any>();
  arr(veics).forEach((v: any) => (v.routes || []).forEach((r: any) => meta.set(String(r.id), { veiculo: v.name || "", motorista: v.driver?.name || "",
    base: v.location_start_latitude ? { lat: +v.location_start_latitude, lng: +v.location_start_longitude } : null })));
  const eqDe = classificador(vs);
  const tipos: Record<string, number> = {};
  vs.forEach((v) => { const t = String(v.visit_type || "(sem tipo)"); tipos[t] = (tipos[t] || 0) + 1; });
  const rotas = arr(rts).map((r: any) => {
    const v = vs.filter((x) => String(x.route) === String(r.id)).sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || String(a.estimated_time_arrival).localeCompare(String(b.estimated_time_arrival)));
    const cont: Record<string, number> = {}; v.forEach((x) => { const e = eqDe(x); if (e) cont[e] = (cont[e] || 0) + 1; });
    const equipe = (cont.medica || 0) >= (cont.enfermagem || 0) ? (cont.medica ? "medica" : "") : "enfermagem";
    const m = meta.get(String(r.id)) || {};
    const profs = [...new Set(v.flatMap((x) => [...(x.skills_required || []), ...(x.skills_optional || [])].map((i: number) => skN.get(i)).filter(Boolean)))];
    return { id: String(r.id), veiculo: m.veiculo || "", motorista: m.motorista || "", base: m.base || null, status: r.status, equipe, profs,
      inicio: hm(r.estimated_time_start) || hm(r.start_time), fim: hm(r.estimated_time_end), dist: r.total_distance ?? null, dur: r.total_duration ?? null,
      total: v.length, feitas: v.filter((x) => feita(x.status)).length,
      visitas: v.map((x) => ({ id: x.id, titulo: String(x.title || "").trim(), bairro: bairro(x.address), lat: +x.latitude, lng: +x.longitude, ...janela(x.window_start, x.window_end),
        eta: hm(x.estimated_time_arrival), status: x.status, feita: feita(x.status), ref: String(x.reference || "") })) };
  }).filter((r: any) => r.equipe && r.total);
  const ult = await rpc("srv_ultimas_ordens", { p_data: dia, p_rotas: rotas.map((r: any) => ({ id: r.id, nomes: r.visitas.map((x: any) => x.titulo) })) });
  return { rotas, ult: ult || {}, tipos };
}
async function rotaDetalhe(dia: string, rid: string) {
  const r = await sr("GET", `/v1/routes/routes/${rid}/`);
  if (String(r.planned_date || dia) !== dia) throw new Error("A rota não é deste dia.");
  const [vs, veic, veics] = await Promise.all([
    visitasDia(dia),
    r.vehicle ? memo("vh" + r.vehicle, 600000, () => sr("GET", `/v1/routes/vehicles/${r.vehicle}/`).catch(() => null)) : Promise.resolve(null),
    veiculosDia(dia),
  ]);
  let veiculo = veic?.name || "", motorista = "";
  arr(veics).forEach((v: any) => (v.routes || []).forEach((x: any) => { if (String(x.id) === rid) { veiculo = v.name || veiculo; motorista = v.driver?.name || ""; } }));
  const visitas = vs.filter((v) => String(v.route) === rid).sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || String(a.estimated_time_arrival).localeCompare(String(b.estimated_time_arrival)))
    .map((v) => ({ id: v.id, titulo: String(v.title || "").trim(), endereco: v.address || "", bairro: bairro(v.address), lat: +v.latitude, lng: +v.longitude,
      duracao: Math.round(durMin(v.duration)), ...janela(v.window_start, v.window_end), eta: hm(v.estimated_time_arrival), etd: hm(v.estimated_time_departure),
      status: v.status, feita: feita(v.status), checkout: v.checkout_time || null, ordem: v.order, ref: String(v.reference || "") }));
  const base = veic ? { lat: +veic.location_start_latitude, lng: +veic.location_start_longitude, end_lat: +(veic.location_end_latitude || veic.location_start_latitude), end_lng: +(veic.location_end_longitude || veic.location_start_longitude), endereco: veic.location_start_address || "" } : null;
  return { id: rid, status: r.status, inicio: hm(r.estimated_time_start) || hm(r.start_time) || "08:00", fim: hm(r.estimated_time_end), veiculo, motorista, base, visitas };
}

// ETC do SimpliRoute (mantém a ordem dada) + espera pela janela, que o ETC não considera
async function simular(dia: string, rota: any, ordem: any[], saida?: string) {
  const feitas = rota.visitas.filter((v: any) => v.feita);
  const ids = new Set(feitas.map((v: any) => String(v.id)));
  const pend = ordem.filter((v) => !ids.has(String(v.id)));
  let ini = { lat: rota.base?.lat, lng: rota.base?.lng }, t0 = min(saida || rota.inicio) ?? 480;
  if (rota.status === "started" || feitas.length) {
    const ult = [...feitas].sort((a: any, b: any) => String(a.checkout).localeCompare(String(b.checkout))).pop();
    if (ult) ini = { lat: ult.lat, lng: ult.lng };
    if (dia === hojeSP()) t0 = Math.max(t0, agoraSP());
  }
  if (ini.lat == null || !isFinite(ini.lat)) ini = { lat: pend[0]?.lat, lng: pend[0]?.lng };
  if (!pend.length) return { visitas: [], fim: fmt(t0), partida: fmt(t0) };
  const nodes = pend.map((v, i) => ({ id: String(v.id), lat: +v.lat, lon: +v.lng, service_time: 0, order: i + 1 }));
  if (rota.base?.end_lat) nodes.push({ id: "__base", lat: rota.base.end_lat, lon: rota.base.end_lng, service_time: 0, order: nodes.length + 1 });
  // com serviço 0, a diferença entre chegadas é só o deslocamento entre um ponto e o próximo
  const r = await fetch(OPT + "/etc/sync", { method: "POST", headers: { Authorization: "Token " + (await tok()), "Content-Type": "application/json" },
    body: JSON.stringify({ vehicle: { vehicle_id: "v", lat: ini.lat, lon: ini.lng, departure_time: fmt(t0) }, tours: [{ nodes }], fmv: 2.0 }) });
  if (!r.ok) throw new Error("O SimpliRoute não calculou os horários (" + r.status + ").");
  const j = await r.json();
  const ns = (j?.tours?.[0]?.nodes || []).sort((a: any, b: any) => a.order - b.order);
  const desl: number[] = []; let ant = t0;
  for (const n of ns) { let a = min(n.arrival)!; while (a < ant - 1) a += 1440; desl.push(Math.max(0, a - ant)); ant = a; }
  let t = t0; const res: any[] = [];
  pend.forEach((v, i) => {
    const cheg = t + (desl[i] ?? 0), de = min(v.de), ate = min(v.ate);
    const inicio = de != null && cheg < de ? de : cheg;
    const espera = Math.round(inicio - cheg), atraso = ate != null && inicio > ate ? Math.round(inicio - ate) : 0;
    const saidaV = inicio + (+v.duracao || 30);
    res.push({ id: v.id, chegada: fmt(cheg), inicio: fmt(inicio), saida: fmt(saidaV), desloc: Math.round(desl[i] ?? 0), espera, atraso });
    t = saidaV;
  });
  const volta = rota.base?.end_lat ? t + (desl[pend.length] ?? 0) : t;
  return { visitas: res, partida: fmt(t0), fim: fmt(volta), atrasos: res.filter((x) => x.atraso > 0).length, espera_total: res.reduce((a, x) => a + x.espera, 0) };
}

async function otimizar(dia: string, rota: any, ordem: any[], saida?: string) {
  const ids = new Set(rota.visitas.filter((v: any) => v.feita).map((v: any) => String(v.id)));
  const pend = ordem.filter((v) => !ids.has(String(v.id)));
  if (pend.length < 2) return { ordem: pend.map((v) => String(v.id)), sem_encaixe: [] };
  let t0 = min(saida || rota.inicio) ?? 480, ini = { lat: rota.base?.lat, lng: rota.base?.lng };
  const ult = rota.visitas.filter((v: any) => v.feita).sort((a: any, b: any) => String(a.checkout).localeCompare(String(b.checkout))).pop();
  if (ult) { ini = { lat: ult.lat, lng: ult.lng }; if (dia === hojeSP()) t0 = Math.max(t0, agoraSP()); }
  const fim = rota.base?.end_lat ? { ident: "__fim", lat: rota.base.end_lat, lon: rota.base.end_lng } : { ident: "__fim", lat: ini.lat, lon: ini.lng };
  const body = {
    vehicles: [{ ident: "v", location_start: { ident: "__ini", lat: ini.lat, lon: ini.lng }, location_end: fim, shift_start: fmt(t0), shift_end: "23:30", capacity: 100000 }],
    nodes: pend.map((v) => ({ ident: String(v.id), lat: +v.lat, lon: +v.lng, duration: +v.duracao || 30, load: 0, ...(v.de ? { window_start: v.de } : {}), ...(v.ate ? { window_end: v.ate } : {}) })),
    balance: false, all_vehicles: false, join: false, open_ended: !rota.base?.end_lat, single_tour: true, fmv: 2.0,
  };
  const r = await fetch(OPT + "/vrp/optimize/sync", { method: "POST", headers: { Authorization: "Token " + (await tok()), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error("O otimizador do SimpliRoute não respondeu (" + r.status + ").");
  const j = await r.json();
  const ns = (j?.vehicles?.[0]?.tours?.[0]?.nodes || []).filter((n: any) => !String(n.ident).startsWith("__")).sort((a: any, b: any) => a.order - b.order);
  const fora = [...(j?.unattendedClientsNodes || []), ...(j?.filteredClientsNodes || [])].map((n: any) => String(n.ident ?? n));
  const ordemNova = ns.map((n: any) => String(n.ident));
  // quem o otimizador não conseguiu encaixar nas janelas vai para o fim, na ordem atual
  pend.forEach((v) => { if (!ordemNova.includes(String(v.id))) ordemNova.push(String(v.id)); });
  return { ordem: ordemNova, sem_encaixe: fora };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const b = await req.json().catch(() => ({}));
    const ck = await rpc("eq_check", { p_token: b.token }, ANON);
    if (!ck?.ok) return out({ ok: false, erro: "sessao" });
    if (ck.perfil !== "logistica") return out({ ok: false, erro: "Só a Logística pode mexer nas rotas." });
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(b.data || "")) ? b.data : hojeSP();
    SEMCACHE = b.acao === "aplicar" || (b.acao === "plano" && !b.cache);
    if (b.acao === "rotas") return out({ ok: true, dia, rotas: await rotasDia(dia) });
    if (b.acao === "plano") {
      if (b.cache) {
        const c = await rpc("srv_roteador_cache_get", { p_dia: dia });
        if (c?.dados) return out({ ok: true, dia, ...c.dados, cache: c.em });
      }
      const p = await plano(dia);
      await rpc("srv_roteador_cache_put", { p_dia: dia, p_dados: p });
      return out({ ok: true, dia, ...p });
    }
    if (!b.route) return out({ ok: false, erro: "Escolha a rota." });
    const rota = await rotaDetalhe(dia, String(b.route));

    if (b.acao === "carregar") {
      const [ctx, cad] = await Promise.all([
        rpc("srv_rota_contexto", { p_data: dia, p_route: rota.id, p_nomes: rota.visitas.map((v: any) => v.titulo) }),
        rpc("srv_roteador_contexto", { p_data: dia, p_itens: rota.visitas.map((v: any) => ({ id: String(v.id), nome: v.titulo, ref: v.ref })), p_equipe: b.equipe === "enfermagem" ? "enfermagem" : "medica" }),
      ]);
      return out({ ok: true, dia, rota, lists: ctx?.lists || {}, cad: cad || {}, pedidos: ctx?.pedidos || [], enviada: ctx?.enviada || null });
    }
    // proposta do usuário: [{id, de, ate, duracao}] na ordem desejada (só visitas da rota)
    const porId = new Map(rota.visitas.map((v: any) => [String(v.id), v]));
    const prop = (Array.isArray(b.visitas) ? b.visitas : []).filter((x: any) => porId.has(String(x.id))).map((x: any) => {
      const v: any = porId.get(String(x.id));
      const de = x.de === undefined ? v.de : hm(x.de), ate = x.ate === undefined ? v.ate : hm(x.ate);
      return { ...v, de, ate, duracao: x.duracao ? Math.max(5, Math.min(240, Math.round(+x.duracao))) : v.duracao };
    });
    if (prop.length !== rota.visitas.length) return out({ ok: false, erro: "A rota mudou no SimpliRoute enquanto você editava. Recarregue e faça de novo.", recarregar: true });
    for (const v of prop) if (v.de && v.ate && min(v.de)! >= min(v.ate)!) return out({ ok: false, erro: `Janela inválida em ${v.titulo}: o início precisa ser antes do fim.` });
    // visitas já atendidas não mudam de lugar
    const feitasIds = rota.visitas.filter((v: any) => v.feita).map((v: any) => String(v.id));
    const ordemFinal = [...rota.visitas.filter((v: any) => v.feita), ...prop.filter((v: any) => !feitasIds.includes(String(v.id)))];

    if (b.acao === "simular") {
      const [nova, atual] = await Promise.all([simular(dia, rota, ordemFinal, b.saida), simular(dia, rota, rota.visitas, b.saida).catch(() => null)]);
      return out({ ok: true, ...nova, atual });
    }
    if (b.acao === "otimizar") {
      const o: any = await otimizar(dia, rota, ordemFinal, b.saida);
      const nova = [...rota.visitas.filter((v: any) => v.feita), ...o.ordem.map((id: string) => ordemFinal.find((v: any) => String(v.id) === id))];
      return out({ ok: true, ordem: nova.map((v: any) => v.id), sem_encaixe: o.sem_encaixe, ...(await simular(dia, rota, nova, b.saida)) });
    }
    if (b.acao === "aplicar") {
      if (rota.status === "finished") return out({ ok: false, erro: "Esta rota já foi finalizada no SimpliRoute." });
      const sim = await simular(dia, rota, ordemFinal, b.saida);
      const s = new Map(sim.visitas.map((x: any) => [String(x.id), x]));
      const res: any[] = []; let n = 0;
      for (let i = 0; i < ordemFinal.length; i++) {
        const v: any = ordemFinal[i];
        if (v.feita) continue;
        const x: any = s.get(String(v.id));
        const o: any = porId.get(String(v.id));
        const corpo: any = { order: i + 1 };
        // janela e duração só vão quando mudaram (janela vazia volta ao padrão 00:00–23:59 do SimpliRoute)
        if (v.de !== o.de || v.ate !== o.ate) { corpo.window_start = (v.de || "00:00") + ":00"; corpo.window_end = (v.ate || "23:59") + ":00"; }
        if (v.duracao !== o.duracao) corpo.duration = fmt(v.duracao) + ":00";
        if (x) { corpo.estimated_time_arrival = x.chegada + ":00"; corpo.estimated_time_departure = x.saida + ":00"; }
        try { await sr("PATCH", `/v1/routes/visits/${v.id}/`, corpo); n++; res.push({ id: v.id, ok: true }); }
        catch (e) { res.push({ id: v.id, ok: false, erro: (e as Error).message }); }
      }
      CACHE.clear();
      const falhas = res.filter((x) => !x.ok);
      const antes = rota.visitas.map((v: any) => ({ id: v.id, titulo: v.titulo, ordem: v.ordem, de: v.de, ate: v.ate, eta: v.eta }));
      const depois = ordemFinal.map((v: any, i: number) => ({ id: v.id, titulo: v.titulo, ordem: i + 1, de: v.de, ate: v.ate, eta: (s.get(String(v.id)) as any)?.chegada || v.eta }));
      // janelas marcadas para atualizar também no cadastro (só as que mudaram e foram gravadas no SimpliRoute)
      const okIds = new Set(res.filter((x) => x.ok).map((x) => String(x.id)));
      const lists = (Array.isArray(b.lists) ? b.lists : []).map((id: any) => ordemFinal.find((v: any) => String(v.id) === String(id)))
        .filter((v: any) => v && okIds.has(String(v.id)) && (v.de !== (porId.get(String(v.id)) as any).de || v.ate !== (porId.get(String(v.id)) as any).ate))
        .map((v: any) => ({ paciente: v.titulo, de: v.de || "", ate: v.ate || "" }));
      await rpc("srv_rota_ajuste_log", { p: { equipe: ck.nome, data: dia, route: rota.id, veiculo: rota.veiculo, antes, depois, sols: (b.solicitacoes || []).filter((x: any) => /^\d+$/.test(String(x))), lists, ok: !falhas.length, resultado: { alteradas: n, falhas } } });
      return out({ ok: !falhas.length, alteradas: n, falhas, lists: lists.length, erro: falhas.length ? `${falhas.length} visita(s) não foram alteradas no SimpliRoute. As demais foram.` : undefined, fim: sim.fim });
    }
    return out({ ok: false, erro: "Ação desconhecida." });
  } catch (e) {
    return out({ ok: false, erro: (e as Error).message || "Erro inesperado." });
  }
});
