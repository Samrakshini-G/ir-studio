import { el } from '../utils/dom.js';
import { analyzeModule3A } from '../services/module3Analysis.js';
import { optimizeConstants } from '../services/constantOptimization.js';

const NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}, text = '') {
  const n = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, String(v)));
  if (text) n.textContent = text;
  return n;
}
function makeGraph({ width, height, nodes, edges, positions, onSelect, selected, nodeWidth = 170 }) {
  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Interactive directed graph' });
  const defs = svgEl('defs');
  const marker = svgEl('marker', { id: 'm3-arrow', markerWidth: 8, markerHeight: 8, refX: 7, refY: 3, orient: 'auto', markerUnits: 'strokeWidth' });
  marker.append(svgEl('path', { d: 'M0,0 L0,6 L7,3 z', fill: '#71809a' }));
  defs.append(marker); svg.append(defs);
  edges.forEach((edge) => {
    const a = positions[edge.from], b = positions[edge.to];
    if (!a || !b) return;
    const forward = b.x >= a.x;
    const startX = forward ? a.x + nodeWidth : a.x;
    const endX = forward ? b.x : b.x + nodeWidth;
    const startY = a.y + 23, endY = b.y + 23;
    const midX = (startX + endX) / 2;
    const path = svgEl('path', {
      d: `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`,
      fill: 'none', stroke: edge.kind === 'conditional' ? '#d97706' : '#71809a',
      'stroke-width': 2, 'marker-end': 'url(#m3-arrow)',
    });
    svg.append(path);
    const lx = (startX + endX) / 2, ly = (startY + endY) / 2;
    if (edge.label) svg.append(svgEl('text', { x: lx, y: ly - 5, class: 'm3-edge-label' }, edge.label));
  });
  nodes.forEach((node) => {
    const p = positions[node.id];
    if (!p) return;
    const g = svgEl('g', { class: `m3-node ${selected === node.id ? 'is-selected' : ''}`, tabindex: 0, role: 'button', 'aria-label': `Select ${node.id}` });
    g.append(svgEl('rect', { x: p.x, y: p.y, width: nodeWidth, height: 46, rx: 9 }));
    g.append(svgEl('text', { x: p.x + nodeWidth / 2, y: p.y + 19, 'text-anchor': 'middle', class: 'm3-node-title' }, node.label || node.id));
    g.append(svgEl('text', { x: p.x + nodeWidth / 2, y: p.y + 34, 'text-anchor': 'middle', class: 'm3-node-subtitle' }, node.subtitle || ''));
    const activate = () => onSelect?.(node.id);
    g.addEventListener('click', activate);
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); } });
    svg.append(g);
  });
  return svg;
}

