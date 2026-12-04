// Tela de uma sessão (#sessao/AAAA-MM-DD): agendar, abrir, registrar e concluir.
//
// Enquanto a sessão está em andamento, cada alteração é salva na hora (o
// celular pode bloquear a tela no meio do treino). Uma sessão concluída só é
// gravada ao tocar em "Salvar alterações", para não ficar inválida no meio da edição.
import { app } from '../app-state.js';
import { h, icon, ICONS } from '../ui/dom.js';
import { startRest } from '../ui/rest-timer.js';
import { restFor, formatClock } from '../domain/timer.js';
import { field } from '../ui/form.js';
import { confirmDialog } from '../ui/dialog.js';
import { showStatus } from '../ui/status.js';
import { emptyState } from '../ui/empty-state.js';
import { isValidDate, formatLong, formatShort, compareDates } from '../dates.js';
import { listPlans, planDisplay } from '../domain/models.js';
import { planShort, planColorStyle } from '../ui/plan-chip.js';
import { formatNumber, parseDecimal } from '../domain/plans.js';
import { parseRepRange, progressionStatus } from '../domain/progression.js';
import { progressionBadge } from '../ui/progression-badge.js';
import {
  getSession,
  sessionStatus,
  canRegister,
  suggestedType,
  scheduleSession,
  openSession,
  parseSessionForm,
  updateSession,
  completeSession,
  reopenSession,
  removeSession,
  lastLoad,
  progressLabel,
  defaultSeries,
  SERIES_MAX,
  SessionError,
  NOTES_MAX,
  CARDIO_MAX,
} from '../domain/sessions.js';

const STATUS_LABEL = {
  planned: 'Planejada',
  'in-progress': 'Em andamento',
  done: 'Concluída',
};

/** "Treino A — Superiores e core" (ou o que ficou guardado na sessão, se o modelo foi removido). */
const planLabel = (type, session = null) => {
  const { label, name } = planDisplay(app.state, type, session);
  return `Treino ${label} — ${name}`;
};

function run(action) {
  try {
    return action();
  } catch (err) {
    if (err instanceof SessionError) {
      showStatus(err.message, { type: 'error' });
      return null;
    }
    throw err;
  }
}

// ---------- Escolha do modelo (antes de começar) ----------

function typePicker(date, selected, onChange) {
  return h(
    'fieldset',
    { class: 'type-picker' },
    h('legend', {}, 'Modelo'),
    listPlans(app.state).map(({ id: type, color }) =>
      h(
        'label',
        { class: 'radio-card' },
        h('input', {
          type: 'radio',
          name: `type-${date}`,
          value: type,
          checked: type === selected,
          onchange: () => onChange(type),
        }),
        h('span', { class: 'swatch', 'aria-hidden': 'true', style: `--swatch: var(--plan-${color})` }),
        h('span', {}, planLabel(type)),
      ),
    ),
  );
}

function notStartedView(date, rerender) {
  const today = app.today();
  const session = getSession(app.state, date);
  const future = !canRegister(date, today);
  let type = suggestedType(app.state, date);

  const picker = typePicker(date, type, (t) => {
    type = t;
    // Numa sessão já planejada, trocar o modelo vale na hora.
    if (session) {
      const next = run(() => scheduleSession(app.state, date, t));
      if (next && app.commit(next)) showStatus(`Sessão alterada para o treino ${planDisplay(app.state, t).label}.`);
    }
  });

  const schedule = () => {
    const next = run(() => scheduleSession(app.state, date, type));
    if (next && app.commit(next)) showStatus(`${planShort(app.state, type)} agendado para ${formatShort(date)}.`);
    rerender('[data-action="remove"]');
  };

  const start = () => {
    const result = run(() => openSession(app.state, date, type, today));
    if (!result) return;
    app.commit(result.state);
    rerender('.session-exercises input[type="checkbox"]');
  };

  return [
    h(
      'p',
      { class: 'muted' },
      future
        ? 'Datas futuras podem ser agendadas. O registro do treino fica disponível no dia.'
        : session
          ? 'Sessão planejada. Comece quando estiver na academia.'
          : 'Nenhuma sessão nesta data. Escolha o modelo e comece o treino.',
    ),
    picker,
    h(
      'div',
      { class: 'actions' },
      future
        ? !session &&
            h('button', { type: 'button', class: 'btn btn-primary', dataset: { action: 'schedule' }, onclick: schedule }, 'Agendar')
        : h('button', { type: 'button', class: 'btn btn-primary', dataset: { action: 'start' }, onclick: start }, 'Começar treino'),
      session && removeButton(date, rerender),
    ),
  ];
}

