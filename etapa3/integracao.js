/* Minha Rota · Etapa 3 — camada de integração isolada.
 *
 * É AQUI, e só aqui, que a tela fala com o mundo de fora:
 *   1. enviarParaSimpliRoute(itens)  — o botão "Enviar para o SimpliRoute"
 *   2. registrarConfirmacao(aviso)  — o "entendi" do popup no app
 *
 * ESTADO DE HOJE (19/12/2026): STUB DOCUMENTADO, de propósito.
 * O teste prático da API do SimpliRoute está sendo feito em paralelo e
 * escrita real NÃO está autorizada nesta etapa. Então, sem endpoint
 * configurado, enviarParaSimpliRoute FALHA COM SEGURANÇA: devolve erro
 * claro, o item continua em "Aprovadas aguardando envio" com o erro
 * visível, e nada é fingido como enviado. Nunca troque isto por um
 * "ok" simulado.
 *
 * PARA LIGAR DE VERDADE (backend, depois do teste da API):
 *   - Criar a edge function (padrão do repo: supabase/functions/<nome>,
 *     sessão validada no servidor como em frota-ao-vivo/visita-endereco,
 *     token do SimpliRoute só no cofre do servidor, nunca no front).
 *   - Ela recebe { token, itens:[{id, tipo, paciente, data_rota, ...}] },
 *     executa no SimpliRoute item a item e responde
 *     { ok:true, resultados:[{id, ok:true} | {id, ok:false, erro}] }.
 *     Sucesso parcial é por item: quem falhou fica na fila com o erro.
 *   - Só então definir window.ETAPA3_EDGE_URL = '<url da função>' e
 *     window.ETAPA3_TOKEN = () => <token da sessão da Central>
 *     na página que embutir o módulo (etapa 2). Sem isso, segue o stub.
 *   - A gravação do resultado no banco é da função/RPC de serviço
 *     (eq_etapa3_envio_resultado no SQL da etapa 3, só service_role):
 *     o front nunca marca "enviada" por conta própria no servidor.
 *
 * Push com o app fechado: a assinatura já existe hoje
 * (eq_push_inscrever / app_push_salvar / mot_push_salvar + push no
 * sw.js). O que falta é o backend mandar o payload com aviso_id e o
 * texto do aviso (ver etapa3/README.md). O front já trata esse payload.
 */
(function (raiz) {
  'use strict';

  var ERRO_SEM_INTEGRACAO =
    'Integração de envio ainda não ligada (teste da API pendente). ' +
    'Nada foi enviado: o item continua na fila.';

  function configurada() {
    return typeof raiz.ETAPA3_EDGE_URL === 'string' && raiz.ETAPA3_EDGE_URL.length > 0;
  }

  /* itens: [{id, ...}] selecionados na fila "Aprovadas aguardando envio".
     Resolve sempre (nunca rejeita) com {ok, resultados:[{id,ok,erro?}]} —
     quem chama aplica FluxoEtapa3.resultadoEnvio item a item. */
  function enviarParaSimpliRoute(itens) {
    var lista = itens || [];
    if (!configurada()) {
      return Promise.resolve({
        ok: false,
        erro: ERRO_SEM_INTEGRACAO,
        resultados: lista.map(function (it) { return { id: it.id, ok: false, erro: ERRO_SEM_INTEGRACAO }; })
      });
    }
    var token = '';
    try { token = typeof raiz.ETAPA3_TOKEN === 'function' ? raiz.ETAPA3_TOKEN() : (raiz.ETAPA3_TOKEN || ''); } catch (e) { token = ''; }
    return fetch(raiz.ETAPA3_EDGE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token, itens: lista })
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        if (!r.ok || !j || j.ok !== true || !Array.isArray(j.resultados)) {
          var msg = (j && j.erro) || ('A integração respondeu HTTP ' + r.status + ' sem confirmar o envio.');
          return { ok: false, erro: msg, resultados: lista.map(function (it) { return { id: it.id, ok: false, erro: msg }; }) };
        }
        return j; /* sucesso só com resposta real, item a item */
      });
    }).catch(function (e) {
      var msg = 'Não foi possível falar com a integração de envio: ' + (e && e.message ? e.message : e);
      return { ok: false, erro: msg, resultados: lista.map(function (it) { return { id: it.id, ok: false, erro: msg }; }) };
    });
  }

  /* Confirmação de visualização do popup ("entendi").
     Sem backend ligado, devolve pendente: o popup guarda a confirmação
     numa fila local e tenta de novo ao abrir (etapa3/popup.js) — ela
     não se perde, mas também não é dada como registrada no servidor. */
  function registrarConfirmacao(aviso) {
    if (!configurada()) return Promise.resolve({ ok: false, pendenteBackend: true, erro: ERRO_SEM_INTEGRACAO });
    var token = '';
    try { token = typeof raiz.ETAPA3_TOKEN === 'function' ? raiz.ETAPA3_TOKEN() : (raiz.ETAPA3_TOKEN || ''); } catch (e) { token = ''; }
    return fetch(raiz.ETAPA3_EDGE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token, acao: 'confirmar_visualizacao', aviso: aviso })
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        if (r.ok && j && j.ok === true) return { ok: true };
        return { ok: false, pendenteBackend: true, erro: (j && j.erro) || ('HTTP ' + r.status) };
      });
    }).catch(function (e) {
      return { ok: false, pendenteBackend: true, erro: String(e && e.message ? e.message : e) };
    });
  }

  raiz.IntegracaoEtapa3 = {
    configurada: configurada,
    enviarParaSimpliRoute: enviarParaSimpliRoute,
    registrarConfirmacao: registrarConfirmacao,
    ERRO_SEM_INTEGRACAO: ERRO_SEM_INTEGRACAO
  };
})(typeof window !== 'undefined' ? window : globalThis);
