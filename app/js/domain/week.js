// Semana padrão: que dias são de treino e com qual modelo. Funções puras.
//
// state.weekTemplate: 7 posições (segunda → domingo), cada uma com o id de um
// modelo ou null (livre). state.weekMode:
//   'fixed'  — cada dia usa o modelo escolhido para ele (padrão);
//   'rotate' — os dias de treino seguem a ordem da lista de modelos, continuando
//              de onde a semana anterior parou (ex.: semana com 3 dias e
//              modelos A/B: A B A, depois B A B…).
import { weekStart } from '../dates.js';
import { getPlan, listPlans } from './models.js';
import { DEFAULT_WEEK_TEMPLATE } from './initial-state.js';

export const WEEK_MODES = ['fixed', 'rotate'];
export const WEEKDAY_NAMES = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];
export const WEEKDAY_SHORT = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];

/** Dias de treino sugeridos para cada meta semanal (0 = segunda), bem espaçados. */
export const TRAINING_DAYS = {
  1: [2],
  2: [0, 3],
  3: [0, 2, 4],
  4: [0, 1, 3, 4],
  5: [0, 1, 2, 3, 4],
  6: [0, 1, 2, 3, 4, 5],
  7: [0, 1, 2, 3, 4, 5, 6],
};

/** A semana padrão como está gravada (ou a padrão, se faltar), sempre com 7 posições. */
export function rawTemplate(state) {
  const t = Array.isArray(state.weekTemplate) && state.weekTemplate.length === 7 ? state.weekTemplate : DEFAULT_WEEK_TEMPLATE;
  return t.map((id) => id ?? null);
}

export const weekMode = (state) => (state.weekMode === 'rotate' ? 'rotate' : 'fixed');

/** Dias que apontam para um modelo que não existe mais: contam como livres e geram aviso. */
export function staleDays(state) {
  return rawTemplate(state)
    .map((id, index) => ({ id, index }))
    .filter(({ id }) => id !== null && !getPlan(state, id))
    .map(({ index }) => index);
}

/** Semana padrão só com modelos existentes (os removidos viram livres). */
export function cleanTemplate(state) {
  return rawTemplate(state).map((id) => (id !== null && getPlan(state, id) ? id : null));
}

export const trainingDays = (state) =>
  cleanTemplate(state)
    .map((id, i) => (id ? i : null))
    .filter((i) => i !== null);

/**
 * Distribuição sugerida para uma meta: dias bem espaçados, alternando os
 * modelos na ordem da lista a partir de `startIndex`.
 */
export function suggestTemplate(state, target, startIndex = 0) {
  const plans = listPlans(state);
  const days = TRAINING_DAYS[Math.min(7, Math.max(1, Number(target) || 1))];
  const template = Array(7).fill(null);
  if (!plans.length) return template;
  days.forEach((day, i) => {
    template[day] = plans[(startIndex + i) % plans.length].id;
  });
  return template;
}

/** true se a semana padrão tem tantos dias de treino quanto a meta. */
export const matchesTarget = (state, target = state.target) => trainingDays(state).length === Number(target);

/**
 * No modo "alternar": posição, na lista de modelos, do próximo modelo depois
 * da última sessão (de qualquer situação) antes de `beforeDate`.
 */
export function nextPlanIndex(state, beforeDate) {
  const plans = listPlans(state);
  if (!plans.length) return 0;
  const last = Object.values(state.sessions ?? {})
    .filter((s) => s.date < beforeDate && getPlan(state, s.type))
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (!last) return 0;
  return (plans.findIndex((p) => p.id === last.type) + 1) % plans.length;
}

/**
 * Os 7 modelos (ou null) da semana da data, conforme o modo:
 * fixo = a semana padrão; alternar = os dias de treino com os modelos em sequência.
 */
export function weekPlanFor(state, date) {
  const template = cleanTemplate(state);
  if (weekMode(state) !== 'rotate') return template;
  const plans = listPlans(state);
  if (!plans.length) return template;
  let index = nextPlanIndex(state, weekStart(date));
  return template.map((id) => {
    if (!id) return null;
    const plan = plans[index % plans.length];
    index++;
    return plan.id;
  });
}

/**
 * Valida o formulário do editor: day0…day6 (id do modelo ou vazio) e mode.
 * @returns {{ value: { weekTemplate, weekMode } } | { errors }}
 */
export function parseWeekForm(form, state) {
  const errors = {};
  const weekTemplate = Array.from({ length: 7 }, (_, i) => {
    const id = String(form[`day${i}`] ?? '');
    if (!id) return null;
    if (!getPlan(state, id)) errors[`day${i}`] = 'Escolha um treino da lista ou "Livre".';
    return id;
  });
  const mode = String(form.mode ?? 'fixed');
  if (!WEEK_MODES.includes(mode)) errors.mode = 'Escolha como os treinos se distribuem.';
  if (Object.keys(errors).length) return { errors };
  return { value: { weekTemplate, weekMode: mode } };
}

export function setWeek(state, { weekTemplate, weekMode: mode }) {
  return { ...state, weekTemplate: [...weekTemplate], weekMode: mode };
}

/** "seg A · qua B · sex A" (rótulos atuais; dias livres de fora). */
export function templateText(state, template = cleanTemplate(state)) {
  return template
    .map((id, i) => (id ? `${WEEKDAY_SHORT[i]} ${getPlan(state, id)?.label ?? '?'}` : null))
    .filter(Boolean)
    .join(' · ');
}

/**
 * Frase da semana padrão para mostrar ao planejar:
 *   fixo:    "Semana padrão: seg A · ter B · qui A · sex B."
 *   alternar: "Semana padrão: seg, qua e sex, alternando A e B (continua de onde parou)."
 */
export function templateSentence(state) {
  const days = trainingDays(state);
  if (!days.length) return 'A semana padrão não tem dias de treino.';
  if (weekMode(state) === 'rotate') {
    const labels = listPlans(state).map((p) => p.label);
    return `Semana padrão: ${listText(days.map((i) => WEEKDAY_SHORT[i]))}, alternando ${listText(labels)} (continua de onde parou).`;
  }
  return `Semana padrão: ${templateText(state)}.`;
}

/** "a", "a e b", "a, b e c". */
export function listText(items) {
  return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} e ${items.at(-1)}`;
}
