import test from 'node:test';
import assert from 'node:assert/strict';
import { optimizeConstants } from '../src/js/services/constantOptimization.js';

const ins=(index,kind,op,arg1,arg2,result)=>({index,kind,op,arg1,arg2,result,text:`${result} = ${arg1} ${op} ${arg2}`});
const tac=(instructions)=>({schema:'irstudio.tac.v1',success:true,instructions,labels:{},summary:{instructionCount:instructions.length}});
test('folds constant arithmetic and preserves original TAC',()=>{
 const input=tac([ins(1,'binary','+','5','3','t1'),ins(2,'binary','*','t1','2','t2'),{index:3,kind:'return',op:'return',arg1:'t2',result:null,text:'return t2'}]);
 const before=JSON.stringify(input);
 const out=optimizeConstants(input);
 assert.equal(out.optimizedTac.instructions[0].text,'t1 = 8');
 assert.equal(out.optimizedTac.instructions[1].text,'t2 = 16');
 assert.equal(out.optimizedTac.instructions[2].text,'return 16');
 assert.equal(JSON.stringify(input),before);
});
test('propagates constants through copy and arithmetic',()=>{
 const input=tac([{index:1,kind:'copy',op:'=',arg1:'10',result:'x',text:'x = 10'},ins(2,'binary','+','x','5','t1'),ins(3,'binary','*','t1','2','t2')]);
 const out=optimizeConstants(input,{constantFolding:false,constantPropagation:true});
 assert.equal(out.optimizedTac.instructions[1].text,'t1 = 10 + 5');
 assert.equal(out.optimizedTac.instructions[2].text,'t2 = 15 * 2');
});
test('reassignment invalidates old constant',()=>{
 const input=tac([{index:1,kind:'copy',op:'=',arg1:'10',result:'x',text:'x = 10'},{index:2,kind:'copy',op:'=',arg1:'20',result:'x',text:'x = 20'},ins(3,'binary','+','x','1','t1')]);
 const out=optimizeConstants(input,{constantFolding:false});
 assert.equal(out.optimizedTac.instructions[2].text,'t1 = 20 + 1');
});
test('division by zero is not folded',()=>{
 const input=tac([ins(1,'binary','/','5','0','t1')]);
 const out=optimizeConstants(input);
 assert.equal(out.optimizedTac.instructions[0].kind,'binary');
});
test('branch merge only propagates a constant agreed by both paths',()=>{
 const input=tac([
 {index:1,kind:'copy',op:'=',arg1:'1',result:'x',text:'x = 1'},
 {index:2,kind:'cond_jump',op:'ifFalse',arg1:'cond',result:'L1',text:'ifFalse cond goto L1'},
 {index:3,kind:'copy',op:'=',arg1:'7',result:'x',text:'x = 7'},
 {index:4,kind:'jump',op:'goto',result:'L2',text:'goto L2'},
 {index:5,kind:'label',op:'label',result:'L1',text:'L1:'},
 {index:6,kind:'copy',op:'=',arg1:'7',result:'x',text:'x = 7'},
 {index:7,kind:'label',op:'label',result:'L2',text:'L2:'},
 ins(8,'binary','+','x','1','t1')
 ]);
 const out=optimizeConstants(input,{constantFolding:false});
 assert.equal(out.optimizedTac.instructions[7].text,'t1 = 7 + 1');
});

test('does not propagate a branch-dependent value when paths disagree',()=>{
 const input=tac([
 {index:1,kind:'cond_jump',op:'ifFalse',arg1:'cond',result:'L1',text:'ifFalse cond goto L1'},
 {index:2,kind:'copy',op:'=',arg1:'7',result:'x',text:'x = 7'},
 {index:3,kind:'jump',op:'goto',result:'L2',text:'goto L2'},
 {index:4,kind:'label',op:'label',result:'L1',text:'L1:'},
 {index:5,kind:'copy',op:'=',arg1:'8',result:'x',text:'x = 8'},
 {index:6,kind:'label',op:'label',result:'L2',text:'L2:'},
 ins(7,'binary','+','x','1','t1')
 ]);
 const out=optimizeConstants(input,{constantFolding:false});
 assert.equal(out.optimizedTac.instructions[6].text,'t1 = x + 1');
});
test('loop-carried reassignment is not replaced with the pre-loop constant',()=>{
 const input=tac([
 {index:1,kind:'copy',op:'=',arg1:'1',result:'i',text:'i = 1'},
 {index:2,kind:'label',op:'label',result:'L0',text:'L0:'},
 ins(3,'binary','<','i','5','t1'),
 {index:4,kind:'cond_jump',op:'ifFalse',arg1:'t1',result:'L1',text:'ifFalse t1 goto L1'},
 ins(5,'binary','+','i','1','t2'),
 {index:6,kind:'copy',op:'=',arg1:'t2',result:'i',text:'i = t2'},
 {index:7,kind:'jump',op:'goto',result:'L0',text:'goto L0'},
 {index:8,kind:'label',op:'label',result:'L1',text:'L1:'}
 ]);
 const out=optimizeConstants(input,{constantFolding:false});
 assert.equal(out.optimizedTac.instructions[2].text,'t1 = i < 5');
 assert.equal(out.optimizedTac.instructions[4].text,'t2 = i + 1');
});

test('folds integer division and modulo, but avoids ambiguous fractional division',()=>{
 const input=tac([
 ins(1,'binary','/','8','2','t1'),
 ins(2,'binary','%','9','4','t2'),
 ins(3,'binary','/','5','2','t3')
 ]);
 const out=optimizeConstants(input);
 assert.equal(out.optimizedTac.instructions[0].text,'t1 = 4');
 assert.equal(out.optimizedTac.instructions[1].text,'t2 = 1');
 assert.equal(out.optimizedTac.instructions[2].kind,'binary');
});
