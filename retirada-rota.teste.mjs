// Testes das regras da retirada de paciente da rota.
// Rodar: node retirada-rota.teste.mjs
import assert from 'node:assert';
import { createRequire } from 'node:module';
const Core = createRequire(import.meta.url)('./retirada-rota-core.js');

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };

// Motivo obrigatório e lista fechada
ok(!Core.validarRetirada({ visitaId: 1 }).ok, 'sem motivo não valida');
ok(!Core.validarRetirada({ visitaId: 1, motivo: 'inventado' }).ok, 'motivo fora da lista não valida');
ok(Core.validarRetirada({ visitaId: 1, motivo: 'internado' }).ok, 'internado valida');
ok(!Core.validarRetirada({ visitaId: 1, motivo: 'outro' }).ok, 'outro sem detalhe não valida');
ok(Core.validarRetirada({ visitaId: 1, motivo: 'outro', detalhe: 'exame remarcado' }).ok, 'outro com detalhe valida');
ok(!Core.validarRetirada({ motivo: 'alta' }).ok, 'sem visita não valida');
ok(!Core.validarRetirada({ visitaId: 1, motivo: 'alta', origem: 'solicitacao' }).ok,
  'solicitação sem id não valida');

// Payload dos dois pontos de entrada
for (const origem of ['solicitacao', 'roteirizador']) {
  const r = Core.montarPayload({ visitaId: 9, rotaId: 'r1', motivo: 'familia_pediu',
    origem, solicitacaoId: origem === 'solicitacao' ? 's1' : null });
  ok(r.ok && r.payload.acao === 'excluir' && r.payload.origem === origem, 'payload ' + origem);
}

// Renumerar fecha 1..N e recalcula preservando intervalos
const ren = Core.renumerar([
  { id: 'a', eta: '08:30', duracaoMin: 30 },
  { id: 'c', eta: '10:50', duracaoMin: 45 },
  { id: 'd', eta: '12:10', duracaoMin: 30 }
]);
assert.deepEqual(ren.map(v => v.ordem), [1, 2, 3]); n++;
ok(ren[0].eta === '08:30', 'primeira mantém horário');
// c: intervalo original = 10:50 - 08:30 - 30 = 110 -> 08:30+30+110 = 10:50 (sem a visita do meio, mantém o respiro)
ok(ren[1].eta === '10:50', 'intervalo preservado: ' + ren[1].eta);

// Reotimização exclui a retirada e não perde visita
const rota = [
  { id: 1, lat: -22.99, lng: -43.36 }, { id: 2, lat: -22.97, lng: -43.34 },
  { id: 3, lat: -22.95, lng: -43.33 }, { id: 4, lat: -22.93, lng: -43.31 }
];
const nova = Core.reotimizarSimples(rota.filter(v => v.id !== 2), { lat: -23.0, lng: -43.37 });
assert.deepEqual(nova.map(v => v.id).sort(), [1, 3, 4]); n++;

// Cópia mínima: só campos da lista, expira no fim do dia
const copia = Core.copiaMinima({ id: 7, title: 'Paciente Fictício', route: 'r1', order: 2,
  estimated_time_arrival: '09:40', cpf: '000', segredo: 'x' }, new Date('2026-12-21T10:00:00-03:00'));
ok(!('cpf' in copia) && !('segredo' in copia), 'cópia não guarda campo extra');
ok(copia.title === 'Paciente Fictício' && copia.order === 2, 'cópia guarda o necessário');
ok(Core.podeDesfazer(copia, new Date('2026-12-21T23:00:00-03:00')), 'desfaz no mesmo dia');
ok(!Core.podeDesfazer(copia, new Date('2026-12-22T08:00:00-03:00')), 'não desfaz no dia seguinte');

// Falha antes x depois da exclusão
ok(Core.classificarFalha('excluir').excluida === false, 'falha ao excluir: nada mudou');
const parcial = Core.classificarFalha('renumerar');
ok(parcial.excluida && parcial.pendencia === 'renumerar' && parcial.retomada === 'renumerar',
  'falha depois de excluir vira pendência com retomada');
ok(Core.classificarFalha('republicar').pendencia === 'republicar', 'republicar pendente');

// Histórico completo
const h = Core.registroHistorico({ visitaId: 7, rotaId: 'r1', paciente: 'Paciente Fictício',
  posicao: 2, horario: '09:40', motivo: 'internado', origem: 'roteirizador' }, 'Lucas',
  new Date('2026-12-21T07:47:00-03:00'));
ok(h.retirado_por === 'Lucas' && h.motivo === 'internado' && h.posicao === 2, 'histórico registra quem/quando/motivo');

console.log('retirada-rota: ' + n + ' verificações passaram');
