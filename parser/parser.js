/**
 * IR Studio Syntax Analyzer and Parser (Module 1C).
 *
 * Consumes tokens from the Module 1B lexer (tokenize(source).tokens)
 * and constructs an Abstract Syntax Tree (AST) while detecting syntax errors
 * with exact line and column locations.
 *
 * Implements recursive-descent parsing with precedence climbing for expressions.
 * Includes panic-mode error recovery so subsequent statements continue to be parsed.
 */

import {
  NODE_TYPES,
  createProgram,
  createDeclaration,
  createAssignment,
  createBinaryExpression,
  createUnaryExpression,
  createNumericLiteral,
  createIdentifier,
  createIfElse,
  createWhile,
  createBlock,
  createFunctionDeclaration,
  createReturnStatement,
  createCallExpression,
  createExpressionStatement,
  createEmptyStatement,
} from './ast.js';

export const SYNTAX_ERROR_TYPES = Object.freeze({
  SYNTAX_ERROR: 'SYNTAX_ERROR',
  MISSING_SEMICOLON: 'MISSING_SEMICOLON',
  UNMATCHED_PARENTHESIS: 'UNMATCHED_PARENTHESIS',
  UNMATCHED_BRACE: 'UNMATCHED_BRACE',
  MISSING_OPERAND: 'MISSING_OPERAND',
  INVALID_EXPRESSION: 'INVALID_EXPRESSION',
  INCORRECT_STATEMENT: 'INCORRECT_STATEMENT',
  UNEXPECTED_TOKEN: 'UNEXPECTED_TOKEN',
});

const TYPE_KEYWORDS = new Set([
  'int', 'float', 'double', 'char', 'void', 'long', 'short', 'signed', 'unsigned',
]);

const STATEMENT_STARTERS = new Set([
  'if', 'else', 'while', 'for', 'do', 'return', 'break', 'continue',
  'int', 'float', 'double', 'char', 'void', 'long', 'short', 'signed', 'unsigned', 'const',
]);

// Binary operator precedence levels (higher numbers bind more tightly)
const PRECEDENCE = {
  '||': 1,
  '&&': 2,
  '==': 3, '!=': 3,
  '<': 4, '<=': 4, '>': 4, '>=': 4,
  '+': 5, '-': 5,
  '*': 6, '/': 6, '%': 6,
};

const ASSIGNMENT_OPERATORS = new Set(['=', '+=', '-=', '*=', '/=', '%=']);
const RELATIONAL_OPERATORS = new Set(['==', '!=', '<', '<=', '>', '>=']);
const ARITHMETIC_OPERATORS = new Set(['+', '-', '*', '/', '%']);
const LOGICAL_BINARY_OPERATORS = new Set(['&&', '||']);

export class ParseError extends Error {
  constructor(errorObj) {
    super(errorObj.message);
    this.name = 'ParseError';
    this.diagnostic = errorObj;
  }
}

/**
 * Recursive-descent parser with precedence climbing.
 */
export class Parser {
  constructor(tokens, { source = '' } = {}) {
    this.tokens = Array.isArray(tokens) ? tokens : [];
    this.source = source;
    this.pos = 0;
    this.errors = [];
    this.openBracesStack = []; // tracks '{' tokens for unmatched brace reporting
    this.openParensStack = []; // tracks '(' tokens for unmatched paren reporting
  }

  // --- Token Stream Inspection Helpers ---

  peek(offset = 0) {
    const idx = this.pos + offset;
    if (idx >= this.tokens.length) {
      const last = this.tokens[this.tokens.length - 1];
      const endLine = last ? last.line : 1;
      const endCol = last ? last.column + (last.length || 1) : 1;
      const endOffset = last ? last.offset + (last.length || 0) : (this.source ? this.source.length : 0);
      return {
        type: 'EOF',
        category: 'eof',
        lexeme: '<EOF>',
        line: endLine,
        column: endCol,
        offset: endOffset,
        length: 0,
      };
    }
    return this.tokens[idx];
  }

  current() {
    return this.peek(0);
  }

  previous() {
    return this.tokens[this.pos - 1] || null;
  }

