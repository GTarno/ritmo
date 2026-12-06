// Tela "Visão geral": objetivo e meta, treino de hoje, semana atual,
// números gerais, histórico recente e orientação de adaptação.
import { app } from '../app-state.js';
import { h, icon, ICONS, srOnly } from '../ui/dom.js';
import { field } from '../ui/form.js';
import { formDialog, openDialog } from '../ui/dialog.js';
import { showStatus } from '../ui/status.js';
import { emptyState } from '../ui/empty-state.js';
import { formatShort, weekdayShort } from '../dates.js';
import { backupReminder } from '../domain/backup.js';
import { formatNumber } from '../domain/plans.js';
import { getSession, sessionStatus, suggestedType, progressLabel } from '../domain/sessions.js';
import { planChip, planTitle } from '../ui/plan-chip.js';
import { matchesTarget, suggestTemplate, setWeek, templateText, trainingDays } from '../domain/week.js';
import { listPlans } from '../domain/models.js';
import { openWeekEditor } from './semana-editor.js';
import {
  GOAL_MAX,
  TARGET_MIN,
  TARGET_MAX,
  parsePreferencesForm,
  updatePreferences,
  weekProgress,
  currentWeek,
  nextPlanned,
  recentSessions,
  totalDone,
  lastMeasurement,
} from '../domain/dashboard.js';

const STATUS_TEXT = { planned: 'planejado', 'in-progress': 'em andamento', done: 'concluído' };
const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

// ---------- Objetivo e meta ----------

async function onEditGoal(rerender) {
  const result = await formDialog({
    title: 'Objetivo e meta',
    content: [
      field({ label: 'Objetivo', name: 'goal', value: app.state.goal ?? '', maxlength: GOAL_MAX, hint: 'Ex.: Emagrecer e definir' }),
      field({
        label: 'Meta semanal',
        name: 'target',
        value: app.state.target,
        inputmode: 'numeric',
        required: true,
        hint: `De ${TARGET_MIN} a ${TARGET_MAX} treinos por semana.`,
      }),
    ],
    onSubmit: (values) => parsePreferencesForm(values),
  });
  const before = app.state.target;
  if (result && app.commit(updatePreferences(app.state, result))) {
    showStatus('Objetivo e meta atualizados.');
    if (app.state.target !== before && !matchesTarget(app.state) && listPlans(app.state).length) {
      rerender();
      await offerWeek();
    }
  }
  rerender('[data-action="edit-goal"]');
}

/** A meta mudou e a semana padrão não bate: oferece uma distribuição (que dá para ajustar). */
async function offerWeek() {
  const { target } = app.state;
  const suggestion = suggestTemplate(app.state, target);
  const choice = await openDialog({
    title: 'Ajustar a semana padrão?',
    content: [
      h('p', {}, `A semana padrão tem ${plural(trainingDays(app.state).length, 'dia', 'dias')} de treino e a meta agora é ${plural(target, 'treino', 'treinos')}.`),
      h('p', {}, `Sugestão: ${templateText(app.state, suggestion)}.`),
      h('p', { class: 'muted' }, 'Dá para mudar depois em Agenda → Semana padrão.'),
    ],
    actions: [
      { label: 'Manter como está', cancel: true },
      { label: 'Ajustar dias', value: 'edit' },
      { label: 'Usar sugestão', value: 'use', variant: 'primary', autofocus: true },
    ],
  });
  if (choice === 'use' && app.commit(setWeek(app.state, { weekTemplate: suggestion, weekMode: app.state.weekMode ?? 'fixed' }))) {
    showStatus(`Semana padrão: ${templateText(app.state)}.`);
  } else if (choice === 'edit') {
    await openWeekEditor({ suggest: true });
  }
}

