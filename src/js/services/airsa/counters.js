/**
 * AIRSA primitive-operation counters.
 *
 * Every representation store (Quadruples, Triples, Indirect Triples) charges the
 * primitive operations it actually executes to a counter bucket. Unit cost model:
 * one counted primitive operation = 1 unit. Counters are exact for the executed
 * code path; they are not CPU cycles. Wall-clock time is measured separately.
 */
export const COUNTER_KEYS = Object.freeze([
  'fetch', 'ptrDeref', 'hashLookup', 'hashUpdate', 'refResolve',
  'refRewrite', 'recordMove', 'ptrMove', 'fieldWrite', 'compare',
]);

export const COUNTER_LABELS = Object.freeze({
  fetch: 'Record fetches (read one instruction record by position)',
  ptrDeref: 'Pointer dereferences (Indirect Triples pointer table)',
  hashLookup: 'Hash lookups (name/identity -> record or position)',
  hashUpdate: 'Hash-table updates (maintaining name/position maps)',
  refResolve: 'Positional reference resolutions, e.g. (3) -> triple 3',
  refRewrite: 'Reference/operand rewrites',
  recordMove: 'Records moved/emitted to a new slot',
  ptrMove: 'Pointer-table slots rewritten',
  fieldWrite: 'Individual field writes (renumbering, operand edits)',
  compare: 'Legality / dependency comparisons',
});

export const newCounters = () => {
  const c = {};
  for (const k of COUNTER_KEYS) c[k] = 0;
  return c;
};
export const totalOps = (c) => COUNTER_KEYS.reduce((s, k) => s + (c?.[k] || 0), 0);
export function addInto(target, src) {
  for (const k of COUNTER_KEYS) target[k] += src?.[k] || 0;
  return target;
}
export const cloneCounters = (c) => ({ ...c });
export const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
