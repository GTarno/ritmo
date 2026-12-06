import AxeBuilder from '@axe-core/playwright';
import { test, expect, hasHorizontalOverflow, dialogClosed } from './fixtures.js';

// Semana configurável (#20).
const NOW = new Date('2026-11-24T18:00:00-03:00'); // terça
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('ritmo:v1')).data);

async function openEditor(page) {
  await page.goto('./#calendario');
  await page.getByRole('button', { name: 'Semana padrão' }).click();
  return page.getByRole('dialog', { name: 'Semana padrão' });
}

async function setState(page, fn, arg) {
  await page.evaluate(
    async ({ fn, arg }) => {
      const { app } = await import('./js/app-state.js');
      const S = await import('./js/domain/sessions.js');
      app.commit(new Function('s', 'S', 'arg', fn)(app.state, S, arg));
    },
    { fn, arg },
  );
  await page.reload();
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.goto('./');
});

test('editor: cada dia com um treino ou livre; "Planejar semana" segue a semana salva', async ({ page }) => {
  const dialog = await openEditor(page);
  await expect(dialog.getByLabel('Segunda')).toHaveValue('A');
  await expect(dialog.getByLabel('Terça')).toHaveValue('B');
  await expect(dialog.getByLabel('Quarta')).toHaveValue('');
  await expect(dialog.getByRole('radio', { name: 'Fixo' })).toBeChecked();
  await expect(dialog).toContainText('4 dias de treino; meta de 4 por semana.');

  await dialog.getByLabel('Terça').selectOption('');
  await dialog.getByLabel('Quarta').selectOption('B');
  await dialog.getByLabel('Sábado').selectOption('A');
  await dialog.getByLabel('Sexta').selectOption('');
  await expect(dialog).toContainText('4 dias de treino; meta de 4 por semana.');
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await dialogClosed(page);
  await expect(page.getByRole('button', { name: 'Semana padrão' })).toBeFocused();

  expect((await stored(page)).weekTemplate).toEqual(['A', null, 'B', 'A', null, 'A', null]);
  expect((await stored(page)).weekMode).toBe('fixed');

  await page.getByRole('button', { name: 'Planejar semana' }).click();
  const plan = page.getByRole('dialog', { name: 'Planejar semana' });
  await expect(plan).toContainText('Semana padrão: seg A · qua B · qui A · sáb A.');
  await expect(plan.locator('.plan-preview li')).toHaveText([
    'seg 23/11 já passou; não será agendado',
    'qua 25/11 Treino B — será agendado',
    'qui 26/11 Treino A — será agendado',
    'sáb 28/11 Treino A — será agendado',
  ]);
});

