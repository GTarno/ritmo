import AxeBuilder from '@axe-core/playwright';
import { test, expect, dialogClosed } from './fixtures.js';

// Indicador de progressão de carga (#19).
const NOW = new Date('2026-11-24T18:00:00-03:00');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const SUPINO = 'Supino na máquina'; // 2 × 8–12

const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('ritmo:v1')).data);
const sessionRow = (page, name) =>
  page.getByRole('list', { name: 'Exercícios da sessão' }).getByRole('listitem').filter({ has: page.getByRole('checkbox', { name, exact: true }) });
const planRow = (page, name) => page.getByRole('list', { name: /Exercícios do treino/ }).getByRole('listitem').filter({ hasText: name });

/**
 * Sessões concluídas do treino A com o supino. Cada item: [data, reps de cada série] (registro por série)
 * ou [data, { load, hitTop }] (carga única).
 */
async function seed(page, sessions, load = 12) {
  await page.evaluate(
    async ({ sessions, load }) => {
      const { app } = await import('./js/app-state.js');
      const S = await import('./js/domain/sessions.js');
      let s = app.state;
      for (const [date, data] of sessions) {
        s = S.openSession(s, date, 'A', app.today()).state;
        const ex = Array.isArray(data)
          ? { id: 'a-supino-maquina', checked: true, detailed: true, series: data.map((reps) => ({ load: String(load), reps: String(reps), rir: '' })) }
          : { id: 'a-supino-maquina', checked: true, load: String(data.load), hitTop: data.hitTop };
        s = S.completeSession(s, date, S.parseSessionForm({ exercises: [ex], cardioDone: false, cardio: '', notes: '' }).value);
      }
      app.commit(s);
    },
    { sessions, load },
  );
  await page.reload();
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.goto('./');
});

test('topo da faixa nas 2 últimas sessões: selo na sessão e no Treino; subir a carga registra no diário', async ({ page }) => {
  await seed(page, [
    ['2026-11-16', [12, 10]],
    ['2026-11-19', [12, 12]],
    ['2026-11-20', [12, 13]],
  ]);

  // Sessão nova
  await page.goto('./#sessao/2026-11-23');
  await page.getByRole('button', { name: 'Começar treino' }).click();
  const row = sessionRow(page, SUPINO);
  await expect(row.locator('.ready-badge')).toHaveText('Pronta para subir cargaTopo da faixa nas 2 últimas sessões (20/11 e 19/11) com 12 kg.');
  await expect(sessionRow(page, 'Remada sentada').locator('.ready-badge')).toHaveCount(0);
  // Só aponta: a carga da sessão continua a planejada
  await expect(row.getByLabel('Carga', { exact: true })).toHaveValue('');

  // Treino
  await page.goto('./#treino');
  await expect(planRow(page, SUPINO).locator('.ready-tag')).toHaveText('Pronta para subir carga');
  await expect(planRow(page, 'Remada sentada').locator('.ready-tag')).toHaveCount(0);
  expect((await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map((v) => v.id)).toEqual([]);

  await page.getByRole('button', { name: `Editar ${SUPINO}` }).click();
  const dialog = page.getByRole('dialog', { name: `Editar ${SUPINO}` });
  await expect(dialog).toContainText('Pronta para subir carga');
  await expect(dialog).toContainText('Se subir a carga planejada, o ajuste vai para o diário.');
  await dialog.getByLabel('Carga planejada').fill('14');
  await dialog.getByLabel('Motivo do ajuste').fill('Topo da faixa duas vezes');
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await dialogClosed(page);

  // Carga subiu: o selo some e o ajuste está no diário
  await expect(planRow(page, SUPINO).locator('.ready-tag')).toHaveCount(0);
  const data = await stored(page);
  expect(data.plans[0].exercises[0].load).toBe(14);
  expect(data.notes.at(-1)).toMatchObject({ category: 'ajuste', plan: 'A' });
  expect(data.notes.at(-1).text).toContain('Topo da faixa duas vezes');
});

test('sem dados suficientes ou abaixo do topo: sem selo', async ({ page }) => {
  await seed(page, [['2026-11-20', [12, 12]]]);
  await page.goto('./#treino');
  await expect(page.locator('.ready-badge')).toHaveCount(0);

  await seed(page, [['2026-11-21', [12, 11]]]);
  await page.goto('./#treino');
  await expect(page.locator('.ready-badge')).toHaveCount(0);
});

test('carga única: "Fiz todas as séries no topo" conta para o selo e fica salvo', async ({ page }) => {
  await seed(page, [['2026-11-19', { load: 10, hitTop: true }]]);

  await page.goto('./#sessao/2026-11-23');
  await page.getByRole('button', { name: 'Começar treino' }).click();
  const row = sessionRow(page, SUPINO);
  await row.getByRole('checkbox', { name: SUPINO, exact: true }).check();
  await row.getByLabel('Carga', { exact: true }).fill('10');
  const top = row.getByRole('checkbox', { name: 'Fiz todas as séries no topo (12)' });
  await top.check();
  await page.getByRole('button', { name: 'Concluir sessão' }).click();
  await expect(page.locator('.badge')).toHaveText('Concluída');

  const data = await stored(page);
  expect(data.sessions['2026-11-23'].exercises[0]).toMatchObject({ load: 10, hitTop: true, detailed: false });
  await page.reload();
  await expect(sessionRow(page, SUPINO).getByRole('checkbox', { name: 'Fiz todas as séries no topo (12)' })).toBeChecked();

  await page.goto('./#treino');
  await expect(planRow(page, SUPINO).locator('.ready-reason')).toHaveText('Topo da faixa nas 2 últimas sessões (23/11 e 19/11) com 10 kg.');
});

test('exercício por tempo mostra o topo em segundos', async ({ page }) => {
  await page.goto('./#sessao/2026-11-23');
  await page.getByRole('button', { name: 'Começar treino' }).click();
  await expect(sessionRow(page, 'Prancha').getByRole('checkbox', { name: /Fiz todas as séries no topo/ })).toHaveAccessibleName(/^Fiz todas as séries no topo \(\d+ s\)$/);
  await sessionRow(page, SUPINO).getByRole('button', { name: `Registrar por série de ${SUPINO}` }).click();
  await expect(sessionRow(page, SUPINO).getByRole('checkbox', { name: /Fiz todas as séries no topo/ })).toHaveCount(0);
});
