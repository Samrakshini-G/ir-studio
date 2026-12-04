import { el } from '../utils/dom.js';

const CATEGORIES = [
  { id: 'keyword', label: 'Keywords' },
  { id: 'identifier', label: 'Identifiers' },
  { id: 'literal', label: 'Literals' },
  { id: 'operator', label: 'Operators' },
  { id: 'delimiter', label: 'Delimiters' },
];

/** 'INTEGER_LITERAL' -> 'Integer Literal' */
export const typeLabel = (type) => type.split('_').map((w) => w[0] + w.slice(1).toLowerCase()).join(' ');

/** Token table: Token Number | Token Type | Lexeme | Line | Column */
export function createTokenTable(tokens) {
  const head = el('tr', {},
    el('th', { scope: 'col', class: 'num', text: 'Token Number' }),
    el('th', { scope: 'col', text: 'Token Type' }),
    el('th', { scope: 'col', text: 'Lexeme' }),
    el('th', { scope: 'col', class: 'num', text: 'Line' }),
    el('th', { scope: 'col', class: 'num', text: 'Column' }));

  const body = el('tbody');
  const rows = document.createDocumentFragment();
  for (const t of tokens) {
    rows.append(el('tr', { class: `tok-${t.category}` },
      el('td', { class: 'num', text: String(t.number) }),
      el('td', {}, el('span', { class: 'tok-badge', text: typeLabel(t.type) })),
      el('td', {}, el('code', { class: 'lexeme', text: t.lexeme })),
      el('td', { class: 'num', text: String(t.line) }),
      el('td', { class: 'num', text: String(t.column) })));
  }
  body.append(rows);

  return el('div', { class: 'token-table-wrap', role: 'region', 'aria-label': 'Token table', tabindex: '0' },
    el('table', { class: 'token-table' },
      el('caption', { class: 'sr-only', text: 'Tokens produced by lexical analysis' }),
      el('thead', {}, head), body));
}

/** Category legend with live counts; it doubles as the colour key for the table. */
export function createTokenLegend(tokens) {
  const counts = {};
  for (const t of tokens) counts[t.category] = (counts[t.category] || 0) + 1;
  return el('ul', { class: 'legend', 'aria-label': 'Token categories' },
    CATEGORIES.map((c) => el('li', { class: `legend__item tok-${c.id}` },
      c.label, el('span', { class: 'legend__count', text: String(counts[c.id] || 0) }))));
}

function emptyMessage(title, text) {
  return el('div', { class: 'empty empty--compact' },
    el('p', { class: 'empty__title', text: title }),
    el('p', { class: 'empty__text', text }));
}

/** Full contents of the Tokens tab for one lexer result. */
export function createTokensView({ result, onViewDiagnostics }) {
  const { tokens, errors, summary } = result;
  const view = el('div', { class: 'token-view' });

  if (errors.length) {
    view.append(el('div', { class: 'notice notice--error', role: 'alert' },
      el('span', { text: `${errors.length} lexical ${errors.length === 1 ? 'error' : 'errors'} found. Only recognized tokens are listed below.` }),
      el('button', { class: 'btn btn--ghost btn--small', type: 'button', onClick: onViewDiagnostics }, 'View diagnostics')));
  }

  if (!tokens.length) {
    view.append(emptyMessage(
      errors.length ? 'No valid tokens recognized' : 'No tokens found',
      errors.length ? 'Fix the errors listed in Diagnostics and analyze again.' : 'The source contains only whitespace or comments.'));
    return view;
  }

  view.append(
    el('p', { class: 'token-summary' },
      el('strong', { text: `${tokens.length} ${tokens.length === 1 ? 'token' : 'tokens'}` }),
      ` across ${summary.lineCount} ${summary.lineCount === 1 ? 'line' : 'lines'}`),
    createTokenLegend(tokens),
    createTokenTable(tokens));
  return view;
}