test('mudar a meta oferece uma distribuição; dá para usar direto ou ajustar', async ({ page }) => {
  const editGoal = async (n) => {
    await page.getByRole('button', { name: 'Editar objetivo e meta' }).click();
    await page.getByLabel('Meta semanal').fill(String(n));
    await page.getByRole('dialog', { name: 'Objetivo e meta' }).getByRole('button', { name: 'Salvar' }).click();
    return page.getByRole('dialog', { name: 'Ajustar a semana padrão?' });
  };

  let offer = await editGoal(3);
  await expect(offer).toContainText('A semana padrão tem 4 dias de treino e a meta agora é 3 treinos.');
  await expect(offer).toContainText('Sugestão: seg A · qua B · sex A.');
  await expect(offer.getByRole('button', { name: 'Usar sugestão' })).toBeFocused();
  await offer.getByRole('button', { name: 'Usar sugestão' }).click();
  await dialogClosed(page);
  expect((await stored(page)).weekTemplate).toEqual(['A', null, 'B', null, 'A', null, null]);
  await expect(page.locator('#status')).toContainText('Semana padrão: seg A · qua B · sex A.');

  // Ajustar: abre o editor já com a sugestão para 2
  offer = await editGoal(2);
  await offer.getByRole('button', { name: 'Ajustar dias' }).click();
  const editor = page.getByRole('dialog', { name: 'Semana padrão' });
  await expect(editor.getByLabel('Segunda')).toHaveValue('A');
  await expect(editor.getByLabel('Quinta')).toHaveValue('B');
  await expect(editor.getByLabel('Sexta')).toHaveValue('');
  await editor.getByLabel('Quinta').selectOption('');
  await editor.getByLabel('Sábado').selectOption('B');
  await editor.getByRole('button', { name: 'Salvar' }).click();
  await dialogClosed(page);
  expect((await stored(page)).weekTemplate).toEqual(['A', null, null, null, null, 'B', null]);

  // Meta que já bate com a semana: não pergunta
  await page.getByRole('button', { name: 'Editar objetivo e meta' }).click();
  await page.getByRole('textbox', { name: /^Objetivo/ }).fill('Força');
  await page.getByRole('button', { name: 'Salvar' }).click();
  await dialogClosed(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Manter como está
  offer = await editGoal(5);
  await offer.getByRole('button', { name: 'Manter como está' }).click();
  await dialogClosed(page);
  expect((await stored(page)).weekTemplate).toEqual(['A', null, null, null, null, 'B', null]);
});

test('"Sugerir" no editor preenche os dias para a meta', async ({ page }) => {
  await setState(page, "return { ...s, target: 5 };");
  const dialog = await openEditor(page);
  await expect(dialog).toContainText('4 dias de treino; meta de 5 por semana. Use "Sugerir" para distribuir 5.');
  await dialog.getByRole('button', { name: 'Sugerir para 5 treinos' }).click();
  await expect(dialog).toContainText('Sugestão aplicada: seg A · ter B · qua A · qui B · sex A.');
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await dialogClosed(page);
  expect((await stored(page)).weekTemplate).toEqual(['A', 'B', 'A', 'B', 'A', null, null]);
});

test('modo alternar: a semana seguinte continua de onde a anterior parou', async ({ page }) => {
  // Sexta desta semana termina num A
  await setState(page, "return S.scheduleSession(s, '2026-11-27', 'A');");
  const dialog = await openEditor(page);
  await dialog.getByLabel('Segunda').selectOption('A');
  await dialog.getByLabel('Terça').selectOption('');
  await dialog.getByLabel('Quarta').selectOption('A');
  await dialog.getByLabel('Quinta').selectOption('');
  await dialog.getByLabel('Sexta').selectOption('A');
  await dialog.getByRole('radio', { name: 'Alternar' }).check();
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await dialogClosed(page);
  expect((await stored(page)).weekMode).toBe('rotate');

  await page.getByRole('button', { name: 'Próxima semana' }).click();
  await page.getByRole('button', { name: 'Planejar semana' }).click();
  const plan = page.getByRole('dialog', { name: 'Planejar semana' });
  await expect(plan).toContainText('Semana padrão: seg, qua e sex, alternando A e B (continua de onde parou).');
  await expect(plan.locator('.plan-preview li')).toHaveText([
    'seg 30/11 Treino B — será agendado',
    'qua 02/12 Treino A — será agendado',
    'sex 04/12 Treino B — será agendado',
  ]);
  await plan.getByRole('button', { name: 'Planejar' }).click();
  await dialogClosed(page);
  const data = await stored(page);
  expect(['2026-11-30', '2026-12-02', '2026-12-04'].map((d) => data.sessions[d].type)).toEqual(['B', 'A', 'B']);
});

test('dia com treino removido fica livre e aparece um aviso', async ({ page }) => {
  await setState(page, "return { ...s, weekTemplate: ['A', 'X', null, 'A', 'Y', null, null] };");
  await page.goto('./#calendario');
  await page.getByRole('button', { name: 'Planejar semana' }).click();
  await expect(page.getByRole('dialog')).toContainText('Semana padrão: seg A · qui A.');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  await dialogClosed(page);

  await page.getByRole('button', { name: 'Semana padrão' }).click();
  const dialog = page.getByRole('dialog', { name: 'Semana padrão' });
  await expect(dialog.locator('[data-kind="stale"]')).toHaveText('Terça e Sexta apontavam para um treino removido e ficaram livres. Escolha outro treino ou salve assim.');
  await expect(dialog.getByLabel('Terça')).toHaveValue('');
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await dialogClosed(page);
  expect((await stored(page)).weekTemplate).toEqual(['A', null, null, 'A', null, null, null]);
});

test('editor acessível e sem rolagem horizontal em 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await setState(page, "return { ...s, weekTemplate: ['A', 'X', null, 'A', 'B', null, null] };");
  await openEditor(page);
  expect(await hasHorizontalOverflow(page)).toBe(false);
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([]);
});
