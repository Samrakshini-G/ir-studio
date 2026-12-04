import { el } from '../utils/dom.js';

const ERROR_LABELS = {
  // Lexical
  INVALID_CHARACTER: 'Invalid character',
  MALFORMED_NUMBER: 'Malformed number',
  UNTERMINATED_COMMENT: 'Unterminated comment',
  // Syntax
  SYNTAX_ERROR: 'Syntax error',
  MISSING_SEMICOLON: 'Missing semicolon',
  UNMATCHED_PARENTHESIS: 'Unmatched parenthesis',
  UNMATCHED_BRACE: 'Unmatched brace',
  MISSING_OPERAND: 'Missing operand',
  INVALID_EXPRESSION: 'Invalid expression',
  INCORRECT_STATEMENT: 'Incorrect statement',
  UNEXPECTED_TOKEN: 'Unexpected token',
  // Semantic
  UNDECLARED_VARIABLE: 'Undeclared variable',
  DUPLICATE_DECLARATION: 'Duplicate declaration',
  INVALID_REFERENCE: 'Invalid reference',
  TYPE_MISMATCH: 'Type mismatch',
  INVALID_OPERAND: 'Invalid operand',
};

/** Source line with a caret underline at the error position. */
function createExcerpt(error, sourceLines) {
  const lineIdx = (error.line || 1) - 1;
  const raw = sourceLines[lineIdx];
  if (raw === undefined) return null;
  const text = Array.from(raw.replace(/\t/g, ' '));
  const gutter = String(error.line || 1).padStart(String(sourceLines.length).length, ' ');
  const lexemeLength = error.lexeme ? Array.from(error.lexeme).length : 1;
  const col = Math.max(1, error.column || 1);
  const carets = '^'.repeat(Math.max(1, Math.min(lexemeLength, Math.max(1, text.length - col + 1))));

  return el('pre', { class: 'diag__excerpt', 'aria-hidden': 'true' },
    el('span', { class: 'diag__gutter', text: `${gutter} │ ` }), `${text.join('')}\n`,
    el('span', { class: 'diag__gutter', text: `${' '.repeat(gutter.length)} │ ` }),
    el('span', { class: error.severity === 'warning' ? 'diag__caret diag__caret--warning' : 'diag__caret', text: ' '.repeat(Math.max(0, col - 1)) + carets }));
}

/** One list item per diagnostic error or warning. `onSelect(error)` jumps to it in the editor. */
export function createDiagnosticsView({ errors, source, onSelect }) {
  const sourceLines = (source || '').split(/\r\n|\r|\n/);
  const errCount = errors.filter((e) => e.severity !== 'warning').length;
  const warnCount = errors.filter((e) => e.severity === 'warning').length;

  const items = errors.map((e) => {
    const isWarning = e.severity === 'warning';
    const diagClass = isWarning ? 'diag diag--warning' : 'diag';
    const sevClass = isWarning ? 'diag__sev diag__sev--warning' : 'diag__sev';
    const sevText = isWarning ? 'Warning' : 'Error';

    return el('li', { class: diagClass },
      el('div', { class: 'diag__head' },
        el('span', { class: sevClass, text: sevText }),
        el('span', { class: 'diag__type', text: ERROR_LABELS[e.type] || e.type }),
        el('button', {
          class: 'diag__loc',
          type: 'button',
          'aria-label': `Go to line ${e.line}, column ${e.column} in the editor`,
          onClick: () => onSelect?.(e),
        }, `Line ${e.line}, Column ${e.column}`)),
      el('p', { class: 'diag__message', text: e.message }),
      createExcerpt(e, sourceLines));
  });

  const summaryParts = [];
  if (errCount > 0) summaryParts.push(`${errCount} ${errCount === 1 ? 'error' : 'errors'}`);
  if (warnCount > 0) summaryParts.push(`${warnCount} ${warnCount === 1 ? 'warning' : 'warnings'}`);
  const summaryText = summaryParts.join(' · ');

  return el('div', { class: 'diag-view' },
    el('p', { class: 'token-summary' },
      el('strong', { text: summaryText }),
      ' · select a location to jump to it in the editor'),
    el('ol', { class: 'diag-list', 'aria-label': 'Compiler diagnostics' }, items));
}

export function createNoErrorsView() {
  return el('div', { class: 'empty' },
    el('div', { class: 'empty__icon empty__icon--ok', 'aria-hidden': 'true', text: '✓' }),
    el('p', { class: 'empty__title', text: 'No errors found' }),
    el('p', { class: 'empty__text', text: 'Lexical analysis, parsing, and semantic validation succeeded with 0 errors. The syntax tree is ready for inspection.' }));
}