// ---------- Registro (sessão aberta) ----------

function lastLoadHint(exId, date) {
  const last = lastLoad(app.state, exId, date);
  return last ? `Última: ${formatNumber(last.load)} kg em ${formatShort(last.date)}` : null;
}

function restButton(ex) {
  const seconds = restFor(ex);
  return h(
    'button',
    {
      type: 'button',
      class: 'btn btn-rest',
      dataset: { action: 'rest' },
      'aria-describedby': `chk-${ex.id}-label`,
      onclick: () => startRest(seconds, ex.name),
    },
    icon(ICONS.relogio, { size: 18 }),
    `Descansar ${formatClock(seconds)}`,
  );
}

const loadText = (v) => (v === null || v === undefined ? '' : formatNumber(v));

/** Campo de texto curto com rótulo visível, sufixo opcional e ligação ao erro da série. */
function smallInput({ id, name, label, value, inputmode, suffix, describedBy, onChange }) {
  const input = h('input', {
    id,
    name,
    inputmode,
    autocomplete: 'off',
    value,
    'aria-describedby': describedBy,
    onchange: onChange,
  });
  return h(
    'div',
    { class: 'series-field' },
    h('label', { for: id }, label),
    suffix ? h('div', { class: 'input-suffix' }, input, h('span', { 'aria-hidden': 'true' }, suffix)) : input,
  );
}

function seriesRow(ex, i, row, onChange) {
  const base = `s-${ex.id}-${i}`;
  const errorId = `${base}-error`;
  const describedBy = `${ex.id}-rir-hint ${errorId}`;
  return h(
    'li',
    { class: 'series-row' },
    h(
      'fieldset',
      {},
      h('legend', {}, `Série ${i + 1}`),
      h(
        'div',
        { class: 'series-fields' },
        smallInput({
          id: `${base}-load`,
          name: 'load',
          label: 'Carga (kg)',
          value: row.load,
          inputmode: 'decimal',
          describedBy,
          onChange,
        }),
        smallInput({
          id: `${base}-reps`,
          name: 'reps',
          label: 'Reps',
          value: row.reps,
          inputmode: 'numeric',
          describedBy,
          onChange,
        }),
        smallInput({
          id: `${base}-rir`,
          name: 'rir',
          label: 'RIR',
          value: row.rir,
          inputmode: 'numeric',
          describedBy,
          onChange,
        }),
      ),
      h('p', { class: 'error', id: errorId }),
    ),
  );
}

/** Lê as séries como estão na tela (texto). */
const readSeries = (area) =>
  [...area.querySelectorAll('.series-row')].map((row) => ({
    load: row.querySelector('[name="load"]').value,
    reps: row.querySelector('[name="reps"]').value,
    rir: row.querySelector('[name="rir"]').value,
  }));

/**
 * Área de carga do exercício: carga única (como antes) ou uma linha por série
 * com carga, repetições e RIR. A troca acontece só na tela (sem perder o que
 * foi digitado em outros exercícios) e conta como alteração.
 */
