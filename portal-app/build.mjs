// Monta a pasta dist/ só com os arquivos dos apps (o resto do repositório não vai para o Worker).
// Roda sozinho antes de cada publicação (wrangler.jsonc › build.command).
import { mkdirSync, rmSync, copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, "..");
const dist = join(aqui, "dist");
const ARQUIVOS = ["index.html", "motorista.html", "sw.js"];

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const a of ARQUIVOS) {
  const de = join(raiz, a);
  if (!existsSync(de)) { console.error(`Arquivo não encontrado: ${a}`); process.exit(1); }
  copyFileSync(de, join(dist, a));
}
console.log(`dist/ pronto (${ARQUIVOS.length} arquivos)`);
