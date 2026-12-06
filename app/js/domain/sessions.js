// Regras das sessões de treino. Funções puras: recebem o estado e devolvem um novo.
//
// Uma sessão por data, em state.sessions[data]. Três situações:
//   planejada    { date, type, done: false }                      — só agendada
//   em andamento { ..., exercises, cardio, cardioDone, notes }      — aberta, done: false
//   concluída    { ..., done: true }                               — conta na frequência
//
// Ao abrir, a sessão copia o modelo vigente. Depois disso, editar o modelo não
// muda a sessão, e editar a sessão não muda o modelo.
//
// Cada exercício da sessão (schemaVersion 3):
//   { id, name, sets, reps, rest, plannedLoad, checked,
//     detailed: boolean,                       — registro por série ou carga única
//     series: [{ load, reps, rir }],           — o que foi feito (load em kg; reps e rir opcionais)
//     load,                                    — maior carga das séries (gráficos e "última carga")
//     hitTop }                                 — carga única: marcou "todas as séries no topo da faixa"
// No modo simples, `series` tem no máximo uma série, só com a carga.
import { parseDecimal, parseInteger, formatNumber } from './plans.js';
import { getPlan, listPlans } from './models.js';
import { weekPlanFor } from './week.js';
import { isValidDate, weekdayIndex } from '../dates.js';

export const NOTES_MAX = 1000;
export const CARDIO_MAX = 200;
export const LOAD_MAX = 1000;
export const REPS_MAX = 100;
export const RIR_MAX = 10;
export const SERIES_MAX = 20;

export class SessionError extends Error {}

export function getSession(state, date) {
  return state.sessions[date] ?? null;
}

/** 'none' | 'planned' | 'in-progress' | 'done' */
export function sessionStatus(session) {
  if (!session) return 'none';
  if (session.done) return 'done';
  if (Array.isArray(session.exercises)) return 'in-progress';
  return 'planned';
}

export const isStarted = (session) => Array.isArray(session?.exercises);

/** Hoje e datas passadas permitem registrar; datas futuras só agendar. */
export function canRegister(date, today) {
  return date <= today;
}

/**
 * Modelo sugerido para a data: o já planejado, senão o da semana padrão
 * (no modo "alternar", o da vez), senão o primeiro da lista.
 */
export function suggestedType(state, date) {
  const planned = state.sessions[date]?.type;
  if (getPlan(state, planned)) return planned;
  const fromWeek = weekPlanFor(state, date)[weekdayIndex(date)];
  return fromWeek ?? listPlans(state)[0]?.id;
}

function assertDate(date) {
  if (!isValidDate(date)) throw new SessionError(`Data inválida: ${date}`);
}

function assertType(state, type) {
  if (!getPlan(state, type)) throw new SessionError(`Modelo inválido: ${type}`);
}

function withSession(state, date, session) {
  const sessions = { ...state.sessions };
  if (session) sessions[date] = session;
  else delete sessions[date];
  return { ...state, sessions };
}

/**
 * Agenda (ou troca o modelo de) uma sessão ainda não iniciada.
 * Sessões em andamento ou concluídas não podem trocar de modelo.
 */
export function scheduleSession(state, date, type) {
  assertDate(date);
  assertType(state, type);
  const current = getSession(state, date);
  if (isStarted(current)) throw new SessionError('A sessão já foi iniciada; o modelo não pode ser trocado.');
  return withSession(state, date, { date, type, done: false });
}

/**
 * Cópia do modelo para a sessão. Guarda também rótulo e nome do modelo, para a
 * sessão continuar legível se o modelo for renomeado ou removido depois.
 */
function copyPlan(plan) {
  return {
    planLabel: plan.label,
    planName: plan.name,
    exercises: plan.exercises.map((ex) => ({
      id: ex.id,
      name: ex.name,
      sets: ex.sets,
      reps: ex.reps,
      rest: ex.rest ?? null,
      plannedLoad: ex.load ?? null,
      load: ex.load ?? null,
      detailed: false,
      series: hasLoad(ex.load) ? [{ load: ex.load, reps: null, rir: null }] : [],
      hitTop: false,
      checked: false,
    })),
    cardio: plan.cardio ?? '',
    cardioDone: false,
    notes: '',
  };
}

