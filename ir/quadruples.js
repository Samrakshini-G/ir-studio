/**
 * IR Studio Quadruple Generator (Module 2B).
 *
 * Pure, dependency-free ES module. Converts the three-address code produced by
 * Module 2A (ir/tac.js) into quadruples. It reads ONLY the TAC result object:
 * it never sees the AST, tokens or source text.
 *
 * A quadruple is (operator, argument 1, argument 2, result). Unused fields are
 * `null` in the data and shown as `_` in text and as a dash in the UI.
 *
 *   TAC                      quadruple (op, arg1, arg2, result)
 *   t1 = b + c               (+,        b,   c,   t1)
 *   a = t1                   (=,        t1,  _,   a)
 *   t1 = neg a               (neg,      a,   _,   t1)
 *   L1:                      (label,    _,   _,   L1)
 *   goto L1                  (goto,     _,   _,   L1)
 *   ifFalse t1 goto L2       (ifFalse,  t1,  _,   L2)
 *   param x                  (param,    x,   _,   _)
 *   t2 = call f, 1           (call,     f,   1,   t2)
 *   return t1                (return,   t1,  _,   _)
 *   func_begin f, 1          (func_begin, f, 1,   _)
 *   func_end f               (func_end, f,   _,   _)
 *
 * The conversion is one-to-one: quadruple N is TAC instruction N, so numbering,
 * order and temporaries are preserved exactly. Beyond the four fields each record
 * carries the metadata Modules 2C needs for triples / indirect triples:
 * `kind`, `tacIndex`, `targetIndex` (resolved jump target) and, on the result
 * object, `tempDefs` (temporary -> index of the quadruple that defines it).
 */

import { TAC_KINDS } from './tac.js';

export const QUAD_SCHEMA = 'irstudio.quadruples.v1';

export const QUAD_ERROR_TYPES = Object.freeze({
  INVALID_TAC: 'QUAD_INVALID_TAC',
  UNSUPPORTED_INSTRUCTION: 'QUAD_UNSUPPORTED_INSTRUCTION',
  MALFORMED_INSTRUCTION: 'QUAD_MALFORMED_INSTRUCTION',
  UNDEFINED_LABEL: 'QUAD_UNDEFINED_LABEL',
  DUPLICATE_LABEL: 'QUAD_DUPLICATE_LABEL',
  BAD_INDEX: 'QUAD_BAD_INDEX',
  UNDEFINED_TEMP: 'QUAD_UNDEFINED_TEMP',
  INTERNAL: 'QUAD_INTERNAL_ERROR',
});

const BINARY_OPS = new Set(['+', '-', '*', '/', '%', '<', '>', '<=', '>=', '==', '!=', '&&', '||']);
const UNARY_OPS = new Set(['neg', 'not']);
const NAME_RE = /^[A-Za-z_]\w*$/;
const NUMBER_RE = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const TEMP_RE = /^t\d+$/;
const COUNT_RE = /^\d+$/;

const isName = (v) => typeof v === 'string' && NAME_RE.test(v);
const isOperand = (v) => typeof v === 'string' && (NAME_RE.test(v) || NUMBER_RE.test(v));

/**
 * Per-kind contract. For each field: 'operand' (variable/temp/literal), 'name'
 * (assignable name or label), 'count' (non-negative integer text), or null (must be empty).
 * `op` is the one operator the TAC record must carry (or a predicate for families).
 */