  isAtEnd() {
    return this.pos >= this.tokens.length || this.current().type === 'EOF';
  }

  advance() {
    if (!this.isAtEnd()) this.pos++;
    return this.previous();
  }

  check(type, lexeme) {
    if (this.isAtEnd()) return false;
    const tok = this.current();
    if (type && tok.type !== type) return false;
    if (lexeme !== undefined && tok.lexeme !== lexeme) return false;
    return true;
  }

  match(type, lexeme) {
    if (this.check(type, lexeme)) {
      this.advance();
      return true;
    }
    return false;
  }

  // --- Diagnostics Reporting Helpers ---

  addError(type, message, token = null) {
    const tok = token || this.current();
    const errObj = {
      type,
      severity: 'error',
      message,
      lexeme: tok.lexeme || '',
      line: tok.line || 1,
      column: tok.column || 1,
      offset: tok.offset || 0,
      length: tok.length || 1,
      formatted: `Syntax error at line ${tok.line || 1}, column ${tok.column || 1}: ${message}`,
    };
    this.errors.push(errObj);
    return errObj;
  }

  /**
   * Expect a specific token; if missing, records a syntax error.
   * Does NOT throw unless fatal is true, allowing recovery.
   */
  consume(type, lexeme, customMessage = null, { errorType = SYNTAX_ERROR_TYPES.SYNTAX_ERROR, fatal = false } = {}) {
    if (this.check(type, lexeme)) {
      return this.advance();
    }
    const current = this.current();
    let msg = customMessage;
    if (!msg) {
      if (lexeme) msg = `Expected '${lexeme}', but found '${current.lexeme}'`;
      else if (type) msg = `Expected token of type ${type}, but found '${current.lexeme}'`;
      else msg = `Unexpected token '${current.lexeme}'`;
    }
    const err = this.addError(errorType, msg, current);
    if (fatal) throw new ParseError(err);
    return null;
  }

  expectSemicolon(afterWhat = 'statement') {
    if (this.check('DELIMITER', ';')) {
      return this.advance();
    }
    const current = this.current();
    const prev = this.previous();
    const line = prev ? prev.line : current.line;
    const col = prev ? prev.column + prev.length : current.column;
    const offset = prev ? prev.offset + prev.length : current.offset;

    const errToken = {
      lexeme: current.lexeme === '<EOF>' ? ';' : current.lexeme,
      line,
      column: col,
      offset,
      length: current.lexeme === '<EOF>' ? 0 : current.length,
    };

    this.addError(
      SYNTAX_ERROR_TYPES.MISSING_SEMICOLON,
      `Missing semicolon: expected ';' after ${afterWhat}, found '${current.lexeme}'`,
      errToken
    );
    return null;
  }

  // --- Panic-Mode Error Recovery / Synchronization ---

  synchronize() {
    // Advance at least one token to avoid infinite loop
    this.advance();

    while (!this.isAtEnd()) {
      if (this.previous() && this.previous().lexeme === ';') return;

      const curr = this.current();
      if (curr.lexeme === '}') return;
      if (curr.type === 'KEYWORD' && STATEMENT_STARTERS.has(curr.lexeme)) return;

      this.advance();
    }
  }

  // --- Top-Level / Program Parsing ---

  parse() {
    const startToken = this.current();
    const body = [];

    while (!this.isAtEnd()) {
      try {
        const item = this.parseTopLevelItem();
        if (item) {
          if (Array.isArray(item)) body.push(...item);
          else body.push(item);
        }
      } catch (err) {
        if (err instanceof ParseError) {
          // Error already recorded in this.errors
        } else {
          this.addError(SYNTAX_ERROR_TYPES.SYNTAX_ERROR, err.message || 'Internal parse error', this.current());
        }
        this.synchronize();
      }
    }

    // Check for any unclosed braces or parentheses left on the stack
    while (this.openBracesStack.length > 0) {
      const brace = this.openBracesStack.pop();
      this.addError(
        SYNTAX_ERROR_TYPES.UNMATCHED_BRACE,
        `Unmatched opening brace '{' at line ${brace.line}, column ${brace.column}: missing closing '}'`,
        brace
      );
    }

    while (this.openParensStack.length > 0) {
      const paren = this.openParensStack.pop();
      this.addError(
        SYNTAX_ERROR_TYPES.UNMATCHED_PARENTHESIS,
        `Unmatched opening parenthesis '(' at line ${paren.line}, column ${paren.column}: missing closing ')'`,
        paren
      );
    }

    const lastToken = this.previous() || startToken;
    const loc = {
      line: startToken.line || 1,
      column: startToken.column || 1,
      offset: startToken.offset || 0,
      length: lastToken ? (lastToken.offset + lastToken.length - (startToken.offset || 0)) : 0,
    };

    const programNode = createProgram(body, loc);
    return {
      ast: programNode,
      errors: this.errors,
      success: this.errors.length === 0,
    };
  }

