// Path lane: fixed left-to-right chain renderer (UI-DESIGN §5.3). No graph
// library and no force layout. Used by the Why drawer, the Holds tab and the
// console Path view.

import { h, s, isaShape } from './dom.js';
import { seatLabel } from './format.js';

// Fixed lanes, left to right. Nodes are spaced by their own width plus a gap,
// so a 5-node kill chain fits in about 560 px (M-1).
const H = 74;
const CY = 34;
const GAP = 40;
const MAXCH = 15;
const SHAPE_HALF = { Fixture: 50, Seat: 12, Ticket: 38, Order: 44, Customer: 54, Section: 19, Hold: 48 };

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
    svg.append(line, s('text', { class: 'edge-label', x: (x1 + x2) / 2, y: CY - 23, text: e.type }));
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
      g.append(s('rect', { class: 'n-fixture', fill: `url(#${opts.laneId}-hatch)`, x: x - 44, y: CY - 16, width: 88, height: 32 }), s('rect', { class: 'n-tape', x: x - 50, y: CY + 18, width: 100, height: 15 }), t(n.title, CY + 29, 'n-tape-text'));
      break;
    case 'Seat': {
      const tone = n.tone || (n.state === 'killed' ? 'kill' : n.state === 'proposed' ? 'new' : null);
      const c = s('circle', { cx: x, cy: CY, r: 11, fill: tone === 'new' ? 'var(--new)' : tone === 'kill' ? 'var(--seat-sold)' : 'var(--surface)', stroke: tone === 'kill' ? 'var(--kill)' : tone === 'new' ? 'var(--new)' : 'var(--seat-free)', 'stroke-width': 1.5 });
      g.append(c);
      if (tone === 'kill') g.append(s('path', { d: `M${x - 9},${CY - 9}L${x + 9},${CY + 9}M${x + 9},${CY - 9}L${x - 9},${CY + 9}`, stroke: 'var(--kill)', 'stroke-width': 2.2 }));
      if (tone === 'new') g.append(s('circle', { cx: x, cy: CY, r: 3.5, fill: 'var(--new-ink)' }));
      g.append(t(n.title, CY + 25), t(n.sub, CY + 37, 'n-sub'));
      break;
    }
    case 'Ticket':
      g.append(s('path', { class: 'n-box', d: stubPath(x - 38, CY - 14, 76, 28) }), t(n.title, CY + 4), t(n.sub, CY + 28, 'n-sub'));
      break;
    case 'Order':
      g.append(s('rect', { class: 'n-box', x: x - 44, y: CY - 18, width: 88, height: 36 }), t(n.title, CY - 1), t(n.sub, CY + 13, 'n-sub'));
      break;
    case 'Customer': {
      g.append(s('rect', { class: 'n-box', x: x - 54, y: CY - 14, width: 108, height: 28, rx: 14 }));
      const txt = t(n.title, CY + 4);
      txt.setAttribute('direction', /[؀-ۿ]/.test(n.title) ? 'rtl' : 'ltr');
      g.append(txt, t(n.sub, CY + 28, 'n-sub'));
      break;
    }
    case 'Section':
      g.append(s('rect', { class: 'n-box', x: x - 19, y: CY - 17, width: 38, height: 34, stroke: n.tone === 'new' ? 'var(--new)' : null, 'stroke-width': n.tone === 'new' ? 2 : null }), s('text', { class: 'n-text', x, y: CY + 4, text: n.title }), t(n.sub, CY + 30, 'n-sub'));
      break;
    case 'Hold':
      g.append(s('rect', { class: 'n-hold', fill: `url(#${opts.laneId}-hatch-hold)`, x: x - 48, y: CY - 14, width: 96, height: 28, rx: 14 }), t(n.title, CY + 4), t(n.sub, CY + 28, 'n-sub'));
      break;
    default:
      g.append(s('rect', { class: 'n-box', x: x - 44, y: CY - 14, width: 88, height: 28 }), t(n.title, CY + 4), t(n.sub, CY + 28, 'n-sub'));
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

