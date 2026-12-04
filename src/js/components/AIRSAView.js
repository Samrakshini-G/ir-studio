import { el } from '../utils/dom.js';
import { createResultTabs } from './ResultTabs.js';
import { groupedBarChart, stackedBarChart, lineChart } from './charts.js';
import {
  createSession, runDecision, transition, runWorkload, checkModule2Inputs, inputError, snapshotMetrics,
  WORKLOAD_PRESETS, OP_TYPES, expandWorkload, DEFAULT_CONFIG, DEFAULT_WEIGHTS, FACTOR_INFO, FACTOR_KEYS, COUNTER_KEYS, COUNTER_LABELS,
  TEST_CASES, GENERIC_PHASES, APPROACHES, analyzeSource, runCaseSuite, runScalability, weightSensitivity, calibrateWeights,
  REP_NAMES, totalOps, AIRSA_VERSION,
} from '../services/airsa/index.js';
import { analyzeModule3A } from '../services/module3Analysis.js';

const n0 = (n) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 0 });
const n2 = (n) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
const n3 = (n) => Number(n).toFixed(3);
const ms = (n) => (n < 0.01 ? '<0.01' : n2(n));
const KIND_ORDER = ['quadruples', 'triples', 'indirect'];

function table(headers, rows, { caption, className = '', highlight } = {}) {
  const head = el('thead', {}, el('tr', {}, headers.map((h) => el('th', { scope: 'col', text: h.label ?? h, title: h.title || '' }))));
  const body = el('tbody', {}, rows.map((r, i) => {
    const tr = el('tr', { class: highlight?.(i) ? 'a4-row--hl' : '' }, r.map((c, ci) => (ci === 0 ? el('th', { scope: 'row' }, c) : el('td', {}, c))));
    return tr;
  }));
  return el('div', { class: 'a4-table-wrap' }, el('table', { class: `data-table a4-table ${className}` }, caption ? el('caption', { text: caption }) : null, head, body));
}
const note = (text, tone = 'info') => el('div', { class: `notice notice--${tone}`, text });
const section = (title, ...kids) => el('section', { class: 'a4-section' }, el('h3', { text: title }), ...kids);
const badge = (ok, yes = 'Pass', no = 'Fail', skipped) => el('span', { class: `a4-pill a4-pill--${skipped ? 'skip' : ok ? 'ok' : 'bad'}`, text: skipped ? 'Not executed' : ok ? yes : no });

function validationList(validation) {
  return el('ul', { class: 'a4-checks' }, validation.checks.map((c) => el('li', {},
    badge(c.ok, 'Pass', 'Fail', c.status === 'skipped'),
    el('div', {}, el('b', { text: c.label }), el('span', { text: c.detail })))));
}

function instructionTable(store, caption, highlightIds = new Set()) {
  const rows = store.displayRows();
  return table([...store.displayColumns(), { label: 'orig. TAC #', title: 'Original TAC instruction identity carried through conversion and reordering' }],
    rows.map((r) => [...r.cells.map((c) => el('code', { text: c })), el('code', { text: String(r.id) })]), { caption, className: 'a4-ir-table', highlight: (i) => highlightIds.has(rows[i].id) });
}

