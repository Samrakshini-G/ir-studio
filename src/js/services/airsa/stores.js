/**
 * Instrumented representation stores for AIRSA.
 *
 * Each store holds the REAL Module 2 data for one representation and implements the same
 * operations with the representation's own reference mechanism, charging primitive
 * operations to a counter bucket `c` (see counters.js):
 *
 *   Quadruples       operands are NAMES; temps resolve through a name->position hash (tempDefs).
 *   Triples          operands are POSITIONAL references "(k)"; moving a triple rewrites its consumers.
 *   Indirect Triples positional references address a stable triple array; execution order is a
 *                    separate pointer table, so reordering only permutes pointers.
 *
 * Record identity across conversions/reordering is `tacIndex` (the original TAC instruction index).
 */
import { formatQuadruple } from '../../../../ir/quadruples.js';
import { formatTriple } from '../../../../ir/triples.js';
import { formatInstruction } from '../../../../ir/tac.js';
import { isTempName } from './tacTools.js';

const REF_RE = /^\((\d+)\)$/;
export const refOf = (v) => {
  if (typeof v !== 'string') return null;
  const m = REF_RE.exec(v);
  return m ? Number(m[1]) : null;
};
const nz = (v) => (v === undefined ? null : v);
const WORD = 8; // bytes per machine word in the estimated-memory model
const toSet = (u) => (u instanceof Set ? u : new Set(u || []));

export const REP_NAMES = Object.freeze({ quadruples: 'Quadruples', triples: 'Triples', indirect: 'Indirect Triples' });

/** Value references of a triple record (jump targets are control references, not data dependencies). */
function valueRefs(rec) {
  if (rec.kind === 'jump') return [];
  if (rec.kind === 'cond_jump') return [rec.arg1];
  return [rec.arg1, rec.arg2];
}

/** Encode a (possibly optimized) TAC instruction into triple fields, charging reference resolution. */
function encodeTripleFields(ins, lookupTemp, userNames, c) {
  const enc = (v) => {
    if (v == null) return null;
    const s = String(v);
    if (isTempName(s, userNames)) {
      c.hashLookup += 1;
      const k = lookupTemp(s);
      if (k !== undefined) return `(${k})`;
    }
    return s;
  };
  switch (ins.kind) {
    case 'copy': return isTempName(ins.result, userNames)
      ? { op: '=', arg1: enc(ins.arg1), arg2: null }
      : { op: '=', arg1: ins.result, arg2: enc(ins.arg1) };
    case 'binary': return { op: ins.op, arg1: enc(ins.arg1), arg2: enc(ins.arg2) };
    case 'unary': return { op: ins.op, arg1: enc(ins.arg1), arg2: null };
    case 'cond_jump': return { op: 'ifFalse', arg1: enc(ins.arg1), arg2: undefined };
    case 'param': return { op: 'param', arg1: enc(ins.arg1), arg2: null };
    case 'return': return { op: 'return', arg1: ins.arg1 != null ? enc(ins.arg1) : null, arg2: null };
    default: return null;
  }
}

