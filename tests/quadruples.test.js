import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../lexer/lexer.js';
import { parseAndAnalyze } from '../parser/index.js';
import {
  generateTacForAnalysis, generateQuadruples, generateQuadruplesForAnalysis,
  formatQuadruple, QUAD_ERROR_TYPES, TAC_KINDS,
} from '../ir/index.js';

/** Source -> lexer -> parser -> AST -> TAC -> quadruples (the same chain server.js runs). */
function compile(source) {
  const lex = tokenize(source);
  const parsed = parseAndAnalyze(lex.tokens, { source });
  const tac = generateTacForAnalysis({
    ast: parsed.ast, lexerErrors: lex.errors, syntaxErrors: parsed.syntaxErrors, semanticErrors: parsed.semanticErrors,
  });
  return { tac, quads: generateQuadruplesForAnalysis(tac) };
}
const tuples = (quads) => quads.quadruples.map((q) => q.text);

// Programs used to verify Module 2A (plus the bundled sample), reused here unchanged.
const MODULE_2A_PROGRAMS = {
  'Example 1': 'a = b + c;',
  'Example 2': 'a = b + c * d;',
  'Example 3': 'if (a < b) {\nc = a + b;\n}',
  'Example 4': 'while (a < 10) {\na = a + 1;\n}',
  parentheses: 'x = (a + b) * (c - d) % 7;',
  unary: 'y = -a + !b;',
  compound_and_incdec: 'a += b * 2; i++; ++j; k = i++ + 1;',
  declarations: 'int a, b = 4, c = a + 1; float f = 3.50;',
  if_else: 'if (a > b) { x = 1; } else { x = 2; }',
  else_if: 'if (a < 1) { x = 1; } else if (a < 2) { x = 2; } else { x = 3; }',
  while_if_else: 'while (i < 10) { if (i % 2 == 0) { s = s + i; } else { s = s - 1; } i = i + 1; }',
  nested_while: 'while (a < 3) { while (b < 3) { b = b + 1; } a = a + 1; }',
  chained_assignment: 'a = b = c + 1;',
  logical: 'x = a && b || c;',
  name_collisions: 'int t1 = 5; int L1 = 2; t1 = t1 + L1 * 3;',
  functions: 'int f(int n) { return n * 2; } int main() { int r = f(3); f(r); return r + f(1 + 2); }',
};

// ---- The four required examples --------------------------------------------------

test('Example 1: a = b + c;', () => {
  const { quads } = compile('a = b + c;');
  assert.deepEqual(tuples(quads), ['(+, b, c, t1)', '(=, t1, _, a)']);
});

test('Example 2: a = b + c * d;  (multiplication is computed first)', () => {
  const { quads } = compile('a = b + c * d;');
  assert.deepEqual(tuples(quads), ['(*, c, d, t1)', '(+, b, t1, t2)', '(=, t2, _, a)']);
});

test('Example 3: if (a < b) { c = a + b; }', () => {
  const { quads } = compile('if (a < b) {\nc = a + b;\n}');
  assert.deepEqual(tuples(quads), ['(<, a, b, t1)', '(ifFalse, t1, _, L1)', '(+, a, b, t2)', '(=, t2, _, c)', '(label, _, _, L1)']);
  assert.equal(quads.quadruples[1].targetIndex, 5);
  assert.deepEqual(quads.labels, { L1: 5 });
});

test('Example 4: while (a < 10) { a = a + 1; }', () => {
  const { quads } = compile('while (a < 10) {\na = a + 1;\n}');
  assert.deepEqual(tuples(quads), [
    '(label, _, _, L1)', '(<, a, 10, t1)', '(ifFalse, t1, _, L2)', '(+, a, 1, t2)', '(=, t2, _, a)', '(goto, _, _, L1)', '(label, _, _, L2)',
  ]);
  assert.equal(quads.quadruples[2].targetIndex, 7); // loop exit
  assert.equal(quads.quadruples[5].targetIndex, 1); // back edge
});

// ---- TAC <-> quadruple fidelity for every verified program -----------------------

