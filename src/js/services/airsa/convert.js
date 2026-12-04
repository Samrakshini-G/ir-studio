/**
 * Actual conversions between Quadruples, Triples and Indirect Triples.
 *
 * Converters work representation-to-representation (never by re-reading the source or TAC)
 * and charge every primitive operation to counter bucket `c`. Failures return structured
 * errors instead of throwing. Instruction identity (`tacIndex`) and temporary names
 * (`defName`) travel with each record so a conversion round-trip is lossless.
 */
import { formatQuadruple } from '../../../../ir/quadruples.js';
import { formatTriple } from '../../../../ir/triples.js';
import { QuadStore, TripleStore, IndirectStore, refOf, REP_NAMES } from './stores.js';
import { newCounters, totalOps, clock } from './counters.js';
import { isTempName } from './tacTools.js';

class ConversionError extends Error {
  constructor(code, message, position = null) { super(message); this.code = code; this.position = position; }
}

export function quadsToTriples(qs, c) {
  const recs = [];
  const labelPos = new Map();
  const tempPos = new Map();
  qs.records.forEach((r, p) => { c.fetch += 1; if (r.kind === 'label') { labelPos.set(r.result, p); c.hashUpdate += 1; } });
  const enc = (v) => {
    if (v == null) return null;
    const s = String(v);
    if (isTempName(s, qs.userNames) && tempPos.has(s)) { c.hashLookup += 1; return `(${tempPos.get(s)})`; }
    return s;
  };
  qs.records.forEach((r, p) => {
    c.fetch += 1;
    const t = { index: p, kind: r.kind, op: r.op, arg1: null, arg2: null, targetIndex: null, targetLabel: null, tacIndex: r.tacIndex, tacText: r.tacText || '', text: '', line: r.line ?? null, column: r.column ?? null, nodeId: r.nodeId ?? null };
    switch (r.kind) {
      case 'copy':
        if (isTempName(r.result, qs.userNames)) { t.arg1 = enc(r.arg1); t.defName = r.result; }
        else { t.arg1 = r.result; t.arg2 = enc(r.arg1); }
        break;
      case 'binary':
      case 'unary':
        if (!isTempName(r.result, qs.userNames)) throw new ConversionError('CONV_LOSSY_RESULT', `Quadruple ${p + 1} (${r.op}) stores its result in '${r.result}', which is not a temporary. Triples cannot represent a named result for this operation.`, p);
        t.arg1 = enc(r.arg1); t.arg2 = r.kind === 'binary' ? enc(r.arg2) : null; t.defName = r.result;
        break;
      case 'label': t.op = 'label'; t.arg1 = r.result; break;
      case 'jump':
      case 'cond_jump': {
        c.hashLookup += 1;
        if (!labelPos.has(r.result)) throw new ConversionError('CONV_UNDEFINED_LABEL', `Jump at quadruple ${p + 1} targets label '${r.result}', which is not defined.`, p);
        const k = labelPos.get(r.result);
        t.targetLabel = r.result; t.targetIndex = k;
        if (r.kind === 'jump') { t.op = 'goto'; t.arg1 = `(${k})`; } else { t.op = 'ifFalse'; t.arg1 = enc(r.arg1); t.arg2 = `(${k})`; }
        break;
      }
      case 'param': t.arg1 = enc(r.arg1); break;
      case 'return': t.arg1 = r.arg1 != null ? enc(r.arg1) : null; break;
      case 'call': t.arg1 = r.arg1; t.arg2 = r.arg2; if (r.result != null) t.defName = r.result; break;
      case 'func_begin': t.arg1 = r.arg1; t.arg2 = r.arg2; break;
      case 'func_end': t.arg1 = r.arg1; break;
      default: throw new ConversionError('CONV_UNSUPPORTED_KIND', `Quadruple ${p + 1} has unsupported kind '${r.kind}'.`, p);
    }
    if (t.defName) { tempPos.set(t.defName, p); c.hashUpdate += 1; }
    c.fieldWrite += 3; c.recordMove += 1;
    t.text = formatTriple(t);
    recs.push(t);
  });
  return new TripleStore({ records: recs, userNames: qs.userNames });
}

