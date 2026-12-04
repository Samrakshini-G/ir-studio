import test from 'node:test';
import assert from 'node:assert/strict';
import { runCaseSuite, runScalability, weightSensitivity, calibrateWeights, weightGrid, APPROACHES, analyzeSource } from '../src/js/services/airsa/experiments.js';
import { TEST_CASES, generateScalableProgram } from '../src/js/services/airsa/testPrograms.js';

test('test suite covers all six required program categories and analyzes cleanly', () => {
  assert.equal(TEST_CASES.length, 6);
  for (const tc of TEST_CASES) { const r = analyzeSource(tc.source); assert.equal(r.tac.success, true, tc.id); assert.ok(r.quadruples.success && r.triples.success && r.indirectTriples.success); }
  assert.equal(new Set(TEST_CASES.map((c) => c.category)).size, 6);
});

test('scalable generator produces analyzable programs of growing size', () => {
  const a = analyzeSource(generateScalableProgram(4)), b = analyzeSource(generateScalableProgram(8));
  assert.ok(a.tac.success && b.tac.success);
  assert.ok(b.tac.instructions.length > a.tac.instructions.length);
});

test('four approaches run on identical input, are correct, and report all metrics', async () => {
  const cases = await runCaseSuite({ reps: 1 });
  assert.equal(cases.length, 6);
  for (const c of cases) {
    assert.equal(Object.keys(c.approaches).length, 4);
    for (const a of APPROACHES) {
      const r = c.approaches[a.id];
      assert.equal(r.correct, true, `${c.id}/${a.id}: ${r.failures}`);
      assert.equal(r.violations, 0);
      for (const k of ['storageBytes', 'refOps', 'depOps', 'reorderOps', 'conversionOps', 'totalOps', 'processingMs']) assert.ok(Number.isFinite(r[k]), `${a.id}.${k}`);
    }
    // fixed approaches never convert; they execute the same phase script
    for (const id of ['fixed-quadruples', 'fixed-triples', 'fixed-indirect']) { assert.equal(c.approaches[id].conversionOps, 0); assert.equal(c.approaches[id].switches, 0); }
    assert.equal(c.approaches['fixed-quadruples'].reorderOps > 0, c.approaches['fixed-triples'].reorderOps > 0);
  }
});

test('AIRSA starting from Indirect Triples switches when it pays off, charges the conversion and stays correct', async () => {
  const cases = await runCaseSuite({ reps: 1, initial: 'indirect' });
  const switched = cases.filter((c) => c.approaches.airsa.switches > 0);
  assert.ok(switched.length > 0, 'at least one program should trigger a switch from Indirect Triples');
  for (const c of switched) {
    const a = c.approaches.airsa;
    assert.ok(a.conversionOps > 0); assert.equal(a.correct, true);
    assert.ok(a.totalOps >= a.refOps + a.depOps + a.reorderOps + a.conversionOps - 1);
  }
});

test('AIRSA is never claimed better than measured: its total equals the sum of measured parts', async () => {
  const cases = await runCaseSuite({ reps: 1 });
  for (const c of cases) for (const a of Object.values(c.approaches)) assert.equal(a.totalOps, a.refOps + a.depOps + a.reorderOps + a.conversionOps);
});

test('scalability runs identical scripts across sizes and stays correct', async () => {
  const s = await runScalability({ sizes: [3, 6, 12], reps: 1 });
  assert.equal(s.points.length, 3);
  assert.ok(s.points[2].instructions > s.points[0].instructions);
  for (const p of s.points) for (const a of APPROACHES) assert.equal(p.approaches[a.id].correct, true);
  for (const a of APPROACHES) assert.ok(Number.isFinite(s.exponents[a.id].ops) && s.exponents[a.id].ops > 0.5 && s.exponents[a.id].ops < 2.5);
});

test('weight grid and sensitivity analysis', async () => {
  const g = weightGrid(0.1);
  assert.equal(g.length, 286);
  for (const w of g) assert.ok(Math.abs(Object.values(w).reduce((a, b) => a + b, 0) - 1) < 1e-9);
  const s = await weightSensitivity({});
  assert.equal(s.rows.length, 6);
  for (const r of s.rows) assert.ok(Math.abs(r.retainShare + r.switchShares.triples + r.switchShares.indirect - 1) < 1e-9);
});

test('calibration reports agreement against measured time', async () => {
  const c = await calibrateWeights({ sizes: [6, 12], presets: ['analysis', 'mixed'], reps: 2 });
  assert.equal(c.totalCount, 4); assert.ok(c.vectors === 286);
  assert.ok(c.best.agreement >= c.uniform.agreement || Number.isNaN(c.best.agreement));
});
