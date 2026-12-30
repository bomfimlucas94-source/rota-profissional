// Monta a pasta dist/ só com os arquivos que a Central usa (o resto do repositório não vai para o Worker).
// Roda sozinho antes de cada publicação (wrangler.jsonc › build.command).
import { mkdirSync, rmSync, copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, "..");
const dist = join(aqui, "dist");
const ARQUIVOS = ["central.html", "operacoes.js", "operacoes.css", "aparencia-menu.css", "apple-touch-icon_1.png"];

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const a of ARQUIVOS) {
  const de = join(raiz, a);
  if (!existsSync(de)) { console.error(`Arquivo não encontrado: ${a}`); process.exit(1); }
  copyFileSync(de, join(dist, a));
}
// Tema do portal e integração com o menu do portal (ficam nesta pasta; só a Central no portal usa).
const DESTA_PASTA = ["portal-central.css", "portal-central.js"];
for (const a of DESTA_PASTA) copyFileSync(join(aqui, a), join(dist, a));
console.log(`dist/ pronto (${ARQUIVOS.length + DESTA_PASTA.length} arquivos)`);
