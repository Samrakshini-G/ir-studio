/**
 * AIRSA workloads: an explicit, finite list of upcoming compiler operations (the evaluation horizon).
 * AIRSA never assumes knowledge beyond the operations listed here.
 *
 * Operation -> cost factor attribution (counters are charged to a bucket, never estimated):
 *   analyze     sweep every instruction and resolve every instruction reference            -> R
 *   dependency  verify Module 3A dependency edges and reference ordering in the representation -> D
 *   reorder     read operands to plan, apply a dependency-safe permutation                  -> O
 *               (then re-verify dependencies, charged to D)
 *   optimize    apply the Module 3B constant folding/propagation result to the records       -> R
 */
import { newCounters, clock } from './counters.js';
import { planReorder, STRATEGIES } from './tacTools.js';

export const OP_TYPES = Object.freeze({
  analyze: { label: 'Analyze references', factor: 'R', help: 'Traverse the program and resolve every instruction reference.' },
  dependency: { label: 'Check dependencies', factor: 'D', help: 'Verify Module 3A dependency edges and reference ordering.' },
  reorder: { label: 'Reorder instructions', factor: 'O', help: 'Apply a dependency-safe reordering (strategy rotates each pass).' },
  optimize: { label: 'Constant optimization', factor: 'R', help: 'Apply Module 3B constant folding/propagation to the records.' },
});

export const WORKLOAD_PRESETS = Object.freeze({
  mixed: { label: 'Mixed compiler operations', steps: [{ op: 'analyze', repeat: 3 }, { op: 'dependency', repeat: 1 }, { op: 'reorder', repeat: 2 }, { op: 'optimize', repeat: 1 }] },
  analysis: { label: 'Reference-analysis heavy', steps: [{ op: 'analyze', repeat: 6 }, { op: 'dependency', repeat: 2 }] },
  reordering: { label: 'Reordering heavy', steps: [{ op: 'reorder', repeat: 4 }, { op: 'analyze', repeat: 1 }] },
  dependency: { label: 'Dependency-checking heavy', steps: [{ op: 'dependency', repeat: 6 }, { op: 'analyze', repeat: 2 }] },
  optimization: { label: 'Repeated optimization pipeline', steps: [{ op: 'optimize', repeat: 1 }, { op: 'analyze', repeat: 3 }, { op: 'reorder', repeat: 1 }, { op: 'optimize', repeat: 1 }, { op: 'analyze', repeat: 2 }] },
});

export const MAX_HORIZON = 60;

/** Validate and flatten a workload spec ({steps:[{op,repeat}]}) into an ordered op list. */
export function expandWorkload(spec) {
  const steps = Array.isArray(spec) ? spec : spec?.steps;
  if (!Array.isArray(steps) || !steps.length) throw new Error('The workload is empty: choose at least one operation.');
  const ops = [];
  for (const s of steps) {
    if (!OP_TYPES[s.op]) throw new Error(`Unknown workload operation '${s.op}'.`);
    const n = Math.floor(Number(s.repeat));
    if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid repeat count for '${s.op}'.`);
    for (let i = 0; i < n; i += 1) ops.push(s.op);
  }
  if (!ops.length) throw new Error('The workload is empty: choose at least one operation.');
  if (ops.length > MAX_HORIZON) throw new Error(`The evaluation horizon is limited to ${MAX_HORIZON} operations (got ${ops.length}).`);
  return ops;
}

export const describeWorkload = (ops) => {
  const counts = {};
  for (const o of ops) counts[o] = (counts[o] || 0) + 1;
  return Object.entries(counts).map(([k, v]) => `${OP_TYPES[k].label} ×${v}`).join(', ');
};

export function createRuntimeContext({ edges = [], optById = null, optEdges = null, reorderCount = 0 } = {}) {
  // optEdges: Module 3A dependency edges of the OPTIMIZED program; they replace `edges` once optimization is applied.
  return { edges, optById, optEdges, reorderCount, optimized: false };
}

/** Execute `ops` on `store` (mutating it). Returns counters per factor bucket and measured times. */
export function executeOperations(store, ops, ctx) {
  const R = newCounters(), D = newCounters(), O = newCounters();
  const timeMs = { R: 0, D: 0, O: 0 };
  const byOp = [];
  let violations = 0, moved = 0;
  const t00 = clock();
  for (const op of ops) {
    const t0 = clock();
    let detail = '';
    let factor = OP_TYPES[op].factor;
    if (op === 'analyze') {
      store.sweepReferences(R);
    } else if (op === 'dependency') {
      const r = store.dependencyPass(ctx.edges, D);
      violations += r.violations; detail = `${r.checked} checks`;
    } else if (op === 'reorder') {
      store.sweepReferences(O);
      const strategy = STRATEGIES[ctx.reorderCount % STRATEGIES.length];
      ctx.reorderCount += 1;
      const plan = planReorder(store.toTac().instructions, strategy);
      const res = store.applyOrder(plan.order, O);
      moved += res.moved;
      const v = store.dependencyPass(ctx.edges, D);
      violations += v.violations;
      detail = `${strategy}: ${res.moved} moved`;
    } else if (op === 'optimize') {
      const res = store.applyOptimized(ctx.optById || new Map(), R);
      if (ctx.optById) { ctx.optimized = true; if (ctx.optEdges) ctx.edges = ctx.optEdges; }
      detail = `${res.changed} records rewritten`;
    }
    const dt = clock() - t0;
    timeMs[factor] += dt;
    byOp.push({ op, factor, ms: dt, detail });
  }
  return { R, D, O, timeMs, totalMs: clock() - t00, byOp, violations, moved };
}
