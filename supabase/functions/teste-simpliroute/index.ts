// Teste prático da API do SimpliRoute (Implantação) — função TEMPORÁRIA, remover depois do teste.
// Só responde a sessão válida da Central (eq_check) com perfil "logistica".
// O token do SimpliRoute fica no cofre do banco (sr_token_servico) e só é lido aqui dentro.
// Trava extra: só roda se o secret TESTE_SIMPLIROUTE_ATIVO = "1" estiver definido no Supabase.
// Cada escrita exige confirmação digitada e só mexe em dados fictícios "TESTE — APAGAR", em dia futuro vazio.
// acoes: "leituras" | "criar_rota" | "criar_visita" | "conferir_visita" | "encaixar" | "conferir_rota" | "renumerar" | "limpar"
// VERSÃO DO CÓDIGO: teste-simpliroute-v6-2026-12-20 (confira esta linha no editor do Supabase antes do Deploy;
// a resposta do passo 0 traz o mesmo marcador em "versao_funcao" — sem ele, o código colado não é este.)
const VERSAO_FUNCAO = "teste-simpliroute-v6-2026-12-20";
const SR = "https://api.simpliroute.com";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: any) => new Response(JSON.stringify({ versao_funcao: VERSAO_FUNCAO, ...b }, null, 2), { headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function rpc(fn: string, args: unknown, key: string) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// Remove qualquer campo sensível da evidência devolvida (token nunca sai daqui).
function limpa(x: any): any {
  if (Array.isArray(x)) return x.map(limpa);
  if (x && typeof x === "object") {
    const o: any = {};
    for (const [k, v] of Object.entries(x)) if (!/token|authorization|password|senha|secret/i.test(k)) o[k] = limpa(v);
    return o;
  }
  return x;
}
const lista = (j: any) => Array.isArray(j) ? j : (j?.results || []);
const norm = (s: unknown) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const hojeSP = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const somaDias = (d: string, n: number) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
function dataValida(d: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const h = hojeSP();
  return d > h && d <= somaDias(h, 60); // sempre futuro, no máximo 60 dias
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (Deno.env.get("TESTE_SIMPLIROUTE_ATIVO") !== "1")
      return out({ ok: false, erro: "Função de teste desligada. Defina o secret TESTE_SIMPLIROUTE_ATIVO=1 no Supabase para ligar (e apague depois do teste)." });
    const body = await req.json().catch(() => ({}));
    const { token, acao } = body;
    if (!token || !acao) return out({ ok: false, erro: "Pedido inválido." });
    const ck = await rpc("eq_check", { p_token: token }, ANON);
    if (!ck?.ok) return out({ ok: false, erro: "sessao" });
    if ((ck.perfil || "logistica") !== "logistica") return out({ ok: false, erro: "Só o perfil Logística pode rodar o teste." });

    const tk = await rpc("sr_token_servico", {}, SRV);
    if (!tk) return out({ ok: false, erro: "Não consegui acessar o SimpliRoute (cofre)." });
    const H = { Authorization: "Token " + tk, "Content-Type": "application/json" };
    const chama = async (metodo: string, caminho: string, corpo?: unknown) => {
      const r = await fetch(SR + caminho, { method: metodo, headers: H, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
      const t = await r.text();
      let j: any = null; try { j = t ? JSON.parse(t) : null; } catch { j = { texto: t.slice(0, 500) }; }
      return { status: r.status, ok: r.ok, corpo: limpa(j) };
    };
    const rotasDoDia = async (d: string) => lista((await chama("GET", `/v1/routes/routes/?planned_date=${d}`)).corpo);

    // ---------- Passo 0: leituras ----------
    if (acao === "leituras") {
      const [conta, skills, motoristas, veiculos] = await Promise.all([
        chama("GET", "/v1/accounts/me/"), chama("GET", "/v1/routes/skills/"),
        chama("GET", "/v1/accounts/drivers/"), chama("GET", "/v1/routes/vehicles/"),
      ]);
      const sk = lista(skills.corpo), mot = lista(motoristas.corpo), vei = lista(veiculos.corpo);
      const dirceu = mot.filter((m: any) => norm(m.name).includes("dirceu")).map((m: any) => ({ id: m.id, nome: m.name, is_driver: m.is_driver }));
      // Diagnóstico (20/12): as 91 skills voltaram, mas s.name/s.title vieram vazios —
      // o nome NÃO mora nesses campos na resposta real. Ler de qualquer campo textual
      // da skill (skill, skill_name, label, description, nome...) e, na falta, da
      // string "número|nome" ou da string mais longa do objeto. A busca roda sobre
      // TODOS os valores textuais, então acha o profissional onde quer que o nome esteja.
      const textosSkill = (s: any): string[] => {
        if (typeof s === "string") return [s];
        if (!s || typeof s !== "object") return [];
        return Object.values(s).flatMap((v: any) =>
          typeof v === "string" ? [v] : (v && typeof v === "object" ? textosSkill(v) : []));
      };
      const nomeSkill = (s: any) => {
        if (typeof s === "string") return s;
        const direto = s?.name || s?.title || s?.skill || s?.skill_name || s?.label || s?.description || s?.nome;
        if (direto) return String(direto);
        const textos = textosSkill(s).filter(Boolean);
        return textos.find((x) => x.includes("|")) ||
          textos.sort((a, b) => b.length - a.length)[0] || "";
      };
      const idSkill = (s: any) => s?.id ?? s?.skill_id ?? s?.pk ?? null;
      const buscaSkill = (s: any) => norm(textosSkill(s).join(" ") || nomeSkill(s));
      const leonardo = sk.filter((s: any) => buscaSkill(s).includes("leonardo") && buscaSkill(s).includes("vasques"))
        .map((s: any) => ({ id: idSkill(s), nome: nomeSkill(s) }));
      // Listar qualquer skill com "leonardo" OU "vasques" (norm ignora maiúsculas/acentos).
      const leonardoOuVasques = sk.filter((s: any) => {
        const n = buscaSkill(s);
        return n.includes("leonardo") || n.includes("vasques");
      }).map((s: any) => ({ id: idSkill(s), nome: nomeSkill(s) }));
      // Dia futuro vazio: o informado, ou o primeiro sem rotas entre +3 e +30 dias.
      let dia = String(body.data || ""), rotasDia: any[] = [];
      if (dia) {
        if (!dataValida(dia)) return out({ ok: false, erro: "Data precisa ser futura (amanhã até +60 dias)." });
        rotasDia = await rotasDoDia(dia);
      } else {
        for (let i = 3; i <= 30 && !dia; i++) {
          const d = somaDias(hojeSP(), i);
          const r = await rotasDoDia(d);
          if (r.length === 0) { dia = d; rotasDia = r; }
        }
        if (!dia) return out({ ok: false, erro: "Não achei dia vazio nos próximos 30 dias. Informe uma data." });
      }
      return out({
        ok: true, passo: 0, dia_de_teste: dia, rotas_no_dia: rotasDia.length,
        conta_status: conta.status, conta: conta.ok ? { id: conta.corpo?.id, nome: conta.corpo?.name || conta.corpo?.company_name } : conta.corpo,
        dirceu, skill_dr_leonardo_vasques: leonardo,
        skills_leonardo_ou_vasques: leonardoOuVasques,
        skills_total: sk.length, skills_status: skills.status,
        motoristas_status: motoristas.status, veiculos_status: veiculos.status,
        // Estrutura crua das 3 primeiras skills (já sem campo sensível, via limpa)
        // para confirmar em qual campo o nome mora na resposta real da API.
        skills_estrutura_exemplos: sk.slice(0, 3),
        // Se nem "leonardo" nem "vasques" aparecerem, mostra o padrão de cadastro.
        ...(leonardoOuVasques.length === 0
          ? { skills_amostra_nomes: sk.slice(0, 20).map((s: any) => nomeSkill(s)) }
          : {}),
        veiculos_com_partida: vei.filter((v: any) => !v.deleted && v.location_start_latitude).slice(0, 15)
          .map((v: any) => ({ id: v.id, nome: v.name, placa: v.license_plate })),
        proximo: "Confira Dirceu, a skill e o dia vazio. Depois: acao=criar_rota com confirmacao='CRIAR ROTA TESTE'.",
      });
    }

    // ---------- Passo 1: rota de teste (plano novo, 3 visitas fictícias) ----------
    if (acao === "criar_rota") {
      if (body.confirmacao !== "CRIAR ROTA TESTE") return out({ ok: false, erro: "Confirmação incorreta. Nada foi criado." });
      const dia = String(body.data || "");
      if (!dataValida(dia)) return out({ ok: false, erro: "Data precisa ser futura (amanhã até +60 dias)." });
      const existentes = await rotasDoDia(dia);
      if (existentes.length > 0) return out({ ok: false, erro: `O dia ${dia} já tem ${existentes.length} rota(s). Escolha um dia vazio.` });
      const motorista = Number(body.motorista_id), veiculo = Number(body.veiculo_id), skill = Number(body.skill_id);
      if (!motorista || !veiculo || !skill) return out({ ok: false, erro: "Informe motorista_id, veiculo_id e skill_id (do passo 0)." });
      const vei = lista((await chama("GET", "/v1/routes/vehicles/")).corpo).find((v: any) => Number(v.id) === veiculo);
      if (!vei?.location_start_latitude) return out({ ok: false, erro: "Veículo sem endereço de partida cadastrado; escolha outro." });
      const lat = Number(vei.location_start_latitude), lng = Number(vei.location_start_longitude), end = String(vei.location_start_address || "Base Solar (teste)");
      const ficticia = (n: number, hora: string) => ({
        title: `TESTE — APAGAR — visita fictícia ${n}`, address: end, latitude: lat, longitude: lng,
        order: n, load: 0, window_start: "08:00:00", window_end: "18:00:00", duration: "00:30:00",
        contact_name: "Paciente Fictício de Teste", contact_phone: "+55 21 90000-0000",
        reference: `IW-TESTE-ROTA-${n}`, notes: "TESTE de integração — apagar. Não atender.",
        skills_required: [skill], planned_date: dia, estimated_time_arrival: hora, request_status: "created",
      });
      const plano = {
        name: `TESTE — APAGAR — plano ${dia}`, start_date: dia, end_date: dia,
        routes: [{
          driver: String(motorista), vehicle: String(veiculo), planned_date: dia,
          total_distance: "0", total_duration: "03:00:00", total_load: 0, total_load_percentage: 0,
          total_load_2: 0, total_load_2_percentage: 0, total_load_3: 0, total_load_3_percentage: 0,
          estimated_time_start: "08:00:00", estimated_time_end: "18:00:00", request_status: "created", comment: null,
          location_start_address: end, location_start_latitude: lat, location_start_longitude: lng,
          location_end_address: end, location_end_latitude: lat, location_end_longitude: lng,
          visits: [ficticia(1, "09:00"), ficticia(2, "11:00"), ficticia(3, "13:00")],
        }],
      };
      const r = await chama("POST", "/v1/plans/create-plan/", plano);
      if (!r.ok) return out({ ok: false, passo: 1, status: r.status, erro: "SimpliRoute recusou o plano de teste.", evidencia: r.corpo });
      const rotas = await rotasDoDia(dia);
      const rota = rotas[0] || {};
      const visitas = lista((await chama("GET", `/v1/routes/visits/paginated/?planned_date=${dia}&page_size=50`)).corpo)
        .filter((v: any) => String(v.title || "").startsWith("TESTE"))
        .map((v: any) => ({ id: v.id, titulo: v.title, ordem: v.order, rota: v.route, eta: v.estimated_time_arrival }));
      return out({ ok: true, passo: 1, plano_id: r.corpo?.id, rota_id: rota.id, visitas_da_rota: visitas,
        proximo: "Anote rota_id e os IDs das visitas. Depois: acao=criar_visita com confirmacao='CRIAR VISITA TESTE'." });
    }

    // ---------- Passo 2: visita avulsa de teste ----------
    if (acao === "criar_visita") {
      if (body.confirmacao !== "CRIAR VISITA TESTE") return out({ ok: false, erro: "Confirmação incorreta. Nada foi criado." });
      const dia = String(body.data || ""), skill = Number(body.skill_id);
      if (!dataValida(dia) || !skill) return out({ ok: false, erro: "Informe data futura e skill_id (do passo 0)." });
      const corpo: any = {
        title: "TESTE — APAGAR — Avaliação fictícia",
        address: "Av. das Américas, 1000, Barra da Tijuca, Rio de Janeiro, RJ",
        latitude: -22.999, longitude: -43.365, planned_date: dia,
        window_start: "09:00:00", window_end: "12:00:00", window_start_2: null, window_end_2: null,
        duration: "00:30:00", contact_name: "Paciente Fictício de Teste", contact_phone: "+55 21 90000-0000",
        reference: "IW-TESTE-0001",
        notes: "TESTE de integração — apagar. Médico responsável: Dr. Fictício. Convênio: Bradesco. Local: Hospital. Tipo: Avaliação.",
        skills_required: [skill], visit_type: "avaliacao", priority_level: 3,
      };
      let r = await chama("POST", "/v1/routes/visits/", corpo);
      let variacao = null;
      if (!r.ok) { // uma correção documentada: visit_type pode não ser gravável na criação
        const semTipo = { ...corpo }; delete semTipo.visit_type;
        const r2 = await chama("POST", "/v1/routes/visits/", semTipo);
        variacao = { motivo: "primeira tentativa recusada; repetido sem visit_type", status_primeira: r.status, evidencia_primeira: r.corpo };
        r = r2;
      }
      if (!r.ok) return out({ ok: false, passo: 2, status: r.status, erro: "SimpliRoute recusou a visita avulsa.", evidencia: r.corpo, variacao });
      const criada = Array.isArray(r.corpo) ? r.corpo[0] : r.corpo;
      return out({ ok: true, passo: 2, visita_id: criada?.id, variacao, evidencia: criada,
        proximo: "Depois: acao=conferir_visita com visita_id." });
    }

    const visitaId = Number(body.visita_id);
    const ehTeste = (v: any) => String(v?.title || "").startsWith("TESTE — APAGAR");
    // Diagnóstico (20/12, passo 3): a visita avulsa criada (sem rota) existe,
    // mas o GET individual responde 404 "Not found.". Então a leitura cai para
    // a listagem de visitas do dia planejado, filtrando pelo ID (e título de
    // teste). Nada é recriado: o teste continua com os IDs já criados.
    const visitasDoDia = async (dia: string) =>
      lista((await chama("GET", `/v1/routes/visits/paginated/?planned_date=${dia}&page_size=100`)).corpo);
    const buscarVisita = async (id: number) => {
      const g = await chama("GET", `/v1/routes/visits/${id}/`);
      if (g.ok && g.corpo && typeof g.corpo === "object" && !Array.isArray(g.corpo))
        return { visita: g.corpo, caminho: "GET individual /v1/routes/visits/{id}/", status_get_individual: g.status };
      const dia = String(body.data || "");
      if (/^\d{4}-\d{2}-\d{2}$/.test(dia)) {
        const doDia = await visitasDoDia(dia);
        const achada = doDia.find((v: any) => Number(v.id) === id) ||
          doDia.find((v: any) => ehTeste(v) && Number(v.id) === id);
        if (achada) return { visita: achada, caminho: `listagem do dia ${dia} (GET individual deu ${g.status})`, status_get_individual: g.status };
        return { visita: null, caminho: `não encontrada: GET individual ${g.status} e fora da listagem do dia ${dia}`, status_get_individual: g.status, total_no_dia: doDia.length };
      }
      return { visita: null, caminho: `não encontrada: GET individual ${g.status} e sem data para listar o dia`, status_get_individual: g.status };
    };
    const camposGravados = (v: any) => {
      const campos = ["id","title","address","latitude","longitude","planned_date","window_start","window_end","window_start_2","window_end_2",
        "duration","contact_name","contact_phone","reference","notes","skills_required","tags","visit_type","priority","priority_level","route","order","estimated_time_arrival","status"];
      const g: any = {}; for (const c of campos) g[c] = v?.[c] ?? null; return g;
    };

    // ---------- Passo 3: conferir o que gravou ----------
    if (acao === "conferir_visita") {
      if (!visitaId) return out({ ok: false, erro: "Informe visita_id." });
      const busca = await buscarVisita(visitaId);
      if (!busca.visita) return out({ ok: false, passo: 3, encontrada: false, caminho: busca.caminho,
        status_get_individual: busca.status_get_individual,
        erro: "Visita não encontrada nem no GET individual nem na listagem do dia. Nada foi apagado nem recriado." });
      return out({ ok: true, passo: 3, encontrada: true, caminho: busca.caminho,
        status_get_individual: busca.status_get_individual, gravado: camposGravados(busca.visita),
        proximo: "Depois: acao=encaixar com visita_id, rota_id e confirmacao='ENCAIXAR TESTE'." });
    }

    // ---------- Passo 4: encaixar na rota existente (a hipótese) ----------
    if (acao === "encaixar") {
      if (body.confirmacao !== "ENCAIXAR TESTE") return out({ ok: false, erro: "Confirmação incorreta. Nada foi alterado." });
      const rotaId = body.rota_id;
      if (!visitaId || !rotaId) return out({ ok: false, erro: "Informe visita_id e rota_id." });
      const antes = await buscarVisita(visitaId);
      if (!antes.visita || !ehTeste(antes.visita)) return out({ ok: false, passo: 4, caminho: antes.caminho,
        erro: "Visita não é a de teste (ou não foi localizada). Encaixe cancelado, nada foi alterado." });
      let r = await chama("PATCH", `/v1/routes/visits/${visitaId}/`, { route: rotaId, order: 2, estimated_time_arrival: "10:00:00" });
      let variacao = null;
      if (!r.ok) { // uma variação documentada: campo route_id
        const r2 = await chama("PATCH", `/v1/routes/visits/${visitaId}/`, { route_id: rotaId, order: 2, estimated_time_arrival: "10:00:00" });
        variacao = { motivo: "PATCH com route recusado; tentado route_id", status_primeira: r.status, evidencia_primeira: r.corpo };
        r = r2;
      }
      const depois = await buscarVisita(visitaId);
      return out({ ok: r.ok, passo: 4, status: r.status, variacao,
        caminho_antes: antes.caminho, caminho_depois: depois.caminho,
        rota_antes: antes.visita?.route ?? null, rota_depois: depois.visita?.route ?? null,
        ordem_depois: depois.visita?.order ?? null, eta_depois: depois.visita?.estimated_time_arrival ?? null,
        evidencia: r.corpo, proximo: "Depois: acao=conferir_rota com data e rota_id; no fim, acao=limpar." });
    }

    // ---------- Passo 5: conferir a rota ----------
    if (acao === "conferir_rota") {
      const dia = String(body.data || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return out({ ok: false, erro: "Informe data." });
      const todas = await visitasDoDia(dia);
      const visitas = todas
        .map((v: any) => ({ id: v.id, titulo: v.title, ordem: v.order, rota: v.route, eta: v.estimated_time_arrival, janela: [v.window_start, v.window_end], status: v.status ?? null }))
        .sort((a: any, b: any) => (a.ordem ?? 99) - (b.ordem ?? 99));
      const daRota = body.rota_id ? visitas.filter((v: any) => String(v.rota) === String(body.rota_id)) : visitas;
      return out({ ok: true, passo: 5, caminho: `listagem do dia ${dia}`, visitas_da_rota: daRota, visitas_no_dia: visitas,
        proximo: "Confira a ordem e os horários. Depois: acao=limpar com confirmacao='APAGAR TESTE'." });
    }

    // ---------- Passo 5B: renumerar a rota ----------
    // O encaixe (passo 4) provou que o SimpliRoute aceita a visita na posição
    // pedida, mas NÃO renumera as outras (ficaram duas com ordem 2). Aqui a
    // Central faz o que terá de fazer sempre: ordena as visitas da rota pelo
    // ETA e edita cada uma com a posição sequencial 1..N, mantendo o ETA,
    // pelo mesmo PATCH do encaixe. Só mexe em visita "TESTE — APAGAR": se a
    // rota tiver qualquer visita fora do teste, cancela antes de editar.
    if (acao === "renumerar") {
      if (body.confirmacao !== "RENUMERAR TESTE") return out({ ok: false, erro: "Confirmação incorreta. Nada foi alterado." });
      const dia = String(body.data || ""), rotaId = body.rota_id;
      if (!dataValida(dia) || !rotaId) return out({ ok: false, erro: "Informe data futura e rota_id." });
      const resumo = (vs: any[]) => vs
        .map((v: any) => ({ id: v.id, titulo: v.title, ordem: v.order, eta: v.estimated_time_arrival,
          janela: [v.window_start, v.window_end], status: v.status ?? null }))
        .sort((a: any, b: any) => (a.ordem ?? 99) - (b.ordem ?? 99) || String(a.eta || "").localeCompare(String(b.eta || "")));
      const daRota = (vs: any[]) => vs.filter((v: any) => String(v.route) === String(rotaId));
      const antes = daRota(await visitasDoDia(dia));
      if (antes.length === 0) return out({ ok: false, passo: "5B", caminho: `listagem do dia ${dia}`,
        erro: "Nenhuma visita encontrada nessa rota nesse dia. Nada foi alterado." });
      const foraDoTeste = antes.filter((v: any) => !ehTeste(v));
      if (foraDoTeste.length > 0) return out({ ok: false, passo: "5B", caminho: `listagem do dia ${dia}`,
        erro: `A rota tem ${foraDoTeste.length} visita(s) fora do teste. Renumeração cancelada, nada foi alterado.`,
        visitas_fora_do_teste: foraDoTeste.map((v: any) => v.id) });
      const semEta = antes.filter((v: any) => !v.estimated_time_arrival);
      if (semEta.length > 0) return out({ ok: false, passo: "5B", caminho: `listagem do dia ${dia}`,
        erro: "Há visita de teste sem ETA; sem horário não dá para ordenar. Nada foi alterado.",
        visitas_sem_eta: semEta.map((v: any) => v.id), antes: resumo(antes) });
      const ordenadas = [...antes].sort((a: any, b: any) =>
        String(a.estimated_time_arrival).localeCompare(String(b.estimated_time_arrival)));
      const edicoes: any[] = [];
      for (let i = 0; i < ordenadas.length; i++) {
        const v = ordenadas[i], novaOrdem = i + 1;
        const r = await chama("PATCH", `/v1/routes/visits/${v.id}/`,
          { route: rotaId, order: novaOrdem, estimated_time_arrival: v.estimated_time_arrival });
        edicoes.push({ id: v.id, titulo: v.title, ordem_antes: v.order, ordem_nova: novaOrdem,
          eta: v.estimated_time_arrival, status: r.status, ok: r.ok, ...(r.ok ? {} : { evidencia: r.corpo }) });
        if (!r.ok) {
          const parcial = resumo(daRota(await visitasDoDia(dia)));
          return out({ ok: false, passo: "5B", caminho: `listagem do dia ${dia}`,
            erro: `SimpliRoute recusou renumerar a visita ${v.id} ("${v.title}") para a posição ${novaOrdem}. Parei aqui; as edições anteriores já valem.`,
            antes: resumo(antes), edicoes, visitas_da_rota: parcial,
            proximo: "Confira o estado parcial acima antes de tentar de novo ou limpar." });
        }
      }
      const depois = resumo(daRota(await visitasDoDia(dia)));
      const porEta = [...depois].sort((a: any, b: any) => String(a.eta || "").localeCompare(String(b.eta || "")));
      const conferiu = porEta.length === ordenadas.length &&
        porEta.every((v: any, i: number) => v.ordem === i + 1 &&
          String(v.eta) === String(ordenadas[i].estimated_time_arrival));
      return out({ ok: conferiu, passo: "5B", caminho: `listagem do dia ${dia}`,
        ...(conferiu ? {} : { erro: "Editei todas, mas a releitura não confere ordem sequencial por ETA. Confira abaixo." }),
        antes: resumo(antes), edicoes, visitas_da_rota: depois,
        proximo: "Confira a ordem 1..N por horário. Depois: acao=limpar com confirmacao='APAGAR TESTE'." });
    }

    // ---------- Passo 6: limpeza ----------
    if (acao === "limpar") {
      if (body.confirmacao !== "APAGAR TESTE") return out({ ok: false, erro: "Confirmação incorreta. Nada foi apagado." });
      const ids: number[] = [...new Set([visitaId, ...(Array.isArray(body.visitas_ids) ? body.visitas_ids.map(Number) : [])].filter(Boolean))];
      const resultado: any[] = [];
      for (const id of ids) {
        const busca = await buscarVisita(id);
        if (!busca.visita) { resultado.push({ id, apagada: false, motivo: "não encontrada", caminho: busca.caminho }); continue; }
        if (!ehTeste(busca.visita)) { resultado.push({ id, apagada: false, motivo: "título não é de teste — não apaguei", caminho: busca.caminho }); continue; }
        const d = await chama("DELETE", `/v1/routes/visits/${id}/`);
        resultado.push({ id, apagada: d.ok, status: d.status, caminho: busca.caminho, titulo: busca.visita.title });
      }
      let rota: any = null;
      if (body.rota_id) {
        const d = await chama("DELETE", `/v1/routes/routes/${body.rota_id}/`);
        rota = { rota_id: body.rota_id, apagada: d.ok, status: d.status,
          aviso: d.ok ? null : "Se a rota de teste sobrar, apague na tela do SimpliRoute." };
      }
      return out({ ok: true, passo: 6, visitas: resultado, rota,
        proximo: "Limpeza feita. Apague o secret TESTE_SIMPLIROUTE_ATIVO e remova esta função no Supabase." });
    }

    return out({ ok: false, erro: "Ação desconhecida." });
  } catch (e) {
    return out({ ok: false, erro: "Erro: " + (e as Error).message });
  }
});
