/**
 * IR Studio AST Node Definitions and Tree Helpers (Module 1C).
 *
 * Pure, dependency-free ES module.
 * Provides canonical node factories, node types, child traversal,
 * and serialization helpers used by the parser, semantic analyzer,
 * UI tree visualizer, and later Module 2 (IR generation).
 */

export const AST_SCHEMA = 'irstudio.ast.v1';

export const NODE_TYPES = Object.freeze({
  PROGRAM: 'Program',
  DECLARATION: 'Declaration',
  ASSIGNMENT: 'Assignment',
  BINARY_EXPRESSION: 'BinaryExpression',
  UNARY_EXPRESSION: 'UnaryExpression',
  NUMERIC_LITERAL: 'NumericLiteral',
  IDENTIFIER: 'Identifier',
  IF_ELSE: 'IfElse',
  WHILE: 'While',
  BLOCK: 'Block',
  FUNCTION_DECLARATION: 'FunctionDeclaration',
  RETURN_STATEMENT: 'ReturnStatement',
  CALL_EXPRESSION: 'CallExpression',
  EXPRESSION_STATEMENT: 'ExpressionStatement',
  EMPTY_STATEMENT: 'EmptyStatement',
});

let nextNodeId = 1;

/** Resets the node id counter (useful for deterministic tests). */
export function resetNodeIdCounter() {
  nextNodeId = 1;
}

/**
 * Standard location metadata helper.
 * Attaches line, column, offset, length, and loc to a node.
 */
function attachLocation(node, loc = {}) {
  const line = loc.line ?? 1;
  const column = loc.column ?? 1;
  const offset = loc.offset ?? 0;
  const length = loc.length ?? 0;
  const endLine = loc.endLine ?? line;
  const endColumn = loc.endColumn ?? column + length;

  node.nodeId = `node-${nextNodeId++}`;
  node.line = line;
  node.column = column;
  node.offset = offset;
  node.length = length;
  node.loc = {
    start: { line, column, offset },
    end: { line: endLine, column: endColumn, offset: offset + length },
  };
  return node;
}

export function createProgram(body = [], loc = {}) {
  return attachLocation({
    type: NODE_TYPES.PROGRAM,
    body: Array.isArray(body) ? body : [],
  }, loc);
}

export function createDeclaration(dataType, id, init = null, loc = {}) {
  return attachLocation({
    type: NODE_TYPES.DECLARATION,
    dataType: String(dataType || 'int'),
    id, // Identifier node
    name: typeof id === 'string' ? id : (id?.name ?? ''),
    init, // Expression node or null
  }, loc);
}

export function createAssignment(operator, left, right, loc = {}) {
  return attachLocation({
    type: NODE_TYPES.ASSIGNMENT,
    operator: String(operator || '='),
    left, // Identifier node (or lvalue expression)
    right, // Expression node
  }, loc);
}

export function createBinaryExpression(operator, left, right, loc = {}) {
  return attachLocation({
    type: NODE_TYPES.BINARY_EXPRESSION,
    operator: String(operator),
    left,
    right,
  }, loc);
}

export function createUnaryExpression(operator, argument, prefix = true, loc = {}) {
  return attachLocation({
    type: NODE_TYPES.UNARY_EXPRESSION,
    operator: String(operator),
    argument,
    prefix: Boolean(prefix),
  }, loc);
}

export function createNumericLiteral(value, raw, dataType = 'int', loc = {}) {
  return attachLocation({
    type: NODE_TYPES.NUMERIC_LITERAL,
    value: Number(value),
    raw: String(raw ?? value),
    dataType: String(dataType || (String(raw).includes('.') ? 'float' : 'int')),
  }, loc);
}

export function createIdentifier(name, loc = {}) {
  return attachLocation({
    type: NODE_TYPES.IDENTIFIER,
    name: String(name),
  }, loc);
}

export function createIfElse(condition, consequent, alternate = null, loc = {}) {
  return attachLocation({
    type: NODE_TYPES.IF_ELSE,
    condition,
    consequent,
    alternate,
  }, loc);
}

export function createWhile(condition, body, loc = {}) {
  return attachLocation({
    type: NODE_TYPES.WHILE,
    condition,
    body,
  }, loc);
}

export function createBlock(body = [], loc = {}) {
  return attachLocation({
    type: NODE_TYPES.BLOCK,
    body: Array.isArray(body) ? body : [],
  }, loc);
}

export function createFunctionDeclaration(returnType, id, params = [], body = null, loc = {}) {
  return attachLocation({
    type: NODE_TYPES.FUNCTION_DECLARATION,
    returnType: String(returnType || 'void'),
    id,
    name: typeof id === 'string' ? id : (id?.name ?? ''),
    params: Array.isArray(params) ? params : [],
    body,
  }, loc);
}

export function createReturnStatement(argument = null, loc = {}) {
  return attachLocation({
    type: NODE_TYPES.RETURN_STATEMENT,
    argument,
  }, loc);
}

export function createCallExpression(callee, args = [], loc = {}) {
  return attachLocation({
    type: NODE_TYPES.CALL_EXPRESSION,
    callee,
    args: Array.isArray(args) ? args : [],
  }, loc);
}

export function createExpressionStatement(expression, loc = {}) {
  return attachLocation({
    type: NODE_TYPES.EXPRESSION_STATEMENT,
    expression,
  }, loc);
}

export function createEmptyStatement(loc = {}) {
  return attachLocation({
    type: NODE_TYPES.EMPTY_STATEMENT,
  }, loc);
}