  parseTopLevelItem() {
    // Check for function declaration vs variable declaration vs statement
    if (this.isTypeSpecifier()) {
      // Look ahead to see if it's a function or variable declaration
      return this.parseDeclarationOrFunction();
    }
    return this.parseStatement();
  }

  isTypeSpecifier() {
    const tok = this.current();
    if (tok.lexeme === 'const') return true;
    return tok.type === 'KEYWORD' && TYPE_KEYWORDS.has(tok.lexeme);
  }

  consumeTypeSpecifier() {
    let isConst = false;
    if (this.match('KEYWORD', 'const')) {
      isConst = true;
    }
    const tok = this.current();
    if (tok.type === 'KEYWORD' && TYPE_KEYWORDS.has(tok.lexeme)) {
      this.advance();
      return { typeName: tok.lexeme, isConst, token: tok };
    }
    if (isConst) {
      // e.g. "const a = 10;" defaults type to int
      return { typeName: 'int', isConst, token: this.previous() };
    }
    return null;
  }

  /**
   * Handles declarations starting with a type:
   * e.g. int x = 10;
   *      float f(int a, int b) { ... }
   */
  parseDeclarationOrFunction() {
    const startToken = this.current();
    const typeInfo = this.consumeTypeSpecifier();
    if (!typeInfo) {
      this.addError(SYNTAX_ERROR_TYPES.INCORRECT_STATEMENT, `Expected type specifier, found '${startToken.lexeme}'`, startToken);
      this.synchronize();
      return null;
    }

    // Next token should be an identifier
    if (!this.check('IDENTIFIER')) {
      this.addError(
        SYNTAX_ERROR_TYPES.INCORRECT_STATEMENT,
        `Expected identifier after type '${typeInfo.typeName}', found '${this.current().lexeme}'`,
        this.current()
      );
      this.synchronize();
      return null;
    }

    const idToken = this.advance();
    const idNode = createIdentifier(idToken.lexeme, idToken);

    // If next token is '(', this is a function definition!
    if (this.check('DELIMITER', '(')) {
      return this.parseFunctionDefinition(typeInfo.typeName, idNode, startToken);
    }

    // Otherwise, it is one or more variable declarations (e.g. int a = 5, b = 10;)
    return this.parseVariableDeclarationsRest(typeInfo.typeName, idNode, startToken);
  }

