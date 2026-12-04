/**
 * AIRSA Adaptive Decision Engine (Module 4B).
 *
 * evaluateCandidates(): for every representation, ACTUALLY convert the current program into it
 * (measuring conversion operations and time), then execute the upcoming workload on that converted
 * copy while counting primitive operations. Nothing is estimated from formulas.
 * decide(): applies the cost model and the switching rules, and explains the outcome.
 */
import { convertStore } from './convert.js';
import { REP_NAMES } from './stores.js';
import { totalOps, clock } from './counters.js';
import { createRuntimeContext, executeOperations, describeWorkload } from './workload.js';
import { scoreCandidates, normalizeWeights, FACTOR_INFO, FACTOR_KEYS, DEFAULT_WEIGHTS } from './costModel.js';

export const KINDS = Object.freeze(['quadruples', 'triples', 'indirect']);
export const DEFAULT_CONFIG = Object.freeze({
  weights: DEFAULT_WEIGHTS,
  threshold: 0.05,        // minimum relative improvement of the switch cost required to switch
  conversionWeight: 1,    // lambda in Conversion'
  minDwell: 1,            // phases that must pass after a switch before another is allowed
});

const utf8Length = (s) => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : Buffer.byteLength(s));
const fmt = (n, d = 3) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(d));
const pct = (x) => `${(x * 100).toFixed(1)}%`;

export function evaluateCandidates({ store, edges, optById, optEdges = null, ops, reorderCount = 0 }) {
  const t0 = clock();
  const candidates = [];
  for (const kind of KINDS) {
    const conv = convertStore(store, kind);
    if (!conv.success) { candidates.push({ kind, name: REP_NAMES[kind], error: conv.errors[0], conversion: { ops: 0, timeMs: 0, counters: conv.counters } }); continue; }
    const sim = conv.store;
    const bytes = utf8Length(sim.serializedPayload());
    const est = sim.estimatedMemoryBytes();
    const ctx = createRuntimeContext({ edges, optById, optEdges, reorderCount });
    const run = executeOperations(sim, ops, ctx);
    candidates.push({
      kind, name: REP_NAMES[kind], isCurrent: kind === store.kind,
      storage: { serializedBytes: bytes, estimatedMemoryBytes: est },
      factors: { S: bytes, R: totalOps(run.R), D: totalOps(run.D), O: totalOps(run.O) },
      counters: { R: run.R, D: run.D, O: run.O },
      timeMs: run.timeMs, workloadMs: run.totalMs, byOp: run.byOp, violations: run.violations, moved: run.moved,
      conversion: { ops: conv.ops, timeMs: conv.timeMs, counters: conv.counters },
    });
  }
  return { candidates, evaluationMs: clock() - t0 };
}

/** Apply the cost model and switching rules to already-evaluated candidates (pure; no simulation). */
export function decideFromCandidates({ candidates, currentKind, ops, config = {}, state = {}, evaluationMs = 0 }) {
  const cfg = { ...DEFAULT_CONFIG, ...config, weights: normalizeWeights(config.weights) };
  const scored = scoreCandidates(candidates.map((c) => ({ ...c })), cfg);
  const cands = scored.candidates;
  const cur = cands.find((c) => c.kind === currentKind);
  const dwellOk = (state.phasesSinceSwitch ?? Infinity) >= cfg.minDwell;

  const checks = cands.filter((c) => !c.error && c.kind !== currentKind).map((c) => {
    // Benefit and overhead are both in cost-model units: benefit = C(current) - C(candidate),
    // overhead = conversion penalty. Improvement is measured on the full switch cost.
    const benefit = cur.baseScore - c.baseScore;
    const overhead = c.conversionPenalty;
    const improvement = cur.switchCost > 0 ? (cur.switchCost - c.switchCost) / cur.switchCost : 0;
    const opsSaving = cur.operationTotal - c.operationTotal;
    const conds = { repaid: benefit > overhead, threshold: improvement > cfg.threshold, dwell: dwellOk };
    return { kind: c.kind, name: c.name, benefit, overhead, improvement, opsSaving, conversionOps: c.conversion.ops, conds, eligible: Object.values(conds).every(Boolean) };
  });
  const switchCostOf = (kind) => cands.find((c) => c.kind === kind).switchCost;
  const eligible = checks.filter((x) => x.eligible).sort((a, b) => switchCostOf(a.kind) - switchCostOf(b.kind));
  const choice = eligible[0];
  const action = choice ? 'switch' : 'retain';
  const selected = choice ? choice.kind : currentKind;

  const reasons = [];
  reasons.push(`Evaluation horizon: ${ops.length} operations (${describeWorkload(ops)}). Nothing beyond this workload is assumed.`);
  const best = [...cands.filter((c) => !c.error)].sort((a, b) => a.switchCost - b.switchCost)[0];
  reasons.push(`Lowest switch cost: ${best.name} (${fmt(best.switchCost)})${best.kind === currentKind ? ', which is the current representation' : `; the current representation ${cur.name} costs ${fmt(cur.switchCost)}`}.`);
  for (const x of checks) {
    const c = cands.find((k) => k.kind === x.kind);
    const parts = [
      `expected benefit ${fmt(x.benefit)} ${x.conds.repaid ? 'exceeds' : 'does not exceed'} conversion overhead ${fmt(x.overhead)} (${x.conversionOps} conversion ops)`,
      `improvement ${pct(x.improvement)} ${x.conds.threshold ? 'clears' : 'does not clear'} the ${pct(cfg.threshold)} threshold`,
    ];
    if (!x.conds.dwell) parts.push(`minimum dwell of ${cfg.minDwell} phase(s) since the last switch not reached`);
    reasons.push(`${c.name}: ${parts.join('; ')} → ${x.eligible ? 'eligible' : 'rejected'}.`);
  }
  for (const c of cands.filter((k) => k.error)) reasons.push(`${c.name}: not available — ${c.error.message}`);
  if (action === 'switch') {
    const c = cands.find((k) => k.kind === selected);
    const diffs = FACTOR_KEYS.map((k) => [k, cur.contribution[k] - c.contribution[k]]).sort((a, b) => b[1] - a[1]);
    reasons.push(`Decision: switch ${cur.name} → ${c.name}. Largest weighted saving comes from ${FACTOR_INFO[diffs[0][0]].name.toLowerCase()} (−${fmt(diffs[0][1])}); conversion overhead (${c.conversion.ops} ops) is included in the switch cost.`);
  } else {
    reasons.push(`Decision: retain ${cur.name}. ${checks.some((x) => x.benefit > 0) ? 'A candidate has a lower running cost, but its benefit does not repay the conversion overhead and/or clear the improvement threshold.' : 'No other representation is expected to be cheaper for this workload.'}`);
  }

  return {
    success: true, action, selected, selectedName: REP_NAMES[selected], current: currentKind, currentName: REP_NAMES[currentKind],
    candidates: cands, checks, weights: scored.weights, normalizationMax: scored.max, config: cfg,
    horizon: ops.length, workload: describeWorkload(ops), reasons, evaluationMs,
    improvement: choice ? choice.improvement : 0,
  };
}

/** @param {object} p { store, edges, optById, ops, config, state:{phasesSinceSwitch}, reorderCount } */
export function decide({ store, edges, optById = null, optEdges = null, ops, config = {}, state = {}, reorderCount = 0 }) {
  const evaluation = evaluateCandidates({ store, edges, optById, optEdges, ops, reorderCount });
  return decideFromCandidates({ candidates: evaluation.candidates, currentKind: store.kind, ops, config, state, evaluationMs: evaluation.evaluationMs });
}
