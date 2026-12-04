import test from 'node:test';
import assert from 'node:assert/strict';
import { QuadStore, TripleStore, IndirectStore } from '../src/js/services/airsa/stores.js';
import { convertStore } from '../src/js/services/airsa/convert.js';
import { validateStore } from '../src/js/services/airsa/validate.js';
import { analyzeDependencies } from '../src/js/services/module3Analysis.js';
import { analyze, PROGRAMS } from './airsa-helpers.js';
import { EXAMPLE_PROGRAM } from '../src/js/config/example.js';

const stores = (r) => {
  const un = new Set(r.tac.userNames);
  return { quadruples: QuadStore.fromModule2(r.quadruples, un), triples: TripleStore.fromModule2(r.triples, un), indirect: IndirectStore.fromModule2(r.indirectTriples, un, r.triples) };
};
const ctxOf = (r) => ({ referenceInstrs: r.tac.instructions.map((x) => ({ ...x, id: x.index })), originalTac: r.tac, edges: analyzeDependencies(r.tac).edges });
const same = (a, b, keys) => a.length === b.length && a.every((x, p) => keys.every((k) => (x[k] ?? null) === (b[p][k] ?? null)));
const SOURCES = { example: EXAMPLE_PROGRAM, ...PROGRAMS };

for (const [name, src] of Object.entries(SOURCES)) {
  test(`Module 2 representations validate and conversions reproduce Module 2 output: ${name}`, () => {
    const r = analyze(src);
    const s = stores(r);
    for (const k of Object.keys(s)) assert.equal(validateStore(s[k], ctxOf(r)).valid, true, `${k} should validate`);
    const t = convertStore(s.quadruples, 'triples');
    assert.ok(t.success);
    assert.ok(same(t.store.records, r.triples.triples, ['op', 'arg1', 'arg2', 'kind', 'targetIndex', 'tacIndex', 'index']), 'quads->triples equals Module 2 triples');
    const q = convertStore(s.triples, 'quadruples');
    assert.ok(q.success);
    assert.ok(same(q.store.records, r.quadruples.quadruples, ['op', 'arg1', 'arg2', 'result', 'kind', 'targetIndex', 'tacIndex', 'index']), 'triples->quads equals Module 2 quadruples');
    const i = convertStore(s.triples, 'indirect');
    assert.deepEqual(i.store.ptrs, r.indirectTriples.pointers.map((p) => p.tripleIndex));
  });

  test(`all nine conversion pairs succeed, count work and validate: ${name}`, () => {
    const r = analyze(src);
    const s = stores(r);
    for (const from of Object.keys(s)) for (const to of Object.keys(s)) {
      const out = convertStore(s[from], to);
      assert.ok(out.success, `${from}->${to}: ${out.errors[0]?.message}`);
      if (from === to) assert.equal(out.ops, 0); else assert.ok(out.ops > 0, `${from}->${to} should count operations`);
      assert.equal(out.store.kind, to);
      const v = validateStore(out.store, ctxOf(r));
      assert.equal(v.valid, true, `${from}->${to}: ${v.checks.filter((c) => !c.ok).map((c) => c.detail)}`);
    }
  });
}

test('conversion never mutates its input store', () => {
  const r = analyze(PROGRAMS.temps);
  const s = stores(r);
  const before = JSON.stringify(s.triples.records);
  convertStore(s.triples, 'quadruples'); convertStore(s.triples, 'indirect');
  assert.equal(JSON.stringify(s.triples.records), before);
});

test('lossless round trip Quadruples -> Triples -> Indirect -> Quadruples', () => {
  const r = analyze(PROGRAMS.blocks);
  const s = stores(r);
  const a = convertStore(s.quadruples, 'triples').store;
  const b = convertStore(a, 'indirect').store;
  const c = convertStore(b, 'quadruples').store;
  assert.ok(same(c.records, r.quadruples.quadruples, ['op', 'arg1', 'arg2', 'result', 'kind', 'targetIndex', 'tacIndex']));
});

test('conversion reports a lossy result clearly instead of producing wrong triples', () => {
  const r = analyze(PROGRAMS.arithmetic);
  const q = stores(r).quadruples;
  const bin = q.records.find((x) => x.kind === 'binary');
  bin.result = 'a'; q.rebuildMaps(); // a binary result stored directly in a user variable cannot be expressed as a triple
  const out = convertStore(q, 'triples');
  assert.equal(out.success, false);
  assert.equal(out.errors[0].code, 'CONV_LOSSY_RESULT');
  assert.match(out.errors[0].message, /not a temporary/);
});

test('conversion reports undefined labels and bad references', () => {
  const r = analyze(PROGRAMS.blocks);
  const q = stores(r).quadruples;
  q.records.find((x) => x.kind === 'jump').result = 'L99'; q.rebuildMaps();
  const a = convertStore(q, 'triples');
  assert.equal(a.success, false); assert.equal(a.errors[0].code, 'CONV_UNDEFINED_LABEL');
  const t = stores(r).triples;
  t.records.find((x) => x.kind === 'binary').arg1 = '(999)';
  const b = convertStore(t, 'quadruples');
  assert.equal(b.success, false); assert.equal(b.errors[0].code, 'CONV_BAD_REFERENCE');
});
