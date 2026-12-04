import { MODULES } from './config/modules.js';
import { EXAMPLE_PROGRAM } from './config/example.js';
import { createSidebar } from './components/Sidebar.js';
import { createCard } from './components/Card.js';
import { createButton } from './components/Button.js';
import { createCodeEditor } from './components/CodeEditor.js';
import { createResultTabs } from './components/ResultTabs.js';
import { createStatusPanel } from './components/StatusPanel.js';
import { createTokensView } from './components/TokenTable.js';
import { createDiagnosticsView, createNoErrorsView } from './components/DiagnosticsList.js';
import { createSyntaxTreeView } from './components/SyntaxTreeView.js';
import { createTacView } from './components/TacTable.js';
import { createQuadrupleView } from './components/QuadrupleTable.js';
import { createTripleView } from './components/TripleTable.js';
import { createIndirectTripleView } from './components/IndirectTripleTable.js';
import { createIrComparisonView } from './components/IrComparisonView.js';
import { createModule3View } from './components/Module3View.js';
import { createAIRSAView } from './components/AIRSAView.js';
import { runSyntaxAnalysis } from './services/parserApi.js';
import { el } from './utils/dom.js';

// Module 1 Tabs: Front End (Source Code, Tokens, Syntax Tree, Diagnostics)
const MODULE_1_TABS = [
  { id: 'tokens', label: 'Tokens', emptyTitle: 'Not analyzed yet', emptyText: 'Press Analyze to list every token with its type, lexeme, line and column.' },
  { id: 'syntax-tree', label: 'Syntax Tree', emptyTitle: 'Not analyzed yet', emptyText: 'The Abstract Syntax Tree (AST) will be drawn and interactive here once analysis is complete.' },
  { id: 'diagnostics', label: 'Diagnostics', emptyTitle: 'Not analyzed yet', emptyText: 'Lexical, syntax and semantic errors will appear here with exact line and column positions.' },
];

// Module 2 Tabs: Intermediate Representations (TAC, Quadruples, Triples, Indirect Triples)
const MODULE_2_TABS = [
  { id: 'tac', label: 'TAC', emptyTitle: 'Not analyzed yet', emptyText: 'Three-address code generated from the AST in Module 1 will be listed here as a table of instructions.' },
  { id: 'quadruples', label: 'Quadruples', emptyTitle: 'Not analyzed yet', emptyText: 'Quadruples (operator, argument 1, argument 2, result) derived from the three-address code will be listed here.' },
  { id: 'triples', label: 'Triples', emptyTitle: 'Not analyzed yet', emptyText: 'Triples (operator, argument 1, argument 2) using positional references instead of temporaries will be listed here.' },
  { id: 'indirect-triples', label: 'Indirect Triples', emptyTitle: 'Not analyzed yet', emptyText: 'Indirect Triples with a Pointer Table referencing the underlying Triples table will be listed here.' },
  { id: 'comparison', label: 'Compare IR (2D)', emptyTitle: 'Not analyzed yet', emptyText: 'Synchronized comparison of TAC, Quadruples, Triples and Indirect Triples will appear here after analysis.' },
];

const PIPELINE = [
  { id: 'source', label: 'Source captured' },
  { id: 'lexer', label: 'Lexical analysis' },
  { id: 'parser', label: 'Syntax analysis' },
  { id: 'diagnostics', label: 'Diagnostics' },
  { id: 'tac', label: 'Three-address code (2A)' },
  { id: 'quadruples', label: 'Quadruples (2B)' },
  { id: 'triples', label: 'Triples (2C)' },
  { id: 'indirect-triples', label: 'Indirect Triples (2C)' },
];

const IDLE_STATUS = { state: 'idle', title: 'Idle', message: 'Press Analyze in Module 1 to send the source code to the compiler pipeline.' };
const MIN_RUNNING_MS = 200; // keeps the loading state from flashing on very fast responses

const $ = (id) => document.getElementById(id);
const app = $('app');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* Elements for dynamic module header info */
const breadcrumbModule = $('breadcrumb-module');
const breadcrumbTitle = $('breadcrumb-title');
const topbarChip = $('topbar-chip');
const pageHeading = $('page-heading');
const pageIntro = $('page-intro');

/* Sidebar + mobile drawer */
let currentModuleId = 1;

