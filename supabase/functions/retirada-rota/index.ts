// minharota · Retirada de paciente da rota — função de servidor (RASCUNHO).
//
// NÃO FAZER DEPLOY sem o "pode subir" de Lucas e sem a prova do
// DELETE em visita fictícia (docs/retirada-rota-prova-delete.md).
// Mesmo deployada, nasce DESLIGADA: só executa com o secret
// RETIRADA_ROTA_ATIVA=1. Desligada, responde erro visível e nada é
// excluído — nunca fingir sucesso.
//
// Decisão de Lucas (21/12/2026): retirar = excluir a visita do
// SimpliRoute. Ação direta da Logística confirma e exclui num gesto
// só; pedido do profissional mantém duas etapas no front (aprovar
// não chama esta função; o botão "Enviar exclusão" chama).
//
// Fluxo da ação "excluir":
//   sessão Logística conferida (eq_check, perfil logistica)
//   → ler a visita e a rota do dia no SimpliRoute
//   → registrar histórico + cópia mínima (srv_retirada_registrar);
//     se falhar, PARA antes de excluir
//   → DELETE /v1/routes/visits/{id}/
//   → reler a rota, renumerar 1..N e recalcular horários
//     preservando intervalos (ou aplicar nova_ordem do roteirizador)
//   → reler e conferir: visita fora, ordem fechada
//   → republicar a rota no app (eq_publicar_rota, dados vindos da
//     Central) e registrar popup profissional/motorista
// Falha depois de excluir vira pendência com retomada
// (ação "retomar"), nunca sucesso completo fingido.
// Ação "desfazer": recria pela cópia mínima no caminho provado
// (criar fora → encaixar na posição original → renumerar → conferir),
// só no mesmo dia.
// O token do SimpliRoute fica no cofre do banco (sr_token_servico)
// e só é lido aqui, como em visita-endereco.
const SR = "https://api.simpliroute.com";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!,
  SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function rpc(fn: string, args: unknown, key: string) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

const MOTIVOS = ["internado", "familia_pediu", "obito", "alta", "outro"];
const CAMPOS_COPIA = ["id", "title", "address", "latitude", "longitude", "planned_date",
  "window_start", "window_end", "window_start_2", "window_end_2", "duration",
  "contact_name", "contact_phone", "reference", "notes", "skills_required",
  "tags", "visit_type", "priority_level", "route", "order", "estimated_time_arrival"];