for (const [name, source] of Object.entries(MODULE_2A_PROGRAMS)) {
  test(`fidelity: ${name}`, () => {
    const { tac, quads } = compile(source);
    assert.equal(tac.success, true);
    assert.equal(quads.success, true, JSON.stringify(quads.errors));
    assert.equal(quads.skipped, false);

    // Every TAC instruction is represented, in the same order, with identical fields.
    assert.equal(quads.quadruples.length, tac.instructions.length);
    tac.instructions.forEach((ins, i) => {
      const q = quads.quadruples[i];
      assert.equal(q.index, ins.index, 'index');
      assert.equal(q.tacIndex, ins.index);
      assert.equal(q.tacText, ins.text, 'source TAC text is carried along');
      assert.deepEqual([q.op, q.arg1, q.arg2, q.result], [ins.op, ins.arg1, ins.arg2, ins.result], `quadruple ${q.index} differs from TAC`);
      assert.equal(q.kind, ins.kind);
      assert.equal(q.text, formatQuadruple(q));
    });

    // Labels and jump targets.
    assert.deepEqual(quads.labels, tac.labels);
    for (const q of quads.quadruples) {
      if (q.kind === TAC_KINDS.JUMP || q.kind === TAC_KINDS.COND_JUMP) {
        assert.equal(quads.quadruples[q.targetIndex - 1].kind, TAC_KINDS.LABEL);
        assert.equal(quads.quadruples[q.targetIndex - 1].result, q.result, `${q.text} must point at its own label`);
      } else {
        assert.equal(q.targetIndex, null);
      }
    }

    // Temporaries: same set, each written by the quadruple recorded in tempDefs, none read before written.
    const tacTemps = [...new Set(tac.instructions.map((i) => i.result).filter((r) => /^t\d+$/.test(r ?? '')))];
    assert.deepEqual(Object.keys(quads.tempDefs), tacTemps);
    for (const [temp, idx] of Object.entries(quads.tempDefs)) assert.equal(quads.quadruples[idx - 1].result, temp);
    assert.deepEqual(quads.warnings, []);
    assert.equal(quads.summary.temporaryCount, tac.summary.temporaryCount);
  });
}

test('fidelity: the bundled example program converts cleanly', async () => {
  const { EXAMPLE_PROGRAM } = await import('../src/js/config/example.js');
  const { tac, quads } = compile(EXAMPLE_PROGRAM);
  assert.equal(quads.success, true);
  assert.equal(quads.quadruples.length, tac.instructions.length);
  assert.deepEqual(quads.warnings, []);
});

// ---- Empty-field representation --------------------------------------------------

test('unused fields are null in data and `_` in text, per instruction kind', () => {
  const { quads } = compile('a = -b; while (a < 3) { a = a + 1; } int f(int n) { return n; } int g() { return; } x = f(1);');
  const by = (kind) => quads.quadruples.filter((q) => q.kind === kind);
  for (const q of by('copy')) assert.equal(q.arg2, null);
  for (const q of by('unary')) assert.equal(q.arg2, null);
  for (const q of by('label')) assert.deepEqual([q.arg1, q.arg2], [null, null]);
  for (const q of by('jump')) assert.deepEqual([q.arg1, q.arg2], [null, null]);
  for (const q of by('cond_jump')) assert.equal(q.arg2, null);
  for (const q of by('param')) assert.deepEqual([q.arg2, q.result], [null, null]);
  for (const q of by('return')) assert.deepEqual([q.arg2, q.result], [null, null]);
  assert.ok(by('return').some((q) => q.arg1 === null), 'bare return has an empty argument');
  assert.equal(quads.quadruples.find((q) => q.op === 'neg').text, '(neg, b, _, t1)');
  assert.ok(quads.quadruples.some((q) => q.text === '(return, _, _, _)'));
});

test('all arithmetic and relational operators map to their own quadruple operator', () => {
  for (const op of ['+', '-', '*', '/', '%', '<', '>', '<=', '>=', '==', '!=']) {
    const { quads } = compile(`r = a ${op} b;`);
    assert.deepEqual(tuples(quads), [`(${op}, a, b, t1)`, '(=, t1, _, r)']);
  }
});