function setNav(open) {
  app.classList.toggle('nav-open', open);
  $('scrim').hidden = !open;
  $('menu-btn').setAttribute('aria-expanded', String(open));
}

const sidebar = createSidebar({
  modules: MODULES,
  currentModuleId: 1,
  onNavigate: (m) => {
    selectModule(m.id);
    setNav(false);
  },
});
$('sidebar').append(...sidebar);
$('menu-btn').addEventListener('click', () => setNav(!app.classList.contains('nav-open')));
$('scrim').addEventListener('click', () => setNav(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && app.classList.contains('nav-open')) setNav(false); });

/* Workspace components */
const status = createStatusPanel({ stages: PIPELINE, idle: IDLE_STATUS });
const resultsM1 = createResultTabs({ tabs: MODULE_1_TABS, label: 'Front end results' });
const resultsM2 = createResultTabs({ tabs: MODULE_2_TABS, label: 'Intermediate representations' });
const editor = createCodeEditor({ value: EXAMPLE_PROGRAM });

let analyzeBtn;
let activeRun = null; // AbortController of the in-flight analysis, if any
let lastAnalysisResult = null;

function setBusy(busy) {
  analyzeBtn.disabled = busy;
  analyzeBtn.textContent = busy ? 'Analyzing…' : 'Analyze';
  app.toggleAttribute('aria-busy', busy);
}

function cancelRun() {
  activeRun?.abort();
  activeRun = null;
  setBusy(false);
}

function resetOutput() {
  cancelRun();
  lastAnalysisResult = null;
  resultsM1.reset();
  resultsM1.select('tokens');
  resultsM2.reset();
  resultsM2.select('tac');
  module3Content.textContent = 'Module 3A results will appear here after analysis.';
  module3Notice.textContent = 'Analyze a program in Module 1 to generate TAC, then open Module 3 to inspect dependencies, basic blocks and the control-flow graph.';
  module4Content.textContent = 'Analyze a valid program in Module 1 to enable AIRSA evaluation.';
  status.resetStages();
  status.setStatus(IDLE_STATUS);
  updateModule2Notice();
}

