/**
 * IR Studio Three-Address Code (TAC) Generator (Module 2A).
 *
 * Pure, dependency-free ES module. It consumes the AST produced by Module 1C
 * (parser/ast.js node shapes) and never looks at source text or tokens.
 *
 * Output is a flat, ordered list of instruction records. Every record has the
 * same shape { index, kind, op, arg1, arg2, result, text, line, column, nodeId }
 * so Modules 2B/2C can map it directly onto quadruples, triples and indirect
 * triples without re-reading the AST.
 *
 * Instruction forms (kind -> text):
 *   COPY       result = arg1
 *   BINARY     result = arg1 <op> arg2          (+ - * / %  < > <= >= == !=  && ||)
 *   UNARY      result = <op> arg1               (op is `neg` or `not`)
 *   LABEL      result:
 *   JUMP       goto result
 *   COND_JUMP  ifFalse arg1 goto result
 *   PARAM      param arg1
 *   CALL       [result =] call arg1, arg2       (arg1 = function, arg2 = argument count)
 *   RETURN     return [arg1]
 *   FUNC_BEGIN func_begin arg1, arg2            (arg1 = name, arg2 = parameter count)
 *   FUNC_END   func_end arg1
 */

import { NODE_TYPES, walkAst } from '../parser/ast.js';

export const TAC_SCHEMA = 'irstudio.tac.v1';

export const TAC_KINDS = Object.freeze({
  COPY: 'copy',
  BINARY: 'binary',
  UNARY: 'unary',
  LABEL: 'label',
  JUMP: 'jump',
  COND_JUMP: 'cond_jump',
  PARAM: 'param',
  CALL: 'call',
  RETURN: 'return',
  FUNC_BEGIN: 'func_begin',
  FUNC_END: 'func_end',
});

export const TAC_ERROR_TYPES = Object.freeze({
  INVALID_AST: 'TAC_INVALID_AST',
  UNSUPPORTED_NODE: 'TAC_UNSUPPORTED_NODE',
  INVALID_NODE: 'TAC_INVALID_NODE',
  INVALID_OPERATOR: 'TAC_INVALID_OPERATOR',
  INTERNAL: 'TAC_INTERNAL_ERROR',
});

const ARITHMETIC_OPS = new Set(['+', '-', '*', '/', '%']);
const RELATIONAL_OPS = new Set(['<', '>', '<=', '>=', '==', '!=']);
const LOGICAL_OPS = new Set(['&&', '||']);
const BINARY_OPS = new Set([...ARITHMETIC_OPS, ...RELATIONAL_OPS, ...LOGICAL_OPS]);
const COMPOUND_ASSIGN = Object.freeze({ '+=': '+', '-=': '-', '*=': '*', '/=': '/', '%=': '%' });
const EXPRESSION_TYPES = new Set([
  NODE_TYPES.BINARY_EXPRESSION, NODE_TYPES.UNARY_EXPRESSION, NODE_TYPES.NUMERIC_LITERAL,
  NODE_TYPES.IDENTIFIER, NODE_TYPES.CALL_EXPRESSION,
]);

/** Human-readable one-line form of an instruction record. */
export function formatInstruction(ins) {
  const { kind, op, arg1, arg2, result } = ins;
  switch (kind) {
    case TAC_KINDS.COPY: return `${result} = ${arg1}`;
    case TAC_KINDS.BINARY: return `${result} = ${arg1} ${op} ${arg2}`;
    case TAC_KINDS.UNARY: return `${result} = ${op} ${arg1}`;
    case TAC_KINDS.LABEL: return `${result}:`;
    case TAC_KINDS.JUMP: return `goto ${result}`;
    case TAC_KINDS.COND_JUMP: return `ifFalse ${arg1} goto ${result}`;
    case TAC_KINDS.PARAM: return `param ${arg1}`;
    case TAC_KINDS.CALL: return `${result ? `${result} = ` : ''}call ${arg1}, ${arg2}`;
    case TAC_KINDS.RETURN: return arg1 != null ? `return ${arg1}` : 'return';
    case TAC_KINDS.FUNC_BEGIN: return `func_begin ${arg1}, ${arg2}`;
    case TAC_KINDS.FUNC_END: return `func_end ${arg1}`;
    default: return `${op}`;
  }
}

class TacGenerator {
  constructor(ast) {
    this.ast = ast;
    this.instructions = [];
    this.errors = [];
    this.tempCount = 0;
    this.labelCount = 0;
    // Names already used by the program; generated temps/labels must never collide with them.
    this.usedNames = new Set();
  }

  // ---------------------------------------------------------------- driver

