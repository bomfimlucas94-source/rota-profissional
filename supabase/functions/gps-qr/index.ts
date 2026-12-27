// Central → QR code de configuração do Traccar Client de um motorista terceirizado (código pessoal + servidor do Minha Rota).
import qrcode from "npm:qrcode-generator@1.4.4";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const GPS = URL_ + "/functions/v1/gps";
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const { token, motorista } = await req.json().catch(() => ({}));
    if (!token || !motorista) return out({ ok: false, erro: "Pedido inválido." });
    const r = await fetch(`${URL_}/rest/v1/rpc/eq_mot_gps`, { method: "POST", headers: { apikey: ANON, Authorization: "Bearer " + ANON, "Content-Type": "application/json" }, body: JSON.stringify({ p_token: token, p_id: +motorista }) }).then((r) => r.json());
    if (!r?.ok) return out({ ok: false, erro: r?.erro || "sessao" });
    const link = "org.traccar.client://config?" + new URLSearchParams({ url: GPS, id: r.codigo, accuracy: "high", distance: "50", heartbeat: "120" }).toString();
    const qr = (qrcode as any)(0, "M");
    qr.addData(link);
    qr.make();
    return out({ ok: true, codigo: r.codigo, nome: r.nome, contato_em: r.contato_em, url: GPS, link, svg: qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true }) });
  } catch (e) {
    return out({ ok: false, erro: "Não consegui gerar o QR agora (" + (e as Error).message + ")." });
  }
});
