/**
 * Module 3A analyses over existing TAC records only.
 * Does not parse source or mutate the TAC result.
 */
const CONTROL = new Set(['jump', 'cond_jump', 'return', 'func_end']);
const isLiteral = (v) => v == null || /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(String(v)) || /^'.*'$/.test(String(v));

/** Return operand names read by a TAC instruction. */
export function getTacUses(ins) {
  switch (ins.kind) {
    case 'copy': return [ins.arg1];
    case 'binary': return [ins.arg1, ins.arg2];
    case 'unary': case 'cond_jump': case 'param': case 'return': return [ins.arg1];
    default: return [];
  }
}

/** Return the destination written by a TAC instruction, if any. */
export function getTacDefinition(ins) {
  return ['copy', 'binary', 'unary', 'call'].includes(ins.kind) ? ins.result : null;
}

/**
 * Linear use-definition chains. This accurately maps temporary values and
 * straight-line variable definitions. For variables reassigned across branches,
 * this is a static instruction-order approximation (not SSA/reaching-definitions).
 */
export function analyzeDependencies(tac) {
  const instructions = tac?.instructions || [];
  const basicBlocks = identifyBasicBlocks(tac);
  const cfg = buildControlFlowGraph(tac, basicBlocks);
  const definitions = new Map();
  const definitionVariable = new Map();
  const blockById = new Map(basicBlocks.blocks.map((b) => [b.id, b]));
  for (const ins of instructions) {
    const variable = getTacDefinition(ins);
    if (variable != null) {
      if (!definitions.has(String(variable))) definitions.set(String(variable), new Set());
      definitions.get(String(variable)).add(ins.index);
      definitionVariable.set(ins.index, String(variable));
    }
  }

  // Forward reaching-definitions dataflow over the actual CFG.
  const predecessors = new Map(basicBlocks.blocks.map((b) => [b.id, []]));
  for (const edge of cfg.edges) predecessors.get(edge.to)?.push(edge.from);
  const gen = new Map(), kill = new Map(), inSets = new Map(), outSets = new Map();
  for (const block of basicBlocks.blocks) {
    const blockGen = new Set(), blockKill = new Set();
    const lastByVariable = new Map();
    for (const ins of block.instructions) {
      const variable = getTacDefinition(ins);
      if (variable != null) lastByVariable.set(String(variable), ins.index);
    }
    for (const [variable, index] of lastByVariable) {
      blockGen.add(index);
      for (const other of definitions.get(variable) || []) if (other !== index) blockKill.add(other);
    }
    gen.set(block.id, blockGen); kill.set(block.id, blockKill);
    inSets.set(block.id, new Set()); outSets.set(block.id, new Set(blockGen));
  }
  let changed = true, rounds = 0;
  while (changed && rounds++ < Math.max(8, basicBlocks.blocks.length * 4)) {
    changed = false;
    for (const block of basicBlocks.blocks) {
      const nextIn = new Set();
      for (const pred of predecessors.get(block.id) || []) for (const d of outSets.get(pred) || []) nextIn.add(d);
      const nextOut = new Set([...nextIn].filter((d) => !kill.get(block.id).has(d)));
      for (const d of gen.get(block.id)) nextOut.add(d);
      const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
      if (!same(nextIn, inSets.get(block.id)) || !same(nextOut, outSets.get(block.id))) {
        inSets.set(block.id, nextIn); outSets.set(block.id, nextOut); changed = true;
      }
    }
  }

  const edges = [];
  const byInstruction = new Map(instructions.map((ins) => [ins.index, []]));
  for (const block of basicBlocks.blocks) {
    const reaching = new Set(inSets.get(block.id));
    for (const ins of block.instructions) {
      for (const raw of getTacUses(ins)) {
        if (isLiteral(raw)) continue;
        const name = String(raw);
        for (const producer of reaching) {
          if (definitionVariable.get(producer) === name) {
            edges.push({ from: producer, to: ins.index, variable: name });
            byInstruction.get(producer)?.push(ins.index);
          }
        }
      }
      const def = getTacDefinition(ins);
      if (def != null) {
        for (const producer of [...reaching]) if (definitionVariable.get(producer) === String(def)) reaching.delete(producer);
        reaching.add(ins.index);
      }
    }
  }
  return {
    edges,
    instructions: instructions.map((ins) => ({
      index: ins.index, text: ins.text, defines: getTacDefinition(ins),
      uses: getTacUses(ins).filter((v) => !isLiteral(v)).map(String),
      dependents: [...new Set(byInstruction.get(ins.index) || [])],
    })),
  };
}

