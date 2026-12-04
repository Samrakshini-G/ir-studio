/**
 * IR Studio Triple Generator (Module 2C).
 *
 * Pure, dependency-free ES module. Converts the three-address code produced by
 * Module 2A (ir/tac.js) into Triples.
 *
 * A triple is (operator, argument 1, argument 2) with a positional index.
 * Unlike quadruples, triples have NO explicit result field. Instead, references
 * to previous computation results use positional references e.g. `(0)`, `(1)`.
 *
 *   TAC                      quadruple (op, arg1, arg2, result)    triple (op, arg1, arg2)
 *   t1 = b + c               (+,        b,   c,   t1)              (0) (+,        b,     c)
 *   a = t1                   (=,        t1,  _,   a)               (1) (=,        a,     (0))
 *   t1 = neg a               (neg,      a,   _,   t1)              (0) (neg,      a,     _)
 *   L1:                      (label,    _,   _,   L1)              (0) (label,    L1,    _)
 *   goto L1                  (goto,     _,   _,   L1)              (1) (goto,     (0),   _)
 *   ifFalse t1 goto L2       (ifFalse,  t1,  _,   L2)              (1) (ifFalse,  (0),   (2))
 *   param x                  (param,    x,   _,   _)               (0) (param,    x,     _)
 *   t2 = call f, 1           (call,     f,   1,   t2)              (1) (call,     f,     1)
 *   return t1                (return,   t1,  _,   _)               (1) (return,   (0),   _)
 *   func_begin f, 1          (func_begin, f, 1,   _)               (0) (func_begin, f,   1)
 *   func_end f               (func_end, f,   _,   _)               (1) (func_end, f,     _)
 */

import { TAC_KINDS } from './tac.js';

export const TRIPLE_SCHEMA = 'irstudio.triples.v1';

export const TRIPLE_ERROR_TYPES = Object.freeze({
  INVALID_TAC: 'TRIPLE_INVALID_TAC',
  UNSUPPORTED_INSTRUCTION: 'TRIPLE_UNSUPPORTED_INSTRUCTION',
  MALFORMED_INSTRUCTION: 'TRIPLE_MALFORMED_INSTRUCTION',
  UNDEFINED_LABEL: 'TRIPLE_UNDEFINED_LABEL',
  DUPLICATE_LABEL: 'TRIPLE_DUPLICATE_LABEL',
  BAD_INDEX: 'TRIPLE_BAD_INDEX',
  UNDEFINED_TEMP: 'TRIPLE_UNDEFINED_TEMP',
  INTERNAL: 'TRIPLE_INTERNAL_ERROR',
});

const BINARY_OPS = new Set(['+', '-', '*', '/', '%', '<', '>', '<=', '>=', '==', '!=', '&&', '||']);
const UNARY_OPS = new Set(['neg', 'not']);
const TEMP_RE = /^t\d+$/;

/** One-line tuple form, e.g. `(+, b, c)`; empty fields print as `_`. */
export function formatTriple(t) {
  const f = (v) => (v == null ? '_' : v);
  return `(${t.op}, ${f(t.arg1)}, ${f(t.arg2)})`;
}

class TripleGenerator {
  constructor(tac, { baseIndex = 0 } = {}) {
    this.tac = tac;
    this.baseIndex = baseIndex;
    this.triples = [];
    this.errors = [];
    this.warnings = [];
    this.tempToTriple = new Map(); // tempName -> tripleIndex
    this.labelToTriple = new Map(); // labelName -> tripleIndex
    this.userNames = new Set(Array.isArray(tac?.userNames) ? tac.userNames : []);
  }

  isTemporary(name) {
    if (!name || typeof name !== 'string') return false;
    if (this.userNames.size > 0) {
      return !this.userNames.has(name) && TEMP_RE.test(name);
    }
    return TEMP_RE.test(name);
  }

  run() {
    try {
      if (!this.tac || typeof this.tac !== 'object' || !Array.isArray(this.tac.instructions)) {
        this.fail(TRIPLE_ERROR_TYPES.INVALID_TAC, 'No three-address code is available: expected a TAC result with an instruction list.', null);
      } else {
        this.convertAll(this.tac.instructions);
      }
    } catch (err) {
      this.fail(TRIPLE_ERROR_TYPES.INTERNAL, `Unexpected error during triple generation: ${err?.message || err}`, null);
    }
    return this.result();
  }

  result() {
    const labels = {};
    for (const [name, idx] of this.labelToTriple) {
      labels[name] = idx;
    }
    const tempDefs = {};
    for (const [name, idx] of this.tempToTriple) {
      tempDefs[name] = idx;
    }

    return {
      schema: TRIPLE_SCHEMA,
      success: this.errors.length === 0,
      skipped: false,
      triples: this.triples,
      labels,
      tempDefs,
      errors: this.errors,
      warnings: this.warnings,
      notes: [],
      summary: {
        tripleCount: this.triples.length,
        tacInstructionCount: Array.isArray(this.tac?.instructions) ? this.tac.instructions.length : 0,
        temporaryCount: this.tempToTriple.size,
        labelCount: this.labelToTriple.size,
        errorCount: this.errors.length,
        warningCount: this.warnings.length,
      },
    };
  }

