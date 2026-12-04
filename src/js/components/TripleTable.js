import { el } from '../utils/dom.js';
import { createTacListing, operandCell } from './TacTable.js';

const TRIPLE_COLUMNS = { index: 'Index', op: 'Operator', arg1: 'Argument 1', arg2: 'Argument 2' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Triples table: Index | Operator | Argument 1 | Argument 2 (hover a row to see its TAC source). */
export function createTripleTable(triples) {
  const head = el('tr', {},
    el('th', { scope: 'col', class: 'num', text: TRIPLE_COLUMNS.index }),
    el('th', { scope: 'col', text: TRIPLE_COLUMNS.op }),
    el('th', { scope: 'col', text: TRIPLE_COLUMNS.arg1 }),
    el('th', { scope: 'col', text: TRIPLE_COLUMNS.arg2 }));

  const body = el('tbody');
  for (const t of triples) {
    body.append(el('tr', { class: `tac-row tac-row--${t.kind}`, title: t.tacText || t.text },
      el('td', { class: 'num', text: String(t.index) }),
      el('td', {}, el('span', { class: 'tac-op', text: t.op })),
      operandCell(t.arg1),
      operandCell(t.arg2)));
  }

  return el('div', { class: 'token-table-wrap tac-table-wrap', role: 'region', 'aria-label': 'Triples table', tabindex: '0' },
    el('table', { class: 'token-table tac-table' },
      el('caption', { class: 'sr-only', text: 'Triples: operator, argument 1, argument 2 with positional references' }),
      el('thead', {}, head), body));
}

/** Full contents of the Triples tab: table, then the TAC it was generated from beneath. */
export function createTripleView({ triples, tac, onViewDiagnostics, onViewTac }) {
  const view = el('div', { class: 'tac-view' });

  if (triples.skipped) {
    view.append(el('div', { class: 'notice notice--error', role: 'alert' },
      el('span', { text: triples.reason }),
      el('button', { class: 'btn btn--ghost btn--small', type: 'button', onClick: triples.reason.includes('problem') ? onViewTac : onViewDiagnostics },
        triples.reason.includes('problem') ? 'View TAC' : 'View diagnostics')));
    return view;
  }

  if (triples.errors.length) {
    view.append(el('div', { class: 'notice notice--error tac-errors', role: 'alert' },
      el('strong', { text: `${plural(triples.errors.length, 'problem')} while generating triples` }),
      el('ul', {}, triples.errors.map((e) => el('li', {},
        e.tacIndex != null ? el('span', { class: 'tac-errors__loc', text: `Instruction ${e.tacIndex}: ` }) : null,
        e.message)))));
  }
  if (triples.warnings.length) {
    view.append(el('div', { class: 'notice notice--info tac-errors', role: 'status' },
      el('strong', { text: plural(triples.warnings.length, 'warning') }),
      el('ul', {}, triples.warnings.map((w) => el('li', { text: w.message })))));
  }

  if (!triples.triples.length) {
    if (!triples.errors.length) {
      view.append(el('div', { class: 'empty empty--compact' },
        el('p', { class: 'empty__title', text: 'No triples generated' }),
        el('p', { class: 'empty__text', text: 'The three-address code is empty, so there is nothing to convert.' })));
    }
    return view;
  }

  const s = triples.summary;
  view.append(
    el('p', { class: 'token-summary' },
      el('strong', { text: plural(s.tripleCount, 'triple') }),
      ` from ${plural(s.tacInstructionCount, 'TAC instruction')} · ${plural(s.temporaryCount, 'positional temporary reference')} · ${plural(s.labelCount, 'label')} · an empty field is shown as —`),
    createTripleTable(triples.triples),
    el('h3', { class: 'tac-heading', text: 'Source three-address code' }),
    createTacListing(tac.instructions));
  return view;
}
