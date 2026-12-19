/* Minha Rota · Etapa 3 — regras do fluxo de solicitações e do bate rota.
   Funções puras, sem tela e sem rede: a página (solicitacoes.html) e os
   testes usam exatamente estas regras. A mesma máquina de estados está
   desenhada no SQL (supabase/sql/etapa3-solicitacoes-bate-rota.sql) para
   o servidor travar o que a tela não deve deixar passar.

   REGRA CENTRAL (Lucas, 16/12): aprovação ≠ envio. Aprovar na Central
   NÃO aplica nada fora daqui. O item aprovado espera em
   "Aprovadas aguardando envio" e só sai pelo botão
   "Enviar para o SimpliRoute". Se o envio falhar, o item continua na
   fila com o erro visível — nunca some, nunca finge que foi. */
(function (raiz) {
  'use strict';

  /* Filas da solicitação, na ordem do processo. */
  var FILAS = [
    'aguardando_administrativo', /* profissional pediu; administrativo da equipe pré-aprova */
    'aguardando_logistica',      /* pré-aprovado; só o executável chega à Logística */
    'aguardando_envio',          /* Logística aprovou; NADA foi aplicado ainda */
    'enviada',                   /* envio confirmado pela integração (resposta real) */
    'recusada'                   /* recusada com motivo; o motivo volta no app do profissional */
  ];

  var ROTULO_FILA = {
    aguardando_administrativo: 'Aguardando administrativo',
    aguardando_logistica: 'Aguardando Logística',
    aguardando_envio: 'Aprovadas aguardando envio',
    enviada: 'Enviadas',
    recusada: 'Recusadas'
  };

  /* Quem pode agir em cada fila. Permissão de verdade continua só em
     Cadastros (etapa 2) e travada no servidor; aqui é a regra do fluxo. */
  function podeAgir(fila, papel) {
    if (fila === 'aguardando_administrativo') return papel === 'adm_medico' || papel === 'adm_enfermagem';
    if (fila === 'aguardando_logistica') return papel === 'logistica';
    if (fila === 'aguardando_envio') return papel === 'logistica';
    return false;
  }

  /* Transição de aprovação/recusa. Devolve {ok} ou {ok:false, erro}.
     Recusa SEM motivo não existe: o motivo é o que volta no app. */
  function decidir(item, papel, acao, motivo) {
    if (!item || FILAS.indexOf(item.fila) < 0) return { ok: false, erro: 'Solicitação inválida.' };
    if (acao !== 'aprovar' && acao !== 'recusar') return { ok: false, erro: 'Ação inválida.' };
    if (!podeAgir(item.fila, papel)) return { ok: false, erro: 'Esta fila não é da sua equipe.' };
    if (acao === 'recusar' && !(motivo || '').trim())
      return { ok: false, erro: 'Escreva o motivo da recusa: ele volta no app do profissional.' };
    if (acao === 'recusar') return { ok: true, fila: 'recusada' };
    if (item.fila === 'aguardando_administrativo') return { ok: true, fila: 'aguardando_logistica' };
    /* Logística aprovou: vai para a fila de envio. NÃO envia, NÃO aplica. */
    if (item.fila === 'aguardando_logistica') return { ok: true, fila: 'aguardando_envio' };
    return { ok: false, erro: 'Item já decidido: na fila de envio só o botão Enviar age.' };
  }

  /* Resultado de uma tentativa de envio. Só resposta real de sucesso da
     integração tira o item da fila; qualquer erro mantém o item em
     "aguardando_envio" com o erro gravado para ficar visível. */
  function resultadoEnvio(item, resposta) {
    if (resposta && resposta.ok === true) return { fila: 'enviada', erroEnvio: '' };
    var msg = (resposta && (resposta.erro || resposta.message)) || 'Falha no envio, sem detalhe da integração.';
    return { fila: 'aguardando_envio', erroEnvio: String(msg) };
  }

  /* Agrupa por dia e, dentro do dia, por profissional — o agrupamento
     que a tela de hoje já usa e que Lucas mandou preservar. */
  function agrupar(itens) {
    var dias = [], porDia = {};
    (itens || []).forEach(function (it) {
      var dia = it.dia || 'Sem dia';
      if (!porDia[dia]) { porDia[dia] = { dia: dia, profissionais: [], _p: {} }; dias.push(porDia[dia]); }
      var prof = it.profissional || 'Sem profissional';
      if (!porDia[dia]._p[prof]) {
        porDia[dia]._p[prof] = { profissional: prof, itens: [] };
        porDia[dia].profissionais.push(porDia[dia]._p[prof]);
      }
      porDia[dia]._p[prof].itens.push(it);
    });
    dias.forEach(function (d) { delete d._p; });
    return dias;
  }

  /* ===== Bate rota em lote =====
     A Logística manda o pacote do dia de uma vez; o administrativo
     confere rota a rota contra a agenda do IW e devolve TUDO de uma
     vez. Divergência é apontada, nunca corrigida na conferência.
     Envio ao app do profissional fica bloqueado até o OK da rota. */
  var FASES_PACOTE = ['montando', 'conferindo', 'devolvido'];

  function conferencia(pacote) {
    var rotas = (pacote && pacote.rotas) || [];
    var conferidas = rotas.filter(function (r) { return r.resultado === 'ok' || r.resultado === 'divergencia'; }).length;
    return {
      total: rotas.length,
      conferidas: conferidas,
      faltam: rotas.length - conferidas,
      /* "Devolver conferência completa" só com tudo conferido. */
      podeDevolver: pacote && pacote.fase === 'conferindo' && rotas.length > 0 && conferidas === rotas.length
    };
  }

  function marcarRota(pacote, rotaId, resultado, nota) {
    if (!pacote || pacote.fase !== 'conferindo') return { ok: false, erro: 'Pacote não está em conferência.' };
    if (resultado !== 'ok' && resultado !== 'divergencia') return { ok: false, erro: 'Resultado inválido.' };
    if (resultado === 'divergencia' && !(nota || '').trim())
      return { ok: false, erro: 'Aponte a divergência: a Logística corrige, a conferência não corrige.' };
    var rota = (pacote.rotas || []).filter(function (r) { return r.id === rotaId; })[0];
    if (!rota) return { ok: false, erro: 'Rota não está neste pacote.' };
    return { ok: true, rota: rota };
  }

  /* Rota só pode ir ao app depois do pacote devolvido E com OK.
     Divergência = bloqueada até voltar corrigida em reconferência. */
  function podeEnviarAoApp(pacote, rota) {
    return !!(pacote && pacote.fase === 'devolvido' && rota && rota.resultado === 'ok' && !rota.enviadaAoApp);
  }

  /* Pacote de reconferência: só as rotas com divergência, de volta em
     lote (nunca uma de cada vez). */
  function pacoteReconferencia(pacote, novoId) {
    var rotas = ((pacote && pacote.rotas) || [])
      .filter(function (r) { return r.resultado === 'divergencia'; })
      .map(function (r) {
        return { id: r.id, profissional: r.profissional, visitas: r.visitas, resultado: '', nota: '', enviadaAoApp: false, divergenciaAnterior: r.nota || '' };
      });
    if (!rotas.length) return null;
    return { id: novoId, dia: pacote.dia, equipe: pacote.equipe, fase: 'conferindo', reconferencia: true, rotas: rotas };
  }

  var api = {
    FILAS: FILAS, ROTULO_FILA: ROTULO_FILA, FASES_PACOTE: FASES_PACOTE,
    podeAgir: podeAgir, decidir: decidir, resultadoEnvio: resultadoEnvio,
    agrupar: agrupar, conferencia: conferencia, marcarRota: marcarRota,
    podeEnviarAoApp: podeEnviarAoApp, pacoteReconferencia: pacoteReconferencia
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  raiz.FluxoEtapa3 = api;
})(typeof window !== 'undefined' ? window : globalThis);
