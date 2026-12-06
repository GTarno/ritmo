// Registro por série (#18): formulário, resumo, gráficos e migração v2 → v3.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../../app/js/domain/initial-state.js';
import {
  openSession,
  parseSessionForm,
  updateSession,
  completeSession,
  lastLoad,
  topLoad,
  defaultSeries,
  seriesSummary,
  hasSeriesDetail,
  SERIES_MAX,
} from '../../app/js/domain/sessions.js';
import { loadHistory, loadSeries } from '../../app/js/domain/progress.js';
import { migrateV2toV3, migrate, validateState, CURRENT_VERSION } from '../../app/js/domain/migrations.js';

const TODAY = '2026-11-24';
const SUPINO = 'a-supino-maquina';

const form = (exercises) => ({ exercises, cardioDone: false, cardio: '', notes: '' });

function opened(date = TODAY) {
  return openSession(createInitialState(), date, 'A', TODAY).state;
}

test('modo simples: uma carga vira uma série só com a carga', () => {
  const r = parseSessionForm(form([{ id: SUPINO, checked: true, load: '12,5' }]));
  assert.deepEqual(r.value.exercises[0], { id: SUPINO, checked: true, detailed: false, series: [{ load: 12.5, reps: null, rir: null }], load: 12.5, hitTop: false });
  const empty = parseSessionForm(form([{ id: SUPINO, checked: true, load: '' }]));
  assert.deepEqual(empty.value.exercises[0].series, []);
  assert.equal(empty.value.exercises[0].load, null);
});

test('por série: carga, reps e RIR; load é a maior carga (zero vale)', () => {
  const r = parseSessionForm(
    form([
      {
        id: SUPINO,
        checked: true,
        detailed: true,
        series: [
          { load: '10', reps: '12', rir: '3' },
          { load: '12,5', reps: '10', rir: '' },
          { load: '12', reps: '8', rir: '0' },
          { load: '', reps: '', rir: '' },
        ],
      },
    ]),
  );
  const ex = r.value.exercises[0];
  assert.equal(ex.detailed, true);
  assert.equal(ex.load, 12.5);
  assert.deepEqual(ex.series, [
    { load: 10, reps: 12, rir: 3 },
    { load: 12.5, reps: 10, rir: null },
    { load: 12, reps: 8, rir: 0 },
    { load: null, reps: null, rir: null },
  ]);
  assert.equal(topLoad([{ load: 0 }, { load: null }]), 0);
  assert.equal(topLoad([{ load: null }]), null);
});

test('por série: erros apontam exercício, série e campo', () => {
  const r = parseSessionForm(
    form([{ id: SUPINO, checked: true, detailed: true, series: [{ load: 'dez', reps: '8,5', rir: '11' }, { load: '1001', reps: '101', rir: '-1' }] }]),
  );
  assert.deepEqual(Object.keys(r.errors).sort(), [
    `${SUPINO}:0:load`,
    `${SUPINO}:0:reps`,
    `${SUPINO}:0:rir`,
    `${SUPINO}:1:load`,
    `${SUPINO}:1:reps`,
    `${SUPINO}:1:rir`,
  ]);
});

test('no máximo SERIES_MAX séries', () => {
  const series = Array.from({ length: SERIES_MAX + 5 }, () => ({ load: '10', reps: '', rir: '' }));
  const r = parseSessionForm(form([{ id: SUPINO, checked: true, detailed: true, series }]));
  assert.equal(r.value.exercises[0].series.length, SERIES_MAX);
});

test('defaultSeries: uma linha por série planejada, com a carga atual', () => {
  assert.deepEqual(defaultSeries({ sets: 3, load: 10 }), [
    { load: 10, reps: null, rir: null },
    { load: 10, reps: null, rir: null },
    { load: 10, reps: null, rir: null },
  ]);
  assert.equal(defaultSeries({ sets: 0, load: null }).length, 1);
});

test('seriesSummary e hasSeriesDetail', () => {
  const series = [
    { load: 12, reps: 10, rir: null },
    { load: 12.5, reps: 8, rir: 1 },
    { load: null, reps: null, rir: null },
    { load: null, reps: 6, rir: null },
  ];
  assert.equal(seriesSummary(series), '12 kg × 10 · 12,5 kg × 8 (RIR 1) · sem carga × 6');
  assert.equal(hasSeriesDetail(series), true);
  assert.equal(hasSeriesDetail([{ load: 10, reps: null, rir: null }]), false);
});

