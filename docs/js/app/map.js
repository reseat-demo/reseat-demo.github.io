// Seat map drawn to scale (UI-DESIGN §5.1-5.4, restyled per UI-REVIEW-2 §4.3).
// The SVG viewBox is in metres, origin at stage centre front. All ~6,000 seats
// render once, grouped by section (tier tint, section dimming); state changes
// only patch the class of seats whose state changed. The whole venue stays in
// view: nothing auto-crops (S+ b); zoom is the user's choice.

import { s, clear, reducedMotion } from './dom.js';

const R = 0.23; // seat glyph radius, m (seats are 0.5 m apart)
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
      s('pattern', { id: 'hatch-tape', width: 0.6, height: 0.6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        s('rect', { width: 0.6, height: 0.6, fill: 'rgba(245,197,66,.08)' }),
        s('line', { x1: 0, y1: 0, x2: 0, y2: 0.6, stroke: 'rgba(245,197,66,.6)', 'stroke-width': 0.12 })),
      s('marker', { id: 'arrow-new', viewBox: '0 0 10 10', refX: 7, refY: 5, markerWidth: 3.4, markerHeight: 3.4, orient: 'auto', markerUnits: 'strokeWidth' },
        s('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'var(--new)' })),
      s('marker', { id: 'arrow-dec', viewBox: '0 0 10 10', refX: 7, refY: 5, markerWidth: 3.6, markerHeight: 3.6, orient: 'auto', markerUnits: 'strokeWidth' },
        s('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'var(--decision)' })),
    );
    svg.append(defs);
    this.gGrid = s('rect', { class: 'grid-bg', x: -60, y: -20, width: 120, height: 100 });
    this.gSections = s('g', { class: 'sections' });
    this.gFixtures = s('g', { class: 'fixtures' });
    this.gSeats = s('g', { class: 'seats' });
    this.gHit = s('g', { class: 'hits' });
    this.gKills = s('path', { class: 'kill-x', d: '' });
    this.gKillsUnsold = s('path', { class: 'kill-x unsold', d: '' });
    this.gPips = s('g', { class: 'pips' });
    this.gFx = s('g', { class: 'flash' });
    this.gPop = s('g', { class: 'pop' });
    this.gRings = s('g', { class: 'rings' });
    this.gLabels = s('g', { class: 'labels' });
    this.gLeaders = s('g', { class: 'leaders' });
    this.gBadges = s('g', { class: 'badges' });
    this.gCallout = s('g', { class: 'callout' });
    svg.append(this.gGrid, this.gSections, this.gFixtures, this.gSeats, this.gHit, this.gKills, this.gKillsUnsold, this.gPips, this.gFx, this.gPop, this.gRings, this.gLabels, this.gLeaders, this.gBadges, this.gCallout);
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
    const stage = s('g', { class: 'stage' }, s('rect', { x: st.x, y: st.y, width: st.w, height: st.h, rx: 0.7 }),
      s('text', { x: st.x + st.w / 2, y: st.y + st.h / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', text: 'STAGE' }));
    this.gSections.append(stage);
    this.secEls = new Map();
    this.secLabels = new Map();
    for (const sec of outline.sections) {
      // pathLength=1 lets the CSS draw the outline in while the engine loads
      const r = s('rect', { class: `sec-hull ${sec.tier}`, x: sec.x - 0.25, y: sec.y - 0.25, width: sec.w + 0.5, height: sec.h + 0.5, rx: 0.6, pathLength: 1, 'data-sec': sec.id });
      this.secEls.set(sec.id, r);
      const tierName = { PLAT: 'Platinum', GOLD: 'Gold', SILVER: 'Silver' }[sec.tier] ?? sec.tier;
      const label = s('text', { class: 'sec-label', x: sec.x + sec.w / 2, y: sec.y - 0.75, 'text-anchor': 'middle' }, `${sec.id} `, s('tspan', { class: 't', text: `· ${tierName}` }));
      this.secLabels.set(sec.id, label);
      this.gSections.append(r, label);
    }
    this.svg.classList.add('drawing');
    const xs = outline.sections.flatMap((x) => [x.x, x.x + x.w]).concat([st.x, st.x + st.w]);
    const ys = outline.sections.flatMap((x) => [x.y, x.y + x.h]).concat([st.y, st.y + st.h]);
    this.bounds = { x: Math.min(...xs) - 2, y: Math.min(...ys) - 2.5, w: Math.max(...xs) - Math.min(...xs) + 4, h: Math.max(...ys) - Math.min(...ys) + 4.5 };
    this.setView(this.bounds, false);
  }

  // Active fixtures: hatched spike tape with a readable tag (>= 1 m type, S+ R1 item 1).
  // With nothing switched on, every scenario fixture is drawn as a dashed outline with
  // its S1 / S2 / S3 tag, so the idle map shows where to click (S+ R1 item 8).
  drawFixtures(fixtures, killedSeatIds = []) {
    clear(this.gFixtures);
    const idle = !fixtures.some((f) => f.active);
    for (const f of fixtures) {
      if (!f.active && !(idle && f.kind !== 'custom' && f.w)) continue;
      let box = f.w ? { x: f.x, y: f.y, w: f.w, h: f.h } : null;
      if (!box) box = this.bbox(killedSeatIds.filter(Boolean), 0.4); // custom: hull of its seats
      if (!box) continue;
      if (!f.active) {
        const tag = f.scenario;
        this.gFixtures.append(s('g', { class: `fixture idle${f.scenario === 'S1' ? ' invite' : ''}`, 'data-fx': f.id },
          s('rect', { class: 'fp-idle', x: box.x, y: box.y, width: box.w, height: box.h, rx: 0.2 }),
          s('rect', { class: 'tape', x: box.x, y: box.y + box.h + 0.15, width: tag.length * 0.7 + 0.8, height: 1.4, rx: 0.2 }),
          s('text', { x: box.x + 0.4, y: box.y + box.h + 0.87, text: tag })));
        continue;
      }
      const name = f.kind === 'custom' ? 'CUSTOM KILL' : f.name.replace(/\s*\(.*\)$/, '').toUpperCase();
      const full = f.kind === 'custom' ? name : `${name} · ${f.scenario}`;
      const label = full.length * 0.72 + 0.8 <= box.w ? full : name;
      const tw = Math.max(box.w, label.length * 0.72 + 0.9);
      this.gFixtures.append(s('g', { class: 'fixture' },
        s('rect', { class: 'fp', x: box.x, y: box.y, width: box.w, height: box.h, rx: 0.2 }),
        s('rect', { class: 'tape', x: box.x, y: box.y + box.h + 0.15, width: tw, height: 1.5, rx: 0.2 }),
        s('text', { x: box.x + 0.4, y: box.y + box.h + 0.92, text: label })));
    }
  }

  // Vermilion outline around each block of killed seats (one per section), padded 0.6 m.
  // pulse: two expanding rings when the change is switched on (off under reduced motion).
  hitMarkers(ids, pulse = false) {
    clear(this.gHit);
    const bySec = new Map();
    for (const id of ids ?? []) {
      const sec = this.seats[this.index.get(id)]?.section;
      if (!sec) continue;
      if (!bySec.has(sec)) bySec.set(sec, []);
      bySec.get(sec).push(id);
    }
    for (const list of bySec.values()) {
      const b = this.bbox(list, 0.6);
      if (!b) continue;
      const r = s('rect', { class: 'hit', x: b.x, y: b.y, width: b.w, height: b.h, rx: 0.4 });
      this.gHit.append(r);
      if (pulse && !reducedMotion()) {
        const ring = s('rect', { class: 'hit-pulse', x: b.x, y: b.y, width: b.w, height: b.h, rx: 0.4 });
        this.gHit.append(ring);
        const a = ring.animate?.([{ transform: 'scale(1)', opacity: 0.9 }, { transform: 'scale(1.15)', opacity: 0 }], { duration: 600, iterations: 2, easing: 'ease-out' });
        if (a) a.onfinish = () => ring.remove(); else ring.remove();
      }
    }
  }

  setGeometry(seats) {
    this.seats = seats;
    this.index = new Map(seats.map((x, i) => [x.id, i]));
    clear(this.gSeats);
    clear(this.gLabels);
    this.svg.classList.remove('drawing');
    // one group per section: the tier class tints sold seats, .dimmed fades unaffected sections
    this.secGroups = new Map();
    const tierOf = new Map((this.outline?.sections ?? []).map((x) => [x.id, x.tier]));
    const groupFor = (sec, tier) => {
      if (!this.secGroups.has(sec)) this.secGroups.set(sec, s('g', { class: tier ?? tierOf.get(sec) ?? '', 'data-sec': sec }));
      return this.secGroups.get(sec);
    };
    this.els = seats.map((x) => {
      const c = s('circle', { cx: x.x, cy: x.y, r: R, class: 's-free', 'data-id': x.id });
      groupFor(x.section, x.tier).append(c);
      return c;
    });
    const frag = document.createDocumentFragment();
    for (const g of this.secGroups.values()) frag.append(g);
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
  setStates(states, { unsoldKilled = new Set(), pending = new Set(), suggested = new Set() } = {}) {
    this.unsoldKilled = unsoldKilled;
    let d = '', du = '';
    clear(this.gPips);
    const pipFrag = document.createDocumentFragment();
    for (let i = 0; i < states.length; i++) {
      const st = states[i].state;
      const el = this.els[i];
      const id = states[i].id;
      let cls = `s-${st}`;
      if (st === 'killed' && unsoldKilled.has(id)) cls += ' unsold';
      if (st === 'proposed' && pending.has(id)) cls = 's-pending';
      if (suggested.has(id) && st !== 'killed') cls = 's-sug';
      if (this.hi?.has(id)) cls += ' hi';
      if (el.getAttribute('class') !== cls) el.setAttribute('class', cls);
      this.state[i] = st;
      const g = this.seats[i];
      if (st === 'killed') {
        const k = 0.12, x = `M${g.x - k},${g.y - k}L${g.x + k},${g.y + k}M${g.x + k},${g.y - k}L${g.x - k},${g.y + k}`;
        if (unsoldKilled.has(id)) du += x; else d += x;
      }
      if (st === 'proposed' && !pending.has(id)) pipFrag.append(s('circle', { cx: g.x, cy: g.y, r: 0.07, 'data-pip': id }));
    }
    this.gKills.setAttribute('d', d);
    this.gKillsUnsold.setAttribute('d', du);
    this.gPips.append(pipFrag);
  }

  reveal(ids, animate = false) {
    for (const id of ids) {
      const i = this.index.get(id);
      if (i === undefined) continue;
      const el = this.els[i];
      el.setAttribute('class', `s-proposed${this.hi?.has(id) ? ' hi' : ''}`);
      const g = this.seats[i];
      this.gPips.append(s('circle', { cx: g.x, cy: g.y, r: 0.07 }));
      if (animate && !reducedMotion()) {
        // new seat pops (0.6 -> 1) with one ring pulse (§4.4)
        el.animate?.([{ transform: 'scale(.6)' }, { transform: 'scale(1)' }], { duration: 300, easing: 'cubic-bezier(.3,1.6,.6,1)' });
        const ring = s('circle', { cx: g.x, cy: g.y, r: 0.45 });
        this.gPop.append(ring);
        const a = ring.animate?.([{ transform: 'scale(.6)', opacity: 1 }, { transform: 'scale(1.8)', opacity: 0 }], { duration: 500, easing: 'ease-out' });
        if (a) a.onfinish = () => ring.remove(); else ring.remove();
      }
    }
  }

  // Killed seats flash vermilion in seat order (25 ms stagger, §4.4).
  flashKills(ids) {
    clear(this.gFx);
    if (reducedMotion() || !ids?.length) return;
    const sorted = [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).slice(0, 400);
    const step = Math.min(25, 900 / sorted.length);
    sorted.forEach((id, k) => {
      const g = this.seats[this.index.get(id)];
      if (!g) return;
      const c = s('circle', { cx: g.x, cy: g.y, r: 0.42 });
      c.style.opacity = '0';
      this.gFx.append(c);
      const a = c.animate?.([{ opacity: 0, transform: 'scale(.4)' }, { opacity: 0.95, transform: 'scale(1.1)', offset: 0.35 }, { opacity: 0, transform: 'scale(1.6)' }], { duration: 420, delay: k * step, easing: 'ease-out' });
      if (a) a.onfinish = () => c.remove(); else c.remove();
    });
  }

  // Fade every section that the change does not touch (null = all at full strength).
  dimSections(affected) {
    for (const [id, g] of this.secGroups ?? []) g.classList.toggle('dimmed', !!affected && !affected.has(id));
    for (const [id, t] of this.secLabels ?? []) t.classList.toggle('hot', !!affected && affected.has(id));
  }

  // Seats -> their section ids.
  sectionsOf(ids) {
    return new Set((ids ?? []).map((id) => this.seats[this.index.get(id)]?.section).filter(Boolean));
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
    this.gRings.append(s('circle', { class: 'ring', cx: g.x, cy: g.y, r: 0.7 }));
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
    clear(this.gCallout);
    clear(this.gPop);
    this.leaders = new Map();
  }

  // Selected party: a small label next to its new (or suggested) seats.
  callout(toIds, line1, line2) {
    clear(this.gCallout);
    const b = toIds?.length ? this.centroid(toIds) : null;
    if (!b || !line1) return;
    const w = Math.max(line1.length * 0.56, (line2 ?? '').length * 0.46) + 1;
    const h = line2 ? 2.6 : 1.6;
    // above the seats, kept inside the venue box
    let x = b.x - w / 2, y = b.y - h - 1.4;
    if (this.bounds) {
      x = Math.max(this.bounds.x + 0.3, Math.min(x, this.bounds.x + this.bounds.w - w - 0.3));
      if (y < this.bounds.y + 0.3) y = b.y + 1.2;
    }
    this.gCallout.append(
      s('line', { x1: b.x, y1: b.y, x2: Math.max(x + 0.4, Math.min(b.x, x + w - 0.4)), y2: y < b.y ? y + h : y }),
      s('rect', { x, y, width: w, height: h, rx: 0.3 }),
      s('text', { class: 't1', x: x + 0.5, y: y + 1.12, text: line1 }),
      line2 ? s('text', { class: 't2', x: x + 0.5, y: y + 2.18, text: line2 }) : null);
  }

  // Needs-decision party: amber dashed arc to the suggested lower-tier run, with a solid label.
  addDecision(order, fromIds, toIds, label, { animate = false } = {}) {
    const p = this.addLeader(order, fromIds, toIds, { animate, cls: 'dec', bend: -0.22 });
    const b = this.centroid(toIds);
    if (!p || !b || !label) return p;
    const w = label.length * 0.6 + 1.2;
    let x = b.x - w / 2;
    if (this.bounds) x = Math.max(this.bounds.x + 0.3, Math.min(x, this.bounds.x + this.bounds.w - w - 0.3));
    // above the suggested run: the dashed arc comes in from below, so the label never sits on it
    this.gLeaders.append(s('g', { class: 'dec-label', 'data-order': order }, s('rect', { x, y: b.y - 3.0, width: w, height: 2.0, rx: 0.4 }), s('text', { x: x + w / 2, y: b.y - 1.98, text: label })));
    return p;
  }

  addLeader(order, fromIds, toIds, { tag = null, animate = false, cls = '', bend = null } = {}) {
    const a = this.centroid(fromIds), b = this.centroid(toIds);
    if (!a || !b) return null;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    let nx = -dy / len, ny = dx / len;
    // bow toward the stage (smaller y, toward x = 0)
    if (nx * (0 - mx) + ny * (0 - my) < 0) { nx = -nx; ny = -ny; }
    // short in-section hops get a rounder arc so they read as a move, not a tick
    const k = (bend ?? (len < 8 ? 0.45 : 0.2)) * len;
    const cx = mx + nx * k, cy = my + ny * k;
    const p = s('path', { class: `leader${cls ? ' ' + cls : ''}`, d: `M${a.x},${a.y} Q${cx},${cy} ${b.x},${b.y}`, 'marker-end': cls === 'dec' ? 'url(#arrow-dec)' : 'url(#arrow-new)', 'data-order': order });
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
      p.style.transition = 'stroke-dashoffset 300ms ease-out';
      p.style.strokeDashoffset = '0';
      setTimeout(() => { p.style.strokeDasharray = ''; p.style.strokeDashoffset = ''; p.style.transition = ''; }, 340);
    }
    this.gLeaders.classList.toggle('many', this.leaders.size > 10);
    return p;
  }

  selectLeader(order, only = false) {
    for (const [o, p] of this.leaders ?? []) p.classList.toggle('sel', o === order);
    // the selected arc is drawn last so it sits on top
    const sel = this.leaders?.get(order);
    if (sel) this.gLeaders.append(sel);
    this.gLeaders.classList.toggle('only', !!(only && order));
  }

  hopBadge(sectionId, hops, tone = '') {
    clear(this.gBadges);
    const sec = this.outline?.sections.find((x) => x.id === sectionId);
    if (!sec) return;
    const x = sec.x + sec.w - 0.2, y = sec.y + 0.2;
    this.gBadges.append(s('g', { class: `hop-badge${tone ? ' ' + tone : ''}` }, s('circle', { cx: x, cy: y, r: 0.9 }), s('text', { x, y, text: String(hops) })));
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
