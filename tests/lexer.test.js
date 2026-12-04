import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../lexer/lexer.js';

/** Compact view: [type, lexeme, line, column] */
const view = (r) => r.tokens.map((t) => [t.type, t.lexeme, t.line, t.column]);
const errs = (r) => r.errors.map((e) => [e.type, e.lexeme, e.line, e.column]);

test('required sample: declarations and expression', () => {
  const r = tokenize('int a = 10;\nfloat b = 20.5;\nresult = a + b * 5;');
  assert.equal(r.success, true);
  assert.deepEqual(view(r), [
    ['KEYWORD', 'int', 1, 1], ['IDENTIFIER', 'a', 1, 5], ['ASSIGNMENT_OPERATOR', '=', 1, 7],
    ['INTEGER_LITERAL', '10', 1, 9], ['DELIMITER', ';', 1, 11],
    ['KEYWORD', 'float', 2, 1], ['IDENTIFIER', 'b', 2, 7], ['ASSIGNMENT_OPERATOR', '=', 2, 9],
    ['FLOAT_LITERAL', '20.5', 2, 11], ['DELIMITER', ';', 2, 15],
    ['IDENTIFIER', 'result', 3, 1], ['ASSIGNMENT_OPERATOR', '=', 3, 8], ['IDENTIFIER', 'a', 3, 10],
    ['ARITHMETIC_OPERATOR', '+', 3, 12], ['IDENTIFIER', 'b', 3, 14], ['ARITHMETIC_OPERATOR', '*', 3, 16],
    ['INTEGER_LITERAL', '5', 3, 18], ['DELIMITER', ';', 3, 19],
  ]);
  assert.deepEqual(r.tokens.map((t) => t.number), Array.from({ length: 18 }, (_, i) => i + 1));
  assert.equal(r.summary.tokenCount, 18);
  assert.equal(r.summary.lineCount, 3);
  assert.equal(r.summary.tokensByType.KEYWORD, 2);
});

test('empty and whitespace-only input yield no tokens and no errors', () => {
  for (const s of ['', '   ', '\n\n\t ']) {
    const r = tokenize(s);
    assert.equal(r.success, true);
    assert.equal(r.tokens.length, 0);
    assert.equal(r.errors.length, 0);
  }
  assert.equal(tokenize('').summary.lineCount, 0);
});

test('all operator families, longest match', () => {
  const r = tokenize('a<=b>=c==d!=e<f>g x+=1 y-=2 z*=3 w/=4 v%=5 i++ j-- p&&q||!r s%t/u-v');
  const byType = (t) => r.tokens.filter((x) => x.type === t).map((x) => x.lexeme);
  assert.deepEqual(byType('RELATIONAL_OPERATOR'), ['<=', '>=', '==', '!=', '<', '>']);
  assert.deepEqual(byType('ASSIGNMENT_OPERATOR'), ['+=', '-=', '*=', '/=', '%=']);
  assert.deepEqual(byType('LOGICAL_OPERATOR'), ['&&', '||', '!']);
  assert.deepEqual(byType('ARITHMETIC_OPERATOR'), ['++', '--', '%', '/', '-']);
  assert.equal(r.success, true);
});

test('delimiters and keywords', () => {
  const r = tokenize('for (i = 0; i < n; i++) { return; }[ , ]');
  assert.deepEqual(r.tokens.filter((t) => t.type === 'DELIMITER').map((t) => t.lexeme),
    ['(', ';', ';', ')', '{', ';', '}', '[', ',', ']']);
  assert.deepEqual(r.tokens.filter((t) => t.type === 'KEYWORD').map((t) => t.lexeme), ['for', 'return']);
});

test('keywords are case sensitive and not prefix-matched', () => {
  const r = tokenize('int Int integer _int int2 while1');
  assert.deepEqual(r.tokens.map((t) => t.type),
    ['KEYWORD', 'IDENTIFIER', 'IDENTIFIER', 'IDENTIFIER', 'IDENTIFIER', 'IDENTIFIER']);
});

test('number forms: int, float, leading dot, trailing dot, exponent', () => {
  const r = tokenize('0 42 3.14 .5 5. 1e5 2.5E-3 7e+2');
  assert.deepEqual(r.tokens.map((t) => [t.type, t.lexeme]), [
    ['INTEGER_LITERAL', '0'], ['INTEGER_LITERAL', '42'], ['FLOAT_LITERAL', '3.14'], ['FLOAT_LITERAL', '.5'],
    ['FLOAT_LITERAL', '5.'], ['FLOAT_LITERAL', '1e5'], ['FLOAT_LITERAL', '2.5E-3'], ['FLOAT_LITERAL', '7e+2'],
  ]);
  assert.equal(r.success, true);
});