  run() {
    try {
      if (!this.ast || typeof this.ast !== 'object') {
        this.fail(TAC_ERROR_TYPES.INVALID_AST, 'No AST is available. Run the analysis on valid source code first.', null);
      } else if (this.ast.type !== NODE_TYPES.PROGRAM) {
        this.fail(TAC_ERROR_TYPES.INVALID_AST, `Expected the AST root to be a Program node, found '${this.ast.type}'.`, this.ast);
      } else {
        walkAst(this.ast, (n) => {
          if (n.type === NODE_TYPES.IDENTIFIER && typeof n.name === 'string') this.usedNames.add(n.name);
          if (n.type === NODE_TYPES.DECLARATION && n.name) this.usedNames.add(n.name);
        });
        this.statements(this.ast.body);
      }
    } catch (err) {
      this.fail(TAC_ERROR_TYPES.INTERNAL, `Unexpected error during TAC generation: ${err?.message || err}`, null);
    }
    return this.result();
  }

  result() {
    const labels = {};
    for (const ins of this.instructions) if (ins.kind === TAC_KINDS.LABEL) labels[ins.result] = ins.index;
    return {
      schema: TAC_SCHEMA,
      success: this.errors.length === 0,
      skipped: false,
      instructions: this.instructions,
      labels,
      userNames: Array.from(this.usedNames),
      errors: this.errors,
      notes: [],
      summary: {
        instructionCount: this.instructions.length,
        temporaryCount: this.tempCount,
        labelCount: this.labelCount,
        errorCount: this.errors.length,
      },
    };
  }

  // ------------------------------------------------------------- utilities

  fail(type, message, node) {
    this.errors.push({
      type,
      severity: 'error',
      message,
      line: node?.line ?? null,
      column: node?.column ?? null,
      nodeId: node?.nodeId ?? null,
      nodeType: node?.type ?? null,
    });
    return null;
  }

  emit(kind, op, arg1, arg2, result, node) {
    const ins = {
      index: this.instructions.length + 1,
      kind,
      op,
      arg1: arg1 ?? null,
      arg2: arg2 ?? null,
      result: result ?? null,
      text: '',
      line: node?.line ?? null,
      column: node?.column ?? null,
      nodeId: node?.nodeId ?? null,
    };
    ins.text = formatInstruction(ins);
    this.instructions.push(ins);
    return ins;
  }

  freshName(prefix, counterKey) {
    do { this[counterKey] += 1; } while (this.usedNames.has(`${prefix}${this[counterKey]}`));
    return `${prefix}${this[counterKey]}`;
  }

  newTemp() { return this.freshName('t', 'tempCount'); }

  newLabel() { return this.freshName('L', 'labelCount'); }

  /** Capture generator state so a failed construct can be rolled back cleanly. */
  snapshot() {
    return { len: this.instructions.length, temps: this.tempCount, labels: this.labelCount, errors: this.errors.length };
  }

  restore(s) {
    this.instructions.length = s.len;
    this.tempCount = s.temps;
    this.labelCount = s.labels;
  }

  /**
   * Run `fn`; if it reported any error, discard the instructions it emitted so
   * a half-translated statement never appears in the output.
   */
  attempt(fn) {
    const snap = this.snapshot();
    const value = fn();
    if (this.errors.length > snap.errors) { this.restore(snap); return null; }
    return value;
  }

  // ------------------------------------------------------------ statements

  statements(list) {
    if (!Array.isArray(list)) return;
    for (const node of list) this.statement(node);
  }

  statement(node) {
    if (!node || typeof node !== 'object') {
      this.fail(TAC_ERROR_TYPES.INVALID_NODE, 'Encountered an empty (null) statement node in the AST.', null);
      return;
    }
    switch (node.type) {
      case NODE_TYPES.BLOCK:
        this.statements(node.body);
        break;
      case NODE_TYPES.EMPTY_STATEMENT:
        break;
      case NODE_TYPES.DECLARATION:
        this.attempt(() => this.declaration(node));
        break;
      case NODE_TYPES.ASSIGNMENT:
        this.attempt(() => this.assignment(node));
        break;
      case NODE_TYPES.EXPRESSION_STATEMENT:
        this.attempt(() => this.expression(node.expression, { discard: true }));
        break;
      case NODE_TYPES.IF_ELSE:
        this.ifElse(node);
        break;
      case NODE_TYPES.WHILE:
        this.whileLoop(node);
        break;
      case NODE_TYPES.RETURN_STATEMENT:
        this.attempt(() => this.returnStatement(node));
        break;
      case NODE_TYPES.FUNCTION_DECLARATION:
        this.functionDeclaration(node);
        break;
      default:
        // A bare expression node in statement position is harmless: evaluate and drop the value.
        if (EXPRESSION_TYPES.has(node.type)) this.attempt(() => this.expression(node, { discard: true }));
        else this.fail(TAC_ERROR_TYPES.UNSUPPORTED_NODE, `Unsupported AST node type '${node.type}' in statement position.`, node);
    }
  }

