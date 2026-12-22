/* Minha Rota · Retirada de paciente da rota — regras puras (sem rede).
 *
 * Decisão de Lucas (21/12/2026): retirar = EXCLUIR a visita do
 * SimpliRoute, não desvincular. Ação direta da Logística confirma e
 * exclui num gesto só; pedido do profissional mantém duas etapas
 * (aprovar não exclui, o botão de envio exclui). A retirada entra
 * direto em cada cartão da rota: no Roteador atual, como solução até
 * o roteirizador inteligente da etapa 5 substituí-lo (lá, remover
 * reotimiza o restante; a confirmação envia exclusão + nova ordem).
 * Solicitações é só a entrada do pedido aprovado do profissional,
 * compartilhando a mesma execução, sem duplicar lógica.
 *
 * Este arquivo não fala com servidor nenhum: só valida, monta o
 * pedido, renumera/recalcula, guarda a cópia mínima de desfazer e
 * classifica falhas. Quem executa é a função de servidor
 * supabase/functions/retirada-rota (rascunho, desligada por padrão).
 */
(function (raiz) {
  'use strict';

  var MOTIVOS = [
    { id: 'internado', rotulo: 'Paciente internado' },
    { id: 'familia_pediu', rotulo: 'Família pediu' },
    { id: 'obito', rotulo: 'Óbito' },
    { id: 'alta', rotulo: 'Alta / não precisa mais' },
    { id: 'outro', rotulo: 'Outro' }
  ];

  function motivoValido(id) {
    return MOTIVOS.some(function (m) { return m.id === id; });
  }
  function rotuloMotivo(id) {
    var m = MOTIVOS.filter(function (x) { return x.id === id; })[0];
    return m ? m.rotulo : String(id || '');
  }

  /* Motivo obrigatório; "outro" exige o texto livre. */
  function validarRetirada(pedido) {
    var p = pedido || {};
    if (!p.visitaId) return { ok: false, erro: 'Visita não identificada.' };
    if (!motivoValido(p.motivo)) return { ok: false, erro: 'Escolha o motivo da retirada.' };
    if (p.motivo === 'outro' && !String(p.detalhe || '').trim())
      return { ok: false, erro: 'Motivo "Outro" precisa da explicação no texto livre.' };
    if (p.origem === 'solicitacao' && !p.solicitacaoId)
      return { ok: false, erro: 'Pedido de solicitação sem identificação.' };
    return { ok: true };
  }

  function montarPayload(pedido) {
    var v = validarRetirada(pedido);
    if (!v.ok) return v;
    return {
      ok: true,
      payload: {
        acao: 'excluir',
        visita_id: pedido.visitaId,
        rota_id: pedido.rotaId || null,
        data: pedido.data || null,
        motivo: pedido.motivo,
        detalhe: String(pedido.detalhe || '').trim().slice(0, 500),
        origem: pedido.origem || 'roteirizador', // solicitacao | roteador | roteirizador
        solicitacao_id: pedido.solicitacaoId || null,
        nova_ordem: Array.isArray(pedido.novaOrdem) ? pedido.novaOrdem : null,
        republicar: pedido.republicar || null
      }
    };
  }

  function hmParaMin(hm) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(hm || ''));
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }
  function minParaHm(min) {
    min = Math.max(0, Math.round(min));
    var h = Math.floor(min / 60), m = min % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }

  /* Renumera 1..N na ordem dada e recalcula os horários preservando
   * os intervalos originais entre visitas (o SimpliRoute não
   * renumera nem recalcula sozinho — provado em 20/12/2026).
   * visitas: [{id, eta:'HH:MM', duracaoMin}] já sem a retirada,
   * na ordem final desejada. A primeira mantém o horário. */
  function renumerar(visitas) {
    var lista = (visitas || []).map(function (v, i) {
      return { id: v.id, ordem: i + 1, etaOriginal: v.eta || null, duracaoMin: +v.duracaoMin || 30 };
    });
    var anteriorEta = null, anteriorDur = 0, anteriorOriginal = null;
    lista.forEach(function (v, i) {
      var original = hmParaMin(v.etaOriginal);
      if (i === 0 || original == null || anteriorOriginal == null) {
        v.eta = v.etaOriginal;
      } else {
        var intervalo = Math.max(0, original - anteriorOriginal - anteriorDur);
        v.eta = minParaHm(hmParaMin(anteriorEta) + anteriorDur + intervalo);
      }
      anteriorEta = v.eta; anteriorDur = v.duracaoMin; anteriorOriginal = original;
      delete v.etaOriginal; delete v.duracaoMin;
    });
    return lista;
  }

  /* Reotimização simples do preview do roteirizador inteligente:
   * vizinho mais próximo a partir do ponto de partida, sem mover
   * visita entre profissionais (a rota é de um profissional só).
   * No roteirizador real quem otimiza é o motor da etapa 5
   * (matriz por ruas); aqui é só para o Lucas ver o efeito. */
  function reotimizarSimples(visitas, partida) {
    var restantes = (visitas || []).slice();
    var ordem = [], atual = partida || { lat: 0, lng: 0 };
    function dist(a, b) {
      var dx = (a.lat || 0) - (b.lat || 0), dy = (a.lng || 0) - (b.lng || 0);
      return dx * dx + dy * dy;
    }
    while (restantes.length) {
      var melhor = 0;
      for (var i = 1; i < restantes.length; i++)
        if (dist(atual, restantes[i]) < dist(atual, restantes[melhor])) melhor = i;
      atual = restantes.splice(melhor, 1)[0];
      ordem.push(atual);
    }
    return ordem;
  }

  /* Cópia mínima para desfazer no mesmo dia: só o necessário para
   * recriar a visita pelo caminho provado (criar fora, encaixar na
   * posição original, renumerar, conferir). Nada além disso. */
  var CAMPOS_COPIA = ['id', 'title', 'address', 'latitude', 'longitude', 'planned_date',
    'window_start', 'window_end', 'window_start_2', 'window_end_2', 'duration',
    'contact_name', 'contact_phone', 'reference', 'notes', 'skills_required',
    'tags', 'visit_type', 'priority_level', 'route', 'order', 'estimated_time_arrival'];

  function fimDoDiaSP(agora) {
    var d = agora instanceof Date ? agora : new Date(agora || Date.now());
    var dia = d.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
    return dia + 'T23:59:59-03:00';
  }

  function copiaMinima(visita, agora) {
    var copia = {};
    CAMPOS_COPIA.forEach(function (c) { copia[c] = visita && visita[c] !== undefined ? visita[c] : null; });
    copia.expira_em = fimDoDiaSP(agora);
    return copia;
  }

  function podeDesfazer(copia, agora) {
    if (!copia || !copia.expira_em) return false;
    var t = agora instanceof Date ? agora.getTime() : (agora || Date.now());
    return t <= new Date(copia.expira_em).getTime();
  }

  /* Falha antes da exclusão: nada mudou. Falha depois de excluir
   * (renumerar/republicar/popup): pendência de conferência com
   * retomada — nunca sucesso completo fingido. */
  var ETAPAS_APOS_EXCLUIR = ['renumerar', 'conferir', 'republicar', 'popup'];
  function classificarFalha(etapa) {
    if (ETAPAS_APOS_EXCLUIR.indexOf(etapa) >= 0)
      return { excluida: true, pendencia: etapa, retomada: etapa,
        mensagem: 'A visita foi excluída, mas faltou ' + etapa + '. Pendência de conferência aberta para retomar esse passo.' };
    return { excluida: false, pendencia: null, retomada: null,
      mensagem: 'Nada foi excluído. A visita continua na rota como estava.' };
  }

  function registroHistorico(pedido, quem, quando) {
    return {
      visita_id: pedido.visitaId, rota_id: pedido.rotaId || null,
      paciente: pedido.paciente || '', posicao: pedido.posicao || null,
      horario: pedido.horario || null, motivo: pedido.motivo,
      detalhe: String(pedido.detalhe || '').trim(),
      origem: pedido.origem || 'roteirizador',
      solicitacao_id: pedido.solicitacaoId || null,
      retirado_por: quem || '', retirado_em: (quando || new Date()).toISOString()
    };
  }

  var api = {
    MOTIVOS: MOTIVOS, motivoValido: motivoValido, rotuloMotivo: rotuloMotivo,
    validarRetirada: validarRetirada, montarPayload: montarPayload,
    renumerar: renumerar, reotimizarSimples: reotimizarSimples,
    copiaMinima: copiaMinima, podeDesfazer: podeDesfazer, fimDoDiaSP: fimDoDiaSP,
    classificarFalha: classificarFalha, registroHistorico: registroHistorico,
    hmParaMin: hmParaMin, minParaHm: minParaHm
  };
  raiz.RetiradaRotaCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
