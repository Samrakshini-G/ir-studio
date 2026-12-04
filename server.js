// Minimal zero-dependency dev server: serves the static site and the lexer API.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenize } from './lexer/lexer.js';
import { parseAndAnalyze } from './parser/index.js';
import {
  generateTacForAnalysis,
  generateQuadruplesForAnalysis,
  generateTriplesForAnalysis,
  generateIndirectTriplesForAnalysis,
} from './ir/index.js';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const PORT = Number(process.env.PORT) || 3000;
const MAX_SOURCE_CHARS = 100_000;
const MAX_BODY_BYTES = 512 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png',
};

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders });
  res.end(JSON.stringify(payload));
}
const apiError = (res, status, code, message, headers) => sendJson(res, status, { error: { code, message } }, headers);

function readBody(req, limit) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(Object.assign(new Error('too large'), { code: 'TOO_LARGE' })); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** POST /api/lex  { source: string }  ->  lexer result JSON (see lexer/lexer.js) */
async function handleLex(req, res) {
  if (req.method !== 'POST') return apiError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST with a JSON body: { "source": "..." }.', { Allow: 'POST' });
  let body;
  try {
    body = JSON.parse(await readBody(req, MAX_BODY_BYTES));
  } catch (err) {
    if (err.code === 'TOO_LARGE') return apiError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
    return apiError(res, 400, 'INVALID_JSON', 'Request body must be valid JSON: { "source": "..." }.');
  }
  if (typeof body?.source !== 'string') return apiError(res, 400, 'INVALID_SOURCE', 'The "source" field must be a string.');
  if (body.source.trim() === '') return apiError(res, 400, 'EMPTY_INPUT', 'There is no source code to analyze. Type or load a program first.');
  if (body.source.length > MAX_SOURCE_CHARS) {
    return apiError(res, 413, 'SOURCE_TOO_LARGE', `Source is too long (limit ${MAX_SOURCE_CHARS.toLocaleString('en-US')} characters).`);
  }
  const started = performance.now();
  const result = tokenize(body.source);
  sendJson(res, 200, { ...result, meta: { elapsedMs: Math.round((performance.now() - started) * 100) / 100 } });
}

/** POST /api/parse  { source: string }  ->  full lexer + AST parser result + three-address code */
async function handleParse(req, res) {
  if (req.method !== 'POST') return apiError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST with a JSON body: { "source": "..." }.', { Allow: 'POST' });
  let body;
  try {
    body = JSON.parse(await readBody(req, MAX_BODY_BYTES));
  } catch (err) {
    if (err.code === 'TOO_LARGE') return apiError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
    return apiError(res, 400, 'INVALID_JSON', 'Request body must be valid JSON: { "source": "..." }.');
  }
  if (typeof body?.source !== 'string') return apiError(res, 400, 'INVALID_SOURCE', 'The "source" field must be a string.');
  if (body.source.trim() === '') return apiError(res, 400, 'EMPTY_INPUT', 'There is no source code to analyze. Type or load a program first.');
  if (body.source.length > MAX_SOURCE_CHARS) {
    return apiError(res, 413, 'SOURCE_TOO_LARGE', `Source is too long (limit ${MAX_SOURCE_CHARS.toLocaleString('en-US')} characters).`);
  }
  const started = performance.now();
  const lexResult = tokenize(body.source);
  const parseResult = parseAndAnalyze(lexResult.tokens, { source: body.source });
  const allDiagnostics = [...lexResult.errors, ...parseResult.diagnostics];
  // Module 2A: three-address code is generated from the AST above, never from the source text.
  const tac = generateTacForAnalysis({
    ast: parseResult.ast,
    lexerErrors: lexResult.errors,
    syntaxErrors: parseResult.syntaxErrors,
    semanticErrors: parseResult.semanticErrors,
  });
  // Module 2B: quadruples are derived from the TAC above, never from the AST or source text.
  const quadruples = generateQuadruplesForAnalysis(tac);
  // Module 2C: triples are derived directly from the TAC above.
  const triples = generateTriplesForAnalysis(tac);
  // Module 2C: indirect triples are derived from the triples representation.
  const indirectTriples = generateIndirectTriplesForAnalysis(triples);

  sendJson(res, 200, {
    schema: 'irstudio.analysis.v1',
    success: lexResult.success && parseResult.success,
    tokens: lexResult.tokens,
    lexerErrors: lexResult.errors,
    lexerSummary: lexResult.summary,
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
      allErrorsCount: allDiagnostics.filter((d) => d.severity === 'error').length,
    },
    meta: { elapsedMs: Math.round((performance.now() - started) * 100) / 100 },
  });
}

createServer(async (req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (urlPath === '/api/lex') return await handleLex(req, res);
    if (urlPath === '/api/parse' || urlPath === '/api/analyze') return await handleParse(req, res);
    if (urlPath.startsWith('/api/')) return apiError(res, 404, 'NOT_FOUND', 'Unknown API endpoint.');

    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end('Method not allowed'); return; }
    let file = resolve(join(ROOT, normalize(urlPath)));
    if (!file.startsWith(ROOT)) { res.writeHead(403).end('Forbidden'); return; }
    if ((await stat(file).catch(() => null))?.isDirectory()) file = join(file, 'index.html');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    if (!res.headersSent) res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
}).listen(PORT, () => console.log(`IR Studio running at http://localhost:${PORT}`));
