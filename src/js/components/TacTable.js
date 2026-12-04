import { el } from '../utils/dom.js';

const DASH = '—';
const TEMP_RE = /^t\d+$/;
const LABEL_RE = /^L\d+$/;
const POS_REF_RE = /^\(\d+\)$/;

/** One operand cell: temporaries, labels and positional references get their own colour, empty slots show a dash. */
export function operandCell(value, className = '') {
  if (value == null || value === '') return el('td', { class: `tac-empty ${className}`.trim(), text: DASH, 'aria-label': 'none' });
  const kind = TEMP_RE.test(value) ? 'tac-temp' : (LABEL_RE.test(value) ? 'tac-label' : (POS_REF_RE.test(value) ? 'tac-ref' : ''));
  return el('td', { class: className }, el('code', { class: `tac-operand ${kind}`.trim(), text: value }));
}

const TAC_COLUMNS = { index: 'No.', op: 'Operation', arg1: 'Arg 1', arg2: 'Arg 2', result: 'Result' };

/**
 * Instruction table: No. | Operation | Arg 1 | Arg 2 | Result.
 * Also used by the Quadruples tab, which passes its own headings and the row tooltip field.
 */
export function createTacTable(instructions, { columns = TAC_COLUMNS, caption = 'Three-address code instructions', label = 'Three-address code table', tooltip = 'text' } = {}) {
  const head = el('tr', {},
    el('th', { scope: 'col', class: 'num', text: columns.index }),
    el('th', { scope: 'col', text: columns.op }),
    el('th', { scope: 'col', text: columns.arg1 }),
    el('th', { scope: 'col', text: columns.arg2 }),
    el('th', { scope: 'col', text: columns.result }));

  const body = el('tbody');
  for (const ins of instructions) {
    body.append(el('tr', { class: `tac-row tac-row--${ins.kind}`, title: ins[tooltip] || ins.text },
      el('td', { class: 'num', text: String(ins.index) }),
      el('td', {}, el('span', { class: 'tac-op', text: ins.op })),
      operandCell(ins.arg1),
      operandCell(ins.arg2),
      operandCell(ins.result)));
  }

  return el('div', { class: 'token-table-wrap tac-table-wrap', role: 'region', 'aria-label': label, tabindex: '0' },
    el('table', { class: 'token-table tac-table' },
      el('caption', { class: 'sr-only', text: caption }),
      el('thead', {}, head), body));
}

/** Readable listing: labels flush left, instructions indented (what a textbook would print). */
export function createTacListing(instructions) {
  const lines = instructions.map((ins) => el('div', { class: `tac-line tac-line--${ins.kind}` },
    el('span', { class: 'tac-line__no', text: String(ins.index).padStart(2, ' ') }),
    el('span', { class: 'tac-line__text', text: ins.text })));
  return el('div', { class: 'tac-listing', role: 'region', 'aria-label': 'Three-address code listing', tabindex: '0' }, lines);
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Full contents of the TAC tab for one `tac` result from the API. */
export function createTacView({ tac, onViewDiagnostics }) {
  const view = el('div', { class: 'tac-view' });

  if (tac.skipped) {
    view.append(el('div', { class: 'notice notice--error', role: 'alert' },
      el('span', { text: tac.reason }),
      onViewDiagnostics ? el('button', { class: 'btn btn--ghost btn--small', type: 'button', onClick: onViewDiagnostics }, 'View diagnostics') : null));
    return view;
  }

  for (const note of tac.notes || []) view.append(el('div', { class: 'notice notice--info', role: 'status', text: note }));

  if (tac.errors.length) {
    view.append(el('div', { class: 'notice notice--error tac-errors', role: 'alert' },
      el('strong', { text: `${plural(tac.errors.length, 'problem')} while generating three-address code` }),
      el('ul', {}, tac.errors.map((e) => el('li', {},
        e.line != null ? el('span', { class: 'tac-errors__loc', text: `Line ${e.line}, col ${e.column} ` }) : null,
        e.message)))));
  }

  if (!tac.instructions.length) {
    if (!tac.errors.length) {
      view.append(el('div', { class: 'empty empty--compact' },
        el('p', { class: 'empty__title', text: 'No instructions generated' }),
        el('p', { class: 'empty__text', text: 'The program has no executable statements (declarations without initializers produce no code).' })));
    }
    return view;
  }

  const s = tac.summary;
  view.append(
    el('p', { class: 'token-summary' },
      el('strong', { text: plural(s.instructionCount, 'instruction') }),
      ` · ${plural(s.temporaryCount, 'temporary variable')} · ${plural(s.labelCount, 'label')}`),
    createTacTable(tac.instructions),
    el('h3', { class: 'tac-heading', text: 'Listing' }),
    createTacListing(tac.instructions));
  return view;
}