/** Render a finished analysis result into the tabs and status panel. */
function showAnalysisResult(source, result, elapsedMs) {
  lastAnalysisResult = result;
  const { tokens = [], ast = null, diagnostics = [], summary = {} } = result;

  const lexErrors = result.lexerErrors || [];
  const synErrors = result.syntaxErrors || [];
  const semErrors = result.semanticErrors || [];
  const allErrors = diagnostics.filter((d) => d.severity !== 'warning');
  const allWarnings = diagnostics.filter((d) => d.severity === 'warning');

  // ===================== MODULE 1 VIEWS =====================

  // 1. Tokens Tab
  const lexResultWrapper = {
    tokens,
    errors: lexErrors,
    summary: result.lexerSummary || {
      tokenCount: tokens.length,
      lineCount: summary.lineCount || 1,
      tokensByType: summary.tokensByType || {},
    },
  };
  resultsM1.setContent('tokens', createTokensView({
    result: lexResultWrapper,
    onViewDiagnostics: () => resultsM1.select('diagnostics', { focus: true }),
  }));
  resultsM1.setBadge('tokens', String(tokens.length));

  // 2. Syntax Tree Tab
  if (ast) {
    resultsM1.setContent('syntax-tree', createSyntaxTreeView({
      ast,
      summary,
      onSelectNode: (loc) => editor.goTo(loc),
    }));
    resultsM1.setBadge('syntax-tree', `${summary.nodeCount || 1}`);
  } else {
    resultsM1.setContent('syntax-tree', null);
    resultsM1.setBadge('syntax-tree', '');
  }

  // 3. Diagnostics Tab
  resultsM1.setContent('diagnostics', diagnostics.length
    ? createDiagnosticsView({ errors: diagnostics, source, onSelect: (e) => editor.goTo(e) })
    : createNoErrorsView());

  const diagTone = allErrors.length ? 'error' : (allWarnings.length ? 'warning' : 'ok');
  resultsM1.setBadge('diagnostics', String(diagnostics.length), diagTone);

  // ===================== MODULE 2 VIEWS =====================

  const tac = result.tac || null;
  const quads = result.quadruples || null;
  const triples = result.triples || null;
  const indirectTriples = result.indirectTriples || null;

  // 4. Three-Address Code Tab (Module 2A)
  if (tac) {
    resultsM2.setContent('tac', createTacView({
      tac,
      onViewDiagnostics: () => selectModule(1, 'diagnostics'),
    }));
    resultsM2.setBadge('tac', tac.skipped ? '' : String(tac.summary.instructionCount), tac.errors.length ? 'error' : undefined);
  } else {
    resultsM2.setContent('tac', null);
    resultsM2.setBadge('tac', '');
  }

  // 5. Quadruples Tab (Module 2B)
  if (quads) {
    resultsM2.setContent('quadruples', createQuadrupleView({
      quads,
      tac,
      onViewDiagnostics: () => selectModule(1, 'diagnostics'),
      onViewTac: () => resultsM2.select('tac', { focus: true }),
    }));
    resultsM2.setBadge('quadruples', quads.skipped ? '' : String(quads.summary.quadrupleCount), quads.errors.length ? 'error' : undefined);
  } else {
    resultsM2.setContent('quadruples', null);
    resultsM2.setBadge('quadruples', '');
  }

  // 6. Triples Tab (Module 2C)
  if (triples) {
    resultsM2.setContent('triples', createTripleView({
      triples,
      tac,
      onViewDiagnostics: () => selectModule(1, 'diagnostics'),
      onViewTac: () => resultsM2.select('tac', { focus: true }),
    }));
    resultsM2.setBadge('triples', triples.skipped ? '' : String(triples.summary.tripleCount), triples.errors.length ? 'error' : undefined);
  } else {
    resultsM2.setContent('triples', null);
    resultsM2.setBadge('triples', '');
  }

  // 7. Indirect Triples Tab (Module 2C)
  if (indirectTriples) {
    resultsM2.setContent('indirect-triples', createIndirectTripleView({
      indirectTriples,
      triples,
      onViewDiagnostics: () => selectModule(1, 'diagnostics'),
      onViewTriples: () => resultsM2.select('triples', { focus: true }),
    }));
    resultsM2.setBadge('indirect-triples', indirectTriples.skipped ? '' : String(indirectTriples.summary.pointerCount), indirectTriples.errors.length ? 'error' : undefined);
  } else {
    resultsM2.setContent('indirect-triples', null);
    resultsM2.setBadge('indirect-triples', '');
  }

  // 8. Module 2D: synchronized comparison uses the exact output objects from this analysis.
  if (tac && quads && triples && indirectTriples) {
    resultsM2.setContent('comparison', createIrComparisonView({
      ast, tac, quadruples: quads, triples, indirectTriples,
    }));
    resultsM2.setBadge('comparison', '2D');
  } else {
    resultsM2.setContent('comparison', null);
    resultsM2.setBadge('comparison', '');
  }

  // Module 3A consumes the exact TAC object above; no source re-parse and no IR mutation.
  if (tac && !tac.skipped && tac.success) {
    module3Content.replaceChildren(createModule3View({ tac }));
    if (result.quadruples?.success && result.triples?.success && result.indirectTriples?.success) {
      module4Content.replaceChildren(createAIRSAView(result));
      module4Notice.textContent = `AIRSA is running on the actual output of Modules 1–3: ${plural(tac.instructions.length, 'TAC instruction')}, three representations, and the Module 3 dependency/block analysis of the same program.`;
    } else {
      module4Content.textContent = 'AIRSA requires successful Quadruples, Triples and Indirect Triples generation.';
    }
    module3Notice.textContent = `Structural analysis generated from ${plural(tac.instructions.length, 'TAC instruction')} in the latest analysis.`;
  } else {
    module3Content.textContent = 'Module 3A requires successfully generated TAC. Fix source diagnostics and analyze again.';
    module3Notice.textContent = 'No valid TAC is available for structural analysis.';
  }

  // 9. Update Pipeline Stage Indicators
  status.setStage('source', 'done');
  status.setStage('lexer', lexErrors.length ? 'error' : 'done');
  status.setStage('parser', (synErrors.length || semErrors.length) ? 'error' : 'done');
  status.setStage('diagnostics', allErrors.length ? 'error' : 'done');
  status.setStage('tac', !tac || tac.skipped ? 'pending' : (tac.success ? 'done' : 'error'));
  status.setStage('quadruples', !quads || quads.skipped ? 'pending' : (quads.success ? 'done' : 'error'));
  status.setStage('triples', !triples || triples.skipped ? 'pending' : (triples.success ? 'done' : 'error'));
  status.setStage('indirect-triples', !indirectTriples || indirectTriples.skipped ? 'pending' : (indirectTriples.success ? 'done' : 'error'));

  const timing = `${elapsedMs ?? result.meta?.elapsedMs ?? 0} ms`;

  // 9. Update Status Summary and Tab Selection
  if (allErrors.length > 0) {
    resultsM1.select('diagnostics');
    const errSummary = [];
    if (lexErrors.length) errSummary.push(`${lexErrors.length} lexical`);
    if (synErrors.length) errSummary.push(`${synErrors.length} syntax`);
    if (semErrors.length) errSummary.push(`${semErrors.length} semantic`);

    status.setStatus({
      state: 'error',
      title: `Analysis found ${plural(allErrors.length, 'error')} (${errSummary.join(', ')})`,
      message: `${plural(tokens.length, 'token')} recognized. Check Diagnostics for exact line/column positions. Fix them in the editor and re-analyze.`,
    });
  } else if (!tokens.length) {
    resultsM1.select('tokens');
    status.setStatus({
      state: 'info',
      title: 'Analysis complete: no tokens',
      message: 'The source contains only whitespace or comments.',
    });
  } else {
    resultsM1.select(tokens.length ? 'tokens' : 'syntax-tree');
    const warnSuffix = allWarnings.length ? ` with ${plural(allWarnings.length, 'warning')}` : '';
    status.setStatus({
      state: allWarnings.length ? 'warning' : 'success',
      title: `Analysis complete${warnSuffix}`,
      message: `${plural(tokens.length, 'token')} parsed into ${plural(summary.nodeCount, 'AST node')} across ${plural(summary.statementCount, 'statement')}. Generated TAC, Quadruples, Triples and Indirect Triples are accessible in Module 2 (${timing}).`,
    });
  }

  updateModule2Notice();

  // Custom events for integration and test hooks
  document.dispatchEvent(new CustomEvent('irstudio:lexed', { detail: { source, result: lexResultWrapper } }));
  document.dispatchEvent(new CustomEvent('irstudio:parsed', { detail: { source, result } }));
  if (tac) document.dispatchEvent(new CustomEvent('irstudio:tac', { detail: { source, tac } }));
  if (quads) document.dispatchEvent(new CustomEvent('irstudio:quadruples', { detail: { source, quadruples: quads } }));
  if (triples) document.dispatchEvent(new CustomEvent('irstudio:triples', { detail: { source, triples } }));
  if (indirectTriples) document.dispatchEvent(new CustomEvent('irstudio:indirectTriples', { detail: { source, indirectTriples } }));
}

