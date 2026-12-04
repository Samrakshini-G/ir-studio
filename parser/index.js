/**
 * IR Studio Parser & Semantic Analysis Entry Point (Module 1C).
 *
 * Connects the AST definitions, parser, and semantic analyzer.
 */

import { countAstNodes, getAstDepth } from './ast.js';
import { parse } from './parser.js';
import { analyzeSemantics } from './semantics.js';

export const PARSER_SCHEMA = 'irstudio.parser.v1';

/**
 * Parse tokens and perform semantic analysis.
 *
 * @param {object[]} tokens - Tokens from tokenize(source).tokens
 * @param {{ source?: string }} options
 * @returns {{
 *   schema: string,
 *   success: boolean,
 *   ast: object,
 *   syntaxErrors: object[],
 *   semanticErrors: object[],
 *   diagnostics: object[],
 *   symbols: object[],
 *   summary: object
 * }}
 */
export function parseAndAnalyze(tokens, options = {}) {
  const parseResult = parse(tokens, options);
  const ast = parseResult.ast;
  const syntaxErrors = parseResult.errors;

  // Run semantic analysis on whatever AST was generated
  const semanticResult = analyzeSemantics(ast, options);
  const semanticErrors = semanticResult.errors;
  const semanticDiagnostics = semanticResult.diagnostics;

  const diagnostics = [...syntaxErrors, ...semanticDiagnostics];
  const nodeCount = countAstNodes(ast);
  const depth = getAstDepth(ast);
  const statementCount = ast?.body?.length || 0;

  return {
    schema: PARSER_SCHEMA,
    success: syntaxErrors.length === 0 && semanticErrors.length === 0,
    ast,
    syntaxErrors,
    semanticErrors,
    diagnostics,
    symbols: semanticResult.symbols,
    summary: {
      nodeCount,
      statementCount,
      depth,
      syntaxErrorCount: syntaxErrors.length,
      semanticErrorCount: semanticErrors.length,
      symbolCount: semanticResult.symbols.length,
    },
  };
}

export { AST_SCHEMA, NODE_TYPES, countAstNodes, getAstDepth, describeNode } from './ast.js';
export { Parser, parse, SYNTAX_ERROR_TYPES } from './parser.js';
export { SemanticAnalyzer, analyzeSemantics, SEMANTIC_DIAGNOSTIC_TYPES } from './semantics.js';