export function triplesToQuads(ts, c) {
  const n = ts.records.length;
  const labelIndex = new Map();
  ts.records.forEach((r, p) => { if (r.kind === 'label') labelIndex.set(p, r.arg1); });
  const refd = new Set();
  ts.records.forEach((r) => { for (const key of ['arg1', 'arg2']) { const k = refOf(r[key]); if (k !== null) refd.add(k); } });
  const used = new Set(ts.userNames);
  ts.records.forEach((r) => { if (r.defName) used.add(r.defName); });
  let fresh = 0;
  const alloc = () => { let nm; do { fresh += 1; nm = `t${fresh}`; } while (used.has(nm)); used.add(nm); return nm; };
  const nameAt = new Map();
  ts.records.forEach((r, p) => {
    if (r.defName) nameAt.set(p, r.defName);
    else if ((r.kind === 'binary' || r.kind === 'unary' || ((r.kind === 'call' || r.kind === 'copy') && refd.has(p)))) nameAt.set(p, alloc());
  });
  const dec = (v, p) => {
    const k = refOf(v);
    if (k === null) return v ?? null;
    c.refResolve += 1;
    if (k < 0 || k >= n) throw new ConversionError('CONV_BAD_REFERENCE', `Triple (${p}) references (${k}), which does not exist.`, p);
    if (!nameAt.has(k)) throw new ConversionError('CONV_BAD_REFERENCE', `Triple (${p}) references (${k}), which does not produce a value.`, p);
    return nameAt.get(k);
  };
  const recs = ts.records.map((r, p) => {
    c.fetch += 1;
    const q = { index: p + 1, kind: r.kind, op: r.op, arg1: null, arg2: null, result: null, targetIndex: null, tacIndex: r.tacIndex, tacText: r.tacText || '', text: '', line: r.line ?? null, column: r.column ?? null, nodeId: r.nodeId ?? null };
    switch (r.kind) {
      case 'copy':
        if (r.defName || nameAt.has(p)) { q.result = nameAt.get(p); q.arg1 = dec(r.arg1, p); } else { q.result = r.arg1; q.arg1 = dec(r.arg2, p); }
        break;
      case 'binary': q.result = nameAt.get(p); q.arg1 = dec(r.arg1, p); q.arg2 = dec(r.arg2, p); break;
      case 'unary': q.result = nameAt.get(p); q.arg1 = dec(r.arg1, p); break;
      case 'label': q.op = 'label'; q.result = r.arg1; break;
      case 'jump': case 'cond_jump': {
        const key = r.kind === 'jump' ? 'arg1' : 'arg2';
        const k = refOf(r[key]);
        c.refResolve += 1;
        if (k === null || !labelIndex.has(k)) throw new ConversionError('CONV_UNDEFINED_LABEL', `Jump triple (${p}) does not target a label triple.`, p);
        q.result = labelIndex.get(k); q.targetIndex = k + 1;
        if (r.kind === 'jump') q.op = 'goto'; else { q.op = 'ifFalse'; q.arg1 = dec(r.arg1, p); }
        break;
      }
      case 'param': q.arg1 = dec(r.arg1, p); break;
      case 'return': q.arg1 = r.arg1 != null ? dec(r.arg1, p) : null; break;
      case 'call': q.arg1 = r.arg1; q.arg2 = r.arg2; q.result = nameAt.get(p) ?? null; break;
      case 'func_begin': q.arg1 = r.arg1; q.arg2 = r.arg2; break;
      case 'func_end': q.arg1 = r.arg1; break;
      default: throw new ConversionError('CONV_UNSUPPORTED_KIND', `Triple (${p}) has unsupported kind '${r.kind}'.`, p);
    }
    c.fieldWrite += 4; c.recordMove += 1;
    if (nameAt.has(p)) c.hashUpdate += 1;
    q.text = formatQuadruple(q);
    return q;
  });
  return new QuadStore({ records: recs, userNames: ts.userNames });
}

export function triplesToIndirect(ts, c) {
  const triples = ts.records.map((r) => ({ ...r }));
  const ptrs = triples.map((_, p) => { c.ptrMove += 1; c.hashUpdate += 1; return p; });
  return new IndirectStore({ triples, ptrs, userNames: ts.userNames });
}

export function indirectToTriples(is, c) {
  const n = is.ptrs.length;
  const oldToNew = new Array(n);
  let identity = true;
  const out = new Array(n);
  is.ptrs.forEach((id, p) => {
    c.ptrDeref += 1; c.fetch += 1; c.recordMove += 1; c.fieldWrite += 1; c.hashUpdate += 1;
    oldToNew[id] = p;
    if (id !== p) identity = false;
    out[p] = { ...is.triples[id], index: p };
  });
  if (!identity) {
    for (const r of out) {
      c.fetch += 1;
      for (const key of ['arg1', 'arg2']) {
        const k = refOf(r[key]);
        if (k === null) continue;
        c.hashLookup += 1;
        if (oldToNew[k] === undefined) throw new ConversionError('CONV_BAD_REFERENCE', `Triple (${r.index}) references (${k}), which is not in the pointer table.`, r.index);
        if (oldToNew[k] !== k) { r[key] = `(${oldToNew[k]})`; c.refRewrite += 1; }
      }
      if (r.targetIndex != null && oldToNew[r.targetIndex] !== undefined && oldToNew[r.targetIndex] !== r.targetIndex) { r.targetIndex = oldToNew[r.targetIndex]; c.fieldWrite += 1; }
      r.text = formatTriple(r);
    }
  }
  return new TripleStore({ records: out, userNames: is.userNames });
}

const FROM_TO = {
  quadruples: { triples: (s, c) => quadsToTriples(s, c), indirect: (s, c) => triplesToIndirect(quadsToTriples(s, c), c) },
  triples: { quadruples: (s, c) => triplesToQuads(s, c), indirect: (s, c) => triplesToIndirect(s, c) },
  indirect: { triples: (s, c) => indirectToTriples(s, c), quadruples: (s, c) => triplesToQuads(indirectToTriples(s, c), c) },
};

/**
 * Convert `store` into representation `target`. The input store is never modified.
 * @returns {{success, store, errors, counters, ops, timeMs, from, to}}
 */
export function convertStore(store, target) {
  const counters = newCounters();
  const t0 = clock();
  const base = { from: store.kind, to: target, counters };
  if (store.kind === target) return { ...base, success: true, store: store.clone(), errors: [], ops: 0, timeMs: 0 };
  const fn = FROM_TO[store.kind]?.[target];
  if (!fn) return { ...base, success: false, store: null, errors: [{ code: 'CONV_UNSUPPORTED', message: `No conversion from ${REP_NAMES[store.kind]} to ${REP_NAMES[target] || target}.` }], ops: 0, timeMs: 0 };
  try {
    const out = fn(store.clone(), counters);
    return { ...base, success: true, store: out, errors: [], ops: totalOps(counters), timeMs: clock() - t0 };
  } catch (e) {
    const err = e instanceof ConversionError ? { code: e.code, message: e.message, position: e.position } : { code: 'CONV_INTERNAL', message: `Unexpected error during conversion: ${e?.message || e}` };
    return { ...base, success: false, store: null, errors: [err], ops: totalOps(counters), timeMs: clock() - t0 };
  }
}
