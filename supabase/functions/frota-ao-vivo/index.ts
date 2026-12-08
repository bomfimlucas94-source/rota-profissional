// Central → "Frota ao vivo": rotas médicas e de enfermagem do dia (SimpliRoute, campo equipe) + posição dos carros da frota (MyGeotab).
// Terceirizado com o Minha Rota: posição pelo celular do motorista (Traccar Client), só durante o plantão.
// Credenciais: simpliroute_token, geotab_user e geotab_password no cofre do banco (lidas só aqui, com a chave de serviço).
// O planejamento do SimpliRoute cria cópias das visitas sem visit_type (mesmo reference): elas contam como médicas.
// direcao: rumo do carro em graus (0 = norte), para o carrinho do mapa apontar para onde ele vai.
// pontos: todas as paradas de cada rota (ordem, situação, previsão, janela, baixa) para o mapa e a lista ao clicar no card.
const SR = "https://api.simpliroute.com";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GD = "Solar_cuidados";
let GU = "", GP = "";

async function rpc(fn: string, args: unknown, key: string) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function sr(path: string, tk: string) {
  const r = await fetch(SR + path, { headers: { Authorization: "Token " + tk, "Content-Type": "application/json" } });
  if (!r.ok) throw new Error("SimpliRoute respondeu " + r.status);
  return r.json();
}
const arr = (x: any) => (Array.isArray(x) ? x : x?.results || []);
const semCod = (s: string) => String(s || "").replace(/^\s*\d+\s*\|\s*/, "").trim();
const hm = (t: unknown) => { const m = String(t ?? "").match(/(\d{2}):(\d{2})/); return m ? m[1] + ":" + m[2] : ""; };
const LIXO = /\b(apt|apto|ap|bloco|bl|casa|lt|lote|fundos|interfone|entrada|condom|sala|loja|cobertura|port[aã]o|qd|quadra|rua|avenida|av|estrada|travessa)\b/i;
const bairro = (a: string) => {
  const p = String(a || "").split(" - ").map((s) => s.replace(/^[-\s]+|[-\s]+$/g, "")).filter(Boolean);
  for (let i = p.length - 1; i > 0; i--) if (/^[A-Z]{2}\b/.test(p[i])) { const b = p[i - 1].split(",")[0].trim(); if (b && !LIXO.test(b) && !/\d/.test(b)) return b; }
  for (let i = 1; i < p.length; i++) { const b = p[i].split(",")[0].trim(); if (b && !LIXO.test(b) && !/\d/.test(b)) return b; }
  return "";
};
const nrm = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(["da", "de", "do", "das", "dos", "e"]);
const toks = (s: string) => nrm(s).split(" ").filter((w) => w && !STOP.has(w));
function casa(a: string, b: string) {
  const x = toks(a), y = toks(b);
  if (!x.length || !y.length) return false;
  if (x.join(" ") === y.join(" ")) return true;
  if (x[0] !== y[0] || x[x.length - 1] !== y[y.length - 1]) return false;
  const [c, l] = x.length < y.length ? [x, y] : [y, x];
  return c.every((w) => l.includes(w));
}
function dist(a: number, b: number, c: number, d: number) {
  const R = 6371, r = (x: number) => x * Math.PI / 180, dl = r(c - a), dg = r(d - b);
  const h = Math.sin(dl / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(dg / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 1.35 * 10) / 10;
}
// janela de atendimento da visita ("00:00"–"23:59" = sem janela)
const janela = (v: any) => {
  const de = hm(v.window_start), ate = hm(v.window_end);
  if ((!de && !ate) || (de === "00:00" && (ate === "23:59" || ate === "00:00"))) return null;
  return { de, ate };
};

// ---- MyGeotab ----
let SESS: { cred: any; srv: string } | null = null;
async function autentica() {
  if (!GU || !GP) { const k = await rpc("srv_geotab_cred", {}, SRV); GU = k?.u || ""; GP = k?.p || ""; }
  if (!GU || !GP) throw new Error("sem_geotab");
  const r = await fetch("https://my.geotab.com/apiv1", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method: "Authenticate", params: { database: GD, userName: GU, password: GP } }) }).then((r) => r.json());
  if (r.error) throw new Error("O Geotab recusou o login de leitura.");
  const srv = !r.result.path || r.result.path === "ThisServer" ? "my.geotab.com" : r.result.path;
  SESS = { cred: r.result.credentials, srv };
  await rpc("srv_geotab_set", { p_cred: SESS.cred, p_srv: srv }, SRV);
}
async function gt(method: string, params: Record<string, unknown>, tent = 0): Promise<any> {
  if (!SESS) {
    const g = await rpc("srv_geotab_get", {}, SRV);
    if (g?.credenciais) SESS = { cred: g.credenciais, srv: g.servidor || "my.geotab.com" };
    else await autentica();
  }
  const r = await fetch(`https://${SESS!.srv}/apiv1`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method, params: { ...params, credentials: SESS!.cred } }) }).then((r) => r.json());
  if (r.error) {
    const msg = JSON.stringify(r.error);
    if (tent === 0 && /InvalidUser|credentials|Session|DbUnavailable/i.test(msg)) { SESS = null; await autentica(); return gt(method, params, 1); }
    throw new Error("Erro no Geotab: " + (r.error.message || "desconhecido"));
  }
  return r.result;
}
let CACHE: { t: number; users: Map<string, string>; devs: Map<string, any> } | null = null;
async function cadastrosGeotab() {
  if (CACHE && Date.now() - CACHE.t < 3600e3) return CACHE;
  const [us, ds] = await Promise.all([
    gt("Get", { typeName: "User", search: { isDriver: true }, resultsLimit: 5000 }),
    gt("Get", { typeName: "Device", resultsLimit: 2000 }),
  ]);
  const users = new Map<string, string>(), devs = new Map<string, any>();
  (us || []).forEach((u: any) => users.set(u.id, [u.firstName, u.lastName].filter(Boolean).join(" ") || u.name));
  (ds || []).forEach((d: any) => devs.set(d.id, { placa: String(d.licensePlate || d.name || "").trim(), modelo: String(d.name || "").split("/")[0].trim() }));
  CACHE = { t: Date.now(), users, devs };
  return CACHE;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    const { token } = body;
    if (!token) return out({ ok: false, erro: "Pedido inválido." });
    const ck = await rpc("eq_check", { p_token: token }, ANON);
    if (!ck?.ok) return out({ ok: false, erro: "sessao" });
    // percurso real do carro (Geotab) entre duas horas, para comparar com o planejado
    if (body.acao === "trilha") {
      const dev = String(body.device || ""), de = new Date(body.de), ate = new Date(body.ate);
      if (!/^b[0-9A-Fa-f]+$/.test(dev) || isNaN(+de) || isNaN(+ate) || +ate <= +de || +ate - +de > 36 * 3600e3) return out({ ok: false, erro: "Pedido inválido." });
      const lr: any[] = await gt("Get", { typeName: "LogRecord", search: { deviceSearch: { id: dev }, fromDate: de.toISOString(), toDate: ate.toISOString() }, resultsLimit: 50000 });
      const L = (lr || []).filter((p) => p.latitude != null && p.longitude != null).sort((a, b) => String(a.dateTime).localeCompare(String(b.dateTime)));
      const passo = Math.max(1, Math.ceil(L.length / 2500));
      const pts = L.filter((_, i) => i % passo === 0 || i === L.length - 1).map((p) => [Math.round(+p.latitude * 1e5) / 1e5, Math.round(+p.longitude * 1e5) / 1e5, Math.round(new Date(p.dateTime).getTime() / 1000), Math.round(+p.speed || 0)]);
      return out({ ok: true, pts, total: L.length });
    }
    const tk = await rpc("sr_token_servico", {}, SRV);
    const agora = new Date();
    const dia = agora.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
    const ini = new Date(dia + "T00:00:00-03:00");

    // SimpliRoute: rotas médicas do dia
    const srP = (async () => {
      if (!tk) return { veics: [], skills: [], visitas: [], rts: [] };
      const [veics, skills, rts] = await Promise.all([
        sr(`/v1/plans/${dia}/vehicles/`, tk).catch(() => []),
        sr("/v1/routes/skills/", tk).catch(() => []),
        sr(`/v1/routes/routes/?planned_date=${dia}`, tk).catch(() => []),
      ]);
      let visitas: any[] = [], next: string | null = `/v1/routes/visits/paginated/?planned_date=${dia}&page_size=500`;
      for (let i = 0; next && i < 20; i++) {
        const p: any = await sr(/^https?:/.test(next) ? (() => { const u = new URL(next!); return u.pathname + u.search; })() : next, tk);
        visitas = visitas.concat(p.results || []); next = p.next;
      }
      return { veics, skills, visitas, rts };
    })();
    // Geotab: quem entrou em qual carro hoje + posição de todos os carros
    const gtP = (async () => {
      try {
        const cad = await cadastrosGeotab();
        const [dc, st] = await Promise.all([
          gt("Get", { typeName: "DriverChange", search: { fromDate: ini.toISOString(), toDate: agora.toISOString(), includeOverlappedChanges: true }, resultsLimit: 5000 }),
          gt("Get", { typeName: "DeviceStatusInfo", resultsLimit: 2000 }),
        ]);
        return { cad, dc: dc || [], st: st || [], erro: "" };
      } catch (e) { return { cad: null, dc: [], st: [], erro: (e as Error).message === "sem_geotab" ? "Geotab não configurado." : (e as Error).message }; }
    })();
    const [S, G] = await Promise.all([srP, gtP]);

    // motorista atual de cada carro (último login no MyGeotab Drive hoje)
    const devMot = new Map<string, { uid: string; nome: string; em: string }>();
    (G.dc as any[]).filter((d) => d.type === "Driver" && d.device?.id && d.driver?.id)
      .sort((a, b) => String(a.dateTime).localeCompare(String(b.dateTime)))
      .forEach((d) => devMot.set(d.device.id, { uid: d.driver.id, nome: G.cad?.users.get(d.driver.id) || "", em: d.dateTime }));
    const stDev = new Map<string, any>();
    (G.st as any[]).forEach((s) => s.device?.id && stDev.set(s.device.id, s));
    const carro = (devId: string) => {
      const s = stDev.get(devId), d = G.cad?.devs.get(devId) || {}, m = devMot.get(devId);
      return { device: devId, placa: d.placa || "", modelo: d.modelo || "", motorista: m?.nome || "", login_em: m?.em || null,
        lat: s?.latitude ?? null, lng: s?.longitude ?? null, velocidade: s ? Math.round(+s.speed || 0) : null, dirigindo: !!s?.isDriving,
        direcao: s?.bearing != null && isFinite(+s.bearing) ? Math.round(+s.bearing) : null,
        comunicando: s ? !!s.isDeviceCommunicating : null, posicao_em: s?.dateTime || null };
    };
    // terceirizado: posição pelo celular (consulta uma vez por motorista)
    const tercCache = new Map<string, any>();
    const carroTerceiro = async (nome: string) => {
      if (!tercCache.has(nome)) tercCache.set(nome, await rpc("srv_pos_terceiro", { p_motorista: nome }, SRV).catch(() => null));
      const tc = tercCache.get(nome);
      if (!tc?.terceiro || tc.lat == null) return null;
      const v = tc.velocidade != null ? Math.round(+tc.velocidade) : null;
      return { device: null, placa: tc.placa || "", modelo: "carro próprio", motorista: nome, login_em: null, lat: tc.lat, lng: tc.lng, velocidade: v, dirigindo: (v ?? 0) > 8, direcao: null,
        comunicando: Date.now() - new Date(tc.posicao_em).getTime() < 15 * 60e3, posicao_em: tc.posicao_em, fonte: "celular" };
    };

    const skN = new Map<number, string>();
    arr(S.skills).forEach((s: any) => skN.set(s.id, semCod(s.skill)));
    const rMeta = new Map<string, any>();
    arr(S.veics).forEach((v: any) => (v.routes || []).forEach((r: any) => rMeta.set(String(r.id), { veiculo: v.name || "", motorista: v.driver?.name || "" })));
    // status da rota no SimpliRoute (pending / started / finished) e hora em que o motorista iniciou
    const rSt = new Map<string, { status: string; inicio: string | null }>();
    arr(S.rts).forEach((r: any) => rSt.set(String(r.id), { status: String(r.status || ""), inicio: r.start_time || null }));
    // visita médica: tipo med_visit, ou cópia sem tipo cujo reference é de uma visita médica
    const medRefs = new Set((S.visitas as any[]).filter((v) => String(v.visit_type || "") === "med_visit" && v.reference).map((v) => String(v.reference)));
    const ehMed = (v: any) => String(v.visit_type || "") === "med_visit" || (!v.visit_type && !!v.reference && medRefs.has(String(v.reference)));
    // visita de enfermagem: enf_visit, avaliação e admissão (mesma regra do Roteador), e cópias sem tipo ligadas a elas
    const ENF = /^(enf_visit|avaliacao|admissao)/;
    const enfRefs = new Set((S.visitas as any[]).filter((v) => ENF.test(String(v.visit_type || "")) && v.reference).map((v) => String(v.reference)));
    const ehEnf = (v: any) => ENF.test(String(v.visit_type || "")) || (!v.visit_type && !!v.reference && enfRefs.has(String(v.reference)));
    const porRota = new Map<string, any[]>();
    for (const v of S.visitas) {
      if ((!ehMed(v) && !ehEnf(v)) || !v.route) continue;
      const rid = String(v.route);
      if (!porRota.has(rid)) porRota.set(rid, []);
      porRota.get(rid)!.push(v);
    }
    const usados = new Set<string>();
    const rotas: any[] = [];
    for (const [rid, vs] of porRota) {
      const m = rMeta.get(rid) || {};
      const rs = rSt.get(rid);
      vs.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || String(a.estimated_time_arrival).localeCompare(String(b.estimated_time_arrival)));
      const feito = (v: any) => ["completed", "failed", "partial"].includes(String(v.status));
      const medicos = [...new Set(vs.flatMap((v) => [...(v.skills_required || []), ...(v.skills_optional || [])].map((i: number) => skN.get(i)).filter(Boolean)))];
      const prox = vs.find((v) => !feito(v));
      const ult = vs.filter((v) => v.checkout_time).sort((a, b) => String(b.checkout_time).localeCompare(String(a.checkout_time)))[0];
      // carro: pelo login do motorista da rota no MyGeotab Drive
      let c: any = null;
      if (m.motorista) for (const [dev, mm] of devMot) if (casa(mm.nome, m.motorista)) { if (!c || String(mm.em) > String(c.login_em)) c = carro(dev); }
      if (c) usados.add(c.device);
      else if (m.motorista) c = await carroTerceiro(m.motorista);
      let km = null, min = null;
      if (c && c.lat != null && prox?.latitude) {
        km = dist(c.lat, c.lng, +prox.latitude, +prox.longitude);
        min = Math.max(1, Math.round(km / (c.dirigindo && c.velocidade > 15 ? c.velocidade : 25) * 60));
      }
      const pontos = vs.map((v, i) => {
        const s = String(v.status || "pending");
        return { o: i + 1, nome: String(v.title || "").trim(), bairro: bairro(v.address),
          lat: v.latitude ? +v.latitude : null, lng: v.longitude ? +v.longitude : null,
          st: s === "completed" ? "ok" : s === "failed" || s === "partial" ? "falha" : "pend",
          prev: hm(v.estimated_time_arrival), jan: janela(v), baixa: v.checkout_time || null,
          // motivo da falha: vem do comentário do checkout (sem o prefixo "[Minha Rota · nome]")
          motivo: (s === "failed" || s === "partial") ? (String(v.checkout_comment || "").replace(/^\s*\[[^\]]*\]\s*/, "").trim().slice(0, 300) || null) : null };
      });
      const nEnf = vs.filter(ehEnf).length, equipe = nEnf > vs.length - nEnf ? "enfermagem" : "medica";
      rotas.push({
        route_id: rid, equipe, veiculo: m.veiculo || "", motorista: m.motorista || "", medicos,
        sr_status: rs?.status || "", sr_inicio: rs?.inicio || null,
        total: vs.length, feitas: vs.filter((v) => String(v.status) === "completed").length, falhas: vs.filter((v) => ["failed", "partial"].includes(String(v.status))).length,
        inicio_prev: hm(vs[0]?.estimated_time_arrival), fim_prev: hm(vs[vs.length - 1]?.estimated_time_arrival),
        ult_checkout: ult?.checkout_time || null,
        prox: prox ? { ordem: vs.indexOf(prox) + 1, hora: hm(prox.estimated_time_arrival), bairro: bairro(prox.address), lat: prox.latitude ? +prox.latitude : null, lng: prox.longitude ? +prox.longitude : null } : null,
        carro: c, km, min, pontos,
      });
    }
    rotas.sort((a, b) => a.veiculo.localeCompare(b.veiculo, "pt-BR", { numeric: true }));
    // demais carros da frota com login hoje (contexto no mapa)
    const outros = [...devMot.keys()].filter((d) => !usados.has(d)).map(carro).filter((c) => c.lat != null);
    return out({ ok: true, dia, agora: agora.toISOString(), rotas, outros, geotab_erro: G.erro, simpliroute: !!tk });
  } catch (e) {
    return out({ ok: false, erro: "Não foi possível montar o painel agora (" + (e as Error).message + ")." });
  }
});
