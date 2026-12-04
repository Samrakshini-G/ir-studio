import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../lexer/lexer.js';
import { parseAndAnalyze } from '../parser/index.js';
import { generateTAC, generateTacForAnalysis, formatInstruction, TAC_KINDS, TAC_ERROR_TYPES } from '../ir/index.js';
import { createAssignment, createBinaryExpression, createIdentifier, createNumericLiteral, createProgram, createExpressionStatement } from '../parser/ast.js';

/** Full Module 1 pipeline -> TAC, exactly as server.js does it. */
function compile(source) {
  const lex = tokenize(source);
  const parsed = parseAndAnalyze(lex.tokens, { source });
  return generateTacForAnalysis({
    ast: parsed.ast, lexerErrors: lex.errors, syntaxErrors: parsed.syntaxErrors, semanticErrors: parsed.semanticErrors,
  });
}
const texts = (tac) => tac.instructions.map((i) => i.text);
const rows = (tac) => tac.instructions.map((i) => [i.op, i.arg1, i.arg2, i.result]);

// ---- The four required examples -------------------------------------------------

test('Example 1: a = b + c;', () => {
  const tac = compile('a = b + c;');
  assert.deepEqual(rows(tac), [['+', 'b', 'c', 't1'], ['=', 't1', null, 'a']]);
  assert.deepEqual(texts(tac), ['t1 = b + c', 'a = t1']);
});

test('Example 2: a = b + c * d;  (precedence: * before +)', () => {
  const tac = compile('a = b + c * d;');
  assert.deepEqual(texts(tac), ['t1 = c * d', 't2 = b + t1', 'a = t2']);
});

test('Example 3: if (a < b) { c = a + b; }', () => {
  const tac = compile('if (a < b) {\nc = a + b;\n}');
  assert.deepEqual(texts(tac), ['t1 = a < b', 'ifFalse t1 goto L1', 't2 = a + b', 'c = t2', 'L1:']);
  assert.deepEqual(tac.labels, { L1: 5 });
});

test('Example 4: while (a < 10) { a = a + 1; }', () => {
  const tac = compile('while (a < 10) {\na = a + 1;\n}');
  assert.deepEqual(texts(tac), ['L1:', 't1 = a < 10', 'ifFalse t1 goto L2', 't2 = a + 1', 'a = t2', 'goto L1', 'L2:']);
  assert.deepEqual(tac.labels, { L1: 1, L2: 7 });
});

// ---- Structure and numbering ----------------------------------------------------

test('instructions are numbered 1..n in order and carry the structured fields', () => {
  const tac = compile('a = b + c * d; if (a < b) { c = 1; }');
  tac.instructions.forEach((ins, i) => {
    assert.equal(ins.index, i + 1);
    for (const field of ['kind', 'op', 'arg1', 'arg2', 'result', 'text', 'line', 'column', 'nodeId']) assert.ok(field in ins, field);
    assert.equal(ins.text, formatInstruction(ins));
  });
  assert.equal(tac.summary.instructionCount, tac.instructions.length);
});

test('every jump targets a label that exists, and each label is defined once', () => {
  const tac = compile('while (i < 10) { if (i % 2 == 0) { s = s + i; } else { s = s - 1; } i = i + 1; }');
  const defined = tac.instructions.filter((i) => i.kind === TAC_KINDS.LABEL).map((i) => i.result);
  assert.equal(new Set(defined).size, defined.length);
  for (const j of tac.instructions.filter((i) => i.kind === TAC_KINDS.JUMP || i.kind === TAC_KINDS.COND_JUMP)) {
    assert.ok(defined.includes(j.result), `${j.text} targets a missing label`);
  }
});

