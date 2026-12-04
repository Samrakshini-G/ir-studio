/**
 * Shared TAC helpers for AIRSA: name classification, dependency-safe reordering plans.
 *
 * Reordering safety model (conservative):
 *  - Only pure `copy`, `binary`, `unary` instructions are movable.
 *  - Every other instruction (label, jump, cond_jump, param, call, return, func_begin,
 *    func_end) is a fixed barrier. Movable instructions never cross a barrier, so basic
 *    block and control-flow boundaries are untouched by construction.
 *  - Inside a run of movable instructions every read-after-write, write-after-read and
 *    write-after-write conflict on a name is kept in order. Division/modulo (which can
 *    trap) are kept in their original relative order.
 */
import { getTacUses, getTacDefinition } from '../module3Analysis.js';

export const TEMP_RE = /^t\d+$/;
const NUM = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;
export const isLiteral = (v) => v == null || NUM.test(String(v)) || /^'.*'$/.test(String(v));
export const isTempName = (name, userNames) =>
  typeof name === 'string' && TEMP_RE.test(name) && !(userNames && userNames.has(name));
export const MOVABLE_KINDS = new Set(['copy', 'binary', 'unary']);
export const isMovable = (ins) => MOVABLE_KINDS.has(ins.kind);
export const isTrapping = (ins) => ins.kind === 'binary' && (ins.op === '/' || ins.op === '%');

/** Names read (non-literal) and name written by an instruction. */
export function accesses(ins) {
  const reads = getTacUses(ins).filter((v) => !isLiteral(v)).map(String);
  const def = getTacDefinition(ins);
  return { reads, write: def == null ? null : String(def) };
}

/** Maximal runs of movable instructions (positions in `instrs`). */
export function movableSegments(instrs) {
  const segs = [];
  let cur = [];
  instrs.forEach((ins, p) => {
    if (isMovable(ins)) cur.push(p);
    else { if (cur.length) segs.push(cur); cur = []; }
  });
  if (cur.length) segs.push(cur);
  return segs;
}

/** Local dependency edges [a,b] (indices into seg, a<b) for one movable segment. */
export function segmentEdges(instrs, seg) {
  const edges = [];
  const lastWrite = new Map();
  const readsSince = new Map();
  let lastTrap = -1;
  seg.forEach((pos, i) => {
    const ins = instrs[pos];
    const { reads, write } = accesses(ins);
    for (const r of reads) if (lastWrite.has(r)) edges.push([lastWrite.get(r), i, 'RAW']);
    if (write != null) {
      if (lastWrite.has(write)) edges.push([lastWrite.get(write), i, 'WAW']);
      for (const j of readsSince.get(write) || []) if (j !== i) edges.push([j, i, 'WAR']);
      readsSince.set(write, []);
      lastWrite.set(write, i);
    }
    for (const r of reads) {
      if (!readsSince.has(r)) readsSince.set(r, []);
      readsSince.get(r).push(i);
    }
    if (isTrapping(ins)) {
      if (lastTrap >= 0) edges.push([lastTrap, i, 'TRAP']);
      lastTrap = i;
    }
  });
  return edges;
}

export const STRATEGIES = Object.freeze(['critical-path', 'op-cluster', 'source']);

function scheduleSegment(instrs, seg, strategy) {
  const m = seg.length;
  const edges = segmentEdges(instrs, seg);
  const succ = Array.from({ length: m }, () => []);
  const indeg = new Array(m).fill(0);
  const seen = new Set();
  for (const [a, b] of edges) {
    const key = a * m + b;
    if (seen.has(key)) continue;
    seen.add(key); succ[a].push(b); indeg[b] += 1;
  }
  const height = new Array(m).fill(1);
  for (let i = m - 1; i >= 0; i -= 1) for (const s of succ[i]) height[i] = Math.max(height[i], 1 + height[s]);
  const idOf = (i) => instrs[seg[i]].id;
  const keyOf = (i) => `${instrs[seg[i]].kind}:${instrs[seg[i]].op}`;
  const ready = [];
  for (let i = 0; i < m; i += 1) if (indeg[i] === 0) ready.push(i);
  const out = [];
  let last = null;
  const better = (a, b) => (height[a] !== height[b] ? height[a] > height[b] : idOf(a) < idOf(b));
  while (ready.length) {
    let best = -1;
    if (strategy === 'source') {
      for (let r = 0; r < ready.length; r += 1) if (best < 0 || idOf(ready[r]) < idOf(ready[best])) best = r;
    } else {
      const pool = strategy === 'op-cluster' && last !== null
        ? ready.map((v, r) => [v, r]).filter(([v]) => keyOf(v) === last)
        : [];
      const candidates = pool.length ? pool : ready.map((v, r) => [v, r]);
      for (const [v, r] of candidates) if (best < 0 || better(v, ready[best])) best = r;
    }
    const pick = ready.splice(best, 1)[0];
    out.push(pick); last = keyOf(pick);
    for (const s of succ[pick]) { indeg[s] -= 1; if (indeg[s] === 0) ready.push(s); }
  }
  return out.map((i) => seg[i]);
}

