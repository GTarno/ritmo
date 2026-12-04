import AxeBuilder from '@axe-core/playwright';
import { test, expect, dialogClosed } from './fixtures.js';

// Evolução e Diário com treinos criados, renomeados e removidos.
const NOW = new Date('2026-11-24T18:00:00-03:00');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const exerciseSelect = (page) => page.getByLabel('Exercício');
const groupLabels = (page) => exerciseSelect(page).locator('optgroup').evaluateAll((gs) => gs.map((g) => g.label));
const notesList = (page) => page.getByRole('list', { name: 'Registros do diário' });
const filterOptions = (page) => page.getByLabel('Treino').locator('option').allTextContents();

/** Cria o treino C (Corpo todo, com Agachamento), conclui uma sessão dele com carga e liga um registro do diário a ele. */
async function seed(page) {
  await page.evaluate(async () => {
    const { app } = await import('./js/app-state.js');
    const M = await import('./js/domain/models.js');
    const P = await import('./js/domain/plans.js');
    const S = await import('./js/domain/sessions.js');
    const J = await import('./js/domain/journal.js');
    const ctx = app.ctx();
    let { state, plan } = M.createPlan(app.state, { label: 'C', name: 'Corpo todo', color: 'turquesa' }, ctx);
    let exercise;
    ({ state, exercise } = P.addExercise(state, plan.id, { name: 'Agachamento', sets: 3, reps: '10', load: 20, rest: 90 }, '', ctx));
    state = S.openSession(state, '2026-11-20', plan.id, ctx.today).state;
    const values = S.parseSessionForm({ exercises: [{ id: exercise.id, checked: true, load: '22,5' }], cardioDone: false, cardio: '', notes: '' }).value;
    state = S.completeSession(state, '2026-11-20', values);
    const note = J.parseNoteForm({ category: 'dor', date: '2026-11-21', text: 'Lombar no agachamento', plan: plan.id, intensity: '4' }, ctx.today, M.planIds(state)).value;
    state = J.addNote(state, note, ctx).state;
    app.commit(state);
  });
  await page.reload();
}

async function pickPlan(page, label) {
  await page.goto('./#treino');
  await page.getByRole('group', { name: 'Treinos' }).getByRole('button', { name: `Treino ${label}`, exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.goto('./');
  await seed(page);
});

test('evolução: exercícios agrupados por treino, com o novo treino', async ({ page }) => {
  await page.goto('./#evolucao');
  expect(await groupLabels(page)).toEqual(['Treino A — Superiores e core', 'Treino B — Inferiores', 'Treino C — Corpo todo']);
  // Abre no primeiro exercício com cargas: o Agachamento do C
  await expect(exerciseSelect(page).locator('option:checked')).toHaveText('Agachamento');
  await expect(page.getByRole('region', { name: 'Carga por exercício' }).getByRole('img')).toHaveAttribute('aria-label', /Agachamento: 1 registro, última 22,5 kg em 20\/11/);
  expect((await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map((v) => v.id)).toEqual([]);
});

test('renomear o treino atualiza Evolução e Diário sem perder histórico', async ({ page }) => {
  await pickPlan(page, 'C');
  await page.getByRole('button', { name: 'Editar treino C' }).click();
  const dialog = page.getByRole('dialog', { name: 'Editar treino C' });
  await dialog.getByLabel('Nome').fill('Circuito');
  await dialog.getByLabel('Rótulo').fill('CT');
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await dialogClosed(page);

  await page.goto('./#evolucao');
  expect((await groupLabels(page)).at(-1)).toBe('Treino CT — Circuito');
  await expect(page.getByRole('region', { name: 'Carga por exercício' }).getByRole('img')).toHaveAttribute('aria-label', /última 22,5 kg/);

  await page.goto('./#diario');
  expect(await filterOptions(page)).toEqual(['Todos', 'Treino A — Superiores e core', 'Treino B — Inferiores', 'Treino CT — Circuito']);
  await page.getByLabel('Treino').selectOption({ label: 'Treino CT — Circuito' });
  await expect(notesList(page).getByRole('listitem').filter({ hasText: 'Lombar' })).toContainText('Treino CT · intensidade 4/10');
});

test('remover o treino: histórico fica "fora dos modelos" e o diário mantém o vínculo', async ({ page }) => {
  await pickPlan(page, 'C');
  await page.getByRole('button', { name: 'Remover treino C' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remover' }).click();
  await dialogClosed(page);

  // Evolução
  await page.goto('./#evolucao');
  expect(await groupLabels(page)).toEqual([
    'Treino A — Superiores e core',
    'Treino B — Inferiores',
    'Treino C — Corpo todo — fora dos modelos',
  ]);
  await expect(exerciseSelect(page).locator('option:checked')).toHaveText('Agachamento');
  await expect(page.getByRole('region', { name: 'Carga por exercício' }).getByRole('img')).toHaveAttribute('aria-label', /última 22,5 kg em 20\/11/);

  // Diário: o filtro inclui o removido porque há registros dele
  await page.goto('./#diario');
  expect(await filterOptions(page)).toEqual([
    'Todos',
    'Treino A — Superiores e core',
    'Treino B — Inferiores',
    'Treino C — Corpo todo (removido)',
  ]);
  await page.getByLabel('Treino').selectOption({ label: 'Treino C — Corpo todo (removido)' });
  const item = notesList(page).getByRole('listitem').filter({ hasText: 'Lombar' });
  await expect(item).toContainText('Treino C · intensidade 4/10');

  // Editar o registro antigo mantém o treino removido como opção e como valor
  await item.getByRole('button', { name: /Editar/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Editar registro' });
  await expect(dialog.getByLabel('Treino')).toHaveValue(await dialog.getByLabel('Treino').locator('option', { hasText: '(removido)' }).getAttribute('value'));
  await dialog.getByLabel('Descrição').fill('Lombar melhorou');
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await dialogClosed(page);
  await expect(notesList(page).getByRole('listitem').filter({ hasText: 'Lombar melhorou' })).toContainText('Treino C');

  // Um registro novo só oferece os treinos que existem
  await page.getByRole('button', { name: 'Novo registro' }).click();
  const options = await page.getByRole('dialog').getByLabel('Treino').locator('option').allTextContents();
  expect(options).toEqual(['Nenhum', 'Treino A — Superiores e core', 'Treino B — Inferiores']);
});

test('registro novo pode ser ligado a um treino criado pela usuária', async ({ page }) => {
  await page.goto('./#diario');
  await page.getByRole('button', { name: 'Novo registro' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Descrição').fill('Fiz o circuito com pouca carga');
  await dialog.getByLabel('Treino').selectOption({ label: 'Treino C — Corpo todo' });
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await dialogClosed(page);
  await expect(notesList(page).getByRole('listitem').first()).toContainText('Treino C');
  const data = await page.evaluate(() => JSON.parse(localStorage.getItem('ritmo:v1')).data);
  expect(data.notes.at(-1).plan).toBe(data.plans[2].id);
});