  parseFunctionDefinition(returnType, idNode, startToken) {
    const openParen = this.advance(); // consume '('
    this.openParensStack.push(openParen);

    const params = [];
    if (!this.check('DELIMITER', ')')) {
      do {
        if (this.check('DELIMITER', ')')) break;
        const pType = this.consumeTypeSpecifier();
        if (!pType) {
          this.addError(SYNTAX_ERROR_TYPES.INCORRECT_STATEMENT, `Expected parameter type in function '${idNode.name}', found '${this.current().lexeme}'`);
          break;
        }
        if (!this.check('IDENTIFIER')) {
          this.addError(SYNTAX_ERROR_TYPES.INCORRECT_STATEMENT, `Expected parameter name in function '${idNode.name}', found '${this.current().lexeme}'`);
          break;
        }
        const pIdToken = this.advance();
        const pIdNode = createIdentifier(pIdToken.lexeme, pIdToken);
        params.push({ dataType: pType.typeName, name: pIdNode.name, id: pIdNode });
      } while (this.match('DELIMITER', ','));
    }

    if (this.match('DELIMITER', ')')) {
      this.openParensStack.pop();
    } else {
      this.addError(SYNTAX_ERROR_TYPES.UNMATCHED_PARENTHESIS, `Expected ')' after parameter list in function '${idNode.name}', found '${this.current().lexeme}'`);
    }

    // Function body must be a block '{ ... }' or ';' (prototype)
    if (this.check('DELIMITER', ';')) {
      this.advance();
      const loc = { line: startToken.line, column: startToken.column, offset: startToken.offset, length: (this.previous().offset + this.previous().length) - startToken.offset };
      return createFunctionDeclaration(returnType, idNode, params, null, loc);
    }

    if (!this.check('DELIMITER', '{')) {
      this.addError(SYNTAX_ERROR_TYPES.INCORRECT_STATEMENT, `Expected '{' for body of function '${idNode.name}', found '${this.current().lexeme}'`);
      this.synchronize();
      return null;
    }

    const bodyBlock = this.parseBlock();
    const loc = {
      line: startToken.line,
      column: startToken.column,
      offset: startToken.offset,
      length: (bodyBlock.offset + bodyBlock.length) - startToken.offset,
    };
    return createFunctionDeclaration(returnType, idNode, params, bodyBlock, loc);
  }

  parseVariableDeclarationsRest(dataType, firstIdNode, startToken) {
    const decls = [];

    let currentId = firstIdNode;
    while (true) {
      let init = null;
      if (this.match('ASSIGNMENT_OPERATOR', '=')) {
        init = this.parseExpression();
        if (!init) {
          this.addError(SYNTAX_ERROR_TYPES.MISSING_OPERAND, `Missing expression after '=' in declaration of '${currentId.name}'`, this.current());
        }
      }

      const endTok = this.previous() || currentId;
      const declLoc = {
        line: currentId.line,
        column: currentId.column,
        offset: currentId.offset,
        length: (endTok.offset + endTok.length) - currentId.offset,
      };

      decls.push(createDeclaration(dataType, currentId, init, declLoc));

      if (this.match('DELIMITER', ',')) {
        if (!this.check('IDENTIFIER')) {
          this.addError(SYNTAX_ERROR_TYPES.INCORRECT_STATEMENT, `Expected identifier after ',' in variable declaration, found '${this.current().lexeme}'`, this.current());
          break;
        }
        const nextIdToken = this.advance();
        currentId = createIdentifier(nextIdToken.lexeme, nextIdToken);
      } else {
        break;
      }
    }

    this.expectSemicolon('variable declaration');
    return decls.length === 1 ? decls[0] : decls;
  }

  // --- Statement Parsing ---

  parseStatement() {
    // Lone semicolon
    if (this.match('DELIMITER', ';')) {
      return createEmptyStatement(this.previous());
    }

    // Block statement '{' ... '}'
    if (this.check('DELIMITER', '{')) {
      return this.parseBlock();
    }

    // If / Else statement
    if (this.match('KEYWORD', 'if')) {
      return this.parseIfStatement();
    }

    // While loop
    if (this.match('KEYWORD', 'while')) {
      return this.parseWhileStatement();
    }

    // Return statement
    if (this.match('KEYWORD', 'return')) {
      return this.parseReturnStatement();
    }

    // Variable declaration inside block/statement
    if (this.isTypeSpecifier()) {
      return this.parseDeclarationOrFunction();
    }

    // Stray 'else' without 'if'
    if (this.check('KEYWORD', 'else')) {
      const elseToken = this.advance();
      this.addError(SYNTAX_ERROR_TYPES.INCORRECT_STATEMENT, "'else' without a previous 'if'", elseToken);
      this.synchronize();
      return null;
    }

    // Stray closing brace
    if (this.check('DELIMITER', '}')) {
      const braceToken = this.advance();
      this.addError(SYNTAX_ERROR_TYPES.UNMATCHED_BRACE, `Unexpected closing brace '}' without matching opening '{'`, braceToken);
      return null;
    }

    // Assignment or Expression Statement
    return this.parseAssignmentOrExpressionStatement();
  }

