/**
 * Module 4D experimental evaluation.
 *
 * Compares Fixed Quadruples, Fixed Triples, Fixed Indirect Triples and AIRSA on identical programs
 * and identical phase scripts. Operation counts are exact for the executed code; times are measured
 * wall-clock medians (browser/Node timer resolution applies). No result is precomputed or assumed.
 */
import { tokenize } from '../../../../lexer/lexer.js';
import { parseAndAnalyze } from '../../../../parser/index.js';
import * as ir from '../../../../ir/index.js';
import { runApproach, createSession } from './session.js';
import { TEST_CASES, GENERIC_PHASES, generateScalableProgram } from './testPrograms.js';
import { WORKLOAD_PRESETS, expandWorkload, executeOperations, createRuntimeContext } from './workload.js';
import { totalOps } from './counters.js';
import { evaluateCandidates, decideFromCandidates, KINDS, DEFAULT_CONFIG } from './decision.js';
import { scoreCandidates, FACTOR_KEYS } from './costModel.js';
import { analyzeModule3A } from '../module3Analysis.js';

export const APPROACHES = Object.freeze([
  { id: 'fixed-quadruples', label: 'Fixed Quadruples' },
  { id: 'fixed-triples', label: 'Fixed Triples' },
  { id: 'fixed-indirect', label: 'Fixed Indirect Triples' },
  { id: 'airsa', label: 'AIRSA' },
]);

const median = (xs) => { const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Run the full Module 1 -> Module 2 pipeline (same functions the server uses) on a source string. */
export function analyzeSource(source) {
  const lex = tokenize(source);
  const parsed = parseAndAnalyze(lex.tokens, { source });
  const tac = ir.generateTacForAnalysis({ ast: parsed.ast, lexerErrors: lex.errors, syntaxErrors: parsed.syntaxErrors, semanticErrors: parsed.semanticErrors });
  const quadruples = ir.generateQuadruplesForAnalysis(tac);
  const triples = ir.generateTriplesForAnalysis(tac);
  const indirectTriples = ir.generateIndirectTriplesForAnalysis(triples);
  return { success: lex.success && parsed.success, tac, quadruples, triples, indirectTriples, diagnostics: [...lex.errors, ...parsed.diagnostics] };
}

function describeProgram(result, m3) {
  return { instructions: result.tac.instructions.length, temporaries: result.tac.summary?.temporaryCount ?? 0, basicBlocks: m3.basicBlocks.blocks.length, dependencyEdges: m3.dependencies.edges.length };
}

/** Run all four approaches on one program with identical phases; times are medians over `reps` runs. */
export function compareApproaches(result, { phases, reps = 3, config = {}, initial = 'quadruples' }) {
  const m3 = analyzeModule3A(result.tac);
  const out = { meta: describeProgram(result, m3), approaches: {} };
  for (const a of APPROACHES) {
    const runs = [];
    runApproach(result, { approach: a.id, phases, config, initial, module3: m3 }); // untimed warm-up (JIT/cache) — discarded
    for (let i = 0; i < reps; i += 1) runs.push(runApproach(result, { approach: a.id, phases, config, initial, module3: m3 }));
    const r = runs[0];
    out.approaches[a.id] = {
      id: a.id, label: a.label, finalKind: r.finalKind, switches: r.switches,
      storageBytes: r.finalStorage.serializedBytes, peakStorageBytes: r.peakSerializedBytes, estimatedMemoryBytes: r.finalStorage.estimatedMemoryBytes,
      refOps: r.refOps, depOps: r.depOps, reorderOps: r.reorderOps, conversionOps: r.conversionOps, totalOps: r.totalOps,
      processingMs: median(runs.map((x) => x.processingMs)), conversionMs: median(runs.map((x) => x.conversionMs)),
      decisionMs: median(runs.map((x) => x.decisionMs)), decisionOps: r.decisionOps,
      correct: runs.every((x) => x.correct), failures: r.failures, violations: r.violations, moved: r.moved,
      phases: r.phases.map((p) => ({ index: p.index, kind: p.kind, decision: p.decision?.action, switched: !!p.switched })),
    };
  }
  return out;
}

export async function runCaseSuite({ cases = TEST_CASES, extra = null, reps = 3, config = {}, initial = 'quadruples', onProgress } = {}) {
  const list = [...cases];
  if (extra) list.push(extra);
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    const tc = list[i];
    onProgress?.(`Case ${i + 1}/${list.length}: ${tc.title}`);
    await tick();
    const result = tc.analysis || analyzeSource(tc.source);
    if (!result.tac?.success) { out.push({ id: tc.id, title: tc.title, category: tc.category, error: 'Program did not analyze cleanly; skipped.' }); continue; }
    out.push({ id: tc.id, title: tc.title, category: tc.category, description: tc.description, phases: tc.phases || GENERIC_PHASES, ...compareApproaches(result, { phases: tc.phases || GENERIC_PHASES, reps, config, initial }) });
  }
  return out;
}

/** Scalability: same phase script, growing program size. Reports ops/time per approach and log-log growth exponent. */
export async function runScalability({ sizes = [8, 16, 32, 64, 128], reps = 3, config = {}, initial = 'quadruples', onProgress } = {}) {
  const points = [];
  for (const n of sizes) {
    onProgress?.(`Scalability: ${n} independent statements`);
    await tick();
    const result = analyzeSource(generateScalableProgram(n));
    if (!result.tac?.success) continue;
    const cmp = compareApproaches(result, { phases: GENERIC_PHASES, reps, config, initial });
    points.push({ n, instructions: cmp.meta.instructions, approaches: cmp.approaches });
  }
  const slope = (xs, ys) => {
    const pts = xs.map((x, i) => [Math.log(x), Math.log(Math.max(ys[i], 1e-9))]);
    const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length, my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const num = pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0), den = pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
    return den > 0 ? num / den : NaN;
  };
  const exponents = {};
  for (const a of APPROACHES) {
    exponents[a.id] = {
      ops: slope(points.map((p) => p.instructions), points.map((p) => p.approaches[a.id].totalOps)),
      time: slope(points.map((p) => p.instructions), points.map((p) => p.approaches[a.id].processingMs)),
    };
  }
  return { points, exponents };
}

