import { el } from '../utils/dom.js';
import { createTripleTable } from './TripleTable.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Pointer Table: Pointer Index | Triple Reference */
export function createPointerTable(pointers) {
  const head = el('tr', {},
    el('th', { scope: 'col', class: 'num', text: 'Pointer Index' }),
    el('th', { scope: 'col', text: 'Triple Reference' }),
    el('th', { scope: 'col', text: 'Operation Preview' }));

  const body = el('tbody');
  for (const p of pointers) {
    body.append(el('tr', { class: 'tac-row', title: `Pointer [${p.index}] -> Triple ${p.tripleRef}: ${p.tripleText}` },
      el('td', { class: 'num', text: String(p.index) }),
      el('td', {}, el('code', { class: 'tac-operand tac-ref', text: p.tripleRef })),
      el('td', {}, el('code', { class: 'tac-operand', text: p.tripleText }))));
  }

  return el('div', { class: 'token-table-wrap tac-table-wrap pointer-table-wrap', role: 'region', 'aria-label': 'Pointer table', tabindex: '0' },
    el('table', { class: 'token-table tac-table pointer-table' },
      el('caption', { class: 'sr-only', text: 'Indirect Triples Pointer Table' }),
      el('thead', {}, head), body));
}

/** Full contents of the Indirect Triples tab: Pointer Table + Referenced Triples Table side-by-side. */
export function createIndirectTripleView({ indirectTriples, triples, onViewDiagnostics, onViewTriples }) {
  const view = el('div', { class: 'tac-view' });

  if (indirectTriples.skipped) {
    view.append(el('div', { class: 'notice notice--error', role: 'alert' },
      el('span', { text: indirectTriples.reason }),
      el('button', { class: 'btn btn--ghost btn--small', type: 'button', onClick: indirectTriples.reason.includes('problem') ? onViewTriples : onViewDiagnostics },
        indirectTriples.reason.includes('problem') ? 'View Triples' : 'View diagnostics')));
    return view;
  }

  if (indirectTriples.errors.length) {
    view.append(el('div', { class: 'notice notice--error tac-errors', role: 'alert' },
      el('strong', { text: `${plural(indirectTriples.errors.length, 'problem')} in indirect triples` }),
      el('ul', {}, indirectTriples.errors.map((e) => el('li', { text: e.message })))));
  }

  if (!indirectTriples.pointers.length) {
    if (!indirectTriples.errors.length) {
      view.append(el('div', { class: 'empty empty--compact' },
        el('p', { class: 'empty__title', text: 'No indirect triples generated' }),
        el('p', { class: 'empty__text', text: 'There are no triples to reference.' })));
    }
    return view;
  }

  const s = indirectTriples.summary;
  view.append(
    el('p', { class: 'token-summary' },
      el('strong', { text: plural(s.pointerCount, 'pointer') }),
      ` referencing ${plural(s.tripleCount, 'triple')} · execution order preserved · triples shared without duplication`),
    el('div', { class: 'indirect-grid' },
      el('div', { class: 'indirect-col' },
        el('h3', { class: 'tac-heading', text: 'Pointer Table' }),
        createPointerTable(indirectTriples.pointers)),
      el('div', { class: 'indirect-col' },
        el('h3', { class: 'tac-heading', text: 'Referenced Triples Table' }),
        createTripleTable(indirectTriples.triples))));

  return view;
}
