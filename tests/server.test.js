import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { tokenize } from '../lexer/lexer.js';
import { parseAndAnalyze } from '../parser/index.js';
import {
  generateTacForAnalysis,
  generateQuadruplesForAnalysis,
  generateTriplesForAnalysis,
  generateIndirectTriplesForAnalysis,
} from '../ir/index.js';

// Test endpoint handler logic matching server.js handleParse
function mockHandleParse(source) {
  if (typeof source !== 'string') return { status: 400, error: 'INVALID_SOURCE' };
  if (!source.trim()) return { status: 400, error: 'EMPTY_INPUT' };

  const started = performance.now();
  const lexResult = tokenize(source);
  const parseResult = parseAndAnalyze(lexResult.tokens, { source });
  const allDiagnostics = [...lexResult.errors, ...parseResult.diagnostics];

  const tac = generateTacForAnalysis({
    ast: parseResult.ast,
    lexerErrors: lexResult.errors,
    syntaxErrors: parseResult.syntaxErrors,
    semanticErrors: parseResult.semanticErrors,
  });
  const quadruples = generateQuadruplesForAnalysis(tac);
  const triples = generateTriplesForAnalysis(tac);
  const indirectTriples = generateIndirectTriplesForAnalysis(triples);

  return {
    status: 200,
    payload: {
      schema: 'irstudio.analysis.v1',
      success: lexResult.success && parseResult.success,
      tokens: lexResult.tokens,
      lexerErrors: lexResult.errors,
      ast: parseResult.ast,
      syntaxErrors: parseResult.syntaxErrors,
      semanticErrors: parseResult.semanticErrors,
      diagnostics: allDiagnostics,
      symbols: parseResult.symbols,
      tac,
      quadruples,
      triples,
      indirectTriples,
      summary: {
        ...lexResult.summary,
        ...parseResult.summary,
      },
    },
  };
}

test('server endpoint: parse valid declarations and expression', () => {
  const code = 'int a = 10; float b = 20.5; result = a + b * 5;';
  const res = mockHandleParse(code);
  assert.equal(res.status, 200);
  assert.equal(res.payload.success, false); // result undeclared -> semantic error
  assert.ok(res.payload.tokens.length > 0);
  assert.ok(res.payload.ast);
  assert.equal(res.payload.ast.body.length, 3);
  assert.ok(res.payload.diagnostics.some((d) => d.message.includes("'result'")));
});

test('server endpoint: parse valid declared program without errors', () => {
  const code = 'int a = 10; float b = 20.5; float result = a + b * 5;';
  const res = mockHandleParse(code);
  assert.equal(res.status, 200);
  assert.equal(res.payload.success, true);
  assert.equal(res.payload.diagnostics.length, 0);
  assert.equal(res.payload.symbols.length, 3);
  assert.ok(res.payload.tac);
  assert.equal(res.payload.tac.success, true);
  assert.ok(res.payload.quadruples);
  assert.equal(res.payload.quadruples.success, true);
  assert.ok(res.payload.triples);
  assert.equal(res.payload.triples.success, true);
  assert.ok(res.payload.indirectTriples);
  assert.equal(res.payload.indirectTriples.success, true);
  assert.equal(res.payload.indirectTriples.pointers.length, res.payload.triples.triples.length);
});

test('server endpoint: rejects empty source', () => {
  const res = mockHandleParse('   ');
  assert.equal(res.status, 400);
  assert.equal(res.error, 'EMPTY_INPUT');
});
