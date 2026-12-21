// Etapa 0 de seguranca: arquivos internos do repo nao sao servidos.
// Middleware de Pages Functions escopado nesta pasta: roda antes do asset
// estatico, ao contrario da regra 404 do _redirects, que nao vence um
// arquivo existente. Nenhuma pagina legitima referencia estes caminhos.
export async function onRequest() {
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}