function goalCard(rerender) {
  const { goal, target } = app.state;
  return h(
    'section',
    { class: 'card goal-card', 'aria-labelledby': 'goal-title' },
    h(
      'div',
      { class: 'goal-text' },
      h('p', { class: 'eyebrow' }, 'Objetivo'),
      h('h3', { id: 'goal-title' }, goal || 'Defina seu objetivo'),
      h('p', { class: 'muted' }, `Meta: ${plural(target, 'treino', 'treinos')} por semana`),
    ),
    h(
      'button',
      {
        type: 'button',
        class: 'icon-btn',
        'aria-label': 'Editar objetivo e meta',
        dataset: { action: 'edit-goal' },
        onclick: () => onEditGoal(rerender),
      },
      icon(ICONS.editar, { size: 20 }),
    ),
  );
}

// ---------- Treino de hoje ----------

function todayCard(today) {
  const session = getSession(app.state, today);
  const status = sessionStatus(session);
  const type = session?.type ?? suggestedType(app.state, today);
  const next = status === 'none' ? nextPlanned(app.state, today) : null;
  const title = type ? planTitle(app.state, type, session) : null;

  const text = !type
    ? 'Crie um treino para começar.'
    : {
        none: `Sugestão: ${title}.`,
        planned: `${title} · planejado.`,
        'in-progress': `${title} · em andamento · ${status === 'in-progress' ? progressLabel(session) : ''} exercícios.`,
        done: `${title} · concluído. Bom trabalho!`,
      }[status];
  const label = {
    none: 'Começar treino de hoje',
    planned: 'Começar treino de hoje',
    'in-progress': 'Continuar treino',
    done: 'Ver sessão de hoje',
  }[status];

  return h(
    'section',
    { class: ['card', 'today-card', `is-${status}`], 'aria-labelledby': 'today-title' },
    h('h3', { id: 'today-title' }, 'Treino de hoje'),
    h('p', { class: 'muted' }, text),
    h('a', { class: 'btn btn-primary', href: `#sessao/${today}` }, label),
    next &&
      h(
        'p',
        { class: 'next-planned' },
        'Próximo planejado: ',
        h('a', { href: `#sessao/${next.date}` }, `${weekdayShort(next.date)} ${formatShort(next.date)} · ${planTitle(app.state, next.type, next)}`),
      ),
  );
}

// ---------- Semana atual ----------

function weekCard(today) {
  const progress = weekProgress(app.state, today);
  const days = currentWeek(app.state, today);
  const label = `${progress.done} de ${plural(progress.target, 'treino', 'treinos')}`;
  return h(
    'section',
    { class: 'card week-card', 'aria-labelledby': 'week-title' },
    h('h3', { id: 'week-title' }, 'Esta semana'),
    h(
      'div',
      { class: 'progress-line' },
      h('progress', { id: 'week-progress', max: progress.target, value: Math.min(progress.done, progress.target), 'aria-label': `Treinos concluídos: ${label}` }),
      h('span', { class: 'progress-text' }, label),
    ),
    progress.reached && h('p', { class: 'goal-reached' }, 'Meta da semana atingida!'),
    h(
      'ol',
      { class: 'week-strip', 'aria-label': 'Dias desta semana' },
      days.map((d) =>
        h(
          'li',
          {},
          h(
            'a',
            {
              href: `#sessao/${d.date}`,
              class: ['strip-day', d.date === today && 'is-today'],
              dataset: { status: d.status },
            },
            h('span', { class: 'strip-weekday' }, weekdayShort(d.date)),
            srOnly(` ${formatShort(d.date)}${d.date === today ? ', hoje' : ''}: `),
            d.status === 'none'
              ? [h('span', { class: 'strip-empty', 'aria-hidden': 'true' }, '·'), srOnly('livre')]
              : [planChip(app.state, d.type, { session: app.state.sessions[d.date], srPrefix: 'treino ' }), srOnly(` ${STATUS_TEXT[d.status]}`)],
          ),
        ),
      ),
    ),
  );
}

// ---------- Números ----------