test('functions and calls keep their operands', () => {
  const { quads } = compile(MODULE_2A_PROGRAMS.functions);
  assert.ok(tuples(quads).includes('(func_begin, f, 1, _)'));
  assert.ok(tuples(quads).includes('(param, 3, _, _)'));
  assert.ok(tuples(quads).includes('(call, f, 1, t2)'));
  assert.ok(tuples(quads).includes('(call, f, 1, _)'));
  assert.ok(tuples(quads).includes('(func_end, main, _, _)'));
});

// ---- Execution meaning preserved --------------------------------------------------

/** Tiny interpreter over {op,arg1,arg2,result} records; works on TAC and quadruples alike. */
function run(records, env = {}) {
  const vars = { ...env };
  const labels = {};
  records.forEach((r, i) => { if (r.op === 'label') labels[r.result] = i; });
  const val = (x) => {
    if (/^[0-9.]/.test(x)) return Number(x);
    if (!(x in vars)) throw new Error(`read of unset variable ${x}`);
    return vars[x];
  };
  const bin = {
    '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b,
    '/': (a, b) => Math.trunc(a / b), '%': (a, b) => a % b,
    '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b),
    '==': (a, b) => +(a === b), '!=': (a, b) => +(a !== b), '&&': (a, b) => +(a && b), '||': (a, b) => +(a || b),
  };
  let pc = 0;
  for (let steps = 0; pc < records.length; steps++) {
    assert.ok(steps < 10000, 'runaway execution');
    const r = records[pc];
    if (r.op === 'label') pc++;
    else if (r.op === 'goto') pc = labels[r.result];
    else if (r.op === 'ifFalse') pc = val(r.arg1) === 0 ? labels[r.result] : pc + 1;
    else {
      if (r.op === '=') vars[r.result] = val(r.arg1);
      else if (r.op === 'neg') vars[r.result] = -val(r.arg1);
      else if (r.op === 'not') vars[r.result] = +(val(r.arg1) === 0);
      else if (bin[r.op]) vars[r.result] = bin[r.op](val(r.arg1), val(r.arg2));
      else throw new Error(`cannot execute ${r.op}`);
      pc++;
    }
  }
  return vars;
}

const EXECUTION_CASES = [
  ['arithmetic and precedence', 'a = 2 + 3 * 4 - (10 / 5) % 3;', {}, { a: 12 }],
  ['sum loop', 's = 0; i = 1; while (i <= 5) { s = s + i; i = i + 1; }', {}, { s: 15, i: 6 }],
  ['if-else (else taken)', 'x = 7; if (x % 2 == 0) { r = 1; } else { r = 2; }', {}, { r: 2 }],
  ['if without else (skipped)', 'r = 0; x = 1; if (x > 5) { r = 9; }', {}, { r: 0 }],
  ['else-if chain', 'x = 2; if (x < 1) { y = 1; } else if (x < 2) { y = 2; } else { y = 3; }', {}, { y: 3 }],
  ['nested loops', 'n = 0; i = 0; while (i < 3) { j = 0; while (j < 2) { n = n + 1; j = j + 1; } i = i + 1; }', {}, { n: 6 }],
  ['gcd (Euclid)', 'a = 48; b = 18; while (b != 0) { t = a % b; a = b; b = t; } ', {}, { a: 6 }],
  ['unary', 'a = 5; b = -a + !0; c = !a;', {}, { b: -4, c: 0 }],
  ['compound assignment', 'a = 10; a -= 3 * 2; a *= 2;', {}, { a: 8 }],
  ['postfix keeps old value', 'i = 5; k = i++ + 1;', {}, { k: 6, i: 6 }],
  ['prefix', 'i = 5; k = ++i * 2;', {}, { k: 12, i: 6 }],
  ['inputs from environment', 'if (a < b) { c = a + b; } else { c = a - b; }', { a: 3, b: 9 }, { c: 12 }],
];