/** Decode triple-style records into TAC. `at(pos)` returns the record at execution position pos. */
function decodeTriples(n, at, byRef, userNames) {
  const errors = [];
  const used = new Set(userNames);
  const defs = new Map();
  for (let p = 0; p < n; p += 1) { const r = at(p); if (r.defName) used.add(r.defName); }
  let fresh = 0;
  const alloc = () => { let name; do { fresh += 1; name = `t${fresh}`; } while (used.has(name)); used.add(name); return name; };
  const referenced = new Set();
  for (let p = 0; p < n; p += 1) for (const v of valueRefs(at(p))) { const k = refOf(v); if (k !== null) referenced.add(k); }
  const nameOf = new Map();
  for (let p = 0; p < n; p += 1) {
    const r = at(p);
    const producesValue = r.defName || r.kind === 'binary' || r.kind === 'unary' || (r.kind === 'call' && referenced.has(r.index)) || (r.kind === 'copy' && referenced.has(r.index));
    if (producesValue) nameOf.set(r, r.defName || alloc());
  }
  const dec = (v, p) => {
    const k = refOf(v);
    if (k === null) return v;
    const target = byRef(k);
    if (!target || !nameOf.has(target)) { errors.push({ code: 'CONV_BAD_REFERENCE', position: p, message: `Instruction at position ${p + 1} references (${k}), which does not produce a value.` }); return v; }
    return nameOf.get(target);
  };
  const labelName = (v, p) => {
    const k = refOf(v);
    const target = k === null ? null : byRef(k);
    if (!target || target.kind !== 'label') { errors.push({ code: 'CONV_UNDEFINED_LABEL', position: p, message: `Jump at position ${p + 1} targets ${v}, which is not a label.` }); return null; }
    return target.arg1;
  };
  const out = [];
  for (let p = 0; p < n; p += 1) {
    const r = at(p);
    const ins = { index: p + 1, id: r.tacIndex, kind: r.kind, op: r.op, arg1: null, arg2: null, result: null };
    switch (r.kind) {
      case 'copy':
        if (r.defName) { ins.result = r.defName; ins.arg1 = dec(r.arg1, p); } else { ins.result = r.arg1; ins.arg1 = dec(r.arg2, p); }
        break;
      case 'binary': ins.result = nameOf.get(r); ins.arg1 = dec(r.arg1, p); ins.arg2 = dec(r.arg2, p); break;
      case 'unary': ins.result = nameOf.get(r); ins.arg1 = dec(r.arg1, p); break;
      case 'label': ins.op = 'label'; ins.result = r.arg1; break;
      case 'jump': ins.op = 'goto'; ins.result = labelName(r.arg1, p); break;
      case 'cond_jump': ins.op = 'ifFalse'; ins.arg1 = dec(r.arg1, p); ins.result = labelName(r.arg2, p); break;
      case 'param': ins.arg1 = dec(r.arg1, p); break;
      case 'call': ins.arg1 = r.arg1; ins.arg2 = r.arg2; ins.result = nameOf.get(r) ?? null; break;
      case 'return': ins.arg1 = r.arg1 != null ? dec(r.arg1, p) : null; break;
      case 'func_begin': ins.arg1 = r.arg1; ins.arg2 = r.arg2; break;
      case 'func_end': ins.arg1 = r.arg1; break;
      default: errors.push({ code: 'CONV_UNSUPPORTED_KIND', position: p, message: `Unsupported instruction kind '${r.kind}' at position ${p + 1}.` });
    }
    ins.text = formatInstruction(ins);
    out.push(ins);
  }
  return { instructions: out, errors };
}

/* ------------------------------------------------------------------ Quadruples */
export class QuadStore {
  constructor({ records, userNames }) {
    this.kind = 'quadruples';
    this.records = records;
    this.userNames = toSet(userNames);
    this.rebuildMaps();
  }

  static fromModule2(quadResult, userNames) {
    const records = (quadResult?.quadruples || []).map((q) => ({ ...q }));
    return new QuadStore({ records, userNames });
  }

  rebuildMaps() {
    this.tempPos = new Map(); this.labelPos = new Map(); this.idPos = new Map();
    this.records.forEach((r, p) => {
      this.idPos.set(r.tacIndex, p);
      if (r.kind === 'label') this.labelPos.set(r.result, p);
      else if (r.result != null && r.kind !== 'jump' && r.kind !== 'cond_jump' && isTempName(r.result, this.userNames) && !this.tempPos.has(r.result)) this.tempPos.set(r.result, p);
    });
  }

  get length() { return this.records.length; }
  clone() { return new QuadStore({ records: this.records.map((r) => ({ ...r })), userNames: new Set(this.userNames) }); }
  isRef(v) { return typeof v === 'string' && this.tempPos.has(v); }
  serializedPayload() { return JSON.stringify(this.records.map((r) => [r.op, nz(r.arg1), nz(r.arg2), nz(r.result)])); }
  estimatedMemoryBytes() { return (this.records.length * 4 + this.tempPos.size * 2) * WORD; }
  retext(r, p) { r.index = p + 1; r.text = formatQuadruple(r); }

  sweepReferences(c) {
    for (const r of this.records) {
      c.fetch += 1;
      if (this.isRef(r.arg1)) c.hashLookup += 1;
      if (this.isRef(r.arg2)) c.hashLookup += 1;
      if (r.kind === 'jump' || r.kind === 'cond_jump') c.hashLookup += 1; // label name -> label record
    }
  }

