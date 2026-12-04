/**
 * IR Studio Semantic Analyzer (Module 1C).
 *
 * Implements semantic checks on the Abstract Syntax Tree (AST):
 *  - Undeclared variables
 *  - Duplicate declarations in the same scope
 *  - Invalid variable references (out of scope, used before declaration)
 *  - Basic type mismatch detection (float to int loss of precision, invalid modulo on float)
 *  - Function parameter and call consistency
 *
 * Maintains a nested Symbol Table hierarchy.
 */

import { NODE_TYPES } from './ast.js';

export const SEMANTIC_DIAGNOSTIC_TYPES = Object.freeze({
  UNDECLARED_VARIABLE: 'UNDECLARED_VARIABLE',
  DUPLICATE_DECLARATION: 'DUPLICATE_DECLARATION',
  INVALID_REFERENCE: 'INVALID_REFERENCE',
  TYPE_MISMATCH: 'TYPE_MISMATCH',
  INVALID_OPERAND: 'INVALID_OPERAND',
});

export class Scope {
  constructor(parent = null, kind = 'block') {
    this.parent = parent;
    this.kind = kind; // 'global' | 'function' | 'block'
    this.level = parent ? parent.level + 1 : 0;
    this.symbols = new Map();
  }

  define(name, symbol) {
    if (this.symbols.has(name)) {
      return { success: false, existing: this.symbols.get(name) };
    }
    this.symbols.set(name, {
      ...symbol,
      scopeLevel: this.level,
      scopeKind: this.kind,
    });
    return { success: true };
  }

  resolve(name) {
    if (this.symbols.has(name)) {
      return this.symbols.get(name);
    }
    if (this.parent) {
      return this.parent.resolve(name);
    }
    return null;
  }

  resolveLocal(name) {
    return this.symbols.get(name) || null;
  }
}

export class SemanticAnalyzer {
  constructor(ast, { source = '' } = {}) {
    this.ast = ast;
    this.source = source;
    this.diagnostics = [];
    this.currentScope = new Scope(null, 'global');
    this.allSymbols = [];
    this.currentFunction = null;
  }

  addDiagnostic(type, severity, message, node) {
    const diag = {
      type,
      severity, // 'error' | 'warning'
      message,
      lexeme: node?.lexeme || node?.name || node?.raw || (node?.operator || ''),
      line: node?.line || 1,
      column: node?.column || 1,
      offset: node?.offset || 0,
      length: node?.length || (node?.name ? node.name.length : 1),
      formatted: `Semantic ${severity} at line ${node?.line || 1}, column ${node?.column || 1}: ${message}`,
    };
    this.diagnostics.push(diag);
    return diag;
  }

  analyze() {
    if (!this.ast || this.ast.type !== NODE_TYPES.PROGRAM) {
      return {
        diagnostics: this.diagnostics,
        symbols: this.allSymbols,
        success: true,
      };
    }

    for (const item of this.ast.body || []) {
      this.analyzeNode(item);
    }

    const errors = this.diagnostics.filter((d) => d.severity === 'error');
    return {
      diagnostics: this.diagnostics,
      errors,
      symbols: this.allSymbols,
      success: errors.length === 0,
    };
  }

  analyzeNode(node) {
    if (!node || typeof node !== 'object') return null;

    switch (node.type) {
      case NODE_TYPES.PROGRAM:
        for (const item of node.body || []) this.analyzeNode(item);
        return null;

      case NODE_TYPES.DECLARATION:
        return this.analyzeDeclaration(node);

      case NODE_TYPES.FUNCTION_DECLARATION:
        return this.analyzeFunctionDeclaration(node);

      case NODE_TYPES.BLOCK:
        return this.analyzeBlock(node);

      case NODE_TYPES.ASSIGNMENT:
        return this.analyzeAssignment(node);

      case NODE_TYPES.IF_ELSE:
        return this.analyzeIfElse(node);

      case NODE_TYPES.WHILE:
        return this.analyzeWhile(node);

      case NODE_TYPES.RETURN_STATEMENT:
        return this.analyzeReturn(node);

      case NODE_TYPES.EXPRESSION_STATEMENT:
        return this.analyzeNode(node.expression);

      case NODE_TYPES.BINARY_EXPRESSION:
        return this.analyzeBinaryExpression(node);

      case NODE_TYPES.UNARY_EXPRESSION:
        return this.analyzeUnaryExpression(node);

      case NODE_TYPES.CALL_EXPRESSION:
        return this.analyzeCallExpression(node);

      case NODE_TYPES.IDENTIFIER:
        return this.analyzeIdentifier(node);

      case NODE_TYPES.NUMERIC_LITERAL:
        return node.dataType || 'int';

      case NODE_TYPES.EMPTY_STATEMENT:
        return null;

      default:
        return null;
    }
  }

