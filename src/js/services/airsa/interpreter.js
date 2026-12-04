/**
 * Reference interpreter for IR Studio TAC. Used only for semantic validation:
 * original TAC and TAC decoded from a converted/reordered representation must behave identically.
 * Value model: JS numbers; `/` truncates when both operands are integers; relational/logical ops yield 1/0.
 * Calls bind callee parameters from tac.userNames (the names listed after the function name).
 */
import { isLiteral } from './tacTools.js';

const DEFAULT_STEPS = 200000;

export function executeTac(instructions, { userNames = [], entry = 'main', maxSteps = DEFAULT_STEPS } = {}) {
  const ins = instructions;
  const labels = new Map();
  const funcs = new Map();
  ins.forEach((x, p) => {
    if (x.kind === 'label') labels.set(x.result, p);
    if (x.kind === 'func_begin') funcs.set(x.arg1, { begin: p, params: Number(x.arg2) || 0 });
  });
  const names = Array.isArray(userNames) ? userNames : [...userNames];
  const userSet = new Set(names);
  let steps = 0;
  const calls = [];
  const fail = (status, message) => ({ status, message, returnValue: null, locals: {}, calls, steps });

  const paramNames = (fname) => {
    const f = funcs.get(fname);
    if (!f.params) return [];
    const idx = names.indexOf(fname);
    if (idx < 0) return null;
    const list = names.slice(idx + 1, idx + 1 + f.params);
    return list.length === f.params ? list : null;
  };

  class Trap extends Error {}
  class Limit extends Error {}
  class Unsupported extends Error {}

  function call(fname, args, depth) {
    if (depth > 200) throw new Limit('call depth limit');
    const f = funcs.get(fname);
    if (!f) throw new Unsupported(`function '${fname}' is not defined`);
    const pn = paramNames(fname);
    if (pn === null) throw new Unsupported(`cannot bind parameters of '${fname}'`);
    const vars = new Map();
    pn.forEach((n, i) => vars.set(n, args[i] ?? 0));
    const read = (v) => {
      if (v == null) return 0;
      if (isLiteral(v)) return Number(v);
      return vars.has(v) ? vars.get(v) : 0;
    };
    const pending = [];
    let pc = f.begin + 1;
    while (pc < ins.length) {
      if (++steps > maxSteps) throw new Limit('step limit');
      const x = ins[pc];
      switch (x.kind) {
        case 'copy': vars.set(x.result, read(x.arg1)); break;
        case 'binary': {
          const a = read(x.arg1), b = read(x.arg2);
          let r;
          switch (x.op) {
            case '+': r = a + b; break;
            case '-': r = a - b; break;
            case '*': r = a * b; break;
            case '/': if (b === 0) throw new Trap('division by zero'); r = Number.isInteger(a) && Number.isInteger(b) ? Math.trunc(a / b) : a / b; break;
            case '%': if (b === 0) throw new Trap('modulo by zero'); r = a % b; break;
            case '<': r = a < b ? 1 : 0; break;
            case '>': r = a > b ? 1 : 0; break;
            case '<=': r = a <= b ? 1 : 0; break;
            case '>=': r = a >= b ? 1 : 0; break;
            case '==': r = a === b ? 1 : 0; break;
            case '!=': r = a !== b ? 1 : 0; break;
            case '&&': r = a && b ? 1 : 0; break;
            case '||': r = a || b ? 1 : 0; break;
            default: throw new Unsupported(`operator ${x.op}`);
          }
          vars.set(x.result, r); break;
        }
        case 'unary': { const a = read(x.arg1); vars.set(x.result, x.op === 'neg' ? -a : (a ? 0 : 1)); break; }
        case 'label': case 'func_begin': break;
        case 'jump': if (!labels.has(x.result)) throw new Unsupported(`label ${x.result}`); pc = labels.get(x.result); continue;
        case 'cond_jump': if (!read(x.arg1)) { if (!labels.has(x.result)) throw new Unsupported(`label ${x.result}`); pc = labels.get(x.result); continue; } break;
        case 'param': pending.push(read(x.arg1)); break;
        case 'call': {
          const n = Number(x.arg2) || 0;
          const a = pending.splice(pending.length - n, n);
          calls.push(`${x.arg1}(${a.join(',')})`);
          const r = call(x.arg1, a, depth + 1);
          if (x.result != null) vars.set(x.result, r.value);
          break;
        }
        case 'return': return { value: x.arg1 != null ? read(x.arg1) : 0, vars };
        case 'func_end': return { value: 0, vars };
        default: throw new Unsupported(`instruction kind ${x.kind}`);
      }
      pc += 1;
    }
    return { value: 0, vars };
  }

  try {
    let start = entry;
    if (!funcs.has(start)) {
      const zero = [...funcs.entries()].find(([, f]) => f.params === 0);
      if (!zero) return fail('unsupported', 'no entry function without parameters');
      start = zero[0];
    }
    const r = call(start, [], 0);
    const locals = {};
    for (const [k, v] of [...r.vars.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (userSet.has(k)) locals[k] = v;
    return { status: 'ok', message: '', returnValue: r.value, locals, calls, steps };
  } catch (e) {
    if (e instanceof Trap) return fail('trap', e.message);
    if (e instanceof Limit) return fail('step-limit', e.message);
    if (e instanceof Unsupported) return fail('unsupported', e.message);
    throw e;
  }
}

/** Compare two interpreter results for behavioural equivalence. */
export function sameBehaviour(a, b) {
  if (a.status !== b.status) return { same: false, why: `status ${a.status} vs ${b.status}` };
  if (a.status === 'unsupported' || a.status === 'step-limit') return { same: true, comparable: false, why: a.message };
  if (a.status === 'trap') return { same: a.message === b.message, why: `trap '${a.message}' vs '${b.message}'`, comparable: true };
  if (!Object.is(a.returnValue, b.returnValue)) return { same: false, why: `return value ${a.returnValue} vs ${b.returnValue}` };
  if (JSON.stringify(a.calls) !== JSON.stringify(b.calls)) return { same: false, why: 'call sequence differs' };
  if (JSON.stringify(a.locals) !== JSON.stringify(b.locals)) return { same: false, why: 'final variable values differ' };
  return { same: true, comparable: true, why: `return value ${a.returnValue}, ${a.steps} steps` };
}