  parseBlock() {
    const openBrace = this.advance(); // consume '{'
    this.openBracesStack.push(openBrace);

    const body = [];
    while (!this.check('DELIMITER', '}') && !this.isAtEnd()) {
      try {
        const stmt = this.parseStatement();
        if (stmt) {
          if (Array.isArray(stmt)) body.push(...stmt);
          else body.push(stmt);
        }
      } catch (err) {
        if (!(err instanceof ParseError)) {
          this.addError(SYNTAX_ERROR_TYPES.SYNTAX_ERROR, err.message || 'Error inside block', this.current());
        }
        this.synchronize();
      }
    }

    if (this.match('DELIMITER', '}')) {
      this.openBracesStack.pop();
    } else {
      this.addError(
        SYNTAX_ERROR_TYPES.UNMATCHED_BRACE,
        `Unclosed block: missing closing '}' to match '{' at line ${openBrace.line}, column ${openBrace.column}`,
        openBrace
      );
    }

    const endToken = this.previous() || openBrace;
    const loc = {
      line: openBrace.line,
      column: openBrace.column,
      offset: openBrace.offset,
      length: (endToken.offset + endToken.length) - openBrace.offset,
    };
    return createBlock(body, loc);
  }

  parseIfStatement() {
    const startToken = this.previous(); // 'if'

    if (!this.match('DELIMITER', '(')) {
      this.addError(SYNTAX_ERROR_TYPES.INCORRECT_STATEMENT, `Expected '(' after 'if' for condition, found '${this.current().lexeme}'`, this.current());
    } else {
      this.openParensStack.push(this.previous());
    }

    const condition = this.parseExpression();
    if (!condition) {
      this.addError(SYNTAX_ERROR_TYPES.INVALID_EXPRESSION, "Expected condition expression inside 'if (...)'", this.current());
    }

    if (this.match('DELIMITER', ')')) {
      this.openParensStack.pop();
    } else {
      this.addError(SYNTAX_ERROR_TYPES.UNMATCHED_PARENTHESIS, `Expected ')' after 'if' condition, found '${this.current().lexeme}'`, this.current());
    }

    const consequent = this.parseStatement();

    let alternate = null;
    if (this.match('KEYWORD', 'else')) {
      alternate = this.parseStatement();
    }

    const endToken = this.previous() || startToken;
    const loc = {
      line: startToken.line,
      column: startToken.column,
      offset: startToken.offset,
      length: (endToken.offset + endToken.length) - startToken.offset,
    };

    return createIfElse(condition, consequent, alternate, loc);
  }

  parseWhileStatement() {
    const startToken = this.previous(); // 'while'

    if (!this.match('DELIMITER', '(')) {
      this.addError(SYNTAX_ERROR_TYPES.INCORRECT_STATEMENT, `Expected '(' after 'while' for condition, found '${this.current().lexeme}'`, this.current());
    } else {
      this.openParensStack.push(this.previous());
    }

    const condition = this.parseExpression();
    if (!condition) {
      this.addError(SYNTAX_ERROR_TYPES.INVALID_EXPRESSION, "Expected condition expression inside 'while (...)'", this.current());
    }

    if (this.match('DELIMITER', ')')) {
      this.openParensStack.pop();
    } else {
      this.addError(SYNTAX_ERROR_TYPES.UNMATCHED_PARENTHESIS, `Expected ')' after 'while' condition, found '${this.current().lexeme}'`, this.current());
    }

    const body = this.parseStatement();

    const endToken = this.previous() || startToken;
    const loc = {
      line: startToken.line,
      column: startToken.column,
      offset: startToken.offset,
      length: (endToken.offset + endToken.length) - startToken.offset,
    };

    return createWhile(condition, body, loc);
  }

  parseReturnStatement() {
    const startToken = this.previous(); // 'return'
    let argument = null;

    if (!this.check('DELIMITER', ';')) {
      argument = this.parseExpression();
    }

    this.expectSemicolon('return statement');
    const endToken = this.previous() || startToken;
    const loc = {
      line: startToken.line,
      column: startToken.column,
      offset: startToken.offset,
      length: (endToken.offset + endToken.length) - startToken.offset,
    };
    return createReturnStatement(argument, loc);
  }

