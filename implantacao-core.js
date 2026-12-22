/* minharota · Etapa 4 — Implantação: núcleo de regras (sem tela, sem rede).
 *
 * Compartilhado pela Central (implantacao.html) e pelo aplicativo do
 * enfermeiro avaliador (avaliador.html). Por isso este arquivo NÃO cita
 * nenhum sistema de bastidor: o avaliador nunca vê essa menção.
 * A camada que conversa com o bastidor fica isolada em
 * implantacao-integracao.js, carregada só pela Central.
 *
 * Regras fechadas com Lucas (18/12/2026):
 *  - Prioridade zero: avaliação Bradesco em hospital, SLA de 4 horas.
 *  - Depois: avaliação > avaliação+admissão > admissão (por último).
 *    Uma avaliação nova pode passar na frente de uma admissão.
 *  - Avaliação em residência tem prazo maior — valor A DEFINIR por Lucas.
 *    Nenhum número é inventado aqui.
 *  - Convênios de hoje: Bradesco, Amil, Casse. Qualquer outro entra como
 *    "Outros (a definir)" até Lucas fechar a lista completa.
 *  - Aprovar NÃO cria nem envia nada: item aprovado espera em
 *    "Aprovadas aguardando envio" até o botão de envio da Central.
 *    Erro de envio mantém o item na fila, com o erro visível.
 *  - Sem checklist clínico nem parecer de admissão: escopo é Logística.
 *  - Comprovante de pedágio/estacionamento nunca é guardado na Central:
 *    vai direto anexado à visita (ver enviarComprovante).
 */
