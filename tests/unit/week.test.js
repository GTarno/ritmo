// Semana configurável (#20).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../../app/js/domain/initial-state.js';
import { createPlan, removePlan } from '../../app/js/domain/models.js';
import { scheduleSession, suggestedType } from '../../app/js/domain/sessions.js';
import { previewWeekPlan, planWeek } from '../../app/js/domain/calendar.js';
import {
  TRAINING_DAYS,
  suggestTemplate,
  matchesTarget,
  staleDays,
  cleanTemplate,
  trainingDays,
  nextPlanIndex,
  weekPlanFor,
  parseWeekForm,
  setWeek,
  templateText,
  templateSentence,
  listText,
  weekMode,
} from '../../app/js/domain/week.js';

const TODAY = '2026-11-24'; // terça
let n = 0;
const ctx = () => ({ today: TODAY, newId: () => `id-${++n}` });

function withC() {
  return createPlan(createInitialState(), { label: 'C', name: 'Corpo todo', color: 'turquesa' }, ctx()).state;
}

test('padrão: seg A · ter B · qui A · sex B, modo fixo, 4 dias = meta 4', () => {
  const s = createInitialState();
  assert.equal(weekMode(s), 'fixed');
  assert.equal(templateText(s), 'seg A · ter B · qui A · sex B');
  assert.deepEqual(trainingDays(s), [0, 1, 3, 4]);
  assert.equal(matchesTarget(s), true);
  assert.equal(matchesTarget(s, 3), false);
});

test('TRAINING_DAYS: uma distribuição para cada meta de 1 a 7, sem repetir dia', () => {
  for (let t = 1; t <= 7; t++) {
    assert.equal(TRAINING_DAYS[t].length, t);
    assert.equal(new Set(TRAINING_DAYS[t]).size, t);
  }
});

test('suggestTemplate: dias espaçados alternando os modelos na ordem da lista', () => {
  const s = createInitialState();
  assert.deepEqual(suggestTemplate(s, 3), ['A', null, 'B', null, 'A', null, null]);
  assert.deepEqual(suggestTemplate(s, 3, 1), ['B', null, 'A', null, 'B', null, null], 'começando do B');
  assert.deepEqual(suggestTemplate(s, 2), ['A', null, null, 'B', null, null, null]);
  const c = withC();
  assert.deepEqual(suggestTemplate(c, 5), ['A', 'B', c.plans[2].id, 'A', 'B', null, null]);
  assert.deepEqual(suggestTemplate(s, 0), [null, null, 'A', null, null, null, null], 'meta fora da faixa vira 1');
  assert.deepEqual(suggestTemplate(s, 9).filter(Boolean).length, 7);
});

test('modelo removido: o dia vira livre e aparece em staleDays', () => {
  const s = { ...createInitialState(), weekTemplate: ['A', 'X', null, 'A', 'B', null, null] };
  assert.deepEqual(staleDays(s), [1]);
  assert.deepEqual(cleanTemplate(s), ['A', null, null, 'A', 'B', null, null]);
  assert.equal(templateText(s), 'seg A · qui A · sex B');
  assert.deepEqual(previewWeekPlan(s, '2026-11-30', TODAY).map((i) => i.date), ['2026-11-30', '2026-12-03', '2026-12-04']);
  // removePlan já limpa a semana
  const r = removePlan(createInitialState(), 'B', ctx()).state;
  assert.deepEqual(staleDays(r), []);
  assert.deepEqual(cleanTemplate(r), ['A', null, null, 'A', null, null, null]);
});

test('semana sem formato válido usa a padrão', () => {
  assert.deepEqual(cleanTemplate({ ...createInitialState(), weekTemplate: ['A'] }), ['A', 'B', null, 'A', 'B', null, null]);
  assert.deepEqual(cleanTemplate({ ...createInitialState(), weekTemplate: undefined }), ['A', 'B', null, 'A', 'B', null, null]);
});