  dependencyPass(edges, c) {
    let violations = 0, checked = 0;
    for (const e of edges) {
      c.hashLookup += 2; c.compare += 1;
      const pf = this.idPos.get(e.from), pt = this.idPos.get(e.to);
      if (pf === undefined || pt === undefined) { violations += 1; continue; }
      checked += 1;
      if (e.from < e.to && pf >= pt) violations += 1;
    }
    this.records.forEach((r, p) => {
      c.fetch += 1;
      for (const v of valueRefs(r)) if (this.isRef(v)) {
        c.hashLookup += 1; c.compare += 1; checked += 1;
        if (this.tempPos.get(v) >= p) violations += 1;
      }
    });
    return { violations, checked };
  }

  applyOrder(order, c) {
    const old = this.records;
    const next = new Array(old.length);
    let moved = 0;
    for (let p = 0; p < old.length; p += 1) {
      next[p] = old[order[p]];
      if (order[p] !== p) {
        moved += 1; c.recordMove += 1; c.fieldWrite += 1; // renumber `index`
        const r = next[p];
        this.idPos.set(r.tacIndex, p); c.hashUpdate += 1;
        if (r.result != null && this.tempPos.get(r.result) !== undefined && r.kind !== 'label') { this.tempPos.set(r.result, p); c.hashUpdate += 1; }
      }
    }
    this.records = next;
    for (let p = 0; p < next.length; p += 1) if (order[p] !== p) this.retext(next[p], p);
    return { moved };
  }

  applyOptimized(optById, c) {
    let changed = 0;
    this.records.forEach((r, p) => {
      c.fetch += 1;
      const o = optById.get(r.tacIndex);
      if (!o) return;
      c.compare += 1;
      let touched = false;
      for (const f of ['kind', 'op', 'arg1', 'arg2', 'result']) {
        if (nz(r[f]) !== nz(o[f])) {
          if ((f === 'arg1' || f === 'arg2') && this.isRef(r[f]) && !this.isRef(nz(o[f]))) c.refRewrite += 1;
          r[f] = nz(o[f]); c.fieldWrite += 1; touched = true;
        }
      }
      if (touched) { changed += 1; this.retext(r, p); }
    });
    return { changed };
  }

  toTac() {
    const instructions = this.records.map((r, p) => {
      const ins = { index: p + 1, id: r.tacIndex, kind: r.kind, op: r.op, arg1: nz(r.arg1), arg2: nz(r.arg2), result: nz(r.result) };
      ins.text = formatInstruction(ins);
      return ins;
    });
    return { instructions, errors: [] };
  }

  integrityErrors() {
    const errs = [];
    const ids = new Set();
    this.records.forEach((r, p) => {
      if (r.index !== p + 1) errs.push(`quadruple at position ${p + 1} is numbered ${r.index}`);
      if (ids.has(r.tacIndex)) errs.push(`duplicate instruction identity ${r.tacIndex}`);
      ids.add(r.tacIndex);
      if (r.kind === 'jump' || r.kind === 'cond_jump') {
        const lp = this.labelPos.get(r.result);
        if (lp === undefined) errs.push(`jump at ${p + 1} targets undefined label ${r.result}`);
        else if (r.targetIndex !== lp + 1) errs.push(`jump at ${p + 1} has stale target index ${r.targetIndex} (label is at ${lp + 1})`);
      }
    });
    this.records.forEach((r, p) => {
      for (const v of valueRefs(r)) if (this.isRef(v) && this.tempPos.get(v) >= p) errs.push(`quadruple ${p + 1} reads ${v} before it is defined`);
    });
    return errs;
  }

  displayRows() {
    return this.records.map((r, p) => ({ pos: p + 1, cells: [String(p + 1), r.op, r.arg1 ?? '—', r.arg2 ?? '—', r.result ?? '—'], id: r.tacIndex, text: r.text || formatQuadruple(r) }));
  }
  displayColumns() { return ['#', 'op', 'arg1', 'arg2', 'result']; }
}

