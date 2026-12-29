// Etapa 0 de seguranca: arquivos internos do repo nao sao servidos.
// Roda antes do asset estatico, ao contrario da regra 404 do _redirects,
// que nao vence um arquivo existente. O _routes.json limita a invocacao
// aos caminhos internos, entao as paginas legitimas nao passam por aqui.
// O caminho e decodificado para a pasta com espaco ("Claude outputs")
// ser reconhecida venha ela como %20 ou nao.
const INTERNOS = ["/supabase/", "/scripts/", "/Claude outputs/", "/portal-central/", "/portal-app/"];
export async function onRequest(context) {
  let caminho = new URL(context.request.url).pathname;
  try { caminho = decodeURIComponent(caminho); } catch (e) { /* mantem como veio */ }
  if (INTERNOS.some((p) => caminho === p.slice(0, -1) || caminho.startsWith(p))) {
    return new Response("Not found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return context.next();
}
