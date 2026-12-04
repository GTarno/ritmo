// Histórico de cargas e diário depois de criar, renomear e remover modelos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../../app/js/domain/initial-state.js';
import { openSession, parseSessionForm, completeSession } from '../../app/js/domain/sessions.js';
import { addExercise } from '../../app/js/domain/plans.js';
import { exerciseGroups, loadHistory } from '../../app/js/domain/progress.js';
import { parseNoteForm, addNote, listNotes } from '../../app/js/domain/journal.js';
import { createPlan, updatePlanMeta, removePlan, planReference, planIds } from '../../app/js/domain/models.js';
import { migrateV1toV2 } from '../../app/js/domain/migrations.js';

const TODAY = '2026-11-24';
function ctx() {
  let n = 0;
  return { today: TODAY, newId: () => `id-${++n}` };
}

function complete(state, date, type, loads) {
  const o = openSession(state, date, type, TODAY);
  const values = parseSessionForm({
    exercises: o.session.exercises.map((e) => ({ id: e.id, checked: e.id in loads, load: loads[e.id] ?? '' })),
    cardioDone: false,
    cardio: '',
    notes: '',
  }).value;
  return completeSession(o.state, date, values);
}

/** A, B e C (Corpo todo, com Agachamento), uma sessão concluída do C e um registro no diário ligado ao C. */
function scenario() {
  const c = ctx();
  let { state, plan } = createPlan(createInitialState(), { name: 'Corpo todo', label: 'C', color: 'turquesa' }, c);
  let ex;
  ({ state, exercise: ex } = addExercise(state, plan.id, { name: 'Agachamento', sets: 3, reps: '10', load: 20, rest: 90 }, '', c));
  ex ??= state.plans[2].exercises[0];
  state = complete(state, '2026-11-20', plan.id, { [ex.id]: '22,5' });
  state = complete(state, '2026-11-21', 'A', { 'a-supino-maquina': '10' });
  const note = parseNoteForm({ category: 'dor', date: '2026-11-21', text: 'Lombar', plan: plan.id, intensity: '' }, TODAY, planIds(state)).value;
  state = addNote(state, note, c).state;
  return { state, planId: plan.id, exId: ex.id, c };
}

test('exerciseGroups: um grupo por modelo atual, na ordem', () => {
  const { state, planId } = scenario();
  const groups = exerciseGroups(state);
  assert.deepEqual(groups.map((g) => [g.planId, g.label, g.removed]), [['A', 'A', false], ['B', 'B', false], [planId, 'C', false]]);
  assert.deepEqual(groups[2].options.map((o) => o.name), ['Agachamento']);
});

test('renomear o modelo muda o grupo e o vínculo do diário, sem perder histórico', () => {
  let { state, planId, exId, c } = scenario();
  state = updatePlanMeta(state, planId, { label: 'CT', name: 'Circuito', color: 'rosa' }, c).state;
  const group = exerciseGroups(state).find((g) => g.planId === planId);
  assert.deepEqual([group.label, group.name, group.removed], ['CT', 'Circuito', false]);
  assert.deepEqual(loadHistory(state, exId).map((p) => p.value), [22.5]);
  assert.equal(listNotes(state, { plan: planId }).filter((n) => n.category === 'dor').length, 1);
  assert.equal(planReference(state, planId).label, 'CT');
});

test('remover o modelo: grupo "fora dos modelos" com o nome guardado, histórico e diário intactos', () => {
  let { state, planId, exId, c } = scenario();
  state = removePlan(state, planId, c).state;
  const groups = exerciseGroups(state);
  assert.deepEqual(groups.map((g) => g.planId), ['A', 'B', planId], 'removido vai para o fim');
  const removed = groups.at(-1);
  assert.deepEqual([removed.label, removed.name, removed.removed], ['C', 'Corpo todo', true]);
  assert.deepEqual(removed.options.map((o) => [o.id, o.inPlan]), [[exId, false]]);
  assert.deepEqual(loadHistory(state, exId).map((p) => p.value), [22.5]);

  assert.deepEqual(planReference(state, planId), { id: planId, label: 'C', name: 'Corpo todo', color: null, exists: false });
  assert.equal(listNotes(state, { plan: planId }).find((n) => n.category === 'dor').text, 'Lombar');
  // Editar um registro antigo mantém o vínculo ao modelo removido
  const edit = parseNoteForm({ category: 'dor', date: '2026-11-21', text: 'Lombar melhorou', plan: planId, intensity: '' }, TODAY, [...planIds(state), planId]);
  assert.equal(edit.value.plan, planId);
  // Mas um registro novo não pode citar um modelo que não existe mais
  assert.ok(parseNoteForm({ category: 'dor', date: TODAY, text: 'x', plan: planId }, TODAY, planIds(state)).errors.plan);
});

test('modelo removido sem sessão: nome vem do ajuste no diário', () => {
  const c = ctx();
  let { state, plan } = createPlan(createInitialState(), { name: 'Mobilidade', label: 'M', color: 'verde' }, c);
  state = removePlan(state, plan.id, c).state;
  assert.deepEqual(planReference(state, plan.id), { id: plan.id, label: 'M', name: 'Mobilidade', color: null, exists: false });
  assert.deepEqual(planReference(state, 'zzzz-desconhecido'), { id: 'zzzz-desconhecido', label: '?', name: 'Treino removido', color: null, exists: false });
});

test('registros antigos vinculados a A/B continuam certos depois da migração', () => {
  const v2 = createInitialState();
  const plans = Object.fromEntries(v2.plans.map(({ id, name, cardio, exercises }) => [id, { name, cardio, exercises }]));
  const v1 = { ...v2, plans, notes: [{ id: 'n1', date: '2026-11-22', category: 'dor', plan: 'B', text: 'Joelho', intensity: 3 }] };
  const state = migrateV1toV2(v1);
  assert.deepEqual(listNotes(state, { plan: 'B' }).map((n) => n.id), ['n1']);
  assert.equal(planReference(state, 'B').name, 'Inferiores');
  assert.deepEqual(exerciseGroups(state).map((g) => g.label), ['A', 'B']);
});
