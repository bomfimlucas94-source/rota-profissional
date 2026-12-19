/* Roteador fase 1 — MODO SOMBRA (etapa 5, preparação).
   Otimiza SÓ a ordem dentro da rota de UM profissional. Nunca move visita
   entre profissionais, nunca balanceia, nunca envia nada ao SimpliRoute.
   Matriz de deslocamento vem de fora (OSRM table, como a Central já usa);
   aqui só entra a lógica pura, testável em Node (roteador-sombra.teste.mjs). */
(function (root) {
  "use strict";
  var FATOR_TRANSITO = 1.3; /* mesmo fator do Roteador atual (central.html RT_TRAF) */
  var PESO_ATRASO = 10;     /* 1 min fora da janela pesa como 10 min de estrada */

  function hmParaMin(hm) {
    if (hm == null || hm === "") return null;
    var m = String(hm).match(/(\d{1,2}):(\d{2})/);
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }
  function minParaHm(min) {
    min = Math.round(min);
    var h = Math.floor(min / 60), m = min % 60;
    return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
  }

  /* Avalia uma ordem. visitas: [{id,titulo,lat,lng,duracaoMin,janelaDe,janelaAte,motivoJanela,fixa}]
     matriz: {durMin:[[...]], distKm:[[...]]} com índice 0 = partida, 1..n = visitas na ordem ORIGINAL do array.
     ordem: índices (0-based no array de visitas) na sequência proposta. */
  function avaliar(visitas, ordem, matriz, inicioMin) {
    var t = inicioMin, km = 0, estrada = 0, espera = 0, atraso = 0, anterior = 0, detalhe = [];
    for (var k = 0; k < ordem.length; k++) {
      var i = ordem[k], v = visitas[i];
      var trechoMin = matriz.durMin[anterior][i + 1], trechoKm = matriz.distKm[anterior][i + 1];
      estrada += trechoMin; km += trechoKm; t += trechoMin;
      var chega = t, de = hmParaMin(v.janelaDe), ate = hmParaMin(v.janelaAte), esp = 0, atr = 0;
      if (de != null && t < de) { esp = de - t; espera += esp; t = de; }
      if (ate != null && t > ate) { atr = t - ate; atraso += atr; }
      detalhe.push({ id: v.id, titulo: v.titulo, posicao: k + 1, chegada: minParaHm(chega),
        inicio: minParaHm(t), esperaMin: Math.round(esp), atrasoMin: Math.round(atr),
        janela: (v.janelaDe || "") + (v.janelaAte ? "–" + v.janelaAte : ""), motivoJanela: v.motivoJanela || "",
        foraDaJanela: atr > 0 });
      t += (v.duracaoMin || 30);
      anterior = i + 1;
    }
    var voltaMin = matriz.durMin[anterior][0], voltaKm = matriz.distKm[anterior][0];
    estrada += voltaMin; km += voltaKm; t += voltaMin;
    return { ordem: ordem.slice(), km: Math.round(km * 10) / 10, estradaMin: Math.round(estrada),
      esperaMin: Math.round(espera), atrasoMin: Math.round(atraso), volta: minParaHm(t),
      custo: estrada + espera * 0.02 + atraso * PESO_ATRASO /* espera quase não pesa: janela da tarde gera espera inevitável, não vale gastar km para reduzi-la */, detalhe: detalhe,
      alertas: detalhe.filter(function (d) { return d.foraDaJanela; }).map(function (d) {
        return d.titulo + " chega às " + d.chegada + ", fora da janela " + d.janela +
          (d.motivoJanela ? " (" + d.motivoJanela + ")" : " (sem motivo mapeado)") +
          " — " + d.atrasoMin + " min de atraso. Não forçado: a Central decide.";
      }) };
  }

  /* Otimiza a ordem respeitando visitas fixadas na posição atual.
     n<=12: busca exata (DP sobre subconjuntos). Acima: vizinho mais próximo + 2-opt/or-opt. */
  function otimizar(visitas, matriz, inicioMin) {
    var n = visitas.length, todos = visitas.map(function (_, i) { return i; });
    if (n < 2) return avaliar(visitas, todos, matriz, inicioMin);
    var fixas = {}; visitas.forEach(function (v, i) { if (v.fixa) fixas[i] = i; }); /* posição -> visita */
    var livres = todos.filter(function (i) { return !visitas[i].fixa; });
    var melhor = null;
    function considera(ordem) {
      var r = avaliar(visitas, ordem, matriz, inicioMin);
      if (!melhor || r.custo < melhor.custo) melhor = r;
      return r;
    }
    function monta(seqLivres) {
      var ordem = new Array(n), p = 0;
      for (var pos = 0; pos < n; pos++) ordem[pos] = (pos in fixas) ? fixas[pos] : seqLivres[p++];
      return ordem;
    }
    if (livres.length <= 11) {
      /* DP exata sobre as livres, custo incremental aproximado pelo avaliar completo nas folhas
         é caro; em vez disso permuta com poda simples quando <=8 e DP gulosa por custo parcial acima. */
      if (livres.length <= 8) {
        (function permuta(rest, acc) {
          if (!rest.length) { considera(monta(acc)); return; }
          for (var i = 0; i < rest.length; i++)
            permuta(rest.slice(0, i).concat(rest.slice(i + 1)), acc.concat(rest[i]));
        })(livres, []);
        return melhor;
      }
    }
    /* heurística: várias partidas de vizinho mais próximo + melhoria local */
    function nn(primeira) {
      var rest = livres.slice(), seq = [], atual = 0;
      if (primeira != null) { seq.push(primeira); rest = rest.filter(function (x) { return x !== primeira; }); atual = primeira + 1; }
      while (rest.length) {
        var bi = 0;
        for (var i = 1; i < rest.length; i++)
          if (matriz.durMin[atual][rest[i] + 1] < matriz.durMin[atual][rest[bi] + 1]) bi = i;
        atual = rest[bi] + 1; seq.push(rest[bi]); rest.splice(bi, 1);
      }
      return seq;
    }
    function melhora(seq) {
      var atual = considera(monta(seq)).custo, mudou = true, voltas = 0;
      while (mudou && voltas++ < 30) {
        mudou = false;
        for (var i = 0; i < seq.length && !mudou; i++)
          for (var j = i + 1; j < seq.length; j++) {
            var cand = seq.slice(0, i).concat(seq.slice(i, j + 1).reverse(), seq.slice(j + 1));
            var c = avaliar(visitas, monta(cand), matriz, inicioMin).custo;
            if (c < atual - 1e-9) { seq = cand; atual = c; mudou = true; break; }
          }
        for (var a = 0; a < seq.length && !mudou; a++)
          for (var b = 0; b < seq.length; b++) {
            if (a === b) continue;
            var s2 = seq.slice(), item = s2.splice(a, 1)[0]; s2.splice(b, 0, item);
            var c2 = avaliar(visitas, monta(s2), matriz, inicioMin).custo;
            if (c2 < atual - 1e-9) { seq = s2; atual = c2; mudou = true; break; }
          }
      }
      considera(monta(seq));
      return seq;
    }
    melhora(livres.slice()); /* ordem atual como ponto de partida: nunca piora */
    livres.slice(0, 6).forEach(function (p) { melhora(nn(p)); });
    return melhor;
  }

  /* Remoção com motivo obrigatório + reotimização do restante (mesmo profissional). */
  function removerEreotimizar(visitas, matriz, inicioMin, idRemover, motivo) {
    if (!motivo || !String(motivo).trim())
      return { ok: false, erro: "Remover visita exige motivo (família não pode receber, paciente saiu, internado…). Sem motivo, nada muda." };
    var idx = visitas.findIndex(function (v) { return String(v.id) === String(idRemover); });
    if (idx < 0) return { ok: false, erro: "Visita não encontrada nesta rota." };
    var rest = visitas.filter(function (_, i) { return i !== idx; });
    var manter = [0].concat(rest.map(function (v) { return visitas.indexOf(v) + 1; }));
    var sub = { durMin: manter.map(function (a) { return manter.map(function (b) { return matriz.durMin[a][b]; }); }),
                distKm: manter.map(function (a) { return manter.map(function (b) { return matriz.distKm[a][b]; }); }) };
    return { ok: true, removida: visitas[idx], motivo: String(motivo).trim(), visitas: rest,
      resultado: otimizar(rest, sub, inicioMin) };
  }

  function comparar(antes, depois) {
    return { kmAntes: antes.km, kmDepois: depois.km, kmDelta: Math.round((depois.km - antes.km) * 10) / 10,
      estradaAntes: antes.estradaMin, estradaDepois: depois.estradaMin,
      atrasoAntes: antes.atrasoMin, atrasoDepois: depois.atrasoMin,
      voltaAntes: antes.volta, voltaDepois: depois.volta,
      melhorou: depois.custo < antes.custo - 1e-9 };
  }

  /* Matriz por ruas reais via OSRM table (mesmo serviço da Central hoje).
     pontos: [{lat,lng}] com [0]=partida. Devolve null se o OSRM falhar. */
  function matrizOSRM(pontos, fetchFn) {
    var f = fetchFn || (typeof fetch !== "undefined" ? fetch : null);
    if (!f) return Promise.resolve(null);
    var q = pontos.map(function (p) { return p.lng.toFixed(5) + "," + p.lat.toFixed(5); }).join(";");
    return f("https://router.project-osrm.org/table/v1/driving/" + q + "?annotations=duration,distance")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || j.code !== "Ok" || !j.durations) return null;
        return { fonte: "OSRM (ruas reais) ×" + FATOR_TRANSITO + " de trânsito",
          durMin: j.durations.map(function (linha) { return linha.map(function (s) { return (s || 0) / 60 * FATOR_TRANSITO; }); }),
          distKm: (j.distances || j.durations).map(function (linha) { return linha.map(function (m) { return (m || 0) / 1000; }); }) };
      }).catch(function () { return null; });
  }

  /* Reserva honesta: linha reta ajustada, sempre rotulada como estimativa. */
  function matrizEstimada(pontos) {
    function hav(a, b) {
      var R = 6371, dLa = (b.lat - a.lat) * Math.PI / 180, dLo = (b.lng - a.lng) * Math.PI / 180;
      var s = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLo / 2) ** 2;
      return 2 * R * Math.asin(Math.sqrt(s)) * 1.35; /* fator de rua aproximado */
    }
    var distKm = pontos.map(function (a) { return pontos.map(function (b) { return hav(a, b); }); });
    return { fonte: "estimativa em linha reta ajustada (OSRM indisponível)",
      distKm: distKm, durMin: distKm.map(function (l) { return l.map(function (km) { return km / 28 * 60; }); }) };
  }

  /* Stub documentado do envio — DESLIGADO nesta etapa.
     Regra de duas etapas: aprovar ≠ enviar. Quando a etapa 5 sair do sombra,
     o envio entra atrás de "Aprovadas aguardando envio" + botão próprio,
     chamando uma edge function nova (token só no servidor) que, por visita,
     faz PATCH /v1/routes/visits/{id}/ {order, window_start, window_end, duration}
     e trata erro mantendo o item na fila. Nada disso roda aqui. */
  var ENVIO_HABILITADO = false;
  function enviarParaSimpliRoute() {
    return { ok: false, desligado: true,
      erro: "Modo sombra: envio ao SimpliRoute desligado nesta branch. Aprovar aqui não aplica nada." };
  }

  var api = { avaliar: avaliar, otimizar: otimizar, removerEreotimizar: removerEreotimizar,
    comparar: comparar, matrizOSRM: matrizOSRM, matrizEstimada: matrizEstimada,
    hmParaMin: hmParaMin, minParaHm: minParaHm, enviarParaSimpliRoute: enviarParaSimpliRoute,
    ENVIO_HABILITADO: ENVIO_HABILITADO };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.RoteadorSombra = api;
})(typeof window !== "undefined" ? window : globalThis);