  fail(type, message, ins) {
    this.errors.push({
      type,
      severity: 'error',
      message,
      tacIndex: ins?.index ?? null,
      line: ins?.line ?? null,
      column: ins?.column ?? null,
    });
    return null;
  }

  warn(type, message, ins) {
    this.warnings.push({
      type,
      severity: 'warning',
      message,
      tacIndex: ins?.index ?? null,
      line: ins?.line ?? null,
      column: ins?.column ?? null,
    });
  }

  resolveOperand(val, ins, currentTripleIndex) {
    if (val == null) return null;
    if (this.isTemporary(val)) {
      if (this.tempToTriple.has(val)) {
        const refIndex = this.tempToTriple.get(val);
        return `(${refIndex})`;
      }
      this.warn(
        TRIPLE_ERROR_TYPES.UNDEFINED_TEMP,
        `'${val}' is read by triple ${currentTripleIndex} before any triple assigns it.`,
        ins
      );
      return val;
    }
    return String(val);
  }

  convertAll(instructions) {
    // Pass 1: Build triples and record label positions and temporary definitions
    for (let i = 0; i < instructions.length; i++) {
      const ins = instructions[i];
      const tripleIndex = this.baseIndex + i;
      const t = this.convertOne(ins, i, tripleIndex);
      if (t) this.triples.push(t);
    }

    // Pass 2: Resolve jump targets to target triple positional references
    for (const t of this.triples) {
      if (t.kind === TAC_KINDS.JUMP) {
        const targetLabel = t.targetLabel;
        if (targetLabel && this.labelToTriple.has(targetLabel)) {
          t.targetIndex = this.labelToTriple.get(targetLabel);
          t.arg1 = `(${t.targetIndex})`;
          t.text = formatTriple(t);
        } else {
          this.fail(
            TRIPLE_ERROR_TYPES.UNDEFINED_LABEL,
            `Jump in triple ${t.index} targets label '${targetLabel}', which is never defined.`,
            t
          );
        }
      } else if (t.kind === TAC_KINDS.COND_JUMP) {
        const targetLabel = t.targetLabel;
        if (targetLabel && this.labelToTriple.has(targetLabel)) {
          t.targetIndex = this.labelToTriple.get(targetLabel);
          t.arg2 = `(${t.targetIndex})`;
          t.text = formatTriple(t);
        } else {
          this.fail(
            TRIPLE_ERROR_TYPES.UNDEFINED_LABEL,
            `Jump in triple ${t.index} targets label '${targetLabel}', which is never defined.`,
            t
          );
        }
      }
    }
  }

