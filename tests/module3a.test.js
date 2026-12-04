import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../lexer/lexer.js';
import { parseAndAnalyze } from '../parser/index.js';
import { generateTacForAnalysis } from '../ir/index.js';
import { analyzeDependencies, identifyBasicBlocks, buildControlFlowGraph, analyzeModule3A } from '../src/js/services/module3Analysis.js';

function compile(source) {
  const lex = tokenize(source);
  const parsed = parseAndAnalyze(lex.tokens, { source });
  const tac = generateTacForAnalysis({ ast: parsed.ast, lexerErrors: lex.errors, syntaxErrors: parsed.syntaxErrors, semanticErrors: parsed.semanticErrors });
  assert.equal(tac.success, true, JSON.stringify(tac.errors));
  return tac;
}

test('dependency graph finds nested arithmetic producer-use chains', () => {
  const tac = compile('int main(){ int a=2; int b=3; int c=(a+b)*(a-b); return c; }');
  const deps = analyzeDependencies(tac);
  assert.ok(deps.edges.some((e) => e.variable === 't1'));
  assert.ok(deps.edges.some((e) => e.variable === 't2'));
  assert.ok(deps.edges.some((e) => e.variable === 'c'));
  assert.ok(deps.edges.every((e) => e.from < e.to));
});

test('if-else forms leaders and conditional/unconditional CFG edges', () => {
  const tac = compile('int main(){ int x=1; if(x>0){x=x+1;} else {x=x-1;} return x; }');
  const blocks = identifyBasicBlocks(tac);
  assert.ok(blocks.blocks.length >= 4);
  for (const ins of tac.instructions.filter((x) => x.kind === 'label')) {
    assert.equal(blocks.instructionToBlock[ins.index], blocks.labelToBlock[ins.result]);
    assert.equal(blocks.blocks.find((b) => b.id === blocks.labelToBlock[ins.result]).start, ins.index);
  }
  const cfg = buildControlFlowGraph(tac, blocks);
  assert.ok(cfg.edges.some((e) => e.kind === 'conditional' && e.label === 'False'));
  assert.ok(cfg.edges.some((e) => e.kind === 'fallthrough' && e.label === 'True'));
  assert.ok(cfg.edges.some((e) => e.kind === 'unconditional'));
  assert.ok(cfg.entries.includes('B1'));
});

test('while loop CFG contains a back edge to its condition block', () => {
  const tac = compile('int main(){ int i=0; while(i<4){ i=i+1; } return i; }');
  const blocks = identifyBasicBlocks(tac);
  const cfg = buildControlFlowGraph(tac, blocks);
  assert.ok(cfg.edges.some((e) => e.kind === 'unconditional' && blocks.blocks.find((b) => b.id === e.to)?.instructions.some((x) => x.kind === 'label')));
  assert.ok(cfg.edges.some((e) => e.kind === 'conditional' && e.label === 'False'));
});

test('nested control flow and branch definitions both reach a later use', () => {
  const tac = compile('int main(){ int x=0; int y=0; if(x){y=2;} else {y=3;} return y; }');
  const deps = analyzeDependencies(tac);
  const returnIns = tac.instructions.find((x) => x.kind === 'return');
  const reachingY = deps.edges.filter((e) => e.to === returnIns.index && e.variable === 'y');
  assert.equal(reachingY.length, 2);
});

test('basic block boundaries follow leaders after jumps and at jump labels', () => {
  const tac = compile('int main(){ int a=1; if(a){a=2;} a=3; return a; }');
  const blocks = identifyBasicBlocks(tac);
  const leaderStarts = new Set(blocks.blocks.map((b) => b.start));
  tac.instructions.forEach((ins, i) => {
    if (ins.kind === 'jump' || ins.kind === 'cond_jump') {
      if (tac.instructions[i + 1]) assert.ok(leaderStarts.has(tac.instructions[i + 1].index));
      const target = tac.instructions.find((x) => x.kind === 'label' && x.result === ins.result);
      assert.ok(target && leaderStarts.has(target.index));
    }
  });
});

test('analysis does not mutate the original TAC instructions', () => {
  const tac = compile('int main(){int a=1; while(a<3){a=a+1;} return a;}');
  const before = JSON.stringify(tac.instructions);
  analyzeDependencies(tac); identifyBasicBlocks(tac); buildControlFlowGraph(tac);
  assert.equal(JSON.stringify(tac.instructions), before);
});

test('nested loops and nested if-else produce valid block references and CFG edges', () => {
  const tac = compile('int main(){ int i=0; int j=0; while(i<3){ j=0; while(j<2){ if(i>j){j=j+1;} else {j=j+2;} } i=i+1; } return i+j; }');
  const blocks = identifyBasicBlocks(tac);
  const cfg = buildControlFlowGraph(tac, blocks);
  const known = new Set(blocks.blocks.map((b) => b.id));
  assert.ok(blocks.blocks.length >= 7);
  assert.ok(cfg.edges.length >= 8);
  assert.ok(cfg.edges.every((e) => known.has(e.from) && known.has(e.to)));
  assert.ok(cfg.edges.some((e) => e.kind === 'unconditional'));
  assert.ok(cfg.edges.some((e) => e.kind === 'conditional' && e.label === 'False'));
});

test('simple arithmetic creates a straight-line basic block and dependency chain', () => {
  const tac = compile('int main(){ int a=4; int b=6; int c=a+b; return c; }');
  const result = analyzeModule3A(tac);
  assert.equal(result.basicBlocks.blocks.length, 1);
  assert.ok(result.dependencies.edges.some((e) => e.variable === 'a'));
  assert.ok(result.dependencies.edges.some((e) => e.variable === 'b'));
  assert.ok(result.dependencies.edges.some((e) => e.variable === 'c'));
  assert.equal(result.cfg.nodes.length, 1);
  assert.equal(result.cfg.exits.length, 1);
});

test('fresh TAC analysis recalculates results for a newly analyzed source program', () => {
  const first = analyzeModule3A(compile('int main(){int a=1; int b=a+2; return b;}'));
  const second = analyzeModule3A(compile('int main(){int i=0; while(i<2){i=i+1;} return i;}'));
  assert.equal(first.basicBlocks.blocks.length, 1);
  assert.ok(second.basicBlocks.blocks.length > first.basicBlocks.blocks.length);
  assert.ok(second.cfg.edges.some((e) => e.kind === 'unconditional'));
});