function loadArea(ex, date, onChange) {
  const area = h('div', { class: 'load-area' });
  const hint = lastLoadHint(ex.id, date);
  const hintId = `load-${ex.id}-hint`;

  const range = parseRepRange(ex.reps);

  /** Carga única. `hitTop`: "fiz todas as séries no topo da faixa", base do selo sem o registro por série. */
  function simple(value, focus, hitTop = false) {
    const loadId = `load-${ex.id}`;
    const errorId = `${loadId}-error`;
    area.dataset.mode = 'simple';
    area.replaceChildren(
      h(
        'div',
        { class: 'load-line' },
        h('label', { for: loadId }, 'Carga'),
        h(
          'div',
          { class: 'input-suffix' },
          h('input', {
            id: loadId,
            name: 'load',
            inputmode: 'decimal',
            autocomplete: 'off',
            value,
            'aria-describedby': [hint && hintId, errorId].filter(Boolean).join(' '),
            onchange: onChange,
          }),
          h('span', { 'aria-hidden': 'true' }, 'kg'),
        ),
        hint && h('p', { class: 'hint', id: hintId }, hint),
        h('p', { class: 'error', id: errorId, dataset: { field: 'load' } }),
      ),
      range
        ? h(
            'div',
            { class: 'check-line hit-top' },
            h('input', { type: 'checkbox', id: `top-${ex.id}`, name: 'hitTop', checked: hitTop, onchange: onChange }),
            h('label', { for: `top-${ex.id}` }, `Fiz todas as séries no topo (${range.max}${range.unit === 's' ? ' s' : ''})`),
          )
        : '',
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-link',
          dataset: { action: 'to-series' },
          onclick: () => {
            const load = area.querySelector('[name="load"]').value.trim();
            const rows = defaultSeries(ex, null).map(() => ({
              load,
              reps: '',
              rir: '',
            }));
            detailed(rows, 0);
            onChange();
          },
        },
        'Registrar por série',
        h('span', { class: 'visually-hidden' }, ` de ${ex.name}`),
      ),
    );
    if (focus) area.querySelector(focus)?.focus();
  }

  function detailed(rows, focusIndex = null) {
    area.dataset.mode = 'series';
    const list = h(
      'ol',
      { class: 'series-list', 'aria-label': `Séries de ${ex.name}` },
      rows.map((row, i) => seriesRow(ex, i, row, onChange)),
    );
    const addButton = h(
      'button',
      {
        type: 'button',
        class: 'btn btn-small',
        dataset: { action: 'add-series' },
        disabled: rows.length >= SERIES_MAX,
        onclick: () => {
          const current = readSeries(area);
          const last = current.at(-1);
          detailed([...current, { load: last?.load ?? '', reps: '', rir: '' }], current.length);
          onChange();
        },
      },
      'Adicionar série',
      h('span', { class: 'visually-hidden' }, ` de ${ex.name}`),
    );
    const removeButton = h(
      'button',
      {
        type: 'button',
        class: 'btn btn-small',
        dataset: { action: 'remove-series' },
        disabled: rows.length <= 1,
        onclick: () => {
          detailed(readSeries(area).slice(0, -1));
          area.querySelector('[data-action="add-series"]').focus();
          onChange();
        },
      },
      `Remover série ${rows.length}`,
      h('span', { class: 'visually-hidden' }, ` de ${ex.name}`),
    );
    area.replaceChildren(
      ...[
        list,
        h(
          'p',
          { class: 'hint', id: `${ex.id}-rir-hint` },
          'Reps e RIR são opcionais. RIR: quantas repetições ainda sobravam (0 = até a falha).',
        ),
        hint && h('p', { class: 'hint', id: hintId }, hint),
        h(
          'div',
          { class: 'series-actions' },
          addButton,
          removeButton,
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-link',
              dataset: { action: 'to-simple' },
              onclick: async () => {
                const current = readSeries(area);
                const loads = current.map((r) => parseDecimal(r.load)).filter((v) => v !== null && !Number.isNaN(v));
                const top = loads.length ? Math.max(...loads) : null;
                if (current.some((r) => r.reps.trim() || r.rir.trim())) {
                  const ok = await confirmDialog(
                    `As repetições e o RIR de cada série serão descartados. ${top === null ? 'Nenhuma carga fica registrada.' : `Fica a maior carga: ${formatNumber(top)} kg.`}`,
                    {
                      title: 'Usar uma carga só?',
                      confirmLabel: 'Usar carga única',
                    },
                  );
                  if (!ok) return area.querySelector('[data-action="to-simple"]').focus();
                }
                simple(loadText(top), '[data-action="to-series"]');
                onChange();
              },
            },
            'Usar carga única',
            h('span', { class: 'visually-hidden' }, ` de ${ex.name}`),
          ),
        ),
      ].filter(Boolean),
    );
    if (focusIndex !== null) area.querySelectorAll('.series-row [name="load"]')[focusIndex]?.focus();
  }

  if (ex.detailed) {
    const rows = (ex.series?.length ? ex.series : defaultSeries(ex)).map((r) => ({
      load: loadText(r.load),
      reps: r.reps ?? '',
      rir: r.rir ?? '',
    }));
    detailed(rows);
  } else {
    simple(loadText(ex.load), null, Boolean(ex.hitTop));
  }
  return area;
}