  convertOne(ins, position, tripleIndex) {
    if (!ins || typeof ins !== 'object') {
      return this.fail(TRIPLE_ERROR_TYPES.MALFORMED_INSTRUCTION, `TAC instruction at position ${position + 1} is empty or not an object.`, null);
    }
    const where = `TAC instruction ${ins.index ?? position + 1}`;

    if (ins.index !== position + 1) {
      this.fail(TRIPLE_ERROR_TYPES.BAD_INDEX, `${where} is at position ${position + 1} but is numbered ${ins.index}; TAC numbering must be 1, 2, 3, ... in order.`, ins);
    }

    let op = ins.op;
    let arg1 = null;
    let arg2 = null;
    let targetLabel = null;

    switch (ins.kind) {
      case TAC_KINDS.COPY: {
        // TAC: result = arg1
        if (this.isTemporary(ins.result)) {
          // Copy into a compiler temporary (e.g. postfix saving old value: t5 = i)
          // In Triples, there are no temporary variables; the triple itself yields the value.
          op = '=';
          arg1 = this.resolveOperand(ins.arg1, ins, tripleIndex);
          arg2 = null;
          this.tempToTriple.set(ins.result, tripleIndex);
        } else {
          // Assignment to a user variable (e.g. a = t1, or a = b, or user var t1 = 5)
          op = '=';
          arg1 = ins.result;
          arg2 = this.resolveOperand(ins.arg1, ins, tripleIndex);
        }
        break;
      }

      case TAC_KINDS.BINARY: {
        // TAC: result = arg1 op arg2
        // In Triples: (op, resolve(arg1), resolve(arg2))
        if (!BINARY_OPS.has(ins.op)) {
          return this.fail(TRIPLE_ERROR_TYPES.MALFORMED_INSTRUCTION, `${where} has invalid binary operator '${ins.op}'.`, ins);
        }
        arg1 = this.resolveOperand(ins.arg1, ins, tripleIndex);
        arg2 = this.resolveOperand(ins.arg2, ins, tripleIndex);
        if (ins.result && this.isTemporary(ins.result)) {
          this.tempToTriple.set(ins.result, tripleIndex);
        }
        break;
      }

      case TAC_KINDS.UNARY: {
        // TAC: result = op arg1
        // In Triples: (op, resolve(arg1), _)
        if (!UNARY_OPS.has(ins.op)) {
          return this.fail(TRIPLE_ERROR_TYPES.MALFORMED_INSTRUCTION, `${where} has invalid unary operator '${ins.op}'.`, ins);
        }
        arg1 = this.resolveOperand(ins.arg1, ins, tripleIndex);
        arg2 = null;
        if (ins.result && this.isTemporary(ins.result)) {
          this.tempToTriple.set(ins.result, tripleIndex);
        }
        break;
      }

      case TAC_KINDS.LABEL: {
        // TAC: result:
        // In Triples: (label, labelName, _)
        op = 'label';
        arg1 = ins.result;
        arg2 = null;
        if (this.labelToTriple.has(ins.result)) {
          this.fail(TRIPLE_ERROR_TYPES.DUPLICATE_LABEL, `Label '${ins.result}' is defined more than once (triples ${this.labelToTriple.get(ins.result)} and ${tripleIndex}).`, ins);
        } else {
          this.labelToTriple.set(ins.result, tripleIndex);
        }
        break;
      }

      case TAC_KINDS.JUMP: {
        // TAC: goto result
        // In Triples: (goto, (targetIndex), _)
        op = 'goto';
        targetLabel = ins.result;
        arg1 = null; // will be resolved to (targetIndex) in Pass 2
        arg2 = null;
        break;
      }

      case TAC_KINDS.COND_JUMP: {
        // TAC: ifFalse arg1 goto result
        // In Triples: (ifFalse, resolve(arg1), (targetIndex))
        op = 'ifFalse';
        targetLabel = ins.result;
        arg1 = this.resolveOperand(ins.arg1, ins, tripleIndex);
        arg2 = null; // will be resolved to (targetIndex) in Pass 2
        break;
      }

      case TAC_KINDS.PARAM: {
        // TAC: param arg1
        // In Triples: (param, resolve(arg1), _)
        op = 'param';
        arg1 = this.resolveOperand(ins.arg1, ins, tripleIndex);
        arg2 = null;
        break;
      }

      case TAC_KINDS.CALL: {
        // TAC: [result =] call arg1, arg2
        // In Triples: (call, funcName, argCount)
        op = 'call';
        arg1 = ins.arg1;
        arg2 = ins.arg2;
        if (ins.result && this.isTemporary(ins.result)) {
          this.tempToTriple.set(ins.result, tripleIndex);
        }
        break;
      }

      case TAC_KINDS.RETURN: {
        // TAC: return [arg1]
        // In Triples: (return, resolve(arg1), _)
        op = 'return';
        arg1 = ins.arg1 != null ? this.resolveOperand(ins.arg1, ins, tripleIndex) : null;
        arg2 = null;
        break;
      }

      case TAC_KINDS.FUNC_BEGIN: {
        // TAC: func_begin arg1, arg2
        // In Triples: (func_begin, funcName, paramCount)
        op = 'func_begin';
        arg1 = ins.arg1;
        arg2 = ins.arg2;
        break;
      }

      case TAC_KINDS.FUNC_END: {
        // TAC: func_end arg1
        // In Triples: (func_end, funcName, _)
        op = 'func_end';
        arg1 = ins.arg1;
        arg2 = null;
        break;
      }

      default:
        return this.fail(TRIPLE_ERROR_TYPES.UNSUPPORTED_INSTRUCTION, `${where} has unsupported kind '${ins.kind}' (operator '${ins.op}').`, ins);
    }

    const t = {
      index: tripleIndex,
      kind: ins.kind,
      op,
      arg1,
      arg2,
      targetIndex: null,
      targetLabel,
      tacIndex: ins.index ?? position + 1,
      tacText: typeof ins.text === 'string' ? ins.text : '',
      text: '',
      line: ins.line ?? null,
      column: ins.column ?? null,
      nodeId: ins.nodeId ?? null,
    };
    t.text = formatTriple(t);
    return t;
  }
}

/**
 * Convert a Module 2A TAC result into Triples.
 *
 * @param {object} tac - result of generateTAC()
 * @param {{ baseIndex?: number }} [options] - base index for triples (defaults to 0 per textbook standard)
 * @returns {{ schema, success, skipped, triples, labels, tempDefs, errors, warnings, notes, summary }}
 */
export function generateTriples(tac, options = {}) {
  return new TripleGenerator(tac, options).run();
}