(function (global) {
  "use strict";

  var TIPOS = ["Avaliação", "Admissão", "Avaliação + Admissão"];
  var CONVENIOS = ["Bradesco", "Amil", "Casse", "Outros (a definir)"];
  var LOCAIS = ["Hospital", "Residência"];
  var SLA_P0_MIN = 240; /* 4 horas — só prioridade zero */

  /* ---------- prioridade ---------- */
  function prioridade(p) {
    if (p.tipo === "Avaliação" && p.convenio === "Bradesco" && p.local === "Hospital") {
      return { n: 0, tag: "Prioridade zero · Bradesco em hospital", slaMin: SLA_P0_MIN };
    }
    if (p.tipo === "Avaliação") return { n: 1, tag: "Prioridade um · Avaliação", slaMin: null };
    if (p.tipo === "Avaliação + Admissão") return { n: 2, tag: "Avaliação + Admissão", slaMin: null };
    return { n: 3, tag: "Admissão", slaMin: null };
  }

  /* Relógio de SLA do cartão. Só P0 tem prazo fechado (4h).
     Residência: prazo maior, valor a definir — devolve o aviso, sem número. */
  function sla(p, agoraMs) {
    var pr = prioridade(p);
    if (pr.slaMin) {
      var criado = p.criadoEm ? Date.parse(p.criadoEm) : agoraMs;
      var restaMin = Math.round((criado + pr.slaMin * 60000 - agoraMs) / 60000);
      var abs = Math.abs(restaMin);
      var rel = Math.floor(abs / 60) + "h" + String(abs % 60).padStart(2, "0");
      if (restaMin < 0) return { nivel: "estourado", texto: "⏱ SLA estourado há " + rel + " (prazo de 4h)" };
      if (restaMin < 60) return { nivel: "perto", texto: "⏱ SLA: faltam " + rel + " de 4h — prazo perto, na frente de tudo" };
      return { nivel: "ok", texto: "⏱ SLA: faltam " + rel + " de 4h" };
    }
    if (p.tipo === "Avaliação" && p.local === "Residência") {
      return { nivel: "info", texto: "Residência: prazo maior (valor a definir)" };
    }
    return { nivel: "info", texto: "SLA conforme prioridade" };
  }

  /* Fila da Logística: prioridade primeiro; dentro dela, quem espera há
     mais tempo (criadoEm mais antigo) na frente. É isso que faz uma
     avaliação nova passar uma admissão que já estava na fila. */
  function ordenarPedidos(pedidos) {
    return pedidos.slice().sort(function (a, b) {
      var d = prioridade(a).n - prioridade(b).n;
      if (d) return d;
      return String(a.criadoEm || "").localeCompare(String(b.criadoEm || ""));
    });
  }

  /* ---------- formulário padrão do administrativo ---------- */
  function validarPedido(p) {
    var erros = [];
    if (!p.paciente || !String(p.paciente).trim()) erros.push("Informe o nome do paciente.");
    if (!p.iw || !String(p.iw).trim()) erros.push("Informe o ID do IW.");
    if (!p.endereco || !String(p.endereco).trim()) erros.push("Informe o endereço do hospital ou da casa.");
    if (!p.telefone || !String(p.telefone).trim()) erros.push("Informe o telefone da família.");
    if (!p.medico || !String(p.medico).trim()) erros.push("Informe o médico responsável.");
    if (TIPOS.indexOf(p.tipo) < 0) erros.push("Escolha o tipo de visita.");
    if (CONVENIOS.indexOf(p.convenio) < 0) erros.push("Escolha o convênio (Bradesco, Amil, Casse ou Outros a definir).");
    if (LOCAIS.indexOf(p.local) < 0) erros.push("Marque Hospital ou Residência.");
    return erros;
  }

  /* ---------- sugestão de rota pelo endereço ----------
     Heurística de preview: casa o bairro/região citado no endereço com as
     regiões de cada rota em curso e sugere a posição pela prioridade
     (antes da primeira visita de prioridade menor). A sugestão é só
     sugestão — a decisão é da Logística. Encaixe por distância real de
     rua entra com o roteirizador (etapa 5); não inventamos km aqui. */
  function sugerirRota(pedido, rotas) {
    if (!rotas || !rotas.length) return null;
    var end = String(pedido.endereco || "").toLowerCase();
    var escolhida = null, motivo = "";
    for (var i = 0; i < rotas.length && !escolhida; i++) {
      var regioes = rotas[i].regioes || [];
      for (var j = 0; j < regioes.length; j++) {
        if (end.indexOf(String(regioes[j]).toLowerCase()) >= 0) {
          escolhida = rotas[i];
          motivo = "endereço na região " + regioes[j] + ", coberta por esta rota em curso";
          break;
        }
      }
    }
    if (!escolhida) {
      escolhida = rotas[0];
      motivo = "região do endereço não reconhecida — rota em curso mais próxima a confirmar pela Logística";
    }
    var pr = prioridade(pedido).n;
    var visitas = escolhida.visitas || [];
    var pos = visitas.length + 1;
    for (var k = 0; k < visitas.length; k++) {
      if (prioridade(visitas[k]).n > pr) { pos = k + 1; break; }
    }
    var onde = pr === 0
      ? "na frente das demais visitas, para cumprir o SLA de 4 horas"
      : pos > visitas.length
        ? "no fim da rota, depois das avaliações"
        : "como " + pos + "ª visita, na frente das de prioridade menor";
    return {
      rotaId: escolhida.id,
      avaliador: escolhida.avaliador,
      posicao: pos,
      texto: "Rota de " + escolhida.avaliador + " (" + motivo + ") — encaixe sugerido " + onde + "."
    };
  }

  /* ---------- duas etapas: aprovar ≠ enviar/criar ---------- */
  function aprovarPedido(p) {
    /* Aprovar só alinha a rota. Nada é criado fora daqui. */
    p.estado = "aprovado";
    p.erroEnvio = null;
    p.nota = "Encaixe aprovado/alinhado pela Logística. Nada criado ainda: aguardando o botão de criação na rota escolhida.";
    return p;
  }
  function recusarPedido(p, motivo) {
    if (!motivo || !String(motivo).trim()) throw new Error("Recusa exige motivo (ele volta para o administrativo).");
    p.estado = "recusado";
    p.motivoRecusa = String(motivo).trim();
    return p;
  }
  /* Só marca criado com resposta real da integração (id da visita).
     Sem resposta, o cartão continua na fila com o erro visível. */
  function registrarCriacao(p, resposta) {
    if (!resposta || resposta.ok !== true || !resposta.idVisita) {
      throw new Error("Criação sem confirmação da integração: cartão mantido na fila.");
    }
    p.estado = "criado";
    p.idVisita = resposta.idVisita;
    p.erroEnvio = null;
    p.nota = "Visita criada na rota escolhida. Popup de nova visita no aplicativo do avaliador, aguardando o “entendi”.";
    return p;
  }
  function registrarErroEnvio(p, erro) {
    p.estado = "aprovado"; /* continua em Aprovadas aguardando envio */
    p.erroEnvio = (erro && erro.message) ? erro.message : String(erro || "Erro desconhecido no envio.");
    p.nota = "Nada foi criado: o cartão continua na fila, com o erro visível, até a criação dar certo.";
    return p;
  }

  /* ---------- remarcação e retirada (pedidos do avaliador) ---------- */
  function remarcar(visitas, filaAmanha, id, pedido) {
    var idx = visitas.findIndex(function (v) { return v.id === id; });
    if (idx < 0) throw new Error("Visita não encontrada na rota de hoje.");
    if (!pedido.hora) throw new Error("Informe o novo horário combinado com a família.");
    var v = visitas[idx];
    if (pedido.modo === "amanha") {
      visitas.splice(idx, 1);
      var item = Object.assign({}, v, {
        hora: pedido.hora,
        motivoRemarcacao: pedido.motivo || "",
        estado: "remarcada_amanha"
      });
      filaAmanha.push(item);
      return { destino: "amanha", visita: item };
    }
    v.hora = pedido.hora;
    v.motivoRemarcacao = pedido.motivo || "";
    visitas.sort(function (a, b) { return String(a.hora).localeCompare(String(b.hora)); });
    return { destino: "hoje", visita: v, ordem: visitas.map(function (x) { return x.id; }) };
  }

  function solicitarRetirada(v, motivo, justificativa) {
    if (!motivo || !String(motivo).trim()) throw new Error("Retirada exige motivo.");
    v.retirada = { estado: "aguardando_aprovacao", motivo: String(motivo).trim(), justificativa: justificativa || "" };
    return v; /* visita continua na rota até aprovar E enviar */
  }
  function aprovarRetirada(v) {
    if (!v.retirada) throw new Error("Sem solicitação de retirada para aprovar.");
    v.retirada.estado = "aprovada_aguardando_envio"; /* aprovar não exclui nada */
    return v;
  }
  function recusarRetirada(v, motivo) {
    if (!motivo || !String(motivo).trim()) throw new Error("Recusa exige motivo (ele volta no aplicativo).");
    v.retirada = { estado: "recusada", motivoRecusa: String(motivo).trim() };
    return v;
  }
  function confirmarEnvioRetirada(visitas, id, resposta) {
    if (!resposta || resposta.ok !== true) {
      throw new Error("Envio sem confirmação: visita mantida na rota, solicitação continua na fila.");
    }
    var idx = visitas.findIndex(function (v) { return v.id === id; });
    if (idx >= 0) visitas.splice(idx, 1);
    return visitas;
  }

  /* ---------- popup + confirmação de visualização ---------- */
  function enfileirarPopup(fila, popup) { fila.push(popup); return fila; }
  function confirmarPopup(fila, confirmacoes, agoraISO) {
    var p = fila.shift();
    if (!p) return null;
    var c = { titulo: p.titulo, paciente: p.paciente, detalhe: p.detalhe, confirmadoEm: agoraISO };
    confirmacoes.unshift(c);
    return c;
  }

  /* ---------- navegação (Waze sem nova aba, com volta para web) ---------- */
  function wazeDestino(v) {
    var q = (v.lat != null && v.lng != null) ? v.lat + "," + v.lng : encodeURIComponent(v.endereco || "");
    return { app: "waze://?ll=" + q + "&navigate=yes", web: "https://waze.com/ul?ll=" + q + "&navigate=yes" };
  }
  function mapsUrl(v) {
    var q = (v.lat != null && v.lng != null) ? v.lat + "," + v.lng : encodeURIComponent(v.endereco || "");
    return "https://www.google.com/maps/dir/?api=1&destination=" + q;
  }
  function telUrl(telefone) { return "tel:" + String(telefone || "").replace(/[^\d+]/g, ""); }

  /* ---------- comprovante: direto na visita, nunca na Central ----------
     Stub seguro: enquanto a integração não estiver configurada e testada,
     falha com erro visível e NÃO guarda o arquivo em lugar nenhum
     (nem Central, nem aparelho). Nunca finge anexo feito. */
  function enviarComprovante(visita, arquivo, valor) {
    return Promise.reject(new Error(
      "Anexo ainda não configurado neste preview: o comprovante não foi enviado nem guardado. " +
      "Na operação, ele vai direto anexado à visita, sem passar pela Central."
    ));
  }

  var api = {
    TIPOS: TIPOS, CONVENIOS: CONVENIOS, LOCAIS: LOCAIS, SLA_P0_MIN: SLA_P0_MIN,
    prioridade: prioridade, sla: sla, ordenarPedidos: ordenarPedidos,
    validarPedido: validarPedido, sugerirRota: sugerirRota,
    aprovarPedido: aprovarPedido, recusarPedido: recusarPedido,
    registrarCriacao: registrarCriacao, registrarErroEnvio: registrarErroEnvio,
    remarcar: remarcar, solicitarRetirada: solicitarRetirada,
    aprovarRetirada: aprovarRetirada, recusarRetirada: recusarRetirada,
    confirmarEnvioRetirada: confirmarEnvioRetirada,
    enfileirarPopup: enfileirarPopup, confirmarPopup: confirmarPopup,
    wazeDestino: wazeDestino, mapsUrl: mapsUrl, telUrl: telUrl,
    enviarComprovante: enviarComprovante
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.ImplantacaoCore = api;
})(typeof window !== "undefined" ? window : globalThis);