// ---------------------------------------------------------------------------
// Why graph card (UI-REVIEW-2 §4.3 (2), S+ a). Two lanes of circular nodes
// coloured by type, relationship types on the edges. Built only from the
// Relate path values the worker returns (kill chain, new run) plus the
// planner's section hop path and candidate count; nothing is invented.
//   lane 1 "who is hit":   Customer -PLACED-> Order -HAS-> Ticket -FOR-> Seat <-KILLS- Fixture
//   lane 2 "where they go": home Section -ADJACENT_TO-> target Section <-IN·IN- Seat -NEXT_TO-> Seat
// ---------------------------------------------------------------------------
const GX = [36, 120, 204, 289, 384];
const GY = [48, 158];
const GR = 18;
const TIER_LABEL = { PLAT: 'Platinum', GOLD: 'Gold', SILVER: 'Silver' };

const initials = (name) => String(name ?? '').trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? '').join('').toUpperCase() || '?';
const seatNo = (id) => String(id ?? '').split('-').pop();
const rowOf = (id) => String(id ?? '').split('-').slice(-2, -1)[0] ?? '';

// Turn the why() payload into positioned nodes + edges.
// why: { row, killChain, run, hopPath }   ctx: { sectionTier(id) -> 'GOLD' }
export function whyGraphModel(why, ctx = {}) {
  const o = why.row;
  const tierOf = (id) => ctx.sectionTier?.(id) ?? '';
  const nodes = [], edges = [];
  const add = (n) => { nodes.push(n); return nodes.length - 1; };
  const link = (from, to, label, tone, extra = {}) => edges.push({ from, to, label, tone, ...extra });

  // lane 1: the kill chain, shown customer-first (reverse of the Relate path)
  let seatIdx = null;
  if (why.killChain) {
    const c = fromRelatePath(why.killChain);
    const disp = [...c.nodes].reverse();
    const idx = disp.map((n, i) => add(laneOneNode(n, o, i)));
    // edge between display i and i+1 = original edge (len-2-i); arrow follows the stored direction
    for (let i = 0; i < disp.length - 1; i++) {
      const e = c.edges[c.edges.length - 1 - i];
      // original forward = from the path-earlier node (display right) to the path-later node (display left)
      const [from, to] = e.forward ? [idx[i + 1], idx[i]] : [idx[i], idx[i + 1]];
      link(from, to, e.type, 'hit');
    }
    seatIdx = idx[disp.findIndex((n) => n.label === 'Seat')] ?? null;
  }

  const hop = why.hopPath ?? (o.oldSection ? [o.oldSection] : null);
  const moved = o.status === 'MOVED';
  const tone = moved ? 'go' : 'dec';
  let lane2 = false;
  if (hop?.length) {
    lane2 = true;
    const home = hop[0], target = hop.at(-1), hops = hop.length - 1;
    const homeIdx = add({ kind: 'section', id: home, label: 'Section', lane: 1, col: 3, inner: home, name: `Section ${home}`, type: `${TIER_LABEL[tierOf(home)] ?? ''} · home`.toUpperCase() });
    if (seatIdx !== null) {
      const sid = nodes[seatIdx].id;
      link(seatIdx, homeIdx, `IN · row ${rowOf(sid)} · IN`, 'go', { vertical: true, flow: true });
    }
    const runSeats = why.run ? fromRelatePath(why.run).nodes : [];
    const tierName = TIER_LABEL[moved ? o.newTier : o.suggestion?.tier] ?? '';
    if (moved) {
      let col = 3, targetIdx = homeIdx;
      if (hops > 0) {
        targetIdx = add({ kind: 'section', id: target, label: 'Section', lane: 1, col: 2, inner: target, name: `Section ${target}`, type: `${TIER_LABEL[tierOf(target)] ?? ''} · ${hops} hop${hops === 1 ? '' : 's'}`.toUpperCase() });
        link(homeIdx, targetIdx, hops === 1 ? 'ADJACENT' : `ADJACENT ×${hops}`, 'go', { flow: true });
        col = 2;
      }
      if (runSeats.length) {
        const first = runSeats[0], last = runSeats.at(-1);
        const fIdx = add(runSeatNode(first, 1, col - 1, 'new'));
        link(fIdx, targetIdx, 'IN · IN', 'go');
        if (runSeats.length > 1) {
          const lIdx = add(runSeatNode(last, 1, col - 2, 'new'));
          link(fIdx, lIdx, runSeats.length === 2 ? 'NEXT_TO' : `NEXT_TO ×${runSeats.length - 1}`, 'go');
        }
      }
      // the planner keeps the best 5 runs; ctx.totalRuns is the full count when the card has it (QA m1)
      const got = o.candidates?.length ?? 0;
      const total = Number.isInteger(ctx.totalRuns) ? ctx.totalRuns : null;
      const more = (total ?? got) - 1;
      const atLeast = total === null && got >= 5;
      if (more > 0) {
        const g = add({ kind: 'ghost', lane: 1, col: 4, inner: `+${more > 999 ? '999' : more}${atLeast ? '…' : ''}`, name: `${atLeast ? `${more}+` : more} more run${more === 1 ? '' : 's'}`, type: 'ranked behind'.toUpperCase() });
        link(homeIdx, g, '', 'ctx');
      }
    } else {
      // needs a person: the rejected rule as an edge, then the best lower-tier option (or none)
      const rule = `no ${TIER_LABEL[o.oldTier] ?? o.oldTier}${o.accessible ? ' accessible' : ''} run of ${o.party}`;
      if (o.suggestion && runSeats.length) {
        const sh = o.suggestion.sectionHops ?? hops;
        const tIdx = add({ kind: 'section', id: target, label: 'Section', lane: 1, col: 1, inner: target, name: `Section ${target}`, type: `${tierName} · ${sh} hop${sh === 1 ? '' : 's'}`.toUpperCase() });
        link(homeIdx, tIdx, rule, 'dec', { wide: true });
        const runIdx = add({ kind: 'sug', id: runSeats[0].id, label: 'Seat', lane: 1, col: 0, inner: `×${runSeats.length}`, name: seatSpan(runSeats), type: 'suggested run'.toUpperCase() });
        link(runIdx, tIdx, 'IN · IN', 'dec');
      } else {
        const none = add({ kind: 'ghost', lane: 1, col: 1, inner: '0', name: 'No lower-tier run', type: (o.noSuggestion === 'NO_LOWER_TIER' ? 'no lower tier' : 'none free').toUpperCase() });
        link(homeIdx, none, rule, 'dec', { wide: true });
      }
    }
  }
  return { nodes, edges, lane2, moved };
}

