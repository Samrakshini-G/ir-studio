/**
 * Validation of a representation store against the reference program.
 *
 * Checks (each reported separately):
 *  1 structure     - representation-specific integrity (references, pointer table, labels)
 *  2 decode        - the store decodes back to TAC without error
 *  3 instructions  - same instruction set; each instruction equals the reference up to temp renaming
 *  4 dependencies  - every RAW/WAR/WAW/trap-order constraint and every Module 3A forward edge holds
 *  5 control flow  - barriers fixed, instructions stay in their basic block, CFG identical
 *  6 semantics     - decoded program and ORIGINAL program behave identically when executed
 */
import { checkOrderLegal, isTempName } from './tacTools.js';
import { identifyBasicBlocks, buildControlFlowGraph } from '../module3Analysis.js';
import { executeTac, sameBehaviour } from './interpreter.js';

function canonicalize(instrs, userNames) {
  const defId = new Map();
  for (const x of instrs) if (x.result != null && isTempName(x.result, userNames) && x.kind !== 'label' && x.kind !== 'jump' && x.kind !== 'cond_jump') defId.set(x.result, x.id);
  const cv = (v) => (v != null && defId.has(v) ? `t@${defId.get(v)}` : (v ?? null));
  const map = new Map();
  for (const x of instrs) map.set(x.id, [x.kind, x.op, cv(x.arg1), cv(x.arg2), x.kind === 'label' || x.kind === 'jump' || x.kind === 'cond_jump' ? x.result : cv(x.result)].join('|'));
  return map;
}

const withBlocks = (instrs) => {
  const tac = { instructions: instrs.map((x) => ({ ...x })) };
  const blocks = identifyBasicBlocks(tac);
  const cfg = buildControlFlowGraph(tac, blocks);
  const shape = blocks.blocks.map((b) => `${b.start}-${b.end}`).join(',');
  const edges = cfg.edges.map((e) => `${e.from}>${e.to}:${e.kind}`).sort().join(',');
  return { shape, edges, blocks };
};

/**
 * @param {object} store  candidate representation store
 * @param {object} ctx    { referenceInstrs: TAC (ids, original order, current optimization level),
 *                          originalTac: Module 2 TAC, edges: Module 3A edges, userNames }
 */
export function validateStore(store, ctx) {
  const checks = [];
  const add = (id, label, ok, detail, status) => checks.push({ id, label, ok: status === 'skipped' ? true : ok, status: status || (ok ? 'pass' : 'fail'), detail });
  const userNames = store.userNames;
  const ref = ctx.referenceInstrs.map((x, p) => ({ ...x, index: p + 1, id: x.id ?? x.index }));

  const integrity = store.integrityErrors();
  add('structure', 'Representation structure and references are consistent', integrity.length === 0, integrity.length ? integrity.slice(0, 4).join('; ') : `${store.length} records, all references resolve to earlier value-producing records`);

  const decoded = store.toTac();
  add('decode', 'Representation decodes back to three-address code', decoded.errors.length === 0, decoded.errors.length ? decoded.errors.slice(0, 3).map((e) => e.message).join('; ') : `${decoded.instructions.length} instructions recovered`);
  if (decoded.errors.length) return finalize(checks);
  const dec = decoded.instructions;

  const refIds = new Set(ref.map((x) => x.id));
  const decIds = new Set(dec.map((x) => x.id));
  const sameSet = refIds.size === decIds.size && [...refIds].every((id) => decIds.has(id)) && dec.length === ref.length;
  const refCanon = canonicalize(ref, userNames), decCanon = canonicalize(dec, userNames);
  const mism = [];
  if (sameSet) for (const id of refIds) if (refCanon.get(id) !== decCanon.get(id)) mism.push(`#${id}: expected ${refCanon.get(id)} got ${decCanon.get(id)}`);
  add('instructions', 'Every original instruction is present and unchanged (up to temporary renaming)', sameSet && mism.length === 0,
    !sameSet ? 'instruction set differs from the reference program' : mism.length ? mism.slice(0, 3).join('; ') : `${dec.length} instructions match`);

  if (sameSet) {
    const legal = checkOrderLegal(ref, dec.map((x) => x.id));
    const posOf = new Map(dec.map((x, p) => [x.id, p]));
    let edgeViol = 0, edgeChecked = 0;
    for (const e of ctx.edges || []) if (e.from < e.to && posOf.has(e.from) && posOf.has(e.to)) { edgeChecked += 1; if (posOf.get(e.from) >= posOf.get(e.to)) edgeViol += 1; }
    add('dependencies', 'All data dependencies (Module 3A edges, WAR/WAW, trap order) are preserved', legal.ok && edgeViol === 0,
      legal.ok && edgeViol === 0 ? `${legal.checked} ordering constraints and ${edgeChecked} Module 3A dependency edges satisfied` : [...legal.problems.slice(0, 3), edgeViol ? `${edgeViol} Module 3A edges violated` : null].filter(Boolean).join('; '));

    const a = withBlocks(ref), b = withBlocks(dec);
    const blockOk = a.shape === b.shape && a.edges === b.edges && legal.problems.filter((p) => /barrier|region/.test(p)).length === 0;
    add('controlFlow', 'Basic-block boundaries, labels, jump targets and CFG are unchanged', blockOk,
      blockOk ? `${a.blocks.blocks.length} basic blocks and identical CFG edges` : 'basic blocks or control-flow edges differ from the reference program');
  } else {
    add('dependencies', 'All data dependencies are preserved', false, 'not evaluated: instruction set mismatch');
    add('controlFlow', 'Basic-block boundaries and CFG are unchanged', false, 'not evaluated: instruction set mismatch');
  }

  if (ctx.originalTac?.instructions?.length) {
    const names = [...userNames];
    const r0 = executeTac(ctx.originalTac.instructions, { userNames: names });
    const r1 = executeTac(dec, { userNames: names });
    const cmp = sameBehaviour(r0, r1);
    if (cmp.comparable === false) add('semantics', 'Program behaviour equals the original program', true, `not executed: ${cmp.why}`, 'skipped');
    else add('semantics', 'Program behaviour equals the original program', cmp.same, cmp.same ? `identical behaviour: ${cmp.why}` : `behaviour differs: ${cmp.why}`);
  }
  return finalize(checks);
}

function finalize(checks) {
  return { valid: checks.every((c) => c.ok), checks, failed: checks.filter((c) => !c.ok).map((c) => c.id) };
}