/* -------------------------------------------------------------------- Triples */
export class TripleStore {
  constructor({ records, userNames }) {
    this.kind = 'triples';
    this.records = records;
    this.userNames = toSet(userNames);
    this.rebuildMaps();
  }

  static fromModule2(tripleResult, userNames) {
    const records = (tripleResult?.triples || []).map((t) => ({ ...t }));
    for (const [name, idx] of Object.entries(tripleResult?.tempDefs || {})) if (records[idx] && !records[idx].defName) records[idx].defName = name;
    return new TripleStore({ records, userNames });
  }

  rebuildMaps() {
    this.defPos = new Map(); this.idPos = new Map();
    this.records.forEach((r, p) => {
      this.idPos.set(r.tacIndex, p);
      if (r.defName) this.defPos.set(r.defName, p);
    });
  }

  get length() { return this.records.length; }
  clone() { return new TripleStore({ records: this.records.map((r) => ({ ...r })), userNames: new Set(this.userNames) }); }
  serializedPayload() { return JSON.stringify(this.records.map((r) => [r.op, nz(r.arg1), nz(r.arg2)])); }
  estimatedMemoryBytes() { return this.records.length * 3 * WORD; }
  retext(r, p) { r.index = p; r.text = formatTriple(r); }

  sweepReferences(c) {
    for (const r of this.records) {
      c.fetch += 1;
      if (refOf(r.arg1) !== null) c.refResolve += 1;
      if (refOf(r.arg2) !== null) c.refResolve += 1;
    }
  }

  dependencyPass(edges, c) {
    let violations = 0, checked = 0;
    for (const e of edges) {
      c.hashLookup += 2; c.compare += 1;
      const pf = this.idPos.get(e.from), pt = this.idPos.get(e.to);
      if (pf === undefined || pt === undefined) { violations += 1; continue; }
      checked += 1;
      if (e.from < e.to && pf >= pt) violations += 1;
    }
    this.records.forEach((r, p) => {
      c.fetch += 1;
      for (const v of valueRefs(r)) {
        const k = refOf(v);
        if (k === null) continue;
        c.refResolve += 1; c.compare += 1; checked += 1;
        if (k >= p) violations += 1;
      }
    });
    return { violations, checked };
  }

  applyOrder(order, c) {
    const n = this.records.length;
    const oldToNew = new Array(n);
    let lo = n;
    for (let p = 0; p < n; p += 1) { oldToNew[order[p]] = p; if (order[p] !== p && p < lo) lo = p; }
    const next = new Array(n);
    let moved = 0;
    for (let p = 0; p < n; p += 1) {
      next[p] = this.records[order[p]];
      if (order[p] !== p) {
        moved += 1; c.recordMove += 1; c.fieldWrite += 1;
        const r = next[p];
        this.idPos.set(r.tacIndex, p); c.hashUpdate += 1;
        if (r.defName) { this.defPos.set(r.defName, p); c.hashUpdate += 1; }
      }
    }
    this.records = next;
    for (let p = lo; p < n; p += 1) {
      const r = next[p];
      c.fetch += 1;
      for (const key of ['arg1', 'arg2']) {
        const k = refOf(r[key]);
        if (k === null) continue;
        c.refResolve += 1;
        if (oldToNew[k] !== k) { r[key] = `(${oldToNew[k]})`; c.refRewrite += 1; }
      }
      if (r.targetIndex != null && oldToNew[r.targetIndex] !== r.targetIndex) { r.targetIndex = oldToNew[r.targetIndex]; c.fieldWrite += 1; }
      this.retext(r, p);
    }
    return { moved };
  }

  applyOptimized(optById, c) {
    let changed = 0;
    this.records.forEach((r, p) => {
      c.fetch += 1;
      const o = optById.get(r.tacIndex);
      if (!o) return;
      c.compare += 1;
      const f = encodeTripleFields(o, (name) => this.defPos.get(name), this.userNames, c);
      if (!f) return;
      let touched = false;
      if (r.kind !== o.kind) { r.kind = o.kind; c.fieldWrite += 1; touched = true; }
      for (const key of ['op', 'arg1', 'arg2']) {
        if (f[key] === undefined) continue;
        if (nz(r[key]) !== nz(f[key])) {
          if (refOf(r[key]) !== null && refOf(f[key]) === null) c.refRewrite += 1;
          r[key] = nz(f[key]); c.fieldWrite += 1; touched = true;
        }
      }
      if (touched) { changed += 1; this.retext(r, p); }
    });
    return { changed };
  }

