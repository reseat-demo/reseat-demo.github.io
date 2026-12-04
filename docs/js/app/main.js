// Reseat app shell: boot, workspace (scenarios -> impact -> plan -> why), holds, export.
// All graph work happens in the engine worker; this file only draws.

import { EngineClient, EngineError, StoppedError } from '../engine/client.js';
import { SeatMap } from './map.js';
import { h, s, $, $$, clear, reducedMotion } from './dom.js';
import { n, ms, secs, seatRange, plural, reasonText, TIER_NAME, highlight, noSuggestionText } from './format.js';
import { renderLane, fromRelatePath } from './chain.js';
import { initConsole } from './console.js';
import { SweepClock } from './sweep.js';

const params = new URLSearchParams(location.search);
const HOOKS = params.get('testhooks') === '1';

const state = {
  engine: 'loading',
  info: null,
  outline: null,
  fixtures: [],
  active: new Set(),
  customText: '',
  impact: null,
  plan: null,
  states: null,
  why: null,
  selected: null,
  steps: new Set(),
  lastMs: null,
  frameBox: null,
  desired: null, // scenario switches as clicked, applied in order (m1)
  epoch: 0, // bumped on every scenario / custom-kill / plan change; stale plan results are dropped
};
const clock = new SweepClock();
let applyChain = Promise.resolve();

const map = new SeatMap($('#map'), { onSeatClick });
let client = null;

// ---------- engine chip, progress, live region ----------
function chip(kind, text) {
  $('#chip').dataset.state = kind;
  $('#chip-text').textContent = text;
}
function readyChip() {
  const i = state.info;
  if (!i) return;
  chip('ready', `Relate WASM ${i.version} · in this tab · ${n(i.nodes)} nodes · ${n(i.relationships)} relationships${state.lastMs !== null ? ` · ${state.lastMs < 1 ? '<1' : n(Math.round(state.lastMs))} ms` : ''}`);
}
function progress(frac) {
  $('#progress').style.width = `${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%`;
}
function announce(text) {
  const el = $('#live');
  el.textContent = '';
  setTimeout(() => { el.textContent = text; }, 30);
}
function took(x) {
  if (typeof x === 'number') { state.lastMs = x; readyChip(); }
}