test('temporaries are numbered t1, t2, ... in order of creation and each is defined before use', () => {
  const tac = compile('x = (a + b) * (c - d) % 7;');
  assert.deepEqual(texts(tac), ['t1 = a + b', 't2 = c - d', 't3 = t1 * t2', 't4 = t3 % 7', 'x = t4']);
  const defined = new Set();
  for (const ins of tac.instructions) {
    for (const arg of [ins.arg1, ins.arg2]) if (/^t\d+$/.test(arg)) assert.ok(defined.has(arg), `${arg} used before definition`);
    if (/^t\d+$/.test(ins.result)) defined.add(ins.result);
  }
  assert.equal(tac.summary.temporaryCount, 4);
});

test('left operand is evaluated before the right operand', () => {
  assert.deepEqual(texts(compile('x = a - b - c;')), ['t1 = a - b', 't2 = t1 - c', 'x = t2']);
  assert.deepEqual(texts(compile('x = a - (b - c);')), ['t1 = b - c', 't2 = a - t1', 'x = t2']);
});

// ---- Supported constructs -------------------------------------------------------

test('declarations: initializer produces code, bare declaration produces none', () => {
  assert.deepEqual(texts(compile('int x = 5;')), ['x = 5']);
  assert.deepEqual(texts(compile('int x;')), []);
  assert.deepEqual(texts(compile('int a, b = 4, c = a + 1;')), ['b = 4', 't1 = a + 1', 'c = t1']);
  assert.deepEqual(texts(compile('float f = 3.50;')), ['f = 3.50']);
});

test('all arithmetic operators + - * / %', () => {
  for (const op of ['+', '-', '*', '/', '%']) {
    assert.deepEqual(texts(compile(`r = a ${op} b;`)), [`t1 = a ${op} b`, 'r = t1']);
  }
});

test('all relational operators', () => {
  for (const op of ['<', '>', '<=', '>=', '==', '!=']) {
    assert.deepEqual(texts(compile(`r = a ${op} b;`)), [`t1 = a ${op} b`, 'r = t1']);
  }
});

test('unary expressions: negation, logical not, unary plus', () => {
  assert.deepEqual(texts(compile('y = -a;')), ['t1 = neg a', 'y = t1']);
  assert.deepEqual(texts(compile('y = !a;')), ['t1 = not a', 'y = t1']);
  assert.deepEqual(texts(compile('y = +a;')), ['y = a']);
  assert.deepEqual(texts(compile('y = -a + !b;')), ['t1 = neg a', 't2 = not b', 't3 = t1 + t2', 'y = t3']);
  assert.deepEqual(texts(compile('y = - -a;')), ['t1 = neg a', 't2 = neg t1', 'y = t2']);
});

test('compound assignment expands to an operation and a copy', () => {
  assert.deepEqual(texts(compile('a += b * 2;')), ['t1 = b * 2', 't2 = a + t1', 'a = t2']);
  assert.deepEqual(texts(compile('a %= 3;')), ['t1 = a % 3', 'a = t1']);
});

test('increment/decrement: statement form is cheap, value form keeps old value for postfix', () => {
  assert.deepEqual(texts(compile('i++;')), ['t1 = i + 1', 'i = t1']);
  assert.deepEqual(texts(compile('--j;')), ['t1 = j - 1', 'j = t1']);
  assert.deepEqual(texts(compile('k = i++ + 1;')), ['t1 = i', 't2 = i + 1', 'i = t2', 't3 = t1 + 1', 'k = t3']);
});

test('chained assignment a = b = c + 1', () => {
  assert.deepEqual(texts(compile('a = b = c + 1;')), ['t1 = c + 1', 'b = t1', 'a = b']);
});

test('if-else uses an else label and an end label', () => {
  const tac = compile('if (a > b) { x = 1; } else { x = 2; }');
  assert.deepEqual(texts(tac), ['t1 = a > b', 'ifFalse t1 goto L1', 'x = 1', 'goto L2', 'L1:', 'x = 2', 'L2:']);
});