  analyzeDeclaration(node) {
    const varName = node.name || node.id?.name;
    const dataType = node.dataType || 'int';

    // Check duplicate declaration in the same scope
    const defResult = this.currentScope.define(varName, {
      name: varName,
      dataType,
      kind: 'variable',
      line: node.line,
      column: node.column,
      offset: node.offset,
      length: node.length,
    });

    if (!defResult.success) {
      const prev = defResult.existing;
      this.addDiagnostic(
        SEMANTIC_DIAGNOSTIC_TYPES.DUPLICATE_DECLARATION,
        'error',
        `Duplicate declaration of variable '${varName}' in the same scope (first declared at line ${prev.line}, column ${prev.column})`,
        node.id || node
      );
    } else {
      this.allSymbols.push({
        name: varName,
        dataType,
        kind: 'variable',
        line: node.line,
        column: node.column,
        scopeLevel: this.currentScope.level,
      });
    }

    // Check initializer expression, if present
    if (node.init) {
      const initType = this.analyzeNode(node.init);
      if (initType && dataType === 'int' && initType === 'float') {
        this.addDiagnostic(
          SEMANTIC_DIAGNOSTIC_TYPES.TYPE_MISMATCH,
          'warning',
          `Initializing 'int' variable '${varName}' with 'float' expression may lose precision`,
          node.init
        );
      }
    }

    return dataType;
  }

  analyzeFunctionDeclaration(node) {
    const fnName = node.name || node.id?.name;
    const returnType = node.returnType || 'void';

    // Define function in enclosing scope
    const defResult = this.currentScope.define(fnName, {
      name: fnName,
      dataType: returnType,
      kind: 'function',
      paramCount: node.params?.length || 0,
      params: node.params,
      line: node.line,
      column: node.column,
      offset: node.offset,
      length: node.length,
    });

    if (!defResult.success) {
      const prev = defResult.existing;
      this.addDiagnostic(
        SEMANTIC_DIAGNOSTIC_TYPES.DUPLICATE_DECLARATION,
        'error',
        `Duplicate declaration of function '${fnName}' (previously declared at line ${prev.line}, column ${prev.column})`,
        node.id || node
      );
    } else {
      this.allSymbols.push({
        name: fnName,
        dataType: returnType,
        kind: 'function',
        line: node.line,
        column: node.column,
        scopeLevel: this.currentScope.level,
      });
    }

    // Enter function scope
    const prevFunction = this.currentFunction;
    this.currentFunction = { name: fnName, returnType };
    const fnScope = new Scope(this.currentScope, 'function');
    this.currentScope = fnScope;

    // Define parameters in function scope
    for (const param of node.params || []) {
      const pName = param.name || param.id?.name;
      const pType = param.dataType || 'int';
      const pDef = this.currentScope.define(pName, {
        name: pName,
        dataType: pType,
        kind: 'parameter',
        line: param.id?.line || node.line,
        column: param.id?.column || node.column,
      });
      if (!pDef.success) {
        this.addDiagnostic(
          SEMANTIC_DIAGNOSTIC_TYPES.DUPLICATE_DECLARATION,
          'error',
          `Duplicate parameter name '${pName}' in function '${fnName}'`,
          param.id || node
        );
      } else {
        this.allSymbols.push({
          name: pName,
          dataType: pType,
          kind: 'parameter',
          line: param.id?.line || node.line,
          column: param.id?.column || node.column,
          scopeLevel: this.currentScope.level,
        });
      }
    }

    // Analyze body block
    if (node.body) {
      if (node.body.type === NODE_TYPES.BLOCK) {
        for (const stmt of node.body.body || []) {
          this.analyzeNode(stmt);
        }
      } else {
        this.analyzeNode(node.body);
      }
    }

    // Leave function scope
    this.currentScope = fnScope.parent;
    this.currentFunction = prevFunction;
    return returnType;
  }

  analyzeBlock(node) {
    const blockScope = new Scope(this.currentScope, 'block');
    this.currentScope = blockScope;

    for (const stmt of node.body || []) {
      this.analyzeNode(stmt);
    }

    this.currentScope = blockScope.parent;
    return null;
  }

