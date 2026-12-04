// Seat map drawn to scale (UI-DESIGN §5.1-5.4). The SVG viewBox is in metres,
// origin at stage centre front. All ~6,000 seats render once; state changes
// only patch the class of seats whose state changed.

import { s, clear, reducedMotion } from './dom.js';

const R = 0.2; // seat glyph radius, m
const ZOOMS = [1, 2.5, 6];

export class SeatMap {
  constructor(svg, { onSeatClick } = {}) {
    this.svg = svg;
    this.onSeatClick = onSeatClick;
    this.seats = []; // geometry rows, sorted by id
    this.index = new Map(); // id -> i
    this.els = [];
    this.state = [];
    this.unsoldKilled = new Set();
    this.zoom = 0;
    this.vb = null;
    this.bounds = null;
    this.build();
  }

  build() {
    const svg = this.svg;
    clear(svg);
    const defs = s('defs');
    defs.append(
      s('pattern', { id: 'grid1m', width: 1, height: 1, patternUnits: 'userSpaceOnUse' },
        s('path', { d: 'M1,0 H0 V1', fill: 'none', stroke: 'var(--grid)', 'stroke-width': 0.04 })),
      s('pattern', { id: 'hatch-hold', width: 0.16, height: 0.16, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        s('rect', { width: 0.16, height: 0.16, fill: 'var(--surface)' }),
        s('line', { x1: 0, y1: 0, x2: 0, y2: 0.16, stroke: 'var(--hold)', 'stroke-width': 0.07 })),
      s('pattern', { id: 'hatch-ink', width: 0.5, height: 0.5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        s('line', { x1: 0, y1: 0, x2: 0, y2: 0.5, stroke: 'var(--ink)', 'stroke-width': 0.05, opacity: 0.55 })),
      s('marker', { id: 'arrow-new', viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto', markerUnits: 'strokeWidth' },
        s('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'var(--new)' })),
    );
    svg.append(defs);
    this.gGrid = s('rect', { class: 'grid-bg', x: -60, y: -20, width: 120, height: 100 });
    this.gSections = s('g', { class: 'sections' });
    this.gFixtures = s('g', { class: 'fixtures' });
    this.gSeats = s('g', { class: 'seats' });
    this.gKills = s('path', { class: 'kill-x', d: '' });
    this.gPips = s('g', { class: 'pips' });
    this.gRings = s('g', { class: 'rings' });
    this.gLabels = s('g', { class: 'labels' });
    this.gLeaders = s('g', { class: 'leaders' });
    this.gBadges = s('g', { class: 'badges' });
    svg.append(this.gGrid, this.gSections, this.gFixtures, this.gSeats, this.gKills, this.gPips, this.gRings, this.gLabels, this.gLeaders, this.gBadges);
    svg.addEventListener('click', (e) => {
      const id = e.target?.dataset?.id;
      if (id && this.onSeatClick) this.onSeatClick(id);
    });
  }

  // Outline (before the engine is up): stage, section hulls, labels, fixtures.
  drawOutline(outline) {
    this.outline = outline;
    clear(this.gSections);
    const st = outline.stage;
    const stage = s('g', { class: 'stage' }, s('rect', { x: st.x, y: st.y, width: st.w, height: st.h }),
      s('text', { x: st.x + st.w / 2, y: st.y + st.h / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', text: 'STAGE' }));
    this.gSections.append(stage);
    this.secEls = new Map();
    for (const sec of outline.sections) {
      const r = s('rect', { class: 'sec-hull', x: sec.x, y: sec.y, width: sec.w, height: sec.h, 'data-sec': sec.id });
      this.secEls.set(sec.id, r);
      let lx, ly, anchor = 'start';
      if (sec.labelSide === 'top') { lx = sec.x; ly = sec.y - 0.5; }
      else if (sec.labelSide === 'left') { lx = sec.x; ly = sec.y - 0.5; }
      else { lx = sec.x + sec.w; ly = sec.y - 0.5; anchor = 'end'; }
      const tierShort = { PLAT: 'A', GOLD: 'B', SILVER: 'C' }[sec.tier] ?? sec.tier;
      this.gSections.append(r, s('text', { class: 'sec-label', x: lx, y: ly, 'text-anchor': anchor, text: `${sec.id} · ${sec.tier}` }));
      void tierShort;
    }
    const xs = outline.sections.flatMap((x) => [x.x, x.x + x.w]).concat([st.x, st.x + st.w]);
    const ys = outline.sections.flatMap((x) => [x.y, x.y + x.h]).concat([st.y, st.y + st.h]);
    this.bounds = { x: Math.min(...xs) - 2, y: Math.min(...ys) - 2.5, w: Math.max(...xs) - Math.min(...xs) + 4, h: Math.max(...ys) - Math.min(...ys) + 4.5 };
    this.setView(this.bounds, false);
  }

  drawFixtures(fixtures, killedSeatIds = []) {
    clear(this.gFixtures);
    for (const f of fixtures) {
      if (!f.active) continue;
      let box = f.w ? { x: f.x, y: f.y, w: f.w, h: f.h } : null;
      if (!box) box = this.bbox(killedSeatIds.filter(Boolean), 0.4); // custom: hull of its seats
      if (!box) continue;
      const label = f.kind === 'custom' ? 'CUSTOM KILL' : `${f.name.replace(/\s*\(.*\)$/, '').toUpperCase()} · ${f.scenario}`;
      const tw = label.length * 0.33 + 0.6;
      this.gFixtures.append(s('g', { class: 'fixture' },
        s('rect', { class: 'fp', x: box.x, y: box.y, width: box.w, height: box.h }),
        s('rect', { class: 'tape', x: box.x, y: box.y + box.h + 0.15, width: tw, height: 0.75 }),
        s('text', { x: box.x + 0.3, y: box.y + box.h + 0.53, text: label })));
    }
  }

  setGeometry(seats) {
    this.seats = seats;
    this.index = new Map(seats.map((x, i) => [x.id, i]));
    clear(this.gSeats);
    clear(this.gLabels);
    const frag = document.createDocumentFragment();
    this.els = seats.map((x) => {
      const c = s('circle', { cx: x.x, cy: x.y, r: R, class: 's-free', 'data-id': x.id });
      frag.append(c);
      return c;
    });
    this.gSeats.append(frag);
    this.state = seats.map(() => 'free');
    // row letters at both aisle ends (LOD 2.5x)
    const rows = new Map();
    for (const x of seats) {
      if (!rows.has(x.row)) rows.set(x.row, []);
      rows.get(x.row).push(x);
    }
    this.rows = rows;
    const lf = document.createDocumentFragment();
    for (const [rid, list] of rows) {
      const letter = rid.split('-').pop();
      const a = list.reduce((m, x) => (x.id.endsWith('-1') && x.id.split('-').length === rid.split('-').length + 1 ? x : m), list[0]);
      const sorted = [...list].sort((p, q) => num(p.id) - num(q.id));
      for (const end of [sorted[0], sorted.at(-1)]) {
        const other = end === sorted[0] ? sorted[1] : sorted.at(-2);
        const dx = end.x - other.x, dy = end.y - other.y;
        const len = Math.hypot(dx, dy) || 1;
        lf.append(s('text', { class: 'row-label lod2', x: end.x + (dx / len) * 0.55, y: end.y + (dy / len) * 0.55, 'text-anchor': 'middle', 'dominant-baseline': 'central', text: letter }));
      }
      void a;
    }
    this.gLabels.append(lf);
    this.gNums = s('g', { class: 'lod6' });
    this.gLabels.append(this.gNums);
  }

  // states: [{id, state}] sorted by id. unsoldKilled: Set of killed seat ids that were unsold.
  setStates(states, { unsoldKilled = new Set(), pending = new Set() } = {}) {
    this.unsoldKilled = unsoldKilled;
    let d = '';
    clear(this.gPips);
    const pipFrag = document.createDocumentFragment();
    for (let i = 0; i < states.length; i++) {
      const st = states[i].state;
      const el = this.els[i];
      const id = states[i].id;
      let cls = `s-${st}`;
      if (st === 'killed' && unsoldKilled.has(id)) cls += ' unsold';
      if (st === 'proposed' && pending.has(id)) cls = 's-pending';
      if (this.hi?.has(id)) cls += ' hi';
      if (el.getAttribute('class') !== cls) el.setAttribute('class', cls);
      this.state[i] = st;
      const g = this.seats[i];
      if (st === 'killed') d += `M${g.x - 0.2},${g.y - 0.2}L${g.x + 0.2},${g.y + 0.2}M${g.x + 0.2},${g.y - 0.2}L${g.x - 0.2},${g.y + 0.2}`;
      if (st === 'proposed' && !pending.has(id)) pipFrag.append(s('circle', { cx: g.x, cy: g.y, r: 0.07, 'data-pip': id }));
    }
    this.gKills.setAttribute('d', d);
    this.gPips.append(pipFrag);
  }

  reveal(ids) {
    for (const id of ids) {
      const i = this.index.get(id);
      if (i === undefined) continue;
      const el = this.els[i];
      el.setAttribute('class', `s-proposed${this.hi?.has(id) ? ' hi' : ''}`);
      const g = this.seats[i];
      this.gPips.append(s('circle', { cx: g.x, cy: g.y, r: 0.07 }));
    }
  }

  // Highlight a set of seats and dim the rest (null clears).
  highlight(ids) {
    for (const id of this.hi ?? []) {
      const el = this.els[this.index.get(id)];
      if (el) el.classList.remove('hi');
    }
    this.hi = ids ? new Set(ids) : null;
    this.gSeats.classList.toggle('dim', !!ids);
    for (const id of this.hi ?? []) {
      const el = this.els[this.index.get(id)];
      if (el) el.classList.add('hi');
    }
  }

  ring(id) {
    clear(this.gRings);
    const i = this.index.get(id);
    if (i === undefined) return;
    const g = this.seats[i];
    this.gRings.append(s('circle', { class: 'ring', cx: g.x, cy: g.y, r: 0.45 }));
  }

  outlineSections(ids, cls = 'focus') {
    for (const [, el] of this.secEls ?? []) el.classList.remove(cls);
    for (const id of ids ?? []) this.secEls?.get(id)?.classList.add(cls);
  }

  // Seat numbers for the focused rows only (LOD 6x).
  seatNumbers(rowIds) {
    clear(this.gNums);
    for (const rid of rowIds ?? []) {
      for (const x of this.rows.get(rid) ?? []) this.gNums.append(s('text', { class: 'seat-num', x: x.x, y: x.y - 0.38, text: String(num(x.id)) }));
    }
  }

  // ---- leader lines (§5.4) ----
  clearLeaders() {
    clear(this.gLeaders);
    clear(this.gBadges);
    this.leaders = new Map();
  }

  addLeader(order, fromIds, toIds, { tag = null, animate = false } = {}) {
    const a = this.centroid(fromIds), b = this.centroid(toIds);
    if (!a || !b) return null;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    let nx = -dy / len, ny = dx / len;
    // bow toward the stage (smaller y, toward x = 0)
    if (nx * (0 - mx) + ny * (0 - my) < 0) { nx = -nx; ny = -ny; }
    const k = 0.2 * len;
    const cx = mx + nx * k, cy = my + ny * k;
    const p = s('path', { class: 'leader', d: `M${a.x},${a.y} Q${cx},${cy} ${b.x},${b.y}`, 'marker-end': 'url(#arrow-new)', 'data-order': order });
    this.gLeaders.append(p);
    if (tag) this.gLeaders.append(s('text', { class: 'leader-tag', x: b.x + 0.6, y: b.y - 0.6, text: tag }));
    this.leaders ??= new Map();
    this.leaders.set(order, p);
    if (animate && !reducedMotion()) {
      // non-scaling stroke: dash lengths are in screen pixels
      const scale = this.svg.getScreenCTM()?.a || 1;
      const L = Math.ceil(p.getTotalLength() * scale) + 8;
      p.style.strokeDasharray = `${L} ${L}`;
      p.style.strokeDashoffset = `${L}`;
      p.getBoundingClientRect();
      p.style.transition = 'stroke-dashoffset 220ms ease-out';
      p.style.strokeDashoffset = '0';
      setTimeout(() => { p.style.strokeDasharray = ''; p.style.strokeDashoffset = ''; p.style.transition = ''; }, 260);
    }
    this.gLeaders.classList.toggle('many', this.leaders.size > 10);
    return p;
  }

  selectLeader(order, only = false) {
    for (const [o, p] of this.leaders ?? []) p.classList.toggle('sel', o === order);
    this.gLeaders.classList.toggle('only', !!(only && order));
  }

  hopBadge(sectionId, hops) {
    clear(this.gBadges);
    const sec = this.outline?.sections.find((x) => x.id === sectionId);
    if (!sec) return;
    const x = sec.x + sec.w - 0.2, y = sec.y + 0.2;
    this.gBadges.append(s('g', { class: 'hop-badge' }, s('circle', { cx: x, cy: y, r: 0.9 }), s('text', { x, y, text: String(hops) })));
  }

  // ---- framing (3 zoom stops + auto-frame; no free pan/zoom) ----
  centroid(ids) {
    const pts = ids.map((id) => this.seats[this.index.get(id)]).filter(Boolean);
    if (!pts.length) return null;
    return { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length };
  }

  bbox(ids, pad = 0) {
    const pts = ids.map((id) => this.seats[this.index.get(id)]).filter(Boolean);
    if (!pts.length) return null;
    const x0 = Math.min(...pts.map((p) => p.x)) - pad, x1 = Math.max(...pts.map((p) => p.x)) + pad;
    const y0 = Math.min(...pts.map((p) => p.y)) - pad, y1 = Math.max(...pts.map((p) => p.y)) + pad;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  sectionBox(ids) {
    const secs = (this.outline?.sections ?? []).filter((x) => ids.includes(x.id));
    if (!secs.length) return null;
    const x0 = Math.min(...secs.map((p) => p.x)), x1 = Math.max(...secs.map((p) => p.x + p.w));
    const y0 = Math.min(...secs.map((p) => p.y)), y1 = Math.max(...secs.map((p) => p.y + p.h));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  union(...boxes) {
    const b = boxes.filter(Boolean);
    if (!b.length) return null;
    const x0 = Math.min(...b.map((p) => p.x)), x1 = Math.max(...b.map((p) => p.x + p.w));
    const y0 = Math.min(...b.map((p) => p.y)), y1 = Math.max(...b.map((p) => p.y + p.h));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  // Frame a box with a margin (m); bottomInset (px) leaves room for the drawer.
  frame(box, margin = 5, bottomInset = 0) {
    if (!box) return this.fit();
    const r = this.svg.getBoundingClientRect();
    const availH = Math.max(120, r.height - bottomInset);
    let w = box.w + 2 * margin, hh = box.h + 2 * margin;
    const aspect = r.width / availH;
    if (w / hh > aspect) hh = w / aspect; else w = hh * aspect;
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    // extend the box downwards to cover the drawer area
    const extra = bottomInset ? hh * (bottomInset / availH) : 0;
    const vb = { x: cx - w / 2, y: cy - hh / 2, w, h: hh + extra };
    const z = this.bounds.w / w;
    this.zoom = z >= 5 ? 2 : z >= 2 ? 1 : 0;
    this.setView(vb, true);
  }

  fit() {
    if (!this.bounds) return;
    this.zoom = 0;
    this.setView(this.bounds, true);
  }

  zoomBy(dir) {
    const next = Math.max(0, Math.min(ZOOMS.length - 1, this.zoom + dir));
    this.zoom = next;
    const z = ZOOMS[next];
    const cur = this.vb ?? this.bounds;
    const cx = cur.x + cur.w / 2, cy = cur.y + cur.h / 2;
    const w = this.bounds.w / z, hh = this.bounds.h / z;
    this.setView({ x: cx - w / 2, y: cy - hh / 2, w, h: hh }, true);
  }

  setView(vb, animate) {
    const from = this.vb;
    this.vb = vb;
    this.svg.dataset.zoom = String(this.zoom + 1);
    const apply = (v) => this.svg.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
    if (!animate || !from || reducedMotion()) return apply(vb);
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 200);
      const e = 1 - (1 - k) * (1 - k);
      apply({ x: from.x + (vb.x - from.x) * e, y: from.y + (vb.y - from.y) * e, w: from.w + (vb.w - from.w) * e, h: from.h + (vb.h - from.h) * e });
      if (k < 1 && this.vb === vb) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // metres per CSS pixel at the current view (for the scale bar)
  metresPerPx() {
    const r = this.svg.getBoundingClientRect();
    const v = this.vb ?? this.bounds;
    if (!v || !r.width || !r.height) return NaN;
    return Math.max(v.w / r.width, v.h / r.height);
  }
}

function num(id) {
  return Number(id.split('-').pop());
}