/**
 * Abre a sessão da data para registrar o treino, copiando o modelo vigente.
 * Se já estiver aberta, devolve o estado sem mudança.
 */
export function openSession(state, date, type, today) {
  assertDate(date);
  if (!canRegister(date, today)) throw new SessionError('Datas futuras só podem ser agendadas.');
  const current = getSession(state, date);
  if (isStarted(current)) return { state, session: current, opened: false };

  const chosen = type ?? suggestedType(state, date);
  assertType(state, chosen);
  const session = { date, type: chosen, done: false, ...copyPlan(getPlan(state, chosen)) };
  return { state: withSession(state, date, session), session, opened: true };
}

const hasLoad = (v) => v !== null && v !== undefined;

/** Maior carga preenchida entre as séries (zero vale), ou null. */
export function topLoad(series) {
  const loads = (series ?? []).map((s) => s.load).filter(hasLoad);
  return loads.length ? Math.max(...loads) : null;
}

/**
 * Séries iniciais ao passar para o registro por série: uma por série
 * planejada (ao menos uma), com a carga que já estava preenchida.
 */
export function defaultSeries(exercise, load = exercise.load) {
  const count = Math.min(SERIES_MAX, Math.max(1, Number(exercise.sets) || 1));
  return Array.from({ length: count }, () => ({ load: hasLoad(load) ? load : null, reps: null, rir: null }));
}

/** true se alguma série tem repetições ou esforço preenchidos (perdidos ao voltar para carga única). */
export const hasSeriesDetail = (series) => (series ?? []).some((s) => hasLoad(s.reps) || hasLoad(s.rir));

/** "12 kg × 10 · 12 kg × 9 (RIR 1)" — séries sem nada preenchido ficam de fora. */
export function seriesSummary(series) {
  return (series ?? [])
    .filter((s) => hasLoad(s.load) || hasLoad(s.reps) || hasLoad(s.rir))
    .map((s) => {
      const load = hasLoad(s.load) ? `${formatNumber(s.load)} kg` : 'sem carga';
      const reps = hasLoad(s.reps) ? ` × ${s.reps}` : '';
      const rir = hasLoad(s.rir) ? ` (RIR ${s.rir})` : '';
      return `${load}${reps}${rir}`;
    })
    .join(' · ');
}

const LOAD_ERROR = 'Use um número em kg (ex.: 12,5) ou deixe em branco.';

function parseLoad(text) {
  const parsed = parseDecimal(text);
  return { value: Number.isNaN(parsed) ? null : parsed, ok: !Number.isNaN(parsed) && !(parsed !== null && parsed > LOAD_MAX) };
}

function parseBounded(text, max) {
  const parsed = parseInteger(text);
  return { value: Number.isNaN(parsed) ? null : parsed, ok: !Number.isNaN(parsed) && !(parsed !== null && parsed > max) };
}

/**
 * Converte e valida o que foi preenchido na tela da sessão.
 * Cada exercício vem no modo simples ({ load }) ou por série ({ detailed: true, series: [{ load, reps, rir }] }), tudo em texto.
 * @param {{ exercises: Array<{ id, checked, load?: string, hitTop?: boolean, detailed?: boolean, series?: Array<{ load, reps, rir }> }>, cardioDone, cardio, notes }} form
 * @returns {{ value } | { errors: Record<string, string> }}
 *   erros por id de exercício (modo simples) ou por `id:série:campo` (ex.: "a-supino:0:reps")
 */