function seatSpan(seats) {
  const a = seats[0], b = seats.at(-1);
  const la = seatLabel(a.id);
  return seats.length > 1 ? `${la}–${seatNo(b.id)}` : la;
}

function laneOneNode(n, o, col) {
  const base = { id: n.id, label: n.label, lane: 0, col };
  switch (n.label) {
    case 'Customer': return { ...base, kind: 'customer', inner: initials(n.title), name: n.title, type: 'CUSTOMER', rtl: /[؀-ۿ]/.test(n.title) };
    case 'Order': return { ...base, kind: 'order', inner: `×${o.party}`, name: n.id, type: 'ORDER' };
    case 'Ticket': return { ...base, kind: 'ticket', inner: 'T', name: n.id, type: 'TICKET' };
    case 'Seat': return { ...base, kind: 'kill', inner: '', name: seatLabel(n.id), type: n.accessible ? 'ACCESSIBLE · KILLED' : 'SEAT · KILLED' };
    case 'Fixture': return { ...base, kind: 'tape', inner: n.sub || 'FX', name: cap(n.title.toLowerCase()), type: 'FIXTURE' };
    default: return { ...base, kind: 'section', inner: '', name: n.title, type: n.label.toUpperCase() };
  }
}

// n is a lane node from fromRelatePath (Seat: id, accessible, sub = wheelchair | companion | state)
function runSeatNode(n, lane, col, tone) {
  const acc = !!n.accessible;
  return { kind: tone, id: n.id, label: 'Seat', lane, col, inner: acc ? WC : seatNo(n.id), name: seatLabel(n.id), type: acc ? 'ACCESSIBLE' : n.sub === 'companion' ? 'COMPANION' : 'SEAT · NEW' };
}

const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
// marker for "draw the wheelchair icon here" inside a node
const WC = '\u0000wc';

let graphSeq = 0;

