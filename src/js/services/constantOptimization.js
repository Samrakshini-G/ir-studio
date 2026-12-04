/**
 * Module 3B: conservative constant folding and propagation over existing TAC.
 * Uses a forward must-constant analysis over Module 3A basic blocks/CFG.
 * The input TAC is never mutated; optimized records are cloned and re-indexed.
 */
import { identifyBasicBlocks, buildControlFlowGraph } from './module3Analysis.js';

const NUM = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;
const parseNum = (v) => NUM.test(String(v)) ? Number(v) : null;
const fmt = (n) => Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(12)));
const OPS = {
  '+': (a,b) => a+b, '-': (a,b) => a-b, '*': (a,b) => a*b,
  '/': (a,b) => b === 0 || !Number.isInteger(a) || !Number.isInteger(b) || a % b !== 0 ? null : a/b,
  '%': (a,b) => b === 0 || !Number.isInteger(a) || !Number.isInteger(b) ? null : a%b,
};
function evaluate(op, a, b) {
  if (!(op in OPS)) return null;
  const x = parseNum(a), y = parseNum(b);
  if (x === null || y === null) return null;
  const value = OPS[op](x,y);
  return value == null || !Number.isFinite(value) ? null : fmt(value);
}
function sameMap(a,b) {
  if (a === null || b === null) return a === b;
  return a.size === b.size && [...a].every(([k,v]) => b.get(k) === v);
}
function meet(states) {
  if (!states.length || states.some(s => s === null)) return null;
  const out = new Map(states[0]);
  for (const [k,v] of out) if (states.some(s => s.get(k) !== v)) out.delete(k);
  return out;
}
function usesOf(ins) {
  if (ins.kind === 'copy') return ['arg1'];
  if (ins.kind === 'binary') return ['arg1','arg2'];
  if (ins.kind === 'unary' || ins.kind === 'cond_jump' || ins.kind === 'param' || ins.kind === 'return') return ['arg1'];
  return [];
}
function transfer(ins, env) {
  const next = new Map(env);
  const def = ['copy','binary','unary','call'].includes(ins.kind) ? ins.result : null;
  if (def != null) next.delete(String(def));
  if (ins.kind === 'copy') {
    const n = parseNum(ins.arg1);
    if (n !== null) next.set(String(ins.result), fmt(n));
  } else if (ins.kind === 'binary') {
    const value = evaluate(ins.op, ins.arg1, ins.arg2);
    if (value !== null) next.set(String(ins.result), value);
  } else if (ins.kind === 'unary') {
    const n = parseNum(ins.arg1);
    if (n !== null && ins.op === 'neg') next.set(String(ins.result), fmt(-n));
  }
  return next;
}
function substitute(value, env) {
  if (value == null || parseNum(value) !== null) return value;
  return env.has(String(value)) ? env.get(String(value)) : value;
}
function cloneWithText(ins) {
  const copy = { ...ins };
  // local formatting mirrors the TAC schema and avoids importing generator internals.
  switch(copy.kind) {
    case 'copy': copy.text = `${copy.result} = ${copy.arg1}`; break;
    case 'binary': copy.text = `${copy.result} = ${copy.arg1} ${copy.op} ${copy.arg2}`; break;
    case 'unary': copy.text = `${copy.result} = ${copy.op} ${copy.arg1}`; break;
    case 'cond_jump': copy.text = `ifFalse ${copy.arg1} goto ${copy.result}`; break;
    case 'return': copy.text = copy.arg1 != null ? `return ${copy.arg1}` : 'return'; break;
    case 'param': copy.text = `param ${copy.arg1}`; break;
    case 'call': copy.text = `${copy.result ? `${copy.result} = ` : ''}call ${copy.arg1}, ${copy.arg2}`; break;
    case 'label': copy.text = `${copy.result}:`; break;
    case 'jump': copy.text = `goto ${copy.result}`; break;
    case 'func_begin': copy.text = `func_begin ${copy.arg1}, ${copy.arg2}`; break;
    case 'func_end': copy.text = `func_end ${copy.arg1}`; break;
  }
  return copy;
}
export function optimizeConstants(tac, options = {}) {
  const folding = options.constantFolding !== false;
  const propagation = options.constantPropagation !== false;
  const original = tac?.instructions || [];
  const blocks = identifyBasicBlocks(tac).blocks;
  const cfg = buildControlFlowGraph(tac);
  const blockById = new Map(blocks.map(b => [b.id,b]));
  const preds = new Map(blocks.map(b => [b.id,[]]));
  cfg.edges.forEach(e => preds.get(e.to)?.push(e.from));
  const entries = new Set(cfg.entries);
  const inEnv = new Map(blocks.map(b => [b.id, entries.has(b.id) ? new Map() : null]));
  const outEnv = new Map(blocks.map(b => [b.id, null]));
  let changed = true, rounds = 0;
  while (changed && rounds++ < Math.max(20, blocks.length * 12)) {
    changed = false;
    for (const block of blocks) {
      const incoming = entries.has(block.id) ? new Map() : meet((preds.get(block.id)||[]).map(id=>outEnv.get(id)));
      let env = incoming === null ? new Map() : new Map(incoming);
      for (const ins of block.instructions) env = transfer(ins, env);
      if (!sameMap(incoming, inEnv.get(block.id)) || !sameMap(env, outEnv.get(block.id))) {
        inEnv.set(block.id, incoming); outEnv.set(block.id, env); changed = true;
      }
    }
  }
  const explanations = [];
  const optimized = [];
  const blockForIndex = new Map();
  blocks.forEach(b => b.instructions.forEach(ins => blockForIndex.set(ins.index,b.id)));
  for (const block of blocks) {
    let env = new Map(inEnv.get(block.id) || []);
    for (const source of block.instructions) {
      const ins = { ...source };
      const before = source.text;
      if (propagation) for (const key of usesOf(ins)) {
        const value = substitute(ins[key], env);
        if (value !== ins[key]) ins[key] = value;
      }
      if (folding && ins.kind === 'binary') {
        const value = evaluate(ins.op, ins.arg1, ins.arg2);
        if (value !== null) {
          ins.kind = 'copy'; ins.op = '='; ins.arg1 = value; ins.arg2 = null;
          explanations.push({ index: source.index, before, after: `${ins.result} = ${value}`, technique: 'Constant Folding', reason: 'Both operands are known numeric constants, so the arithmetic can be evaluated at compile time.' });
        }
      } else if (folding && ins.kind === 'unary' && ins.op === 'neg') {
        const n = parseNum(ins.arg1);
        if (n !== null) {
          ins.kind = 'copy'; ins.op = '='; ins.arg1 = fmt(-n); ins.arg2 = null;
          explanations.push({ index: source.index, before, after: `${ins.result} = ${ins.arg1}`, technique: 'Constant Folding', reason: 'The unary operand is a known numeric constant.' });
        }
      }
      const after = (() => {
        const c = cloneWithText(ins); return c.text;
      })();
      if (after !== before && !explanations.some(x => x.index === source.index)) {
        explanations.push({ index: source.index, before, after, technique: 'Constant Propagation', reason: 'A reaching definition guarantees this variable has the same constant value on every incoming control-flow path.' });
      } else if (after !== before) {
        const item = explanations.find(x=>x.index===source.index);
        if (item.before === before) item.after = after;
      }
      const finalized = cloneWithText(ins);
      optimized.push(finalized);
      env = transfer(finalized, env);
    }
  }
  optimized.forEach((ins,i)=>{ ins.index=i+1; });
  const changedCount = explanations.length;
  const optimizedTac = { ...tac, instructions: optimized, labels: Object.fromEntries(optimized.filter(x=>x.kind==='label').map(x=>[x.result,x.index])), summary: { ...(tac.summary||{}), instructionCount: optimized.length }, optimized: true };
  return { originalTac: tac, optimizedTac, explanations, instructionCountBefore: original.length, instructionCountAfter: optimized.length, changedCount, constantFolding: folding, constantPropagation: propagation };
}
