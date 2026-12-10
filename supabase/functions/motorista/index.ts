// Minha Rota · área do motorista → MyGeotab (entrar no carro, inspeção obrigatória, sair do carro) e SimpliRoute (rota, check-in, checkout).
// Rota de carro Solar só pode ser finalizada na base (zonas do tipo Base no MyGeotab).
// Terceirizado (carro próprio): sem Geotab e sem inspeção; a posição vem do celular (Traccar Client e ações no app).
// Visualização da Logística (sessão leitura): só estado e rota; o resto é recusado.
// Inspeção: se o Geotab recusar (anterior sem certificar / defeitos em aberto), o app certifica a anterior, repete os defeitos herdados e tenta de novo.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GD = "Solar_cuidados";
const LISTA_INSPECAO = "b2BBD"; // "Carro Solar"

async function rpc(fn: string, args: unknown) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: SRV, Authorization: "Bearer " + SRV, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
const log = (m: number | null, acao: string, ok: boolean, det: unknown) => rpc("srv_int_log", { p_mot: m, p_acao: acao, p_ok: ok, p_det: typeof det === "string" ? det : JSON.stringify(det) });

// ---- MyGeotab ----
let SESS: { cred: any; srv: string } | null = null;
async function autentica() {
  const k = await rpc("srv_geotab_cred", {});
  if (!k?.u || !k?.p) throw new Error("Integração com o Geotab não configurada.");
  const r = await fetch("https://my.geotab.com/apiv1", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method: "Authenticate", params: { database: GD, userName: k.u, password: k.p } }) }).then((r) => r.json());
  if (r.error) throw new Error("O Geotab recusou o login de integração.");
  const srv = !r.result.path || r.result.path === "ThisServer" ? "my.geotab.com" : r.result.path;
  SESS = { cred: r.result.credentials, srv };
  await rpc("srv_geotab_set", { p_cred: SESS.cred, p_srv: srv });
}
async function gt(method: string, params: Record<string, unknown>, tent = 0): Promise<any> {
  if (!SESS) {
    const g = await rpc("srv_geotab_get", {});
    if (g?.credenciais) SESS = { cred: g.credenciais, srv: g.servidor || "my.geotab.com" };
    else await autentica();
  }
  const r = await fetch(`https://${SESS!.srv}/apiv1`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method, params: { ...params, credentials: SESS!.cred } }) }).then((r) => r.json());
  if (r.error) {
    const msg = JSON.stringify(r.error);
    if (tent === 0 && /InvalidUser|credentials|Session|DbUnavailable/i.test(msg)) { SESS = null; await autentica(); return gt(method, params, 1); }
    throw new Error("Geotab: " + (r.error.message || "erro desconhecido"));
  }
  return r.result;
}
const iso = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
function dist(a: number, b: number, c: number, d: number) {
  const R = 6371000, r = (x: number) => x * Math.PI / 180, dl = r(c - a), dg = r(d - b);
  const h = Math.sin(dl / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(dg / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

// foto: guardada no armazenamento do Supabase; o link vai na observação (Geotab) ou no comentário (SimpliRoute)
// (o anexo nativo do Geotab recusou o envio com o usuário de integração: "Invalid session" no UploadMediaFile)
async function guardaFoto(b64: string, pasta: string) {
  const bin = Uint8Array.from(atob(b64.replace(/^data:[^,]+,/, "")), (c) => c.charCodeAt(0));
  if (bin.length > 5e6) throw new Error("foto grande demais");
  const nome = `${pasta}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.jpg`;
  const r = await fetch(`${URL_}/storage/v1/object/inspecoes/${nome}`, { method: "POST", headers: { apikey: SRV, Authorization: "Bearer " + SRV, "Content-Type": "image/jpeg" }, body: bin });
  if (!r.ok) throw new Error("armazenamento " + r.status);
  return `${URL_}/storage/v1/object/public/inspecoes/${nome}`;
}


// foto da inspeção como ARQUIVO no Geotab: cria o MediaFile (imagem ligada ao carro e ao motorista) e envia os bytes (multipart).
// O layout exato do multipart não está documentado: tenta variações e registra cada tentativa (geotab_foto) para diagnóstico.
async function anexaFotoGeotab(b64: string, nome: string, deviceId: string, driverId: string, motId: number | null): Promise<string | null> {
  try {
    const bin = Uint8Array.from(atob(b64.replace(/^data:[^,]+,/, "")), (c) => c.charCodeAt(0));
    if (bin.length > 9e6) { await log(motId, "geotab_foto", false, "foto grande demais: " + bin.length); return null; }
    const agora = iso();
    const id = await gt("Add", { typeName: "MediaFile", entity: { name: nome, device: { id: deviceId }, driver: { id: driverId }, mediaType: "Image", fromDate: agora, toDate: agora, solutionId: "minharota-inspecao" } });
    if (!id) return null;
    const lay = ["rpc", "campos"] as const;
    for (let i = 0; i < lay.length; i++) {
      try {
        const fd = new FormData();
        const params = { mediaFile: { id }, credentials: SESS!.cred };
        if (lay[i] === "rpc") fd.append("JSON-RPC", JSON.stringify({ method: "UploadMediaFile", params }));
        else { fd.append("method", "UploadMediaFile"); fd.append("params", JSON.stringify(params)); }
        fd.append("file", new Blob([bin], { type: "image/jpeg" }), nome);
        const r = await fetch(`https://${SESS!.srv}/apiv1`, { method: "POST", body: fd });
        const t = (await r.text()).slice(0, 200);
        const ok = r.ok && !/"error"/.test(t);
        await log(motId, "geotab_foto", ok, `media ${id} layout ${lay[i]} -> ${r.status} ${ok ? "ok" : t.replace(/sessionId[^,}]*/g, "sessionId:…")}`);
        if (ok) return String(id);
      } catch (e) { await log(motId, "geotab_foto", false, `media ${id} layout ${lay[i]} erro: ${(e as Error).message}`); }
    }
    await gt("Remove", { typeName: "MediaFile", entity: { id } }).catch(() => {});
    return null;
  } catch (e) { await log(motId, "geotab_foto", false, (e as Error).message); return null; }
}


// diagnóstico (sem foto de ninguém): cria um MediaFile de teste, tenta cada formato de envio, devolve a resposta crua do Geotab e apaga o teste
async function diagFotoGeotab(deviceId: string, driverId: string) {
  const png = Uint8Array.from(atob("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=="), (c) => c.charCodeAt(0));
  const out: any[] = [];
  const agora = iso();
  const id = await gt("Add", { typeName: "MediaFile", entity: { name: "diagnostico.jpg", device: { id: deviceId }, driver: { id: driverId }, mediaType: "Image", fromDate: agora, toDate: agora, solutionId: "minharota-inspecao" } });
  out.push({ passo: "add_mediafile", id });
  const camposFile = ["file", "files", "mediaFile"];
  const layouts: [string, (fd: FormData, params: any) => void][] = [
    ["JSON-RPC", (fd, p) => fd.append("JSON-RPC", JSON.stringify({ method: "UploadMediaFile", params: p }))],
    ["method+params", (fd, p) => { fd.append("method", "UploadMediaFile"); fd.append("params", JSON.stringify(p)); }],
    ["jsonrpc-id", (fd, p) => fd.append("JSON-RPC", JSON.stringify({ id: 1, method: "UploadMediaFile", params: p }))],
  ];
  for (const [ln, f] of layouts) for (const cf of camposFile) {
    try {
      const fd = new FormData(); f(fd, { mediaFile: { id }, credentials: SESS!.cred });
      fd.append(cf, new Blob([png], { type: "image/jpeg" }), "diagnostico.jpg");
      const r = await fetch(`https://${SESS!.srv}/apiv1`, { method: "POST", body: fd });
      const t = (await r.text()).replace(/"sessionId":"[^"]*"/g, '"sessionId":"…"').slice(0, 220);
      out.push({ layout: ln, campo: cf, http: r.status, resp: t });
      if (r.ok && !/"error"/.test(t)) { out.push({ ok: true }); break; }
    } catch (e) { out.push({ layout: ln, campo: cf, erro: (e as Error).message }); }
    if (out.some((o) => o.ok)) break;
  }
  const mf = await gt("Get", { typeName: "MediaFile", search: { id }, resultsLimit: 1 }).catch((e: Error) => ({ erro: e.message }));
  out.push({ passo: "estado_final", status: mf?.[0]?.status ?? mf });
  await gt("Remove", { typeName: "MediaFile", entity: { id } }).catch(() => {});
  return out;
}

// ---- SimpliRoute ----
const SR = "https://api.simpliroute.com";
const SR_INTEGRACAO = 624091; // usuário co-motorista "Integração minha rota"
let SRT: { conta: string; integracao: string } | null = null;
async function srTok() { if (!SRT) { const t = await rpc("srv_sr_tokens", {}); if (!t?.conta || !t?.integracao) throw new Error("Integração com o SimpliRoute não configurada."); SRT = t; } return SRT!; }
async function sr(metodo: string, path: string, corpo?: unknown, quem: "conta" | "integracao" = "conta") {
  const tk = (await srTok())[quem];
  const r = await fetch(SR + path, { method: metodo, headers: { Authorization: "Token " + tk, "Content-Type": "application/json" }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  const txt = await r.text();
  let j: any = null; try { j = txt ? JSON.parse(txt) : null; } catch { j = null; }
  if (!r.ok) throw new Error("SimpliRoute " + r.status + (j?.detail ? ": " + j.detail : "") + " ¦ " + metodo + " " + path.split("?")[0] + " ¦ " + txt.slice(0, 400));
  return j;
}
const arr = (x: any) => (Array.isArray(x) ? x : x?.results || []);
const hmS = (t: unknown) => { const m = String(t ?? "").match(/(\d{2}):(\d{2})/); return m ? m[1] + ":" + m[2] : ""; };
// hora local (America/Sao_Paulo) de um instante ISO; coordenadas com 6 casas (o SimpliRoute recusa mais dígitos)
const hmSP = (t: unknown) => t ? new Date(String(t)).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }) : null;
const c6 = (x: unknown) => x == null || x === "" || !isFinite(+x) ? null : Math.round(+x * 1e6) / 1e6;
const diaSP = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
let OBS: { t: number; l: any[] } = { t: 0, l: [] };
async function observacoes() {
  if (Date.now() - OBS.t < 6 * 3600e3 && OBS.l.length) return OBS.l;
  const l = arr(await sr("GET", "/v1/routes/observations/").catch(() => []));
  const sr_ = l.map((o: any) => ({ id: String(o.id), nome: o.label || o.name || o.observation || String(o.id), tipo: o.type || "", sr: true }));
  // a conta não tem motivos cadastrados no SimpliRoute: usa uma lista padrão (vai no comentário do checkout)
  const pad = ["Paciente ausente", "Endereço não encontrado", "Paciente recusou o atendimento", "Paciente internado", "Acesso bloqueado (portaria/condomínio)", "Outro motivo"].map((n, i) => ({ id: "p" + (i + 1), nome: n, tipo: "failed", sr: false }));
  OBS = { t: Date.now(), l: sr_.length ? sr_ : pad };
  return OBS.l;
}
// atualiza a visita na lista já carregada, sem buscar tudo de novo no SimpliRoute (poupa vários segundos por toque)
function patchVisita(rotas: any[], vid: unknown, p: Record<string, unknown>) {
  return rotas.map((r: any) => ({ ...r, visitas: r.visitas.map((x: any) => (String(x.id) === String(vid) ? { ...x, ...p } : x)) }));
}
async function rotasDoMotorista(srId: number, dia: string) {
  const rs = arr(await sr("GET", `/v1/routes/routes/?planned_date=${dia}`)).filter((r: any) => +r.driver === +srId);
  if (!rs.length) return [];
  const ids = new Set(rs.map((r: any) => String(r.id)));
  let vs: any[] = [], next: string | null = `/v1/routes/visits/paginated/?planned_date=${dia}&page_size=500`;
  for (let i = 0; next && i < 20; i++) {
    const p: any = await sr("GET", /^https?:/.test(next) ? (() => { const u = new URL(next!); return u.pathname + u.search; })() : next);
    vs = vs.concat((p.results || []).filter((v: any) => ids.has(String(v.route)))); next = p.next;
  }
  // co-motorista de integração em toda rota do motorista (necessário para check-in/checkout)
  for (const r of rs) {
    const cd = (r.codrivers || []).map((x: any) => +x);
    if (!cd.includes(SR_INTEGRACAO)) await sr("PATCH", `/v1/routes/routes/${r.id}/`, { codrivers: [...cd, SR_INTEGRACAO] }).catch(() => {});
  }
  return rs.map((r: any) => ({
    id: String(r.id), status: r.status, inicio: hmSP(r.start_time), fim: hmSP(r.end_time), prev_inicio: hmS(r.estimated_time_start), prev_fim: hmS(r.estimated_time_end),
    visitas: vs.filter((v) => String(v.route) === String(r.id)).sort((a, b) => (a.order ?? 999) - (b.order ?? 999)).map((v, i) => ({
      id: v.id, ordem: i + 1, titulo: String(v.title || "").trim(), endereco: v.address || "", status: v.status, tipo: v.visit_type || "", entrega: ehEntrega(v.visit_type),
      prev: hmS(v.estimated_time_arrival), janela: [hmS(v.window_start), hmS(v.window_end)].filter(Boolean).join("–"),
      lat: v.latitude ? +v.latitude : null, lng: v.longitude ? +v.longitude : null, checkin: v.checkin_time || null, checkout: v.checkout_time || null, obs: v.notes || "",
    })),
  })).sort((a: any, b: any) => String(a.prev_inicio).localeCompare(String(b.prev_inicio)));
}
// Tipos de visita (visit_type do SimpliRoute) que são ENTREGA e exigem foto do protocolo assinado.
// PREENCHER com os valores reais (ex.: ["entrega"]). Vazio = a foto não é exigida em nenhum tipo.
// Entrega de material: rota, acréscimo, mudança de PAD, admissão. (Falta/pendência, aparelho, prontuário e retirada: códigos a confirmar.)
const ENTREGA_TIPOS: string[] = ["rota_log", "acr_log", "pad_log", "adm_log"];
const normT = (t: unknown) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
// entrega = tipo listado acima OU qualquer tipo cujo nome contenha "entrega"
const ehEntrega = (t: unknown) => { const n = normT(t); return !!n && (ENTREGA_TIPOS.map(normT).includes(n) || n.includes("entrega")); };
const MAX_PAGINAS = 6;
const listaFotos = (b: any): string[] => (Array.isArray(b.fotos) ? b.fotos : (typeof b.foto === "string" ? [b.foto] : [])).filter((f: unknown) => typeof f === "string" && (f as string).length > 100).slice(0, MAX_PAGINAS);

// Anexa a foto na visita do SimpliRoute como ARQUIVO (multipart), sem link. Deve rodar DEPOIS do check-out.
// Cada tentativa é registrada no log (sr_foto) com o código e o corpo da resposta, para diagnóstico.
async function enviaFotoSR(visitId: number, b64: string, nome: string, motId: number | null): Promise<boolean> {
  const bin = Uint8Array.from(atob(b64.replace(/^data:[^,]+,/, "")), (c) => c.charCodeAt(0));
  if (bin.length > 5e6) { await log(motId, "sr_foto", false, "foto grande demais: " + bin.length); return false; }
  const tentativas: { quem: "conta" | "integracao"; fmt: "json" | "campo" }[] = [
    { quem: "conta", fmt: "json" }, { quem: "integracao", fmt: "json" }, { quem: "conta", fmt: "campo" },
  ];
  for (let i = 0; i < tentativas.length; i++) {
    const t = tentativas[i];
    try {
      const fd = new FormData();
      if (t.fmt === "json") fd.append("visits", JSON.stringify([visitId])); else fd.append("visits", String(visitId));
      fd.append("image", new Blob([bin], { type: "image/jpeg" }), nome);
      const r = await fetch(SR + "/v1/routes/visits/multiple/pictures/", { method: "POST", headers: { Authorization: "Token " + (await srTok())[t.quem] }, body: fd });
      const corpo = (await r.text()).slice(0, 160);
      await log(motId, "sr_foto", r.ok, `visita ${visitId} tentativa ${i + 1} (${t.quem}/${t.fmt}) -> ${r.status} ${r.ok ? "ok" : corpo}`);
      if (r.ok) return true;
    } catch (e) { await log(motId, "sr_foto", false, `visita ${visitId} tentativa ${i + 1} erro: ${(e as Error).message}`); }
  }
  return false;
}

// Cópia de segurança em bucket PRIVADO (criar o bucket "protocolos" como privado). Nunca vira link público.
async function guardaProtocolo(b64: string, visitId: number, dia: string): Promise<boolean> {
  try {
    const bin = Uint8Array.from(atob(b64.replace(/^data:[^,]+,/, "")), (c) => c.charCodeAt(0));
    if (bin.length > 5e6) return false;
    const nome = `${dia}/${visitId}-${Date.now()}.jpg`;
    const r = await fetch(`${URL_}/storage/v1/object/protocolos/${nome}`, { method: "POST", headers: { apikey: SRV, Authorization: "Bearer " + SRV, "Content-Type": "image/jpeg" }, body: bin });
    return r.ok;
  } catch { return false; }
}

// ---- bases (zonas do tipo "Base" no MyGeotab): a rota de carro Solar só pode ser finalizada na base ----
const ZONA_TIPO_BASE = "b48C"; // Base Barra da Tijuca, Base São Cristóvão, TRM Parking
const BASE_FOLGA_M = 80;       // tolerância do GPS em volta da zona
let ZON: { t: number; l: any[] } = { t: 0, l: [] };
async function bases() {
  if (Date.now() - ZON.t < 6 * 3600e3 && ZON.l.length) return ZON.l;
  const zs = await gt("Get", { typeName: "Zone", resultsLimit: 5000, propertySelector: { fields: ["id", "name", "points", "zoneTypes", "activeTo"] } });
  const agora = new Date();
  ZON = { t: Date.now(), l: (zs || []).filter((z: any) => (z.zoneTypes || []).some((t: any) => (t.id || t) === ZONA_TIPO_BASE) && (!z.activeTo || new Date(z.activeTo) > agora) && (z.points || []).length >= 3) };
  return ZON.l;
}
// distância (m) de um ponto até a zona: 0 se estiver dentro
function distZona(lat: number, lng: number, pts: { x: number; y: number }[]) {
  const kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540;
  const P = pts.map((p) => [(p.x - lng) * kx, (p.y - lat) * ky]);
  let dentro = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [xi, yi] = P[i], [xj, yj] = P[j];
    if ((yi > 0) !== (yj > 0) && 0 < ((xj - xi) * (0 - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  if (dentro) return 0;
  let m = Infinity;
  for (let i = 0; i < P.length; i++) {
    const [ax, ay] = P[i], [bx, by] = P[(i + 1) % P.length], dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    m = Math.min(m, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return Math.round(m);
}
// Estacionamento subterrâneo: o Geotab perde GPS e sinal de celular, e a última posição que chega ao servidor
// fica parada antes da entrada. Por isso a base é confirmada por qualquer uma destas fontes:
//  1) posição atual do Geotab, se recente; 2) GPS do celular; 3) qualquer ponto do Geotab dos últimos 30 min dentro da base.
// Se o Geotab estiver sem comunicar (sem_sinal), o app pode finalizar "sem sinal" e a confirmação é feita depois (conferir_base).
const GEOTAB_FRESCO_S = 180;
function maisPerto(bs: any[], lat: number, lng: number) {
  return bs.map((z: any) => ({ nome: z.name, m: distZona(lat, lng, z.points) })).sort((a: any, b: any) => a.m - b.m)[0];
}
async function pontosNaBase(deviceId: string, de: Date, ate: Date, bs: any[]) {
  const lr = await gt("Get", { typeName: "LogRecord", search: { deviceSearch: { id: deviceId }, fromDate: de.toISOString(), toDate: ate.toISOString() }, resultsLimit: 5000, propertySelector: { fields: ["dateTime", "latitude", "longitude"] } }).catch(() => []);
  let melhor: any = null;
  for (const p of lr || []) {
    if (!p.latitude && !p.longitude) continue;
    const z = maisPerto(bs, p.latitude, p.longitude);
    if (!melhor || z.m < melhor.m) melhor = { ...z, em: p.dateTime, lat: p.latitude, lng: p.longitude };
    if (z.m <= BASE_FOLGA_M) return { dentro: true, ...melhor };
  }
  return { dentro: false, ...(melhor || {}), n: (lr || []).length };
}
async function naBase(deviceId: string, lat?: number, lng?: number, prec?: number) {
  let gp: { lat: number; lng: number; em: string | null; idade_s: number | null } | null = null;
  try {
    const s = (await gt("Get", { typeName: "DeviceStatusInfo", search: { deviceSearch: { id: deviceId } }, resultsLimit: 1 }))?.[0];
    if (s?.latitude != null && s?.longitude != null) gp = { lat: s.latitude, lng: s.longitude, em: s.dateTime || null, idade_s: s.dateTime ? Math.round((Date.now() - new Date(s.dateTime).getTime()) / 1000) : null };
  } catch { /* sem Geotab */ }
  const cel = lat != null && lng != null && isFinite(lat) && isFinite(lng) ? { lat, lng, prec: prec != null && isFinite(prec) ? Math.round(prec) : null } : null;
  const bs = await bases();
  if (!bs.length) return { ok: true, sem_bases: true };
  const fresco = !!gp && gp.idade_s != null && gp.idade_s <= GEOTAB_FRESCO_S;
  const det: any = { geotab: gp, geotab_fresco: fresco, celular: cel };
  if (gp) { const z = maisPerto(bs, gp.lat, gp.lng); det.geotab_base = z; if (z.m <= BASE_FOLGA_M) return { ok: true, fonte: "geotab", base: z.nome, distancia_m: z.m, ...det }; }
  if (cel) {
    const z = maisPerto(bs, cel.lat, cel.lng); det.celular_base = z;
    const folga = BASE_FOLGA_M + Math.min(cel.prec ?? 0, 150);
    if ((cel.prec == null || cel.prec <= 400) && z.m <= folga) return { ok: true, fonte: "celular", base: z.nome, distancia_m: z.m, ...det };
  }
  const rec = await pontosNaBase(deviceId, new Date(Date.now() - 30 * 60e3), new Date(), bs); det.recentes = rec;
  if (rec.dentro) return { ok: true, fonte: "geotab_recente", base: rec.nome, distancia_m: rec.m, ...det };
  const ref = cel ? det.celular_base : det.geotab_base;
  if (!fresco) return { ok: false, sem_sinal: true, base: ref?.nome, distancia_m: ref?.m, ...det };
  if (!gp && !cel) return { ok: false, sem_posicao: true, ...det };
  return { ok: false, base: det.geotab_base?.nome ?? ref?.nome, distancia_m: det.geotab_base?.m ?? ref?.m, ...det };
}
const kmTxt = (m: number) => m < 1000 ? m + " m" : (m / 1000).toFixed(1).replace(".", ",") + " km";

// certifica as inspeções anteriores do carro que ficaram sem certificação (ex.: feitas no Geotab Drive)
async function certificaAnteriores(deviceId: string, driverId: string) {
  const ls = await gt("Get", { typeName: "DVIRLog", search: { deviceSearch: { id: deviceId }, fromDate: iso(new Date(Date.now() - 30 * 864e5)), toDate: iso() }, resultsLimit: 100 });
  const pend = (ls || []).filter((l: any) => !l.certifyDate && (l.dVIRDefects || []).length).sort((a: any, b: any) => String(b.dateTime).localeCompare(String(a.dateTime)));
  if (!pend.length) return { ok: false, pendentes: 0, quando: "" };
  const quando = new Date(pend[0].dateTime).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const ids: string[] = [];
  try {
    for (const l of pend) {
      await gt("Set", { typeName: "DVIRLog", entity: { ...l, certifiedBy: { id: driverId }, certifyDate: iso(), certifyRemark: "Certificada pelo app Minha Rota antes da nova inspeção" } });
      ids.push(l.id);
    }
    return { ok: true, pendentes: pend.length, certificadas: ids, quando };
  } catch (e) {
    return { ok: false, pendentes: pend.length, certificadas: ids, quando, erro: (e as Error).message };
  }
}

async function ultimaInspecao(deviceId: string) {
  const ls = await gt("Get", { typeName: "DVIRLog", search: { deviceSearch: { id: deviceId }, fromDate: iso(new Date(Date.now() - 30 * 864e5)), toDate: iso() }, resultsLimit: 100 });
  return (ls || []).sort((a: any, b: any) => String(b.dateTime).localeCompare(String(a.dateTime)))[0] || null;
}

let DEVS: { t: number; l: any[] } = { t: 0, l: [] };
async function carros() {
  if (Date.now() - DEVS.t < 3600e3 && DEVS.l.length) return DEVS.l;
  const ds = await gt("Get", { typeName: "Device", resultsLimit: 1000, propertySelector: { fields: ["id", "name", "licensePlate", "activeTo"] } });
  const agora = new Date();
  DEVS = { t: Date.now(), l: (ds || []).filter((d: any) => !d.activeTo || new Date(d.activeTo) > agora).map((d: any) => {
    const nome = String(d.name || "");
    return { id: d.id, placa: String(d.licensePlate || nome.split("|")[0] || "").trim(), modelo: (nome.split("|")[1] || "").trim() };
  }) };
  return DEVS.l;
}
let LISTA: { t: number; s: any[] } = { t: 0, s: [] };
async function checklist() {
  if (Date.now() - LISTA.t < 6 * 3600e3 && LISTA.s.length) return LISTA.s;
  const g = (await gt("Get", { typeName: "Group", search: { id: LISTA_INSPECAO }, resultsLimit: 1 }))?.[0];
  const s = (g?.children || []).map((sec: any) => ({
    id: sec.id, nome: sec.name,
    itens: (sec.children || []).map((i: any) => ({ id: i.id, nome: i.name, critico: i.severity === "Critical" })).sort((a: any, b: any) => a.nome.localeCompare(b.nome, "pt-BR")),
  })).sort((a: any, b: any) => a.nome.localeCompare(b.nome, "pt-BR", { numeric: true }));
  LISTA = { t: Date.now(), s };
  return s;
}

// Confere depois as rotas finalizadas "sem sinal": quando o Geotab descarrega os pontos guardados, vê se o carro estava na base
// entre 60 min antes e 10 min depois do pedido. Sem dados novos, espera até 24 h e marca "sem_dados".
async function conferirBase() {
  const ab = (await rpc("srv_base_abertas", {})) || [];
  const bs = await bases(); const res: any[] = [];
  for (const p of ab) {
    const em = new Date(p.em);
    if (Date.now() - em.getTime() < 5 * 60e3) continue;
    const rec = await pontosNaBase(p.device_id, new Date(em.getTime() - 60 * 60e3), new Date(em.getTime() + 10 * 60e3), bs);
    let st = await gt("Get", { typeName: "DeviceStatusInfo", search: { deviceSearch: { id: p.device_id } }, resultsLimit: 1 }).then((x: any) => x?.[0]).catch(() => null);
    const chegou = st?.dateTime && new Date(st.dateTime) > new Date(em.getTime() + 10 * 60e3);
    let r: string | null = null;
    if (rec.dentro) r = "na_base";
    else if (chegou) r = "fora";
    else if (Date.now() - em.getTime() > 24 * 3600e3) r = "sem_dados";
    if (r) { await rpc("srv_base_fechar", { p_id: p.id, p_res: r, p_base: rec.nome || null, p_m: rec.m ?? null, p_det: { conferencia: { em: rec.em, lat: rec.lat, lng: rec.lng, pontos: rec.n ?? null } } }); await log(p.motorista_id, "base_conferida", r === "na_base", { id: p.id, placa: p.placa, resultado: r, base: rec.nome, distancia_m: rec.m }); }
    res.push({ id: p.id, resultado: r });
  }
  return { ok: true, conferidas: res };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let mid: number | null = null;
  try {
    const b = await req.json().catch(() => ({}));
    const { token, acao } = b;
    if (acao === "conferir_base") return out(await conferirBase());
    if (!token || !acao) return out({ ok: false, erro: "Pedido inválido." });
    const me = await rpc("srv_mot", { p_token: token });
    if (!me?.id) return out({ ok: false, erro: "sessao" });
    mid = me.id;
    // visualização da Logística (aberta pela Central): só leitura
    if (me.leitura && !["estado", "rota", "diag_foto"].includes(acao)) return out({ ok: false, leitura: true, erro: "Visualização da Logística: aqui só dá para ver. Nada é alterado." });
    const turno = me.turno;
    const terc = me.tipo === "terceiro";
    // terceirizado: toda ação com GPS do celular também vira posição (reserva para quando o Traccar não manda)
    if (terc && turno && !me.leitura && b.lat != null && b.lng != null && isFinite(+b.lat) && isFinite(+b.lng))
      await rpc("srv_gps_ponto", { p_codigo: null, p_mot: me.id, p_lat: +b.lat, p_lng: +b.lng, p_em: null, p_vel: null, p_prec: b.prec != null ? +b.prec : null, p_bat: null, p_fonte: "app" });
    if (acao === "posicao") return out({ ok: true });
    if (acao === "diag_foto") { try { const did = /^b[0-9A-Za-z]{1,8}$/.test(String(b.device || "")) ? String(b.device) : (turno?.device_id || ""); if (!did) return out({ ok: false, erro: "Informe o id do carro (device)." }); return out({ ok: true, r: await diagFotoGeotab(did, me.geotab_id) }); } catch (e) { return out({ ok: false, erro: (e as Error).message }); } }

    if (terc && acao === "entrar") {
      if (turno) return out({ ok: true, turno });
      // terceirizado sem placa no cadastro: informa a placa no app (fica salva e a Logística vê no cadastro)
      if (!me.placa) {
        if (!b.placa) return out({ ok: false, sem_placa: true, erro: "Informe a placa do seu carro para iniciar o plantão." });
        const pp = await rpc("srv_mot_placa", { p_id: me.id, p_placa: String(b.placa) });
        if (!pp?.ok) return out({ ok: false, sem_placa: true, erro: pp?.erro || "Não foi possível salvar a placa." });
        me.placa = pp.placa;
        await log(me.id, "terceiro_placa", true, { placa: me.placa });
      }
      const t = await rpc("srv_mot_turno", { p: { motorista_id: me.id, device_id: null, placa: me.placa, verif: { terceiro: true, gps: b.lat != null }, inspecao_id: "terceiro" } });
      if (b.lat != null && b.lng != null) await rpc("srv_gps_ponto", { p_codigo: null, p_mot: me.id, p_lat: +b.lat, p_lng: +b.lng, p_em: null, p_vel: null, p_prec: null, p_bat: null, p_fonte: "app" });
      await log(me.id, "terceiro_entrar", true, { placa: me.placa });
      return out({ ok: true, turno: t, checklist: null });
    }
    if (terc && acao === "sair") {
      if (!turno) return out({ ok: true });
      const t = await rpc("srv_mot_turno", { p: { id: turno.id, saiu_em: new Date().toISOString() } });
      await log(me.id, "terceiro_sair", true, { placa: turno.placa });
      return out({ ok: true, turno: t });
    }
    if (terc && (acao === "carros" || acao === "inspecao")) return out({ ok: false, erro: "Terceirizado não escolhe carro nem faz inspeção no app." });

    if (acao === "estado") {
      let lista = null;
      if (turno && !turno.inspecao_id && !terc) lista = await checklist();
      return out({ ok: true, nome: me.nome, turno, checklist: lista, tipo: me.tipo || "solar", placa: me.placa || null, empresa: me.empresa || null });
    }

    if (acao === "carros") {
      const [ds, st, dc] = await Promise.all([
        carros(),
        gt("Get", { typeName: "DeviceStatusInfo", resultsLimit: 1000 }),
        me.geotab_id ? gt("Get", { typeName: "DriverChange", search: { userSearch: { id: me.geotab_id }, fromDate: iso(new Date(Date.now() - 30 * 864e5)), toDate: iso(), includeOverlappedChanges: true }, resultsLimit: 100 }) : Promise.resolve([]),
      ]);
      const pos = new Map<string, any>();
      (st || []).forEach((s: any) => s.device?.id && pos.set(s.device.id, s));
      const ult = (dc || []).filter((d: any) => d.type === "Driver" && d.device?.id).sort((a: any, b: any) => String(b.dateTime).localeCompare(String(a.dateTime)))[0];
      const lat = +b.lat, lng = +b.lng, temGps = isFinite(lat) && isFinite(lng) && b.lat != null;
      const l = ds.map((d: any) => {
        const s = pos.get(d.id);
        const m = temGps && s?.latitude != null ? dist(lat, lng, s.latitude, s.longitude) : null;
        return { ...d, distancia_m: m, sinal_em: s?.dateTime || null, sugerido: ult?.device?.id === d.id };
      }).sort((a: any, b: any) => (+b.sugerido - +a.sugerido) || ((a.distancia_m ?? 1e9) - (b.distancia_m ?? 1e9)) || a.placa.localeCompare(b.placa));
      return out({ ok: true, carros: l, gps: temGps });
    }

    if (acao === "entrar") {
      if (turno) return out({ ok: false, erro: "Você já está no carro " + turno.placa + ". Encerre o plantão antes de trocar." });
      if (!me.geotab_id) return out({ ok: false, erro: "Seu cadastro ainda não está ligado ao Geotab. Fale com a logística." });
      const dv = (await carros()).find((d: any) => d.id === b.device);
      if (!dv) return out({ ok: false, erro: "Carro não encontrado." });
      let m: number | null = null;
      if (b.lat != null && b.lng != null) {
        const s = (await gt("Get", { typeName: "DeviceStatusInfo", search: { deviceSearch: { id: dv.id } }, resultsLimit: 1 }))?.[0];
        if (s?.latitude != null) m = dist(+b.lat, +b.lng, s.latitude, s.longitude);
      }
      const dcId = await gt("Add", { typeName: "DriverChange", entity: { device: { id: dv.id }, driver: { id: me.geotab_id }, type: "Driver", dateTime: iso() } });
      const t = await rpc("srv_mot_turno", { p: { motorista_id: me.id, device_id: dv.id, placa: dv.placa, entrou_dc: dcId, distancia_m: m, verif: { gps: b.lat != null, distancia_m: m, longe: m != null && m > 500 } } });
      await log(me.id, "geotab_entrar", true, { placa: dv.placa, dc: dcId, distancia_m: m });
      return out({ ok: true, turno: t, checklist: await checklist() });
    }

    if (acao === "inspecao") {
      if (!turno) return out({ ok: false, erro: "Entre no carro primeiro." });
      if (turno.inspecao_id) return out({ ok: true, turno, ja: true });
      const lista = await checklist();
      const itens = new Map<string, any>();
      lista.forEach((s: any) => s.itens.forEach((i: any) => itens.set(i.id, { ...i, secao: s.nome })));
      const total = itens.size;
      const resp = b.respostas || {};
      if (Object.keys(resp).length < total) return out({ ok: false, erro: "Responda todos os itens antes de enviar." });
      const prob = Object.entries(resp).filter(([, v]: any) => v && v.ok === false).map(([id, v]: any) => ({ id, obs: String(v.obs || "").trim().slice(0, 500), foto: typeof v.foto === "string" && v.foto.length > 100 ? v.foto : null }));
      if (prob.some((p) => !p.obs)) return out({ ok: false, erro: "Descreva cada problema marcado." });
      const dt = iso();
      const fotos = new Map<string, string>(), anexos = new Map<string, string>(), fotoErro: string[] = [];
      for (const p of prob) {
        if (!p.foto) continue;
        // 1) arquivo direto no Geotab (anexo da observação do defeito); 2) cópia no Minha Rota, que a Central usa para mostrar a foto
        const mid = await anexaFotoGeotab(p.foto, `inspecao-${turno.placa}-${p.id}.jpg`, turno.device_id, me.geotab_id, me.id);
        if (mid) anexos.set(p.id, mid);
        try { fotos.set(p.id, await guardaFoto(p.foto, turno.placa + "/" + dt.slice(0, 10))); }
        catch (e) { if (!mid) fotoErro.push(itens.get(p.id)?.nome || p.id); await log(me.id, "foto_inspecao", false, (e as Error).message); }
      }
      // com o anexo no Geotab não vai link no texto; sem anexo, o link continua como reserva
      const novosDef = () => prob.map((p) => ({ defect: { id: p.id }, defectRemarks: [{ remark: p.obs + (!anexos.has(p.id) && fotos.has(p.id) ? " · Foto: " + fotos.get(p.id) : ""), dateTime: dt, user: { id: me.geotab_id }, ...(anexos.has(p.id) ? { mediaFiles: [{ id: anexos.get(p.id) }] } : {}) }] }));
      // carregar = repete os defeitos que vêm da inspeção anterior do carro (o Geotab exige, como faz o Geotab Drive)
      const novoDvir = async (carregar: boolean) => {
        let lista: any[] = novosDef();
        if (carregar) {
          const ant = await ultimaInspecao(turno.device_id);
          const herd = (ant?.dVIRDefects || []).map((d: any) => { const { dVIRLog, ...r } = d; return r; });
          const ids = new Set(herd.map((d: any) => d.defect?.id));
          lista = [...herd.map((d: any) => { const n = lista.find((x) => x.defect.id === d.defect?.id); return n ? { ...d, defectRemarks: [...(d.defectRemarks || []), ...n.defectRemarks] } : d; }),
                   ...lista.filter((x) => !ids.has(x.defect.id))];
        }
        return gt("Add", { typeName: "DVIRLog", entity: {
          device: { id: turno.device_id }, driver: { id: me.geotab_id }, dateTime: dt, logType: "PreTrip",
          defectList: { id: LISTA_INSPECAO }, isInspectedByDriver: true, driverRemark: "Inspeção feita pelo app Minha Rota",
          dVIRDefects: lista,
        } });
      };
      let dvirId: string;
      try { dvirId = await novoDvir(false); }
      catch (e) {
        const m1 = (e as Error).message;
        // o Geotab exige: (1) a inspeção anterior do carro certificada e (2) os defeitos dela repetidos na nova.
        // No Geotab Drive o motorista seguinte faz isso; aqui o app faz o mesmo em nome dele e tenta de novo.
        if (!/not certified|outstanding/i.test(m1)) throw e;
        if (/not certified/i.test(m1)) {
          const cert = await certificaAnteriores(turno.device_id, me.geotab_id);
          await log(me.id, "geotab_certifica_anterior", cert.ok, { placa: turno.placa, ...cert });
          if (!cert.ok) return out({ ok: false, erro: `A inspeção anterior deste carro${cert.quando ? " (" + cert.quando + ")" : ""} ainda não foi certificada no Geotab e o app não conseguiu certificar. Certifique pelo Geotab Drive ou avise a Logística.` });
        }
        try { dvirId = await novoDvir(false); }
        catch (e2) {
          if (!/outstanding/i.test((e2 as Error).message)) throw e2;
          dvirId = await novoDvir(true);
          await log(me.id, "geotab_defeitos_herdados", true, { placa: turno.placa, dvir: dvirId });
        }
      }
      const def = prob.map(({ foto, ...p }) => ({ ...p, foto: fotos.get(p.id) || null, nome: itens.get(p.id)?.nome, secao: itens.get(p.id)?.secao, critico: !!itens.get(p.id)?.critico }));
      const critico = def.some((d) => d.critico);
      const t = await rpc("srv_mot_turno", { p: { id: turno.id, inspecao_id: dvirId, inspecao_em: dt, defeitos: def, critico } });
      await log(me.id, "geotab_inspecao", true, { placa: turno.placa, dvir: dvirId, defeitos: def.length, critico, fotos: fotos.size, anexos_geotab: anexos.size, fotos_falharam: fotoErro.length });
      return out({ ok: true, turno: t, fotos_falharam: fotoErro });
    }

    if (acao === "sair") {
      if (!turno) return out({ ok: true });
      const dcId = await gt("Add", { typeName: "DriverChange", entity: { device: { id: turno.device_id }, driver: "UnknownDriverId", type: "Driver", dateTime: iso() } });
      const t = await rpc("srv_mot_turno", { p: { id: turno.id, saiu_em: new Date().toISOString(), saiu_dc: dcId } });
      await log(me.id, "geotab_sair", true, { placa: turno.placa, dc: dcId });
      return out({ ok: true, turno: t });
    }

    // ---------- rota (SimpliRoute) ----------
    if (acao === "rota") {
      if (!me.sr_id) return out({ ok: false, erro: "Seu cadastro ainda não está ligado ao SimpliRoute. Fale com a logística." });
      const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(b.dia || "")) ? b.dia : diaSP();
      const [rotas, obs] = await Promise.all([rotasDoMotorista(me.sr_id, dia), observacoes()]);
      return out({ ok: true, dia, rotas, motivos: obs });
    }
    if (["rota_iniciar", "rota_finalizar", "checkin", "checkout", "foto_reenviar"].includes(acao)) {
      if (!me.sr_id) return out({ ok: false, erro: "Seu cadastro ainda não está ligado ao SimpliRoute." });
      const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(b.dia || "")) ? b.dia : diaSP();
      const rotas = await rotasDoMotorista(me.sr_id, dia);
      const la6 = c6(b.lat), lo6 = c6(b.lng);
      const lat = la6 != null ? String(la6) : undefined, lng = lo6 != null ? String(lo6) : undefined;
      if (acao === "rota_iniciar" || acao === "rota_finalizar") {
        const r = rotas.find((x: any) => x.id === String(b.rota));
        if (!r) return out({ ok: false, erro: "Rota não encontrada para você hoje." });
        if (acao === "rota_iniciar" && !turno?.inspecao_id) return out({ ok: false, erro: "Faça a inspeção do carro antes de iniciar a rota." });
        // carro Solar (plantão aberto no Geotab pelo app): só finaliza na base. Terceirizado (sem carro Solar) não entra na regra.
        if (acao === "rota_finalizar" && turno?.device_id) {
          const nb: any = await naBase(turno.device_id, b.lat != null ? +b.lat : undefined, b.lng != null ? +b.lng : undefined, b.prec != null ? +b.prec : undefined);
          const semSinalOk = !nb.ok && nb.sem_sinal && b.sem_sinal === true;
          await log(me.id, "base_finalizar", !!nb.ok || semSinalOk, { placa: turno.placa, rota: r.id, forcado_sem_sinal: semSinalOk, ...nb });
          if (!nb.ok && !semSinalOk) {
            if (nb.sem_sinal) return out({ ok: false, fora_base: true, sem_sinal: true, erro: "O carro está sem sinal (comum no estacionamento subterrâneo) e não deu para confirmar que ele está na base." });
            return out({ ok: false, fora_base: true, erro: nb.sem_posicao
              ? "Não consegui confirmar a posição do carro. Ligue a localização do celular e tente de novo na base."
              : `O carro está a ${kmTxt(nb.distancia_m)} da ${nb.base}. Só é possível finalizar a rota depois de chegar na base.` });
          }
          if (semSinalOk) await rpc("srv_base_pendente", { p: { mot: me.id, placa: turno.placa, device: turno.device_id, rota: r.id, ultima: nb.geotab?.em || "", lat: nb.celular?.lat ?? nb.geotab?.lat ?? null, lng: nb.celular?.lng ?? nb.geotab?.lng ?? null, motorista: me.nome || null } });
        }
        await sr("POST", "/v1/events/register/", { date_time: iso(), latitude: lat, longitude: lng, route_id: r.id, type: acao === "rota_iniciar" ? "ROUTE_STARTED" : "ROUTE_FINISHED" });
        await log(me.id, "sr_" + acao, true, { rota: r.id });
        return out({ ok: true, rotas: await rotasDoMotorista(me.sr_id, dia) });
      }
      const v = rotas.flatMap((r: any) => r.visitas.map((x: any) => ({ ...x, rota: r }))).find((x: any) => String(x.id) === String(b.visita));
      if (!v) return out({ ok: false, erro: "Visita não encontrada na sua rota." });
      if (v.rota.status !== "started") return out({ ok: false, erro: "Inicie a rota antes." });
      if (acao === "checkin") {
        const ci = { checkin_time: iso(), checkin_latitude: la6, checkin_longitude: lo6 };
        try { await sr("POST", `/v1/mobile/visit/${v.id}/checkin/`, ci, "integracao"); }
        catch (e) {
          // se o SimpliRoute recusar (400), registra o motivo e tenta de novo sem as coordenadas
          if (!/SimpliRoute 400/.test((e as Error).message)) throw e;
          await log(me.id, "sr_checkin_400", false, (e as Error).message);
          await sr("POST", `/v1/mobile/visit/${v.id}/checkin/`, { checkin_time: ci.checkin_time }, "integracao");
        }
        await log(me.id, "sr_checkin", true, { visita: v.id });
        return out({ ok: true, rotas: patchVisita(rotas, v.id, { checkin: ci.checkin_time }) });
      }
      // reenvio da foto de uma visita que já teve check-out (quando o envio falhou antes)
      if (acao === "foto_reenviar") {
        const fs = listaFotos(b);
        if (!fs.length) return out({ ok: false, erro: "Tire a foto do protocolo." });
        if (!v.checkout) return out({ ok: false, erro: "Finalize a visita antes de enviar a foto." });
        const falhas: number[] = [];
        for (let i = 0; i < fs.length; i++) { if (!(await enviaFotoSR(+v.id, fs[i], `minharota-${v.id}-p${i + 1}.jpg`, me.id))) { falhas.push(i); await guardaProtocolo(fs[i], +v.id, dia); } }
        return out({ ok: !falhas.length, foto: !falhas.length, falharam: falhas, erro: falhas.length ? "O SimpliRoute não aceitou " + (falhas.length === fs.length ? "a foto" : "todas as páginas") + " agora. Tente de novo em instantes ou avise a Logística." : undefined });
      }
      // checkout
      const status = b.status === "failed" ? "failed" : "completed";
      const txt = String(b.comentario || "").trim().slice(0, 400);
      const motivo = b.motivo ? (await observacoes()).find((o: any) => String(o.id) === String(b.motivo)) : null;
      if (status === "failed" && !motivo) return out({ ok: false, erro: "Escolha o motivo." });
      // só entrega leva foto do protocolo (várias páginas); visita comum não tem foto nem assinatura
      const fotos = ehEntrega(v.tipo) ? listaFotos(b) : [];
      const temFoto = fotos.length > 0;
      // entrega realizada: o protocolo assinado é obrigatório (conferido aqui, não só no app)
      if (status === "completed" && ehEntrega(v.tipo) && !temFoto) return out({ ok: false, erro: "Anexe a foto do protocolo assinado para finalizar a entrega." });
      const corpo: any = { status, checkout_time: iso(), checkout_latitude: la6, checkout_longitude: lo6,
        checkout_comment: `[Minha Rota · ${me.nome}]` + (motivo ? " " + motivo.nome + "." : "") + (txt ? " " + txt : "") };
      if (motivo?.sr) corpo.checkout_observation = motivo.id;
      if (!v.checkin) await sr("POST", `/v1/mobile/visit/${v.id}/checkin/`, { checkin_time: iso(), checkin_latitude: la6, checkin_longitude: lo6 }, "integracao").catch(() => {});
      await sr("POST", `/v1/mobile/visit/${v.id}/checkout/`, corpo, "integracao");
      // foto: depois do check-out, como arquivo anexado à visita (sem link no comentário)
      let fotoOk: boolean | null = null, guardada = false, enviadas = 0;
      if (temFoto) {
        // páginas enviadas em paralelo (a ordem de chegada não importa)
        const res = await Promise.all(fotos.map(async (f, i) => {
          if (await enviaFotoSR(+v.id, f, `minharota-${v.id}-p${i + 1}.jpg`, me.id)) return true;
          if (await guardaProtocolo(f, +v.id, dia)) guardada = true;
          return false;
        }));
        enviadas = res.filter(Boolean).length;
        fotoOk = enviadas === fotos.length;
      }
      await log(me.id, "sr_checkout", true, { visita: v.id, tipo: v.tipo || "", status, paginas: fotos.length, enviadas, guardada });
      return out({ ok: true, foto: fotoOk, paginas: fotos.length, enviadas, foto_guardada: guardada, rotas: patchVisita(rotas, v.id, { status, checkin: v.checkin || corpo.checkout_time, checkout: corpo.checkout_time }) });
    }

    return out({ ok: false, erro: "Ação desconhecida." });
  } catch (e) {
    const msg = (e as Error).message || "Erro inesperado.";
    if (mid) await log(mid, "erro", false, msg);
    const curto = msg.split(" ¦ ")[0];
    return out({ ok: false, erro: /^(Geotab|SimpliRoute)/.test(curto) ? "Não consegui falar com o " + curto.split(/[: ]/)[0] + " agora (" + curto + "). Tente de novo ou avise a logística." : curto });
  }
});