export function createAIRSAView(result) {
  const root = el('section', { class: 'airsa-view a4' });
  const err = inputError(result);
  if (err) { root.append(note(err, 'warning')); return root; }

  const module3 = analyzeModule3A(result.tac);
  let state = null; // last 4A-4C run

  /* ------------------------------------------------------------- controls */
  const field = (label, control, help) => el('label', { class: 'a4-field' }, el('span', { text: label }), control, help ? el('small', { text: help }) : null);
  const selCurrent = el('select', { 'aria-label': 'Current representation' }, KIND_ORDER.map((k) => el('option', { value: k, text: REP_NAMES[k] })));
  const selPreset = el('select', { 'aria-label': 'Upcoming workload' }, [...Object.entries(WORKLOAD_PRESETS).map(([id, p]) => el('option', { value: id, text: p.label })), el('option', { value: 'custom', text: 'Custom operation counts' })]);
  const num = (value, min = 0, max, step = 1) => el('input', { type: 'number', value: String(value), min: String(min), max: max != null ? String(max) : null, step: String(step) });
  const customInputs = Object.fromEntries(Object.keys(OP_TYPES).map((k) => [k, num(1, 0, 40)]));
  const customBox = el('div', { class: 'a4-custom', hidden: true }, Object.entries(OP_TYPES).map(([k, v]) => field(`${v.label} ×`, customInputs[k])));
  const wIn = { storage: num(DEFAULT_WEIGHTS.storage, 0, 1, 0.01), references: num(DEFAULT_WEIGHTS.references, 0, 1, 0.01), dependencies: num(DEFAULT_WEIGHTS.dependencies, 0, 1, 0.01), reordering: num(DEFAULT_WEIGHTS.reordering, 0, 1, 0.01) };
  const thr = num(DEFAULT_CONFIG.threshold * 100, 0, 100, 0.5);
  const lam = num(DEFAULT_CONFIG.conversionWeight, 0, 10, 0.1);
  const runBtn = el('button', { type: 'button', class: 'btn btn--primary', text: 'Run AIRSA (4A–4C)' });
  const resetBtn = el('button', { type: 'button', class: 'btn', text: 'Reset settings' });

  selPreset.addEventListener('change', () => { customBox.hidden = selPreset.value !== 'custom'; });
  resetBtn.addEventListener('click', () => {
    Object.entries(wIn).forEach(([k, i]) => { i.value = String(DEFAULT_WEIGHTS[k]); });
    thr.value = String(DEFAULT_CONFIG.threshold * 100); lam.value = String(DEFAULT_CONFIG.conversionWeight);
    selPreset.value = 'mixed'; customBox.hidden = true; selCurrent.value = 'quadruples';
  });

  const controls = el('div', { class: 'a4-controls' },
    el('div', { class: 'a4-controls__row' },
      field('Current representation', selCurrent, 'The format the program is in now.'),
      field('Upcoming workload (evaluation horizon)', selPreset, 'AIRSA only considers these operations.')),
    customBox,
    el('details', { class: 'a4-adv' }, el('summary', { text: 'Cost-model settings (weights, threshold, conversion weight)' }),
      el('div', { class: 'a4-controls__row' },
        field('Storage weight ws', wIn.storage), field('Reference weight wr', wIn.references), field('Dependency weight wd', wIn.dependencies), field('Reordering weight wo', wIn.reordering),
        field('Improvement threshold (%)', thr, 'Minimum relative improvement to switch.'), field('Conversion weight λ', lam, 'Scales conversion overhead.')),
      el('p', { class: 'a4-small', text: 'Weights are normalised to sum to 1. Defaults come from the weight-calibration experiment in 4D (see the explanation there).' })),
    el('div', { class: 'a4-controls__actions' }, runBtn, resetBtn));

  const readConfig = () => {
    const weights = Object.fromEntries(Object.entries(wIn).map(([k, i]) => [k, Number(i.value)]));
    return { weights, threshold: Math.max(0, Number(thr.value) || 0) / 100, conversionWeight: Math.max(0, Number(lam.value) || 0) };
  };
  const readWorkload = () => {
    if (selPreset.value !== 'custom') return WORKLOAD_PRESETS[selPreset.value] || WORKLOAD_PRESETS.mixed;
    return { steps: Object.entries(customInputs).map(([op, i]) => ({ op, repeat: Number(i.value) })) };
  };

  /* ----------------------------------------------------------------- tabs */
  const tabs = createResultTabs({ label: 'AIRSA stages', tabs: [
    { id: 'm4-4a', label: '4A · IR Cost Analysis', emptyTitle: 'Run AIRSA', emptyText: 'Cost analysis of all three representations appears here.' },
    { id: 'm4-4b', label: '4B · Adaptive Decision Engine', emptyTitle: 'Run AIRSA', emptyText: 'The decision and its explanation appear here.' },
    { id: 'm4-4c', label: '4C · Transition & Validation', emptyTitle: 'Run AIRSA', emptyText: 'The performed conversion and its validation appear here.' },
    { id: 'm4-4d', label: '4D · Experimental Evaluation', emptyTitle: 'Experiments', emptyText: 'Experiment results appear here.' },
  ] });

  /* ------------------------------------------------------------------ 4A */
  function render4A(s) {
    const d = s.decision;
    const facts = el('div', { class: 'a4-facts' }, [
      ['TAC instructions', result.tac.instructions.length], ['Basic blocks (3A)', module3.basicBlocks.blocks.length], ['Dependency edges (3A)', module3.dependencies.edges.length],
      ['Constant rewrites (3B)', s.session.optimization.changedCount], ['Horizon', `${d.horizon} ops`],
    ].map(([k, v]) => el('span', {}, el('b', { text: String(v) }), ` ${k}`)));

    const defs = table(['Factor', 'Metric (unit)', 'How it is obtained'], FACTOR_KEYS.map((k) => [FACTOR_INFO[k].name, `${k} (${FACTOR_INFO[k].unit})`, FACTOR_INFO[k].measure])
      .concat([['Conversion', 'ops and ms', 'Counted + timed: the converter is actually executed from the current representation into each candidate.']]), { caption: 'The five cost factors' });

    const cols = ['Representation', 'S · serialized bytes', 'S · est. memory bytes', 'R · reference ops', 'D · dependency ops', 'O · reordering ops', 'Conversion ops', 'Conversion ms', 'Workload ms'];
    const rows = d.candidates.map((c) => c.error ? [c.name, { label: c.error.message }] : [
      c.name + (c.isCurrent ? ' (current)' : ''), n0(c.factors.S), n0(c.storage.estimatedMemoryBytes), n0(c.factors.R), n0(c.factors.D), n0(c.factors.O), n0(c.conversion.ops), ms(c.conversion.timeMs), ms(c.workloadMs)]);
    const raw = table(cols, rows.map((r) => r.map((x) => (typeof x === 'object' && x.label ? x.label : x))), { caption: 'Raw measurements (identical program, identical workload)', highlight: (i) => d.candidates[i].kind === s.session.kind });

    const norm = table(['Representation', ...FACTOR_KEYS.map((k) => `${k}′ × w = contribution`), 'C(R)', 'Conversion penalty', 'Switch cost'],
      d.candidates.filter((c) => !c.error).map((c) => [c.name, ...FACTOR_KEYS.map((k) => `${n3(c.normalized[k])} × ${n3(d.weights[FACTOR_INFO[k].weight])} = ${n3(c.contribution[k])}`), n3(c.baseScore), n3(c.conversionPenalty), n3(c.switchCost)]),
      { caption: 'Normalised factors (value ÷ maximum over candidates) and weighted cost', highlight: (i) => d.candidates.filter((c) => !c.error)[i].kind === d.selected });

    const chart = stackedBarChart({ title: 'Switch cost = weighted factor contributions + conversion penalty', partNames: ['Storage', 'References', 'Dependencies', 'Reordering', 'Conversion'],
      rows: d.candidates.filter((c) => !c.error).map((c) => ({ label: c.name, parts: [...FACTOR_KEYS.map((k) => ({ name: FACTOR_INFO[k].name, value: c.contribution[k] })), { name: 'Conversion', value: c.conversionPenalty }] })) });

    const bd = el('details', { class: 'a4-details' }, el('summary', { text: 'Primitive-operation breakdown per factor bucket' }),
      table(['Representation', 'Bucket', ...COUNTER_KEYS.map((k) => ({ label: k, title: COUNTER_LABELS[k] }))],
        d.candidates.filter((c) => !c.error).flatMap((c) => ['R', 'D', 'O'].map((b) => [c.name, b, ...COUNTER_KEYS.map((k) => n0(c.counters[b][k]))]))
          .concat(d.candidates.filter((c) => !c.error && c.conversion.ops).map((c) => [c.name, 'Conv', ...COUNTER_KEYS.map((k) => n0(c.conversion.counters[k]))]))),
      el('p', { class: 'a4-small', text: 'Unit cost model: each counted primitive operation costs 1. Counts are exact for the code that actually ran, not CPU cycles. Variable-name operands are read identically by all three formats and are not counted.' }));

    return el('div', { class: 'a4-stack' },
      note('Everything below was measured by executing the three representations built from your program in Modules 1–3. Serialized storage is an exact byte count of the representation payload; estimated memory uses an 8-byte-word model and is an estimate, not heap usage.'),
      facts, section('Measured cost factors', raw), section('Normalised, weighted cost', norm, chart), section('Metric definitions', defs), bd);
  }

  /* ------------------------------------------------------------------ 4B */
  function render4B(s) {
    const d = s.decision;
    const switched = d.action === 'switch';
    const card = el('div', { class: `airsa-decision ${switched ? 'airsa-decision--switch' : ''}` },
      el('span', { class: 'airsa-eyebrow', text: 'AIRSA decision' }),
      el('h3', { text: switched ? `Switch ${d.currentName} → ${d.selectedName}` : `Retain ${d.currentName}` }),
      el('p', { text: `Workload considered: ${d.workload}.` }));
    const checks = table(['Candidate', 'Expected benefit', 'Conversion overhead', 'Improvement', 'Benefit > overhead', `Improvement > ${n2(d.config.threshold * 100)}%`, 'Dwell satisfied', 'Eligible'],
      d.checks.map((x) => [x.name, n3(x.benefit), n3(x.overhead), `${n2(x.improvement * 100)}%`, ...['repaid', 'threshold', 'dwell'].map((k) => badge(x.conds[k], 'Yes', 'No')), badge(x.eligible, 'Yes', 'No')]),
      { caption: 'Switching rules (all must hold)' });
    const m2 = checkModule2Inputs(s.session);
    const inputs = table(['Module 2 representation', 'Validated against TAC', 'Failed checks'], m2.map((x) => [x.name, badge(x.valid, 'Valid', 'Invalid'), x.failed.join(', ') || '—']), { caption: 'Inputs received from Module 2 (validated before use)' });
    return el('div', { class: 'a4-stack' }, card,
      section('Why this decision', el('ol', { class: 'a4-reasons' }, d.reasons.map((r) => el('li', { text: r })))),
      section('Switching rules', checks), section('Inputs from previous modules', inputs),
      el('p', { class: 'a4-small', text: `Decision engine evaluation took ${ms(d.evaluationMs)} ms (each candidate was converted and the workload simulated on a copy). Conversion cost enters the decision as Conversion′ = λ·(wr+wd+wo)·convOps ÷ max(R+D+O); the measured conversion time is reported but not used in the decision, because operation counts are deterministic and timer values are not.` }));
  }

  /* ------------------------------------------------------------------ 4C */
  function render4C(s) {
    const t = s.transition;
    const kids = [];
    kids.push(note(t.message, t.performed ? 'success' : t.rolledBack ? 'error' : 'info'));
    if (t.errors?.length) kids.push(section('Conversion / validation errors', el('ul', { class: 'a4-errors' }, t.errors.map((e) => el('li', {}, el('code', { text: e.code }), ` ${e.message}`)))));
    if (t.conversion?.success) kids.push(el('div', { class: 'a4-facts' }, [['Conversion operations', n0(t.conversion.ops)], ['Conversion time', `${ms(t.conversion.timeMs)} ms`], ['Records', t.conversion.store.length]].map(([k, v]) => el('span', {}, el('b', { text: String(v) }), ` ${k}`))));
    if (t.validation) kids.push(section('Validation of the converted representation', validationList(t.validation)));
    else kids.push(el('p', { class: 'a4-small', text: 'No conversion was performed, so the current representation (already validated in 4B) is shown unchanged.' }));
    kids.push(section(`Active representation: ${REP_NAMES[s.session.kind]}`, instructionTable(s.session.store, `${REP_NAMES[s.session.kind]} after the decision`)));

    const out = el('div', { class: 'a4-apply' });
    const btn = el('button', { type: 'button', class: 'btn', text: `Run the workload on ${REP_NAMES[s.session.kind]} and validate` });
    btn.addEventListener('click', () => {
      const before = new Map(s.session.store.displayRows().map((r, i) => [r.id, i]));
      let run;
      try { run = runWorkload(s.session, s.ops); } catch (e) { out.replaceChildren(note(`Workload failed: ${e.message}`, 'error')); return; }
      const moved = new Set(s.session.store.displayRows().filter((r, i) => before.get(r.id) !== i).map((r) => r.id));
      out.replaceChildren(
        el('div', { class: 'a4-facts' }, [['Reference ops', totalOps(run.R)], ['Dependency ops', totalOps(run.D)], ['Reordering ops', totalOps(run.O)], ['Instructions repositioned', moved.size], ['Dependency violations', run.violations], ['Time', `${ms(run.totalMs)} ms`]].map(([k, v]) => el('span', {}, el('b', { text: String(v) }), ` ${k}`))),
        section('Validation after executing the workload', validationList(run.validation)),
        section('Updated instructions (repositioned rows highlighted)', instructionTable(s.session.store, `${REP_NAMES[s.session.kind]} after workload`, moved)));
      btn.disabled = true; btn.textContent = 'Workload executed on the live representation';
    });
    kids.push(section('Optional: execute the workload for real', el('p', { class: 'a4-small', text: 'Applies the workload (reordering, optimisation, analysis) to the active representation, then re-validates dependencies, control flow and program behaviour.' }), btn, out));
    return el('div', { class: 'a4-stack' }, kids);
  }

  /* ------------------------------------------------------------ run 4A-4C */
  function run() {
    runBtn.disabled = true;
    try {
      const session = createSession(result, { initial: selCurrent.value || 'quadruples', module3 });
      const cfg = readConfig();
      const ops = expandWorkload(readWorkload());
      const decision = runDecision(session, ops, cfg);
      const tr = transition(session, decision);
      state = { session, decision, transition: tr, ops };
      tabs.setContent('m4-4a', render4A(state)); tabs.setContent('m4-4b', render4B(state)); tabs.setContent('m4-4c', render4C(state));
      tabs.setBadge('m4-4b', decision.action === 'switch' ? 'switch' : 'retain', decision.action === 'switch' ? 'ok' : undefined);
      tabs.setBadge('m4-4c', tr.performed ? 'validated' : tr.rolledBack ? 'rolled back' : 'no change', tr.rolledBack ? 'error' : undefined);
    } catch (e) {
      const msg = note(`AIRSA could not run: ${e.message}`, 'error');
      ['m4-4a', 'm4-4b', 'm4-4c'].forEach((id) => tabs.setContent(id, msg.cloneNode(true)));
    } finally { runBtn.disabled = false; }
  }
  runBtn.addEventListener('click', run);

  /* ------------------------------------------------------------------ 4D */
  const programFor4D = { id: 'module1-program', title: 'Your Module 1 program', category: 'Current program', description: 'The program analysed in Module 1, with the generic phase script.', analysis: result, phases: GENERIC_PHASES };
  const selInitial = el('select', { 'aria-label': 'AIRSA starting representation' }, KIND_ORDER.map((k) => el('option', { value: k, text: REP_NAMES[k] })));
  const repsIn = num(3, 1, 9);
  const sizesIn = el('input', { type: 'text', value: '8, 16, 32, 64, 128', 'aria-label': 'Scalability sizes' });
  const chkScal = el('input', { type: 'checkbox', checked: true }), chkCal = el('input', { type: 'checkbox', checked: true });
  const runExp = el('button', { type: 'button', class: 'btn btn--primary', text: 'Run experiments' });
  const progress = el('p', { class: 'a4-small', 'aria-live': 'polite' });
  const expOut = el('div', { class: 'a4-stack' });

  const inventory = (() => {
    const rows = [...TEST_CASES, programFor4D].map((tc) => {
      const r = tc.analysis || analyzeSource(tc.source);
      const m3 = r.tac?.success ? analyzeModule3A(r.tac) : null;
      return [tc.category, tc.title, m3 ? r.tac.instructions.length : '—', m3 ? m3.basicBlocks.blocks.length : '—', m3 ? m3.dependencies.edges.length : '—', (tc.phases || GENERIC_PHASES).length];
    });
    return table(['Category', 'Program', 'TAC instr.', 'Basic blocks', 'Dep. edges', 'Phases'], rows, { caption: 'Test programs (analysed by the real Module 1–3 pipeline; every approach receives the same program and phase script)' });
  })();

  const METRICS = [['totalOps', 'Total operations (R+D+O+conversion)'], ['refOps', 'Reference-handling operations'], ['depOps', 'Dependency-management operations'], ['reorderOps', 'Instruction-reordering operations'], ['conversionOps', 'Conversion operations'], ['storageBytes', 'Final serialized storage (bytes)'], ['processingMs', 'Processing time (ms, median)']];

  function renderResults({ cases, scal, sens, cal }) {
    const kids = [];
    const ok = cases.filter((c) => !c.error);
    // ---- per-case tables
    const summary = [];
    for (const c of ok) {
      const a = c.approaches;
      kids.push(section(`${c.title}`, el('p', { class: 'a4-small', text: `${c.description} — ${c.meta.instructions} TAC instructions, ${c.meta.temporaries} temporaries, ${c.meta.basicBlocks} basic blocks, ${c.meta.dependencyEdges} dependency edges, ${c.phases.length} phases.` }),
        table(['Approach', 'Final repr.', 'Switches', 'Storage (B)', 'Reference ops', 'Dependency ops', 'Reordering ops', 'Conversion ops', 'Total ops', 'Time ms', 'Decision overhead ms', 'Correct'],
          APPROACHES.map((x) => { const r = a[x.id]; return [x.label, REP_NAMES[r.finalKind], r.switches, n0(r.storageBytes), n0(r.refOps), n0(r.depOps), n0(r.reorderOps), n0(r.conversionOps), n0(r.totalOps), ms(r.processingMs), x.id === 'airsa' ? ms(r.decisionMs) : '—', badge(r.correct, '✓', '✗')]; }),
          { highlight: (i) => APPROACHES[i].id === 'airsa' })));
      const fixed = APPROACHES.filter((x) => x.id !== 'airsa').map((x) => a[x.id].totalOps);
      summary.push({ title: c.title, airsa: a.airsa.totalOps, bestFixed: Math.min(...fixed), switches: a.airsa.switches });
    }
    // ---- chart with metric selector
    const sel = el('select', { 'aria-label': 'Chart metric' }, METRICS.map(([k, l]) => el('option', { value: k, text: l })));
    const chartHost = el('div', { class: 'a4-chart-host' });
    const drawBars = () => chartHost.replaceChildren(groupedBarChart({ title: (METRICS.find((m) => m[0] === sel.value) || METRICS[0])[1], groups: ok.map((c) => ({ label: c.category, values: APPROACHES.map((x) => c.approaches[x.id][sel.value || 'totalOps']) })), series: APPROACHES.map((x) => x.label) }));
    sel.addEventListener('change', drawBars); drawBars();
    kids.unshift(section('Comparison chart (all test programs)', field('Metric', sel), chartHost));

    // ---- data-derived summary (no claims beyond the numbers)
    const better = summary.filter((s) => s.airsa < s.bestFixed).length, equal = summary.filter((s) => s.airsa === s.bestFixed).length, worse = summary.filter((s) => s.airsa > s.bestFixed).length;
    const allCorrect = ok.every((c) => APPROACHES.every((x) => c.approaches[x.id].correct));
    kids.unshift(section('Summary of measurements', el('ul', { class: 'a4-reasons' },
      el('li', { text: `Total operations: AIRSA was lower than the best fixed representation in ${better} of ${ok.length} programs, equal in ${equal}, higher in ${worse}.` }),
      el('li', { text: `AIRSA switched representation ${summary.reduce((s, x) => s + x.switches, 0)} time(s) in total, starting from ${REP_NAMES[selInitial.value]}.` }),
      el('li', { text: allCorrect ? 'Correctness: every approach passed structural, dependency, control-flow and program-behaviour validation after every phase.' : 'Correctness: at least one approach FAILED validation — see the Correct column.' }),
      el('li', { text: 'Processing time is a wall-clock median of the executed workload and conversions; decision-engine overhead (simulating three candidates) is reported separately and is NOT included in processing time.' }),
      el('li', { text: 'These results describe these programs, this workload script and this machine only; they do not establish general superiority of any representation.' }))));

    // ---- scalability
    if (scal?.points.length) {
      const xs = scal.points.map((p) => p.instructions);
      kids.push(section('Scalability (same phase script, growing program size)',
        table(['TAC instr.', ...APPROACHES.flatMap((x) => [`${x.label} ops`, `${x.label} ms`])], scal.points.map((p) => [String(p.instructions), ...APPROACHES.flatMap((x) => [n0(p.approaches[x.id].totalOps), ms(p.approaches[x.id].processingMs)])])),
        lineChart({ title: 'Total operations vs program size', xLabel: 'TAC instructions', yLabel: 'operations', series: APPROACHES.map((x) => ({ name: x.label, points: scal.points.map((p, i) => ({ x: xs[i], y: p.approaches[x.id].totalOps })), dashed: x.id === 'airsa' })) }),
        lineChart({ title: 'Processing time vs program size', xLabel: 'TAC instructions', yLabel: 'ms (median)', series: APPROACHES.map((x) => ({ name: x.label, points: scal.points.map((p, i) => ({ x: xs[i], y: p.approaches[x.id].processingMs })), dashed: x.id === 'airsa' })) }),
        table(['Approach', 'Operation growth exponent', 'Time growth exponent'], APPROACHES.map((x) => [x.label, n2(scal.exponents[x.id].ops), n2(scal.exponents[x.id].time)]), { caption: 'Log–log slope vs instruction count (1.0 = linear). Time exponents are noisy at millisecond scale.' }),
        el('p', { class: 'a4-small', text: `Correctness at every size: ${scal.points.every((p) => APPROACHES.every((x) => p.approaches[x.id].correct)) ? 'all validations passed' : 'FAILURES present'}.` })));
    }
    // ---- sensitivity & calibration
    if (sens) kids.push(section('Weight sensitivity (286 weight vectors, step 0.1)',
      table(['Program', 'Decision = retain', 'Switch → Triples', 'Switch → Indirect'], sens.rows.map((r) => [r.title, `${n2(r.retainShare * 100)}%`, `${n2(r.switchShares.triples * 100)}%`, `${n2(r.switchShares.indirect * 100)}%`]), { caption: `Share of weight vectors leading to each decision (workload: ${WORKLOAD_PRESETS[sens.presetId].label}, current = Quadruples)` })));
    if (cal) {
      const fw = (w) => `ws ${n2(w.storage)} · wr ${n2(w.references)} · wd ${n2(w.dependencies)} · wo ${n2(w.reordering)}`;
      kids.push(section('Weight calibration against measured processing time',
        el('p', { class: 'a4-small', text: `${cal.decisiveCount} of ${cal.totalCount} (program size × workload) measurements had a single fastest representation (differences under ${cal.tolerance * 100}% treated as ties; median of ${cal.reps} runs). Each weight vector is scored by how often its cost model picks the measured-fastest representation.` }),
        table(['Weight vector', 'Agreement with measured fastest'], [...cal.top.map((t) => [fw(t.weights), `${n2(t.agreement * 100)}%`]), [`Uniform: ${fw(cal.uniform.weights)}`, `${n2(cal.uniform.agreement * 100)}%`], [`Current defaults: ${fw(DEFAULT_CONFIG.weights)}`, 'see README (derived from this experiment)']], { caption: 'Top vectors and baselines' }),
        el('p', { class: 'a4-small', text: 'Storage cannot affect processing time, so time-based calibration favours ws = 0. The defaults keep a 0.10 storage floor and split the remainder in the calibrated 3:3:4 ratio. Results depend on this machine and workload family — re-run to recalibrate.' })));
    }
    return kids;
  }

  runExp.addEventListener('click', async () => {
    runExp.disabled = true; expOut.replaceChildren();
    try {
      const reps = Math.max(1, Math.min(9, Number(repsIn.value) || 3));
      const sizes = sizesIn.value.split(/[ ,]+/).map(Number).filter((x) => x > 0 && x <= 512);
      const config = readConfig();
      const onProgress = (m) => { progress.textContent = m; };
      const cases = await runCaseSuite({ extra: programFor4D, reps, config, initial: selInitial.value || 'quadruples', onProgress });
      const scal = chkScal.checked && sizes.length ? await runScalability({ sizes, reps, config, initial: selInitial.value || 'quadruples', onProgress }) : null;
      const sens = await weightSensitivity({ config, onProgress });
      const cal = chkCal.checked ? await calibrateWeights({ onProgress }) : null;
      progress.textContent = 'Done.';
      expOut.replaceChildren(...renderResults({ cases, scal, sens, cal }));
      tabs.setBadge('m4-4d', 'done', 'ok');
    } catch (e) {
      progress.textContent = '';
      expOut.replaceChildren(note(`Experiments could not complete: ${e.message}`, 'error'));
    } finally { runExp.disabled = false; }
  });

  tabs.setContent('m4-4d', el('div', { class: 'a4-stack' },
    note('Compares Fixed Quadruples, Fixed Triples, Fixed Indirect Triples and AIRSA on identical programs and identical multi-phase workloads. Nothing is precomputed: pressing Run executes everything in your browser and reports what it measured. AIRSA starts each program in the representation you select (default Quadruples) and re-decides at every phase boundary using only the next phase as its horizon.'),
    section('Test suite', inventory),
    el('div', { class: 'a4-controls' }, el('div', { class: 'a4-controls__row' },
      field('AIRSA starting representation', selInitial), field('Timing repetitions (median)', repsIn), field('Scalability sizes (statements)', sizesIn),
      el('label', { class: 'a4-check' }, chkScal, el('span', { text: 'Scalability study' })), el('label', { class: 'a4-check' }, chkCal, el('span', { text: 'Weight calibration' }))),
      el('div', { class: 'a4-controls__actions' }, runExp), progress),
    expOut));
  void snapshotMetrics; void AIRSA_VERSION;

  root.append(
    el('div', { class: 'airsa-intro' }, el('h2', { text: 'AIRSA — Adaptive Intermediate Representation Selection Algorithm' }),
      el('p', { text: 'Module 4 continues the pipeline Source → Module 1 → Module 2 → Module 3 → AIRSA. It measures Quadruples, Triples and Indirect Triples built from your program, decides whether converting is worthwhile for an explicit upcoming workload, performs and validates the actual conversion, and compares AIRSA with fixed representations experimentally.' }),
      el('div', { class: 'airsa-caution', text: 'Research prototype: AIRSA’s benefit is an empirical question. Every number on these screens comes from executing the representations on your program; no superiority is assumed.' })),
    controls, tabs.element);

  if (result.tac.instructions.length <= 1500) run();
  else tabs.setContent('m4-4a', note('This program is large; press “Run AIRSA” to evaluate it.', 'info'));
  return root;
}
