/** Dependency-free SVG charts for Module 4 (grouped bars, stacked bars, lines). */
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
};
export const PALETTE = ['#4f46e5', '#0891b2', '#d97706', '#059669', '#db2777'];
const fmtNum = (v) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : Number.isInteger(v) ? String(v) : v.toFixed(2));

function frame(width, height, title, label) {
  const root = svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': label || title, class: 'a4-chart' });
  root.append(svg('title', {}, label || title));
  if (title) root.append(svg('text', { x: 12, y: 18, class: 'a4-chart__title' }, title));
  return root;
}

function legend(root, items, x, y) {
  let cx = x;
  items.forEach((it, i) => {
    root.append(svg('rect', { x: cx, y: y - 9, width: 11, height: 11, rx: 2, fill: PALETTE[i % PALETTE.length] }));
    const t = svg('text', { x: cx + 16, y, class: 'a4-chart__legend' }, it);
    root.append(t);
    cx += 24 + it.length * 6.4;
  });
}

/** groups: [{label, values:[n,...]}], series: [name,...] */
export function groupedBarChart({ title, groups, series, yLabel = '', width = 760, height = 300 }) {
  const root = frame(width, height, title);
  const m = { l: 52, r: 14, t: 52, b: 62 };
  const w = width - m.l - m.r, h = height - m.t - m.b;
  const max = Math.max(1e-9, ...groups.flatMap((g) => g.values.map((v) => v ?? 0)));
  legend(root, series, m.l, 38);
  for (let i = 0; i <= 4; i += 1) {
    const y = m.t + h - (h * i) / 4;
    root.append(svg('line', { x1: m.l, x2: width - m.r, y1: y, y2: y, class: 'a4-chart__grid' }));
    root.append(svg('text', { x: m.l - 6, y: y + 4, 'text-anchor': 'end', class: 'a4-chart__tick' }, fmtNum((max * i) / 4)));
  }
  if (yLabel) root.append(svg('text', { x: 12, y: m.t - 8, class: 'a4-chart__tick' }, yLabel));
  const gw = w / groups.length;
  const bw = Math.min(26, (gw - 10) / series.length);
  groups.forEach((g, gi) => {
    const x0 = m.l + gi * gw + (gw - bw * series.length) / 2;
    g.values.forEach((v, si) => {
      const bh = ((v ?? 0) / max) * h;
      const r = svg('rect', { x: x0 + si * bw, y: m.t + h - bh, width: bw - 2, height: Math.max(0, bh), rx: 2, fill: PALETTE[si % PALETTE.length] });
      r.append(svg('title', {}, `${g.label} · ${series[si]}: ${v}`));
      root.append(r);
    });
    const lab = g.label.length > 16 ? `${g.label.slice(0, 15)}…` : g.label;
    root.append(svg('text', { x: m.l + gi * gw + gw / 2, y: height - m.b + 16, 'text-anchor': 'middle', class: 'a4-chart__tick' }, lab));
  });
  return root;
}

/** rows: [{label, parts:[{name,value}]}] — horizontal stacked bars (cost contributions). */
export function stackedBarChart({ title, rows, partNames, width = 760, rowH = 34 }) {
  const height = 64 + rows.length * rowH;
  const root = frame(width, height, title);
  const m = { l: 130, r: 70, t: 52 };
  const w = width - m.l - m.r;
  const max = Math.max(1e-9, ...rows.map((r) => r.parts.reduce((s, p) => s + p.value, 0)));
  legend(root, partNames, m.l, 38);
  rows.forEach((row, i) => {
    const y = m.t + i * rowH;
    root.append(svg('text', { x: m.l - 8, y: y + 17, 'text-anchor': 'end', class: 'a4-chart__tick a4-chart__rowlabel' }, row.label));
    let x = m.l;
    row.parts.forEach((p, pi) => {
      const bw = (p.value / max) * w;
      const r = svg('rect', { x, y, width: Math.max(0, bw), height: rowH - 10, fill: PALETTE[pi % PALETTE.length] });
      r.append(svg('title', {}, `${row.label} · ${p.name}: ${p.value.toFixed(3)}`));
      root.append(r); x += bw;
    });
    root.append(svg('text', { x: x + 6, y: y + 17, class: 'a4-chart__tick' }, row.parts.reduce((s, p) => s + p.value, 0).toFixed(3)));
  });
  return root;
}

/** series: [{name, points:[{x,y}]}] */
export function lineChart({ title, series, xLabel = '', yLabel = '', width = 760, height = 300 }) {
  const root = frame(width, height, title);
  const m = { l: 56, r: 16, t: 52, b: 46 };
  const w = width - m.l - m.r, h = height - m.t - m.b;
  const xs = series.flatMap((s) => s.points.map((p) => p.x)), ys = series.flatMap((s) => s.points.map((p) => p.y));
  const xMin = Math.min(...xs), xMax = Math.max(...xs), yMax = Math.max(1e-9, ...ys);
  const X = (x) => m.l + (xMax === xMin ? w / 2 : ((x - xMin) / (xMax - xMin)) * w);
  const Y = (y) => m.t + h - (y / yMax) * h;
  legend(root, series.map((s) => s.name), m.l, 38);
  for (let i = 0; i <= 4; i += 1) {
    const y = m.t + h - (h * i) / 4;
    root.append(svg('line', { x1: m.l, x2: width - m.r, y1: y, y2: y, class: 'a4-chart__grid' }));
    root.append(svg('text', { x: m.l - 6, y: y + 4, 'text-anchor': 'end', class: 'a4-chart__tick' }, fmtNum((yMax * i) / 4)));
  }
  [...new Set(xs)].forEach((x) => root.append(svg('text', { x: X(x), y: height - m.b + 16, 'text-anchor': 'middle', class: 'a4-chart__tick' }, String(x))));
  if (xLabel) root.append(svg('text', { x: m.l + w / 2, y: height - 8, 'text-anchor': 'middle', class: 'a4-chart__tick' }, xLabel));
  if (yLabel) root.append(svg('text', { x: 12, y: m.t - 8, class: 'a4-chart__tick' }, yLabel));
  series.forEach((s, si) => {
    const color = PALETTE[si % PALETTE.length];
    root.append(svg('polyline', { points: s.points.map((p) => `${X(p.x)},${Y(p.y)}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 2.2, 'stroke-dasharray': s.dashed ? '5 4' : '' }));
    s.points.forEach((p) => { const c = svg('circle', { cx: X(p.x), cy: Y(p.y), r: 3.2, fill: color }); c.append(svg('title', {}, `${s.name} @ ${p.x}: ${p.y}`)); root.append(c); });
  });
  return root;
}
