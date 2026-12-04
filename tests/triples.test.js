import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../lexer/lexer.js';
import { parseAndAnalyze } from '../parser/index.js';
import {
  generateTacForAnalysis,
  generateQuadruplesForAnalysis,
  generateTriples,
  generateTriplesForAnalysis,
  generateIndirectTriples,
  generateIndirectTriplesForAnalysis,
  formatTriple,
  TRIPLE_ERROR_TYPES,
  INDIRECT_TRIPLE_ERROR_TYPES,
  TAC_KINDS,
} from '../ir/index.js';
import { EXAMPLE_PROGRAM } from '../src/js/config/example.js';

/** Full compile pipeline: source -> lexer -> parser -> AST -> TAC -> Quads -> Triples -> Indirect Triples. */
function compile(source) {
  const lex = tokenize(source);
  const parsed = parseAndAnalyze(lex.tokens, { source });
  const tac = generateTacForAnalysis({
    ast: parsed.ast,
    lexerErrors: lex.errors,
    syntaxErrors: parsed.syntaxErrors,
    semanticErrors: parsed.semanticErrors,
  });
  const quads = generateQuadruplesForAnalysis(tac);
  const triples = generateTriplesForAnalysis(tac);
  const indirectTriples = generateIndirectTriplesForAnalysis(triples);
  return { tac, quads, triples, indirectTriples };
}

const tuples = (res) => res.triples.map((t) => t.text);
const ptrs = (res) => res.pointers.map((p) => `[${p.index}] -> ${p.tripleRef}`);

// ------------------------------------------------------------------
// 1. Required Four Examples
// ------------------------------------------------------------------

test('Example 1: a = b + c;', () => {
  const { tac, quads, triples, indirectTriples } = compile('a = b + c;');
  assert.equal(triples.success, true);
  assert.deepEqual(tuples(triples), [
    '(+, b, c)',
    '(=, a, (0))',
  ]);
  assert.equal(indirectTriples.success, true);
  assert.deepEqual(ptrs(indirectTriples), [
    '[0] -> (0)',
    '[1] -> (1)',
  ]);
  assert.equal(triples.triples.length, tac.instructions.length);
  assert.equal(quads.quadruples.length, triples.triples.length);
  assert.equal(indirectTriples.pointers.length, triples.triples.length);
});

test('Example 2: a = b + c * d;  (multiplication evaluated first)', () => {
  const { triples, indirectTriples } = compile('a = b + c * d;');
  assert.equal(triples.success, true);
  assert.deepEqual(tuples(triples), [
    '(*, c, d)',
    '(+, b, (0))',
    '(=, a, (1))',
  ]);
  assert.deepEqual(ptrs(indirectTriples), [
    '[0] -> (0)',
    '[1] -> (1)',
    '[2] -> (2)',
  ]);
});

test('Example 3: if (a < b) { c = a + b; }', () => {
  const { triples, indirectTriples } = compile('if (a < b) {\nc = a + b;\n}');
  assert.equal(triples.success, true);
  assert.deepEqual(tuples(triples), [
    '(<, a, b)',
    '(ifFalse, (0), (4))',
    '(+, a, b)',
    '(=, c, (2))',
    '(label, L1, _)',
  ]);
  assert.equal(triples.triples[1].targetIndex, 4);
  assert.deepEqual(triples.labels, { L1: 4 });
  assert.deepEqual(ptrs(indirectTriples), [
    '[0] -> (0)',
    '[1] -> (1)',
    '[2] -> (2)',
    '[3] -> (3)',
    '[4] -> (4)',
  ]);
});

test('Example 4: while (a < 10) { a = a + 1; }', () => {
  const { triples, indirectTriples } = compile('while (a < 10) {\na = a + 1;\n}');
  assert.equal(triples.success, true);
  assert.deepEqual(tuples(triples), [
    '(label, L1, _)',
    '(<, a, 10)',
    '(ifFalse, (1), (6))',
    '(+, a, 1)',
    '(=, a, (3))',
    '(goto, (0), _)',
    '(label, L2, _)',
  ]);
  assert.equal(triples.triples[2].targetIndex, 6);
  assert.equal(triples.triples[5].targetIndex, 0);
  assert.deepEqual(triples.labels, { L1: 0, L2: 6 });
  assert.equal(indirectTriples.pointers.length, 7);
});

