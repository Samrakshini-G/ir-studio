import { el } from '../utils/dom.js';

const LOGO = `<svg width="20" height="20" viewBox="0 0 32 32" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 11l-4 5 4 5M22 11l4 5-4 5M18 9l-4 14"/></svg>`;

export function createSidebar({ modules, currentModuleId = 1, onNavigate }) {
  const itemLinks = new Map();

  const items = modules.map((m) => {
    const isInteractive = m.status === 'active';
    const isCurrent = m.id === currentModuleId;
    const body = el('span', { class: 'nav__body' },
      el('span', { class: 'nav__title', text: `Module ${m.id}: ${m.title}` }),
      el('span', { class: 'nav__summary', text: m.summary }),
      el('span', { class: 'nav__badge-row' },
        el('span', { class: `badge ${isInteractive ? 'badge--active' : 'badge--upcoming'}`, text: isInteractive ? 'Active' : 'Upcoming · not implemented' })));
    const num = el('span', { class: 'nav__num', 'aria-hidden': 'true', text: String(m.id) });

    let item;
    if (isInteractive) {
      item = el('a', {
        class: `nav__item ${isCurrent ? 'nav__item--active' : ''}`.trim(),
        href: `#module-${m.id}`,
        'aria-current': isCurrent ? 'page' : null,
        onClick: (e) => {
          e.preventDefault();
          onNavigate?.(m);
        },
      }, num, body);
      itemLinks.set(m.id, item);
    } else {
      item = el('div', { class: 'nav__item nav__item--upcoming', 'aria-disabled': 'true' }, num, body);
    }
    return el('li', {}, item);
  });

  const setActive = (id) => {
    for (const [mId, link] of itemLinks) {
      const active = mId === id;
      link.classList.toggle('nav__item--active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  };

  const list = [
    el('div', { class: 'brand' },
      el('div', { class: 'brand__logo', html: LOGO }),
      el('div', {}, el('div', { class: 'brand__name', text: 'IR Studio' }), el('div', { class: 'brand__tag', text: 'Compiler IR Analyzer' }))),
    el('nav', { 'aria-label': 'Modules' },
      el('p', { class: 'nav__label', text: 'Modules' }),
      el('ol', { class: 'nav__list' }, items)),
    el('div', { class: 'sidebar__footer', text: 'Quadruple · Triple · Indirect Triple visualization' }),
  ];
  list.setActive = setActive;
  return list;
}
