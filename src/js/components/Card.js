import { el } from '../utils/dom.js';

/** Generic titled panel with optional header actions. */
export function createCard({ title, subtitle, actions = [], children = [], area, id }) {
  const headingId = id ? `${id}-title` : undefined;
  const header = el('div', { class: 'card__header' },
    el('div', { class: 'card__heading' },
      el('h2', { class: 'card__title', id: headingId, text: title }),
      subtitle ? el('p', { class: 'card__subtitle', text: subtitle }) : null),
    actions.length ? el('div', { class: 'card__actions' }, actions) : null);
  return el('section', { class: 'card', id, 'data-area': area, 'aria-labelledby': headingId }, header, children);
}