test('else-if chains and nested control flow', () => {
  const tac = compile('if (a < 1) { x = 1; } else if (a < 2) { x = 2; } else { x = 3; }');
  assert.deepEqual(texts(tac), [
    't1 = a < 1', 'ifFalse t1 goto L1', 'x = 1', 'goto L2',
    'L1:', 't2 = a < 2', 'ifFalse t2 goto L3', 'x = 2', 'goto L4',
    'L3:', 'x = 3', 'L4:', 'L2:',
  ]);
});

test('while with a nested if-else and nested blocks', () => {
  const tac = compile('while (i < 10) { if (i % 2 == 0) { s = s + i; } else { s = s - 1; } i = i + 1; }');
  assert.deepEqual(texts(tac), [
    'L1:', 't1 = i < 10', 'ifFalse t1 goto L2',
    't2 = i % 2', 't3 = t2 == 0', 'ifFalse t3 goto L3', 't4 = s + i', 's = t4', 'goto L4',
    'L3:', 't5 = s - 1', 's = t5', 'L4:',
    't6 = i + 1', 'i = t6', 'goto L1', 'L2:',
  ]);
});

test('nested while loops get distinct labels', () => {
  const tac = compile('while (a < 3) { while (b < 3) { b = b + 1; } a = a + 1; }');
  assert.deepEqual(Object.keys(tac.labels), ['L1', 'L3', 'L4', 'L2']);
  assert.equal(tac.instructions.filter((i) => i.kind === TAC_KINDS.JUMP).length, 2);
});

test('condition that is a plain variable or constant', () => {
  assert.deepEqual(texts(compile('if (flag) { x = 1; }')), ['ifFalse flag goto L1', 'x = 1', 'L1:']);
});

test('logical operators are emitted as ordinary binary operations (no short-circuit)', () => {
  assert.deepEqual(texts(compile('x = a && b || c;')), ['t1 = a && b', 't2 = t1 || c', 'x = t2']);
});

test('functions, calls and return', () => {
  const tac = compile('int f(int n) { return n * 2; } int main() { int r = f(3); f(r); return r + f(1 + 2); }');
  assert.deepEqual(texts(tac), [
    'func_begin f, 1', 't1 = n * 2', 'return t1', 'func_end f',
    'func_begin main, 0', 'param 3', 't2 = call f, 1', 'r = t2', 'param r', 'call f, 1',
    't3 = 1 + 2', 'param t3', 't4 = call f, 1', 't5 = r + t4', 'return t5', 'func_end main',
  ]);
});

test('generated temporaries and labels never collide with user variables', () => {
  const tac = compile('int t1 = 5; int L1 = 2; t1 = t1 + L1 * 3;');
  assert.deepEqual(texts(tac), ['t1 = 5', 'L1 = 2', 't2 = L1 * 3', 't3 = t1 + t2', 't1 = t3']);
  const loop = compile('while (L1 < 3) { L1 = L1 + 1; }');
  assert.ok(Object.keys(loop.labels).every((l) => l !== 'L1'));
});

test('the bundled example program generates TAC without errors', async () => {
  const { EXAMPLE_PROGRAM } = await import('../src/js/config/example.js');
  const tac = compile(EXAMPLE_PROGRAM);
  assert.equal(tac.success, true);
  assert.ok(tac.instructions.length > 20);
});

// ---- Pipeline policy ------------------------------------------------------------

test('semantic errors (undeclared variables) do not block TAC; a note is attached', () => {
  const tac = compile('a = b + c;');
  assert.equal(tac.success, true);
  assert.equal(tac.skipped, false);
  assert.equal(tac.notes.length, 1);
  assert.match(tac.notes[0], /semantic/);
});

test('syntax errors skip TAC generation with a clear reason', () => {
  for (const src of ['a = ;', 'a = b +;', 'if (a < b { c = 1; }', 'x = 1']) {
    const tac = compile(src);
    assert.equal(tac.skipped, true, src);
    assert.equal(tac.success, false);
    assert.deepEqual(tac.instructions, []);
    assert.match(tac.reason, /syntax error/);
  }
});

