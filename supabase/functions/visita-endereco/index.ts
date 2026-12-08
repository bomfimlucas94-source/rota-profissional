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
      const q = String(body.q || "").trim().slice(0, 200);
      if (q.length < 4) return out({ ok: false, erro: "Digite o endereço com rua e número." });
      const u = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=br&addressdetails=0&q=" + encodeURIComponent(q);
      const r = await fetch(u, { headers: { "User-Agent": "SolarCuidados-CentralMinhaRota/1.0", "Accept-Language": "pt-BR" } });
      if (!r.ok) return out({ ok: false, erro: "A busca de endereço não respondeu agora. Marque o ponto no mapa." });
      const j = await r.json();
      const res = (Array.isArray(j) ? j : []).map((x: any) => ({ txt: String(x.display_name || "").slice(0, 160), lat: +x.lat, lng: +x.lon })).filter((x) => noBR(x.lat, x.lng));
      return out({ ok: true, res });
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
