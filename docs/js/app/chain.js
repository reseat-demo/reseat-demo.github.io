// Path lane: fixed left-to-right chain renderer (UI-DESIGN §5.3). No graph
// library and no force layout. Used by the Why drawer, the Holds tab and the
// console Path view.

import { h, s } from './dom.js';
import { seatLabel } from './format.js';

// Fixed lanes, left to right. Nodes are spaced by their own width plus a gap,
// so a 5-node kill chain fits in about 560 px (M-1).
const H = 88;
const CY = 38;
const GAP = 40;
const MAXCH = 15;
const SHAPE_HALF = { Fixture: 50, Seat: 12, Ticket: 38, Order: 44, Customer: 54, Section: 22, Hold: 48 };

// Relate path value ([node, rel, node, ...]) -> { nodes, edges }
export function fromRelatePath(path) {
  const nodes = [], edges = [];
  for (let i = 0; i < path.length; i++) {
    const x = path[i];
    if (x.kind === 'node') nodes.push(x);
    else {
      const prev = path[i - 1];
      edges.push({ type: x.type, forward: x.start_node === prev.id });
    }
  }
  return { nodes: nodes.map(toLaneNode), edges };
}

export function toLaneNode(n) {
  const label = n.labels?.[0] ?? 'Node';
  const p = n.properties || {};
  switch (label) {
    case 'Fixture': return { label, id: p.id, title: (p.name || p.id).replace(/\s*\(.*\)$/, '').toUpperCase(), sub: p.scenario ? `${p.scenario}` : '' };
    case 'Seat': return { label, id: p.id, title: seatLabel(p.id), sub: p.accessible ? 'wheelchair' : p.companion ? 'companion' : p.state ?? '', state: p.state, accessible: p.accessible };
    case 'Ticket': return { label, id: p.id, title: p.id, sub: 'ticket' };
    case 'Order': return { label, id: p.id, title: p.id, sub: p.partySize ? `party of ${p.partySize}` : 'order' };
    case 'Customer': return { label, id: p.id, title: p.name ?? p.id, sub: p.lang ? p.lang.toUpperCase() : '' };
    case 'Section': return { label, id: p.id, title: p.id, sub: p.level ?? '' };
    case 'Row': return { label, id: p.id, title: p.id, sub: 'row' };
    case 'Hold': return { label, id: p.id, title: (p.kind || 'hold').toUpperCase(), sub: p.id };
    default: return { label, id: p.id ?? String(n.id), title: p.id ?? p.name ?? label, sub: label };
  }
}

let laneSeq = 0;

