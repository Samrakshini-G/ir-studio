/**
 * IR Studio lexical analyzer (Module 1B).
 *
 * Pure, dependency-free and environment-agnostic: no DOM, no Node APIs.
 * tokenize(source) returns plain JSON-serializable data so later modules
 * (the Module 1C parser) can consume it directly.
 *
 * Positions: `line` and `column` are 1-based. Columns count characters
 * (Unicode code points), and a tab counts as one column. `offset` and
 * `length` are UTF-16 string indices into the original source.
 */

export const SCHEMA = 'irstudio.lexer.v1';

export const TOKEN_TYPES = Object.freeze({
  KEYWORD: 'KEYWORD',
  IDENTIFIER: 'IDENTIFIER',
  INTEGER_LITERAL: 'INTEGER_LITERAL',
  FLOAT_LITERAL: 'FLOAT_LITERAL',
  ARITHMETIC_OPERATOR: 'ARITHMETIC_OPERATOR',
  RELATIONAL_OPERATOR: 'RELATIONAL_OPERATOR',
  ASSIGNMENT_OPERATOR: 'ASSIGNMENT_OPERATOR',
  LOGICAL_OPERATOR: 'LOGICAL_OPERATOR',
  DELIMITER: 'DELIMITER',
});

export const ERROR_TYPES = Object.freeze({
  INVALID_CHARACTER: 'INVALID_CHARACTER',
  MALFORMED_NUMBER: 'MALFORMED_NUMBER',
  UNTERMINATED_COMMENT: 'UNTERMINATED_COMMENT',
});

/** Coarse grouping used for display styling: keyword | identifier | literal | operator | delimiter. */
const CATEGORY = {
  KEYWORD: 'keyword',
  IDENTIFIER: 'identifier',
  INTEGER_LITERAL: 'literal',
  FLOAT_LITERAL: 'literal',
  ARITHMETIC_OPERATOR: 'operator',
  RELATIONAL_OPERATOR: 'operator',
  ASSIGNMENT_OPERATOR: 'operator',
  LOGICAL_OPERATOR: 'operator',
  DELIMITER: 'delimiter',
};

export const KEYWORDS = Object.freeze([
  'int', 'float', 'double', 'char', 'void', 'long', 'short', 'signed', 'unsigned', 'const',
  'if', 'else', 'while', 'do', 'for', 'return', 'break', 'continue',
]);
const KEYWORD_SET = new Set(KEYWORDS);

const TWO_CHAR_OPERATORS = {
  '==': 'RELATIONAL_OPERATOR', '!=': 'RELATIONAL_OPERATOR', '<=': 'RELATIONAL_OPERATOR', '>=': 'RELATIONAL_OPERATOR',
  '+=': 'ASSIGNMENT_OPERATOR', '-=': 'ASSIGNMENT_OPERATOR', '*=': 'ASSIGNMENT_OPERATOR',
  '/=': 'ASSIGNMENT_OPERATOR', '%=': 'ASSIGNMENT_OPERATOR',
  '++': 'ARITHMETIC_OPERATOR', '--': 'ARITHMETIC_OPERATOR',
  '&&': 'LOGICAL_OPERATOR', '||': 'LOGICAL_OPERATOR',
};

const ONE_CHAR_TOKENS = {
  '+': 'ARITHMETIC_OPERATOR', '-': 'ARITHMETIC_OPERATOR', '*': 'ARITHMETIC_OPERATOR',
  '/': 'ARITHMETIC_OPERATOR', '%': 'ARITHMETIC_OPERATOR',
  '<': 'RELATIONAL_OPERATOR', '>': 'RELATIONAL_OPERATOR',
  '=': 'ASSIGNMENT_OPERATOR',
  '!': 'LOGICAL_OPERATOR',
  ';': 'DELIMITER', ',': 'DELIMITER', '(': 'DELIMITER', ')': 'DELIMITER',
  '{': 'DELIMITER', '}': 'DELIMITER', '[': 'DELIMITER', ']': 'DELIMITER',
};

const isDigit = (c) => c >= '0' && c <= '9';
const isIdStart = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_';
const isIdPart = (c) => isIdStart(c) || isDigit(c);
const isNumberRunChar = (c) => c !== undefined && (isIdPart(c) || c === '.');