export function identifyBasicBlocks(tac) {
  const instructions = tac?.instructions || [];
  if (!instructions.length) return { blocks: [], instructionToBlock: {}, labelToBlock: {} };
  const leaders = new Set([instructions[0].index]);
  const labelInstruction = new Map();
  for (const ins of instructions) if (ins.kind === 'label') labelInstruction.set(String(ins.result), ins.index);
  for (let i = 0; i < instructions.length; i += 1) {
    const ins = instructions[i];
    if (ins.kind === 'jump' || ins.kind === 'cond_jump') {
      const target = labelInstruction.get(String(ins.result));
      if (target != null) leaders.add(target);
      if (instructions[i + 1]) leaders.add(instructions[i + 1].index);
    }
    // Function bodies are separate control-flow regions in the existing TAC schema.
    if (ins.kind === 'func_begin') leaders.add(ins.index);
    if (ins.kind === 'func_end' && instructions[i + 1]) leaders.add(instructions[i + 1].index);
  }
  const blocks = [];
  let current = [];
  for (const ins of instructions) {
    if (leaders.has(ins.index) && current.length) {
      blocks.push(current); current = [];
    }
    current.push(ins);
  }
  if (current.length) blocks.push(current);
  const instructionToBlock = {};
  const labelToBlock = {};
  const result = blocks.map((items, i) => {
    const id = `B${i + 1}`;
    for (const ins of items) {
      instructionToBlock[ins.index] = id;
      if (ins.kind === 'label') labelToBlock[String(ins.result)] = id;
    }
    return {
      id, start: items[0].index, end: items[items.length - 1].index,
      instructions: items, text: items.map((x) => x.text),
    };
  });
  return { blocks: result, instructionToBlock, labelToBlock };
}

export function buildControlFlowGraph(tac, basicBlocks = identifyBasicBlocks(tac)) {
  const blocks = basicBlocks.blocks || [];
  const edges = [];
  const add = (from, to, kind, label) => {
    if (from && to && !edges.some((e) => e.from === from && e.to === to && e.kind === kind)) {
      edges.push({ from, to, kind, label });
    }
  };
  const labelToBlock = basicBlocks.labelToBlock || {};
  blocks.forEach((block, i) => {
    const last = block.instructions[block.instructions.length - 1];
    const next = blocks[i + 1]?.id;
    if (last.kind === 'cond_jump') {
      add(block.id, labelToBlock[String(last.result)], 'conditional', 'False');
      add(block.id, next, 'fallthrough', 'True');
    } else if (last.kind === 'jump') {
      add(block.id, labelToBlock[String(last.result)], 'unconditional', 'Goto');
    } else if (last.kind !== 'return' && last.kind !== 'func_end') {
      add(block.id, next, 'fallthrough', 'Next');
    }
  });
  const incoming = new Set(edges.map((e) => e.to));
  const outgoing = new Set(edges.map((e) => e.from));
  const entries = blocks.filter((b, i) => i === 0 || !incoming.has(b.id)).map((b) => b.id);
  const exits = blocks.filter((b) => !outgoing.has(b.id)).map((b) => b.id);
  return { nodes: blocks.map((b) => ({ id: b.id, start: b.start, end: b.end, instructions: b.text })), edges, entries, exits };
}

export function analyzeModule3A(tac) {
  const dependencies = analyzeDependencies(tac);
  const basicBlocks = identifyBasicBlocks(tac);
  const cfg = buildControlFlowGraph(tac, basicBlocks);
  return { dependencies, basicBlocks, cfg };
}
