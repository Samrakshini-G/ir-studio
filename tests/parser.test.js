import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../lexer/lexer.js';
import { parseAndAnalyze, NODE_TYPES, SYNTAX_ERROR_TYPES, SEMANTIC_DIAGNOSTIC_TYPES } from '../parser/index.js';
import { resetNodeIdCounter } from '../parser/ast.js';

function analyzeCode(source) {
  resetNodeIdCounter();
  const lexResult = tokenize(source);
  const parseResult = parseAndAnalyze(lexResult.tokens, { source });
  return { lexResult, parseResult };
}

test('simple variable declaration and assignment', () => {
  const code = 'int a = 10; a = 20;';
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, true);
  assert.equal(parseResult.syntaxErrors.length, 0);
  assert.equal(parseResult.semanticErrors.length, 0);

  const body = parseResult.ast.body;
  assert.equal(body.length, 2);

  // First statement: Declaration
  assert.equal(body[0].type, NODE_TYPES.DECLARATION);
  assert.equal(body[0].dataType, 'int');
  assert.equal(body[0].name, 'a');
  assert.equal(body[0].init.type, NODE_TYPES.NUMERIC_LITERAL);
  assert.equal(body[0].init.value, 10);

  // Second statement: Assignment
  assert.equal(body[1].type, NODE_TYPES.ASSIGNMENT);
  assert.equal(body[1].operator, '=');
  assert.equal(body[1].left.type, NODE_TYPES.IDENTIFIER);
  assert.equal(body[1].left.name, 'a');
  assert.equal(body[1].right.type, NODE_TYPES.NUMERIC_LITERAL);
  assert.equal(body[1].right.value, 20);
});

test('operator precedence: multiplication binds tighter than addition', () => {
  const code = 'int x = 2 + 3 * 4;';
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, true);
  const decl = parseResult.ast.body[0];
  const expr = decl.init;

  // Root should be '+' with left: 2, right: (3 * 4)
  assert.equal(expr.type, NODE_TYPES.BINARY_EXPRESSION);
  assert.equal(expr.operator, '+');
  assert.equal(expr.left.type, NODE_TYPES.NUMERIC_LITERAL);
  assert.equal(expr.left.value, 2);

  assert.equal(expr.right.type, NODE_TYPES.BINARY_EXPRESSION);
  assert.equal(expr.right.operator, '*');
  assert.equal(expr.right.left.value, 3);
  assert.equal(expr.right.right.value, 4);
});

test('parenthesized expressions override operator precedence', () => {
  const code = 'int y = (2 + 3) * 4;';
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, true);
  const decl = parseResult.ast.body[0];
  const expr = decl.init;

  // Root should be '*' with left: (2 + 3), right: 4
  assert.equal(expr.type, NODE_TYPES.BINARY_EXPRESSION);
  assert.equal(expr.operator, '*');
  assert.equal(expr.left.type, NODE_TYPES.BINARY_EXPRESSION);
  assert.equal(expr.left.operator, '+');
  assert.equal(expr.left.left.value, 2);
  assert.equal(expr.left.right.value, 3);
  assert.equal(expr.right.type, NODE_TYPES.NUMERIC_LITERAL);
  assert.equal(expr.right.value, 4);
});

test('nested arithmetic and relational expressions', () => {
  const code = 'int a = 5; int b = 3; int c = a * b + (a - b) / 2;';
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, true);
  assert.equal(parseResult.ast.body.length, 3);
  const cInit = parseResult.ast.body[2].init;

  assert.equal(cInit.type, NODE_TYPES.BINARY_EXPRESSION);
  assert.equal(cInit.operator, '+');
  assert.equal(cInit.left.operator, '*');
  assert.equal(cInit.right.operator, '/');
  assert.equal(cInit.right.left.operator, '-');
});

test('unary operators (prefix and postfix)', () => {
  const code = 'int a = 10; int b = -a; a++; ++b; int c = !a;';
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, true);
  const body = parseResult.ast.body;

  // -a
  assert.equal(body[1].init.type, NODE_TYPES.UNARY_EXPRESSION);
  assert.equal(body[1].init.operator, '-');
  assert.equal(body[1].init.prefix, true);

  // a++ (inside ExpressionStatement or direct UnaryExpression)
  const aInc = body[2].type === NODE_TYPES.EXPRESSION_STATEMENT ? body[2].expression : body[2];
  assert.equal(aInc.type, NODE_TYPES.UNARY_EXPRESSION);
  assert.equal(aInc.operator, '++');
  assert.equal(aInc.prefix, false);

  // ++b
  const bInc = body[3].type === NODE_TYPES.EXPRESSION_STATEMENT ? body[3].expression : body[3];
  assert.equal(bInc.type, NODE_TYPES.UNARY_EXPRESSION);
  assert.equal(bInc.operator, '++');
  assert.equal(bInc.prefix, true);

  // !a
  assert.equal(body[4].init.type, NODE_TYPES.UNARY_EXPRESSION);
  assert.equal(body[4].init.operator, '!');
});