for (const [name, source, env, expected] of EXECUTION_CASES) {
  test(`execution: ${name}`, () => {
    const { tac, quads } = compile(source);
    assert.equal(quads.success, true);
    const viaTac = run(tac.instructions, env);
    const viaQuads = run(quads.quadruples, env);
    assert.deepEqual(viaQuads, viaTac, 'quadruples and TAC must end in the same state');
    for (const [k, v] of Object.entries(expected)) assert.equal(viaQuads[k], v, `${k}`);
  });
}

// ---- Malformed / unsupported TAC -------------------------------------------------

const good = (extra = {}) => ({
  index: 1, kind: 'binary', op: '+', arg1: 'a', arg2: 'b', result: 't1', text: 't1 = a + b', line: 1, column: 1, nodeId: 'n1', ...extra,
});
const tacOf = (...instructions) => ({ success: true, skipped: false, instructions });
const types = (r) => r.errors.map((e) => e.type);

test('missing, null, or non-TAC input gives a clear error instead of an exception', () => {
  for (const bad of [null, undefined, 42, 'x', {}, { instructions: 'no' }]) {
    const r = generateQuadruples(bad);
    assert.equal(r.success, false);
    assert.deepEqual(types(r), [QUAD_ERROR_TYPES.INVALID_TAC]);
    assert.deepEqual(r.quadruples, []);
  }
});

test('unsupported instruction kind is reported; the other instructions are still converted', () => {
  const r = generateQuadruples(tacOf(good(), { index: 2, kind: 'switch', op: 'switch', arg1: 'a', arg2: null, result: null }, good({ index: 3, result: 't2' })));
  assert.equal(r.success, false);
  assert.deepEqual(types(r), [QUAD_ERROR_TYPES.UNSUPPORTED_INSTRUCTION]);
  assert.equal(r.errors[0].tacIndex, 2);
  assert.match(r.errors[0].message, /switch/);
  assert.deepEqual(r.quadruples.map((q) => q.index), [1, 3]); // numbering is never renumbered
});

test('operator that does not match the instruction kind is rejected', () => {
  const r = generateQuadruples(tacOf(good({ op: '<<' })));
  assert.deepEqual(types(r), [QUAD_ERROR_TYPES.MALFORMED_INSTRUCTION]);
  assert.match(r.errors[0].message, /invalid operator '<<'/);
  assert.equal(generateQuadruples(tacOf(good({ kind: 'copy', op: '+', arg2: null }))).success, false);
});

test('missing required field, extra field, and invalid operand are rejected', () => {
  assert.match(generateQuadruples(tacOf(good({ arg2: null }))).errors[0].message, /missing required arg2/);
  assert.match(generateQuadruples(tacOf(good({ result: null }))).errors[0].message, /missing required result/);
  const extra = generateQuadruples(tacOf(good({ kind: 'copy', op: '=', arg1: 'x', arg2: 'y', result: 'a' })));
  assert.match(extra.errors[0].message, /must not have arg2/);
  assert.match(generateQuadruples(tacOf(good({ arg1: 'a b' }))).errors[0].message, /invalid arg1/);
  assert.match(generateQuadruples(tacOf(good({ result: '5' }))).errors[0].message, /invalid result/); // cannot assign to a literal
  assert.match(generateQuadruples(tacOf({ index: 1, kind: 'call', op: 'call', arg1: 'f', arg2: 'many', result: null })).errors[0].message, /invalid arg2/);
});

test('empty or non-object instruction entries are rejected', () => {
  for (const bad of [null, 7, 'x']) {
    const r = generateQuadruples(tacOf(bad));
    assert.deepEqual(types(r), [QUAD_ERROR_TYPES.MALFORMED_INSTRUCTION]);
  }
});

test('jump to an undefined label and duplicate labels are errors', () => {
  const jump = { index: 1, kind: 'jump', op: 'goto', arg1: null, arg2: null, result: 'L9' };
  assert.deepEqual(types(generateQuadruples(tacOf(jump))), [QUAD_ERROR_TYPES.UNDEFINED_LABEL]);
  const l = (index) => ({ index, kind: 'label', op: 'label', arg1: null, arg2: null, result: 'L1' });
  assert.deepEqual(types(generateQuadruples(tacOf(l(1), l(2)))), [QUAD_ERROR_TYPES.DUPLICATE_LABEL]);
});

