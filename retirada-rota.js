/* Minha Rota · Retirada de paciente da rota — modal compartilhado.
 *
 * Um modal só para os pontos de entrada (Roteador atual,
 * roteirizador inteligente da etapa 5 e Solicitações). Quem chama passa a
 * visita e a função que executa; este arquivo nunca fala com o
 * SimpliRoute nem finge sucesso: só mostra sucesso se o executor
 * responder ok, e rotula simulação quando o executor disser que
 * simulou.
 *
 * RetiradaRota.abrir({
 *   visita: {id, paciente, rota, rotaId, posicao, horario, data},
 *   origem: 'solicitacao' | 'roteador' | 'roteirizador',
 *   solicitacaoId, novaOrdem,           // roteirizador: ordem final
 *   executar: async (payload) => ({ok, simulado?, erro?, pendencia?, retiradaId?}),
 *   desfazer: async (retiradaId) => ({ok, simulado?, erro?}),  // opcional
 *   aoConcluir: (resultado) => {}       // opcional
 * })
 */
(function () {
  'use strict';
  if (window.RetiradaRota) return;
  var Core = window.RetiradaRotaCore;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function abrir(opcoes) {
    var v = opcoes.visita || {};
    var motivo = null;
    var veu = document.createElement('div');
    veu.className = 'rr-veu';
    veu.innerHTML =
      '<div class="rr-modal" role="dialog" aria-modal="true" aria-label="Retirar paciente da rota">' +
      (opcoes.simulacao ? '<span class="rr-sim">' + esc(opcoes.rotuloSimulacao || 'Simulação · dados fictícios') + '</span>' : '') +
      (opcoes.avisoTrava ? '<div class="rr-erro on rr-pendencia" role="alert" style="margin:0 0 12px">' + esc(opcoes.avisoTrava) + '</div>' : '') +
      '<h2 class="rr-titulo">Retirar da rota</h2>' +
      '<p class="rr-sub">A visita será <b>excluída do SimpliRoute</b> e a rota renumerada e conferida. ' +
      'Dá para desfazer no mesmo dia.</p>' +
      '<div class="rr-cartao"><b>' + esc(v.paciente || 'Paciente') + '</b>' +
      '<span>' + esc(v.rota || 'Rota') + ' · posição ' + esc(v.posicao || '—') +
      ' · ' + esc(v.horario || '—') + (v.data ? ' · ' + esc(v.data) : '') + '</span></div>' +
      '<p class="rr-rotulo">Motivo (obrigatório)</p>' +
      '<div class="rr-motivos">' + Core.MOTIVOS.map(function (m) {
        return '<button type="button" class="rr-motivo" data-motivo="' + m.id + '" aria-pressed="false">' + esc(m.rotulo) + '</button>';
      }).join('') + '</div>' +
      '<textarea class="rr-detalhe" placeholder="Detalhe (obrigatório se o motivo for Outro)" maxlength="500"></textarea>' +
      '<div class="rr-erro" role="alert"></div>' +
      '<div class="rr-resultado"></div>' +
      '<div class="rr-acoes">' +
      '<button type="button" class="rr-btn rr-btn-cancelar">Cancelar</button>' +
      '<button type="button" class="rr-btn rr-btn-excluir" disabled>Excluir do SimpliRoute</button>' +
      '</div></div>';
    document.body.appendChild(veu);

    var btnExcluir = veu.querySelector('.rr-btn-excluir');
    var btnCancelar = veu.querySelector('.rr-btn-cancelar');
    var detalhe = veu.querySelector('.rr-detalhe');
    var erro = veu.querySelector('.rr-erro');
    var resultado = veu.querySelector('.rr-resultado');

    function fechar() { veu.remove(); }
    function mostrarErro(msg, pendencia) {
      erro.textContent = msg;
      erro.className = 'rr-erro on' + (pendencia ? ' rr-pendencia' : '');
    }
    function limparErro() { erro.className = 'rr-erro'; erro.textContent = ''; }
    function atualizarBotao() {
      btnExcluir.disabled = !motivo || (motivo === 'outro' && !detalhe.value.trim());
    }

    veu.querySelectorAll('.rr-motivo').forEach(function (b) {
      b.addEventListener('click', function () {
        motivo = b.getAttribute('data-motivo');
        veu.querySelectorAll('.rr-motivo').forEach(function (x) {
          x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
        });
        limparErro(); atualizarBotao();
      });
    });
    detalhe.addEventListener('input', atualizarBotao);
    btnCancelar.addEventListener('click', fechar);
    veu.addEventListener('click', function (e) { if (e.target === veu) fechar(); });

    btnExcluir.addEventListener('click', function () {
      var montado = Core.montarPayload({
        visitaId: v.id, rotaId: v.rotaId, data: v.data, motivo: motivo,
        detalhe: detalhe.value, origem: opcoes.origem || 'roteirizador',
        solicitacaoId: opcoes.solicitacaoId, novaOrdem: opcoes.novaOrdem,
        republicar: opcoes.republicar
      });
      if (!montado.ok) { mostrarErro(montado.erro); return; }
      limparErro();
      btnExcluir.disabled = true; btnCancelar.disabled = true;
      btnExcluir.textContent = 'Excluindo e conferindo…';
      Promise.resolve()
        .then(function () { return opcoes.executar(montado.payload); })
        .then(function (r) {
          btnCancelar.disabled = false;
          btnCancelar.textContent = 'Fechar';
          if (!r || r.ok !== true) {
            btnExcluir.disabled = false;
            btnExcluir.textContent = 'Excluir do SimpliRoute';
            mostrarErro((r && r.erro) || 'Não consegui excluir. Nada foi dado como concluído.',
              r && r.pendencia);
            if (opcoes.aoConcluir) opcoes.aoConcluir(r || { ok: false });
            return;
          }
          btnExcluir.remove();
          var passos = (r.passos || []).map(function (p) {
            return '<li class="ok">✓ ' + esc(p) + '</li>';
          }).join('');
          resultado.innerHTML =
            '<div class="rr-sucesso">' +
            (r.simulado ? '<span class="rr-sim">Simulação</span><br>' : '') +
            '<b>Paciente retirado da rota.</b> ' +
            (r.simulado ? 'Isto foi uma simulação com dados fictícios; nada foi excluído de verdade.'
                        : 'Visita excluída, rota renumerada e conferida.') +
            (passos ? '<ul class="rr-passos">' + passos + '</ul>' : '') +
            '</div>';
          if (opcoes.desfazer && r.retiradaId) {
            var btnDesfazer = document.createElement('button');
            btnDesfazer.type = 'button';
            btnDesfazer.className = 'rr-btn rr-btn-desfazer';
            btnDesfazer.textContent = 'Desfazer (mesmo dia)';
            veu.querySelector('.rr-acoes').appendChild(btnDesfazer);
            btnDesfazer.addEventListener('click', function () {
              btnDesfazer.disabled = true;
              btnDesfazer.textContent = 'Recriando a visita…';
              Promise.resolve()
                .then(function () { return opcoes.desfazer(r.retiradaId); })
                .then(function (d) {
                  if (!d || d.ok !== true) {
                    btnDesfazer.disabled = false;
                    btnDesfazer.textContent = 'Desfazer (mesmo dia)';
                    mostrarErro((d && d.erro) || 'Não consegui desfazer. A retirada continua valendo.');
                    return;
                  }
                  btnDesfazer.remove();
                  resultado.innerHTML = '<div class="rr-sucesso">' +
                    (d.simulado ? '<span class="rr-sim">Simulação</span><br>' : '') +
                    '<b>Retirada desfeita.</b> A visita voltou para a posição original e a rota foi conferida.</div>';
                  if (opcoes.aoConcluir) opcoes.aoConcluir({ ok: true, desfeita: true, simulado: !!d.simulado });
                })
                .catch(function () {
                  btnDesfazer.disabled = false;
                  btnDesfazer.textContent = 'Desfazer (mesmo dia)';
                  mostrarErro('Não consegui desfazer. A retirada continua valendo.');
                });
            });
          }
          if (opcoes.aoConcluir) opcoes.aoConcluir(r);
        })
        .catch(function () {
          btnExcluir.disabled = false; btnCancelar.disabled = false;
          btnExcluir.textContent = 'Excluir do SimpliRoute';
          mostrarErro('Falha de comunicação. Nada foi dado como concluído; confira a rota antes de tentar de novo.');
        });
    });

    return { fechar: fechar };
  }

  window.RetiradaRota = { abrir: abrir };
})();