function statsCard() {
  const total = totalDone(app.state);
  const weight = lastMeasurement(app.state, 'weight');
  return h(
    'dl',
    { class: 'stats' },
    h('div', { class: 'card stat' }, h('dt', {}, 'Sessões concluídas'), h('dd', {}, String(total))),
    h(
      'div',
      { class: 'card stat' },
      h('dt', {}, 'Último peso'),
      weight
        ? h('dd', {}, `${formatNumber(weight.weight)} kg`, h('span', { class: 'muted stat-sub' }, `em ${formatShort(weight.date)}`))
        : h('dd', { class: 'stat-empty' }, h('a', { href: '#evolucao' }, 'Registrar')),
    ),
  );
}

// ---------- Histórico recente ----------

function recentCard() {
  const items = recentSessions(app.state, 5);
  return h(
    'section',
    { class: 'recent', 'aria-labelledby': 'recent-title' },
    h('h3', { id: 'recent-title' }, 'Histórico recente'),
    items.length
      ? h(
          'ol',
          { class: 'recent-list' },
          items.map((s) => {
            const detail = [
              s.total ? `${s.checked} de ${s.total} exercícios` : null,
              s.cardioDone ? 'cardio' : null,
            ]
              .filter(Boolean)
              .join(' + ');
            return h(
              'li',
              {},
              h(
                'a',
                { class: 'card recent-item', href: `#sessao/${s.date}` },
                planChip(app.state, s.type, { session: app.state.sessions[s.date], status: 'done', decorative: true }),
                h(
                  'span',
                  { class: 'recent-text' },
                  h('strong', {}, `${weekdayShort(s.date)} ${formatShort(s.date)} · ${planTitle(app.state, s.type, app.state.sessions[s.date])}`),
                  h('span', { class: 'muted' }, detail),
                ),
              ),
            );
          }),
        )
      : emptyState({
          title: 'Nenhum treino concluído ainda',
          text: 'Suas sessões concluídas aparecem aqui.',
        }),
  );
}

// ---------- Lembrete de backup ----------

function backupCard(today) {
  const { show, days } = backupReminder(app.state, today);
  if (!show) return null;
  return h(
    'section',
    { class: 'card backup-card', role: 'note', 'aria-labelledby': 'backup-title' },
    h('h3', { id: 'backup-title' }, 'Hora de fazer backup'),
    h(
      'p',
      {},
      days === null ? 'Você ainda não fez nenhum backup. ' : `Seu último backup foi há ${days} dias e há registros novos. `,
      'Seus dados ficam só neste navegador.',
    ),
    h('a', { class: 'btn', href: '#dados' }, 'Fazer backup'),
  );
}

// ---------- Orientação ----------

function guidanceCard() {
  return h(
    'section',
    { class: 'card guidance', 'aria-labelledby': 'guidance-title' },
    h('h3', { id: 'guidance-title' }, 'Voltando a treinar'),
    h(
      'ul',
      {},
      h('li', {}, 'Comece com cargas leves e priorize a execução.'),
      h('li', {}, 'Termine cada série com algumas repetições em reserva.'),
      h(
        'li',
        {},
        'Quando chegar ao topo das repetições com boa técnica em sessões seguidas, experimente um pequeno aumento de carga e anote como se sentiu.',
      ),
      h('li', {}, 'Dor diferente do cansaço normal? Pare, registre no diário e ajuste o treino.'),
    ),
  );
}

export function renderPainel() {
  const body = h('div', { class: 'dashboard' });
  const root = h('section', { class: 'screen' }, h('h2', { class: 'screen-title' }, 'Visão geral'), body);

  function rerender(focusSelector) {
    const today = app.today();
    body.replaceChildren(
      ...[backupCard(today), goalCard(rerender), todayCard(today), weekCard(today), statsCard(), recentCard(), guidanceCard()].filter(Boolean),
    );
    if (focusSelector) body.querySelector(focusSelector)?.focus();
  }

  rerender();
  return root;
}