const SHAPES = {
  [TAC_KINDS.COPY]:       { op: (o) => o === '=',               arg1: 'operand', arg2: null,    result: 'name' },
  [TAC_KINDS.BINARY]:     { op: (o) => BINARY_OPS.has(o),       arg1: 'operand', arg2: 'operand', result: 'name' },
  [TAC_KINDS.UNARY]:      { op: (o) => UNARY_OPS.has(o),        arg1: 'operand', arg2: null,    result: 'name' },
  [TAC_KINDS.LABEL]:      { op: (o) => o === 'label',           arg1: null,      arg2: null,    result: 'name' },
  [TAC_KINDS.JUMP]:       { op: (o) => o === 'goto',            arg1: null,      arg2: null,    result: 'name' },
  [TAC_KINDS.COND_JUMP]:  { op: (o) => o === 'ifFalse',         arg1: 'operand', arg2: null,    result: 'name' },
  [TAC_KINDS.PARAM]:      { op: (o) => o === 'param',           arg1: 'operand', arg2: null,    result: null },
  [TAC_KINDS.CALL]:       { op: (o) => o === 'call',            arg1: 'name',    arg2: 'count', result: 'name?' },
  [TAC_KINDS.RETURN]:     { op: (o) => o === 'return',          arg1: 'operand?', arg2: null,   result: null },
  [TAC_KINDS.FUNC_BEGIN]: { op: (o) => o === 'func_begin',      arg1: 'name',    arg2: 'count', result: null },
  [TAC_KINDS.FUNC_END]:   { op: (o) => o === 'func_end',        arg1: 'name',    arg2: null,    result: null },
};

const CHECKERS = {
  operand: isOperand, name: isName, count: (v) => typeof v === 'string' && COUNT_RE.test(v),
};

/** One-line tuple form, e.g. `(+, b, c, t1)`; empty fields print as `_`. */
export function formatQuadruple(q) {
  const f = (v) => (v == null ? '_' : v);
  return `(${q.op}, ${f(q.arg1)}, ${f(q.arg2)}, ${f(q.result)})`;
}

const isPresent = (v) => v !== null && v !== undefined;

class QuadrupleGenerator {
  constructor(tac) {
    this.tac = tac;
    this.quadruples = [];
    this.errors = [];
    this.warnings = [];
    this.tempDefs = {};
  }

  run() {
    try {
      if (!this.tac || typeof this.tac !== 'object' || !Array.isArray(this.tac.instructions)) {
        this.fail(QUAD_ERROR_TYPES.INVALID_TAC, 'No three-address code is available: expected a TAC result with an instruction list.', null);
      } else {
        this.convertAll(this.tac.instructions);
      }
    } catch (err) {
      this.fail(QUAD_ERROR_TYPES.INTERNAL, `Unexpected error during quadruple generation: ${err?.message || err}`, null);
    }
    return this.result();
  }

  result() {
    const labels = {};
    for (const q of this.quadruples) if (q.kind === TAC_KINDS.LABEL) labels[q.result] = q.index;
    return {
      schema: QUAD_SCHEMA,
      success: this.errors.length === 0,
      skipped: false,
      quadruples: this.quadruples,
      labels,
      tempDefs: this.tempDefs,
      errors: this.errors,
      warnings: this.warnings,
      notes: [],
      summary: {
        quadrupleCount: this.quadruples.length,
        tacInstructionCount: Array.isArray(this.tac?.instructions) ? this.tac.instructions.length : 0,
        temporaryCount: Object.keys(this.tempDefs).length,
        labelCount: Object.keys(labels).length,
        errorCount: this.errors.length,
        warningCount: this.warnings.length,
      },
    };
  }

  fail(type, message, ins) {
    this.errors.push({ type, severity: 'error', message, tacIndex: ins?.index ?? null, line: ins?.line ?? null, column: ins?.column ?? null });
    return null;
  }

  warn(type, message, ins) {
    this.warnings.push({ type, severity: 'warning', message, tacIndex: ins?.index ?? null, line: ins?.line ?? null, column: ins?.column ?? null });
  }