/**
 * Plan a reordering of decoded TAC `instrs` (each with a stable `id`).
 * Returns order[newPos] = oldPos. Identity outside movable segments.
 */
export function planReorder(instrs, strategy = 'critical-path') {
  const order = instrs.map((_, p) => p);
  let moved = 0;
  for (const seg of movableSegments(instrs)) {
    if (seg.length < 2) continue;
    const sched = scheduleSegment(instrs, seg, strategy);
    sched.forEach((oldPos, i) => { order[seg[i]] = oldPos; if (oldPos !== seg[i]) moved += 1; });
  }
  return { order, moved, strategy };
}

/** Count reorderable segments / independent instruction pairs for reporting. */
export function reorderOpportunity(instrs) {
  let segments = 0, movable = 0, freedom = 0;
  for (const seg of movableSegments(instrs)) {
    if (seg.length < 2) continue;
    segments += 1; movable += seg.length;
    const dep = new Set(segmentEdges(instrs, seg).map(([a, b]) => `${a},${b}`));
    // pairs not connected by a direct edge are candidates for reordering (bounded sample)
    const n = Math.min(seg.length, 400);
    for (let a = 0; a < n; a += 1) for (let b = a + 1; b < n; b += 1) if (!dep.has(`${a},${b}`)) freedom += 1;
  }
  return { segments, movable, directlyIndependentPairs: freedom };
}

/** Constraint check: is `newIds` (instruction ids in new order) a legal reordering of `refInstrs`? */
export function checkOrderLegal(refInstrs, newIds) {
  const problems = [];
  const posNew = new Map(newIds.map((id, p) => [id, p]));
  if (newIds.length !== refInstrs.length || posNew.size !== refInstrs.length) {
    return { ok: false, checked: 0, problems: ['instruction set differs from the reference program'] };
  }
  for (const ins of refInstrs) if (!posNew.has(ins.id)) problems.push(`instruction ${ins.id} is missing`);
  if (problems.length) return { ok: false, checked: 0, problems };
  let checked = 0;
  // Fixed instructions keep their exact position; movables keep their segment.
  refInstrs.forEach((ins, p) => {
    if (!isMovable(ins)) {
      checked += 1;
      if (posNew.get(ins.id) !== p) problems.push(`barrier instruction ${ins.id} (${ins.text || ins.kind}) moved from position ${p + 1} to ${posNew.get(ins.id) + 1}`);
    }
  });
  for (const seg of movableSegments(refInstrs)) {
    const lo = seg[0], hi = seg[seg.length - 1];
    for (const p of seg) {
      const np = posNew.get(refInstrs[p].id);
      checked += 1;
      if (np < lo || np > hi) problems.push(`instruction ${refInstrs[p].id} left its straight-line region [${lo + 1}..${hi + 1}]`);
    }
    for (const [a, b, why] of segmentEdges(refInstrs, seg)) {
      checked += 1;
      const ia = refInstrs[seg[a]], ib = refInstrs[seg[b]];
      if (!(posNew.get(ia.id) < posNew.get(ib.id))) problems.push(`${why} dependency violated: ${ia.id} must stay before ${ib.id}`);
    }
  }
  return { ok: problems.length === 0, checked, problems: problems.slice(0, 12) };
}