test('valid if/else statements', () => {
  const code = `
    int a = 10;
    int b = 0;
    if (a > 5) {
      b = 1;
    } else {
      b = 2;
    }
  `;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, true);
  const ifStmt = parseResult.ast.body[2];
  assert.equal(ifStmt.type, NODE_TYPES.IF_ELSE);

  // Condition
  assert.equal(ifStmt.condition.type, NODE_TYPES.BINARY_EXPRESSION);
  assert.equal(ifStmt.condition.operator, '>');

  // Consequent block
  assert.equal(ifStmt.consequent.type, NODE_TYPES.BLOCK);
  assert.equal(ifStmt.consequent.body.length, 1);
  assert.equal(ifStmt.consequent.body[0].left.name, 'b');

  // Alternate block
  assert.equal(ifStmt.alternate.type, NODE_TYPES.BLOCK);
  assert.equal(ifStmt.alternate.body.length, 1);
  assert.equal(ifStmt.alternate.body[0].left.name, 'b');
});

test('valid while loops', () => {
  const code = `
    int i = 0;
    int total = 0;
    while (i < 10) {
      total = total + i;
      i = i + 1;
    }
  `;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, true);
  const whileStmt = parseResult.ast.body[2];
  assert.equal(whileStmt.type, NODE_TYPES.WHILE);

  assert.equal(whileStmt.condition.type, NODE_TYPES.BINARY_EXPRESSION);
  assert.equal(whileStmt.condition.operator, '<');
  assert.equal(whileStmt.body.type, NODE_TYPES.BLOCK);
  assert.equal(whileStmt.body.body.length, 2);
});

test('multiple statements and blocks', () => {
  const code = `
    int x = 1;
    {
      int y = 2;
      x = x + y;
    }
    x = x * 2;
  `;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, true);
  assert.equal(parseResult.ast.body.length, 3);
  assert.equal(parseResult.ast.body[0].type, NODE_TYPES.DECLARATION);
  assert.equal(parseResult.ast.body[1].type, NODE_TYPES.BLOCK);
  assert.equal(parseResult.ast.body[2].type, NODE_TYPES.ASSIGNMENT);
});

test('example program from stage 1 parses completely', () => {
  const sample = `
int factorial(int n) {
    int result = 1;
    int i = 1;
    while (i <= n) {
        result = result * i;
        i = i + 1;
    }
    return result;
}

int main() {
    int a = 5;
    int b = 3;
    int c = a * b + (a - b) / 2;
    if (c > 10) {
        c = c - 10;
    } else {
        c = c + 10;
    }
    int f = factorial(a);
    return c + f;
}
  `;
  const { parseResult } = analyzeCode(sample);

  assert.equal(parseResult.success, true);
  assert.equal(parseResult.syntaxErrors.length, 0);
  assert.equal(parseResult.semanticErrors.length, 0);
  assert.equal(parseResult.ast.body.length, 2);
  assert.equal(parseResult.ast.body[0].type, NODE_TYPES.FUNCTION_DECLARATION);
  assert.equal(parseResult.ast.body[1].type, NODE_TYPES.FUNCTION_DECLARATION);
  assert.ok(parseResult.summary.nodeCount > 30);
});

test('syntax error: missing semicolons detected with exact positions', () => {
  const code = `int a = 10\nint b = 20;`;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, false);
  const semiErr = parseResult.syntaxErrors.find((e) => e.type === SYNTAX_ERROR_TYPES.MISSING_SEMICOLON);
  assert.ok(semiErr, 'Should detect MISSING_SEMICOLON');
  assert.equal(semiErr.line, 1);
  assert.ok(semiErr.column >= 10);
  // Parsing recovered and found second declaration
  assert.ok(parseResult.ast.body.length >= 1);
});

test('syntax error: unmatched parentheses', () => {
  const code = `int c = (a + b;`;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, false);
  const parenErr = parseResult.syntaxErrors.find((e) => e.type === SYNTAX_ERROR_TYPES.UNMATCHED_PARENTHESIS);
  assert.ok(parenErr, 'Should detect UNMATCHED_PARENTHESIS');
});

