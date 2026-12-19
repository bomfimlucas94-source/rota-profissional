/* Minha Rota · Etapa 3 — popup de aviso nos apps (Motorista,
   Terceirizado, Médico, Enfermeiro e Enfermeiro Avaliador).
 *
 * Como funciona:
 *   - Aviso chega por push (app fechado: notificação do sw.js; ao tocar,
 *     o sw.js manda a mensagem para a página) ou com o app aberto, pela
 *     mensagem do service worker / chamada direta MinhaRotaPopup.mostrar.
 *   - Um aviso de cada vez, em fila. Só sai pelo "Entendi" (ou
 *     "Ver visita"): um toque, seguro para quem está dirigindo.
 *   - Tocar em "Entendi" registra a confirmação de visualização com a
 *     hora real do clique. Se o backend ainda não estiver ligado (ou a
 *     rede falhar), a confirmação fica numa fila local e é reenviada ao
 *     abrir o app — nunca é dada como registrada sem resposta real.
 *   - Depois do "Entendi", o app mostra o selo verde
 *     "✓ Visualização confirmada às HH:MM".
 *
 * O texto do aviso nunca menciona o sistema de bastidor: quem usa o app
 * só vê a visita/rota dele. Nenhum check-in é pedido aqui (enfermeiro
 * de rota não faz check-in) e nenhum item crítico bloqueia nada.
 */