// ------------------------------------------------------------------
// 2. Fidelity on Module 2A & 2B Programs
// ------------------------------------------------------------------

const PROGRAMS = {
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

for (const [name, source] of Object.entries(PROGRAMS)) {
  test(`fidelity & equivalence: ${name}`, () => {
    const { tac, quads, triples, indirectTriples } = compile(source);
    assert.equal(triples.success, true, `Triples failed for ${name}: ${JSON.stringify(triples.errors)}`);
    assert.equal(indirectTriples.success, true, `Indirect Triples failed for ${name}`);

    // All four representations have matching instruction counts
    assert.equal(triples.triples.length, tac.instructions.length, 'Triple count matches TAC');
    assert.equal(triples.triples.length, quads.quadruples.length, 'Triple count matches Quadruples');
    assert.equal(indirectTriples.pointers.length, triples.triples.length, 'Pointer count matches Triples');

    // Positional references check: no unresolved temporary variable (t1, t2...) should remain in triples
    const userVars = new Set(tac.userNames || []);
    for (const t of triples.triples) {
      if (!userVars.has(t.arg1)) {
        assert.ok(!/^t\d+$/.test(t.arg1 ?? ''), `Triple ${t.index} arg1 still contains temporary: ${t.arg1}`);
      }
      if (!userVars.has(t.arg2)) {
        assert.ok(!/^t\d+$/.test(t.arg2 ?? ''), `Triple ${t.index} arg2 still contains temporary: ${t.arg2}`);
      }

      // If positional reference, check that it points to a valid earlier triple
      const POS_RE = /^\((\d+)\)$/;
      const m1 = POS_RE.exec(t.arg1 ?? '');
      if (m1 && t.kind !== TAC_KINDS.JUMP && t.kind !== TAC_KINDS.LABEL) {
        const target = Number(m1[1]);
        assert.ok(target < t.index, `Positional reference ${t.arg1} in triple ${t.index} must refer to an earlier triple`);
      }
      const m2 = POS_RE.exec(t.arg2 ?? '');
      if (m2 && t.kind !== TAC_KINDS.COND_JUMP) {
        const target = Number(m2[1]);
        assert.ok(target < t.index, `Positional reference ${t.arg2} in triple ${t.index} must refer to an earlier triple`);
      }
    }

    // Every jump target in triples references a valid triple index
    for (const t of triples.triples) {
      if (t.kind === TAC_KINDS.JUMP || t.kind === TAC_KINDS.COND_JUMP) {
        assert.notEqual(t.targetIndex, null, `Triple ${t.index} (${t.op}) must have resolved targetIndex`);
        assert.ok(t.targetIndex >= 0 && t.targetIndex < triples.triples.length, `Jump targetIndex ${t.targetIndex} out of bounds`);
        const targetTriple = triples.triples[t.targetIndex];
        assert.equal(targetTriple.kind, TAC_KINDS.LABEL, `Target triple must be a LABEL`);
        assert.equal(targetTriple.arg1, t.targetLabel, `Target label must match jump targetLabel`);
      }
    }

    // Every pointer in indirect triples references a valid triple position
    for (let i = 0; i < indirectTriples.pointers.length; i++) {
      const p = indirectTriples.pointers[i];
      assert.equal(p.index, i);
      assert.equal(p.tripleIndex, i);
      assert.equal(p.tripleRef, `(${i})`);
      assert.equal(p.op, triples.triples[i].op);
    }
  });
}

test('fidelity: the bundled example program converts cleanly into Triples and Indirect Triples', () => {
  const { tac, quads, triples, indirectTriples } = compile(EXAMPLE_PROGRAM);
  assert.equal(triples.success, true);
  assert.equal(indirectTriples.success, true);
  assert.ok(triples.triples.length > 0);
  assert.equal(triples.triples.length, tac.instructions.length);
  assert.equal(indirectTriples.pointers.length, triples.triples.length);
});

// ------------------------------------------------------------------
// 3. Indirect Triples Requirements
// ------------------------------------------------------------------

test('indirect triples: separate pointer table referencing valid triple positions', () => {
  const { triples, indirectTriples } = compile('x = a + b * c;');
  assert.equal(indirectTriples.pointers.length, 3);
  assert.deepEqual(indirectTriples.pointers[0], {
    index: 0,
    tripleIndex: 0,
    tripleRef: '(0)',
    op: '*',
    arg1: 'b',
    arg2: 'c',
    tripleText: '(*, b, c)',
  });
  assert.deepEqual(indirectTriples.pointers[1], {
    index: 1,
    tripleIndex: 1,
    tripleRef: '(1)',
    op: '+',
    arg1: 'a',
    arg2: '(0)',
    tripleText: '(+, a, (0))',
  });
  assert.deepEqual(indirectTriples.pointers[2], {
    index: 2,
    tripleIndex: 2,
    tripleRef: '(2)',
    op: '=',
    arg1: 'x',
    arg2: '(1)',
    tripleText: '(=, x, (1))',
  });
  // Triples array is identical reference (not duplicated)
  assert.equal(indirectTriples.triples, triples.triples);
});

// ------------------------------------------------------------------
// 4. Edge Cases, Validation & Error Handling
// ------------------------------------------------------------------

test('missing or invalid TAC input gives clear error for triples and indirect triples', () => {
  const resTriples = generateTriples(null);
  assert.equal(resTriples.success, false);
  assert.equal(resTriples.errors[0].type, TRIPLE_ERROR_TYPES.INVALID_TAC);

  const resIndirect = generateIndirectTriples(null);
  assert.equal(resIndirect.success, false);
  assert.equal(resIndirect.errors[0].type, INDIRECT_TRIPLE_ERROR_TYPES.INVALID_TRIPLES);
});

test('pipeline: syntax errors skip Triples and Indirect Triples', () => {
  const { tac, triples, indirectTriples } = compile('int a = ;');
  assert.equal(tac.skipped, true);
  assert.equal(triples.skipped, true);
  assert.match(triples.reason, /could not be generated/);
  assert.equal(indirectTriples.skipped, true);
});

test('jump to an undefined label and duplicate labels are reported in Triples', () => {
  const badTac = {
    instructions: [
      { index: 1, kind: 'label', op: 'label', arg1: null, arg2: null, result: 'L1', line: 1 },
      { index: 2, kind: 'label', op: 'label', arg1: null, arg2: null, result: 'L1', line: 2 },
      { index: 3, kind: 'jump', op: 'goto', arg1: null, arg2: null, result: 'L_GHOST', line: 3 },
    ],
  };
  const triples = generateTriples(badTac);
  assert.equal(triples.success, false);
  assert.ok(triples.errors.some((e) => e.type === TRIPLE_ERROR_TYPES.DUPLICATE_LABEL));
  assert.ok(triples.errors.some((e) => e.type === TRIPLE_ERROR_TYPES.UNDEFINED_LABEL));
});

test('reading temporary before definition produces warning, not failure', () => {
  const tac = {
    instructions: [
      { index: 1, kind: 'copy', op: '=', arg1: 't99', arg2: null, result: 'a', line: 1 },
    ],
  };
  const triples = generateTriples(tac);
  assert.equal(triples.success, true);
  assert.equal(triples.warnings.length, 1);
  assert.equal(triples.warnings[0].type, TRIPLE_ERROR_TYPES.UNDEFINED_TEMP);
  // Unresolved temporary kept as fallback
  assert.equal(triples.triples[0].arg2, 't99');
});

test('empty TAC yields zero triples and zero pointers without errors', () => {
  const tac = { instructions: [] };
  const triples = generateTriples(tac);
  assert.equal(triples.success, true);
  assert.equal(triples.triples.length, 0);

  const indirectTriples = generateIndirectTriples(triples);
  assert.equal(indirectTriples.success, true);
  assert.equal(indirectTriples.pointers.length, 0);
});

test('triples support custom baseIndex (e.g. 1-based)', () => {
  const tac = {
    instructions: [
      { index: 1, kind: 'binary', op: '+', arg1: 'b', arg2: 'c', result: 't1' },
      { index: 2, kind: 'copy', op: '=', arg1: 't1', result: 'a' },
    ],
  };
  const triples1 = generateTriples(tac, { baseIndex: 1 });
  assert.equal(triples1.triples[0].index, 1);
  assert.equal(triples1.triples[1].index, 2);
  assert.equal(triples1.triples[1].arg2, '(1)');
});
