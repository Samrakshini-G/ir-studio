import { el } from '../utils/dom.js';

const safe = (v) => v == null || v === '' ? '—' : String(v);
function flattenAst(root) {
  const out = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.type === 'string' && node.type !== 'Program') out.push(node);
    for (const [key, value] of Object.entries(node)) {
      if (key === 'parent') continue;
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  };
  visit(root);
  return out;
}

/** Module 2D: a read-only cross-representation view built only from this analysis result. */
export function createIrComparisonView({ ast, tac, quadruples, triples, indirectTriples }) {
  const root = el('div', { class: 'ir-compare' });
  if (!tac || tac.skipped || !quadruples || quadruples.skipped || !triples || triples.skipped || !indirectTriples || indirectTriples.skipped) {
    root.append(el('div', { class: 'notice notice--info' }, 'Comparison becomes available after a successful Module 1 Analyze run generates all four IR formats.'));
    return root;
  }

  const astNodes = flattenAst(ast);
  const tacRows = tac.instructions || [];
  const quadRows = quadruples.quadruples || [];
  const tripleRows = triples.triples || [];
  const pointerRows = indirectTriples.pointers || [];
  const selected = { tacIndex: tacRows[0]?.index ?? null };
  let pointerOrder = pointerRows.map(p => p.index);
  const mapping = tacRows.map(ins => {
    const quad = quadRows.find(q => q.tacIndex === ins.index) || null;
    const triple = tripleRows.find(t => t.tacIndex === ins.index) || null;
    const pointer = triple ? pointerRows.find(p => p.tripleIndex === triple.index) || null : null;
    const node = ins.nodeId ? astNodes.find(n => n.id === ins.nodeId || n.nodeId === ins.nodeId) : null;
    return { ins, quad, triple, pointer, node };
  });

  const summary = el('p', { class: 'token-summary' },
    `${mapping.length} TAC instructions mapped by stable TAC index; AST links use nodeId where supplied. A source AST node may emit multiple TAC instructions.`);
  const instructionSelect = el('select', { class: 'ir-compare__select', 'aria-label': 'Select instruction' });
  mapping.forEach(m => instructionSelect.append(el('option', { value: String(m.ins.index), text: `${m.ins.index}. ${m.ins.text}` })));
  const nav = el('div', { class: 'ir-compare__toolbar' },
    el('label', {}, 'Instruction ', instructionSelect),
    el('span', { class: 'ir-compare__hint', text: 'Select a row in any panel to synchronize the other panels.' }));
  const detail = el('section', { class: 'ir-compare__detail', 'aria-live': 'polite' });
  const panels = el('div', { class: 'ir-compare__grid' });

  function tablePanel(title, type, rows, keyOf, renderCells) {
    const body = el('tbody');
    const table = el('table', { class: 'token-table tac-table ir-compare__table' });
    const head = el('thead', {}, el('tr', {}, ...renderCells(null, true)));
    rows.forEach(row => {
      const tr = el('tr', { class: 'tac-row', 'data-ir-type': type, 'data-ir-key': String(keyOf(row)), onClick: () => chooseByRow(type, row) }, ...renderCells(row, false));
      tr.tabIndex = 0;
      tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); chooseByRow(type, row); } });
      body.append(tr);
    });
    table.append(head, body);
    return el('section', { class: 'ir-compare__panel' },
      el('h3', { class: 'tac-heading', text: title }),
      el('div', { class: 'token-table-wrap tac-table-wrap' }, table));
  }
  const tacPanel = tablePanel('Three-Address Code', 'tac', tacRows, r => r.index, (r,h) => h
    ? ['No.','Instruction'].map(x => el('th',{text:x}))
    : [el('td',{class:'num',text:String(r.index)}),el('td',{},el('code',{text:r.text}))]);
  const quadPanel = tablePanel('Quadruples', 'quad', quadRows, r => r.tacIndex, (r,h) => h
    ? ['TAC','(op, arg1, arg2, result)'].map(x => el('th',{text:x}))
    : [el('td',{class:'num',text:String(r.tacIndex)}),el('td',{},el('code',{text:r.text}))]);
  const triplePanel = tablePanel('Triples', 'triple', tripleRows, r => r.tacIndex, (r,h) => h
    ? ['TAC','Triple index · (op, arg1, arg2)'].map(x => el('th',{text:x}))
    : [el('td',{class:'num',text:String(r.tacIndex)}),el('td',{},el('code',{text:`${r.index} · ${r.text}`}))]);
  const ptrPanel = tablePanel('Indirect Triple Pointers', 'pointer', pointerRows, r => (tripleRows.find(t=>t.index===r.tripleIndex)?.tacIndex ?? -1), (r,h) => h
    ? ['Pointer','Triple reference'].map(x => el('th',{text:x}))
    : [el('td',{class:'num',text:String(r.index)}),el('td',{},el('code',{text:`${r.tripleRef} · ${r.tripleText}`}))]);
  panels.append(tacPanel, quadPanel, triplePanel, ptrPanel);

  function chooseByRow(type, row) {
    let idx = type === 'tac' ? row.index : type === 'quad' || type === 'triple' ? row.tacIndex :
      (tripleRows.find(t => t.index === row.tripleIndex)?.tacIndex);
    if (idx == null || idx < 1) return;
    selected.tacIndex = idx;
    instructionSelect.value = String(idx);
    renderSelection();
  }
  function renderSelection() {
    const m = mapping.find(x => x.ins.index === selected.tacIndex);
    if (!m) return;
    panels.querySelectorAll('tr[data-ir-type]').forEach(tr => {
      const t = tr.dataset.irType, key = Number(tr.dataset.irKey);
      const active = t === 'tac' ? key === m.ins.index : t === 'quad' ? !!m.quad && key === m.ins.index :
        t === 'triple' ? !!m.triple && key === m.ins.index : !!m.pointer && key === m.ins.index;
      tr.classList.toggle('ir-compare__selected', active);
      tr.setAttribute('aria-selected', String(active));
    });
    const astLabel = m.ins.nodeId ? `${m.ins.nodeId}${m.node ? ` · ${m.node.type}` : ' · AST node details unavailable'}` : 'No AST nodeId supplied';
    detail.replaceChildren(
      el('div', { class: 'ir-compare__detail-head' },
        el('strong', { text: `Selected TAC instruction ${m.ins.index}` }),
        el('span', { class: 'ir-compare__hint', text: `Source: line ${safe(m.ins.line)}, column ${safe(m.ins.column)} · ${astLabel}` })),
      el('div', { class: 'ir-compare__detail-grid' },
        ...[
          ['Original operation', m.ins.text],
          ['TAC', m.ins.text],
          ['Quadruple', m.quad?.text || 'No direct mapped quadruple'],
          ['Triple', m.triple ? `${m.triple.index}: ${m.triple.text}` : 'No direct mapped triple'],
          ['Indirect Triple', m.pointer ? `Pointer ${m.pointer.index} → ${m.pointer.tripleRef}` : 'No direct mapped pointer'],
        ].map(([label,value]) => el('div',{class:'ir-compare__detail-item'},el('small',{text:label}),el('code',{text:value})))));
  }
  instructionSelect.addEventListener('change', () => { selected.tacIndex = Number(instructionSelect.value); renderSelection(); });

  const pointerDemo = el('section', { class: 'ir-compare__demo' });
  function renderPointerDemo() {
    pointerDemo.replaceChildren(
      el('h3',{class:'tac-heading',text:'Safe pointer-order demonstration'}),
      el('p',{class:'ir-compare__hint',text:'Move a pointer up or down to preview a different traversal order. This changes only a local display copy; compiler output and Triple storage remain untouched.'}));
    const list = el('ol',{class:'ir-compare__pointer-list'});
    pointerOrder.forEach((pointerIndex,pos) => {
      const p = pointerRows.find(x=>x.index===pointerIndex);
      const item = el('li',{},el('code',{text:`P${pointerIndex} → ${p?.tripleRef || 'invalid'}`}),el('span',{text:p?.tripleText || ''}));
      const up=el('button',{class:'btn btn--ghost btn--small',type:'button',text:'↑',disabled:pos===0,onClick:()=>move(pos,-1)});
      const down=el('button',{class:'btn btn--ghost btn--small',type:'button',text:'↓',disabled:pos===pointerOrder.length-1,onClick:()=>move(pos,1)});
      item.append(up,down); list.append(item);
    });
    pointerDemo.append(list,el('button',{class:'btn btn--secondary btn--small',type:'button',text:'Reset pointer order',onClick:()=>{pointerOrder=pointerRows.map(p=>p.index);renderPointerDemo();}}));
  }
  function move(pos,delta) { const next=pos+delta; [pointerOrder[pos],pointerOrder[next]]=[pointerOrder[next],pointerOrder[pos]]; renderPointerDemo(); }
  root.append(summary,nav,detail,panels,pointerDemo);
  renderSelection(); renderPointerDemo();
  return root;
}