function exerciseRow(ex, date, onChange, { resting = true } = {}) {
  const checkId = `chk-${ex.id}`;
  const planned = [
    `${ex.sets} × ${ex.reps}`,
    ex.rest !== null && ex.rest !== undefined ? `${ex.rest} s` : null,
    ex.plannedLoad !== null && ex.plannedLoad !== undefined ? `planejado ${formatNumber(ex.plannedLoad)} kg` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return h(
    'li',
    {
      class: ['card', 'session-exercise', ex.checked && 'is-checked'],
      dataset: { exercise: ex.id },
    },
    h(
      'div',
      { class: 'check-line' },
      h('input', {
        type: 'checkbox',
        id: checkId,
        name: 'checked',
        checked: ex.checked,
        'aria-describedby': `${checkId}-desc`,
        onchange: (e) => {
          e.target.closest('li').classList.toggle('is-checked', e.target.checked);
          onChange();
        },
      }),
      h('label', { for: checkId, id: `${checkId}-label` }, ex.name),
    ),
    h('p', { class: 'muted planned', id: `${checkId}-desc` }, planned),
    progressionBadge(progressionStatus(app.state, ex.id, { before: date })),
    loadArea(ex, date, onChange),
    resting && restButton(ex),
  );
}

function readForm(form, session) {
  return {
    exercises: session.exercises.map((ex) => {
      const row = form.querySelector(`[data-exercise="${CSS.escape(ex.id)}"]`);
      const area = row.querySelector('.load-area');
      const checked = row.querySelector('input[name="checked"]').checked;
      return area.dataset.mode === 'series'
        ? { id: ex.id, checked, detailed: true, series: readSeries(area) }
        : {
            id: ex.id,
            checked,
            load: area.querySelector('input[name="load"]').value,
            hitTop: Boolean(area.querySelector('input[name="hitTop"]')?.checked),
          };
    }),
    cardioDone: form.querySelector('input[name="cardioDone"]').checked,
    cardio: form.querySelector('[name="cardio"]').value,
    notes: form.querySelector('[name="notes"]').value,
  };
}

/** Mostra os erros de carga (modo simples) e de cada série. Devolve o primeiro campo inválido. */
function showLoadErrors(form, errors) {
  let first = null;
  const mark = (input, message) => {
    if (message) {
      input.setAttribute('aria-invalid', 'true');
      first ??= input;
    } else {
      input.removeAttribute('aria-invalid');
    }
  };
  for (const row of form.querySelectorAll('[data-exercise]')) {
    const id = row.dataset.exercise;
    const area = row.querySelector('.load-area');
    if (area.dataset.mode === 'series') {
      area.querySelectorAll('.series-row').forEach((seriesEl, i) => {
        const messages = ['load', 'reps', 'rir'].map((f) => {
          const message = errors[`${id}:${i}:${f}`] ?? '';
          mark(seriesEl.querySelector(`[name="${f}"]`), message);
          return message;
        });
        seriesEl.querySelector('.error').textContent = messages.filter(Boolean).join(' ');
      });
    } else {
      const message = errors[id] ?? '';
      area.querySelector('.error').textContent = message;
      mark(area.querySelector('input[name="load"]'), message);
    }
  }
  return first;
}

function openedView(date, rerender) {
  const session = getSession(app.state, date);
  const done = session.done;
  const progress = h('p', { class: 'progress', 'aria-live': 'polite' }, `${progressLabel(session)} exercícios marcados`);

  /** Lê e valida o formulário. Devolve os valores ou null (com erros na tela). */
  function collect({ focusError }) {
    const parsed = parseSessionForm(readForm(form, getSession(app.state, date)));
    const first = showLoadErrors(form, parsed.errors ?? {});
    if (first && focusError) first.focus();
    return parsed.value ?? null;
  }

  function autosave() {
    const current = getSession(app.state, date);
    progress.textContent = `${progressLabel({ exercises: readForm(form, current).exercises })} exercícios marcados`;
    if (current.done) return; // sessão concluída só grava em "Salvar alterações"
    const values = collect({ focusError: false });
    if (!values) return;
    const next = run(() => updateSession(app.state, date, values));
    if (next) app.commit(next);
  }

  const saveProgress = () => {
    const values = collect({ focusError: true });
    if (!values) return;
    const next = run(() => updateSession(app.state, date, values));
    if (next && app.commit(next)) showStatus('Andamento salvo. Você pode continuar depois.');
  };

  const complete = () => {
    const values = collect({ focusError: true });
    if (!values) return;
    const next = run(() => completeSession(app.state, date, values));
    if (!next) return;
    if (app.commit(next)) showStatus('Sessão concluída. Bom treino!', { type: 'success' });
    rerender('[data-action="save-done"]');
  };

  const saveDone = () => {
    const values = collect({ focusError: true });
    if (!values) return;
    const next = run(() => updateSession(app.state, date, values));
    if (next && app.commit(next)) showStatus('Alterações salvas.');
  };

  const reopen = async () => {
    const ok = await confirmDialog('A sessão volta para “em andamento” e deixa de contar na frequência até ser concluída de novo.', {
      title: 'Reabrir sessão?',
      confirmLabel: 'Reabrir',
    });
    if (!ok) return;
    if (app.commit(reopenSession(app.state, date))) showStatus('Sessão reaberta.');
    rerender('[data-action="complete"]');
  };

  const form = h(
    'form',
    { class: 'session-form', novalidate: true, onsubmit: (e) => e.preventDefault() },
    h('p', { class: 'muted' }, planLabel(session.type, session)),
    progress,
    session.exercises.length
      ? h(
          'ol',
          { class: 'session-exercises', 'aria-label': 'Exercícios da sessão' },
          session.exercises.map((ex) => exerciseRow(ex, date, autosave, { resting: !done })),
        )
      : emptyState({ title: 'Este modelo não tinha exercícios', text: 'Registre o cardio ou observações.' }),
    h(
      'fieldset',
      { class: 'card cardio-done' },
      h('legend', {}, 'Cardio'),
      h(
        'div',
        { class: 'check-line' },
        h('input', { type: 'checkbox', id: `cardio-${date}`, name: 'cardioDone', checked: session.cardioDone, onchange: autosave }),
        h('label', { for: `cardio-${date}` }, 'Cardio feito'),
      ),
      field({ label: 'O que foi feito', name: 'cardio', value: session.cardio, maxlength: CARDIO_MAX }),
    ),
    field({
      label: 'Observações',
      name: 'notes',
      value: session.notes,
      multiline: true,
      maxlength: NOTES_MAX,
      hint: 'Como se sentiu, ajustes de carga, aparelho ocupado…',
    }),
    h(
      'div',
      { class: 'actions sticky-actions' },
      done
        ? [
            h('button', { type: 'button', class: 'btn btn-primary', dataset: { action: 'save-done' }, onclick: saveDone }, 'Salvar alterações'),
            h('button', { type: 'button', class: 'btn', dataset: { action: 'reopen' }, onclick: reopen }, 'Reabrir'),
          ]
        : [
            h('button', { type: 'button', class: 'btn', dataset: { action: 'save' }, onclick: saveProgress }, 'Salvar andamento'),
            h('button', { type: 'button', class: 'btn btn-primary', dataset: { action: 'complete' }, onclick: complete }, 'Concluir sessão'),
          ],
    ),
  );

  // Texto (cardio, observações) também salva sozinho enquanto em andamento.
  form.querySelector('[name="cardio"]').addEventListener('change', autosave);
  form.querySelector('[name="notes"]').addEventListener('change', autosave);

  return [form, h('div', { class: 'actions danger-zone' }, removeButton(date, rerender))];
}

function removeButton(date, rerender) {
  return h(
    'button',
    {
      type: 'button',
      class: 'btn btn-danger-outline',
      dataset: { action: 'remove' },
      onclick: async () => {
        const session = getSession(app.state, date);
        const started = sessionStatus(session) !== 'planned';
        const ok = await confirmDialog(
          started
            ? `A sessão de ${formatShort(date)} e tudo o que foi registrado nela serão apagados, inclusive dos gráficos e da frequência.`
            : `O agendamento de ${formatShort(date)} será removido.`,
          { title: 'Remover sessão?', confirmLabel: 'Remover', danger: true },
        );
        if (!ok) return;
        if (app.commit(removeSession(app.state, date))) showStatus('Sessão removida.');
        rerender('[data-action="start"], [data-action="schedule"]');
      },
    },
    'Remover sessão',
  );
}

// ---------- Tela ----------

export function sessionTitle(date) {
  return isValidDate(date) ? `Sessão de ${formatShort(date)}` : 'Sessão';
}

export function renderSessao(date) {
  if (!isValidDate(date)) {
    return h(
      'section',
      { class: 'screen' },
      h('h2', { class: 'screen-title' }, 'Sessão'),
      emptyState({ title: 'Data inválida', text: 'Abra a sessão pelo calendário.', action: { label: 'Abrir calendário', href: '#calendario' } }),
    );
  }

  const badge = h('span', { class: 'badge' });
  const body = h('div', { class: 'session' });
  const today = app.today();
  const relative = compareDates(date, today) === 0 ? 'Hoje · ' : '';

  const root = h(
    'section',
    { class: 'screen' },
    h('h2', { class: 'screen-title' }, `${relative}${formatLong(date)}`),
    badge,
    body,
  );

  function rerender(focusSelector) {
    const session = getSession(app.state, date);
    const status = sessionStatus(session);
    badge.textContent = STATUS_LABEL[status] ?? 'Sem sessão';
    badge.dataset.status = status;
    body.replaceChildren(...[status === 'none' || status === 'planned' ? notStartedView(date, rerender) : openedView(date, rerender)].flat());
    if (focusSelector) body.querySelector(focusSelector)?.focus();
  }

  rerender();
  return root;
}