(function () {
  'use strict';
  if (window.MinhaRotaPopup) return;

  var CHAVE_PENDENTES = 'mr-etapa3-confirmacoes-pendentes';
  var fila = [], mostrando = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function hhmm(d) {
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
  }
  function pendentes() {
    try { return JSON.parse(localStorage.getItem(CHAVE_PENDENTES) || '[]'); } catch (e) { return []; }
  }
  function gravarPendentes(lista) {
    try { localStorage.setItem(CHAVE_PENDENTES, JSON.stringify(lista)); } catch (e) { /* sem storage: segue */ }
  }

  /* Tenta registrar no servidor; se não der, guarda para reenviar. */
  function registrar(aviso, confirmadoEm) {
    var registro = {
      aviso_id: aviso.id || null, tipo: aviso.tipo || 'aviso',
      paciente: aviso.paciente || '', confirmado_em: confirmadoEm.toISOString()
    };
    var tentar = (window.IntegracaoEtapa3 && window.IntegracaoEtapa3.registrarConfirmacao)
      ? window.IntegracaoEtapa3.registrarConfirmacao(registro)
      : Promise.resolve({ ok: false, pendenteBackend: true });
    return tentar.then(function (r) {
      if (!r || r.ok !== true) {
        var lista = pendentes(); lista.push(registro); gravarPendentes(lista);
      }
      return r;
    }).catch(function () {
      var lista = pendentes(); lista.push(registro); gravarPendentes(lista);
    });
  }

  /* Reenvia confirmações guardadas (abertura do app / volta da rede). */
  function reenviarPendentes() {
    if (!window.IntegracaoEtapa3 || !window.IntegracaoEtapa3.configurada()) return;
    var lista = pendentes();
    if (!lista.length) return;
    gravarPendentes([]);
    lista.forEach(function (registro) {
      window.IntegracaoEtapa3.registrarConfirmacao(registro).then(function (r) {
        if (!r || r.ok !== true) { var l = pendentes(); l.push(registro); gravarPendentes(l); }
      }).catch(function () { var l = pendentes(); l.push(registro); gravarPendentes(l); });
    });
  }

  function selo(aviso, quando) {
    var el = document.createElement('div');
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:99999;background:#1d6b3a;color:#fff;' +
      'border-radius:14px;padding:14px 16px;font:600 15px/1.35 system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35)';
    el.textContent = '✓ Visualização confirmada às ' + hhmm(quando) +
      (aviso.paciente ? ' · ' + aviso.paciente : '');
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 6000);
  }

  function fechar(aviso, verVisita) {
    var quando = new Date();
    registrar(aviso, quando);
    selo(aviso, quando);
    mostrando = null;
    var fundo = document.getElementById('mr-popup-fundo');
    if (fundo) fundo.remove();
    document.dispatchEvent(new CustomEvent('mr-aviso-confirmado', {
      detail: { aviso: aviso, confirmado_em: quando.toISOString(), ver_visita: !!verVisita }
    }));
    if (verVisita && aviso.url) location.href = aviso.url;
    proximo();
  }

  function proximo() {
    if (mostrando || !fila.length || !document.body) return;
    var aviso = fila.shift();
    mostrando = aviso;
    var fundo = document.createElement('div');
    fundo.id = 'mr-popup-fundo';
    fundo.style.cssText = 'position:fixed;inset:0;z-index:99998;background:rgba(38,4,28,.62);' +
      'display:flex;align-items:flex-end;justify-content:center;padding:16px;box-sizing:border-box';
    fundo.innerHTML =
      '<div role="alertdialog" aria-modal="true" aria-label="' + esc(aviso.titulo || 'Aviso da sua rota') + '" ' +
      'style="background:#fff;color:#2b1220;border-radius:20px;max-width:480px;width:100%;padding:22px;' +
      'font:400 16px/1.45 system-ui,sans-serif;box-shadow:0 18px 50px rgba(0,0,0,.4)">' +
      '<div style="font-size:13px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#8a5a00">' +
      esc(aviso.tipoRotulo || 'Nova visita / mudança na rota') + '</div>' +
      '<h2 style="margin:8px 0 6px;font-size:22px;line-height:1.2">' + esc(aviso.titulo || 'Você tem uma atualização na sua rota') + '</h2>' +
      (aviso.paciente ? '<p style="margin:0 0 4px;font-weight:700">' + esc(aviso.paciente) + '</p>' : '') +
      (aviso.texto ? '<p style="margin:0 0 8px">' + esc(aviso.texto) + '</p>' : '') +
      (fila.length ? '<p style="margin:0 0 8px;color:#6b5560;font-size:14px">E mais ' + fila.length + ' aviso(s) depois deste.</p>' : '') +
      '<div style="display:flex;gap:10px;margin-top:16px">' +
      '<button type="button" data-mr-entendi style="flex:1;border:0;border-radius:14px;padding:16px;' +
      'background:#5f0040;color:#fff;font:700 17px system-ui,sans-serif;cursor:pointer">Entendi</button>' +
      (aviso.url ? '<button type="button" data-mr-ver style="flex:1;border:2px solid #5f0040;border-radius:14px;padding:16px;' +
        'background:#fff;color:#5f0040;font:700 17px system-ui,sans-serif;cursor:pointer">Ver visita</button>' : '') +
      '</div></div>';
    document.body.appendChild(fundo);
    fundo.querySelector('[data-mr-entendi]').addEventListener('click', function () { fechar(aviso, false); });
    var ver = fundo.querySelector('[data-mr-ver]');
    if (ver) ver.addEventListener('click', function () { fechar(aviso, true); });
    fundo.querySelector('[data-mr-entendi]').focus();
  }

  function mostrar(aviso) {
    if (!aviso) return;
    fila.push(aviso);
    if (document.body) proximo();
    else document.addEventListener('DOMContentLoaded', proximo);
  }

  /* Push tocado / aviso com app aberto: o sw.js manda a mensagem com o
     aviso dentro (payload do push). Mensagem antiga de rota, sem aviso,
     continua com o comportamento de hoje — aqui não fazemos nada. */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function (e) {
      var d = e.data || {};
      if (d.aviso) mostrar(d.aviso);
    });
  }
  window.addEventListener('online', reenviarPendentes);
  document.addEventListener('DOMContentLoaded', reenviarPendentes);

  window.MinhaRotaPopup = { mostrar: mostrar, reenviarPendentes: reenviarPendentes };
})();