  analyzeAssignment(node) {
    const leftId = node.left;
    let targetType = 'int';

    if (leftId && leftId.type === NODE_TYPES.IDENTIFIER) {
      const resolved = this.currentScope.resolve(leftId.name);
      if (!resolved) {
        this.addDiagnostic(
          SEMANTIC_DIAGNOSTIC_TYPES.UNDECLARED_VARIABLE,
          'error',
          `Undeclared variable '${leftId.name}': cannot assign to variable before declaration`,
          leftId
        );
      } else {
        targetType = resolved.dataType || 'int';
      }
    } else {
      this.analyzeNode(leftId);
    }

    const rightType = this.analyzeNode(node.right);

    if (targetType === 'int' && rightType === 'float') {
      this.addDiagnostic(
        SEMANTIC_DIAGNOSTIC_TYPES.TYPE_MISMATCH,
        'warning',
        `Type mismatch: assigning 'float' expression to 'int' variable '${leftId?.name || 'target'}' may lose precision`,
        node
      );
    }

    return targetType;
  }

  analyzeIdentifier(node) {
    const resolved = this.currentScope.resolve(node.name);
    if (!resolved) {
      this.addDiagnostic(
        SEMANTIC_DIAGNOSTIC_TYPES.UNDECLARED_VARIABLE,
        'error',
        `Undeclared variable '${node.name}': variable must be declared before use`,
        node
      );
      return 'int'; // fallback type
    }
    return resolved.dataType || 'int';
  }

  analyzeBinaryExpression(node) {
    const leftType = this.analyzeNode(node.left) || 'int';
    const rightType = this.analyzeNode(node.right) || 'int';
    const op = node.operator;

    // Modulo requires integer operands in C
    if (op === '%') {
      if (leftType === 'float' || rightType === 'float') {
        this.addDiagnostic(
          SEMANTIC_DIAGNOSTIC_TYPES.INVALID_OPERAND,
          'error',
          `Invalid operands to binary '%' (have '${leftType}' and '${rightType}'): modulo operator requires integer operands`,
          node
        );
      }
      return 'int';
    }

    // Relational and logical operators always return integer (boolean)
    if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(op)) {
      return 'int';
    }

    // Arithmetic operators: if either operand is float, result is float
    if (leftType === 'float' || rightType === 'float') {
      return 'float';
    }
    return 'int';
  }

  analyzeUnaryExpression(node) {
    const argType = this.analyzeNode(node.argument) || 'int';
    const op = node.operator;

    if (op === '++' || op === '--') {
      // Must be applied to an identifier (lvalue)
      if (node.argument?.type !== NODE_TYPES.IDENTIFIER) {
        this.addDiagnostic(
          SEMANTIC_DIAGNOSTIC_TYPES.INVALID_OPERAND,
          'error',
          `Cannot apply '${op}' to a non-variable expression`,
          node
        );
      }
    }

    if (op === '!') return 'int';
    return argType;
  }

  analyzeCallExpression(node) {
    const calleeName = node.callee?.name;
    const resolved = calleeName ? this.currentScope.resolve(calleeName) : null;

    if (!resolved) {
      this.addDiagnostic(
        SEMANTIC_DIAGNOSTIC_TYPES.UNDECLARED_VARIABLE,
        'error',
        `Function '${calleeName}' is called but has not been declared`,
        node.callee || node
      );
    } else if (resolved.kind === 'variable') {
      this.addDiagnostic(
        SEMANTIC_DIAGNOSTIC_TYPES.INVALID_REFERENCE,
        'error',
        `Called object '${calleeName}' is a variable of type '${resolved.dataType}', not a function`,
        node.callee || node
      );
    }

    // Analyze each argument
    for (const arg of node.args || []) {
      this.analyzeNode(arg);
    }

    return resolved?.dataType || 'int';
  }

  analyzeIfElse(node) {
    if (node.condition) this.analyzeNode(node.condition);
    if (node.consequent) this.analyzeNode(node.consequent);
    if (node.alternate) this.analyzeNode(node.alternate);
    return null;
  }

  analyzeWhile(node) {
    if (node.condition) this.analyzeNode(node.condition);
    if (node.body) this.analyzeNode(node.body);
    return null;
  }

  analyzeReturn(node) {
    if (node.argument) {
      const returnType = this.analyzeNode(node.argument);
      if (this.currentFunction && this.currentFunction.returnType === 'void') {
        this.addDiagnostic(
          SEMANTIC_DIAGNOSTIC_TYPES.TYPE_MISMATCH,
          'error',
          `'return' with a value in function '${this.currentFunction.name}' returning void`,
          node
        );
      }
      return returnType;
    }
    return 'void';
  }
}

/**
 * Perform semantic analysis on an AST.
 * @param {object} ast
 * @param {{ source?: string }} options
 * @returns {{ diagnostics: object[], errors: object[], symbols: object[], success: boolean }}
 */
export function analyzeSemantics(ast, options = {}) {
  const analyzer = new SemanticAnalyzer(ast, options);
  return analyzer.analyze();
}