  declaration(node) {
    const name = node.name || node.id?.name;
    if (!name) return this.fail(TAC_ERROR_TYPES.INVALID_NODE, 'Declaration has no variable name.', node);
    if (!node.init) return null; // `int x;` allocates storage only; no instruction is needed.
    const value = this.expression(node.init);
    if (value == null) return null;
    this.emit(TAC_KINDS.COPY, '=', value, null, name, node);
    return name;
  }

  /** Emits code for an assignment and returns the assigned variable (the value of the expression). */
  assignment(node) {
    const target = node.left;
    if (!target || target.type !== NODE_TYPES.IDENTIFIER || !target.name) {
      return this.fail(TAC_ERROR_TYPES.INVALID_NODE, 'The left-hand side of an assignment must be a variable.', target || node);
    }
    if (!node.right) return this.fail(TAC_ERROR_TYPES.INVALID_NODE, `Assignment to '${target.name}' has no right-hand side expression.`, node);

    const operator = node.operator || '=';
    if (operator !== '=' && !COMPOUND_ASSIGN[operator]) {
      return this.fail(TAC_ERROR_TYPES.INVALID_OPERATOR, `Unsupported assignment operator '${operator}'.`, node);
    }

    const value = this.expression(node.right);
    if (value == null) return null;

    if (operator === '=') {
      this.emit(TAC_KINDS.COPY, '=', value, null, target.name, node);
    } else {
      // a op= e   ==>   t = a op e ; a = t
      const temp = this.newTemp();
      this.emit(TAC_KINDS.BINARY, COMPOUND_ASSIGN[operator], target.name, value, temp, node);
      this.emit(TAC_KINDS.COPY, '=', temp, null, target.name, node);
    }
    return target.name;
  }

  ifElse(node) {
    const snap = this.snapshot();
    if (!node.condition) { this.fail(TAC_ERROR_TYPES.INVALID_NODE, "'if' statement has no condition.", node); return; }
    const cond = this.expression(node.condition);
    if (cond == null) { this.restore(snap); return; }

    if (!node.alternate) {
      const endLabel = this.newLabel();
      this.emit(TAC_KINDS.COND_JUMP, 'ifFalse', cond, null, endLabel, node);
      this.statement(node.consequent);
      this.emit(TAC_KINDS.LABEL, 'label', null, null, endLabel, node);
      return;
    }

    const elseLabel = this.newLabel();
    const endLabel = this.newLabel();
    this.emit(TAC_KINDS.COND_JUMP, 'ifFalse', cond, null, elseLabel, node);
    this.statement(node.consequent);
    this.emit(TAC_KINDS.JUMP, 'goto', null, null, endLabel, node);
    this.emit(TAC_KINDS.LABEL, 'label', null, null, elseLabel, node);
    this.statement(node.alternate);
    this.emit(TAC_KINDS.LABEL, 'label', null, null, endLabel, node);
  }

  whileLoop(node) {
    const snap = this.snapshot();
    if (!node.condition) { this.fail(TAC_ERROR_TYPES.INVALID_NODE, "'while' statement has no condition.", node); return; }
    const startLabel = this.newLabel();
    const endLabel = this.newLabel();
    this.emit(TAC_KINDS.LABEL, 'label', null, null, startLabel, node);
    const cond = this.expression(node.condition);
    if (cond == null) { this.restore(snap); return; }
    this.emit(TAC_KINDS.COND_JUMP, 'ifFalse', cond, null, endLabel, node);
    this.statement(node.body);
    this.emit(TAC_KINDS.JUMP, 'goto', null, null, startLabel, node);
    this.emit(TAC_KINDS.LABEL, 'label', null, null, endLabel, node);
  }

  returnStatement(node) {
    let value = null;
    if (node.argument) {
      value = this.expression(node.argument);
      if (value == null) return null;
    }
    this.emit(TAC_KINDS.RETURN, 'return', value, null, null, node);
    return true;
  }

  functionDeclaration(node) {
    const name = node.name || node.id?.name;
    if (!name) { this.fail(TAC_ERROR_TYPES.INVALID_NODE, 'Function declaration has no name.', node); return; }
    if (!node.body) return; // prototype only: nothing to generate
    this.emit(TAC_KINDS.FUNC_BEGIN, 'func_begin', name, String(node.params?.length ?? 0), null, node);
    if (node.body.type === NODE_TYPES.BLOCK) this.statements(node.body.body);
    else this.statement(node.body);
    this.emit(TAC_KINDS.FUNC_END, 'func_end', name, null, null, node);
  }

