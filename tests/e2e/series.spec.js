import AxeBuilder from '@axe-core/playwright';
import { test, expect, hasHorizontalOverflow, dialogClosed } from './fixtures.js';

// Registro por série na sessão (#18).
const NOW = new Date('2026-11-24T18:00:00-03:00');
const DATE = '2026-11-23'; // segunda: treino A
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('ritmo:v1')).data);
const row = (page, name) => page.getByRole('list', { name: 'Exercícios da sessão' }).getByRole('listitem').filter({ has: page.getByLabel(name, { exact: true }) });
const seriesGroup = (page, n) => page.getByRole('list', { name: 'Séries de Supino na máquina' }).getByRole('group', { name: `Série ${n}` });

async function start(page) {
  await page.goto(`./#sessao/${DATE}`);
  await page.getByRole('button', { name: 'Começar treino' }).click();
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await start(page);
});

test('modo simples continua o padrão', async ({ page }) => {
  const supino = row(page, 'Supino na máquina');
  await expect(supino.getByLabel('Carga', { exact: true })).toBeVisible();
  await expect(supino.getByRole('button', { name: 'Registrar por série de Supino na máquina' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Séries de Supino na máquina' })).toHaveCount(0);
});

test('registrar por série: uma linha por série planejada, salva sozinho e volta igual', async ({ page }) => {
  const supino = row(page, 'Supino na máquina');
  await supino.getByLabel('Carga', { exact: true }).fill('10');
  await supino.getByRole('button', { name: 'Registrar por série de Supino na máquina' }).click();

  // 2 séries planejadas, já com a carga digitada; foco na carga da série 1
  await expect(page.getByRole('list', { name: 'Séries de Supino na máquina' }).getByRole('listitem')).toHaveCount(2);
  await expect(seriesGroup(page, 1).getByLabel('Carga')).toBeFocused();
  await expect(seriesGroup(page, 2).getByLabel('Carga')).toHaveValue('10');

  await seriesGroup(page, 1).getByLabel('Reps').fill('12');
  await seriesGroup(page, 2).getByLabel('Carga').fill('12,5');
  await seriesGroup(page, 2).getByLabel('Reps').fill('9');
  await seriesGroup(page, 2).getByLabel('RIR').fill('1');

  // Mais uma série: repete a carga da última e foca nela
  await supino.getByRole('button', { name: 'Adicionar série de Supino na máquina' }).click();
  await expect(seriesGroup(page, 3).getByLabel('Carga')).toBeFocused();
  await expect(seriesGroup(page, 3).getByLabel('Carga')).toHaveValue('12,5');
  await seriesGroup(page, 3).getByLabel('Reps').fill('7');
  await seriesGroup(page, 3).getByLabel('Reps').blur();

  await supino.getByRole('checkbox', { name: 'Supino na máquina' }).check();
  let data = await stored(page);
  expect(data.sessions[DATE].exercises[0]).toMatchObject({
    detailed: true,
    load: 12.5,
    series: [
      { load: 10, reps: 12, rir: null },
      { load: 12.5, reps: 9, rir: 1 },
      { load: 12.5, reps: 7, rir: null },
    ],
  });

  await page.reload();
  await expect(seriesGroup(page, 2).getByLabel('RIR')).toHaveValue('1');
  await expect(page.getByRole('list', { name: 'Séries de Supino na máquina' }).getByRole('listitem')).toHaveCount(3);

  // Remover a última série
  await row(page, 'Supino na máquina').getByRole('button', { name: 'Remover série 3 de Supino na máquina' }).click();
  await expect(page.getByRole('list', { name: 'Séries de Supino na máquina' }).getByRole('listitem')).toHaveCount(2);
  await expect(row(page, 'Supino na máquina').getByRole('button', { name: 'Adicionar série de Supino na máquina' })).toBeFocused();
  data = await stored(page);
  expect(data.sessions[DATE].exercises[0].series).toHaveLength(2);

  // Concluir: Evolução usa a maior carga e o histórico mostra as séries
  await page.getByRole('button', { name: 'Concluir sessão' }).click();
  await expect(page.locator('.badge')).toHaveText('Concluída');
  await page.goto('./#evolucao');
  const card = page.getByRole('region', { name: 'Carga por exercício' });
  await expect(card.getByRole('img')).toHaveAttribute('aria-label', /Supino na máquina: 1 registro, última 12,5 kg em 23\/11/);
  await expect(card).toContainText('Maior carga de cada sessão concluída');
  await card.getByText('Histórico completo (1 registro)').click();
  await expect(card.locator('.load-history li')).toHaveText(['23/11/2026 · 12,5 kg — 10 kg × 12 · 12,5 kg × 9 (RIR 1)']);
});

test('erros por série apontam o campo e impedem concluir', async ({ page }) => {
  const supino = row(page, 'Supino na máquina');
  await supino.getByRole('checkbox', { name: 'Supino na máquina' }).check();
  await supino.getByRole('button', { name: 'Registrar por série de Supino na máquina' }).click();
  await seriesGroup(page, 2).getByLabel('Reps').fill('8,5');
  await seriesGroup(page, 2).getByLabel('RIR').fill('12');
  await page.getByRole('button', { name: 'Concluir sessão' }).click();

  await expect(page.locator('.badge')).toHaveText('Em andamento');
  const reps = seriesGroup(page, 2).getByLabel('Reps');
  await expect(reps).toHaveAttribute('aria-invalid', 'true');
  await expect(reps).toBeFocused();
  await expect(seriesGroup(page, 2).getByLabel('RIR')).toHaveAttribute('aria-invalid', 'true');
  await expect(seriesGroup(page, 2)).toContainText('Repetições: use um número inteiro até 100. RIR: use um número inteiro de 0 a 10.');
  await expect(reps).toHaveAccessibleDescription(/Repetições: use um número inteiro/);

  await reps.fill('8');
  await seriesGroup(page, 2).getByLabel('RIR').fill('2');
  await page.getByRole('button', { name: 'Concluir sessão' }).click();
  await expect(page.locator('.badge')).toHaveText('Concluída');
});

test('voltar para carga única pede confirmação quando há reps ou RIR e fica a maior carga', async ({ page }) => {
  const supino = row(page, 'Supino na máquina');
  await supino.getByRole('button', { name: 'Registrar por série de Supino na máquina' }).click();
  await seriesGroup(page, 1).getByLabel('Carga').fill('10');
  await seriesGroup(page, 2).getByLabel('Carga').fill('14');
  await seriesGroup(page, 2).getByLabel('Reps').fill('6');

  await supino.getByRole('button', { name: 'Usar carga única de Supino na máquina' }).click();
  const dialog = page.getByRole('dialog', { name: 'Usar uma carga só?' });
  await expect(dialog).toContainText('Fica a maior carga: 14 kg.');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await dialogClosed(page);
  await expect(seriesGroup(page, 2).getByLabel('Reps')).toHaveValue('6');
  await expect(supino.getByRole('button', { name: 'Usar carga única de Supino na máquina' })).toBeFocused();

  await supino.getByRole('button', { name: 'Usar carga única de Supino na máquina' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Usar carga única' }).click();
  await dialogClosed(page);
  await expect(supino.getByLabel('Carga', { exact: true })).toHaveValue('14');
  await expect(supino.getByRole('button', { name: 'Registrar por série de Supino na máquina' })).toBeFocused();
  const data = await stored(page);
  expect(data.sessions[DATE].exercises[0]).toMatchObject({ detailed: false, load: 14, series: [{ load: 14, reps: null, rir: null }] });
});

test('só cargas nas séries: volta para carga única sem perguntar', async ({ page }) => {
  const supino = row(page, 'Supino na máquina');
  await supino.getByRole('button', { name: 'Registrar por série de Supino na máquina' }).click();
  await seriesGroup(page, 1).getByLabel('Carga').fill('11');
  await supino.getByRole('button', { name: 'Usar carga única de Supino na máquina' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(supino.getByLabel('Carga', { exact: true })).toHaveValue('11');
});

test('acessível e sem rolagem horizontal em 320px com séries abertas', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await row(page, 'Supino na máquina').getByRole('button', { name: 'Registrar por série de Supino na máquina' }).click();
  await row(page, 'Supino na máquina').getByRole('button', { name: 'Adicionar série de Supino na máquina' }).click();
  expect(await hasHorizontalOverflow(page)).toBe(false);
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([]);
});
