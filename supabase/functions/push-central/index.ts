// Minha Rota: notificações.
// {sol}: solicitação nova (ou justificada) → avisa a Logística (aparelhos ligados na Central).
// {quest}: a Logística pediu justificativa → avisa o profissional da rota.
// {canal}: mensagem no canal com a Logística → avisa a Logística (se veio do usuário) ou o profissional/motorista (se veio da Logística).
// {aviso}: aviso da Logística → avisa profissionais e/ou motoristas com aparelho cadastrado.
// {chatmot}: mensagem do profissional ou da Central na conversa da rota → avisa o motorista.
// Chamada pelos gatilhos das tabelas; cada evento notifica uma vez e só se for recente.
import webpush from "npm:web-push@3.6.7";
const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
async function rpc(fn: string, args: unknown) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: SRV, Authorization: "Bearer " + SRV, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
const TIPO: Record<string, string> = { horario_fixo: "horário fixo", nao_antes: "não atender antes de", nao_atender: "paciente não será atendido", trocar_ordem: "trocar a ordem", observacao: "observação para o motorista" };
const hm = (t: unknown) => { const m = String(t ?? "").match(/(\d{2}):(\d{2})/); return m ? m[1] + ":" + m[2] : ""; };
// payload pode ser um texto (igual para todos) ou uma função por aparelho (motorista abre motorista.html)
async function envia(subs: any[], d: any, payload: string | ((x: any) => string), equipe: boolean) {
  webpush.setVapidDetails("mailto:logistica@solarcuidados.com.br", d.pub, d.priv);
  let ok = 0, err = 0;
  await Promise.all(subs.map(async (x: any) => {
    const { mot, ...sub } = x;
    try {
      await webpush.sendNotification(sub, typeof payload === "function" ? payload(x) : payload, { TTL: 6 * 3600, urgency: "high" }); ok++;
      if (equipe) await rpc("srv_push_equipe_resultado", { p_endpoint: x.endpoint, p_ok: true });
      if (mot) await rpc("srv_push_mot_resultado", { p_endpoint: x.endpoint, p_ok: true });
    } catch {
      err++;
      if (equipe) await rpc("srv_push_equipe_resultado", { p_endpoint: x.endpoint, p_ok: false });
      if (mot) await rpc("srv_push_mot_resultado", { p_endpoint: x.endpoint, p_ok: false });
    }
  }));
  return { ok, err };
}
Deno.serve(async (req: Request) => {
  try {
    const { sol, quest, canal, aviso, chatmot } = await req.json().catch(() => ({}));
    if (chatmot && /^\d+$/.test(String(chatmot))) {
      const d = await rpc("srv_chatmot_push", { p_id: +chatmot });
      if (!d?.msg) return out({ ok: true, ignorado: true });
      const subs = d.subs || [];
      if (!subs.length) return out({ ok: true, enviados: 0, sem_aparelho: true });
      const m = d.msg;
      const title = m.de === "central" ? "Central da logística" : String(m.autor || "Profissional").trim();
      const payload = JSON.stringify({ title, body: String(m.texto || "").slice(0, 160), tag: "chatmot-" + m.rota, url: "./motorista.html#chat" });
      const r = await envia(subs, d, payload, false);
      return out({ ok: true, enviados: r.ok, erros: r.err });
    }
    if ((canal && /^\d+$/.test(String(canal))) || (aviso && /^\d+$/.test(String(aviso)))) {
      const d = await rpc("srv_canal_push", { p_id: +(canal || aviso), p_aviso: !!aviso });
      if (!d?.msg) return out({ ok: true, ignorado: true });
      const subs = d.subs || [];
      if (!subs.length) return out({ ok: true, enviados: 0, sem_aparelho: true });
      const m = d.msg;
      let title = "Mensagem da Logística", tag = "canal-" + (m.tipo || "") + "-" + (m.uid || ""), urlLog = "";
      if (aviso) { title = "Aviso da Logística"; tag = "aviso-" + m.id; }
      else if (d.para === "logistica") { title = "Mensagem · " + String(m.autor || (m.tipo === "motorista" ? "Motorista" : "Profissional")).trim(); urlLog = "./central.html#canal"; }
      const body = String(m.texto || "").slice(0, 160);
      const payload = (x: any) => JSON.stringify({ title, body, tag, url: urlLog || (x.mot ? "./motorista.html#canal" : "./#canal") });
      const r = await envia(subs, d, payload, d.para === "logistica");
      return out({ ok: true, enviados: r.ok, erros: r.err });
    }
    if (quest && /^\d+$/.test(String(quest))) {
      const d = await rpc("srv_quest_push", { p_id: +quest });
      if (!d?.sol) return out({ ok: true, ignorado: true });
      const subs = d.subs || [];
      if (!subs.length) return out({ ok: true, enviados: 0, sem_aparelho: true });
      const payload = JSON.stringify({ title: "A Logística pediu uma justificativa", body: String(d.sol.resposta || "Abra seus pedidos para responder.").slice(0, 160), tag: "quest-" + d.sol.id, url: "./" });
      const r = await envia(subs, d, payload, false);
      return out({ ok: true, enviados: r.ok, erros: r.err });
    }
    if (!sol || !/^\d+$/.test(String(sol))) return out({ ok: false, erro: "Pedido inválido." });
    const d = await rpc("srv_sol_push", { p_id: +sol });
    if (!d?.sol) return out({ ok: true, ignorado: true });
    const subs = d.subs || [];
    if (!subs.length) return out({ ok: true, enviados: 0, sem_aparelho: true });
    const s = d.sol;
    const quem = String(s.profissional || "Profissional").trim();
    const faixa = [hm(s.de), hm(s.ate)].filter(Boolean).join("–");
    const dia = s.data ? String(s.data).slice(8, 10) + "/" + String(s.data).slice(5, 7) : "";
    const body = [TIPO[s.tipo] || "pedido de ajuste na rota", faixa, s.placa ? s.placa : "", dia ? "rota de " + dia : ""].filter(Boolean).join(" · ");
    const payload = JSON.stringify({ title: (s.justificada ? "Justificativa recebida · " : "Nova solicitação · ") + quem, body, tag: "sol-" + s.id, url: "./central.html#solicitacoes" });
    const r = await envia(subs, d, payload, true);
    return out({ ok: true, enviados: r.ok, erros: r.err });
  } catch (e) {
    return out({ ok: false, erro: (e as Error).message || "Falha ao notificar." });
  }
});
