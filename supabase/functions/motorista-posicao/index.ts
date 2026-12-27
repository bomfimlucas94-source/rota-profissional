// Minha Rota → posição ao vivo do carro do motorista da rota (MyGeotab), tempo de chegada pelas ruas e telefone do carro (cadastrado pela placa).
// Terceirizado com o Minha Rota: posição pelo celular do motorista (app Traccar Client ou o próprio Minha Rota).
// Segredos: GEOTAB_USER, GEOTAB_PASSWORD (ou, no cofre do banco, geotab_user / geotab_password) (e opcional GEOTAB_DATABASE, padrão Solar_cuidados).
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
let GU = Deno.env.get("GEOTAB_USER") || "", GP = Deno.env.get("GEOTAB_PASSWORD") || "";
const GD = Deno.env.get("GEOTAB_DATABASE") || "Solar_cuidados";
const TRANSITO = 1.35; // a rota pelas ruas não considera trânsito; margem para o Rio

async function rpc(fn: string, args: unknown, key: string) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
// telefone do carro: cadastrado na Central (Contato dos motoristas) com a placa no lugar do nome
async function fonePlaca(placa: string | null | undefined) {
  if (!placa) return null;
  try { const f = await rpc("srv_fone_placa", { p_placa: placa }, SRV); return typeof f === "string" && f ? f : null; } catch { return null; }
}
// distância e tempo pelas ruas (OSRM); se falhar, usa a linha reta ajustada
async function pelasRuas(a: [number, number], b: [number, number]) {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?overview=false`, { signal: ctl.signal, headers: { "User-Agent": "MinhaRota-SolarCuidados/1.0" } }).then((r) => r.json());
    clearTimeout(t);
    const rt = r?.routes?.[0];
    if (r?.code === "Ok" && rt) return { km: Math.round(rt.distance / 100) / 10, seg: rt.duration };
  } catch { /* segue com a linha reta */ }
  return null;
}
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

// ---- MyGeotab ----
let SESS: { cred: any; srv: string } | null = null;
async function autentica() {
  const r = await fetch("https://my.geotab.com/apiv1", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method: "Authenticate", params: { database: GD, userName: GU, password: GP } }) }).then((r) => r.json());
  if (r.error) throw new Error("Geotab recusou o login do usuário de leitura.");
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
let USERS: { t: number; l: any[] } = { t: 0, l: [] };
async function motoristas() {
  if (Date.now() - USERS.t < 3600e3 && USERS.l.length) return USERS.l;
  const l = await gt("Get", { typeName: "User", search: { isDriver: true }, resultsLimit: 5000 });
  USERS = { t: Date.now(), l: (l || []).map((u: any) => ({ id: u.id, nome: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.name })) };
  return USERS.l;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const { token, rota, teste } = await req.json().catch(() => ({}));
    if (teste === "login") {
      if ((req.headers.get("authorization") || "") !== "Bearer " + SRV) return out({ ok: false, erro: "restrito" });
      if (!GU || !GP) { const k = await rpc("srv_geotab_cred", {}, SRV); if (k?.u && k?.p) { GU = k.u; GP = k.p; } }
      if (!GU || !GP) return out({ ok: false, erro: "sem_credenciais" });
      SESS = null; await autentica();
      const n = (await motoristas()).length;
      return out({ ok: true, motoristas: n });
    }
    if (!token || !rota) return out({ ok: false, erro: "Pedido inválido." });
    const ro = await rpc("app_rota_motorista", { p_token: token, p_rota: +rota }, ANON);
    if (!ro?.ok) return out({ ok: false, erro: ro?.erro || "sessao" });

    // terceirizado que usa o Minha Rota: posição pelo celular (só durante o plantão)
    const tc = await rpc("srv_pos_terceiro", { p_motorista: ro.motorista }, SRV).catch(() => null);
    if (tc?.terceiro) {
      if (tc.lat != null && tc.lng != null) {
        const p = { veiculo: tc.placa, lat: tc.lat, lng: tc.lng, velocidade: tc.velocidade, dirigindo: (tc.velocidade ?? 0) > 8, posicao_em: tc.posicao_em };
        return out({ ...(await resp(p, ro)), fonte: "celular" });
      }
      return out({ ok: false, erro: tc.plantao ? "terceiro_sem_posicao" : "terceiro_sem_plantao", motorista: ro.motorista });
    }

    if (!GU || !GP) { const k = await rpc("srv_geotab_cred", {}, SRV); if (k?.u && k?.p) { GU = k.u; GP = k.p; } }
    if (!GU || !GP) return out({ ok: false, erro: "Acompanhamento ainda não configurado pela logística." });
    const key = nrm(ro.motorista);
    const c = await rpc("srv_pos_get", { p_norm: key }, SRV);
    const idade = c?.consultado_em ? Date.now() - new Date(c.consultado_em).getTime() : 1e12;
    if (c && idade < 15e3 && !c.erro) return out({ ...(await resp(c, ro)), fone: await fonePlaca(c.veiculo) });

    // qual carro: reaproveita por 10 min; senão, último login do motorista hoje no MyGeotab Drive
    let uid = c?.geotab_user, dev = c?.device_id, veic = c?.veiculo;
    if (!dev || idade > 600e3) {
      const u = (await motoristas()).filter((m: any) => casa(m.nome, ro.motorista));
      if (u.length !== 1) {
        const e = u.length ? "Mais de um motorista com esse nome no Geotab." : "Motorista não encontrado no Geotab.";
        await rpc("srv_pos_set", { p: { motorista_norm: key, motorista: ro.motorista, erro: e } }, SRV);
        return out({ ok: false, erro: e, motorista: ro.motorista });
      }
      uid = u[0].id;
      const ini = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
      const hoje0 = new Date(Date.now() - (ini.getHours() * 3600 + ini.getMinutes() * 60 + ini.getSeconds()) * 1000);
      const dc = await gt("Get", { typeName: "DriverChange", search: { userSearch: { id: uid }, fromDate: hoje0.toISOString(), toDate: new Date().toISOString(), includeOverlappedChanges: true }, resultsLimit: 50 });
      const ult = (dc || []).filter((d: any) => d.type === "Driver" && d.device?.id).sort((a: any, b: any) => String(b.dateTime).localeCompare(String(a.dateTime)))[0];
      if (!ult) {
        const e = "sem_login";
        await rpc("srv_pos_set", { p: { motorista_norm: key, motorista: ro.motorista, geotab_user: uid, erro: e } }, SRV);
        return out({ ok: false, erro: e, motorista: ro.motorista });
      }
      if (ult.device.id !== dev || !veic) {
        const d = (await gt("Get", { typeName: "Device", search: { id: ult.device.id }, resultsLimit: 1 }))?.[0];
        veic = d ? (d.licensePlate || d.name) : "";
      }
      dev = ult.device.id;
    }
    const s = (await gt("Get", { typeName: "DeviceStatusInfo", search: { deviceSearch: { id: dev } }, resultsLimit: 1 }))?.[0];
    if (!s) return out({ ok: false, erro: "Carro sem sinal no Geotab agora.", motorista: ro.motorista });
    const p = {
      motorista_norm: key, motorista: ro.motorista, geotab_user: uid, device_id: dev, veiculo: veic,
      lat: s.latitude, lng: s.longitude, velocidade: s.speed, direcao: s.bearing, dirigindo: s.isDriving, comunicando: s.isDeviceCommunicating, posicao_em: s.dateTime, erro: null,
    };
    await rpc("srv_pos_set", { p }, SRV);
    return out({ ...(await resp(p, ro)), fone: await fonePlaca(veic) });
  } catch (e) {
    return out({ ok: false, erro: (e as Error).message || "Não foi possível consultar o Geotab agora." });
  }
});
async function resp(c: any, ro: any) {
  // distância e tempo até o CD (casa do profissional): pelas ruas quando possível; senão, linha reta ajustada
  let km: number | null = null, min: number | null = null, rua = false;
  if (ro.cd_lat != null && ro.cd_lng != null && c.lat != null && c.lng != null) {
    const R = 6371, r = (x: number) => x * Math.PI / 180, dl = r(ro.cd_lat - c.lat), dg = r(ro.cd_lng - c.lng);
    const h = Math.sin(dl / 2) ** 2 + Math.cos(r(c.lat)) * Math.cos(r(ro.cd_lat)) * Math.sin(dg / 2) ** 2;
    km = Math.round(2 * R * Math.asin(Math.sqrt(h)) * 1.35 * 10) / 10;
    const v = c.dirigindo && +c.velocidade > 15 ? +c.velocidade : 25;
    min = Math.max(1, Math.round(km / v * 60));
    if (km >= 0.3) {
      const pr = await pelasRuas([+c.lat, +c.lng], [+ro.cd_lat, +ro.cd_lng]);
      if (pr) { km = pr.km; min = Math.max(1, Math.round(pr.seg * TRANSITO / 60)); rua = true; }
    }
  }
  return { ok: true, motorista: ro.motorista, placa: c.veiculo || "", km, min, rua, dirigindo: c.dirigindo, velocidade: c.velocidade != null ? Math.round(+c.velocidade) : null, posicao_em: c.posicao_em,
    lat: c.lat ?? null, lng: c.lng ?? null, cd_lat: ro.cd_lat ?? null, cd_lng: ro.cd_lng ?? null };
}