  toTac() { return decodeTriples(this.records.length, (p) => this.records[p], (k) => this.records[k], this.userNames); }

  integrityErrors() {
    const errs = [];
    const ids = new Set();
    this.records.forEach((r, p) => {
      if (r.index !== p) errs.push(`triple at position ${p} is numbered ${r.index}`);
      if (ids.has(r.tacIndex)) errs.push(`duplicate instruction identity ${r.tacIndex}`);
      ids.add(r.tacIndex);
      for (const v of valueRefs(r)) {
        const k = refOf(v);
        if (k === null) continue;
        if (k < 0 || k >= this.records.length) errs.push(`triple ${p} references (${k}), which does not exist`);
        else if (k >= p) errs.push(`triple ${p} references (${k}) which is not earlier in execution order`);
      }
      if (r.kind === 'jump' || r.kind === 'cond_jump') {
        const k = refOf(r.kind === 'jump' ? r.arg1 : r.arg2);
        if (k === null || !this.records[k] || this.records[k].kind !== 'label') errs.push(`jump triple ${p} does not target a label triple`);
        else if (r.targetIndex !== k) errs.push(`jump triple ${p} has stale target index ${r.targetIndex} (label is (${k}))`);
      }
    });
    return errs;
  }

  displayRows() { return this.records.map((r, p) => ({ pos: p, cells: [`(${p})`, r.op, r.arg1 ?? '—', r.arg2 ?? '—'], id: r.tacIndex, text: r.text || formatTriple(r) })); }
  displayColumns() { return ['#', 'op', 'arg1', 'arg2']; }
}

/* ---------------------------------------------------------- Indirect Triples */
export class IndirectStore {
  /** triples: array indexed by stable triple id (record.index === id). ptrs[pos] = triple id. */
  constructor({ triples, ptrs, userNames }) {
    this.kind = 'indirect';
    this.triples = triples;
    this.ptrs = ptrs;
    this.userNames = toSet(userNames);
    this.rebuildMaps();
  }

  static fromModule2(indirectResult, userNames, tripleResult) {
    const src = tripleResult?.triples || indirectResult?.triples || [];
    const triples = src.map((t) => ({ ...t }));
    for (const [name, idx] of Object.entries(tripleResult?.tempDefs || {})) if (triples[idx] && !triples[idx].defName) triples[idx].defName = name;
    const ptrs = (indirectResult?.pointers || []).map((p) => p.tripleIndex);
    return new IndirectStore({ triples, ptrs, userNames });
  }

  rebuildMaps() {
    this.defId = new Map(); this.idPos = new Map();
    this.ptrs.forEach((id, p) => { this.idPos.set(this.triples[id]?.tacIndex, p); });
    this.triples.forEach((r) => { if (r.defName) this.defId.set(r.defName, r.index); });
  }

  get length() { return this.ptrs.length; }
  clone() { return new IndirectStore({ triples: this.triples.map((r) => ({ ...r })), ptrs: [...this.ptrs], userNames: new Set(this.userNames) }); }
  serializedPayload() { return JSON.stringify({ p: this.ptrs, t: this.triples.map((r) => [r.op, nz(r.arg1), nz(r.arg2)]) }); }
  estimatedMemoryBytes() { return (this.triples.length * 3 + this.ptrs.length) * WORD; }

  sweepReferences(c) {
    for (const id of this.ptrs) {
      c.ptrDeref += 1; c.fetch += 1;
      const r = this.triples[id];
      if (refOf(r.arg1) !== null) c.refResolve += 1;
      if (refOf(r.arg2) !== null) c.refResolve += 1;
    }
  }

