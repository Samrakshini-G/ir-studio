/**
 * IR Studio Intermediate Representation entry point (Module 2).
 *
 * Module 2A: three-address code.
 * Module 2B: quadruples.
 * Module 2C: triples and indirect triples.
 */

import { TAC_SCHEMA, generateTAC } from './tac.js';
import { QUAD_SCHEMA, generateQuadruples } from './quadruples.js';
import { TRIPLE_SCHEMA, generateTriples } from './triples.js';
import { INDIRECT_TRIPLE_SCHEMA, generateIndirectTriples } from './indirectTriples.js';

/**
 * Run TAC generation for the output of the Module 1 pipeline.
 *
 * The AST is only trustworthy when lexing and parsing succeeded: after a syntax
 * error the parser recovers and leaves missing operands or dropped statements,
 * so TAC generation is skipped rather than producing misleading code.
 * Semantic errors (for example undeclared variables) do NOT block generation,
 * because the AST is still complete and well-formed.
 *
 * @param {{ ast: object, lexerErrors?: object[], syntaxErrors?: object[], semanticErrors?: object[] }} analysis
 */
export function generateTacForAnalysis({ ast, lexerErrors = [], syntaxErrors = [], semanticErrors = [] }) {
  const blocking = lexerErrors.length + syntaxErrors.length;
  if (blocking > 0) {
    const parts = [];
    if (lexerErrors.length) parts.push(`${lexerErrors.length} lexical`);
    if (syntaxErrors.length) parts.push(`${syntaxErrors.length} syntax`);
    return {
      schema: TAC_SCHEMA,
      success: false,
      skipped: true,
      reason: `Three-address code was not generated because the source has ${parts.join(' and ')} ${blocking === 1 ? 'error' : 'errors'}, so the AST is incomplete. Fix them and analyze again.`,
      instructions: [],
      labels: {},
      errors: [],
      notes: [],
      summary: { instructionCount: 0, temporaryCount: 0, labelCount: 0, errorCount: 0 },
    };
  }

  const tac = generateTAC(ast);
  if (semanticErrors.length) {
    tac.notes.push(`The program has ${semanticErrors.length} semantic ${semanticErrors.length === 1 ? 'error' : 'errors'} (see Diagnostics). The AST is well-formed, so TAC was still generated from it.`);
  }
  return tac;
}

/**
 * Module 2B: derive quadruples from the TAC result of generateTacForAnalysis().
 * Skipped when TAC was skipped (syntax errors) or is incomplete (TAC errors), because
 * quadruples built from a partial listing would misrepresent the program.
 */
export function generateQuadruplesForAnalysis(tac) {
  const skip = (reason) => ({
    schema: QUAD_SCHEMA,
    success: false,
    skipped: true,
    reason,
    quadruples: [],
    labels: {},
    tempDefs: {},
    errors: [],
    warnings: [],
    notes: [],
    summary: { quadrupleCount: 0, tacInstructionCount: 0, temporaryCount: 0, labelCount: 0, errorCount: 0, warningCount: 0 },
  });
  if (!tac) return skip('Quadruples were not generated because no three-address code is available.');
  if (tac.skipped) return skip('Quadruples were not generated because three-address code could not be generated (fix the source errors and analyze again).');
  if (!tac.success) return skip(`Quadruples were not generated because three-address code generation reported ${tac.errors?.length ?? 0} problem(s); see the TAC tab.`);
  return generateQuadruples(tac);
}

/**
 * Module 2C: derive Triples from the TAC result of generateTacForAnalysis().
 * Skipped when TAC was skipped or is incomplete.
 */
export function generateTriplesForAnalysis(tac, options = {}) {
  const skip = (reason) => ({
    schema: TRIPLE_SCHEMA,
    success: false,
    skipped: true,
    reason,
    triples: [],
    labels: {},
    tempDefs: {},
    errors: [],
    warnings: [],
    notes: [],
    summary: { tripleCount: 0, tacInstructionCount: 0, temporaryCount: 0, labelCount: 0, errorCount: 0, warningCount: 0 },
  });
  if (!tac) return skip('Triples were not generated because no three-address code is available.');
  if (tac.skipped) return skip('Triples were not generated because three-address code could not be generated (fix the source errors and analyze again).');
  if (!tac.success) return skip(`Triples were not generated because three-address code generation reported ${tac.errors?.length ?? 0} problem(s); see the TAC tab.`);
  return generateTriples(tac, options);
}

/**
 * Module 2C: derive Indirect Triples from the Triples result.
 * Skipped when Triples were skipped or incomplete.
 */
export function generateIndirectTriplesForAnalysis(triples, options = {}) {
  const skip = (reason) => ({
    schema: INDIRECT_TRIPLE_SCHEMA,
    success: false,
    skipped: true,
    reason,
    pointers: [],
    triples: [],
    errors: [],
    warnings: [],
    notes: [],
    summary: { pointerCount: 0, tripleCount: 0, validPointerCount: 0, errorCount: 0, warningCount: 0 },
  });
  if (!triples) return skip('Indirect triples were not generated because no triples are available.');
  if (triples.skipped) return skip('Indirect triples were not generated because triples could not be generated.');
  if (!triples.success) return skip(`Indirect triples were not generated because triple generation reported ${triples.errors?.length ?? 0} problem(s); see the Triples tab.`);
  return generateIndirectTriples(triples, options);
}

export { QUAD_SCHEMA, QUAD_ERROR_TYPES, generateQuadruples, formatQuadruple } from './quadruples.js';
export { TAC_SCHEMA, TAC_KINDS, TAC_ERROR_TYPES, generateTAC, formatInstruction } from './tac.js';
export { TRIPLE_SCHEMA, TRIPLE_ERROR_TYPES, generateTriples, formatTriple } from './triples.js';
export { INDIRECT_TRIPLE_SCHEMA, INDIRECT_TRIPLE_ERROR_TYPES, generateIndirectTriples } from './indirectTriples.js';