// ---------- notices ----------
function notice(where, kind, text, action) {
  const slot = $(where);
  clear(slot);
  if (!text) return;
  slot.append(h('div', { class: `notice ${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    h('span', { class: 'grow', text }),
    action ? h('button', { class: 'btn', onclick: action.run, text: action.label }) : null,
    h('button', { class: 'btn quiet', 'aria-label': 'Dismiss', onclick: () => clear(slot), text: '×' })));
}

// ---------- boot ----------
async function boot() {
  try {
    const outline = await fetch('data/outline.json').then((r) => r.json());
    state.outline = outline;
    $('#event').textContent = `${outline.venue.name.replace(/\s*\(fictional\)/, '')} · ${outline.event}`;
    map.drawOutline(outline);
    drawScale();
    renderSwitches();
  } catch { /* outline is cosmetic; the engine boot reports real errors */ }

  renderPanel(); // "Loading the venue into Relate…" while booting (m7)
  client = new EngineClient({
    base: new URL('../../', import.meta.url),
    hooks: HOOKS,
    // after a timeout the client restarts the worker itself; re-apply the UI state once it is up (M-2)
    onRestart: async (reason) => {
      if (reason !== 'timeout') return;
      await afterRestart();
      notice('#ws-notice', 'info', 'The engine did not answer in time, so it was restarted and the data reloaded. Scenario re-applied; the plan was cleared.');
    },
    onProgress: (p) => {
      if (p.stage === 'wasm') {
        const t = p.total || 1;
        chip('loading', `Loading Relate (WASM) into this tab… ${(p.loaded / 1e6).toFixed(1)} / ${(t / 1e6).toFixed(1)} MB`);
        progress(0.8 * (p.loaded / t));
      } else if (p.stage === 'data') {
        chip('loading', 'Fetching Corniche Arena data…');
        progress(0.82);
      } else if (p.stage === 'graph') {
        chip('loading', 'Loading Corniche Arena into Relate…');
        progress(0.9);
      }
    },
  });
  const t0 = performance.now();
  try {
    state.info = await client.start();
  } catch (e) {
    return bootFailed(e);
  }
  progress(1);
  setTimeout(() => progress(0), 400);
  state.engine = 'ready';
  state.lastMs = state.info.elapsed_ms;
  readyChip();
  announce(`Relate loaded in ${secs(performance.now() - t0)}`);
  const geo = await client.call('geometry');
  map.setGeometry(geo.seats);
  await refresh();
  initConsole({ getClient: () => client, onStopped: afterRestart, onReset: afterReset, took, readyChip, notice });
  if (HOOKS) window.__reseat = { crash: () => client.call('crash').catch(engineFailed), state, client };
}

function bootFailed(e) {
  state.engine = 'stopped';
  chip('stopped', 'Engine not running');
  progress(0);
  const cause = e instanceof StoppedError && e.timeout ? 'Timed out after 30 s while loading relate_bg.wasm and the venue data' : `${e.name}: ${e.message}`;
  const panel = h('div', { class: 'error-panel', role: 'alert' },
    h('h2', { text: "Relate couldn't start in this browser." }),
    h('p', { text: 'Cause:' }),
    h('pre', { class: 'mono', text: cause }),
    h('p', { text: 'Supported browsers: Chrome, Edge and Firefox 120 or newer, Safari 17 or newer, on a desktop. WebAssembly and module workers must be enabled.' }),
    h('p', {}, h('a', { href: 'cli.html', text: 'Other ways to run it (Node.js tests, optional CLI) →' })),
  );
  $('#mapwrap').append(panel);
  renderPanel();
}

// ---------- data refresh ----------
async function refresh({ frame = false } = {}) {
  const [fixtures, states, impact] = await Promise.all([
    client.call('fixtures'), client.call('seatStates'), client.call('impact'),
  ]);
  state.fixtures = fixtures;
  state.states = states;
  state.impact = impact;
  took(impact.elapsed_ms);
  state.active = new Set(fixtures.filter((f) => f.active && f.kind !== 'custom').map((f) => f.id));
  if (!state.desired || sameSet([...state.active], state.desired)) state.desired = new Set(state.active);
  drawSeats();
  renderSwitches();
  renderPanel();
  updateExport();
  updateMapLabel();
  if (frame) frameScenario();
}

function killedSold() {
  return new Set((state.impact?.rows ?? []).flatMap((r) => r.killedSeats));
}

function drawSeats(pending = new Set()) {
  const sold = killedSold();
  const unsold = new Set(state.states.filter((x) => x.state === 'killed' && !sold.has(x.id)).map((x) => x.id));
  const customSeats = state.states.filter((x) => x.state === 'killed').map((x) => x.id);
  map.drawFixtures(state.fixtures, customSeats.filter((id) => isCustomKill(id)));
  map.setStates(state.states, { unsoldKilled: unsold, pending });
}

function isCustomKill(id) {
  return state.customIds?.has(id) ?? false;
}

function frameScenario() {
  // frame the sections the change touches, with a 5 m margin (UI-DESIGN §3.3)
  const killed = state.states.filter((x) => x.state === 'killed').map((x) => x.id);
  const secs = [...new Set(killed.map((id) => map.seats[map.index.get(id)]?.section).filter(Boolean))];
  state.frameBox = killed.length ? map.sectionBox(secs) : null;
  if (state.frameBox) map.frame(state.frameBox, 5); else map.fit();
  drawScale();
}

// ---------- left rail ----------
function renderSwitches() {
  const ul = $('#switches');
  const focused = document.activeElement?.dataset?.fx;
  clear(ul);
  const list = state.fixtures.length ? state.fixtures.filter((f) => f.kind !== 'custom') : (state.outline?.fixtures ?? []);
  const want = state.desired ?? state.active;
  for (const f of list) {
    const on = want.has(f.id);
    const where = f.name.match(/\(([^)]+)\)/)?.[1] ?? '';
    const meta = f.seats !== undefined ? `${where} · ${plural(f.seats, 'seat')} · ${n(f.sold)} sold` : where;
    const btn = h('button', {
      class: 'switch', role: 'switch', 'aria-checked': String(on), disabled: state.engine !== 'ready' ? true : null, 'data-fx': f.id,
      onclick: () => toggleScenario(f.id),
    },
      h('span', { class: 'knob', 'aria-hidden': 'true' }),
      h('span', { class: 'title', text: `${f.scenario} ${f.name.replace(/\s*\(.*\)$/, '')}` }),
      on ? h('span', { class: 'on', text: 'On' }) : h('span'),
      h('span', { class: 'meta', text: meta }));
    ul.append(h('li', {}, btn));
    if (focused === f.id) btn.focus();
  }
  for (const li of $$('#try li')) li.classList.toggle('done', state.steps.has(li.dataset.step));
  const custom = state.fixtures.find((f) => f.kind === 'custom' && f.active);
  const cs = $('#custom-status');
  cs.hidden = !custom;
  cs.textContent = custom ? `Custom kill on · ${plural(custom.seats, 'seat')} · ${n(custom.sold)} sold` : '';
}

// Clicks update the wanted set at once and are applied to the engine in order,
// so quick clicks on S1, S2, S3 all count (m1).
function toggleScenario(id) {
  if (state.engine !== 'ready') return;
  const next = new Set(state.desired ?? state.active);
  if (next.has(id)) next.delete(id); else next.add(id);
  state.desired = next;
  cancelSweep();
  closeWhy(false);
  state.plan = null;
  map.clearLeaders();
  renderSwitches();
  applyChain = applyChain.then(() => applyScenarios(id)).catch(engineFailed);
}

async function applyScenarios(id) {
  const ids = [...state.desired];
  const t0 = performance.now();
  await client.call('setScenarios', { ids });
  if (!sameSet(ids, state.desired)) return; // a newer click is queued behind this one
  await refresh({ frame: true });
  took(performance.now() - t0);
  if (state.active.has('FX-S1')) step('s1');
  const f = state.fixtures.find((x) => x.id === id);
  announce(`${f.scenario} ${state.active.has(id) ? 'on' : 'off'}: ${plural(state.impact.orders, 'order')} affected`);
}

function sameSet(a, b) {
  const B = b instanceof Set ? b : new Set(b);
  return a.length === B.size && a.every((x) => B.has(x));
}

// Stop the reseat sweep and drop its overlays on any state change (M-3).
function cancelSweep() {
  state.epoch++;
  clock.cancel(); // also settles the wait in sweep(), so propose() always reaches finally (QA R2-M1)
  state.pendingRows = null;
}

function step(k) {
  state.steps.add(k);
  for (const li of $$('#try li')) li.classList.toggle('done', state.steps.has(li.dataset.step));
}

async function applyCustom() {
  const text = $('#kill-ids').value;
  const err = $('#kill-err');
  err.textContent = '';
  try {
    cancelSweep();
    closeWhy(false);
    const r = await client.call('customKill', { text });
    if (!r.ok) { err.textContent = r.error; return; }
    state.customText = text;
    state.customIds = new Set(r.ids);
    state.plan = null;
    map.clearLeaders();
    await refresh({ frame: true });
    announce(`Custom kill: ${plural(r.ids.length, 'seat')}; ${plural(state.impact.orders, 'order')} affected`);
  } catch (e) { engineFailed(e); }
}

async function clearCustom() {
  $('#kill-err').textContent = '';
  try {
    cancelSweep();
    closeWhy(false);
    await client.call('clearCustom');
    $('#kill-ids').value = '';
    state.customText = '';
    state.customIds = null;
    state.plan = null;
    map.clearLeaders();
    await refresh({ frame: true });
  } catch (e) { engineFailed(e); }
}

function onSeatClick(id) {
  const box = $('#killbox');
  if (!box.open) return;
  const ta = $('#kill-ids');
  const ids = ta.value.split(/[\s,;]+/).filter(Boolean);
  const i = ids.indexOf(id);
  if (i >= 0) ids.splice(i, 1); else ids.push(id);
  ta.value = ids.join(' ');
}

// ---------- right panel ----------
function renderPanel() {
  const p = $('#panel-orders');
  const ae = document.activeElement;
  // keep keyboard focus in place across re-renders (mouse clicks don't move focus)
  const kb = ae && ae !== document.body && ae.matches(':focus-visible');
  const focusOrder = kb && p.contains(ae) ? (ae.id === 'propose' ? '*first' : ae.dataset?.order ?? null) : null;
  clear(p);
  queueMicrotask(() => {
    if (!focusOrder) return;
    const el = focusOrder === '*first' ? $('.stub', p) : $(`.stub[data-order="${focusOrder}"]`, p);
    el?.focus({ preventScroll: true });
  });
  if (state.engine !== 'ready' || !state.impact) {
    p.append(h('div', { class: 'empty' }, h('p', { text: state.engine === 'stopped' ? 'The engine is not running.' : 'Loading the venue into Relate…' })));
    return;
  }
  const imp = state.impact;
  const activeFx = state.fixtures.filter((f) => f.active);
  if (!activeFx.length) {
    const seats = state.states.length;
    const sold = state.states.filter((x) => x.state === 'sold').length;
    const held = state.states.filter((x) => x.state === 'held').length;
    p.append(h('div', { class: 'empty' },
      h('p', { text: 'No production change is on. Switch one on to see which sold seats it kills.' }),
      h('p', { text: '← Start with S1' }),
      h('p', { class: 'num', text: `Venue: ${n(seats)} seats · ${n(sold)} sold · ${n(held)} held` })));
    return;
  }
  const title = activeFx.map((f) => (f.kind === 'custom' ? 'Custom kill' : `${f.scenario} ${f.name.replace(/\s*\(.*\)$/, '')}`)).join(' + ').toUpperCase();
  const sum = h('section', { class: 'summary' }, h('h2', { text: title }));
  if (imp.orders === 0) {
    sum.append(h('p', { class: 'headline', text: `${activeFx.map((f) => f.scenario).join(' + ')} kills ${plural(imp.killed, 'seat')}. None were sold, so nobody needs to move.` }));
    p.append(sum);
    return;
  }
  sum.append(
    h('p', { class: 'headline num', text: `${plural(imp.orders, 'order')} · ${plural(imp.people, 'person', 'people')} · ${plural(imp.accessibleOrders, 'wheelchair party', 'wheelchair parties')}` }),
    h('p', { class: 'sub num', text: `${plural(imp.killed, 'seat')} killed: ${n(imp.killedSold)} sold · ${n(imp.killedUnsold)} unsold` }),
  );
  const actions = h('div', { class: 'actions' });
  if (state.plan) {
    const sm = state.plan.summary;
    sum.append(
      h('p', { class: 'label', text: `Plan ${state.plan.rulesVersion} · ${ms(state.plan.ms)}` }),
      h('p', { class: 'num', text: `${n(sm.movedSameTier)} moved together · ${n(sm.upgraded)} upgraded · ${plural(sm.needsDecision, 'needs a decision', 'need a decision')}` }),
    );
    actions.append(
      h('button', { class: 'btn', onclick: exportPlan, text: 'Export plan CSV' }),
      h('button', { class: 'btn', onclick: exportKill, text: 'Kill sheet CSV' }),
      h('button', { class: 'btn quiet', onclick: clearPlan, text: 'Clear plan' }),
    );
  } else {
    actions.append(h('button', { class: 'btn primary', id: 'propose', onclick: propose, text: 'Propose reseats' }));
  }
  sum.append(actions);
  p.append(sum);
  const ul = h('ul', { class: 'orders', 'aria-label': 'Affected orders' });
  const planBy = new Map((state.plan?.orders ?? []).map((o) => [o.order, o]));
  for (const r of imp.rows) ul.append(h('li', {}, orderStub(r, planBy.get(r.order))));
  p.append(ul);
}

function orderStub(r, o) {
  const tags = h('span', { class: 'tags' });
  if (r.accessible) tags.append(h('span', { class: 'tag' }, wheelchairMark(), ' Access'));
  if (r.vip) tags.append(h('span', { class: 'tag', text: 'VIP' }));
  const seatsLine = h('div', { class: 'seats-line' }, h('span', { class: 'k', text: `${seatRange(r.killedSeats)} killed` }));
  const body = h('div', { class: 'body' },
    h('div', { class: 'line1' }, h('span', { class: 'oid', text: r.order }), h('span', { class: 'cust', dir: 'auto', text: r.customer }), tags),
    seatsLine);
  if (o) {
    if (o.status === 'MOVED') seatsLine.append(' → ', h('span', { class: 'n', text: seatRange(o.newSeats) }));
    else seatsLine.append(' → no block', noSuggestionText(o) ? ` · ${noSuggestionText(o)}` : '');
    const badge = o.status === 'MOVED'
      ? h('span', { class: 'badge', text: o.upgraded ? `↑ Upgraded · ${TIER_NAME[o.newTier]}` : o.kept ? `■ Moved together · kept ${o.kept}` : '■ Moved together · same tier' })
      : h('span', { class: 'badge decide', text: '▲ Needs decision' });
    body.append(h('div', { class: `outcome${state.pendingRows?.has(r.order) ? ' pending' : ''}`, 'data-order': r.order }, badge, h('span', { class: 'why-link', text: 'Why ›' })));
  }
  const btn = h('button', {
    class: `stub${state.selected === r.order ? ' sel' : ''}`, 'data-order': r.order,
    'aria-label': `${r.order}, ${r.customer}, party of ${r.party}${o ? `, ${o.status === 'MOVED' ? 'moved' : 'needs decision'}. Press Enter for why` : ''}`,
    onclick: () => (o ? openWhy(r.order) : focusOrder(r.order)),
    onmouseenter: () => focusOrder(r.order, true), onmouseleave: () => unfocusOrder(),
    onfocus: () => focusOrder(r.order, true), onblur: () => unfocusOrder(),
  },
    h('span', { class: 'left', 'aria-hidden': 'true' }, h('span', { class: 'party', text: String(r.party) }), h('span', { class: 'ppl', text: 'ppl' })),
    body);
  return btn;
}

function orderSeats(orderId) {
  const r = state.impact?.rows.find((x) => x.order === orderId);
  const o = state.plan?.orders.find((x) => x.order === orderId);
  return [...(r?.killedSeats ?? []), ...(o?.oldSeats ?? []), ...(o?.newSeats ?? []), ...(o?.suggestion?.seats ?? [])];
}

function focusOrder(orderId, hover = false) {
  if (state.why) return;
  map.highlight(orderSeats(orderId));
  map.selectLeader(orderId);
  if (!hover) state.selected = orderId;
}
function unfocusOrder() {
  if (state.why) return;
  map.highlight(null);
  map.selectLeader(null);
}

// ---------- plan + sweep ----------
async function propose() {
  const btn = $('#propose');
  if (state.planning) return;
  state.planning = true;
  // aria-disabled (not disabled) so keyboard focus stays on the button
  if (btn) { btn.setAttribute('aria-disabled', 'true'); btn.setAttribute('aria-busy', 'true'); btn.textContent = `Planning ${plural(state.impact.orders, 'order')}…`; }
  try {
    cancelSweep();
    const epoch = state.epoch;
    const plan = await client.call('plan', {}, { timeoutMs: 120000 });
    if (epoch !== state.epoch) return; // the scenario changed while planning: drop this plan
    state.plan = plan;
    took(plan.ms);
    state.states = await client.call('seatStates');
    if (epoch !== state.epoch) return;
    step('propose');
    const finished = await sweep(plan);
    const sm = plan.summary;
    if (finished) announce(`Plan ready: ${n(sm.moved)} moved, ${n(sm.upgraded)} upgraded, ${plural(sm.needsDecision, 'needs a decision', 'need a decision')}`);
  } catch (e) { engineFailed(e); } finally {
    state.planning = false;
    const b = $('#propose');
    if (b) { b.removeAttribute('aria-disabled'); b.removeAttribute('aria-busy'); b.textContent = 'Propose reseats'; }
  }
}

// The one animation (UI-DESIGN §8): orders play in processing order.
async function sweep(plan) {
  const moved = plan.orders.filter((o) => o.status === 'MOVED');
  const animate = !reducedMotion();
  map.clearLeaders();
  if (!animate) {
    state.pendingRows = null;
    drawSeats();
    renderPanel();
    for (const o of moved) addLeader(o, false);
    updateExport(); updateMapLabel();
    framePlan(plan);
    return true;
  }
  const pending = new Set(moved.flatMap((o) => o.newSeats.filter((s2) => !o.oldSeats.includes(s2))));
  state.pendingRows = new Set(plan.orders.map((o) => o.order));
  drawSeats(pending);
  renderPanel();
  updateExport();
  const STEP = 140, CAP = 1600, LINE = 220;
  const later = (fn, t) => clock.later(fn, t);
  const steps = plan.orders.slice(0, 10);
  const rest = plan.orders.slice(10);
  const gap = Math.min(STEP, (CAP - LINE) / Math.max(1, steps.length + (rest.length ? 1 : 0)));
  const play = (o) => {
    state.pendingRows?.delete(o.order);
    $(`.outcome[data-order="${o.order}"]`)?.classList.remove('pending');
    if (o.status === 'MOVED') {
      addLeader(o, true);
      later(() => map.reveal(o.newSeats.filter((x) => pending.has(x))), LINE);
    }
  };
  for (let i = 0; i < steps.length; i++) later(() => play(steps[i]), i * gap);
  if (rest.length) later(() => rest.forEach(play), steps.length * gap);
  // resolves false at once if the sweep is cancelled (scenario toggle, clear, custom kill…)
  if (!(await clock.wait(Math.min(CAP, (steps.length + 1) * gap + LINE)))) return false;
  state.pendingRows = null;
  framePlan(plan);
  updateMapLabel();
  return true;
}

// After a plan, show where people go too, not only the killed block (m3).
function framePlan(plan) {
  const ids = plan.orders.flatMap((o) => [...o.killedSeats, ...o.newSeats]);
  const box = map.bbox(ids, 0);
  if (!box) return;
  const secs = [...new Set(ids.map((id) => map.seats[map.index.get(id)]?.section).filter(Boolean))];
  state.frameBox = map.union(box, map.sectionBox(secs));
  map.frame(state.frameBox, 3);
  drawScale();
}

function addLeader(o, animate) {
  const from = o.killedSeats;
  const tag = o.upgraded ? `↑ ${TIER_NAME[o.newTier]}` : null;
  map.addLeader(o.order, from, o.newSeats, { tag, animate });
}

async function clearPlan() {
  cancelSweep();
  closeWhy(false);
  try {
    await client.call('clearPlan');
    state.plan = null;
    map.clearLeaders();
    await refresh();
  } catch (e) { engineFailed(e); }
}

// ---------- why drawer ----------
async function openWhy(orderId) {
  let why;
  try { why = await client.call('why', { orderId }); } catch (e) { return engineFailed(e); }
  if (!why) return;
  state.why = why;
  state.selected = orderId;
  if (why.row.accessible) step('why');
  $$('.stub').forEach((b) => b.classList.toggle('sel', b.dataset.order === orderId));
  const o = why.row;
  const d = $('#drawer');
  clear(d);
  // drawer height from the workspace height (M-1): roomy at 1440x900, still fits 1280x720
  const ws = $('#view-workspace');
  ws.style.setProperty('--drawer-h', `${Math.round(Math.min(460, ws.clientHeight * 0.6))}px`);
  ws.classList.add('why-open');
  d.hidden = false;
  const close = h('button', { class: 'btn quiet', onclick: () => closeWhy(true), text: 'Esc · Close' });
  const title = h('h2', { id: 'why-title', tabindex: -1 }, `Why: ${o.order} · `, h('bdi', { text: o.customer }), ` · party of ${o.party}`, o.accessible ? [' · ', wheelchairMark()] : null);
  d.append(h('header', {}, title, close));
  const lanes = h('div', { class: 'lanes' });
  const hover = (node) => {
    if (!node) { map.ring(null); return; }
    if (node.label === 'Seat') map.ring(node.id);
    if (node.label === 'Section') map.outlineSections([node.id], 'focus');
  };
  // lane 1: kill chain
  if (why.killChain) {
    const c = fromRelatePath(why.killChain);
    c.nodes.forEach((x) => { if (x.label === 'Seat') x.tone = 'kill'; });
    c.edges[0].tone = 'kill';
    lanes.append(h('section', {}, h('h3', { class: 'label', text: '1 Who is affected' }), renderLane(c, { title: 'Kill chain', onHover: hover })));
  }
  // lane 2: new run, or rejection tally
  if (o.status === 'MOVED') {
    lanes.append(h('section', {},
      h('h3', { class: 'label', text: o.party === 1 ? `2 Where they go (1 free ${o.accessible ? 'accessible ' : ''}seat)` : `2 Where they go (${o.party} free seats in a row${o.accessible ? ', accessible + companion' : ''})` }),
      why.run ? renderLane(toneRun(fromRelatePath(why.run)), { title: 'New seat run', onHover: hover }) : null,
      o.kept ? h('p', { class: 'muted', text: `${o.kept} of the party keep their seats; ${o.party - o.kept} move next to them.` }) : null));
  } else {
    lanes.append(tally(o, why, hover));
  }
  // lane 3: section hop path
  const hopPath = why.hopPath;
  if (hopPath) {
    const nodes = hopPath.map((id, i) => ({ label: 'Section', id, title: id, sub: sectionTier(id), tone: i === hopPath.length - 1 ? 'new' : null }));
    const edges = hopPath.slice(1).map(() => ({ type: 'ADJACENT_TO', forward: true, tone: 'new' }));
    const hops = hopPath.length - 1;
    const tierNote = o.status === 'MOVED' ? (o.upgraded ? `upgrade to ${TIER_NAME[o.newTier]}` : `same tier (${TIER_NAME[o.newTier]})`) : `suggestion only (${TIER_NAME[o.suggestion?.tier] ?? ''})`;
    lanes.append(h('section', {}, h('h3', { class: 'label', text: '3 How far (sections away, shortest path in the section adjacency graph)' }),
      renderLane({ nodes, edges }, { title: 'Sections away', onHover: hover }),
      h('p', { class: 'muted', text: `${hops === 0 ? 'same section' : `${plural(hops, 'section')} away`} · ${tierNote}` })));
  }
  // cypher column
  const cy = h('div', { class: 'cypher' },
    h('h3', { class: 'label', text: 'Cypher' }),
    h('pre', { class: 'code q', tabindex: 0, 'aria-label': 'Cypher query' }, highlight(why.query)),
    h('pre', { class: 'code p', tabindex: 0, 'aria-label': 'Parameters' }, highlight(Object.entries(why.params).map(([k, v]) => `$${k} = ${JSON.stringify(v)}`).join('\n'))),
    h('div', { class: 'actions' },
      h('span', { class: 'muted num grow', text: `${plural(o.candidates?.length ?? 0, 'candidate')} · ${ms(o.candidatesMs ?? 0)}` }),
      h('button', { class: 'btn', onclick: () => navigator.clipboard?.writeText(why.query), text: 'Copy' }),
      h('button', { class: 'btn', onclick: () => openInConsole(why.query, why.params), text: 'Open in console' })));
  d.append(h('div', { class: 'cols' }, lanes, cy));
  fitDrawer(ws, d, lanes);
  // map: dim others, frame home + target with the drawer open
  const seats = orderSeats(orderId);
  map.highlight(seats);
  map.selectLeader(orderId, true);
  map.outlineSections(hopPath?.slice(1, -1) ?? [], 'hop');
  if (hopPath) map.outlineSections([hopPath.at(-1)], 'focus');
  if (hopPath && hopPath.length > 1) map.hopBadge(hopPath.at(-1), hopPath.length - 1);
  const rows = [...new Set(seats.map((x) => x.replace(/-\d+$/, '')))];
  map.seatNumbers(rows);
  const svgRect = $('#map').getBoundingClientRect();
  const inset = Math.max(0, svgRect.bottom - d.getBoundingClientRect().top);
  map.frame(map.union(map.bbox(seats, 0), map.sectionBox(hopPath ?? [])), 3, inset);
  drawScale();
  keepRowAboveDrawer(orderId, d);
  if (stacked()) d.scrollIntoView({ block: 'end' });
  title.focus({ preventScroll: true });
}

// Wheelchair mark as text, not a colour emoji (UI-DESIGN §4: no emoji; QA m15).
function wheelchairMark() {
  return h('span', { class: 'wc', title: 'Wheelchair user' }, '\u267F\uFE0E', h('span', { class: 'sr-only', text: ' wheelchair' }));
}

const stacked = () => window.matchMedia('(max-width: 1023px)').matches;

// Drawer height = what the lanes need (so all three lanes show at 1280x720),
// capped so the map keeps some room; the Cypher box takes what is left (QA r2-m1, r2-m5).
function fitDrawer(ws, d, lanes) {
  if (stacked()) return;
  const head = d.querySelector('header').offsetHeight;
  const sideBySide = getComputedStyle(d.querySelector('.cols')).gridTemplateColumns.split(' ').length > 1;
  const need = head + lanes.scrollHeight + 2 + (sideBySide ? 0 : 220);
  const h = Math.round(Math.max(300, Math.min(need, ws.clientHeight * (sideBySide ? 0.66 : 0.72))));
  ws.style.setProperty('--drawer-h', `${h}px`);
}

// Scroll the right panel (never the page) so the selected row sits above the drawer.
function keepRowAboveDrawer(orderId, d) {
  const row = $(`.stub[data-order="${orderId}"]`);
  const panel = $('#panel-orders');
  if (!row || stacked() || panel.hidden) return;
  const r = row.getBoundingClientRect(), p = panel.getBoundingClientRect(), top = d.getBoundingClientRect().top;
  if (r.bottom > top - 8) panel.scrollTop += r.bottom - top + 12;
  else if (r.top < p.top) panel.scrollTop -= p.top - r.top + 12;
}

function toneRun(c) {
  c.nodes.forEach((x) => { x.tone = 'new'; });
  c.edges.forEach((e) => { e.tone = 'new'; });
  return c;
}

function sectionTier(id) {
  return state.outline?.sections.find((x) => x.id === id)?.tier ?? '';
}

function tally(o, why, hover) {
  const c = o.census ?? {};
  const rows = [['taken', 'taken (sold)'], ['hold', 'held'], ['killed', 'killed'], ['tier', 'lower tier'], ['accessibility', 'no accessible seat']].filter(([k]) => c[k]);
  const max = Math.max(1, ...rows.map(([k]) => c[k]));
  const t = h('div', { class: 'tally num', role: 'list' });
  for (const [k, label] of rows) {
    t.append(h('span', { role: 'listitem', text: label }), h('span', {}, h('div', { class: `bar${k === 'tier' ? ' tier' : ''}`, 'data-w': c[k] })), h('span', { class: 'count', text: n(c[k]) }));
  }
  // bar widths via CSSOM (CSP: no inline style attributes)
  queueMicrotask(() => $$('.tally .bar', t).forEach((b) => { b.style.width = `${Math.max(2, (Number(b.dataset.w) / max) * 100)}%`; }));
  const sug = o.suggestion;
  void hover;
  return h('section', {},
    h('h3', { class: 'label', text: `2 Why no block (runs of ${o.party} adjacent seats within reach, by the first rule they fail)` }),
    h('p', {}, `${reasonText(o)} `, h('span', { class: 'mono', text: `(${o.reason})` })),
    t,
    sug ? h('p', {}, `Best lower-tier option: `, h('span', { class: 'mono', text: seatRange(sug.seats) }), ` (${TIER_NAME[sug.tier]}), shown on the map. A person decides.`) : h('p', { text: `${noSuggestionText(o) ?? 'No lower-tier option either'}. A person decides.` }));
}

function closeWhy(restoreFocus) {
  if (!state.why) return;
  const orderId = state.why.row.order;
  state.why = null;
  const d = $('#drawer');
  d.hidden = true;
  clear(d);
  $('#view-workspace').classList.toggle('why-open', false);
  map.highlight(null);
  map.ring(null);
  map.outlineSections([], 'hop');
  map.outlineSections([], 'focus');
  map.seatNumbers([]);
  map.hopBadge(null);
  map.selectLeader(null);
  if (state.frameBox) map.frame(state.frameBox, 5); else map.fit();
  drawScale();
  if (restoreFocus) $(`.stub[data-order="${orderId}"]`)?.focus();
}

function openInConsole(query, params) {
  $('#cy').value = query;
  $('#params').value = JSON.stringify(params);
  location.hash = '#/console';
}

// ---------- holds tab ----------
let holdsLoaded = false;
async function renderHolds() {
  const p = $('#panel-holds');
  if (holdsLoaded || state.engine !== 'ready') return;
  clear(p);
  let pf;
  try { pf = await client.call('preflight'); } catch (e) { return engineFailed(e); }
  holdsLoaded = true;
  p.append(h('section', { class: 'summary' },
    h('h2', { text: 'Hold pre-flight' }),
    h('p', { class: 'headline num', text: pf.soldUnderHold.length ? `${plural(pf.soldUnderHold.length, 'sold seat')} under an exclusive hold` : 'No sold seat sits under an active exclusive hold.' }),
    h('p', { class: 'sub', text: 'A hold can cover a section, a row or one seat. The graph walks the coverage down to the seat.' })));
  const ul = h('ul', { class: 'holds-list' });
  for (const r of pf.soldUnderHold) {
    // hold -> ... -> seat only (the ticket and order are named in the title), compact so it fits the panel (m2)
    const seatAt = r.chain.findIndex((x) => x.kind === 'node' && x.labels?.[0] === 'Seat');
    const c = fromRelatePath(r.chain.slice(0, seatAt + 1));
    const target = r.path[1];
    const go = () => frameHold(target, r.seat);
    ul.append(h('li', {}, h('div', { class: 'hold-row', role: 'button', tabindex: 0, 'aria-label': `Show ${r.seat} and the ${r.kind} hold coverage on the map`, onclick: go, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } } },
      h('div', { class: 'h1' }, `${cap(r.kind)} hold covers sold seat `, h('span', { class: 'mono', text: seatRange([r.seat]) }), ` (order ${r.order})`),
      renderLane(c, { title: `Hold coverage ${r.hold}`, compact: true }))));
  }
  p.append(ul);
  if (pf.doubleHold.length) {
    p.append(h('h3', { class: 'label', text: 'Seats under two exclusive holds' }));
    for (const d of pf.doubleHold) p.append(h('p', {}, h('span', { class: 'mono', text: seatRange([d.seat]) }), ` is covered by ${d.holds.join(' and ')}.`));
  }
}

function frameHold(target, seat) {
  const secs = state.outline.sections.map((x) => x.id);
  let box;
  if (secs.includes(target)) box = map.sectionBox([target]);
  else {
    const ids = map.seats.filter((x) => x.row === target || x.id === target).map((x) => x.id);
    box = map.bbox(ids.length ? ids : [seat], 0.5);
  }
  map.highlight([seat]);
  map.ring(seat);
  map.frame(box, 4);
  drawScale();
}

const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// ---------- export ----------
function updateExport() {
  $('#exp-plan').disabled = !state.plan;
  $('#exp-kill').disabled = !(state.impact && state.impact.killed > 0);
}
function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const scenarioTag = () => state.fixtures.filter((f) => f.active).map((f) => f.scenario).join('+') || 'none';
async function exportPlan() {
  const csv = await client.call('planCsv');
  if (csv) download(`reseat-plan-${scenarioTag()}.csv`, csv);
  $('#export').open = false;
}
async function exportKill() {
  download(`reseat-kill-sheet-${scenarioTag()}.csv`, await client.call('killSheetCsv'));
  $('#export').open = false;
}

// ---------- map chrome ----------
function drawScale() {
  const svg = $('#scalebar');
  if (!svg) return;
  requestAnimationFrame(() => {
    const mpp = map.metresPerPx();
    if (!isFinite(mpp) || mpp <= 0) return;
    const metres = [1, 2, 5, 10, 20].find((m) => m / mpp >= 60) ?? 20;
    const px = metres / mpp;
    clear(svg);
    svg.setAttribute('width', String(Math.ceil(px) + 2));
    svg.append(
      s('path', { d: `M1,4 V12 H${px + 1} V4 M${px / 2 + 1},8 V12`, fill: 'none', stroke: 'var(--ink-2)', 'stroke-width': 1.2 }));
    $('#scale-text').textContent = `0 – ${metres} m`;
  });
}

function updateMapLabel() {
  const imp = state.impact;
  const fx = state.fixtures.filter((f) => f.active).map((f) => f.scenario).join(' + ');
  let t = 'Seat map of Corniche Arena.';
  if (imp && fx) t += ` ${fx} on: ${plural(imp.killed, 'seat')} killed, ${n(imp.killedSold)} sold.`;
  if (state.plan) t += ` Plan: ${plural(state.plan.summary.moved, 'order')} moved, ${n(state.plan.summary.needsDecision)} need a decision.`;
  $('#map').setAttribute('aria-label', t);
}

// ---------- engine failures ----------
function engineFailed(e) {
  console.error(e);
  if (e instanceof EngineError && e.trap) {
    cancelSweep();
    state.engine = 'stopped';
    chip('stopped', 'Engine stopped');
    $('#map').classList.add('greyed');
    notice('#ws-notice', 'error', 'The engine stopped. Your scenario is kept.', { label: 'Restart engine', run: restartEngine });
    renderSwitches();
    return;
  }
  if (e instanceof StoppedError) {
    cancelSweep();
    if (e.timeout) {
      state.engine = 'restarting';
      chip('loading', 'Restarting Relate…');
      renderSwitches();
      notice('#ws-notice', 'info', `${e.message}. Restarting the engine and reloading the data…`);
    }
    return;
  }
  notice('#ws-notice', 'error', `Relate said: ${e.message}`);
}

async function restartEngine() {
  clear($('#ws-notice'));
  chip('loading', 'Restarting Relate…');
  try {
    const t0 = performance.now();
    await client.restart('trap');
    await afterRestart();
    notice('#ws-notice', 'info', `Engine restarted and data reloaded (${secs(performance.now() - t0)}). Scenario re-applied; the plan was cleared.`);
  } catch (e) { bootFailed(e); }
}

// After any restart (Stop, timeout, trap): re-apply the scenario switches and custom kill.
async function afterRestart() {
  await client.ready; // never talk to a worker that is still booting (M-2)
  cancelSweep();
  state.planning = false;
  state.info = client.info;
  state.engine = 'ready';
  $('#map').classList.remove('greyed');
  state.plan = null;
  holdsLoaded = false;
  map.clearLeaders();
  closeWhy(false);
  await client.call('setScenarios', { ids: [...(state.desired ?? state.active)] });
  if (state.customText) await client.call('customKill', { text: state.customText });
  state.info = await client.call('info');
  readyChip();
  await refresh();
}

async function afterReset(info) {
  cancelSweep();
  state.planning = false;
  state.info = info;
  state.active = new Set();
  state.desired = new Set();
  $('#kill-ids').value = '';
  state.customText = '';
  state.customIds = null;
  state.plan = null;
  holdsLoaded = false;
  map.clearLeaders();
  closeWhy(false);
  readyChip();
  await refresh({ frame: true });
}

// ---------- wiring ----------
function route() {
  const consoleView = location.hash === '#/console';
  $('#view-workspace').hidden = consoleView;
  $('#view-console').hidden = !consoleView;
  $('#nav-ws').toggleAttribute('aria-current', !consoleView);
  $('#nav-console').toggleAttribute('aria-current', consoleView);
  if (consoleView) $('#nav-console').setAttribute('aria-current', 'page'); else $('#nav-ws').setAttribute('aria-current', 'page');
  if (!consoleView) drawScale();
}

function selectTab(which) {
  const orders = which === 'orders';
  $('#tab-orders').setAttribute('aria-selected', String(orders));
  $('#tab-holds').setAttribute('aria-selected', String(!orders));
  $('#tab-orders').tabIndex = orders ? 0 : -1;
  $('#tab-holds').tabIndex = orders ? -1 : 0;
  $('#panel-orders').hidden = !orders;
  $('#panel-holds').hidden = orders;
  if (!orders) renderHolds();
}

$('#tab-orders').addEventListener('click', () => selectTab('orders'));
$('#tab-holds').addEventListener('click', () => selectTab('holds'));
$('.tabs[role="tablist"]').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const next = $('#tab-orders').getAttribute('aria-selected') === 'true' ? 'holds' : 'orders';
    selectTab(next);
    $(`#tab-${next}`).focus();
  }
});
$('#kill-apply').addEventListener('click', applyCustom);
$('#kill-clear').addEventListener('click', clearCustom);
$('#zoom-in').addEventListener('click', () => { map.zoomBy(1); drawScale(); });
$('#zoom-out').addEventListener('click', () => { map.zoomBy(-1); drawScale(); });
$('#zoom-fit').addEventListener('click', () => { map.fit(); drawScale(); });
$('#exp-plan').addEventListener('click', exportPlan);
$('#exp-kill').addEventListener('click', exportKill);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.why) closeWhy(true); });
window.addEventListener('hashchange', route);
window.addEventListener('resize', () => drawScale());
route();
boot();