/**
 * Returns structured descriptors of direct child nodes for any AST node.
 * Each entry is: { field: string, node: object, index?: number }
 */
export function getChildNodes(node) {
  if (!node || typeof node !== 'object') return [];
  const children = [];

  switch (node.type) {
    case NODE_TYPES.PROGRAM:
    case NODE_TYPES.BLOCK:
      if (Array.isArray(node.body)) {
        node.body.forEach((child, index) => {
          if (child && typeof child === 'object') children.push({ field: 'body', index, node: child });
        });
      }
      break;

    case NODE_TYPES.DECLARATION:
      if (node.id) children.push({ field: 'id', node: node.id });
      if (node.init) children.push({ field: 'init', node: node.init });
      break;

    case NODE_TYPES.ASSIGNMENT:
      if (node.left) children.push({ field: 'left', node: node.left });
      if (node.right) children.push({ field: 'right', node: node.right });
      break;

    case NODE_TYPES.BINARY_EXPRESSION:
      if (node.left) children.push({ field: 'left', node: node.left });
      if (node.right) children.push({ field: 'right', node: node.right });
      break;

    case NODE_TYPES.UNARY_EXPRESSION:
      if (node.argument) children.push({ field: 'argument', node: node.argument });
      break;

    case NODE_TYPES.IF_ELSE:
      if (node.condition) children.push({ field: 'condition', node: node.condition });
      if (node.consequent) children.push({ field: 'consequent', node: node.consequent });
      if (node.alternate) children.push({ field: 'alternate', node: node.alternate });
      break;

    case NODE_TYPES.WHILE:
      if (node.condition) children.push({ field: 'condition', node: node.condition });
      if (node.body) children.push({ field: 'body', node: node.body });
      break;

    case NODE_TYPES.FUNCTION_DECLARATION:
      if (node.id) children.push({ field: 'id', node: node.id });
      if (Array.isArray(node.params)) {
        node.params.forEach((param, index) => {
          if (param?.id) children.push({ field: 'params', index, node: param.id });
        });
      }
      if (node.body) children.push({ field: 'body', node: node.body });
      break;

    case NODE_TYPES.RETURN_STATEMENT:
      if (node.argument) children.push({ field: 'argument', node: node.argument });
      break;

    case NODE_TYPES.CALL_EXPRESSION:
      if (node.callee) children.push({ field: 'callee', node: node.callee });
      if (Array.isArray(node.args)) {
        node.args.forEach((arg, index) => {
          if (arg && typeof arg === 'object') children.push({ field: 'args', index, node: arg });
        });
      }
      break;

    case NODE_TYPES.EXPRESSION_STATEMENT:
      if (node.expression) children.push({ field: 'expression', node: node.expression });
      break;

    default:
      break;
  }

  return children;
}

/**
 * Traverse the AST pre-order or post-order.
 * visitor callback: (node, parent, field, index) => boolean|void
 * Returning false from visitor skips child traversal.
 */
export function walkAst(node, visitor, parent = null, field = null, index = null) {
  if (!node || typeof node !== 'object') return;
  const proceed = visitor(node, parent, field, index);
  if (proceed === false) return;

  const children = getChildNodes(node);
  for (const child of children) {
    walkAst(child.node, visitor, node, child.field, child.index);
  }
}

/** Returns total number of nodes in an AST. */
export function countAstNodes(root) {
  let count = 0;
  walkAst(root, () => { count++; });
  return count;
}

/** Returns maximum depth of the AST. */
export function getAstDepth(node) {
  if (!node || typeof node !== 'object') return 0;
  const children = getChildNodes(node);
  if (children.length === 0) return 1;
  let maxChildDepth = 0;
  for (const child of children) {
    const d = getAstDepth(child.node);
    if (d > maxChildDepth) maxChildDepth = d;
  }
  return 1 + maxChildDepth;
}

/** Human-readable single-line summary of a node for UI presentation. */
export function describeNode(node) {
  if (!node) return 'null';
  switch (node.type) {
    case NODE_TYPES.PROGRAM:
      return `Program (${node.body?.length || 0} top-level statements)`;
    case NODE_TYPES.DECLARATION:
      return `${node.dataType} ${node.name}${node.init ? ' = …' : ''}`;
    case NODE_TYPES.ASSIGNMENT:
      return `${node.left?.name || 'lvalue'} ${node.operator} …`;
    case NODE_TYPES.BINARY_EXPRESSION:
      return `BinaryOp (${node.operator})`;
    case NODE_TYPES.UNARY_EXPRESSION:
      return `UnaryOp (${node.prefix ? `${node.operator}…` : `…${node.operator}`})`;
    case NODE_TYPES.NUMERIC_LITERAL:
      return `${node.value} (${node.dataType})`;
    case NODE_TYPES.IDENTIFIER:
      return `${node.name}`;
    case NODE_TYPES.IF_ELSE:
      return `if (…) ${node.alternate ? 'else …' : ''}`;
    case NODE_TYPES.WHILE:
      return 'while (…)';
    case NODE_TYPES.BLOCK:
      return `{ ${node.body?.length || 0} statements }`;
    case NODE_TYPES.FUNCTION_DECLARATION:
      return `${node.returnType} ${node.name}(…)`;
    case NODE_TYPES.RETURN_STATEMENT:
      return `return${node.argument ? ' …' : ''}`;
    case NODE_TYPES.CALL_EXPRESSION:
      return `${node.callee?.name || 'fn'}(${node.args?.length || 0} args)`;
    case NODE_TYPES.EXPRESSION_STATEMENT:
      return 'ExprStatement';
    default:
      return node.type;
  }
}