test('lexical errors skip TAC generation', () => {
  const tac = compile('a = b @ c;');
  assert.equal(tac.skipped, true);
  assert.match(tac.reason, /lexical/);
});

test('empty program and comment-only program yield no instructions and no errors', () => {
  for (const src of ['', '// nothing here', ';']) {
    const tac = compile(src);
    assert.equal(tac.success, true, JSON.stringify(src));
    assert.equal(tac.instructions.length, 0);
  }
});

// ---- Graceful handling of invalid AST input -------------------------------------

test('null / non-object / wrong-root AST gives a meaningful error, not an exception', () => {
  for (const bad of [null, undefined, 42, 'x', { type: 'Block', body: [] }]) {
    const tac = generateTAC(bad);
    assert.equal(tac.success, false);
    assert.equal(tac.errors[0].type, TAC_ERROR_TYPES.INVALID_AST);
    assert.ok(tac.errors[0].message.length > 10);
  }
});

test('unsupported node type is reported with its type and location, and generation continues', () => {
  const good = createAssignment('=', createIdentifier('a'), createNumericLiteral(1, '1'));
  const weird = { type: 'ForLoop', nodeId: 'node-x', line: 7, column: 3 };
  const tac = generateTAC(createProgram([weird, good]));
  assert.equal(tac.success, false);
  assert.equal(tac.errors.length, 1);
  assert.equal(tac.errors[0].type, TAC_ERROR_TYPES.UNSUPPORTED_NODE);
  assert.match(tac.errors[0].message, /ForLoop/);
  assert.equal(tac.errors[0].line, 7);
  assert.deepEqual(texts(tac), ['a = 1']); // later valid statements are still translated
});

test('missing operand: failed statement is rolled back so no partial code leaks', () => {
  const broken = createExpressionStatement(createBinaryExpression('+', createIdentifier('a'), null));
  const assign = createAssignment('=', createIdentifier('x'), createBinaryExpression('*', createIdentifier('b'), createIdentifier('c')));
  const tac = generateTAC(createProgram([createAssignment('=', createIdentifier('y'), createBinaryExpression('+', createIdentifier('a'), null)), broken, assign]));
  assert.equal(tac.success, false);
  assert.equal(tac.errors.length, 2);
  assert.ok(tac.errors.every((e) => e.type === TAC_ERROR_TYPES.INVALID_NODE));
  assert.deepEqual(texts(tac), ['t1 = b * c', 'x = t1']); // numbering stays contiguous after rollback
});

test('invalid operator and invalid assignment target are reported', () => {
  const badOp = createAssignment('=', createIdentifier('x'), createBinaryExpression('<<', createIdentifier('a'), createIdentifier('b')));
  const badLhs = createAssignment('=', createNumericLiteral(1, '1'), createIdentifier('b'));
  const tac = generateTAC(createProgram([badOp, badLhs]));
  assert.deepEqual(tac.errors.map((e) => e.type), [TAC_ERROR_TYPES.INVALID_OPERATOR, TAC_ERROR_TYPES.INVALID_NODE]);
  assert.equal(tac.instructions.length, 0);
});

test('an if/while whose condition is missing is reported and produces no stray labels', () => {
  const tac = generateTAC(createProgram([{ type: 'While', condition: null, body: null, line: 2, column: 1, nodeId: 'n' }]));
  assert.equal(tac.success, false);
  assert.equal(tac.instructions.length, 0);
  assert.equal(tac.summary.labelCount, 0);
});

test('generator does not mutate the AST', () => {
  const lex = tokenize('while (a < 10) { a = a + 1; }');
  const { ast } = parseAndAnalyze(lex.tokens, { source: '' });
  const before = JSON.stringify(ast);
  generateTAC(ast);
  assert.equal(JSON.stringify(ast), before);
});

test('generation is deterministic across runs', () => {
  const src = 'while (i < 3) { if (i == 1) { x = i * 2; } i = i + 1; }';
  assert.deepEqual(texts(compile(src)), texts(compile(src)));
});