async function analyze() {
  const source = editor.getValue();
  cancelRun();
  resultsM1.reset();
  resultsM1.select('tokens');
  resultsM2.reset();
  resultsM2.select('tac');
  module3Content.textContent = 'Module 3A results will appear here after analysis.';
  module3Notice.textContent = 'Analyze a program in Module 1 to generate TAC, then open Module 3 to inspect dependencies, basic blocks and the control-flow graph.';
  module4Content.textContent = 'Analyze a valid program in Module 1 to enable AIRSA evaluation.';
  status.resetStages();

  if (!source.trim()) {
    status.setStatus({ state: 'warning', title: 'Nothing to analyze', message: 'Type some source code or load the example, then press Analyze.' });
    editor.focus();
    return;
  }

  document.dispatchEvent(new CustomEvent('irstudio:analyze', { detail: { source } }));
  const controller = new AbortController();
  activeRun = controller;
  setBusy(true);
  status.setStage('source', 'done');
  status.setStage('lexer', 'running');
  status.setStage('parser', 'running');
  status.setStage('tac', 'running');
  status.setStage('quadruples', 'running');
  status.setStage('triples', 'running');
  status.setStage('indirect-triples', 'running');
  status.setStatus({
    state: 'running',
    title: 'Analyzing source code…',
    message: `Tokenizing, parsing, and generating TAC, Quadruples, Triples and Indirect Triples for ${plural(source.split('\n').length, 'line')}.`,
  });

  const started = performance.now();
  try {
    const [result] = await Promise.all([
      runSyntaxAnalysis(source, { signal: controller.signal }),
      sleep(MIN_RUNNING_MS),
    ]);
    if (controller.signal.aborted) return;
    showAnalysisResult(source, result, Math.round(performance.now() - started));
  } catch (err) {
    if (err.name === 'AbortError' || controller.signal.aborted) return;
    status.setStage('lexer', 'error');
    status.setStage('parser', 'error');
    status.setStage('tac', 'error');
    status.setStage('quadruples', 'error');
    status.setStage('triples', 'error');
    status.setStage('indirect-triples', 'error');
    status.setStatus({ state: 'error', title: 'Analysis could not run', message: err.message });
  } finally {
    if (activeRun === controller) { activeRun = null; setBusy(false); }
  }
}

