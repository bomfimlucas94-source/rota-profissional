/* minharota · Etapa 4 — camada de integração com o SimpliRoute (ISOLADA).
 *
 * Carregada SOMENTE pela Central (implantacao.html). O aplicativo do
 * enfermeiro avaliador nunca carrega este arquivo e nunca vê menção ao
 * SimpliRoute — bastidor é nosso.
 *
 * Estado: STUB SEGURO. Nenhuma escrita real acontece aqui:
 *  - sem endpoint configurado, toda chamada falha com erro visível e o
 *    cartão continua em "Aprovadas aguardando envio";
 *  - nunca fingimos criação/exclusão sem resposta real da API.
 *
 * Para ligar de verdade (fora deste preview, com aprovação de Lucas):
 *  1. Teste prático da API do SimpliRoute em ambiente de teste
 *     (criar visita numa rota, excluir visita, anexar comprovante),
 *     incluindo o comportamento de erro.
 *  2. Publicar supabase/functions/implantacao (token do SimpliRoute só
 *     no servidor/cofre, como nas outras funções; sessão da Central
 *     conferida via eq_check) e apontar ENDPOINT abaixo para ela.
 *  3. A resposta de sucesso precisa trazer o id real da visita; só então
 *     ImplantacaoCore.registrarCriacao marca o cartão como criado.
 */
(function (global) {
  "use strict";

  /* Endpoint da função de servidor. Vazio = integração não configurada. */
  var ENDPOINT = "";

  function naoConfigurada(acao) {
    return Promise.reject(new Error(
      "Integração com o SimpliRoute ainda não configurada neste preview (" + acao + " não executado). " +
      "Nada foi criado/alterado lá; o item continua na fila. Ligar exige teste prático da API e aprovação."
    ));
  }

  function chamar(acao, payload) {
    if (!ENDPOINT) return naoConfigurada(acao);
    return fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.assign({ acao: acao }, payload || {}))
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, erro: "Resposta inválida da integração (HTTP " + r.status + ")." }; });
    }).then(function (res) {
      if (!res || res.ok !== true) {
        throw new Error((res && res.erro) || "A integração recusou a operação; item mantido na fila.");
      }
      return res;
    });
  }

  global.IntegracaoSimpliRoute = {
    configurada: function () { return !!ENDPOINT; },
    /* Criar a visita dentro da rota escolhida. Resolve só com
       { ok:true, idVisita } real; qualquer outra coisa rejeita. */
    criarVisita: function (pedido, rotaId) {
      return chamar("criar_visita", { pedido: pedido, rotaId: rotaId }).then(function (res) {
        if (!res.idVisita) throw new Error("Integração respondeu sem id da visita; criação não confirmada, cartão mantido na fila.");
        return res;
      });
    },
    /* Excluir a visita após retirada aprovada (segunda etapa do envio). */
    excluirVisita: function (idVisita) {
      return chamar("excluir_visita", { idVisita: idVisita });
    }
  };
})(window);
