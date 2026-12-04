import test from 'node:test';
import assert from 'node:assert/strict';
import { QuadStore, TripleStore, IndirectStore } from '../src/js/services/airsa/stores.js';
import { validateStore } from '../src/js/services/airsa/validate.js';
import { executeTac, sameBehaviour } from '../src/js/services/airsa/interpreter.js';
import { planReorder, checkOrderLegal, STRATEGIES } from '../src/js/services/airsa/tacTools.js';
import { createSession, runWorkload, validationContext } from '../src/js/services/airsa/session.js';
import { analyze, PROGRAMS } from './airsa-helpers.js';
import { TEST_CASES } from '../src/js/services/airsa/testPrograms.js';
import { EXAMPLE_PROGRAM } from '../src/js/config/example.js';

test('interpreter executes real TAC (loops, calls, branches) and matches expected results', () => {
  const run = (src) => { const r = analyze(src); return executeTac(r.tac.instructions, { userNames: r.tac.userNames }); };
  assert.equal(run(PROGRAMS.arithmetic).returnValue, 25);
  assert.equal(run(EXAMPLE_PROGRAM).returnValue, 126);
  assert.equal(run(PROGRAMS.calls).returnValue, 7 + 21);
  assert.equal(run(PROGRAMS.divide).status, 'trap');
});

test('every reordering strategy yields a legal order on every test program', () => {
  for (const tc of TEST_CASES) {
    const r = analyze(tc.source);
    const instrs = r.tac.instructions.map((x) => ({ ...x, id: x.index }));
    for (const strat of STRATEGIES) {
      const plan = planReorder(instrs, strat);
      const ids = plan.order.map((old) => instrs[old].id);
      const legal = checkOrderLegal(instrs, ids);
      assert.equal(legal.ok, true, `${tc.id}/${strat}: ${legal.problems}`);
    }
  }
});

test('reordering actually moves independent instructions', () => {
  const r = analyze(TEST_CASES.find((c) => c.id === 'independent-instructions').source);
  const instrs = r.tac.instructions.map((x) => ({ ...x, id: x.index }));
  assert.ok(planReorder(instrs, 'critical-path').moved > 0);
});

test('a fully dependent chain cannot be reordered', () => {
  const r = analyze('int main(){ int a=1; a=a+1; a=a*2; a=a-3; return a; }');
  const instrs = r.tac.instructions.map((x) => ({ ...x, id: x.index }));
  for (const strat of STRATEGIES) assert.equal(planReorder(instrs, strat).moved, 0);
});

test('workloads on all three representations keep every validation check passing', () => {
  for (const tc of TEST_CASES) {
    const r = analyze(tc.source);
    for (const kind of ['quadruples', 'triples', 'indirect']) {
      const s = createSession(r, { initial: kind });
      for (const phase of tc.phases) {
        const w = runWorkload(s, phase);
        assert.equal(w.violations, 0, `${tc.id}/${kind} dependency violations`);
        assert.equal(w.validation.valid, true, `${tc.id}/${kind}: ${w.validation.checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.detail}`)}`);
      }
    }
  }
});

test('all three representations end in the same program after the same workload', () => {
  const r = analyze(TEST_CASES.find((c) => c.id === 'independent-instructions').source);
  const orders = ['quadruples', 'triples', 'indirect'].map((kind) => {
    const s = createSession(r, { initial: kind });
    runWorkload(s, { steps: [{ op: 'reorder', repeat: 3 }, { op: 'optimize', repeat: 1 }] });
    return s.store.toTac().instructions.map((x) => x.id).join(',');
  });
  assert.equal(orders[0], orders[1]); assert.equal(orders[1], orders[2]);
});

const fresh = (src, kind) => { const r = analyze(src); const s = createSession(r, { initial: kind }); return { s, ctx: validationContext(s) }; };

test('validator rejects a dependency-violating swap (quadruples)', () => {
  const { s, ctx } = fresh(PROGRAMS.arithmetic, 'quadruples');
  const recs = s.store.records;
  const i = recs.findIndex((x) => x.kind === 'binary' && x.op === '*'); // t1 = a*b ; later quad reads t1
  const j = recs.findIndex((x, p) => p > i && x.arg1 === recs[i].result);
  [recs[i], recs[j]] = [recs[j], recs[i]]; recs.forEach((q, p) => { q.index = p + 1; }); s.store.rebuildMaps();
  const v = validateStore(s.store, ctx);
  assert.equal(v.valid, false);
  assert.ok(v.failed.includes('dependencies') || v.failed.includes('structure'));
});

test('validator rejects a corrupted positional reference (triples)', () => {
  const { s, ctx } = fresh(PROGRAMS.temps, 'triples');
  const t = s.store.records.find((x) => /^\(\d+\)$/.test(x.arg1 || ''));
  t.arg1 = '(0)'; // points at a different producer
  const v = validateStore(s.store, ctx);
  assert.equal(v.valid, false);
});

test('validator rejects a changed instruction and detects behavioural difference', () => {
  const { s, ctx } = fresh(PROGRAMS.arithmetic, 'quadruples');
  const q = s.store.records.find((x) => x.kind === 'binary' && x.op === '+');
  q.op = '-';
  const v = validateStore(s.store, ctx);
  assert.equal(v.valid, false);
  assert.ok(v.failed.includes('instructions'));
  assert.ok(v.failed.includes('semantics'));
});

test('validator rejects a broken indirect pointer table', () => {
  const { s, ctx } = fresh(PROGRAMS.temps, 'indirect');
  s.store.ptrs[1] = s.store.ptrs[0];
  assert.equal(validateStore(s.store, ctx).valid, false);
});

test('validator rejects moving a control-flow barrier', () => {
  const { s, ctx } = fresh(PROGRAMS.blocks, 'quadruples');
  const recs = s.store.records;
  const l = recs.findIndex((x) => x.kind === 'label');
  [recs[l], recs[l + 1]] = [recs[l + 1], recs[l]]; recs.forEach((q, p) => { q.index = p + 1; }); s.store.rebuildMaps();
  assert.equal(validateStore(s.store, ctx).valid, false);
});

test('behaviour comparison distinguishes different programs', () => {
  const a = analyze('int main(){ return 1+1; }'), b = analyze('int main(){ return 1+2; }');
  const ra = executeTac(a.tac.instructions, { userNames: a.tac.userNames }), rb = executeTac(b.tac.instructions, { userNames: b.tac.userNames });
  assert.equal(sameBehaviour(ra, rb).same, false);
  assert.equal(sameBehaviour(ra, ra).same, true);
});