analyzeBtn = createButton({ label: 'Analyze', variant: 'primary', id: 'analyze-btn', onClick: analyze });

// Module 1 Cards
const editorCard = createCard({
  id: 'editor-card',
  area: 'editor',
  title: 'Source Code',
  subtitle: 'C-like program editor',
  actions: [
    createButton({ label: 'Load Example', onClick: () => { editor.setValue(EXAMPLE_PROGRAM); resetOutput(); } }),
    createButton({ label: 'Clear', onClick: () => { editor.clear(); resetOutput(); editor.focus(); } }),
    analyzeBtn,
  ],
  children: [editor.element],
});

const resultsCardM1 = createCard({
  id: 'results-card-m1',
  area: 'results',
  title: 'Front End Results',
  subtitle: 'Tokens, Interactive Syntax Tree & Diagnostics',
  actions: [
    createButton({
      label: 'View IR in Module 2 →',
      variant: 'secondary',
      onClick: () => selectModule(2),
    }),
  ],
  children: [resultsM1.element],
});

const statusCard = createCard({
  id: 'status-card',
  area: 'status',
  title: 'Processing Status',
  children: [status.element],
});

// Module 2 Cards
const irNavNoticeText = el('span', { text: 'Analyze a program in Module 1 to populate intermediate representations.' });
const irNavNotice = el('div', { class: 'notice notice--info', style: 'display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 0;' },
  irNavNoticeText,
  createButton({
    label: '← Back to Module 1 (Editor & Front End)',
    variant: 'secondary',
    onClick: () => selectModule(1),
  }));

function updateModule2Notice() {
  if (lastAnalysisResult?.tac && !lastAnalysisResult.tac.skipped) {
    const sTac = lastAnalysisResult.tac.summary.instructionCount;
    const sQuad = lastAnalysisResult.quadruples?.summary?.quadrupleCount ?? 0;
    const sTrip = lastAnalysisResult.triples?.summary?.tripleCount ?? 0;
    const sPtr = lastAnalysisResult.indirectTriples?.summary?.pointerCount ?? 0;
    irNavNoticeText.textContent = `Generated from Module 1: ${plural(sTac, 'TAC instruction')} · ${plural(sQuad, 'quadruple')} · ${plural(sTrip, 'triple')} · ${plural(sPtr, 'indirect triple pointer')}. All data is shared live.`;
  } else {
    irNavNoticeText.textContent = 'No intermediate code generated yet. Write or load a program in Module 1 and press Analyze.';
  }
}

const irNavCard = createCard({
  id: 'ir-nav-card',
  area: 'ir-header',
  title: 'Intermediate Code Generator',
  subtitle: 'Stage 2A (TAC) · Stage 2B (Quadruples) · Stage 2C (Triples & Indirect Triples)',
  children: [irNavNotice],
});

const resultsCardM2 = createCard({
  id: 'results-card-m2',
  area: 'ir-results',
  title: 'Intermediate Representations',
  subtitle: 'TAC, Quadruple, Triple and Indirect Triple views',
  children: [resultsM2.element],
});

// Module 3A: structural analysis of the exact TAC object generated by Module 2.
const module3Notice = el('div', { class: 'notice notice--info', text: 'Analyze a program in Module 1 to generate TAC, then open Module 3 to inspect dependencies, basic blocks and the control-flow graph.' });
const module3Content = el('div', { class: 'm3-placeholder', text: 'Module 3A results will appear here after analysis.' });
const resultsCardM3 = createCard({
  id: 'results-card-m3',
  area: 'module-3-results',
  title: 'Module 3A · Instruction and Control-Flow Analysis',
  subtitle: 'Instruction dependencies · Basic blocks · Control-flow graph',
  children: [module3Notice, module3Content],
});