function hmParaMin(hm: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hm || ""));
  return m ? (+m[1]) * 60 + (+m[2]) : null;
}
function minParaHms(min: number): string {
  min = Math.max(0, Math.round(min));
  const h = Math.floor(min / 60), m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`;
}
function duracaoMin(v: any): number {
  const m = /^(\d+):(\d{2})/.exec(String(v?.duration || ""));
  return m ? (+m[1]) * 60 + (+m[2]) : 30;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (Deno.env.get("RETIRADA_ROTA_ATIVA") !== "1") {
      return out({
        ok: false, codigo: "retirada_desligada",
        erro: "Retirada pela Central ainda não ligada: falta a prova da exclusão em visita " +
          "fictícia e o pode subir. Nada foi excluído; a visita continua na rota.",
      }, 501);
    }
    const body = await req.json().catch(() => ({}));
    const { token, acao } = body;
    if (!token || !["excluir", "desfazer", "retomar"].includes(acao))
      return out({ ok: false, erro: "Pedido inválido." }, 400);

    const ck = await rpc("eq_check", { p_token: token }, ANON);
    if (!ck?.ok) return out({ ok: false, erro: "sessao" }, 401);
    if (ck.perfil && ck.perfil !== "logistica")
      return out({ ok: false, erro: "Só a Logística retira paciente da rota." }, 403);

    const tk = await rpc("sr_token_servico", {}, SRV);
    if (!tk) return out({ ok: false, erro: "Não consegui acessar o SimpliRoute. Nada foi excluído." });
    const H = { Authorization: "Token " + tk, "Content-Type": "application/json" };
    const chama = async (method: string, caminho: string, corpo?: unknown) => {
      const r = await fetch(SR + caminho, {
        method, headers: H, body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
      const texto = await r.text();
      let dados: any = null;
      try { dados = texto ? JSON.parse(texto) : null; } catch { dados = texto; }
      return { ok: r.ok, status: r.status, corpo: dados };
    };
    const lista = (c: any) => Array.isArray(c) ? c : (c?.results || []);
    const visitasDoDia = async (dia: string) =>
      lista((await chama("GET", `/v1/routes/visits/paginated/?planned_date=${dia}&page_size=500`)).corpo);
    const daRota = (vs: any[], rotaId: unknown) =>
      vs.filter((v) => String(v.route) === String(rotaId))
        .sort((a, b) => (a.order ?? 99) - (b.order ?? 99) ||
          String(a.estimated_time_arrival || "").localeCompare(String(b.estimated_time_arrival || "")));

    // Renumera 1..N e recalcula horários preservando intervalos;
    // com novaOrdem (roteirizador inteligente), aplica essa ordem.
    const renumerar = async (dia: string, rotaId: unknown, novaOrdem?: unknown) => {
      let restantes = daRota(await visitasDoDia(dia), rotaId);
      if (Array.isArray(novaOrdem) && novaOrdem.length) {
        const pos = new Map(novaOrdem.map((id: any, i: number) => [String(id), i]));
        restantes = restantes.slice().sort((a, b) =>
          (pos.get(String(a.id)) ?? 999) - (pos.get(String(b.id)) ?? 999));
      }
      let etaAnterior: number | null = null, durAnterior = 0, origAnterior: number | null = null;
      for (let i = 0; i < restantes.length; i++) {
        const v = restantes[i];
        const orig = hmParaMin(v.estimated_time_arrival);
        let eta = v.estimated_time_arrival;
        if (i > 0 && orig != null && origAnterior != null && etaAnterior != null) {
          const intervalo = Math.max(0, orig - origAnterior - durAnterior);
          eta = minParaHms(etaAnterior + durAnterior + intervalo);
        }
        const r = await chama("PATCH", `/v1/routes/visits/${v.id}/`,
          { route: rotaId, order: i + 1, estimated_time_arrival: eta });
        if (!r.ok) return { ok: false, etapa: "renumerar", status: r.status, visita: v.id };
        etaAnterior = hmParaMin(eta); durAnterior = duracaoMin(v); origAnterior = orig;
      }
      const conferidas = daRota(await visitasDoDia(dia), rotaId);
      const fechou = conferidas.length === restantes.length &&
        conferidas.every((v, i) => v.order === i + 1);
      return fechou ? { ok: true, total: conferidas.length }
        : { ok: false, etapa: "conferir", total: conferidas.length };
    };

    const republicarEPopup = async (retiradaId: number, paciente: string) => {
      const rep = body.republicar;
      if (!rep?.data || !rep?.placa) return { ok: false, etapa: "republicar" };
      const r = await rpc("eq_publicar_rota", {
        p_token: token, p_data: rep.data, p_placa: rep.placa,
        p_motorista: rep.motorista || "", p_profissional_id: rep.profissional_id || null,
        p_pacientes: rep.pacientes || [], p_sr_route_id: rep.sr_route_id || body.rota_id || null,
        p_origem: "simpliroute",
      }, ANON);
      if (!r?.ok) return { ok: false, etapa: "republicar" };
      const texto = `Paciente retirado da rota: ${paciente}. Toque em Entendi para confirmar.`;
      await rpc("srv_retirada_aviso", { p_id: retiradaId, p_tipo: "profissional",
        p_dest: String(rep.profissional_id || ""), p_texto: texto }, SRV);
      if (rep.motorista)
        await rpc("srv_retirada_aviso", { p_id: retiradaId, p_tipo: "motorista",
          p_dest: String(rep.motorista), p_texto: texto }, SRV);
      return { ok: true };
    };

    if (acao === "excluir") {
      const visitaId = Number(body.visita_id);
      const motivo = String(body.motivo || "");
      const detalhe = String(body.detalhe || "").trim().slice(0, 500);
      if (!Number.isInteger(visitaId) || visitaId <= 0 || !MOTIVOS.includes(motivo) ||
          (motivo === "outro" && !detalhe))
        return out({ ok: false, erro: "Pedido inválido: visita e motivo são obrigatórios. Nada foi excluído." }, 400);

      const dia = String(body.data || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dia))
        return out({ ok: false, erro: "Informe a data da rota. Nada foi excluído." }, 400);
      const doDia = await visitasDoDia(dia);
      const visita = doDia.find((v: any) => Number(v.id) === visitaId);
      if (!visita)
        return out({ ok: false, erro: "Visita não encontrada nesse dia. Nada foi excluído." });
      const rotaId = body.rota_id || visita.route;
      const rotaAntes = daRota(doDia, rotaId);
      const posicao = rotaAntes.findIndex((v: any) => Number(v.id) === visitaId) + 1;

      const copia: Record<string, unknown> = {};
      for (const c of CAMPOS_COPIA) copia[c] = visita[c] ?? null;
      const retiradaId = await rpc("srv_retirada_registrar", { p_dados: {
        visita_id: visitaId, rota_id: rotaId ? String(rotaId) : null, data_rota: dia,
        paciente: String(visita.title || ""), posicao: posicao || null,
        horario: visita.estimated_time_arrival || null, motivo, detalhe,
        origem: ["solicitacao", "roteador", "roteirizador"].includes(body.origem) ? body.origem : "roteirizador",
        solicitacao_id: body.solicitacao_id || null,
        retirado_por: String(ck.nome || ""), copia,
        expira_em: dia + "T23:59:59-03:00",
      } }, SRV);
      if (!retiradaId)
        return out({ ok: false, erro: "Não consegui registrar histórico/cópia. Nada foi excluído." });

      const del = await chama("DELETE", `/v1/routes/visits/${visitaId}/`);
      if (!del.ok) {
        await rpc("srv_retirada_marcar", { p_id: retiradaId, p_status: "falhou",
          p_detalhe: "DELETE recusado: " + del.status }, SRV);
        return out({ ok: false, retiradaId,
          erro: `O SimpliRoute recusou a exclusão (${del.status}). Nada foi excluído; a visita continua na rota.` });
      }
      await rpc("srv_retirada_marcar", { p_id: retiradaId, p_status: "excluida", p_detalhe: "" }, SRV);

      const ren = await renumerar(dia, rotaId, body.nova_ordem);
      if (!ren.ok) {
        await rpc("srv_retirada_marcar", { p_id: retiradaId,
          p_status: "pendencia_renumerar", p_detalhe: "etapa " + ren.etapa }, SRV);
        return out({ ok: false, retiradaId, pendencia: "renumerar",
          erro: "A visita foi excluída, mas faltou renumerar/conferir a rota. " +
            "Pendência de conferência aberta; retome pelo botão de retomada." });
      }
      const rep = await republicarEPopup(retiradaId, String(visita.title || ""));
      if (!rep.ok) {
        await rpc("srv_retirada_marcar", { p_id: retiradaId,
          p_status: "pendencia_republicar", p_detalhe: "" }, SRV);
        return out({ ok: false, retiradaId, pendencia: "republicar",
          erro: "A visita foi excluída e a rota renumerada e conferida, mas faltou republicar " +
            "no app do profissional. Pendência de conferência aberta." });
      }
      await rpc("srv_retirada_marcar", { p_id: retiradaId, p_status: "concluida", p_detalhe: "" }, SRV);
      return out({ ok: true, retiradaId, total_rota: ren.total });
    }

    if (acao === "retomar") {
      const reg = await rpc("srv_retirada_obter", { p_id: Number(body.retirada_id) }, SRV);
      if (!reg) return out({ ok: false, erro: "Retirada não encontrada." });
      if (!String(reg.status || "").startsWith("pendencia_"))
        return out({ ok: false, erro: "Esta retirada não tem pendência aberta." });
      const dia = String(reg.data_rota || body.data || "");
      if (reg.status === "pendencia_renumerar") {
        const ren = await renumerar(dia, reg.rota_id, body.nova_ordem);
        if (!ren.ok) return out({ ok: false, retiradaId: reg.id, pendencia: "renumerar",
          erro: "Ainda não consegui renumerar/conferir. Pendência continua aberta." });
      }
      const rep = await republicarEPopup(reg.id, String(reg.paciente || ""));
      if (!rep.ok) {
        await rpc("srv_retirada_marcar", { p_id: reg.id, p_status: "pendencia_republicar", p_detalhe: "" }, SRV);
        return out({ ok: false, retiradaId: reg.id, pendencia: "republicar",
          erro: "Ainda falta republicar no app. Pendência continua aberta." });
      }
      await rpc("srv_retirada_marcar", { p_id: reg.id, p_status: "concluida", p_detalhe: "" }, SRV);
      return out({ ok: true, retiradaId: reg.id });
    }

    // desfazer: só no mesmo dia, pela cópia mínima, caminho provado.
    const reg = await rpc("srv_retirada_obter", { p_id: Number(body.retirada_id) }, SRV);
    if (!reg?.copia) return out({ ok: false, erro: "Cópia de desfazer não encontrada ou já apagada." });
    if (reg.expira_em && Date.now() > new Date(reg.expira_em).getTime())
      return out({ ok: false, erro: "Desfazer vale só no mesmo dia. A retirada continua valendo." });
    const c = reg.copia;
    const criar = await chama("POST", "/v1/routes/visits/", {
      title: c.title, address: c.address, latitude: c.latitude, longitude: c.longitude,
      planned_date: c.planned_date, window_start: c.window_start, window_end: c.window_end,
      window_start_2: c.window_start_2, window_end_2: c.window_end_2, duration: c.duration,
      contact_name: c.contact_name, contact_phone: c.contact_phone, reference: c.reference,
      notes: c.notes, skills_required: c.skills_required, tags: c.tags,
      priority_level: c.priority_level,
    });
    if (!criar.ok) return out({ ok: false, erro: `Não consegui recriar a visita (${criar.status}). A retirada continua valendo.` });
    const nova = Array.isArray(criar.corpo) ? criar.corpo[0] : criar.corpo;
    const encaixe = await chama("PATCH", `/v1/routes/visits/${nova.id}/`,
      { route: c.route, order: c.order, estimated_time_arrival: c.estimated_time_arrival });
    if (!encaixe.ok) return out({ ok: false, visita_recriada_id: nova.id,
      erro: "Recriei a visita, mas não consegui encaixar na rota. Confira antes de tentar de novo." });
    const ren = await renumerar(String(c.planned_date), c.route);
    if (!ren.ok) return out({ ok: false, visita_recriada_id: nova.id, pendencia: "renumerar",
      erro: "A visita voltou, mas faltou renumerar/conferir a rota. Pendência de conferência aberta." });
    await rpc("srv_retirada_marcar", { p_id: reg.id, p_status: "desfeita",
      p_detalhe: "nova visita " + nova.id }, SRV);
    return out({ ok: true, retiradaId: reg.id, visita_recriada_id: nova.id });
  } catch (e) {
    return out({ ok: false, erro: "Erro interno; nada foi dado como concluído. Confira a rota. (" +
      (e as Error).message + ")" }, 500);
  }
});