/* ------------------------------------------------------------- weight experiments */
export function weightGrid(step = 0.1) {
  const n = Math.round(1 / step), grid = [];
  for (let a = 0; a <= n; a += 1) for (let b = 0; b <= n - a; b += 1) for (let c = 0; c <= n - a - b; c += 1) {
    grid.push({ storage: a * step, references: b * step, dependencies: c * step, reordering: (n - a - b - c) * step });
  }
  return grid;
}

/**
 * Weight sensitivity: for each case, evaluate candidates once on the program's native Quadruples
 * (preset workload) and re-apply the decision rule to every weight vector on a grid.
 */
export async function weightSensitivity({ cases = TEST_CASES, presetId = 'mixed', config = {}, onProgress } = {}) {
  const grid = weightGrid(0.1);
  const rows = [];
  for (const tc of cases) {
    onProgress?.(`Weight sensitivity: ${tc.title}`);
    await tick();
    const result = tc.analysis || analyzeSource(tc.source);
    if (!result.tac?.success) continue;
    const session = createSession(result);
    const ops = expandWorkload(WORKLOAD_PRESETS[presetId]);
    const ev = evaluateCandidates({ store: session.store, edges: session.edges, optById: session.optById, optEdges: session.optEdges, ops });
    const tally = { retain: 0, quadruples: 0, triples: 0, indirect: 0 };
    for (const w of grid) {
      const d = decideFromCandidates({ candidates: ev.candidates, currentKind: session.store.kind, ops, config: { ...DEFAULT_CONFIG, ...config, weights: w } });
      if (d.action === 'retain') tally.retain += 1; else tally[d.selected] += 1;
    }
    rows.push({ id: tc.id, title: tc.title, vectors: grid.length, retainShare: tally.retain / grid.length, switchShares: { triples: tally.triples / grid.length, indirect: tally.indirect / grid.length }, factors: Object.fromEntries(ev.candidates.map((c) => [c.kind, c.factors])) });
  }
  return { presetId, rows };
}

/**
 * Weight calibration against MEASURED processing time. For each (program, workload) pair the three
 * native representations execute the workload; the ground-truth best is the fastest median time.
 * Every weight vector on the grid is scored by how often its cost model (no conversion term: each
 * representation starts native) picks the measured-fastest representation.
 */
export async function calibrateWeights({ sizes = [24, 48, 96], presets = ['analysis', 'reordering', 'dependency', 'mixed', 'optimization'], reps = 5, tolerance = 0.05, onProgress } = {}) {
  const grid = weightGrid(0.1);
  const items = [];
  for (const n of sizes) {
    const result = analyzeSource(generateScalableProgram(n));
    if (!result.tac?.success) continue;
    const m3 = analyzeModule3A(result.tac);
    for (const pid of presets) {
      onProgress?.(`Calibration: ${n} statements, ${WORKLOAD_PRESETS[pid].label}`);
      await tick();
      const ops = expandWorkload(WORKLOAD_PRESETS[pid]);
      const per = {};
      for (const kind of KINDS) {
        const times = []; let factors = null;
        for (let i = 0; i < reps; i += 1) {
          const session = createSession(result, { initial: kind, module3: m3 });
          const bytes = new TextEncoder().encode(session.store.serializedPayload()).length;
          const run = executeOperations(session.store, ops, createRuntimeContext({ edges: session.edges, optById: session.optById, optEdges: session.optEdges }));
          times.push(run.totalMs);
          factors = { S: bytes, R: totalOps(run.R), D: totalOps(run.D), O: totalOps(run.O) };
        }
        per[kind] = { ms: median(times), factors, conversion: { ops: 0 } };
      }
      const best = Math.min(...KINDS.map((k) => per[k].ms));
      const winners = KINDS.filter((k) => per[k].ms <= best * (1 + tolerance));
      items.push({ n, preset: pid, per, winners, decisive: winners.length === 1 });
    }
  }
  const decisive = items.filter((it) => it.decisive);
  const scoreVector = (w) => {
    let hit = 0;
    for (const it of decisive) {
      const scored = scoreCandidates(KINDS.map((k) => ({ kind: k, factors: it.per[k].factors, conversion: it.per[k].conversion })), { weights: w }).candidates;
      const pick = [...scored].sort((a, b) => a.switchCost - b.switchCost)[0].kind;
      if (pick === it.winners[0]) hit += 1;
    }
    return decisive.length ? hit / decisive.length : NaN;
  };
  const dist = (w) => Math.hypot(...Object.values(w).map((x) => x - 0.25));
  const scored = grid.map((w) => ({ weights: w, agreement: scoreVector(w) }));
  scored.sort((a, b) => b.agreement - a.agreement || dist(a.weights) - dist(b.weights));
  const uniform = scored.find((s) => Object.values(s.weights).every((x) => Math.abs(x - 0.25) < 1e-9)) || { weights: { storage: .25, references: .25, dependencies: .25, reordering: .25 }, agreement: scoreVector({ storage: .25, references: .25, dependencies: .25, reordering: .25 }) };
  return { items, decisiveCount: decisive.length, totalCount: items.length, best: scored[0], top: scored.slice(0, 5), uniform, tolerance, reps, vectors: grid.length };
}