const INTEGER_RE = /^\d+$/;
const FLOAT_RE = /^(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?$/;
const EXPONENT_STUB_RE = /^(?:\d+\.?\d*|\.\d+)[eE]$/;

/** Human-readable form of a single character for error messages. */
function describeChar(ch) {
  const cp = ch.codePointAt(0);
  const hex = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
  if (cp < 0x20 || cp === 0x7f) return `${hex} (control character)`;
  return `'${ch}' (${hex})`;
}

/** Explains why a digit-initial run of characters is not a valid number. */
function malformedNumberReason(lexeme) {
  if ((lexeme.match(/\./g) || []).length > 1) return 'it contains more than one decimal point';
  const numeric = /^\d*\.?\d*/.exec(lexeme)[0];
  const suffix = lexeme.slice(numeric.length);
  if (/^[eE][+-]?$/.test(suffix)) return 'the exponent has no digits';
  if (/^\d+$/.test(numeric) && /^[A-Za-z_]/.test(suffix)) {
    return `invalid suffix '${suffix}' (identifiers cannot start with a digit)`;
  }
  if (suffix) return `invalid suffix '${suffix}'`;
  return 'it is not a valid number';
}

/**
 * Tokenize C-like source code.
 * @param {string} source
 * @returns {{schema:string, success:boolean, tokens:object[], errors:object[], summary:object}}
 */
export function tokenize(source) {
  if (typeof source !== 'string') throw new TypeError('tokenize(source): source must be a string');

  const tokens = [];
  const errors = [];
  const n = source.length;
  let i = 0;
  let line = 1;
  let col = 1;
  let commentCount = 0;
  let lineBreaks = 0;

  const addToken = (type, lexeme) => {
    tokens.push({
      number: tokens.length + 1, type, category: CATEGORY[type], lexeme,
      line, column: col, offset: i, length: lexeme.length,
    });
  };
  const addError = (type, message, lexeme, errLine, errCol, offset) => {
    errors.push({
      type, severity: 'error', message, lexeme, line: errLine, column: errCol, offset, length: lexeme.length,
      formatted: `Lexical error at line ${errLine}, column ${errCol}: ${message}`,
    });
  };

  while (i < n) {
    const ch = source[i];

    // Line breaks: \n, \r\n and lone \r each count once.
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      i++; line++; col = 1; lineBreaks++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v') { i++; col++; continue; }

    // Comments are skipped, not tokenized.
    if (ch === '/' && source[i + 1] === '/') {
      while (i < n && source[i] !== '\n' && source[i] !== '\r') i++;
      commentCount++;
      continue; // the line break (if any) is handled on the next iteration
    }
    if (ch === '/' && source[i + 1] === '*') {
      const startLine = line, startCol = col, startOffset = i;
      let j = i + 2, l = line, c = col + 2, closed = false;
      while (j < n) {
        const d = source[j];
        if (d === '*' && source[j + 1] === '/') { j += 2; c += 2; closed = true; break; }
        if (d === '\n' || d === '\r') {
          if (d === '\r' && source[j + 1] === '\n') j++;
          j++; l++; c = 1; lineBreaks++;
          continue;
        }
        j += source.codePointAt(j) > 0xffff ? 2 : 1; c++;
      }
      if (!closed) {
        addError(ERROR_TYPES.UNTERMINATED_COMMENT,
          'Unterminated block comment: missing closing */', '/*', startLine, startCol, startOffset);
      }
      commentCount++;
      i = j; line = l; col = c;
      continue;
    }

    // Identifiers and keywords.
    if (isIdStart(ch)) {
      let j = i + 1;
      while (j < n && isIdPart(source[j])) j++;
      const lexeme = source.slice(i, j);
      addToken(KEYWORD_SET.has(lexeme) ? 'KEYWORD' : 'IDENTIFIER', lexeme);
      col += j - i; i = j;
      continue;
    }

    // Numeric literals (and malformed ones). Consume the whole alphanumeric run so
    // that things like 12abc or 1.2.3 are reported once, as a single error.
    if (isDigit(ch) || (ch === '.' && isDigit(source[i + 1]))) {
      let j = i;
      while (isNumberRunChar(source[j])) j++;
      if (EXPONENT_STUB_RE.test(source.slice(i, j)) && (source[j] === '+' || source[j] === '-') && isDigit(source[j + 1])) {
        j++; // exponent sign, as in 1e+5
        while (isNumberRunChar(source[j])) j++;
      }
      const lexeme = source.slice(i, j);
      if (INTEGER_RE.test(lexeme)) addToken('INTEGER_LITERAL', lexeme);
      else if (FLOAT_RE.test(lexeme)) addToken('FLOAT_LITERAL', lexeme);
      else {
        addError(ERROR_TYPES.MALFORMED_NUMBER,
          `Malformed numeric literal '${lexeme}': ${malformedNumberReason(lexeme)}`, lexeme, line, col, i);
      }
      col += j - i; i = j;
      continue;
    }

    // Operators and delimiters: longest match first.
    const pair = source.slice(i, i + 2);
    if (TWO_CHAR_OPERATORS[pair]) {
      addToken(TWO_CHAR_OPERATORS[pair], pair);
      i += 2; col += 2;
      continue;
    }
    if (ONE_CHAR_TOKENS[ch]) {
      addToken(ONE_CHAR_TOKENS[ch], ch);
      i++; col++;
      continue;
    }

    // Anything else is an invalid character (one error per code point).
    const cp = String.fromCodePoint(source.codePointAt(i));
    addError(ERROR_TYPES.INVALID_CHARACTER, `Invalid character ${describeChar(cp)}`, cp, line, col, i);
    i += cp.length; col++;
  }

  const tokensByType = {};
  for (const t of tokens) tokensByType[t.type] = (tokensByType[t.type] || 0) + 1;

  return {
    schema: SCHEMA,
    success: errors.length === 0,
    tokens,
    errors,
    summary: {
      tokenCount: tokens.length,
      errorCount: errors.length,
      lineCount: n === 0 ? 0 : lineBreaks + 1,
      characterCount: n,
      commentCount,
      tokensByType,
    },
  };
}
