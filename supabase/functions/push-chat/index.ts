// Minha Rota: avisa o médico (notificação no celular) quando o motorista ou a Central manda mensagem na conversa da rota.
import webpush from "npm:web-push@3.6.7";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
async function rpc(fn: string, args: unknown) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: SRV, Authorization: "Bearer " + SRV, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const { token, msg } = await req.json().catch(() => ({}));
    if (!token || !msg) return out({ ok: false, erro: "Pedido inválido." });
    const d = await rpc("srv_chat_push", { p_msg: +msg, p_token: String(token) });
    if (!d?.msg) return out({ ok: false, erro: "Mensagem não encontrada." });
    const subs = d.subs || [];
    if (!subs.length) return out({ ok: true, enviados: 0, sem_aparelho: true });
    webpush.setVapidDetails("mailto:logistica@solarcuidados.com.br", d.pub, d.priv);
    const quem = d.msg.de === "central" ? "Central da logística" : "Motorista " + String(d.msg.autor || "").split(" ")[0];
    const payload = JSON.stringify({ title: quem, body: String(d.msg.texto).slice(0, 140), tag: "chat-" + d.msg.rota, url: "/#chat=" + d.msg.rota });
    let ok = 0, err = 0;
    await Promise.all(subs.map(async (s: any) => {
      try { await webpush.sendNotification(s, payload, { TTL: 3600, urgency: "high" }); ok++; } catch { err++; }
    }));
    return out({ ok: true, enviados: ok, erros: err });
  } catch (e) {
    return out({ ok: false, erro: (e as Error).message || "Falha ao notificar." });
  }
});
