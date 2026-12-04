import { el } from '../utils/dom.js';

const EMPTY_ICON = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>`;

function emptyState({ emptyTitle, emptyText }) {
  return el('div', { class: 'empty' },
    el('div', { class: 'empty__icon', html: EMPTY_ICON }),
    el('p', { class: 'empty__title', text: emptyTitle }),
    el('p', { class: 'empty__text', text: emptyText }));
}

/** Accessible tab set. Panels show an empty state until `setContent` supplies real output. */
export function createResultTabs({ tabs, label = 'Analysis results' }) {
  const list = el('div', { class: 'tabs__list', role: 'tablist', 'aria-label': label });
  const buttons = new Map();
  const panels = new Map();

  function select(id, { focus = false } = {}) {
    for (const [tabId, btn] of buttons) {
      const on = tabId === id;
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
      panels.get(tabId).hidden = !on;
      if (on && focus) btn.focus();
    }
  }

  const badges = new Map();

  tabs.forEach((tab) => {
    const badge = el('span', { class: 'tabs__badge', hidden: true });
    const btn = el('button', {
      class: 'tabs__tab', type: 'button', role: 'tab', id: `tab-${tab.id}`,
      'aria-controls': `panel-${tab.id}`, 'aria-selected': 'false', tabindex: '-1',
      onClick: () => select(tab.id),
    }, tab.label, badge);
    badges.set(tab.id, badge);
    const panel = el('div', { class: 'tabs__panel', role: 'tabpanel', id: `panel-${tab.id}`, 'aria-labelledby': `tab-${tab.id}`, tabindex: '0', hidden: true }, emptyState(tab));
    buttons.set(tab.id, btn);
    panels.set(tab.id, panel);
    list.append(btn);
  });

  list.addEventListener('keydown', (e) => {
    const ids = tabs.map((t) => t.id);
    const current = ids.findIndex((id) => buttons.get(id).tabIndex === 0);
    const next = { ArrowRight: (current + 1) % ids.length, ArrowLeft: (current - 1 + ids.length) % ids.length, Home: 0, End: ids.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    select(ids[next], { focus: true });
  });

  select(tabs[0].id);
  const element = el('div', { class: 'tabs' }, list, [...panels.values()]);

  return {
    element, select,
    setContent: (id, node) => panels.get(id).replaceChildren(node),
    /** Small count pill on a tab. tone: 'error' | 'ok' | undefined. Empty text hides it. */
    setBadge(id, text, tone) {
      const badge = badges.get(id);
      badge.textContent = text ?? '';
      badge.hidden = !text;
      if (tone) badge.dataset.tone = tone; else delete badge.dataset.tone;
    },
    reset() {
      tabs.forEach((t) => { panels.get(t.id).replaceChildren(emptyState(t)); this.setBadge(t.id, ''); });
    },
  };
}
