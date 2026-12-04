// Indicador de progressão de carga (#19).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../../app/js/domain/initial-state.js';
import { openSession, parseSessionForm, completeSession } from '../../app/js/domain/sessions.js';
import { parseRepRange, sessionHitTop, progressionStatus } from '../../app/js/domain/progression.js';

const TODAY = '2026-11-24';
const SUPINO = 'a-supino-maquina'; // 2 × 8–12

test('parseRepRange: faixas em texto variadas', () => {
  const cases = [
    ['8–12', { min: 8, max: 12, unit: 'reps' }],
    ['8-12', { min: 8, max: 12, unit: 'reps' }],
    ['8 — 12', { min: 8, max: 12, unit: 'reps' }],
    ['8 a 12', { min: 8, max: 12, unit: 'reps' }],
    ['8 até 12', { min: 8, max: 12, unit: 'reps' }],
    ['12–8', { min: 8, max: 12, unit: 'reps' }],
    ['10', { min: 10, max: 10, unit: 'reps' }],
    ['10 reps', { min: 10, max: 10, unit: 'reps' }],
    ['10 repetições', { min: 10, max: 10, unit: 'reps' }],
    ['10x', { min: 10, max: 10, unit: 'reps' }],
    ['15–20 s', { min: 15, max: 20, unit: 's' }],
    ['20–30s', { min: 20, max: 30, unit: 's' }],
    ['30 s', { min: 30, max: 30, unit: 's' }],
    ['30 seg', { min: 30, max: 30, unit: 's' }],
    ['30 segundos', { min: 30, max: 30, unit: 's' }],
    ['1 min', { min: 60, max: 60, unit: 's' }],
    ['  8–12  ', { min: 8, max: 12, unit: 'reps' }],
  ];
  for (const [text, expected] of cases) assert.deepEqual(parseRepRange(text), expected, text);
  for (const text of ['', null, undefined, 'até a falha', 'máximo', '8–12 kg', 'AMRAP', '8/12']) {
    assert.equal(parseRepRange(text), null, String(text));
  }
});

const detailed = (series, extra = {}) => ({ checked: true, detailed: true, reps: '8–12', sets: 2, series, ...extra });

test('sessionHitTop: por série', () => {
  assert.deepEqual(sessionHitTop(detailed([{ load: 12, reps: 12 }, { load: 12, reps: 12 }])), { hit: true, load: 12 });
  assert.deepEqual(sessionHitTop(detailed([{ load: 12, reps: 13 }, { load: 12, reps: 12, rir: 0 }])), { hit: true, load: 12 }, 'acima do topo vale');
  assert.equal(sessionHitTop(detailed([{ load: 12, reps: 12 }, { load: 12, reps: 11 }])).hit, false, 'uma série abaixo');
  assert.equal(sessionHitTop(detailed([{ load: 12, reps: 12 }, { load: 14, reps: 12 }])).hit, false, 'cargas diferentes');
  assert.equal(sessionHitTop(detailed([{ load: 12, reps: 12 }])).hit, false, 'menos séries que o planejado');
  assert.equal(sessionHitTop(detailed([{ load: 12, reps: 12 }, { load: 12, reps: null }])).hit, false, 'reps em branco');
  assert.equal(sessionHitTop(detailed([{ load: null, reps: 12 }, { load: null, reps: 12 }])).hit, false, 'sem carga');
  assert.equal(sessionHitTop(detailed([{ load: 12, reps: 12 }, { load: 12, reps: 12 }], { reps: 'até a falha' })).hit, false, 'faixa ilegível');
  assert.equal(sessionHitTop(detailed([{ load: 12, reps: 12 }, { load: 12, reps: 12 }], { checked: false })).hit, false, 'não marcado');
  assert.deepEqual(
    sessionHitTop(detailed([{ load: 0, reps: 45 }, { load: 0, reps: 45 }, { load: null, reps: null }], { reps: '30–45 s' })),
    { hit: true, load: 0 },
    'tempo; série vazia não conta; zero é carga',
  );
});