  parseAssignmentOrExpressionStatement() {
    const startToken = this.current();

    // Check if this is a direct assignment statement:
    // identifier ('=' | '+=' | '-=' | '*=' | '/=' | '%=') expression ';'
    if (this.check('IDENTIFIER') && this.peek(1) && ASSIGNMENT_OPERATORS.has(this.peek(1).lexeme)) {
      const idToken = this.advance();
      const opToken = this.advance();
      const left = createIdentifier(idToken.lexeme, idToken);
      const right = this.parseExpression();
      if (!right) {
        this.addError(SYNTAX_ERROR_TYPES.MISSING_OPERAND, `Missing expression on right-hand side of '${opToken.lexeme}'`, this.current());
      }
      this.expectSemicolon('assignment statement');

      const endToken = this.previous() || opToken;
      const loc = {
        line: startToken.line,
        column: startToken.column,
        offset: startToken.offset,
        length: (endToken.offset + endToken.length) - startToken.offset,
      };
      return createAssignment(opToken.lexeme, left, right, loc);
    }

    // Otherwise, parse general expression statement
    const expr = this.parseExpression();
    if (!expr) {
      // If we couldn't parse an expression, emit unexpected token and advance
      const tok = this.current();
      this.addError(SYNTAX_ERROR_TYPES.UNEXPECTED_TOKEN, `Unexpected token '${tok.lexeme}' where statement was expected`, tok);
      this.advance();
      return null;
    }

    this.expectSemicolon('expression statement');
    const endToken = this.previous() || startToken;
    const loc = {
      line: startToken.line,
      column: startToken.column,
      offset: startToken.offset,
      length: (endToken.offset + endToken.length) - startToken.offset,
    };

    // If the top expression is already an Assignment, return it directly
    if (expr.type === NODE_TYPES.ASSIGNMENT) {
      return expr;
    }
    return createExpressionStatement(expr, loc);
  }

  // --- Expression Parsing (Precedence Climbing & Pratt Parsing) ---

  parseExpression() {
    return this.parseAssignmentExpression();
  }

  parseAssignmentExpression() {
    const expr = this.parseLogicalOrExpression();

    if (this.isAtEnd()) return expr;

    const op = this.current();
    if (ASSIGNMENT_OPERATORS.has(op.lexeme)) {
      this.advance(); // consume assignment operator

      // Check that left is a valid lvalue (an Identifier)
      if (!expr || expr.type !== NODE_TYPES.IDENTIFIER) {
        this.addError(SYNTAX_ERROR_TYPES.INVALID_EXPRESSION, `Invalid left-hand side in assignment: expected variable identifier`, expr || op);
      }

      // Right-associative: parse RHS with assignment expression
      const right = this.parseAssignmentExpression();
      if (!right) {
        this.addError(SYNTAX_ERROR_TYPES.MISSING_OPERAND, `Missing expression on right-hand side of '${op.lexeme}'`, this.current());
      }

      const loc = {
        line: expr ? expr.line : op.line,
        column: expr ? expr.column : op.column,
        offset: expr ? expr.offset : op.offset,
        length: right ? (right.offset + right.length - (expr ? expr.offset : op.offset)) : op.length,
      };

      return createAssignment(op.lexeme, expr, right, loc);
    }

    return expr;
  }

  parseLogicalOrExpression() {
    let left = this.parseLogicalAndExpression();

    while (this.match('LOGICAL_OPERATOR', '||')) {
      const op = this.previous();
      const right = this.parseLogicalAndExpression();
      if (!right) {
        this.addError(SYNTAX_ERROR_TYPES.MISSING_OPERAND, `Missing operand after '||'`, this.current());
      }
      const loc = {
        line: left.line,
        column: left.column,
        offset: left.offset,
        length: right ? (right.offset + right.length - left.offset) : op.length,
      };
      left = createBinaryExpression('||', left, right, loc);
    }

    return left;
  }