  // ----------------------------------------------------------- expressions

  /**
   * Generate code for an expression and return its operand: a variable name,
   * a literal, or a fresh temporary. Returns null (after recording an error) on failure.
   * `discard` means the value is unused (expression statement), which avoids dead temporaries.
   */
  expression(node, { discard = false } = {}) {
    if (!node || typeof node !== 'object') {
      return this.fail(TAC_ERROR_TYPES.INVALID_NODE, 'Missing operand: an expression node is empty (null) in the AST.', null);
    }
    switch (node.type) {
      case NODE_TYPES.NUMERIC_LITERAL: {
        const text = node.raw != null ? String(node.raw) : String(node.value);
        if (text === '' || text === 'NaN') return this.fail(TAC_ERROR_TYPES.INVALID_NODE, 'Numeric literal has no valid value.', node);
        return text;
      }
      case NODE_TYPES.IDENTIFIER:
        if (!node.name) return this.fail(TAC_ERROR_TYPES.INVALID_NODE, 'Identifier has no name.', node);
        return node.name;
      case NODE_TYPES.BINARY_EXPRESSION:
        return this.binary(node);
      case NODE_TYPES.UNARY_EXPRESSION:
        return this.unary(node, discard);
      case NODE_TYPES.ASSIGNMENT:
        return this.assignment(node);
      case NODE_TYPES.CALL_EXPRESSION:
        return this.call(node, discard);
      default:
        return this.fail(TAC_ERROR_TYPES.UNSUPPORTED_NODE, `Unsupported AST node type '${node.type}' in expression.`, node);
    }
  }

  binary(node) {
    if (!BINARY_OPS.has(node.operator)) {
      return this.fail(TAC_ERROR_TYPES.INVALID_OPERATOR, `Unsupported binary operator '${node.operator}'.`, node);
    }
    // Left operand is fully evaluated before the right one; this fixes the instruction order.
    const left = this.expression(node.left);
    if (left == null) return null;
    const right = this.expression(node.right);
    if (right == null) return null;
    const temp = this.newTemp();
    this.emit(TAC_KINDS.BINARY, node.operator, left, right, temp, node);
    return temp;
  }

  unary(node, discard) {
    const op = node.operator;

    if (op === '++' || op === '--') {
      const target = node.argument;
      if (!target || target.type !== NODE_TYPES.IDENTIFIER) {
        return this.fail(TAC_ERROR_TYPES.INVALID_NODE, `Operand of '${op}' must be a variable.`, target || node);
      }
      const arith = op === '++' ? '+' : '-';
      const isPostfix = node.prefix === false;
      // Postfix used as a value yields the OLD value, so snapshot it before updating.
      const old = isPostfix && !discard ? this.newTemp() : null;
      if (old) this.emit(TAC_KINDS.COPY, '=', target.name, null, old, node);
      const next = this.newTemp();
      this.emit(TAC_KINDS.BINARY, arith, target.name, '1', next, node);
      this.emit(TAC_KINDS.COPY, '=', next, null, target.name, node);
      return old ?? next;
    }

    if (op !== '-' && op !== '+' && op !== '!') {
      return this.fail(TAC_ERROR_TYPES.INVALID_OPERATOR, `Unsupported unary operator '${op}'.`, node);
    }
    const operand = this.expression(node.argument);
    if (operand == null) return null;
    if (op === '+') return operand; // unary plus is the identity: no instruction needed
    const temp = this.newTemp();
    this.emit(TAC_KINDS.UNARY, op === '-' ? 'neg' : 'not', operand, null, temp, node);
    return temp;
  }

  call(node, discard) {
    if (!node.callee || node.callee.type !== NODE_TYPES.IDENTIFIER) {
      return this.fail(TAC_ERROR_TYPES.INVALID_NODE, 'Only calls to a named function are supported.', node.callee || node);
    }
    const places = [];
    for (const arg of node.args || []) {
      const place = this.expression(arg);
      if (place == null) return null;
      places.push(place);
    }
    for (const place of places) this.emit(TAC_KINDS.PARAM, 'param', place, null, null, node);
    const result = discard ? null : this.newTemp();
    this.emit(TAC_KINDS.CALL, 'call', node.callee.name, String(places.length), result, node);
    return result ?? node.callee.name;
  }
}

/**
 * Generate three-address code from a Module 1C AST.
 *
 * @param {object} ast - Program node from parser/parser.js
 * @returns {{
 *   schema: string, success: boolean, skipped: boolean,
 *   instructions: object[], labels: Record<string, number>,
 *   errors: object[], notes: string[], summary: object
 * }}
 */
export function generateTAC(ast) {
  return new TacGenerator(ast).run();
}
