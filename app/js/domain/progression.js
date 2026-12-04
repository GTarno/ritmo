// Indicador de progressão de carga. Funções puras.
//
// Regra: o exercício está "pronto para subir carga" quando, nas 2 últimas
// sessões concluídas em que foi feito, chegou ao topo da faixa de repetições
// (ex.: 12 em "8–12") em todas as séries, com a mesma carga.
// - Registro por série: todas as séries planejadas feitas, cada uma com reps
//   no topo ou acima e a mesma carga.
// - Carga única: vale a marcação "atingi o topo" (hitTop) com a carga preenchida.
// O app só aponta; a carga nunca muda sozinha.

export const SESSIONS_NEEDED = 2;

/**
 * Interpreta a faixa de repetições (ou tempo) escrita no modelo.
 *   "8–12", "8-12", "8 — 12", "8 a 12", "8 até 12" → { min: 8, max: 12, unit: 'reps' }
 *   "15–20 s", "30 s", "30seg", "1 min"            → unidade 's' (minutos viram segundos)
 *   "10", "10 reps", "10x"                          → { min: 10, max: 10 }
 * Texto sem número (ex.: "até a falha") → null.
 * @returns {{ min: number, max: number, unit: 'reps' | 's' } | null}
 */
export function parseRepRange(text) {
  const raw = String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(',', '.');
  if (!raw) return null;
  const match = raw.match(/^(\d+(?:\.\d+)?)\s*(?:(?:[-–—]|a|até|ate|to)\s*(\d+(?:\.\d+)?))?\s*([\p{L}.]*)$/u);
  if (!match) return null;
  let min = Number(match[1]);
  let max = match[2] !== undefined ? Number(match[2]) : min;
  const suffix = match[3].replace(/\.$/, '');
  let unit = 'reps';
  if (['s', 'seg', 'segs', 'segundo', 'segundos', 'sec'].includes(suffix)) unit = 's';
  else if (['min', 'mins', 'minuto', 'minutos'].includes(suffix)) {
    unit = 's';
    min *= 60;
    max *= 60;
  } else if (!['', 'reps', 'rep', 'repetições', 'repetiçoes', 'repeticoes', 'x'].includes(suffix)) return null;
  if (max < min) [min, max] = [max, min];
  return { min, max, unit };
}

const hasValue = (v) => v !== null && v !== undefined;

/**
 * O exercício chegou ao topo da faixa nesta sessão?
 * @returns {{ hit: boolean, load: number | null }}  load: a carga usada (igual em todas as séries)
 */
export function sessionHitTop(ex) {
  const miss = { hit: false, load: null };
  if (!ex?.checked) return miss;
  if (ex.detailed) {
    const range = parseRepRange(ex.reps);
    if (!range) return miss;
    const done = (ex.series ?? []).filter((s) => hasValue(s.load) || hasValue(s.reps));
    const planned = Math.max(1, Number(ex.sets) || 1);
    if (done.length < planned) return miss;
    const load = done[0].load;
    const allTop = done.every((s) => hasValue(s.load) && s.load === load && hasValue(s.reps) && s.reps >= range.max);
    return allTop ? { hit: true, load } : miss;
  }
  return ex.hitTop && hasValue(ex.load) ? { hit: true, load: ex.load } : miss;
}

/**
 * Situação de progressão de um exercício.
 * @param {object} state
 * @param {string} exerciseId
 * @param {{ before?: string, currentLoad?: number | null }} [o]
 *   before: só considera sessões antes desta data (ex.: a sessão em andamento)
 *   currentLoad: carga planejada hoje; se já é maior que a usada, a subida já aconteceu
 * @returns {{ ready: boolean, load: number | null, dates: string[], reason: 'ready' | 'insufficient' | 'not-top' | 'different-loads' | 'already-raised' }}
 */
export function progressionStatus(state, exerciseId, { before = null, currentLoad = null } = {}) {
  const recent = Object.values(state.sessions ?? {})
    .filter((s) => s.done && Array.isArray(s.exercises) && (!before || s.date < before))
    .map((s) => ({ date: s.date, ex: s.exercises.find((e) => e.id === exerciseId) }))
    .filter(({ ex }) => ex?.checked)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, SESSIONS_NEEDED);
  const dates = recent.map((r) => r.date);
  if (recent.length < SESSIONS_NEEDED) return { ready: false, load: null, dates, reason: 'insufficient' };

  const results = recent.map(({ ex }) => sessionHitTop(ex));
  if (!results.every((r) => r.hit)) return { ready: false, load: null, dates, reason: 'not-top' };
  const load = results[0].load;
  if (!results.every((r) => r.load === load)) return { ready: false, load: null, dates, reason: 'different-loads' };
  if (hasValue(currentLoad) && currentLoad > load) return { ready: false, load, dates, reason: 'already-raised' };
  return { ready: true, load, dates, reason: 'ready' };
}
