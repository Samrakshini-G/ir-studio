import { el } from '../utils/dom.js';
import { createTacTable, createTacListing } from './TacTable.js';

const QUAD_COLUMNS = { index: 'Index', op: 'Operator', arg1: 'Argument 1', arg2: 'Argument 2', result: 'Result' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Quadruple table: Index | Operator | Argument 1 | Argument 2 | Result (hover a row to see its TAC source). */
export function createQuadrupleTable(quadruples) {
  return createTacTable(quadruples, {
    columns: QUAD_COLUMNS,
    caption: 'Quadruples: operator, argument 1, argument 2, result',
    label: 'Quadruple table',
    tooltip: 'tacText',
  });
}

/** Full contents of the Quadruples tab: table, then the TAC it was generated from, side by side in one view. */
export function createQuadrupleView({ quads, tac, onViewDiagnostics, onViewTac }) {
  const view = el('div', { class: 'tac-view' });

  if (quads.skipped) {
    view.append(el('div', { class: 'notice notice--error', role: 'alert' },
      el('span', { text: quads.reason }),
      el('button', { class: 'btn btn--ghost btn--small', type: 'button', onClick: quads.reason.includes('problem') ? onViewTac : onViewDiagnostics },
        quads.reason.includes('problem') ? 'View TAC' : 'View diagnostics')));
    return view;
  }

  if (quads.errors.length) {
    view.append(el('div', { class: 'notice notice--error tac-errors', role: 'alert' },
      el('strong', { text: `${plural(quads.errors.length, 'problem')} while generating quadruples` }),
      el('ul', {}, quads.errors.map((e) => el('li', {},
        e.tacIndex != null ? el('span', { class: 'tac-errors__loc', text: `Instruction ${e.tacIndex}: ` }) : null,
        e.message)))));
  }
  if (quads.warnings.length) {
    view.append(el('div', { class: 'notice notice--info tac-errors', role: 'status' },
      el('strong', { text: plural(quads.warnings.length, 'warning') }),
      el('ul', {}, quads.warnings.map((w) => el('li', { text: w.message })))));
  }

  if (!quads.quadruples.length) {
    if (!quads.errors.length) {
      view.append(el('div', { class: 'empty empty--compact' },
        el('p', { class: 'empty__title', text: 'No quadruples generated' }),
        el('p', { class: 'empty__text', text: 'The three-address code is empty, so there is nothing to convert.' })));
    }
    return view;
  }

  const s = quads.summary;
  view.append(
    el('p', { class: 'token-summary' },
      el('strong', { text: plural(s.quadrupleCount, 'quadruple') }),
      ` from ${plural(s.tacInstructionCount, 'TAC instruction')} · ${plural(s.temporaryCount, 'temporary variable')} · ${plural(s.labelCount, 'label')} · an empty field is shown as —`),
    createQuadrupleTable(quads.quadruples),
    el('h3', { class: 'tac-heading', text: 'Source three-address code (same numbering)' }),
    createTacListing(tac.instructions));
  return view;
}