test('sessionHitTop: carga única usa a marcação "atingi o topo"', () => {
  assert.deepEqual(sessionHitTop({ checked: true, detailed: false, load: 10, hitTop: true }), { hit: true, load: 10 });
  assert.equal(sessionHitTop({ checked: true, detailed: false, load: 10, hitTop: false }).hit, false);
  assert.equal(sessionHitTop({ checked: true, detailed: false, load: null, hitTop: true }).hit, false, 'sem carga');
  assert.equal(sessionHitTop({ checked: true, load: 10 }).hit, false, 'sessões antigas sem a marcação');
});

// ---------- progressionStatus ----------

function done(state, date, ex) {
  const o = openSession(state, date, 'A', TODAY).state;
  return completeSession(o, date, parseSessionForm({ exercises: [{ id: SUPINO, checked: true, ...ex }], cardioDone: true, cardio: '', notes: '' }).value);
}
const top = (load) => ({ detailed: true, series: [{ load, reps: '12' }, { load, reps: '12' }] });
const notTop = (load) => ({ detailed: true, series: [{ load, reps: '12' }, { load, reps: '10' }] });

test('sem dados suficientes: nenhuma ou uma sessão', () => {
  let s = createInitialState();
  assert.deepEqual(progressionStatus(s, SUPINO), { ready: false, load: null, dates: [], reason: 'insufficient' });
  s = done(s, '2026-11-17', top('12'));
  assert.equal(progressionStatus(s, SUPINO).reason, 'insufficient');
});

test('pronta: 2 últimas sessões no topo com a mesma carga', () => {
  let s = createInitialState();
  s = done(s, '2026-11-10', notTop('10'));
  s = done(s, '2026-11-17', top('12'));
  s = done(s, '2026-11-20', top('12'));
  assert.deepEqual(progressionStatus(s, SUPINO), { ready: true, load: 12, dates: ['2026-11-20', '2026-11-17'], reason: 'ready' });
});

test('não pronta: uma das duas abaixo do topo, ou cargas diferentes', () => {
  let s = createInitialState();
  s = done(s, '2026-11-17', top('12'));
  s = done(s, '2026-11-20', notTop('12'));
  assert.equal(progressionStatus(s, SUPINO).reason, 'not-top');

  let t = createInitialState();
  t = done(t, '2026-11-17', top('10'));
  t = done(t, '2026-11-20', top('12'));
  assert.equal(progressionStatus(t, SUPINO).reason, 'different-loads');
});

test('só sessões concluídas e com o exercício marcado; "before" ignora a sessão atual', () => {
  let s = createInitialState();
  s = done(s, '2026-11-13', top('12'));
  s = done(s, '2026-11-17', top('12'));
  s = done(s, '2026-11-20', { checked: false, load: '' }); // exercício pulado: não conta
  s = openSession(s, '2026-11-23', 'A', TODAY).state; // em andamento: não conta
  assert.equal(progressionStatus(s, SUPINO).ready, true);
  assert.deepEqual(progressionStatus(s, SUPINO, { before: '2026-11-17' }).reason, 'insufficient');
});

test('carga já subiu no modelo: não aponta de novo', () => {
  let s = createInitialState();
  s = done(s, '2026-11-17', top('12'));
  s = done(s, '2026-11-20', top('12'));
  assert.equal(progressionStatus(s, SUPINO, { currentLoad: 12 }).ready, true);
  assert.equal(progressionStatus(s, SUPINO, { currentLoad: 10 }).ready, true);
  assert.equal(progressionStatus(s, SUPINO, { currentLoad: 14 }).reason, 'already-raised');
});

test('carga única com a marcação conta, misturada com registro por série', () => {
  let s = createInitialState();
  s = done(s, '2026-11-17', { load: '12', hitTop: true });
  s = done(s, '2026-11-20', top('12'));
  assert.equal(progressionStatus(s, SUPINO).ready, true);
  s = done(s, '2026-11-23', { load: '12', hitTop: false });
  assert.equal(progressionStatus(s, SUPINO).reason, 'not-top');
});
