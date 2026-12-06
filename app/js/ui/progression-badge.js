// Selo "Pronta para subir carga": só aponta; a carga nunca muda sozinha.
import { h, icon, ICONS } from './dom.js';
import { formatNumber } from '../domain/plans.js';
import { formatShort } from '../dates.js';

/** Texto que explica o selo: "Topo da faixa nas 2 últimas sessões (20/11 e 17/11) com 12 kg." */
export function progressionReason(status) {
  const dates = status.dates.map(formatShort).join(' e ');
  return `Topo da faixa nas ${status.dates.length} últimas sessões (${dates}) com ${formatNumber(status.load)} kg.`;
}

/** Selo com o motivo ao lado. `id` permite ligar o selo a um controle (aria-describedby). */
export function progressionBadge(status, { id } = {}) {
  if (!status?.ready) return null;
  return h(
    'p',
    { class: 'ready-badge', id },
    h('span', { class: 'ready-tag' }, icon(ICONS.cima, { size: 16 }), 'Pronta para subir carga'),
    h('span', { class: 'ready-reason' }, progressionReason(status)),
  );
}
