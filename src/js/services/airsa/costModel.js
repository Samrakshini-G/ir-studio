/**
 * AIRSA cost model.
 *
 *   C(R) = ws*S' + wr*R' + wd*D' + wo*O'
 *
 * S  storage        measured serialized payload bytes of the representation (at horizon start)
 * R  references     counted primitive operations executed for reference handling in the horizon
 * D  dependencies   counted primitive operations executed for dependency management
 * O  reordering     counted primitive operations executed for instruction reordering
 * X' = X / max over the candidate representations (so every factor lies in [0,1] and units cancel)
 *
 * Switch cost of moving to candidate c:  SwitchCost(c) = Conversion'(c) + C(c)
 *   Conversion'(c) = lambda * (wr + wd + wo) * convOps(c) / max_c(R+D+O)
 * i.e. conversion work is expressed in the same primitive-operation unit as the horizon work and
 * weighted like the operation factors it consists of. lambda = conversionWeight (default 1).
 */
export const FACTOR_KEYS = Object.freeze(['S', 'R', 'D', 'O']);
export const FACTOR_INFO = Object.freeze({
  S: { name: 'Storage', weight: 'storage', unit: 'bytes', measure: 'Measured: UTF-8 bytes of the serialized representation payload (op/args fields, pointer table). Not process memory.' },
  R: { name: 'Reference handling', weight: 'references', unit: 'ops', measure: 'Counted: fetches, hash lookups, pointer dereferences and reference rewrites executed for analyze and optimize operations.' },
  D: { name: 'Dependency management', weight: 'dependencies', unit: 'ops', measure: 'Counted: operations executed to verify Module 3A dependency edges and reference ordering in the representation.' },
  O: { name: 'Instruction reordering', weight: 'reordering', unit: 'ops', measure: 'Counted: operations executed to plan and apply dependency-safe reordering, incl. reference updates and pointer-list changes.' },
});

/**
 * Default weights, derived from the Module 4D weight-calibration experiment (see README):
 * measured processing time agreed best with the vector (storage 0, references 0.3, dependencies 0.3,
 * reordering 0.4) in repeated runs, whereas uniform weights agreed far less. Storage cannot influence
 * processing time, so the calibration alone would set ws = 0; a 0.10 storage floor is kept so storage
 * still acts as a tie-breaker, and the remaining 0.90 is split in the calibrated 3:3:4 ratio.
 * This is an evidence-based starting point from one machine and one workload family, not a universal optimum:
 * re-run the calibration in Module 4D to re-derive weights for another environment.
 */
export const DEFAULT_WEIGHTS = Object.freeze({ storage: 0.10, references: 0.27, dependencies: 0.27, reordering: 0.36 });

export function normalizeWeights(w = {}) {
  const raw = {};
  for (const k of Object.keys(DEFAULT_WEIGHTS)) {
    const v = Number(w[k]);
    raw[k] = Number.isFinite(v) && v >= 0 ? v : DEFAULT_WEIGHTS[k];
  }
  const sum = Object.values(raw).reduce((a, b) => a + b, 0);
  if (sum <= 0) return { ...DEFAULT_WEIGHTS };
  const out = {};
  for (const k of Object.keys(raw)) out[k] = raw[k] / sum;
  return out;
}

/** Score evaluated candidates (each with factors {S,R,D,O} and conversion.ops). Mutates and returns them. */
export function scoreCandidates(candidates, { weights, conversionWeight = 1 } = {}) {
  const w = normalizeWeights(weights);
  const ok = candidates.filter((c) => !c.error);
  const max = {};
  for (const k of FACTOR_KEYS) max[k] = Math.max(0, ...ok.map((c) => c.factors[k]));
  const opsOf = (c) => c.factors.R + c.factors.D + c.factors.O;
  const opsMax = Math.max(0, ...ok.map(opsOf));
  for (const c of ok) {
    c.normalized = {}; c.contribution = {};
    let base = 0;
    for (const k of FACTOR_KEYS) {
      c.normalized[k] = max[k] > 0 ? c.factors[k] / max[k] : 0;
      c.contribution[k] = w[FACTOR_INFO[k].weight] * c.normalized[k];
      base += c.contribution[k];
    }
    c.operationTotal = opsOf(c);
    c.baseScore = base;
    c.conversionPenalty = opsMax > 0 ? conversionWeight * (w.references + w.dependencies + w.reordering) * (c.conversion.ops / opsMax) : 0;
    c.switchCost = c.baseScore + c.conversionPenalty;
  }
  return { candidates, weights: w, max, opsMax };
}
