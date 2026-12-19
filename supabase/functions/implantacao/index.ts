// minharota · Etapa 4 — Implantação: função de servidor da integração.
// STUB SEGURO (preview em branch): NÃO chama o SimpliRoute, NÃO lê token,
// NÃO escreve nada em lugar nenhum. Toda ação válida responde
// ok:false / integracao_nao_configurada, para a Central manter o cartão
// em "Aprovadas aguardando envio" com o erro visível — nunca fingir
// criação/exclusão sem resposta real da API.
//
// Para ligar de verdade (fora deste preview, com aprovação de Lucas):
//  1. Teste prático da API do SimpliRoute em ambiente de teste:
//     criar visita dentro de uma rota, excluir visita, anexar
//     comprovante à visita — incluindo erros (rota fechada, etc.).
//  2. Implementar aqui, no padrão das outras funções (ex. visita-endereco):
//     sessão da Central conferida via rpc eq_check; token do SimpliRoute
//     lido só do cofre do banco (sr_token_servico), nunca no front.
//  3. Responder ok:true somente com o id real da visita criada.
//  4. Comprovante: repassar o arquivo direto como anexo da visita;
//     nunca gravar o arquivo na Central/banco.
// Ações previstas: "criar_visita" {pedido, rotaId},
// "excluir_visita" {idVisita}, "anexar_comprovante" {idVisita, valor}.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const ACOES = ["criar_visita", "excluir_visita", "anexar_comprovante"];

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    const { acao } = body;
    if (!ACOES.includes(acao)) return out({ ok: false, erro: "Pedido inválido." }, 400);
    return out({
      ok: false,
      erro: "Integração com o SimpliRoute ainda não configurada (etapa 4 em preview). " +
        "Nada foi criado/alterado; item mantido na fila. Ligar exige teste prático da API e aprovação.",
      codigo: "integracao_nao_configurada",
    }, 501);
  } catch (_e) {
    return out({ ok: false, erro: "Erro interno; nada foi alterado." }, 500);
  }
});