// opts: { answer: 'new'|'kill'|null (colour edges), onHover(node|null), describe: string[] }
export function renderLane(chain, opts = {}) {
  const { nodes, edges } = chain;
  const gap = opts.compact ? 30 : GAP;
  const half = nodes.map((n) => Math.max(SHAPE_HALF[n.label] ?? 44, textHalf(n.title), textHalf(n.sub, 6)));
  const xs = [];
  let x = 4;
  nodes.forEach((n, i) => { x += half[i]; xs.push(x); x += half[i] + gap; });
  const w = Math.max(120, Math.ceil(x - gap + 4));
  const id = `lane${++laneSeq}`;
  const svg = s('svg', { width: w, height: H, viewBox: `0 0 ${w} ${H}`, role: 'img', 'aria-labelledby': `${id}-t` });
  svg.append(s('title', { id: `${id}-t`, text: opts.title || 'Path' }));
  const defs = s('defs');
  // ids are unique per lane: a shared id would resolve to a lane inside a hidden view (m8)
  defs.append(
    ...[['ink', 'var(--ink-2)'], ['new', 'var(--new)'], ['kill', 'var(--kill)']].map(([k, c]) =>
      s('marker', { id: `${id}-arr-${k}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, s('path', { d: 'M0,0 L10,5 L0,10 z', fill: c }))),
    s('pattern', { id: `${id}-hatch`, width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, s('rect', { width: 6, height: 6, fill: 'var(--surface)' }), s('line', { x1: 0, y1: 0, x2: 0, y2: 6, stroke: 'var(--ink)', 'stroke-width': 1 })),
    s('pattern', { id: `${id}-hatch-hold`, width: 5, height: 5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, s('rect', { width: 5, height: 5, fill: 'var(--surface)' }), s('line', { x1: 0, y1: 0, x2: 0, y2: 5, stroke: 'var(--hold)', 'stroke-width': 1 })),
  );
  svg.append(defs);
  // edges first (under nodes), from shape edge to shape edge
  edges.forEach((e, i) => {
    const x1 = xs[i] + (SHAPE_HALF[nodes[i].label] ?? 44) + 3;
    const x2 = xs[i + 1] - (SHAPE_HALF[nodes[i + 1].label] ?? 44) - 3;
    const cls = `edge${e.tone ? ' ' + e.tone : ''}`;
    const line = s('line', { class: cls, x1, y1: CY, x2, y2: CY });
    const m = `url(#${id}-arr-${e.tone || 'ink'})`;
    if (e.forward) line.setAttribute('marker-end', m);
    else line.setAttribute('marker-start', m);
    // edge name sits above every node shape, so it may be wider than the gap
    svg.append(line, s('text', { class: 'edge-label', x: (x1 + x2) / 2, y: CY - 26, text: e.type }));
  });
  nodes.forEach((n, i) => svg.append(nodeShape(n, xs[i], { ...opts, laneId: id })));
  const box = h('div', { class: `lane${opts.compact ? ' fit' : ''}` }, svg);
  // compact lanes (holds rows) scale down to their row instead of scrolling (QA m2)
  if (opts.compact) svg.style.maxWidth = `${w}px`;
  // text equivalent
  const ol = h('ol', { class: 'sr-only' }, ...(opts.describe || describe(chain)).map((t) => h('li', { text: t })));
  return h('div', {}, box, ol);
}

function textHalf(t, px = 7.2) {
  return Math.min(String(t ?? '').length, MAXCH) * px / 2 + 2;
}

function nodeShape(n, x, opts) {
  const g = s('g', { class: 'node', tabindex: 0, 'data-label': n.label, 'data-id': n.id ?? '' });
  const t = (text, y, cls = 'n-text') => s('text', { class: cls, x, y, text: clip(text, MAXCH) });
  switch (n.label) {
    case 'Fixture':
      g.append(s('rect', { class: 'n-fixture', fill: `url(#${opts.laneId}-hatch)`, x: x - 44, y: CY - 16, width: 88, height: 32 }), s('rect', { class: 'n-tape', x: x - 50, y: CY + 20, width: 100, height: 16 }), t(n.title, CY + 32, 'n-tape-text'));
      break;
    case 'Seat': {
      const tone = n.tone || (n.state === 'killed' ? 'kill' : n.state === 'proposed' ? 'new' : null);
      const c = s('circle', { cx: x, cy: CY, r: 11, fill: tone === 'new' ? 'var(--new)' : tone === 'kill' ? 'var(--seat-sold)' : 'var(--surface)', stroke: tone === 'kill' ? 'var(--kill)' : tone === 'new' ? 'var(--new)' : 'var(--seat-free)', 'stroke-width': 1.5 });
      g.append(c);
      if (tone === 'kill') g.append(s('path', { d: `M${x - 9},${CY - 9}L${x + 9},${CY + 9}M${x + 9},${CY - 9}L${x - 9},${CY + 9}`, stroke: 'var(--kill)', 'stroke-width': 2.2 }));
      if (tone === 'new') g.append(s('circle', { cx: x, cy: CY, r: 3.5, fill: 'var(--new-ink)' }));
      g.append(t(n.title, CY + 28), t(n.sub, CY + 42, 'n-sub'));
      break;
    }
    case 'Ticket':
      g.append(s('path', { class: 'n-box', d: stubPath(x - 38, CY - 14, 76, 28) }), t(n.title, CY + 4), t(n.sub, CY + 30, 'n-sub'));
      break;
    case 'Order':
      g.append(s('rect', { class: 'n-box', x: x - 44, y: CY - 18, width: 88, height: 36 }), t(n.title, CY - 1), t(n.sub, CY + 13, 'n-sub'));
      break;
    case 'Customer': {
      g.append(s('rect', { class: 'n-box', x: x - 54, y: CY - 14, width: 108, height: 28, rx: 14 }));
      const txt = t(n.title, CY + 4);
      txt.setAttribute('direction', /[؀-ۿ]/.test(n.title) ? 'rtl' : 'ltr');
      g.append(txt, t(n.sub, CY + 30, 'n-sub'));
      break;
    }
    case 'Section':
      g.append(s('rect', { class: 'n-box', x: x - 22, y: CY - 22, width: 44, height: 44, stroke: n.tone === 'new' ? 'var(--new)' : null, 'stroke-width': n.tone === 'new' ? 2 : null }), s('text', { class: 'n-text', x, y: CY + 5, text: n.title, style: null }), t(n.sub, CY + 36, 'n-sub'));
      break;
    case 'Hold':
      g.append(s('rect', { class: 'n-hold', fill: `url(#${opts.laneId}-hatch-hold)`, x: x - 48, y: CY - 14, width: 96, height: 28, rx: 14 }), t(n.title, CY + 4), t(n.sub, CY + 30, 'n-sub'));
      break;
    default:
      g.append(s('rect', { class: 'n-box', x: x - 44, y: CY - 14, width: 88, height: 28 }), t(n.title, CY + 4), t(n.sub, CY + 30, 'n-sub'));
  }
  g.append(s('rect', { class: 'focusring', x: x - 40, y: 2, width: 80, height: H - 4, fill: 'none', stroke: 'none' }));
  if (opts.onHover) {
    g.addEventListener('mouseenter', () => opts.onHover(n));
    g.addEventListener('mouseleave', () => opts.onHover(null));
    g.addEventListener('focus', () => opts.onHover(n));
    g.addEventListener('blur', () => opts.onHover(null));
  }
  g.append(s('title', { text: `${n.label} ${n.id ?? ''}` }));
  return g;
}

function stubPath(x, y, w, hh) {
  const r = 4, m = y + hh / 2;
  return `M${x},${y} H${x + w} V${m - r} A${r},${r} 0 0 0 ${x + w},${m + r} V${y + hh} H${x} V${m + r} A${r},${r} 0 0 0 ${x},${m - r} Z`;
}

function clip(t, k) {
  t = String(t ?? '');
  return t.length > k ? t.slice(0, k - 1) + '…' : t;
}

export function describe({ nodes, edges }) {
  const out = [];
  edges.forEach((e, i) => {
    const a = nodes[i], b = nodes[i + 1];
    const [from, to] = e.forward ? [a, b] : [b, a];
    out.push(`${from.label} ${from.id ?? from.title} ${e.type} ${to.label} ${to.id ?? to.title}`);
  });
  return out.length ? out : nodes.map((x) => `${x.label} ${x.id ?? x.title}`);
}