test('syntax error: unmatched brackets / braces', () => {
  const code = `int main() { int a = 5;`;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, false);
  const braceErr = parseResult.syntaxErrors.find((e) => e.type === SYNTAX_ERROR_TYPES.UNMATCHED_BRACE);
  assert.ok(braceErr, 'Should detect UNMATCHED_BRACE');
});

test('syntax error: missing operands', () => {
  const code = `int a = 10; int b = a + ;`;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, false);
  const opErr = parseResult.syntaxErrors.find((e) => e.type === SYNTAX_ERROR_TYPES.MISSING_OPERAND);
  assert.ok(opErr, 'Should detect MISSING_OPERAND');
});

test('syntax error: incorrect statement structure in if and while', () => {
  const code = `while { }`;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, false);
  assert.ok(parseResult.syntaxErrors.length > 0);
});

test('semantic check: undeclared variables', () => {
  const code = `x = 10; int a = y + 5;`;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, false);
  const undeclared = parseResult.semanticErrors.filter((e) => e.type === SEMANTIC_DIAGNOSTIC_TYPES.UNDECLARED_VARIABLE);
  assert.equal(undeclared.length, 2);
  assert.ok(undeclared.some((e) => e.message.includes("'x'")));
  assert.ok(undeclared.some((e) => e.message.includes("'y'")));
});

test('semantic check: duplicate declarations in same scope', () => {
  const code = `
    int a = 10;
    float a = 20.0;
  `;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, false);
  const dup = parseResult.semanticErrors.find((e) => e.type === SEMANTIC_DIAGNOSTIC_TYPES.DUPLICATE_DECLARATION);
  assert.ok(dup, 'Should detect DUPLICATE_DECLARATION');
  assert.equal(dup.line, 3);
  assert.ok(dup.message.includes("'a'"));
});

test('semantic check: block scope isolation (variable out of scope)', () => {
  const code = `
    int a = 1;
    {
      int inner = 2;
      a = a + inner;
    }
    inner = 5;
  `;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, false);
  const undeclared = parseResult.semanticErrors.find((e) => e.type === SEMANTIC_DIAGNOSTIC_TYPES.UNDECLARED_VARIABLE);
  assert.ok(undeclared, 'Should detect undeclared variable when referencing inner from outer scope');
  assert.ok(undeclared.message.includes("'inner'"));
});

test('semantic check: basic type mismatch detection (float to int)', () => {
  const code = `int a = 20.5; a = 3.14;`;
  const { parseResult } = analyzeCode(code);

  const warnings = parseResult.diagnostics.filter((d) => d.type === SEMANTIC_DIAGNOSTIC_TYPES.TYPE_MISMATCH);
  assert.ok(warnings.length >= 1, 'Should emit type mismatch diagnostic for float assigned to int');
});

test('semantic check: modulo operator requires integer operands', () => {
  const code = `float f = 2.5; int r = f % 2;`;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, false);
  const modErr = parseResult.semanticErrors.find((e) => e.type === SEMANTIC_DIAGNOSTIC_TYPES.INVALID_OPERAND);
  assert.ok(modErr, 'Should detect invalid float operand for modulo %');
});

test('operator precedence: logical AND binds tighter than logical OR', () => {
  const code = `int a = 1; int b = 0; int c = 1; int r = a || b && c;`;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, true);
  const rDecl = parseResult.ast.body[3];
  // r should be || with left: a, right: (b && c)
  assert.equal(rDecl.init.operator, '||');
  assert.equal(rDecl.init.right.operator, '&&');
});

test('assignment is right-associative', () => {
  const code = `int a = 0; int b = 0; a = b = 5;`;
  const { parseResult } = analyzeCode(code);

  assert.equal(parseResult.success, true);
  const stmt = parseResult.ast.body[2];
  assert.equal(stmt.type, NODE_TYPES.ASSIGNMENT);
  assert.equal(stmt.left.name, 'a');
  assert.equal(stmt.right.type, NODE_TYPES.ASSIGNMENT);
  assert.equal(stmt.right.left.name, 'b');
  assert.equal(stmt.right.right.value, 5);
});

test('empty input produces empty program and no errors', () => {
  const { parseResult } = analyzeCode('');
  assert.equal(parseResult.success, true);
  assert.equal(parseResult.ast.body.length, 0);
  assert.equal(parseResult.summary.nodeCount, 1); // Program node
  assert.equal(parseResult.syntaxErrors.length, 0);
});
