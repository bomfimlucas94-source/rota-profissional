// Minha Rota · Motorista → ocorrência para a Central (com foto opcional e aviso ao médico no chat).
// Pedágio (terceirizado): valor obrigatório, para o reembolso.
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
const log = (m: number | null, acao: string, ok: boolean, det: unknown) => rpc("srv_int_log", { p_mot: m, p_acao: acao, p_ok: ok, p_det: typeof det === "string" ? det : JSON.stringify(det) });
const diaSP = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
async function guardaFoto(b64: string, pasta: string) {
  const bin = Uint8Array.from(atob(b64.replace(/^data:[^,]+,/, "")), (c) => c.charCodeAt(0));
  if (bin.length > 5e6) throw new Error("foto grande demais");
  const nome = `${pasta}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.jpg`;
  const r = await fetch(`${URL_}/storage/v1/object/inspecoes/${nome}`, { method: "POST", headers: { apikey: SRV, Authorization: "Bearer " + SRV, "Content-Type": "image/jpeg" }, body: bin });
  if (!r.ok) throw new Error("armazenamento " + r.status);
  return `${URL_}/storage/v1/object/public/inspecoes/${nome}`;
}
const TIPOS = ["Atraso", "Pneu", "Avaria", "Abastecimento", "Pedágio", "Acidente", "Outro"];
const COM_VALOR = ["Abastecimento", "Pedágio"];

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let mid: number | null = null;
  try {
    const b = await req.json().catch(() => ({}));
    if (!b.token) return out({ ok: false, erro: "Pedido inválido." });
    const me = await rpc("srv_mot", { p_token: b.token });
    if (!me?.id) return out({ ok: false, erro: "sessao" });
    mid = me.id;
    const turno = me.turno;
    const tipo = TIPOS.includes(String(b.tipo)) ? String(b.tipo) : null;
    if (!tipo) return out({ ok: false, erro: "Escolha o tipo da ocorrência." });
    const txt = String(b.texto || "").trim().slice(0, 500);
    let valor: number | null = null;
    if (b.valor != null && String(b.valor).trim() !== "") {
      valor = +String(b.valor).replace(/\./g, "").replace(",", ".");
      if (!isFinite(valor) || valor <= 0 || valor > 5000) return out({ ok: false, erro: "Valor inválido." });
    }
    if (COM_VALOR.includes(tipo) && valor == null) return out({ ok: false, erro: "Informe o valor do " + tipo.toLowerCase() + "." });
    if (!COM_VALOR.includes(tipo) && !txt) return out({ ok: false, erro: "Conte o que aconteceu." });
    let foto = "", fotoOk: boolean | null = null;
    if (typeof b.foto === "string" && b.foto.length > 100) {
      try { foto = await guardaFoto(b.foto, "ocorrencias/" + diaSP()); fotoOk = true; }
      catch (e) { fotoOk = false; await log(me.id, "foto_ocorrencia", false, (e as Error).message); }
    }
    const r = await rpc("srv_mot_ocorrencia", { p: { motorista_id: me.id, turno_id: turno?.id ?? null, placa: turno?.placa ?? me.placa ?? null, tipo, texto: txt, valor, foto, avisar: !!b.avisar } });
    if (!r?.ok) return out({ ok: false, erro: "Não consegui registrar. Tente de novo." });
    await log(me.id, "ocorrencia", true, { tipo, id: r.id, foto: fotoOk, chat: r.chat_id ?? null });
    return out({ ok: true, id: r.id, chat_id: r.chat_id ?? null, foto: fotoOk, avisou: !!r.chat_id, tem_rota: !!r.rota_id });
  } catch (e) {
    const msg = (e as Error).message || "Erro inesperado.";
    if (mid) await log(mid, "erro_ocorrencia", false, msg);
    return out({ ok: false, erro: msg });
  }
});
