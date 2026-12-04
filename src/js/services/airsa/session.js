/**
 * AIRSA session: ties Modules 1-3 to the Module 4 engine.
 *
 * createSession() consumes the actual analysis result (Module 2 TAC/Quadruples/Triples/Indirect Triples)
 * plus Module 3A (dependencies, blocks) and Module 3B (constant optimization) of the same program.
 * transition() (Module 4C) performs the real conversion, validates it, and rolls back on any failure.
 */
import { analyzeModule3A, analyzeDependencies } from '../module3Analysis.js';
import { optimizeConstants } from '../constantOptimization.js';
import { QuadStore, TripleStore, IndirectStore, REP_NAMES } from './stores.js';
import { convertStore } from './convert.js';
import { validateStore } from './validate.js';
import { decide, DEFAULT_CONFIG, KINDS } from './decision.js';
import { createRuntimeContext, executeOperations, expandWorkload } from './workload.js';
import { totalOps, clock, newCounters, addInto } from './counters.js';

const utf8Length = (s) => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : Buffer.byteLength(s));

export function inputError(result) {
  if (!result?.tac?.instructions?.length) return 'AIRSA needs three-address code from a successful Module 1 analysis. Fix source diagnostics and analyze again.';
  if (!result.tac.success) return 'Three-address code generation reported errors; AIRSA needs a complete program.';
  if (!result.quadruples?.success || !result.triples?.success || !result.indirectTriples?.success) return 'AIRSA needs successfully generated Quadruples, Triples and Indirect Triples (Module 2).';
  return null;
}

export function createSession(result, { initial = 'quadruples', module3 = null, optimization = null } = {}) {
  const err = inputError(result);
  if (err) throw new Error(err);
  if (!KINDS.includes(initial)) throw new Error(`Unknown representation '${initial}'.`);
  const tac = result.tac;
  const userNames = new Set(tac.userNames || []);
  const m3 = module3 || analyzeModule3A(tac);
  const opt = optimization || optimizeConstants(tac);
  const stores = {
    quadruples: QuadStore.fromModule2(result.quadruples, userNames),
    triples: TripleStore.fromModule2(result.triples, userNames),
    indirect: IndirectStore.fromModule2(result.indirectTriples, userNames, result.triples),
  };
  const optById = new Map(opt.optimizedTac.instructions.map((x, i) => [tac.instructions[i].index, { ...x, id: tac.instructions[i].index }]));
  return {
    tac, userNames, module3: m3, optimization: opt, edges: m3.dependencies.edges, optById,
    optEdges: analyzeDependencies(opt.optimizedTac).edges,
    module2: stores, store: stores[initial].clone(), kind: initial, initialKind: initial,
    referenceInstrs: tac.instructions.map((x) => ({ ...x, id: x.index })), optimizedApplied: false,
    reorderCount: 0, phasesSinceSwitch: Infinity, history: [],
  };
}

export const validationContext = (s) => ({ referenceInstrs: s.referenceInstrs, originalTac: s.tac, edges: s.edges });

/** Validate that the three Module 2 representations are consistent with the TAC (Module 4 input check). */
export function checkModule2Inputs(session) {
  return KINDS.map((k) => ({ kind: k, name: REP_NAMES[k], ...validateStore(session.module2[k], { referenceInstrs: session.tac.instructions.map((x) => ({ ...x, id: x.index })), originalTac: session.tac, edges: session.edges }) }));
}

export function snapshotMetrics(store) {
  return { serializedBytes: utf8Length(store.serializedPayload()), estimatedMemoryBytes: store.estimatedMemoryBytes(), records: store.length };
}

/** Run AIRSA's decision engine for the session's current representation. */
export function runDecision(session, workload, config = {}) {
  const ops = Array.isArray(workload) && typeof workload[0] === 'string' ? workload : expandWorkload(workload);
  return decide({ store: session.store, edges: session.edges, optById: session.optById, optEdges: session.optEdges, ops, config: { ...DEFAULT_CONFIG, ...config }, state: { phasesSinceSwitch: session.phasesSinceSwitch }, reorderCount: session.reorderCount });
}

