import { el } from '../utils/dom.js';

/** Multi-line monospaced editor with a synchronized line-number gutter. */
export function createCodeEditor({ value = '', label = 'Source code editor', onChange } = {}) {
  const lines = el('div', { class: 'editor__lines' });
  const gutter = el('div', { class: 'editor__gutter', 'aria-hidden': 'true' }, lines);
  const input = el('textarea', {
    class: 'editor__input', wrap: 'off', spellcheck: 'false', autocomplete: 'off',
    autocapitalize: 'off', autocorrect: 'off', 'aria-label': label,
  });
  const position = el('span');
  const stats = el('span');
  const hint = el('span', { class: 'spacer', text: 'Tab inserts spaces · Esc then Tab leaves the editor' });
  const element = el('div', { class: 'editor-wrap' },
    el('div', { class: 'editor' }, gutter, input),
    el('div', { class: 'editor-footer' }, position, stats, hint));

  let renderedLines = 0;
  let releaseTab = false;

  function render() {
    const text = input.value;
    const count = text.split('\n').length;
    if (count !== renderedLines) {
      lines.textContent = Array.from({ length: count }, (_, i) => i + 1).join('\n');
      renderedLines = count;
    }
    const caret = input.selectionStart;
    const before = text.slice(0, caret);
    position.textContent = `Ln ${before.split('\n').length}, Col ${caret - before.lastIndexOf('\n')}`;
    stats.textContent = `${count} ${count === 1 ? 'line' : 'lines'} · ${text.length} characters`;
    gutter.scrollTop = input.scrollTop;
  }

  function insertText(text) {
    if (!document.execCommand('insertText', false, text)) { // keeps native undo where supported
      input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
      input.dispatchEvent(new Event('input'));
    }
  }

  input.addEventListener('input', () => { render(); onChange?.(input.value); });
  input.addEventListener('scroll', () => { gutter.scrollTop = input.scrollTop; });
  for (const evt of ['keyup', 'click', 'focus']) input.addEventListener(evt, render);
  input.addEventListener('blur', () => { releaseTab = false; });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { releaseTab = true; return; }
    if (e.key === 'Tab' && !releaseTab && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      insertText('    ');
    } else if (e.key !== 'Tab' && e.key !== 'Shift') {
      releaseTab = false;
    }
  });

  /** Select and reveal a range: 1-based line/column (code points), length in UTF-16 units. */
  function goTo({ line, column, length = 1 }) {
    const text = input.value;
    let start = 0;
    for (let l = 1; l < line; l++) {
      const nl = text.indexOf('\n', start);
      if (nl === -1) { start = text.length; break; }
      start = nl + 1;
    }
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    const from = Math.min(start + Array.from(text.slice(start, end)).slice(0, Math.max(0, column - 1)).join('').length, end);
    const to = Math.min(from + Math.max(1, length), end);

    input.focus();
    input.setSelectionRange(from, to);
    const style = getComputedStyle(input);
    const lineHeight = parseFloat(style.lineHeight) || 22;
    const charWidth = (parseFloat(style.fontSize) || 14) * 0.6;
    const top = (line - 1) * lineHeight;
    if (top < input.scrollTop || top + lineHeight > input.scrollTop + input.clientHeight) {
      input.scrollTop = Math.max(0, top - input.clientHeight / 2);
    }
    const x = (column - 1) * charWidth;
    if (x < input.scrollLeft || x > input.scrollLeft + input.clientWidth - 60) {
      input.scrollLeft = Math.max(0, x - input.clientWidth / 2);
    }
    render();
  }

  input.value = value;
  render();

  return {
    element,
    getValue: () => input.value,
    setValue(next) { input.value = next; input.scrollTop = 0; render(); onChange?.(next); },
    clear() { this.setValue(''); },
    focus: () => input.focus(),
    goTo,
  };
}