  parseLogicalAndExpression() {
    let left = this.parseEqualityExpression();

    while (this.match('LOGICAL_OPERATOR', '&&')) {
      const op = this.previous();
      const right = this.parseEqualityExpression();
      if (!right) {
        this.addError(SYNTAX_ERROR_TYPES.MISSING_OPERAND, `Missing operand after '&&'`, this.current());
      }
      const loc = {
        line: left.line,
        column: left.column,
        offset: left.offset,
        length: right ? (right.offset + right.length - left.offset) : op.length,
      };
      left = createBinaryExpression('&&', left, right, loc);
    }

    return left;
  }

  parseEqualityExpression() {
    let left = this.parseRelationalExpression();

    while (this.check('RELATIONAL_OPERATOR', '==') || this.check('RELATIONAL_OPERATOR', '!=')) {
      const op = this.advance();
      const right = this.parseRelationalExpression();
      if (!right) {
        this.addError(SYNTAX_ERROR_TYPES.MISSING_OPERAND, `Missing operand after '${op.lexeme}'`, this.current());
      }
      const loc = {
        line: left.line,
        column: left.column,
        offset: left.offset,
        length: right ? (right.offset + right.length - left.offset) : op.length,
      };
      left = createBinaryExpression(op.lexeme, left, right, loc);
    }

    return left;
  }

  parseRelationalExpression() {
    let left = this.parseAdditiveExpression();

    while (
      this.check('RELATIONAL_OPERATOR', '<') ||
      this.check('RELATIONAL_OPERATOR', '<=') ||
      this.check('RELATIONAL_OPERATOR', '>') ||
      this.check('RELATIONAL_OPERATOR', '>=')
    ) {
      const op = this.advance();
      const right = this.parseAdditiveExpression();
      if (!right) {
        this.addError(SYNTAX_ERROR_TYPES.MISSING_OPERAND, `Missing operand after '${op.lexeme}'`, this.current());
      }
      const loc = {
        line: left.line,
        column: left.column,
        offset: left.offset,
        length: right ? (right.offset + right.length - left.offset) : op.length,
      };
      left = createBinaryExpression(op.lexeme, left, right, loc);
    }

    return left;
  }

  parseAdditiveExpression() {
    let left = this.parseMultiplicativeExpression();

    while (this.check('ARITHMETIC_OPERATOR', '+') || this.check('ARITHMETIC_OPERATOR', '-')) {
      const op = this.advance();
      const right = this.parseMultiplicativeExpression();
      if (!right) {
        this.addError(SYNTAX_ERROR_TYPES.MISSING_OPERAND, `Missing operand after '${op.lexeme}'`, this.current());
      }
      const loc = {
        line: left.line,
        column: left.column,
        offset: left.offset,
        length: right ? (right.offset + right.length - left.offset) : op.length,
      };
      left = createBinaryExpression(op.lexeme, left, right, loc);
    }

    return left;
  }

  parseMultiplicativeExpression() {
    let left = this.parseUnaryExpression();

    while (
      this.check('ARITHMETIC_OPERATOR', '*') ||
      this.check('ARITHMETIC_OPERATOR', '/') ||
      this.check('ARITHMETIC_OPERATOR', '%')
    ) {
      const op = this.advance();
      const right = this.parseUnaryExpression();
      if (!right) {
        this.addError(SYNTAX_ERROR_TYPES.MISSING_OPERAND, `Missing operand after '${op.lexeme}'`, this.current());
      }
      const loc = {
        line: left ? left.line : op.line,
        column: left ? left.column : op.column,
        offset: left ? left.offset : op.offset,
        length: right ? (right.offset + right.length - (left ? left.offset : op.offset)) : op.length,
      };
      left = createBinaryExpression(op.lexeme, left, right, loc);
    }

    return left;
  }

