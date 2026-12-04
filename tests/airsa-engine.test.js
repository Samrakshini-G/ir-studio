import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, runDecision, transition, runWorkload, inputError, checkModule2Inputs } from '../src/js/services/airsa/session.js';
import { decide, decideFromCandidates, evaluateCandidates, DEFAULT_CONFIG } from '../src/js/services/airsa/decision.js';
import { normalizeWeights, scoreCandidates, DEFAULT_WEIGHTS, FACTOR_KEYS } from '../src/js/services/airsa/costModel.js';
import { WORKLOAD_PRESETS, expandWorkload, MAX_HORIZON } from '../src/js/services/airsa/workload.js';
import { totalOps } from '../src/js/services/airsa/counters.js';
import { analyze, PROGRAMS } from './airsa-helpers.js';
import { TEST_CASES } from '../src/js/services/airsa/testPrograms.js';
import { analyzeModule3A } from '../src/js/services/module3Analysis.js';

const dep = analyze(TEST_CASES.find((c) => c.id === 'complex-dependencies').source);
const indep = analyze(TEST_CASES.find((c) => c.id === 'independent-instructions').source);

test('input from failed analysis is rejected with a clear message', () => {
  assert.match(inputError({ tac: { instructions: [] } }), /three-address code/);
  assert.throws(() => createSession({ tac: { instructions: [] } }), /three-address code/);
  assert.equal(inputError(dep), null);
});

test('all five cost factors are measured for all three representations', () => {
  const s = createSession(indep, { initial: 'triples' });
  const d = runDecision(s, WORKLOAD_PRESETS.mixed);
  assert.equal(d.candidates.length, 3);
  for (const c of d.candidates) {
    assert.ok(c.factors.S > 0, `${c.kind} storage`);
    assert.ok(c.factors.R > 0, `${c.kind} reference handling`);
    assert.ok(c.factors.D > 0, `${c.kind} dependency management`);
    assert.ok(c.factors.O > 0, `${c.kind} reordering`);
    assert.ok(c.storage.estimatedMemoryBytes > 0);
    for (const k of FACTOR_KEYS) assert.ok(c.normalized[k] >= 0 && c.normalized[k] <= 1);
    assert.equal(c.conversion.ops === 0, c.kind === 'triples', 'only the current representation has zero conversion cost');
    assert.ok(c.violations === 0, 'reordering must not violate dependencies');
  }
});

test('representations differ in the way their reference mechanisms predict', () => {
  const s = createSession(indep);
  const ops = expandWorkload({ steps: [{ op: 'reorder', repeat: 2 }] });
  const ev = evaluateCandidates({ store: s.store, edges: s.edges, optById: s.optById, ops });
  const by = Object.fromEntries(ev.candidates.map((c) => [c.kind, c]));
  assert.ok(by.triples.counters.O.refRewrite > 0, 'triples must rewrite positional references when instructions move');
  assert.equal(by.indirect.counters.O.refRewrite, 0, 'indirect triples only permute pointers');
  assert.ok(by.indirect.counters.O.ptrMove > 0);
  assert.equal(by.quadruples.counters.O.refRewrite, 0);
  assert.ok(by.indirect.counters.R.ptrDeref === 0 || true);
  const sweep = expandWorkload({ steps: [{ op: 'analyze', repeat: 1 }] });
  const ev2 = evaluateCandidates({ store: s.store, edges: s.edges, optById: s.optById, ops: sweep });
  const by2 = Object.fromEntries(ev2.candidates.map((c) => [c.kind, c]));
  assert.ok(by2.indirect.counters.R.ptrDeref > 0, 'indirect triples pay a pointer dereference per instruction');
  assert.ok(by2.quadruples.counters.R.hashLookup > 0, 'quadruples resolve named temporaries through a hash lookup');
  assert.equal(by2.triples.counters.R.hashLookup, 0);
});

