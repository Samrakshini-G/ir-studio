import { el } from '../utils/dom.js';

const STAGE_TEXT = { pending: 'Pending', running: 'Running', done: 'Done', error: 'Failed' };

/**
 * Status summary + pipeline steps.
 * setStatus({ state: 'idle'|'running'|'info'|'success'|'warning'|'error', title, message })
 * setStage(id, 'pending'|'running'|'done'|'error')
 */
export function createStatusPanel({ stages, idle }) {
  const indicator = el('span', { class: 'status__indicator', 'aria-hidden': 'true' });
  const title = el('p', { class: 'status__title' });
  const message = el('p', { class: 'status__message' });
  const summary = el('div', { class: 'status__summary', role: 'status', 'aria-live': 'polite' }, indicator, el('div', {}, title, message));

  const stageEls = new Map(stages.map((s) => {
    const state = el('span', { class: 'pipeline__state', text: STAGE_TEXT.pending });
    const li = el('li', { class: 'pipeline__step', 'data-state': 'pending' }, el('span', { class: 'pipeline__name', text: s.label }), state);
    return [s.id, { li, state }];
  }));
  const pipeline = el('ol', { class: 'pipeline', 'aria-label': 'Processing stages' }, [...stageEls.values()].map((s) => s.li));

  function setStatus({ state, title: t, message: m }) {
    indicator.dataset.state = state;
    title.textContent = t;
    message.textContent = m;
    summary.setAttribute('aria-busy', String(state === 'running'));
  }
  function setStage(id, state) {
    const stage = stageEls.get(id);
    stage.li.dataset.state = state;
    stage.state.textContent = STAGE_TEXT[state];
  }
  function resetStages() { stages.forEach((s) => setStage(s.id, 'pending')); }

  setStatus({ state: 'idle', ...idle });
  return { element: el('div', {}, summary, pipeline), setStatus, setStage, resetStages };
}