/** Module 4C: perform the recommended transition for real, validate it, roll back on failure. */
export function transition(session, decision) {
  const from = session.kind;
  if (decision.action !== 'switch') {
    return { performed: false, retained: true, kind: from, message: `Retained ${REP_NAMES[from]}: conversion is not expected to pay off for this workload.` };
  }
  const conv = convertStore(session.store, decision.selected);
  if (!conv.success) return { performed: false, rolledBack: true, kind: from, conversion: conv, errors: conv.errors, message: `Conversion to ${REP_NAMES[decision.selected]} failed: ${conv.errors[0]?.message}` };
  const validation = validateStore(conv.store, validationContext(session));
  if (!validation.valid) {
    return { performed: false, rolledBack: true, kind: from, conversion: conv, validation, errors: validation.checks.filter((c) => !c.ok).map((c) => ({ code: `VALIDATION_${c.id.toUpperCase()}`, message: c.detail })), message: `Converted ${REP_NAMES[decision.selected]} failed validation, so ${REP_NAMES[from]} was kept.` };
  }
  session.store = conv.store; session.kind = decision.selected; session.phasesSinceSwitch = 0;
  session.history.push({ type: 'switch', from, to: decision.selected, ops: conv.ops, timeMs: conv.timeMs });
  return { performed: true, from, kind: decision.selected, conversion: conv, validation, message: `Converted ${REP_NAMES[from]} → ${REP_NAMES[decision.selected]} and validated the result.` };
}

/** Execute a workload for real on the session's live store (mutates it) and validate afterwards. */
export function runWorkload(session, workload) {
  const ops = Array.isArray(workload) && typeof workload[0] === 'string' ? workload : expandWorkload(workload);
  const ctx = createRuntimeContext({ edges: session.edges, optById: session.optById, optEdges: session.optEdges, reorderCount: session.reorderCount });
  const run = executeOperations(session.store, ops, ctx);
  session.reorderCount = ctx.reorderCount;
  if (ctx.optimized && !session.optimizedApplied) {
    session.optimizedApplied = true;
    session.edges = session.optEdges; // dependencies of the optimized program (Module 3A)
    session.referenceInstrs = session.tac.instructions.map((x) => ({ ...session.optById.get(x.index) }));
  }
  session.phasesSinceSwitch = session.phasesSinceSwitch === Infinity ? Infinity : session.phasesSinceSwitch + 1;
  return { ...run, ops, validation: validateStore(session.store, validationContext(session)) };
}

/**
 * Run one comparison approach over identical phases.
 * approach: 'fixed-quadruples' | 'fixed-triples' | 'fixed-indirect' | 'airsa'
 */
export function runApproach(result, { approach, phases, config = {}, initial = 'quadruples', module3 = null, optimization = null }) {
  const fixed = approach.startsWith('fixed-') ? approach.slice(6) : null;
  const session = createSession(result, { initial: fixed || initial, module3, optimization });
  const totals = { R: newCounters(), D: newCounters(), O: newCounters(), conv: newCounters() };
  const out = { approach, phases: [], switches: 0, conversionOps: 0, conversionMs: 0, decisionMs: 0, decisionOps: 0, workloadMs: 0, correct: true, failures: [], violations: 0, moved: 0 };
  phases.forEach((phase, i) => {
    const ops = expandWorkload(phase);
    const rec = { index: i + 1, startKind: session.kind, ops: ops.length };
    if (approach === 'airsa') {
      const d = runDecision(session, ops, config);
      out.decisionMs += d.evaluationMs;
      out.decisionOps += d.candidates.reduce((s, c) => s + (c.error ? 0 : c.factors.R + c.factors.D + c.factors.O + c.conversion.ops), 0);
      rec.decision = { action: d.action, selected: d.selected };
      if (d.action === 'switch') {
        const tr = transition(session, d);
        if (tr.performed) { out.switches += 1; out.conversionOps += tr.conversion.ops; out.conversionMs += tr.conversion.timeMs; addInto(totals.conv, tr.conversion.counters); rec.switched = true; }
        else { out.correct = false; out.failures.push(`phase ${i + 1}: ${tr.message}`); }
      } else if (session.phasesSinceSwitch !== Infinity) { /* dwell counter advances in runWorkload */ }
    }
    const run = runWorkload(session, ops);
    addInto(totals.R, run.R); addInto(totals.D, run.D); addInto(totals.O, run.O);
    out.workloadMs += run.totalMs; out.violations += run.violations; out.moved += run.moved;
    if (!run.validation.valid) { out.correct = false; out.failures.push(`phase ${i + 1}: validation failed (${run.validation.failed.join(', ')})`); }
    rec.kind = session.kind; rec.storage = snapshotMetrics(session.store); rec.R = totalOps(run.R); rec.D = totalOps(run.D); rec.O = totalOps(run.O); rec.ms = run.totalMs;
    out.phases.push(rec);
  });
  const last = out.phases[out.phases.length - 1];
  Object.assign(out, {
    finalKind: session.kind, finalStorage: last?.storage || snapshotMetrics(session.store),
    peakSerializedBytes: Math.max(...out.phases.map((p) => p.storage.serializedBytes)),
    refOps: totalOps(totals.R), depOps: totalOps(totals.D), reorderOps: totalOps(totals.O), totals,
    totalOps: totalOps(totals.R) + totalOps(totals.D) + totalOps(totals.O) + out.conversionOps,
    processingMs: out.workloadMs + out.conversionMs,
    session,
  });
  return out;
}