test('out-of-order TAC numbering is reported', () => {
  const r = generateQuadruples(tacOf(good({ index: 1 }), good({ index: 5, result: 't2' })));
  assert.deepEqual(types(r), [QUAD_ERROR_TYPES.BAD_INDEX]);
});

test('reading a temporary before it is assigned is a warning, not a failure', () => {
  const r = generateQuadruples(tacOf({ index: 1, kind: 'copy', op: '=', arg1: 't5', arg2: null, result: 'a' }));
  assert.equal(r.success, true);
  assert.deepEqual(r.warnings.map((w) => w.type), [QUAD_ERROR_TYPES.UNDEFINED_TEMP]);
});

test('empty TAC yields zero quadruples and no errors', () => {
  const r = generateQuadruples(tacOf());
  assert.equal(r.success, true);
  assert.equal(r.quadruples.length, 0);
});

// ---- Pipeline integration --------------------------------------------------------

test('pipeline: syntax errors skip TAC and therefore quadruples', () => {
  for (const src of ['a = ;', 'a = b +;', 'x = 1', 'a = b @ c;']) {
    const { tac, quads } = compile(src);
    assert.equal(tac.skipped, true, src);
    assert.equal(quads.skipped, true, src);
    assert.equal(quads.success, false);
    assert.deepEqual(quads.quadruples, []);
    assert.match(quads.reason, /not generated/);
  }
});

test('pipeline: semantic errors do not block quadruples (same policy as TAC)', () => {
  const { quads } = compile('a = b + c;');
  assert.equal(quads.success, true);
  assert.equal(quads.skipped, false);
});

test('pipeline: incomplete TAC (generator errors) is not converted', () => {
  const partial = { success: false, skipped: false, instructions: [good()], errors: [{ message: 'x' }] };
  const r = generateQuadruplesForAnalysis(partial);
  assert.equal(r.skipped, true);
  assert.match(r.reason, /problem/);
  assert.equal(generateQuadruplesForAnalysis(null).skipped, true);
});

test('empty program produces empty quadruples without errors', () => {
  const { quads } = compile('// nothing');
  assert.equal(quads.success, true);
  assert.equal(quads.quadruples.length, 0);
});

// ---- Data-structure properties for Module 2C -------------------------------------

test('quadruple records are JSON-serializable and carry the fields Module 2C needs', () => {
  const { quads } = compile('while (a < 10) { a = a + 1; }');
  const copy = JSON.parse(JSON.stringify(quads));
  assert.deepEqual(copy, quads);
  for (const q of quads.quadruples) {
    for (const f of ['index', 'kind', 'op', 'arg1', 'arg2', 'result', 'targetIndex', 'tacIndex', 'tacText', 'text', 'line', 'column', 'nodeId']) assert.ok(f in q, f);
  }
  assert.equal(quads.schema, 'irstudio.quadruples.v1');
});

test('conversion does not mutate the TAC and is deterministic', () => {
  const { tac } = compile('while (i < 3) { if (i == 1) { x = i * 2; } i = i + 1; }');
  const before = JSON.stringify(tac);
  const a = generateQuadruples(tac);
  const b = generateQuadruples(tac);
  assert.equal(JSON.stringify(tac), before);
  assert.deepEqual(a, b);
});

test('quadruples are built from TAC alone: a hand-written TAC list converts with no AST involved', () => {
  const r = generateQuadruples(tacOf(
    { index: 1, kind: 'binary', op: '*', arg1: 'x', arg2: '2', result: 't1' },
    { index: 2, kind: 'copy', op: '=', arg1: 't1', arg2: null, result: 'y' },
  ));
  assert.deepEqual(tuples(r), ['(*, x, 2, t1)', '(=, t1, _, y)']);
});