export function parseSessionForm(form) {
  const errors = {};
  const exercises = form.exercises.map(({ id, checked, load, hitTop = false, detailed = false, series = [] }) => {
    if (!detailed) {
      const parsed = parseLoad(load);
      if (!parsed.ok) errors[id] = LOAD_ERROR;
      return {
        id,
        checked: Boolean(checked),
        detailed: false,
        series: hasLoad(parsed.value) ? [{ load: parsed.value, reps: null, rir: null }] : [],
        load: parsed.value,
        hitTop: Boolean(hitTop),
      };
    }
    const parsedSeries = series.slice(0, SERIES_MAX).map((row, i) => {
      const l = parseLoad(row.load);
      const r = parseBounded(row.reps, REPS_MAX);
      const e = parseBounded(row.rir, RIR_MAX);
      if (!l.ok) errors[`${id}:${i}:load`] = 'Carga: use um número em kg (ex.: 12,5).';
      if (!r.ok) errors[`${id}:${i}:reps`] = `Repetições: use um número inteiro até ${REPS_MAX}.`;
      if (!e.ok) errors[`${id}:${i}:rir`] = `RIR: use um número inteiro de 0 a ${RIR_MAX}.`;
      return { load: l.value, reps: r.value, rir: e.value };
    });
    return { id, checked: Boolean(checked), detailed: true, series: parsedSeries, load: topLoad(parsedSeries), hitTop: false };
  });
  if (Object.keys(errors).length) return { errors };
  return {
    value: {
      exercises,
      cardioDone: Boolean(form.cardioDone),
      cardio: String(form.cardio ?? '').trim().slice(0, CARDIO_MAX),
      notes: String(form.notes ?? '').trim().slice(0, NOTES_MAX),
    },
  };
}

/** Uma sessão pode contar como feita se tem ao menos um exercício marcado ou cardio. */
export function hasActivity(session) {
  return Boolean(session.cardioDone) || session.exercises.some((e) => e.checked);
}

/**
 * Aplica os dados preenchidos (já validados por parseSessionForm) numa sessão aberta.
 * Uma sessão concluída continua concluída e não pode ficar sem atividade.
 */
export function updateSession(state, date, values) {
  const current = getSession(state, date);
  if (!isStarted(current)) throw new SessionError('A sessão ainda não foi aberta.');
  const byId = new Map(values.exercises.map((e) => [e.id, e]));
  const session = {
    ...current,
    exercises: current.exercises.map((ex) => {
      const v = byId.get(ex.id);
      return v ? { ...ex, checked: v.checked, detailed: v.detailed, series: v.series, load: v.load, hitTop: v.hitTop } : ex;
    }),
    cardioDone: values.cardioDone,
    cardio: values.cardio,
    notes: values.notes,
  };
  if (session.done && !hasActivity(session)) {
    throw new SessionError('Uma sessão concluída precisa de ao menos um exercício marcado ou do cardio.');
  }
  return withSession(state, date, session);
}

/** Conclui a sessão. Exige ao menos um exercício marcado ou cardio feito. */
export function completeSession(state, date, values) {
  const updated = values ? updateSession(state, date, values) : state;
  const session = getSession(updated, date);
  if (!isStarted(session)) throw new SessionError('A sessão ainda não foi aberta.');
  if (!hasActivity(session)) {
    throw new SessionError('Marque ao menos um exercício ou o cardio para concluir.');
  }
  return withSession(updated, date, { ...session, done: true });
}

/** Volta uma sessão concluída para "em andamento" (sai da frequência até concluir de novo). */
export function reopenSession(state, date) {
  const session = getSession(state, date);
  if (!session?.done) return state;
  return withSession(state, date, { ...session, done: false });
}

export function removeSession(state, date) {
  if (!getSession(state, date)) return state;
  return withSession(state, date, null);
}

/**
 * Última carga registrada para o exercício antes da data: só exercícios
 * marcados, em sessões concluídas, com carga preenchida (zero vale).
 * @returns {{ date: string, load: number } | null}
 */
export function lastLoad(state, exerciseId, beforeDate) {
  let best = null;
  for (const session of Object.values(state.sessions)) {
    if (!session.done || session.date >= beforeDate || !Array.isArray(session.exercises)) continue;
    const ex = session.exercises.find((e) => e.id === exerciseId);
    if (!ex?.checked || ex.load === null || ex.load === undefined) continue;
    if (!best || session.date > best.date) best = { date: session.date, load: ex.load };
  }
  return best;
}

/** Quantos exercícios foram marcados: "3 de 5". */
export function progressLabel(session) {
  const done = session.exercises.filter((e) => e.checked).length;
  return `${done} de ${session.exercises.length}`;
}
