// Editor da semana padrão: um campo por dia (treino ou livre), o modo de
// distribuição e a sugestão automática para a meta semanal.
import { app } from '../app-state.js';
import { h } from '../ui/dom.js';
import { formDialog } from '../ui/dialog.js';
import { showStatus } from '../ui/status.js';
import { planColorStyle } from '../ui/plan-chip.js';
import { listPlans, getPlan } from '../domain/models.js';
import {
  WEEKDAY_NAMES,
  rawTemplate,
  weekMode,
  staleDays,
  suggestTemplate,
  parseWeekForm,
  setWeek,
  templateText,
  listText,
} from '../domain/week.js';

let counter = 0;

const capitalize = (s) => s[0].toUpperCase() + s.slice(1);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** "4 dias de treino; meta de 4 por semana." */
function countText(n, target) {
  const base = `${plural(n, 'dia de treino', 'dias de treino')}; meta de ${target} por semana.`;
  return n === Number(target) ? base : `${base} Use "Sugerir" para distribuir ${target}.`;
}

function dayRow(state, index, value) {
  const id = `week-day-${index}-${++counter}`;
  const errorId = `${id}-error`;
  const chip = h('span', { class: 'type-chip', 'aria-hidden': 'true' });
  const select = h(
    'select',
    { id, name: `day${index}`, 'aria-describedby': errorId, dataset: { errorId } },
    h('option', { value: '' }, 'Livre'),
    listPlans(state).map((p) => h('option', { value: p.id, selected: p.id === value }, `Treino ${p.label} — ${p.name}`)),
  );
  const paint = () => {
    const plan = getPlan(state, select.value);
    chip.textContent = plan ? plan.label : '—';
    chip.setAttribute('style', plan ? planColorStyle(plan.color) : '');
    chip.classList.toggle('is-free', !plan);
  };
  select.addEventListener('change', paint);
  paint();
  return h(
    'li',
    { class: 'week-day' },
    h('label', { for: id }, capitalize(WEEKDAY_NAMES[index])),
    h('div', { class: 'week-day-control' }, chip, select),
    h('p', { class: 'error', id: errorId }),
  );
}

function modeField(mode) {
  const option = (value, label, hint) => {
    const id = `week-mode-${value}-${++counter}`;
    return h(
      'div',
      { class: 'radio-option' },
      h('input', { type: 'radio', id, name: 'mode', value, checked: mode === value, 'aria-describedby': `${id}-hint`, dataset: { errorId: 'week-mode-error' } }),
      h('label', { for: id }, label),
      h('p', { class: 'hint', id: `${id}-hint` }, hint),
    );
  };
  return h(
    'fieldset',
    { class: 'field week-mode' },
    h('legend', {}, 'Como os treinos se repetem'),
    option('fixed', 'Fixo', 'Cada dia usa o treino escolhido nele.'),
    option('rotate', 'Alternar', 'Os dias de treino recebem os treinos na ordem da lista, continuando de onde a semana anterior parou.'),
    h('p', { class: 'error', id: 'week-mode-error' }),
  );
}

/**
 * Abre o editor. Resolve true se salvou.
 * @param {{ suggest?: boolean }} [o]  suggest: já abre com a sugestão para a meta
 */
export async function openWeekEditor({ suggest = false } = {}) {
  const state = app.state;
  const target = state.target;
  const stale = staleDays(state);
  const initial = suggest ? suggestTemplate(state, target) : rawTemplate(state);
  const days = initial.map((id, i) => dayRow(state, i, id));
  const selects = () => days.map((d) => d.querySelector('select'));
  const count = h('p', { class: 'week-count', 'aria-live': 'polite' });
  const updateCount = () => {
    count.textContent = countText(selects().filter((s) => s.value).length, target);
  };
  days.forEach((d) => d.querySelector('select').addEventListener('change', updateCount));
  updateCount();

  const suggestButton = h(
    'button',
    {
      type: 'button',
      class: 'btn',
      dataset: { action: 'suggest' },
      onclick: () => {
        const suggestion = suggestTemplate(state, target);
        selects().forEach((select, i) => {
          select.value = suggestion[i] ?? '';
          select.dispatchEvent(new Event('change'));
        });
        count.textContent = `Sugestão aplicada: ${templateText(state, suggestion)}. ${countText(target, target)}`;
      },
    },
    `Sugerir para ${plural(Number(target), 'treino', 'treinos')}`,
  );

  const plans = listPlans(state);
  const result = await formDialog({
    title: 'Semana padrão',
    focusFirstField: false,
    content: [
      h('p', { class: 'muted' }, 'Escolha o treino de cada dia ou deixe livre. "Planejar semana" e a sugestão do dia seguem esta semana.'),
      stale.length > 0 &&
        h(
          'p',
          { class: 'notice', dataset: { kind: 'stale' } },
          `${listText(stale.map((i) => capitalize(WEEKDAY_NAMES[i])))} ${stale.length === 1 ? 'apontava' : 'apontavam'} para um treino removido e ${stale.length === 1 ? 'ficou livre' : 'ficaram livres'}. Escolha outro treino ou salve assim.`,
        ),
      !plans.length && h('p', { class: 'notice' }, 'Crie um treino para montar a semana.'),
      h('div', { class: 'week-suggest' }, suggestButton),
      count,
      h('ul', { class: 'week-editor', 'aria-label': 'Dias da semana' }, days),
      modeField(weekMode(state)),
    ].filter(Boolean),
    onSubmit: (values) => parseWeekForm(values, app.state),
  });
  if (!result) return false;
  if (app.commit(setWeek(app.state, result))) showStatus('Semana padrão salva.');
  return true;
}