  dependencyPass(edges, c) {
    let violations = 0, checked = 0;
    for (const e of edges) {
      c.hashLookup += 2; c.compare += 1;
      const pf = this.idPos.get(e.from), pt = this.idPos.get(e.to);
      if (pf === undefined || pt === undefined) { violations += 1; continue; }
      checked += 1;
      if (e.from < e.to && pf >= pt) violations += 1;
    }
    this.ptrs.forEach((id, p) => {
      c.ptrDeref += 1; c.fetch += 1;
      for (const v of valueRefs(this.triples[id])) {
        const k = refOf(v);
        if (k === null) continue;
        c.refResolve += 1; c.hashLookup += 1; c.compare += 1; checked += 1;
        if (this.idPos.get(this.triples[k].tacIndex) >= p) violations += 1;
      }
    });
    return { violations, checked };
  }

  applyOrder(order, c) {
    const old = this.ptrs;
    const next = new Array(old.length);
    let moved = 0;
    for (let p = 0; p < old.length; p += 1) {
      next[p] = old[order[p]];
      if (order[p] !== p) { moved += 1; c.ptrMove += 1; this.idPos.set(this.triples[next[p]].tacIndex, p); c.hashUpdate += 1; }
    }
    this.ptrs = next;
    return { moved };
  }

  applyOptimized(optById, c) {
    let changed = 0;
    this.ptrs.forEach((id) => {
      c.ptrDeref += 1; c.fetch += 1;
      const r = this.triples[id];
      const o = optById.get(r.tacIndex);
      if (!o) return;
      c.compare += 1;
      const f = encodeTripleFields(o, (name) => this.defId.get(name), this.userNames, c);
      if (!f) return;
      let touched = false;
      if (r.kind !== o.kind) { r.kind = o.kind; c.fieldWrite += 1; touched = true; }
      for (const key of ['op', 'arg1', 'arg2']) {
        if (f[key] === undefined) continue;
        if (nz(r[key]) !== nz(f[key])) {
          if (refOf(r[key]) !== null && refOf(f[key]) === null) c.refRewrite += 1;
          r[key] = nz(f[key]); c.fieldWrite += 1; touched = true;
        }
      }
      if (touched) { changed += 1; r.text = formatTriple(r); }
    });
    return { changed };
  }

  toTac() { return decodeTriples(this.ptrs.length, (p) => this.triples[this.ptrs[p]], (k) => this.triples[k], this.userNames); }

  integrityErrors() {
    const errs = [];
    const n = this.triples.length;
    if (this.ptrs.length !== n) errs.push(`pointer table has ${this.ptrs.length} entries for ${n} triples`);
    const seen = new Set(this.ptrs);
    if (seen.size !== this.ptrs.length) errs.push('pointer table contains duplicate pointers');
    for (const id of this.ptrs) if (!(id >= 0 && id < n)) errs.push(`pointer ${id} does not reference an existing triple`);
    if (errs.length) return errs;
    this.triples.forEach((r, id) => { if (r.index !== id) errs.push(`triple slot ${id} is numbered ${r.index}`); });
    const pos = new Map(this.ptrs.map((id, p) => [id, p]));
    this.ptrs.forEach((id, p) => {
      const r = this.triples[id];
      for (const v of valueRefs(r)) {
        const k = refOf(v);
        if (k === null) continue;
        if (!this.triples[k]) errs.push(`triple (${id}) references (${k}), which does not exist`);
        else if (pos.get(k) >= p) errs.push(`triple (${id}) references (${k}) which does not execute earlier`);
      }
      if (r.kind === 'jump' || r.kind === 'cond_jump') {
        const k = refOf(r.kind === 'jump' ? r.arg1 : r.arg2);
        if (k === null || !this.triples[k] || this.triples[k].kind !== 'label') errs.push(`jump triple (${id}) does not target a label triple`);
      }
    });
    return errs;
  }

  displayRows() {
    return this.ptrs.map((id, p) => {
      const r = this.triples[id];
      return { pos: p, cells: [String(p), `(${id})`, r.op, r.arg1 ?? '—', r.arg2 ?? '—'], id: r.tacIndex, text: `ptr ${p} → (${id}) ${r.text || formatTriple(r)}` };
    });
  }
  displayColumns() { return ['ptr', 'triple', 'op', 'arg1', 'arg2']; }
}

export const STORE_CLASSES = { quadruples: QuadStore, triples: TripleStore, indirect: IndirectStore };