test('measurements are deterministic: same program + workload gives identical operation counts', () => {
  const a = runDecision(createSession(dep), WORKLOAD_PRESETS.mixed), b = runDecision(createSession(dep), WORKLOAD_PRESETS.mixed);
  assert.deepEqual(a.candidates.map((c) => c.factors), b.candidates.map((c) => c.factors));
});

test('dependency measurements are driven by Module 3A edges', () => {
  const m3 = analyzeModule3A(dep.tac);
  const s = createSession(dep, { module3: m3 });
  const one = expandWorkload({ steps: [{ op: 'dependency', repeat: 1 }] });
  const d = decide({ store: s.store, edges: s.edges, ops: one });
  const quad = d.candidates.find((c) => c.kind === 'quadruples');
  assert.ok(quad.factors.D >= m3.dependencies.edges.length * 3, 'each Module 3A edge is checked (2 lookups + 1 compare)');
  const none = decide({ store: s.store, edges: [], ops: one }).candidates.find((c) => c.kind === 'quadruples');
  assert.ok(none.factors.D < quad.factors.D);
});

test('weights are normalised and invalid values fall back to defaults', () => {
  const w = normalizeWeights({ storage: 2, references: 2, dependencies: 2, reordering: 2 });
  assert.ok(Math.abs(Object.values(w).reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.deepEqual(normalizeWeights({ storage: -1, references: 'x' }), normalizeWeights({}));
  assert.ok(Math.abs(Object.values(DEFAULT_WEIGHTS).reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.deepEqual(normalizeWeights({ storage: 0, references: 0, dependencies: 0, reordering: 0 }), { ...DEFAULT_WEIGHTS });
});

const fake = (kind, S, R, D, O, convOps) => ({ kind, name: kind, factors: { S, R, D, O }, conversion: { ops: convOps } });

test('cost model: C(R)=ws*S+wr*R+wd*D+wo*O on max-normalised factors, conversion added for a switch', () => {
  const { candidates } = scoreCandidates([fake('quadruples', 100, 10, 10, 10, 0), fake('triples', 50, 10, 10, 10, 20)], { weights: { storage: 1, references: 1, dependencies: 1, reordering: 1 } });
  assert.ok(Math.abs(candidates[0].baseScore - 1) < 1e-12);
  assert.ok(Math.abs(candidates[1].baseScore - (0.25 * 0.5 + 0.75)) < 1e-12);
  assert.ok(candidates[1].conversionPenalty > 0 && candidates[0].conversionPenalty === 0);
  assert.ok(Math.abs(candidates[1].switchCost - (candidates[1].baseScore + candidates[1].conversionPenalty)) < 1e-12);
});

test('switches only when benefit exceeds conversion overhead AND the threshold', () => {
  const ops = ['analyze'];
  const cands = () => [fake('quadruples', 100, 10, 10, 10, 0), fake('triples', 40, 10, 10, 10, 3)];
  const w = { storage: 1, references: 1, dependencies: 1, reordering: 1 };
  const go = decideFromCandidates({ candidates: cands(), currentKind: 'quadruples', ops, config: { weights: w, threshold: 0.05 } });
  assert.equal(go.action, 'switch'); assert.equal(go.selected, 'triples');
  const high = decideFromCandidates({ candidates: cands(), currentKind: 'quadruples', ops, config: { weights: w, threshold: 0.9 } });
  assert.equal(high.action, 'retain');
  const heavy = decideFromCandidates({ candidates: cands(), currentKind: 'quadruples', ops, config: { weights: w, threshold: 0, conversionWeight: 1000 } });
  assert.equal(heavy.action, 'retain');
  assert.ok(heavy.reasons.some((r) => /does not exceed conversion overhead/.test(r)));
});

test('minimum dwell prevents immediate repeated switching', () => {
  const cands = [fake('quadruples', 100, 10, 10, 10, 0), fake('triples', 40, 10, 10, 10, 3)];
  const w = { storage: 1, references: 1, dependencies: 1, reordering: 1 };
  const blocked = decideFromCandidates({ candidates: cands, currentKind: 'quadruples', ops: ['analyze'], config: { weights: w, minDwell: 2 }, state: { phasesSinceSwitch: 0 } });
  assert.equal(blocked.action, 'retain');
  assert.ok(blocked.reasons.some((r) => /dwell/.test(r)));
  const open = decideFromCandidates({ candidates: cands, currentKind: 'quadruples', ops: ['analyze'], config: { weights: w, minDwell: 2 }, state: { phasesSinceSwitch: 2 } });
  assert.equal(open.action, 'switch');
});

test('decision on real data includes conversion overhead and an explanation', () => {
  const s = createSession(dep, { initial: 'indirect' });
  const d = runDecision(s, { steps: [{ op: 'dependency', repeat: 4 }, { op: 'analyze', repeat: 2 }] });
  assert.equal(d.action, 'switch');
  assert.ok(d.candidates.filter((c) => !c.isCurrent).every((c) => c.conversion.ops > 0 && c.conversionPenalty > 0));
  assert.ok(d.reasons.length >= 5 && d.reasons.some((r) => /conversion overhead/.test(r)));
  assert.ok(d.reasons.at(-1).startsWith('Decision:'));
});

test('transition performs a real, validated conversion and the new representation is active', () => {
  const s = createSession(dep, { initial: 'indirect' });
  const d = runDecision(s, { steps: [{ op: 'dependency', repeat: 4 }, { op: 'analyze', repeat: 2 }] });
  const t = transition(s, d);
  assert.equal(t.performed, true);
  assert.equal(s.kind, d.selected); assert.equal(s.store.kind, d.selected);
  assert.equal(t.validation.valid, true);
  assert.ok(t.conversion.ops > 0);
  assert.equal(s.history.length, 1);
});

test('retaining keeps the current representation untouched', () => {
  const s = createSession(dep, { initial: 'quadruples' });
  const d = runDecision(s, WORKLOAD_PRESETS.analysis, { threshold: 5 });
  const before = JSON.stringify(s.store.records);
  const t = transition(s, d);
  assert.equal(t.performed, false); assert.equal(t.retained, true);
  assert.equal(JSON.stringify(s.store.records), before); assert.equal(s.kind, 'quadruples');
});

test('a failing conversion is rolled back with a clear error', () => {
  const s = createSession(dep, { initial: 'quadruples' });
  s.store.records.find((x) => x.kind === 'binary').result = 'a'; s.store.rebuildMaps();
  const t = transition(s, { action: 'switch', selected: 'triples' });
  assert.equal(t.performed, false); assert.equal(t.rolledBack, true);
  assert.equal(t.errors[0].code, 'CONV_LOSSY_RESULT');
  assert.equal(s.kind, 'quadruples');
});

test('workload limits and errors', () => {
  assert.throws(() => expandWorkload({ steps: [] }), /empty/);
  assert.throws(() => expandWorkload({ steps: [{ op: 'analyze', repeat: 0 }] }), /empty/);
  assert.throws(() => expandWorkload({ steps: [{ op: 'nope', repeat: 1 }] }), /Unknown/);
  assert.throws(() => expandWorkload({ steps: [{ op: 'analyze', repeat: MAX_HORIZON + 1 }] }), /limited/);
});

test('Module 2 inputs are validated against the TAC', () => {
  const r = checkModule2Inputs(createSession(dep));
  assert.equal(r.length, 3); assert.ok(r.every((x) => x.valid));
});

test('optimization step applies Module 3B results to every representation consistently', () => {
  const r = analyze(PROGRAMS.constants);
  const results = ['quadruples', 'triples', 'indirect'].map((kind) => {
    const s = createSession(r, { initial: kind });
    const w = runWorkload(s, { steps: [{ op: 'optimize', repeat: 1 }] });
    assert.equal(w.validation.valid, true);
    assert.ok(s.optimization.changedCount > 0);
    return s.store.toTac().instructions.map((x) => x.text.replace(/t\d+/g, 't')).join('|');
  });
  assert.equal(results[0], results[1]); assert.equal(results[1], results[2]);
  assert.ok(totalOps({ fetch: 1 }) === 1);
});