// Node positions. Horizontal: 5 columns x 2 lanes (desktop). Vertical (phones, lanes
// stacked): lane 1 top-down, lane 2 below it, names to the right of each node.
function layout(model, vertical) {
  if (!vertical) {
    return { W: 420, H: model.lane2 ? 212 : 102, r: GR, pos: (n) => ({ x: GX[n.col] ?? GX[0], y: GY[n.lane] ?? GY[0] }), titles: [[14, 13], [14, 123]] };
  }
  const ROW = 50, X = 74;
  const l1 = model.nodes.map((n, i) => [n, i]).filter(([n]) => n.lane === 0).sort((a, b) => a[0].col - b[0].col);
  // lane 2 reads from home outwards: home (col 3), then cols 2, 1, 0, ghost (col 4) last
  const rank2 = (c) => (c === 4 ? 9 : 3 - c);
  const l2 = model.nodes.map((n, i) => [n, i]).filter(([n]) => n.lane === 1).sort((a, b) => rank2(a[0].col) - rank2(b[0].col));
  const at = new Map();
  let y = 44;
  l1.forEach(([, i]) => { at.set(i, y); y += ROW; });
  const t2 = y - 12;
  y += 22;
  l2.forEach(([, i]) => { at.set(i, y); y += ROW; });
  return { W: 340, H: (model.lane2 ? y : t2 + 4) - 10, r: 16, vertical: true, pos: (n) => ({ x: X, y: at.get(model.nodes.indexOf(n)) ?? 0 }), titles: [[40, 16], [40, t2]] };
}

