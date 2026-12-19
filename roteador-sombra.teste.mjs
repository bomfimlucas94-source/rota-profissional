/* Teste de lógica do roteador sombra — dados FICTÍCIOS, sem rede, sem SimpliRoute.
   Rodar: node roteador-sombra.teste.mjs */
import { createRequire } from "node:module";
const RS = createRequire(import.meta.url)("./roteador-sombra-core.js");
let falhas = 0;
const ok = (cond, nome) => { console.log((cond ? "ok  " : "FALHA ") + nome); if (!cond) falhas++; };

/* Fixture fictícia: partida + 6 visitas, ordem atual propositalmente ruim.
   A visita 3 só pode depois das 14:00 (terapia externa) — janela com motivo. */
const visitas = [
  { id: 4, titulo: "Paciente Fictício D", lat: -22.80, lng: -43.10, duracaoMin: 30 },
  { id: 1, titulo: "Paciente Fictício A", lat: -22.90, lng: -43.20, duracaoMin: 30 },
  { id: 5, titulo: "Paciente Fictício E", lat: -22.81, lng: -43.11, duracaoMin: 30 },
  { id: 2, titulo: "Paciente Fictício B", lat: -22.91, lng: -43.21, duracaoMin: 30 },
  { id: 3, titulo: "Paciente Fictício C", lat: -22.92, lng: -43.22, duracaoMin: 40, janelaDe: "14:00", janelaAte: "16:00", motivoJanela: "terapia externa pela manhã" },
  { id: 6, titulo: "Paciente Fictício F", lat: -22.82, lng: -43.12, duracaoMin: 30, fixa: true },
];
const pontos = [{ lat: -22.895, lng: -43.195 }, ...visitas];
const matriz = RS.matrizEstimada(pontos);
const inicio = RS.hmParaMin("08:00");
const antes = RS.avaliar(visitas, [0, 1, 2, 3, 4, 5], matriz, inicio);
const depois = RS.otimizar(visitas, matriz, inicio);
const cmp = RS.comparar(antes, depois);
console.log("antes :", antes.km, "km, volta", antes.volta, "| depois:", depois.km, "km, volta", depois.volta,
  "| ordem:", depois.detalhe.map(d => d.titulo.slice(-1)).join("→"));
ok(depois.custo <= antes.custo, "otimizado nunca é pior que a ordem atual");
ok(depois.ordem[5] === 5, "visita fixada permanece na posição");
ok(new Set(depois.ordem).size === 6, "nenhuma visita some nem duplica (mesmo profissional)");
const c = depois.detalhe.find(d => d.id === 3);
ok(c.inicio >= "14:00", "janela com motivo respeitada (C só depois das 14:00): início " + c.inicio);

/* Inviável de propósito: janela impossível deve alertar, não forçar em silêncio. */
const impossivel = visitas.map(v => v.id === 4 ? { ...v, janelaDe: "08:00", janelaAte: "08:05", motivoJanela: "teste de inviabilidade" } : v);
const r2 = RS.otimizar(impossivel, matriz, inicio);
ok(r2.alertas.length > 0 && /Não forçado/.test(r2.alertas.join(" ")), "inviabilidade vira alerta com motivo: " + r2.alertas[0]);

/* Remoção exige motivo e reotimiza o restante. */
ok(RS.removerEreotimizar(visitas, matriz, inicio, 2, "").ok === false, "remoção sem motivo é recusada");
const rem = RS.removerEreotimizar(visitas, matriz, inicio, 2, "paciente internado");
ok(rem.ok && rem.visitas.length === 5 && rem.resultado.detalhe.length === 5, "remoção com motivo reotimiza as 5 restantes");

/* Envio desligado no modo sombra. */
ok(RS.ENVIO_HABILITADO === false && RS.enviarParaSimpliRoute().desligado === true, "envio ao SimpliRoute desligado (stub)");

console.log(falhas ? `\n${falhas} falha(s)` : "\nTodos os testes passaram.");
process.exit(falhas ? 1 : 0);
