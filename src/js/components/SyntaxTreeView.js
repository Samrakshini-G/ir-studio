import { el } from '../utils/dom.js';
import { getChildNodes, describeNode } from '../../../parser/ast.js';

/**
 * Creates the interactive Syntax Tree viewer for the Syntax Tree tab.
 *
 * @param {object} props
 * @param {object} props.ast - The root Program AST node.
 * @param {object} [props.summary] - Summary stats (nodeCount, statementCount, depth).
 * @param {(loc: { line: number, column: number }) => void} [props.onSelectNode] - Callback when a node is selected.
 * @returns {HTMLElement}
 */
export function createSyntaxTreeView({ ast, summary, onSelectNode }) {
  if (!ast) {
    return el('div', { class: 'empty' },
      el('div', { class: 'empty__icon', text: '🌳' }),
      el('p', { class: 'empty__title', text: 'No syntax tree generated' }),
      el('p', { class: 'empty__text', text: 'Fix any syntax errors in the editor and click Analyze to generate the AST.' })
    );
  }

  let selectedNode = ast;
  let selectedRowEl = null;
  const nodeRowMap = new Map(); // nodeId -> row element
  const nodeObjectMap = new Map(); // nodeId -> ast node object

  // --- Inspector Panel Elements ---
  const inspectorHeader = el('div', { class: 'ast-inspector__header' });
  const inspectorBody = el('div', { class: 'ast-inspector__body' });
  const inspector = el('div', { class: 'ast-inspector' }, inspectorHeader, inspectorBody);

  function selectNode(node, { rowEl, scrollToRow = false, notifyEditor = true } = {}) {
    if (!node) return;
    selectedNode = node;

    if (selectedRowEl) {
      selectedRowEl.classList.remove('ast-node-row--selected');
    }

    const targetRow = rowEl || nodeRowMap.get(node.nodeId || node.id);
    if (targetRow) {
      selectedRowEl = targetRow;
      selectedRowEl.classList.add('ast-node-row--selected');
      if (scrollToRow) {
        selectedRowEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }

    renderInspector(node);

    if (notifyEditor && onSelectNode && node.line) {
      onSelectNode({ line: node.line, column: node.column });
    }
  }

  function renderInspector(node) {
    inspectorHeader.replaceChildren();
    inspectorBody.replaceChildren();

    if (!node) {
      inspectorBody.append(
        el('div', { class: 'ast-empty-hint', text: 'Click any node in the syntax tree to inspect its type, value, children and source location.' })
      );
      return;
    }

    const typeBadge = el('span', { class: `ast-type-badge ast-type--${node.type}`, text: node.type });
    const nodeIdSpan = el('span', { style: 'font-size:12px;color:var(--text-muted);font-family:var(--font-mono)', text: node.nodeId || node.id || '' });

    const gotoBtn = el('button', {
      class: 'btn btn--small',
      type: 'button',
      onClick: () => onSelectNode?.({ line: node.line, column: node.column }),
    }, 'Jump to Editor');

    inspectorHeader.append(
      el('div', { class: 'ast-inspector__title' }, typeBadge, nodeIdSpan),
      gotoBtn
    );

    // 1. Location Properties
    const locRows = [
      el('tr', {}, el('td', { text: 'Location' }), el('td', { text: `Line ${node.line}, Col ${node.column}` })),
      el('tr', {}, el('td', { text: 'Span' }), el('td', { text: `offset ${node.offset}, length ${node.length}` })),
    ];

    // 2. Value / Specific Attributes
    const attrRows = [];
    if (node.dataType) {
      attrRows.push(el('tr', {}, el('td', { text: 'Data Type' }), el('td', { text: node.dataType })));
    }
    if (node.name) {
      attrRows.push(el('tr', {}, el('td', { text: 'Identifier' }), el('td', { text: node.name })));
    }
    if (node.operator) {
      attrRows.push(el('tr', {}, el('td', { text: 'Operator' }), el('td', { text: node.operator })));
      if (node.prefix !== undefined) {
        attrRows.push(el('tr', {}, el('td', { text: 'Fixity' }), el('td', { text: node.prefix ? 'Prefix' : 'Postfix' })));
      }
    }
    if (node.value !== undefined) {
      attrRows.push(el('tr', {}, el('td', { text: 'Value' }), el('td', { text: String(node.value) })));
      attrRows.push(el('tr', {}, el('td', { text: 'Raw Lexeme' }), el('td', { text: node.raw ?? String(node.value) })));
    }
    if (node.returnType) {
      attrRows.push(el('tr', {}, el('td', { text: 'Return Type' }), el('td', { text: node.returnType })));
    }

    const propTable = el('table', { class: 'ast-prop-table' }, el('tbody', {}, ...locRows, ...attrRows));

    // 3. Direct Children
    const children = getChildNodes(node);
    let childrenSection = null;
    if (children.length > 0) {
      const childItems = children.map(({ field, index, node: childNode }) => {
        const keyLabel = index !== undefined ? `${field}[${index}]` : field;
        const childBadge = el('span', { class: `ast-type-badge ast-type--${childNode.type}`, text: childNode.type });
        const childDesc = el('span', { class: 'child-desc', text: describeNode(childNode) });

        return el('li', {
          class: 'ast-child-item',
          onClick: (e) => {
            e.stopPropagation();
            selectNode(childNode, { scrollToRow: true, notifyEditor: true });
          },
        },
          el('div', { style: 'display:flex;align-items:center;gap:6px;' },
            el('span', { class: 'child-key', text: `${keyLabel}:` }),
            childBadge
          ),
          childDesc
        );
      });

      childrenSection = el('div', { class: 'ast-prop-group' },
        el('span', { class: 'ast-prop-label', text: `Children (${children.length})` }),
        el('ul', { class: 'ast-children-list' }, childItems)
      );
    } else {
      childrenSection = el('div', { class: 'ast-prop-group' },
        el('span', { class: 'ast-prop-label', text: 'Children' }),
        el('span', { style: 'font-size:12px;color:var(--text-muted);font-style:italic;', text: 'Leaf node (no children)' })
      );
    }

    // 4. JSON Subtree Snippet
    const jsonStr = JSON.stringify(node, (k, v) => (k === 'loc' ? undefined : v), 2);
    const jsonSection = el('details', { style: 'margin-top:4px;' },
      el('summary', { style: 'cursor:pointer;font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:6px;' }, 'Inspect Node JSON'),
      el('pre', { class: 'ast-json-preview', text: jsonStr })
    );

    inspectorBody.append(
      el('div', { class: 'ast-prop-group' },
        el('span', { class: 'ast-prop-label', text: 'Properties' }),
        propTable
      ),
      childrenSection,
      jsonSection
    );
  }

  // --- Recursive Tree Builder ---
  function buildTreeItem(node, fieldLabel = '') {
    const nodeId = node.nodeId || node.id;
    nodeObjectMap.set(nodeId, node);

    const children = getChildNodes(node);
    const hasChildren = children.length > 0;

    let subList = null;
    let toggleBtn = null;

    if (hasChildren) {
      subList = el('ul', {});
      for (const child of children) {
        const childField = child.index !== undefined ? `${child.field}[${child.index}]` : child.field;
        subList.append(buildTreeItem(child.node, childField));
      }

      toggleBtn = el('button', {
        class: 'ast-toggle-btn',
        type: 'button',
        'aria-label': 'Toggle subtree',
        text: '▾',
        onClick: (e) => {
          e.stopPropagation();
          const isCollapsed = subList.hidden;
          subList.hidden = !isCollapsed;
          toggleBtn.textContent = isCollapsed ? '▾' : '▸';
        },
      });
    } else {
      toggleBtn = el('span', { class: 'ast-leaf-bullet', text: '•' });
    }

    // Node preview label
    let valSnippet = '';
    if (node.name) valSnippet = node.name;
    else if (node.operator) valSnippet = node.operator;
    else if (node.value !== undefined) valSnippet = String(node.value);
    else if (node.dataType) valSnippet = node.dataType;

    const row = el('div', {
      class: 'ast-node-row',
      id: `ast-row-${nodeId}`,
      tabindex: '0',
      onClick: (e) => {
        e.stopPropagation();
        selectNode(node, { rowEl: row, notifyEditor: true });
      },
      onKeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectNode(node, { rowEl: row, notifyEditor: true });
        }
      },
    },
      toggleBtn,
      fieldLabel ? el('span', { class: 'ast-field-label', text: `${fieldLabel}:` }) : null,
      el('span', { class: `ast-type-badge ast-type--${node.type}`, text: node.type }),
      valSnippet ? el('span', { class: 'ast-node-val', text: valSnippet }) : null,
      node.line ? el('span', { class: 'ast-node-loc', text: `(L${node.line})` }) : null
    );

    nodeRowMap.set(nodeId, row);

    const item = el('li', { class: 'ast-node-item' }, row, subList);
    return item;
  }

  // Build the tree
  const treeRootUl = el('ul', { class: 'ast-tree', role: 'tree' }, buildTreeItem(ast));
  const treeWrap = el('div', { class: 'ast-tree-wrap' }, treeRootUl);

  // Raw JSON View
  const rawJsonEl = el('div', { class: 'ast-raw-json-wrap', hidden: true },
    el('pre', { class: 'ast-raw-json', text: JSON.stringify(ast, null, 2) })
  );

  const astLayout = el('div', { class: 'ast-layout' }, treeWrap, inspector);

  // --- Toolbar Stats & Controls ---
  const nodeCount = summary?.nodeCount ?? 1;
  const depth = summary?.depth ?? 1;
  const statementCount = summary?.statementCount ?? (ast.body?.length || 0);

  const stats = el('div', { class: 'ast-stats' },
    el('span', { class: 'ast-stat-pill', text: `${nodeCount} AST Nodes` }),
    el('span', { class: 'ast-stat-pill', text: `${statementCount} Statements` }),
    el('span', { class: 'ast-stat-pill', text: `Depth ${depth}` })
  );

  let viewingRawJson = false;
  const toggleViewBtn = el('button', {
    class: 'btn btn--small',
    type: 'button',
    text: 'Raw JSON',
    onClick: () => {
      viewingRawJson = !viewingRawJson;
      astLayout.hidden = viewingRawJson;
      rawJsonEl.hidden = !viewingRawJson;
      toggleViewBtn.textContent = viewingRawJson ? 'Tree View' : 'Raw JSON';
    },
  });

  const expandAllBtn = el('button', {
    class: 'btn btn--small',
    type: 'button',
    text: 'Expand All',
    onClick: () => {
      treeRootUl.querySelectorAll('ul').forEach((ul) => { ul.hidden = false; });
      treeRootUl.querySelectorAll('.ast-toggle-btn').forEach((btn) => { btn.textContent = '▾'; });
    },
  });

  const collapseAllBtn = el('button', {
    class: 'btn btn--small',
    type: 'button',
    text: 'Collapse All',
    onClick: () => {
      treeRootUl.querySelectorAll('ul').forEach((ul) => {
        // Keep root's immediate children visible, collapse deeper
        if (ul.parentElement !== treeRootUl.firstElementChild) {
          ul.hidden = true;
        }
      });
      treeRootUl.querySelectorAll('.ast-toggle-btn').forEach((btn) => {
        if (btn.closest('li') !== treeRootUl.firstElementChild) {
          btn.textContent = '▸';
        }
      });
    },
  });

  const toolbar = el('div', { class: 'ast-toolbar' },
    stats,
    el('div', { class: 'ast-actions' }, expandAllBtn, collapseAllBtn, toggleViewBtn)
  );

  // Initialize inspector with root node
  selectNode(ast, { notifyEditor: false });

  return el('div', { class: 'ast-view' }, toolbar, astLayout, rawJsonEl);
}
