/**
 * IR Studio Indirect Triple Generator (Module 2C).
 *
 * Pure, dependency-free ES module. Generates Indirect Triples from the
 * Triples representation produced by Module 2C (ir/triples.js).
 *
 * Indirect Triples decouple the array of triples from their execution order by
 * introducing an array of pointers (the Pointer Table). Each pointer references
 * a specific triple by its position.
 *
 * Pointer Table:
 *   Pointer Index  |  Triple Reference
 *   0              |  (0)
 *   1              |  (1)
 *   ...
 *
 * The underlying triples array is preserved and shared, avoiding unnecessary
 * instruction duplication.
 */

export const INDIRECT_TRIPLE_SCHEMA = 'irstudio.indirect_triples.v1';

export const INDIRECT_TRIPLE_ERROR_TYPES = Object.freeze({
  INVALID_TRIPLES: 'INDIRECT_TRIPLE_INVALID_TRIPLES',
  INVALID_REFERENCE: 'INDIRECT_TRIPLE_INVALID_REFERENCE',
  INTERNAL: 'INDIRECT_TRIPLE_INTERNAL_ERROR',
});

class IndirectTripleGenerator {
  constructor(triplesResult, { basePointerIndex = 0 } = {}) {
    this.triplesResult = triplesResult;
    this.basePointerIndex = basePointerIndex;
    this.pointers = [];
    this.errors = [];
    this.warnings = [];
  }

  run() {
    try {
      if (!this.triplesResult || typeof this.triplesResult !== 'object' || !Array.isArray(this.triplesResult.triples)) {
        this.fail(
          INDIRECT_TRIPLE_ERROR_TYPES.INVALID_TRIPLES,
          'No triples are available: expected a Triples result with a triple list.'
        );
        return this.result();
      }

      const triples = this.triplesResult.triples;
      // Valid triple indices set for rapid validation
      const validIndices = new Set(triples.map((t) => t.index));

      // Build pointer table preserving original execution order
      for (let i = 0; i < triples.length; i++) {
        const t = triples[i];
        const ptrIndex = this.basePointerIndex + i;

        if (!validIndices.has(t.index)) {
          this.fail(
            INDIRECT_TRIPLE_ERROR_TYPES.INVALID_REFERENCE,
            `Pointer ${ptrIndex} references invalid triple index ${t.index}.`
          );
        }

        this.pointers.push({
          index: ptrIndex,
          tripleIndex: t.index,
          tripleRef: `(${t.index})`,
          op: t.op,
          arg1: t.arg1,
          arg2: t.arg2,
          tripleText: t.text,
        });
      }
    } catch (err) {
      this.fail(
        INDIRECT_TRIPLE_ERROR_TYPES.INTERNAL,
        `Unexpected error during indirect triple generation: ${err?.message || err}`
      );
    }

    return this.result();
  }

  fail(type, message) {
    this.errors.push({ type, severity: 'error', message });
    return null;
  }

  result() {
    const tripleCount = Array.isArray(this.triplesResult?.triples) ? this.triplesResult.triples.length : 0;
    return {
      schema: INDIRECT_TRIPLE_SCHEMA,
      success: this.errors.length === 0,
      skipped: false,
      pointers: this.pointers,
      // Triples are shared directly from the triples representation without duplication
      triples: this.triplesResult?.triples ?? [],
      errors: this.errors,
      warnings: this.warnings,
      notes: [],
      summary: {
        pointerCount: this.pointers.length,
        tripleCount,
        validPointerCount: this.pointers.filter((p) => this.errors.every((e) => !e.message.includes(`Pointer ${p.index}`))).length,
        errorCount: this.errors.length,
        warningCount: this.warnings.length,
      },
    };
  }
}

/**
 * Generate Indirect Triples from a Module 2C Triples result.
 *
 * @param {object} triplesResult - result of generateTriples()
 * @param {{ basePointerIndex?: number }} [options] - base index for the pointer table (default 0)
 * @returns {{ schema, success, skipped, pointers, triples, errors, warnings, notes, summary }}
 */
export function generateIndirectTriples(triplesResult, options = {}) {
  return new IndirectTripleGenerator(triplesResult, options).run();
}