  parseUnaryExpression() {
    // Prefix unary operators: +, -, !, ++, --
    const tok = this.current();
    if (
      (tok.type === 'ARITHMETIC_OPERATOR' && (tok.lexeme === '+' || tok.lexeme === '-' || tok.lexeme === '++' || tok.lexeme === '--')) ||
      (tok.type === 'LOGICAL_OPERATOR' && tok.lexeme === '!')
    ) {
      const op = this.advance();
      const argument = this.parseUnaryExpression();
      if (!argument) {
        this.addError(SYNTAX_ERROR_TYPES.MISSING_OPERAND, `Missing operand after unary operator '${op.lexeme}'`, this.current());
      }
      const loc = {
        line: op.line,
        column: op.column,
        offset: op.offset,
        length: argument ? (argument.offset + argument.length - op.offset) : op.length,
      };
      return createUnaryExpression(op.lexeme, argument, true, loc);
    }

    return this.parsePostfixExpression();
  }

  parsePostfixExpression() {
    let expr = this.parsePrimaryExpression();
    if (!expr) return null;

    while (true) {
      // Postfix ++ / --
      if (
        this.check('ARITHMETIC_OPERATOR', '++') ||
        this.check('ARITHMETIC_OPERATOR', '--')
      ) {
        const op = this.advance();
        const loc = {
          line: expr.line,
          column: expr.column,
          offset: expr.offset,
          length: (op.offset + op.length) - expr.offset,
        };
        expr = createUnaryExpression(op.lexeme, expr, false, loc);
        continue;
      }

      // Function call: expr '(' [arg1, arg2, ...] ')'
      if (this.match('DELIMITER', '(')) {
        const openParen = this.previous();
        this.openParensStack.push(openParen);

        const args = [];
        if (!this.check('DELIMITER', ')')) {
          do {
            if (this.check('DELIMITER', ')')) break;
            const arg = this.parseExpression();
            if (arg) args.push(arg);
            else break;
          } while (this.match('DELIMITER', ','));
        }

        if (this.match('DELIMITER', ')')) {
          this.openParensStack.pop();
        } else {
          this.addError(SYNTAX_ERROR_TYPES.UNMATCHED_PARENTHESIS, `Expected ')' after function call arguments, found '${this.current().lexeme}'`, this.current());
        }

        const closeTok = this.previous();
        const loc = {
          line: expr.line,
          column: expr.column,
          offset: expr.offset,
          length: (closeTok.offset + closeTok.length) - expr.offset,
        };
        expr = createCallExpression(expr, args, loc);
        continue;
      }

      break;
    }

    return expr;
  }

  parsePrimaryExpression() {
    if (this.isAtEnd()) return null;

    const tok = this.current();

    // Integer Literal
    if (tok.type === 'INTEGER_LITERAL') {
      this.advance();
      return createNumericLiteral(tok.lexeme, tok.lexeme, 'int', tok);
    }

    // Float Literal
    if (tok.type === 'FLOAT_LITERAL') {
      this.advance();
      return createNumericLiteral(tok.lexeme, tok.lexeme, 'float', tok);
    }

    // Identifier
    if (tok.type === 'IDENTIFIER') {
      this.advance();
      return createIdentifier(tok.lexeme, tok);
    }

    // Parenthesized Expression '(' expr ')'
    if (this.match('DELIMITER', '(')) {
      const openParen = this.previous();
      this.openParensStack.push(openParen);

      if (this.check('DELIMITER', ')')) {
        this.addError(SYNTAX_ERROR_TYPES.INVALID_EXPRESSION, "Expected expression inside parentheses '()'", this.current());
        this.advance();
        this.openParensStack.pop();
        return null;
      }

      const inner = this.parseExpression();

      if (this.match('DELIMITER', ')')) {
        this.openParensStack.pop();
      } else {
        this.addError(
          SYNTAX_ERROR_TYPES.UNMATCHED_PARENTHESIS,
          `Expected closing ')' to match '(' at line ${openParen.line}, column ${openParen.column}, found '${this.current().lexeme}'`,
          this.current()
        );
      }

      // Check for adjacent invalid expressions like (a + b) 10
      return inner;
    }

    // If we get here, it's not a valid primary token
    return null;
  }
}

/**
 * Main parse function.
 * @param {object[]} tokens - Array of tokens from tokenize(source).tokens
 * @param {{ source?: string }} options
 * @returns {{ ast: object, errors: object[], success: boolean }}
 */
export function parse(tokens, options = {}) {
  const parser = new Parser(tokens, options);
  return parser.parse();
}
