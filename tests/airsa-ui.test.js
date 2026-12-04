import test from 'node:test';
import assert from 'node:assert/strict';
import './airsa-dom-stub.js';
import { analyze, PROGRAMS } from './airsa-helpers.js';
import { TEST_CASES } from '../src/js/services/airsa/testPrograms.js';

const { createAIRSAView } = await import('../src/js/components/AIRSAView.js');
const buttons = (v, label) => v.find((n) => n.tag === 'button' && n.textContent.startsWith(label));

test('Module 4 view renders 4A-4D from the real analysis result', () => {
  const t = createAIRSAView(analyze(PROGRAMS.temps)).textContent;
  for (const s of ['4A · IR Cost Analysis', '4B · Adaptive Decision Engine', '4C · Transition & Validation', '4D · Experimental Evaluation', 'Measured cost factors', 'Why this decision', 'Switching rules', 'Test suite']) assert.ok(t.includes(s), s);
});

test('view explains failed analysis instead of showing an empty screen', () => {
  assert.match(createAIRSAView({ tac: { instructions: [] } }).textContent, /AIRSA needs three-address code/);
});

test('a performed conversion is shown with its validation checks', async () => {
  const v = createAIRSAView(analyze(TEST_CASES.find((c) => c.id === 'complex-dependencies').source));
  const sels = v.find((n) => n.tag === 'select');
  sels[0].value = 'indirect'; sels[1].value = 'custom';
  const nums = v.find((n) => n.tag === 'input' && n.attrs.type === 'number');
  nums[0].value = '2'; nums[1].value = '4'; nums[2].value = '0'; nums[3].value = '0';
  await buttons(v, 'Run AIRSA')[0].click();
  const t = v.textContent;
  assert.match(t, /Converted Indirect Triples → Triples and validated/);
  assert.ok(t.includes('Validation of the converted representation') && t.includes('identical behaviour'));
});

test('workload can be executed on the live representation and re-validated from the UI', async () => {
  const v = createAIRSAView(analyze(TEST_CASES.find((c) => c.id === 'independent-instructions').source));
  await buttons(v, 'Run the workload on')[0].click();
  assert.ok(v.textContent.includes('Validation after executing the workload'));
  assert.ok(!/Fail/.test(v.find((n) => /a4-pill--bad/.test(n.className || '')).map((n) => n.textContent).join('')));
});

test('experiments run from the UI and report measured results', async () => {
  const v = createAIRSAView(analyze(PROGRAMS.arithmetic));
  const sizes = v.find((n) => n.tag === 'input' && n.attrs.type === 'text')[0]; sizes.value = '4, 8';
  const cal = v.find((n) => n.tag === 'input' && n.attrs.type === 'checkbox'); cal[1].checked = false;
  await buttons(v, 'Run experiments')[0].click();
  const t = v.textContent;
  for (const s of ['Summary of measurements', 'Scalability', 'Weight sensitivity', 'Your Module 1 program']) assert.ok(t.includes(s), s);
  assert.ok(!t.includes('Experiments could not complete'));
});