test('nextPlanIndex: continua depois da última sessão antes da data', () => {
  let s = createInitialState();
  assert.equal(nextPlanIndex(s, '2026-11-30'), 0, 'sem sessões começa do primeiro');
  s = scheduleSession(s, '2026-11-26', 'A');
  assert.equal(nextPlanIndex(s, '2026-11-30'), 1);
  s = scheduleSession(s, '2026-11-27', 'B');
  assert.equal(nextPlanIndex(s, '2026-11-30'), 0);
  assert.equal(nextPlanIndex(s, '2026-11-27'), 1, 'só antes da data');
});

test('modo alternar: dias de treino recebem os modelos em sequência, continuando da semana anterior', () => {
  let s = setWeek(createInitialState(), { weekTemplate: ['A', null, 'A', null, 'A', null, null], weekMode: 'rotate' });
  // semana passada terminou num A
  s = scheduleSession(s, '2026-11-27', 'A');
  assert.deepEqual(weekPlanFor(s, '2026-12-01'), ['B', null, 'A', null, 'B', null, null]);
  // na semana seguinte, continua do B? depois de planejar esta, a última é B → começa com A
  s = planWeek(s, '2026-12-01', TODAY).state;
  assert.deepEqual(['2026-11-30', '2026-12-02', '2026-12-04'].map((d) => s.sessions[d].type), ['B', 'A', 'B']);
  assert.deepEqual(weekPlanFor(s, '2026-12-08'), ['A', null, 'B', null, 'A', null, null]);
  // sugestão do dia segue a vez
  assert.equal(suggestedType(s, '2026-12-09'), 'B');
});

test('modo alternar com 3 modelos', () => {
  let s = setWeek(withC(), { weekTemplate: ['A', 'A', null, 'A', 'A', null, null], weekMode: 'rotate' });
  s = scheduleSession(s, '2026-11-27', s.plans[1].id); // última: B
  const ids = s.plans.map((p) => p.id);
  assert.deepEqual(weekPlanFor(s, '2026-11-30').filter(Boolean), [ids[2], ids[0], ids[1], ids[2]]);
});

test('modo fixo ignora o histórico', () => {
  let s = scheduleSession(createInitialState(), '2026-11-27', 'A');
  assert.deepEqual(weekPlanFor(s, '2026-11-30'), ['A', 'B', null, 'A', 'B', null, null]);
});

test('parseWeekForm: ids existentes ou livre; modo válido', () => {
  const s = createInitialState();
  const ok = parseWeekForm({ day0: 'B', day1: '', day2: 'A', day3: '', day4: '', day5: '', day6: '', mode: 'rotate' }, s);
  assert.deepEqual(ok.value, { weekTemplate: ['B', null, 'A', null, null, null, null], weekMode: 'rotate' });
  const bad = parseWeekForm({ day0: 'Z', mode: 'outro' }, s);
  assert.ok(bad.errors.day0);
  assert.ok(bad.errors.mode);
  assert.deepEqual(parseWeekForm({ mode: 'fixed' }, s).value.weekTemplate, Array(7).fill(null), 'semana toda livre vale');
});

test('templateSentence: fixo lista dia e treino; alternar lista dias e sequência', () => {
  const s = createInitialState();
  assert.equal(templateSentence(s), 'Semana padrão: seg A · ter B · qui A · sex B.');
  const r = setWeek(s, { weekTemplate: ['A', null, 'A', null, 'A', null, null], weekMode: 'rotate' });
  assert.equal(templateSentence(r), 'Semana padrão: seg, qua e sex, alternando A e B (continua de onde parou).');
  assert.equal(templateSentence(setWeek(s, { weekTemplate: Array(7).fill(null), weekMode: 'fixed' })), 'A semana padrão não tem dias de treino.');
  assert.equal(listText(['a']), 'a');
  assert.equal(listText(['a', 'b', 'c']), 'a, b e c');
});
