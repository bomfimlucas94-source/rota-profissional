// Central → avisa o médico (notificação no celular) quando uma rota nova ou atualizada é enviada ao Minha Rota.
import webpush from "npm:web-push@3.6.7";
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
const dm = (d: string) => d.slice(8, 10) + "/" + d.slice(5, 7);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const { token, rota } = await req.json().catch(() => ({}));
    if (!token || !rota) return out({ ok: false, erro: "Pedido inválido." });
    const ck = await rpc("eq_check", { p_token: token }, ANON);
    if (!ck?.ok) return out({ ok: false, erro: "sessao" });
    if (ck.perfil && ck.perfil !== "logistica") return out({ ok: false, erro: "Acesso restrito à logística." });
    const d = await rpc("srv_push_dados", { p_rota: +rota }, SRV);
    if (!d?.rota) return out({ ok: false, erro: "Rota não encontrada." });
    const subs = d.subs || [];
    if (!subs.length) return out({ ok: true, enviados: 0, sem_aparelho: true });
    webpush.setVapidDetails("mailto:logistica@solarcuidados.com.br", d.pub, d.priv);
    const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
    const amanha = new Date(Date.now() + 864e5).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
    const qd = d.rota.data === hoje ? "de hoje" : d.rota.data === amanha ? "de amanhã (" + dm(d.rota.data) + ")" : "de " + dm(d.rota.data);
    const payload = JSON.stringify({
      title: d.rota.nova ? "Nova rota no Minha Rota" : "Sua rota foi atualizada",
      body: (d.rota.nova ? "Sua rota " + qd + " chegou: " : "A rota " + qd + " mudou: ") + d.rota.n + (d.rota.n === 1 ? " paciente." : " pacientes.") + " Toque para ver.",
      tag: "rota-" + d.rota.id, url: "/",
    });
    const ok: string[] = [], mortos: string[] = [], err: string[] = [];
    await Promise.all(subs.map(async (s: any) => {
      try { await webpush.sendNotification(s, payload, { TTL: 12 * 3600, urgency: "high" }); ok.push(s.endpoint); }
      catch (e) { const c = (e as any)?.statusCode; if (c === 404 || c === 410) mortos.push(s.endpoint); else err.push(s.endpoint); }
    }));
    await rpc("srv_push_resultado", { p_rota: +rota, p_ok: ok, p_mortos: mortos, p_err: err }, SRV);
    return out({ ok: true, enviados: ok.length, erros: err.length + mortos.length });
  } catch (e) {
    return out({ ok: false, erro: (e as Error).message || "Falha ao notificar." });
  }
});