export function createModule3View({ tac }) {
  let analysisTac = tac;
  let analysis = analyzeModule3A(analysisTac);
  const root = el('section', { class: 'm3-view' });
  const tabs = el('div', { class: 'm3-tabs', role: 'tablist', 'aria-label': 'Module 3 analysis' });
  const content = el('div', { class: 'm3-content' });
  root.append(tabs, content);
  let activeTab = 'dependencies';
  let selectedInstruction = tac.instructions?.[0]?.index ?? null;
  let selectedBlock = analysis.basicBlocks.blocks[0]?.id ?? null;
  let optimizationResult = null;

  const setTab = (id) => {
    activeTab = id;
    [...tabs.children].forEach((b) => {
      const active = b.dataset.tab === id;
      b.classList.toggle('active', active); b.setAttribute('aria-selected', String(active));
    });
    render();
  };
  [
    ['dependencies', 'Instruction Dependencies'],
    ['blocks', 'Basic Blocks'],
    ['cfg', 'Control Flow Graph'],
    ['optimization', 'Constant Optimization'],
  ].forEach(([id, label]) => {
    const b = el('button', { type: 'button', class: 'm3-tab', role: 'tab', 'aria-selected': 'false', 'data-tab': id, onClick: () => setTab(id) }, label);
    tabs.append(b);
  });

  function renderDependencies() {
    const { instructions, edges } = analysis.dependencies;
    const selected = instructions.find((x) => x.index === selectedInstruction) || instructions[0];
    if (!selected) {
      content.append(el('p', { class: 'm3-empty', text: 'No TAC instructions are available. Analyze a valid program in Module 1 first.' }));
      return;
    }
    selectedInstruction = selected.index;

    // Show only the selected instruction's immediate neighbourhood. A single
    // all-to-all canvas becomes unreadable for real programs with many edges.
    const incoming = edges.filter((e) => e.to === selected.index);
    const outgoing = edges.filter((e) => e.from === selected.index);
    const producerIds = [...new Set(incoming.map((e) => e.from))];
    const dependentIds = [...new Set(outgoing.map((e) => e.to))];
    const byId = new Map(instructions.map((x) => [x.index, x]));
    const graphNodes = [
      ...producerIds.map((id) => ({ id: String(id), label: `#${id}`, subtitle: (byId.get(id)?.text || '').slice(0, 34), role: 'producer' })),
      { id: String(selected.index), label: `#${selected.index} · SELECTED`, subtitle: selected.text.slice(0, 34), role: 'selected' },
      ...dependentIds.map((id) => ({ id: String(id), label: `#${id}`, subtitle: (byId.get(id)?.text || '').slice(0, 34), role: 'dependent' })),
    ];
    const rowCount = Math.max(1, producerIds.length, dependentIds.length);
    const graphHeight = Math.max(210, rowCount * 82 + 80);
    const positions = {};
    producerIds.forEach((id, i) => { positions[String(id)] = { x: 25, y: 38 + i * 82 }; });
    positions[String(selected.index)] = { x: 385, y: graphHeight / 2 - 23 };
    dependentIds.forEach((id, i) => { positions[String(id)] = { x: 745, y: 38 + i * 82 }; });
    const graphEdges = [
      ...incoming.map((e) => ({ from: String(e.from), to: String(e.to), kind: 'data', label: e.variable })),
      ...outgoing.map((e) => ({ from: String(e.from), to: String(e.to), kind: 'data', label: e.variable })),
    ];
    const graphWrap = el('div', { class: 'm3-graph-scroll m3-dependency-canvas' });
    const graph = makeGraph({ width: 1010, height: graphHeight, nodes: graphNodes, edges: graphEdges, positions, selected: String(selected.index), onSelect: (id) => { selectedInstruction = Number(id); render(); }, nodeWidth: 240 });
    graph.setAttribute('aria-label', 'Focused instruction dependency graph');
    graphWrap.append(graph);

    const instructionList = el('div', { class: 'm3-instruction-list m3-instruction-nav' },
      ...instructions.map((ins) => el('button', { type: 'button', class: `m3-instruction ${selectedInstruction === ins.index ? 'active' : ''}`, onClick: () => { selectedInstruction = ins.index; render(); } },
        el('strong', { text: `#${ins.index}` }), el('span', { text: ins.text }))));
    const detail = el('div', { class: 'm3-detail m3-selected-detail' },
      el('div', { class: 'm3-detail-heading' }, el('h3', { text: `Instruction ${selected.index}` }), el('span', { class: 'm3-selected-pill', text: 'Selected' })),
      el('p', { class: 'm3-code', text: selected.text }),
      el('div', { class: 'm3-detail-facts' },
        el('div', {}, el('small', { text: 'DEFINES' }), el('strong', { text: selected.defines || 'No result value' })),
        el('div', {}, el('small', { text: 'USES' }), el('strong', { text: selected.uses.join(', ') || 'No variable operands' })),
        el('div', {}, el('small', { text: 'PRODUCERS' }), el('strong', { text: producerIds.length ? producerIds.map((n) => `#${n}`).join(', ') : 'None found' })),
        el('div', {}, el('small', { text: 'DEPENDENTS' }), el('strong', { text: dependentIds.length ? dependentIds.map((n) => `#${n}`).join(', ') : 'None found' })),
      ));

    content.append(
      el('div', { class: 'm3-intro' },
        el('div', {}, el('h3', { text: 'Follow how values move through your program' }), el('p', { class: 'm3-help', text: 'Choose any TAC instruction. The focused graph shows only the instructions that provide values to it and the instructions that use its result. This keeps the relationships readable instead of drawing every edge on top of every other edge.' })),
        el('div', { class: 'm3-summary-row' }, el('span', { text: `${instructions.length} TAC instructions` }), el('span', { text: `${edges.length} data dependencies` }))),
      el('div', { class: 'm3-dependency-layout' },
        el('aside', { class: 'm3-instruction-panel' }, el('h3', { text: 'Instruction list' }), instructionList),
        el('div', { class: 'm3-dependency-main' },
          el('div', { class: 'm3-column-legend' }, el('span', { text: '← Value producers' }), el('span', { text: 'Selected instruction' }), el('span', { text: 'Dependent instructions →' })),
          graphWrap,
          detail)));
  }

  function renderBlocks() {
    const { blocks } = analysis.basicBlocks;
    content.append(el('p', { class: 'm3-help', text: 'Leaders are the first TAC instruction, jump targets (label instructions), and instructions immediately following conditional or unconditional jumps.' }),
      el('div', { class: 'm3-summary-row' }, el('span', { text: `${blocks.length} basic blocks identified` })));
    if (!blocks.length) content.append(el('p', { class: 'm3-empty', text: 'No TAC instructions are available. Analyze a valid program in Module 1 first.' }));
    blocks.forEach((block) => {
      const card = el('article', { class: `m3-block-card ${selectedBlock === block.id ? 'selected' : ''}` },
        el('button', { type: 'button', class: 'm3-block-heading', onClick: () => { selectedBlock = block.id; render(); } },
          el('strong', { text: block.id }), el('span', { text: `Instructions ${block.start}–${block.end}` })),
        el('ol', { class: 'm3-block-lines' }, ...block.instructions.map((line, i) => el('li', {}, el('code', { text: `#${block.start + i}  ${line}` })))));
      content.append(card);
    });
  }

  function renderCfg() {
    const { nodes, edges, entries, exits } = analysis.cfg;
    const positions = {};
    nodes.forEach((node, i) => { positions[node.id] = { x: 35 + (i % 3) * 270, y: 30 + Math.floor(i / 3) * 145 }; });
    const graphNodes = nodes.map((node) => ({
      id: node.id, label: `${node.id}${entries.includes(node.id) ? ' · ENTRY' : ''}${exits.includes(node.id) ? ' · EXIT' : ''}`,
      subtitle: `TAC ${node.start}–${node.end}`,
    }));
    const graphWrap = el('div', { class: 'm3-graph-scroll' });
    graphWrap.append(makeGraph({ width: 850, height: Math.max(150, Math.ceil(nodes.length / 3) * 145 + 55), nodes: graphNodes, edges, positions, nodeWidth: 190 }));
    content.append(el('p', { class: 'm3-help', text: 'CFG nodes are basic blocks. True/False labels identify conditional branches; Goto marks an unconditional jump; Next marks ordinary fall-through.' }),
      el('div', { class: 'm3-summary-row' }, el('span', { text: `${nodes.length} blocks` }), el('span', { text: `${edges.length} control-flow edges` }), el('span', { text: `Entry: ${entries.join(', ') || '—'}` }), el('span', { text: `Exit: ${exits.join(', ') || '—'}` })),
      graphWrap,
      el('div', { class: 'm3-edge-legend' }, el('span', { text: 'True: conditional branch' }), el('span', { text: 'False: conditional fall-through' }), el('span', { text: 'Goto: unconditional branch' }), el('span', { text: 'Next: fall-through' })));
    if (!nodes.length) content.append(el('p', { class: 'm3-empty', text: 'No basic blocks are available. Analyze a valid program in Module 1 first.' }));
  }

  function renderOptimization() {
    const panel = el('div', { class: 'm3-opt-panel' });
    const intro = el('div', { class: 'm3-intro' },
      el('div', {}, el('h3', { text: 'Constant Folding & Constant Propagation' }),
        el('p', { class: 'm3-help', text: 'Run conservative constant analysis on the existing TAC. The original Module 2 output is never modified.' })));
    const folding = el('input', { type: 'checkbox', checked: true, id: 'm3-folding' });
    const propagation = el('input', { type: 'checkbox', checked: true, id: 'm3-propagation' });
    const controls = el('div', { class: 'm3-opt-controls' },
      el('label', { class: 'm3-opt-check' }, folding, el('span', { text: 'Constant Folding' })),
      el('label', { class: 'm3-opt-check' }, propagation, el('span', { text: 'Constant Propagation' })),
      el('button', { type: 'button', class: 'btn btn--primary', onClick: () => {
        optimizationResult = optimizeConstants(tac, { constantFolding: folding.checked, constantPropagation: propagation.checked });
        render();
      }}, 'Run Optimization'),
      el('button', { type: 'button', class: 'btn', onClick: () => { optimizationResult = null; render(); } }, 'Reset to Original'));
    panel.append(intro, controls);
    if (!optimizationResult) {
      panel.append(el('div', { class: 'm3-opt-empty' },
        el('strong', { text: 'Ready to optimize' }),
        el('p', { text: `Original TAC contains ${tac.instructions.length} instructions. Select one or both techniques and run optimization to compare results.` })));
      content.append(panel); return;
    }
    const r = optimizationResult;
    const sourceSwitch = el('div', { class: 'm3-opt-controls' },
      el('span', { text: 'Module 3A analysis source:' }),
      el('button', { type: 'button', class: 'btn', onClick: () => {
        analysisTac = tac; analysis = analyzeModule3A(analysisTac); render();
      }}, 'Use Original TAC'),
      el('button', { type: 'button', class: 'btn', onClick: () => {
        analysisTac = r.optimizedTac; analysis = analyzeModule3A(analysisTac); render();
      }}, 'Use Optimized TAC'));
    const stats = el('div', { class: 'm3-summary-row' },
      el('span', { text: `${r.instructionCountBefore} instructions before` }),
      el('span', { text: `${r.instructionCountAfter} instructions after` }),
      el('span', { text: `${r.changedCount} instructions simplified` }));
    const comparison = el('div', { class: 'm3-opt-comparison' });
    const makeColumn = (title, list) => {
      const col = el('section', { class: 'm3-opt-column' }, el('h4', { text: title }));
      col.append(el('ol', { class: 'm3-opt-code' }, ...list.map(ins => {
        const changed = r.explanations.some(x => x.index === ins.index);
        return el('li', { class: changed ? 'is-optimized' : '' }, el('code', { text: `#${ins.index}  ${ins.text}` }));
      })));
      return col;
    };
    comparison.append(makeColumn('Original TAC', tac.instructions), makeColumn('Optimized TAC', r.optimizedTac.instructions));
    const explanation = el('div', { class: 'm3-opt-explanations' }, el('h4', { text: 'Optimization explanations' }));
    if (!r.explanations.length) explanation.append(el('p', { class: 'm3-help', text: 'No safe constant simplifications were found for the selected techniques.' }));
    else r.explanations.forEach(x => explanation.append(el('article', { class: 'm3-opt-explanation' },
      el('span', { class: 'm3-opt-technique', text: x.technique }),
      el('p', { text: `#${x.index}: ${x.before}  →  ${x.after}` }),
      el('small', { text: x.reason }))));
    panel.append(sourceSwitch, stats, comparison, explanation);
    content.append(panel);
  }

  function render() {
    content.replaceChildren();
    if (activeTab === 'dependencies') renderDependencies();
    else if (activeTab === 'blocks') renderBlocks();
    else if (activeTab === 'cfg') renderCfg();
    else if (activeTab === 'optimization') renderOptimization();
  }
  setTab(activeTab);
  return root;
}