  convertAll(instructions) {
    // Pass 1: validate each instruction and build the quadruple (jump targets resolved afterwards).
    instructions.forEach((ins, position) => {
      const q = this.convertOne(ins, position);
      if (q) this.quadruples.push(q);
    });

    // Pass 2: label table, jump-target resolution, temporary definition/use consistency.
    const labelAt = new Map();
    for (const q of this.quadruples) {
      if (q.kind !== TAC_KINDS.LABEL) continue;
      if (labelAt.has(q.result)) this.fail(QUAD_ERROR_TYPES.DUPLICATE_LABEL, `Label '${q.result}' is defined more than once (quadruples ${labelAt.get(q.result)} and ${q.index}).`, q);
      else labelAt.set(q.result, q.index);
    }
    const defined = new Set();
    for (const q of this.quadruples) {
      if (q.kind === TAC_KINDS.JUMP || q.kind === TAC_KINDS.COND_JUMP) {
        if (labelAt.has(q.result)) q.targetIndex = labelAt.get(q.result);
        else this.fail(QUAD_ERROR_TYPES.UNDEFINED_LABEL, `Jump in quadruple ${q.index} targets label '${q.result}', which is never defined.`, q);
      }
      for (const arg of [q.arg1, q.arg2]) {
        if (TEMP_RE.test(arg ?? '') && !defined.has(arg) && q.kind !== TAC_KINDS.CALL && q.kind !== TAC_KINDS.FUNC_BEGIN) {
          this.warn(QUAD_ERROR_TYPES.UNDEFINED_TEMP, `'${arg}' is read by quadruple ${q.index} before any quadruple assigns it.`, q);
        }
      }
      if (q.result != null && q.kind !== TAC_KINDS.LABEL && q.kind !== TAC_KINDS.JUMP && q.kind !== TAC_KINDS.COND_JUMP) {
        defined.add(q.result);
        if (TEMP_RE.test(q.result) && !(q.result in this.tempDefs)) this.tempDefs[q.result] = q.index;
      }
    }
  }

  convertOne(ins, position) {
    if (!ins || typeof ins !== 'object') {
      return this.fail(QUAD_ERROR_TYPES.MALFORMED_INSTRUCTION, `TAC instruction at position ${position + 1} is empty or not an object.`, null);
    }
    const where = `TAC instruction ${ins.index ?? position + 1}`;
    const shape = SHAPES[ins.kind];
    if (!shape) {
      return this.fail(QUAD_ERROR_TYPES.UNSUPPORTED_INSTRUCTION, `${where} has unsupported kind '${ins.kind}' (operator '${ins.op}').`, ins);
    }
    if (!shape.op(ins.op)) {
      return this.fail(QUAD_ERROR_TYPES.MALFORMED_INSTRUCTION, `${where} (${ins.kind}) has invalid operator '${ins.op}'.`, ins);
    }
    if (ins.index !== position + 1) {
      this.fail(QUAD_ERROR_TYPES.BAD_INDEX, `${where} is at position ${position + 1} but is numbered ${ins.index}; TAC numbering must be 1, 2, 3, ... in order.`, ins);
    }

    for (const field of ['arg1', 'arg2', 'result']) {
      const rule = shape[field];
      const value = ins[field];
      const optional = typeof rule === 'string' && rule.endsWith('?');
      const type = optional ? rule.slice(0, -1) : rule;
      if (type === null) {
        if (isPresent(value)) return this.fail(QUAD_ERROR_TYPES.MALFORMED_INSTRUCTION, `${where} (${ins.op}) must not have ${field}, found '${value}'.`, ins);
      } else if (!isPresent(value)) {
        if (!optional) return this.fail(QUAD_ERROR_TYPES.MALFORMED_INSTRUCTION, `${where} (${ins.op}) is missing required ${field}.`, ins);
      } else if (!CHECKERS[type](value)) {
        return this.fail(QUAD_ERROR_TYPES.MALFORMED_INSTRUCTION, `${where} (${ins.op}) has an invalid ${field} '${value}'.`, ins);
      }
    }

    const q = {
      index: ins.index ?? position + 1,
      kind: ins.kind,
      op: ins.op,
      arg1: ins.arg1 ?? null,
      arg2: ins.arg2 ?? null,
      result: ins.result ?? null,
      targetIndex: null,
      tacIndex: ins.index ?? position + 1,
      tacText: typeof ins.text === 'string' ? ins.text : '',
      text: '',
      line: ins.line ?? null,
      column: ins.column ?? null,
      nodeId: ins.nodeId ?? null,
    };
    q.text = formatQuadruple(q);
    return q;
  }
}

/**
 * Convert a Module 2A TAC result into quadruples.
 *
 * @param {object} tac - result of generateTAC()
 * @returns {{ schema, success, skipped, quadruples, labels, tempDefs, errors, warnings, notes, summary }}
 */
export function generateQuadruples(tac) {
  return new QuadrupleGenerator(tac).run();
}