// Module 4: AIRSA research decision prototype.
const module4Notice = el('div', { class: 'notice notice--info', text: 'AIRSA requires a successful analysis result from Modules 1 and 2.' });
const module4Content = el('div', { class: 'm3-placeholder', text: 'Analyze a valid program in Module 1 to enable AIRSA evaluation.' });
const resultsCardM4 = createCard({
  id: 'results-card-m4',
  area: 'module-4-results',
  title: 'Module 4 · AIRSA Research',
  subtitle: '4A Cost analysis · 4B Decision engine · 4C Transition & validation · 4D Experiments',
  children: [module4Notice, module4Content],
});

// Initially show Module 1, hide Module 2
irNavCard.hidden = true;
resultsCardM2.hidden = true;
resultsCardM3.hidden = true;
resultsCardM4.hidden = true;

$('workspace').append(editorCard, resultsCardM1, statusCard, irNavCard, resultsCardM2, resultsCardM3, resultsCardM4);

/** Switch between Module 1 and Module 2 cleanly without page reloads. */
function selectModule(id, tabToFocus) {
  currentModuleId = id;
  sidebar.setActive(id);
  window.location.hash = `#module-${id}`;

  const isM1 = id === 1;
  const isM2 = id === 2;
  const isM3 = id === 3;
  const isM4 = id === 4;
  editorCard.hidden = !isM1;
  resultsCardM1.hidden = !isM1;
  statusCard.hidden = !isM1;
  irNavCard.hidden = !isM2;
  resultsCardM2.hidden = !isM2;
  resultsCardM3.hidden = !isM3;
  resultsCardM4.hidden = !isM4;

  if (isM1) {
    breadcrumbModule.textContent = 'Module 1';
    breadcrumbTitle.textContent = 'Source Code Processing';
    topbarChip.textContent = 'Stage 1 · Source & AST';
    pageHeading.textContent = 'Source Code Processing';
    pageIntro.textContent = 'Write or load a C-like program, then press Analyze to run lexical, syntax and semantic analysis, inspect tokens, and explore the interactive Abstract Syntax Tree (AST). Generated intermediate representations are accessible in Module 2.';
    if (tabToFocus) resultsM1.select(tabToFocus, { focus: true });
  } else if (isM2) {
    breadcrumbModule.textContent = 'Module 2';
    breadcrumbTitle.textContent = 'Intermediate Representation Generation';
    topbarChip.textContent = 'Stage 2 · Intermediate Representations';
    pageHeading.textContent = 'Intermediate Representation Generation';
    pageIntro.textContent = 'Inspect intermediate representations generated from Module 1: Three-address code, Quadruples, Triples and Indirect Triples. Data is shared directly without reprocessing.';
    updateModule2Notice();
    if (tabToFocus) resultsM2.select(tabToFocus, { focus: true });
  } else if (isM3) {
    breadcrumbModule.textContent = 'Module 3';
    breadcrumbTitle.textContent = 'IR Analysis and Control Flow';
    topbarChip.textContent = 'Stage 3A–3B · IR Analysis & Optimization';
    pageHeading.textContent = 'IR Analysis and Control Flow';
    pageIntro.textContent = 'Explore data dependencies, compiler basic blocks, the control-flow graph and constant optimization.';
  } else {
    breadcrumbModule.textContent = 'Module 4';
    breadcrumbTitle.textContent = 'AIRSA Research';
    topbarChip.textContent = 'Stage 4A–4D · AIRSA v1.0';
    pageHeading.textContent = 'AIRSA Research';
    pageIntro.textContent = 'Measure Quadruples, Triples and Indirect Triples built from your program, let AIRSA decide whether to convert (including conversion overhead), validate the actual conversion, and compare AIRSA with fixed representations experimentally.';
  }
}

// Support direct hash navigation (e.g. #module-2)
if (window.location.hash === '#module-4') {
  selectModule(4);
} else if (window.location.hash === '#module-3') {
  selectModule(3);
} else if (window.location.hash === '#module-2') {
  selectModule(2);
} else {
  selectModule(1);
}
window.addEventListener('hashchange', () => {
  const targetId = window.location.hash === '#module-4' ? 4 : (window.location.hash === '#module-3' ? 3 : (window.location.hash === '#module-2' ? 2 : 1));
  if (targetId !== currentModuleId) selectModule(targetId);
});