test('malformed numbers: positions, messages, and no token emitted', () => {
  const r = tokenize('x = 1.2.3;\ny = 12abc + 1e;\nz = 3.5f;');
  assert.deepEqual(errs(r), [
    ['MALFORMED_NUMBER', '1.2.3', 1, 5],
    ['MALFORMED_NUMBER', '12abc', 2, 5],
    ['MALFORMED_NUMBER', '1e', 2, 13],
    ['MALFORMED_NUMBER', '3.5f', 3, 5],
  ]);
  assert.match(r.errors[0].message, /more than one decimal point/);
  assert.match(r.errors[1].message, /identifiers cannot start with a digit/);
  assert.match(r.errors[2].message, /exponent has no digits/);
  assert.match(r.errors[3].message, /invalid suffix 'f'/);
  assert.equal(r.success, false);
  assert.ok(!r.tokens.some((t) => /\d/.test(t.lexeme) && ['1.2.3', '12abc', '1e', '3.5f'].includes(t.lexeme)));
  // surrounding valid tokens survive: x = ; y = + ; z = ;
  assert.equal(r.tokens.length, 3 + 4 + 3);
});

test('invalid characters: each reported with exact position, scanning continues', () => {
  const r = tokenize('int a = 5 @ 3;\nb = a # 2 $ ;');
  assert.deepEqual(errs(r), [
    ['INVALID_CHARACTER', '@', 1, 11], ['INVALID_CHARACTER', '#', 2, 7], ['INVALID_CHARACTER', '$', 2, 11],
  ]);
  assert.match(r.errors[0].message, /Invalid character '@' \(U\+0040\)/);
  assert.match(r.errors[0].formatted, /line 1, column 11/);
  assert.deepEqual(r.tokens.map((t) => t.lexeme),
    ['int', 'a', '=', '5', '3', ';', 'b', '=', 'a', '2', ';']);
});

test('lone & | . and quotes are invalid characters', () => {
  const r = tokenize('a & b | c . d "s" \'c\'');
  assert.deepEqual(r.errors.map((e) => e.lexeme), ['&', '|', '.', '"', '"', "'", "'"]);
});

test('non-BMP and control characters: one error per code point, column counts code points', () => {
  const r = tokenize('a = 😀 + b;\u0007');
  assert.deepEqual(errs(r), [['INVALID_CHARACTER', '😀', 1, 5], ['INVALID_CHARACTER', '\u0007', 1, 11]]);
  assert.equal(r.errors[0].length, 2);
  assert.match(r.errors[1].message, /control character/);
  assert.equal(r.tokens.find((t) => t.lexeme === 'b').column, 9);
});

test('multi-line input with blank lines, tabs, CRLF and lone CR', () => {
  const r = tokenize('int x;\r\n\r\n\tx = 1;\rreturn x;');
  assert.deepEqual(view(r), [
    ['KEYWORD', 'int', 1, 1], ['IDENTIFIER', 'x', 1, 5], ['DELIMITER', ';', 1, 6],
    ['IDENTIFIER', 'x', 3, 2], ['ASSIGNMENT_OPERATOR', '=', 3, 4], ['INTEGER_LITERAL', '1', 3, 6], ['DELIMITER', ';', 3, 7],
    ['KEYWORD', 'return', 4, 1], ['IDENTIFIER', 'x', 4, 8], ['DELIMITER', ';', 4, 9],
  ]);
  assert.equal(r.summary.lineCount, 4);
});

test('comments are skipped and keep positions correct', () => {
  const r = tokenize('// header\nint a; /* multi\nline */ a = 1; // tail\n/* x */b');
  assert.deepEqual(view(r), [
    ['KEYWORD', 'int', 2, 1], ['IDENTIFIER', 'a', 2, 5], ['DELIMITER', ';', 2, 6],
    ['IDENTIFIER', 'a', 3, 9], ['ASSIGNMENT_OPERATOR', '=', 3, 11], ['INTEGER_LITERAL', '1', 3, 13], ['DELIMITER', ';', 3, 14],
    ['IDENTIFIER', 'b', 4, 8],
  ]);
  assert.equal(r.summary.commentCount, 4);
  assert.equal(r.success, true);
});

test('unterminated block comment is reported at its start', () => {
  const r = tokenize('int a;\n  /* never closed\nint b;');
  assert.deepEqual(errs(r), [['UNTERMINATED_COMMENT', '/*', 2, 3]]);
  assert.equal(r.tokens.length, 3);
});

test('division is not mistaken for a comment', () => {
  const r = tokenize('a / b /= c');
  assert.deepEqual(r.tokens.map((t) => [t.type, t.lexeme]), [
    ['IDENTIFIER', 'a'], ['ARITHMETIC_OPERATOR', '/'], ['IDENTIFIER', 'b'], ['ASSIGNMENT_OPERATOR', '/='], ['IDENTIFIER', 'c'],
  ]);
});

test('offsets and lengths index the original source', () => {
  const src = 'int count = 10;\nfloat ratio = 2.50;';
  const r = tokenize(src);
  for (const t of r.tokens) assert.equal(src.slice(t.offset, t.offset + t.length), t.lexeme);
});

test('result is JSON-serializable and stable', () => {
  const r = tokenize('int a = 1; @');
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
  assert.equal(r.schema, 'irstudio.lexer.v1');
});

test('non-string input is rejected', () => {
  assert.throws(() => tokenize(null), TypeError);
});