// opts: { title, onHover(node|null), animate, vertical }
export function renderWhyGraph(model, opts = {}) {
  const L = layout(model, !!opts.vertical);
  const R0 = L.r;
  const id = `wg${++graphSeq}`;
  const svg = s('svg', { class: `graph${opts.animate ? ' enter' : ''}${L.vertical ? ' vertical' : ''}`, viewBox: `0 0 ${L.W} ${L.H}`, role: 'group', 'aria-labelledby': `${id}-t` });
  svg.append(s('title', { id: `${id}-t`, text: opts.title || 'Graph path' }));
  const defs = s('defs');
  for (const [k, c] of [['hit', 'var(--kill)'], ['go', 'var(--new)'], ['dec', 'var(--decision)'], ['ctx', 'var(--ink-4)']]) {
    defs.append(s('marker', { id: `${id}-${k}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' }, s('path', { d: 'M0 1L9 5L0 9z', fill: c })));
  }
  svg.append(defs);
  svg.append(s('text', { class: 'g-lane', x: L.titles[0][0], y: L.titles[0][1], text: '1 · WHO IS HIT' }));
  if (model.lane2) svg.append(s('text', { class: 'g-lane', x: L.titles[1][0], y: L.titles[1][1], text: model.moved ? '2 · WHERE THEY GO' : '2 · WHY NOT, AND THE BEST LOWER-TIER OPTION' }));
  const pos = L.pos;
  const labels = [];
  const ROWGAP = 50;
  for (const e of model.edges) {
    const a = pos(model.nodes[e.from]), b = pos(model.nodes[e.to]);
    let d, lx, ly, rotate = false;
    const tone = e.tone || 'go';
    if (L.vertical) {
      if (tone === 'ctx') continue; // the "+N more" ghost is listed last; no long connector
      const dir = Math.sign(b.y - a.y) || 1;
      if (Math.abs(b.y - a.y) <= ROWGAP + 1) {
        d = `M${a.x} ${a.y + dir * (R0 + 4)} V ${b.y - dir * (R0 + 4)}`;
        lx = a.x; ly = (a.y + b.y) / 2;
      } else {
        // skips a row (seat -> home section past the fixture): run down the left gutter
        const gx = 22;
        d = `M${a.x - R0 - 3} ${a.y} H ${gx + 6} Q ${gx} ${a.y} ${gx} ${a.y + 6 * dir} V ${b.y - 6 * dir} Q ${gx} ${b.y} ${gx + 6} ${b.y} H ${b.x - R0 - 4}`;
        lx = gx; ly = (a.y + b.y) / 2; rotate = true;
      }
    } else if (e.vertical || a.x === b.x) {
      // lane 1 -> lane 2: start below the node's name and type so the line never crosses them
      const dir = Math.sign(b.y - a.y) || 1;
      d = `M${a.x} ${a.y + dir * (R0 + 32)} V ${b.y - dir * (R0 + 4)}`;
      lx = a.x + 35; ly = (a.y + R0 + 32 + b.y - R0 - 4) / 2;
    } else {
      const dir = Math.sign(b.x - a.x);
      d = `M${a.x + dir * (R0 + 3)} ${a.y} H ${b.x - dir * (R0 + 3)}`;
      lx = (a.x + b.x) / 2; ly = a.y - 9;
    }
    svg.append(s('path', { class: `g-edge ${tone}${e.flow ? ' flow' : ''}`, d, 'marker-end': tone === 'ctx' && !e.label ? null : `url(#${id}-${tone})` }));
    if (e.label) {
      const w = Math.max(20, e.label.length * 4.5 + 8);
      labels.push(s('g', { class: `g-elbl ${tone}`, transform: rotate ? `rotate(-90 ${lx} ${ly})` : null }, s('rect', { x: lx - w / 2, y: ly - 5.5, width: w, height: 11, rx: 3 }), s('text', { x: lx, y: ly, text: e.label })));
    }
  }
  model.nodes.forEach((n, k) => {
    const { x, y } = pos(n);
    const cls = { customer: 'customer', order: 'order', ticket: 'ticket', kill: 'kill', tape: 'tape', section: 'section', new: 'new', sug: 'dec', ghost: 'ghost' }[n.kind] ?? 'section';
    const g = s('g', { class: `g-node${n.kind === 'ghost' ? ' ghost' : ''}`, tabindex: n.kind === 'ghost' ? null : 0, role: 'img', 'aria-label': `${n.type.toLowerCase()} ${n.name}`, 'data-label': n.label ?? '', 'data-id': n.id ?? '' });
    if (opts.animate) g.style.animationDelay = `${k * 70}ms`;
    if (n.kind !== 'ghost') g.append(s('circle', { class: `halo stroke-${cls}`, cx: x, cy: y, r: R0 + 3 }));
    g.append(s('circle', { class: `body fill-${cls}`, cx: x, cy: y, r: R0 }));
    const k7 = R0 * 0.39;
    if (n.kind === 'kill') g.append(s('path', { class: 'xmark', d: `M${x - k7} ${y - k7}l${2 * k7} ${2 * k7}M${x + k7} ${y - k7}l${-2 * k7} ${2 * k7}` }));
    else if (n.inner === WC) {
      // ISA icon, 14 px, centred in the node (S+ R1 item 5)
      g.append(s('g', { class: 'isa-in', transform: `translate(${x - 7} ${y - 7}) scale(${14 / 24})`, fill: 'none', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, ...isaShape()));
    } else g.append(s('text', { class: 'in', x, y, text: clip(n.inner, 5), 'font-size': [...String(n.inner)].length > 3 ? 7.5 : null }));
    // the right-most column ends its labels at the node's right edge so they never clip (S+ R1 item 2)
    const endCol = !L.vertical && n.col === 4;
    const nm = L.vertical
      ? s('text', { class: 'nm', x: x + R0 + 14, y: y - 1, 'text-anchor': 'start', text: clip(n.name, 26) })
      : s('text', { class: `nm${endCol ? ' end' : ''}`, x: endCol ? x + R0 + 3 : x, y: y + 34, text: clip(n.name, 18) });
    // RTL names: in the stacked layout "start" would run leftwards over the node, so anchor the
    // visual left edge instead (QA m6)
    if (n.rtl) { nm.setAttribute('direction', 'rtl'); if (L.vertical) nm.classList.add('rtl'); }
    const ty = L.vertical
      ? s('text', { class: 'ty', x: x + R0 + 14, y: y + 11, 'text-anchor': 'start', text: clip(n.type, 30) })
      : s('text', { class: `ty${endCol ? ' end' : ''}`, x: endCol ? x + R0 + 3 : x, y: y + 45, text: clip(n.type, 22) });
    g.append(nm, ty);
    if (opts.onHover && n.kind !== 'ghost') {
      g.addEventListener('mouseenter', () => opts.onHover(n));
      g.addEventListener('mouseleave', () => opts.onHover(null));
      g.addEventListener('focus', () => opts.onHover(n));
      g.addEventListener('blur', () => opts.onHover(null));
    }
    svg.append(g);
  });
  // edge labels on top of the node halos (wide labels may overlap them)
  svg.append(...labels);
  const ol = h('ol', { class: 'sr-only' }, ...describeModel(model).map((t) => h('li', { text: t })));
  return h('div', { class: 'graph-wrap' }, svg, ol);
}

export function describeModel(model) {
  return model.edges.filter((e) => e.label).map((e) => {
    const a = model.nodes[e.from], b = model.nodes[e.to];
    return `${a.type.toLowerCase()} ${a.name} ${e.label} ${b.type.toLowerCase()} ${b.name}`;
  });
}
