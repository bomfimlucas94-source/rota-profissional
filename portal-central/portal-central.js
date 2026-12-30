/* Central de Operações dentro do Portal Logística (30/12/2026).
   O menu da Central vira ramificação de "Central Minha Rota" (antes "Central de Operações") no menu lateral do portal:
   cada tela tem endereço próprio (/central/roteador, /central/acesso-motoristas...), o menu do portal marca a tela aberta,
   mostra os contadores (ex.: localizações pendentes) e esconde o que o perfil da pessoa na Central não usa.
   Só é carregado pelo Worker "minharota-central" (portal). O endereço antigo da Central não usa este arquivo. */
(function () {
  if (window.MR_PORTAL !== true || typeof render !== "function") return;
  var BASE = document.documentElement.getAttribute("data-base") || "/central";
  // [endereço, aba da Central] — "operacoes" abre a operação (Visita Médica, Enfermagem ou Implantação)
  var TELAS = [["operacoes", null], ["roteador", "aju"], ["localizacoes", "loc"], ["ao-vivo", "fro"], ["plantoes", "motf"], ["manutencao", "man"],
    ["ticket-log", "motc"], ["canal", "can"], ["conversas", "motv"], ["cadastros", "cad"], ["acesso-motoristas", "mota"]];
  var SO_LOGISTICA = { roteador: 1, localizacoes: 1, plantoes: 1, manutencao: 1, "ticket-log": 1, conversas: 1, cadastros: 1, "acesso-motoristas": 1 };
  function tela(slug) { for (var i = 0; i < TELAS.length; i++) if (TELAS[i][0] === slug) return TELAS[i]; return null; }
  function slugAtual() {
    if (OPX.emOperacoes(S.tab)) return "operacoes";
    for (var i = 0; i < TELAS.length; i++) if (TELAS[i][1] === S.tab) return TELAS[i][0];
    return "operacoes";
  }
  function slugUrl() { var p = location.pathname.replace(/\/+$/, ""); return p.indexOf(BASE + "/") === 0 ? p.slice(BASE.length + 1) : ""; }
  function pode(slug) { return LOGI() || !SO_LOGISTICA[slug]; }
  // Abre a tela pelo mesmo caminho dos botões da Central (botão escondido com data-tab / data-opnav).
  function ir(slug) {
    var t = tela(slug); if (!t || !pode(slug)) return false;
    var f = document.createElement("button"); f.type = "button"; f.style.display = "none";
    if (t[1]) f.dataset.tab = t[1]; else f.dataset.opnav = OPX.op || OPX.opsVisiveis(S.perfil)[0];
    document.body.appendChild(f); f.click(); f.remove(); return true;
  }
  function contador(t) {
    try {
      var h = t[0] === "operacoes" ? grpBadge("ped") : clBadge(t[1], (GRP.find(function (g) { return g[2].some(function (y) { return y[0] === t[1]; }); }) || [])[0]);
      return (String(h || "").match(/>(\d+)</) || [])[1] || "";
    } catch (e) { return ""; }
  }
  // Itens da ramificação no menu do portal (fica no <portal-topo>, shadow DOM aberto).
  function menu() {
    var pt = document.querySelector("portal-topo"), r = pt && pt.shadowRoot; if (!r) return;
    r.querySelectorAll('.pn-w[data-sec="central-operacoes"] .pn-x[data-p]').forEach(function (a) {
      var t = tela(a.getAttribute("data-p").slice(BASE.length + 1)); if (!t) return;
      var fora = !pode(t[0]);
      a.style.display = fora ? "none" : ""; a.classList.toggle("off", fora);
      var n = fora ? "" : contador(t), b = a.querySelector("b.mrb");
      if (n) {
        if (!b) { b = document.createElement("b"); b.className = "mrb"; b.style.cssText = "margin-left:auto;flex:none;background:#FBB040;color:#3A0026;border-radius:999px;font-size:10.5px;font-weight:800;padding:0 7px;line-height:17px"; a.appendChild(b); }
        if (b.textContent !== n) b.textContent = n;
      } else if (b) b.remove();
    });
  }
  var pronto = false, desenhar = render;
  render = function () {
    var x = desenhar.apply(this, arguments);
    if (!S.token || S.trocar) return x;
    if (!pronto) { pronto = true; var s0 = slugUrl(); if (s0 && s0 !== slugAtual() && ir(s0)) return x; }
    var s = slugAtual(), alvo = BASE + "/" + s;
    if (location.pathname.replace(/\/+$/, "") !== alvo) history[slugUrl() ? "pushState" : "replaceState"](null, "", alvo + location.search);
    menu();
    return x;
  };
  // O menu do portal troca o endereço (pushState + popstate): a Central abre a tela correspondente.
  window.addEventListener("popstate", function () { var s = slugUrl(); if (pronto && s && s !== slugAtual()) ir(s); });
  if (S.token && !S.trocar) render();
})();