test('sessão por série: gráfico usa a maior carga, histórico traz as séries, última carga também', () => {
  let s = opened('2026-11-20');
  const values = parseSessionForm(
    form([{ id: SUPINO, checked: true, detailed: true, series: [{ load: '10', reps: '12', rir: '' }, { load: '14', reps: '8', rir: '1' }] }]),
  ).value;
  s = completeSession(s, '2026-11-20', values);
  const [entry] = loadHistory(s, SUPINO);
  assert.equal(entry.value, 14);
  assert.deepEqual(entry.series, [
    { load: 10, reps: 12, rir: null },
    { load: 14, reps: 8, rir: 1 },
  ]);
  assert.deepEqual(loadSeries(s, SUPINO).map((p) => p.value), [14]);
  assert.deepEqual(lastLoad(s, SUPINO, TODAY), { date: '2026-11-20', load: 14 });
});

test('voltar para carga única guarda a carga e descarta o detalhe', () => {
  let s = opened();
  s = updateSession(s, TODAY, parseSessionForm(form([{ id: SUPINO, checked: true, detailed: true, series: [{ load: '10', reps: '12', rir: '2' }] }])).value);
  assert.equal(s.sessions[TODAY].exercises[0].detailed, true);
  s = updateSession(s, TODAY, parseSessionForm(form([{ id: SUPINO, checked: true, load: '10' }])).value);
  assert.deepEqual(s.sessions[TODAY].exercises[0].series, [{ load: 10, reps: null, rir: null }]);
  assert.equal(s.sessions[TODAY].exercises[0].detailed, false);
});

// ---------- Migração v2 → v3 ----------

function v2Data() {
  const data = createInitialState();
  data.sessions = {
    '2026-11-20': {
      date: '2026-11-20',
      type: 'A',
      planLabel: 'A',
      planName: 'Superiores e core',
      done: true,
      exercises: [
        { id: SUPINO, name: 'Supino', sets: 2, reps: '8–12', rest: 75, plannedLoad: 10, load: 12, checked: true },
        { id: 'a-remada-sentada', name: 'Remada', sets: 2, reps: '8–12', rest: 75, plannedLoad: null, load: null, checked: true },
        { id: 'a-prancha', name: 'Prancha', sets: 2, reps: '20 s', rest: 45, plannedLoad: null, load: 0, checked: false },
      ],
      cardio: '',
      cardioDone: false,
      notes: 'ok',
    },
    '2026-11-27': { date: '2026-11-27', type: 'B', done: false },
  };
  return data;
}

test('migração v2 → v3: a carga vira uma série; nada se perde', () => {
  const before = v2Data();
  const after = migrateV2toV3(structuredClone(before));
  const [supino, remada, prancha] = after.sessions['2026-11-20'].exercises;
  assert.deepEqual(supino, { ...before.sessions['2026-11-20'].exercises[0], detailed: false, series: [{ load: 12, reps: null, rir: null }] });
  assert.deepEqual(remada.series, []);
  assert.deepEqual(prancha.series, [{ load: 0, reps: null, rir: null }], 'zero é carga');
  assert.deepEqual(after.sessions['2026-11-27'], before.sessions['2026-11-27'], 'agendada fica igual');
  assert.equal(after.sessions['2026-11-20'].notes, 'ok');
  assert.deepEqual(validateState(after), []);
});

test('migração v2 → v3: gráficos iguais antes e depois', () => {
  const before = v2Data();
  const after = migrate(structuredClone(before), 2);
  assert.equal(CURRENT_VERSION, 3);
  assert.deepEqual(
    loadHistory(after, SUPINO).map(({ date, value }) => ({ date, value })),
    loadHistory(before, SUPINO).map(({ date, value }) => ({ date, value })),
  );
  assert.deepEqual(lastLoad(after, SUPINO, TODAY), lastLoad(before, SUPINO, TODAY));
});

test('migração v2 → v3: idempotente e tolera dados sem a forma esperada', () => {
  const once = migrateV2toV3(v2Data());
  assert.deepEqual(migrateV2toV3(structuredClone(once)), once);
  assert.equal(migrateV2toV3(null), null);
  assert.deepEqual(migrateV2toV3({ sessions: [] }), { sessions: [] });
});
