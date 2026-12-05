// Reseat app shell: boot, workspace (scenarios -> impact -> plan -> why), holds, export.
// All graph work happens in the engine worker; this file only draws.
// Layout and visuals: UI-REVIEW-2 §4 "S+" (hero strip, persistent Why card, whole-venue map).

import { EngineClient, EngineError, StoppedError } from '../engine/client.js';
import { SeatMap } from './map.js';
import { h, s, $, $$, clear, reducedMotion, isaIcon } from './dom.js';
import { n, ms, secs, seatRange, plural, reasonText, TIER_NAME, highlight, noSuggestionText } from './format.js';
import { renderLane, fromRelatePath, whyGraphModel, renderWhyGraph } from './chain.js';
import { initConsole } from './console.js';
import { SweepClock } from './sweep.js';

const params = new URLSearchParams(location.search);
const HOOKS = params.get('testhooks') === '1';

const state = {
  engine: 'loading',
  boot: { stage: 'wasm', frac: 0 },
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
  filter: 'all',
  steps: new Set(),
  lastMs: null,
  venue: null, // { seats, sold, held } before any change, for the idle hero
  kpi: {}, // last shown KPI values (count-up starts from here)
  desired: null, // scenario switches as clicked, applied in order (m1)
  epoch: 0, // bumped on every scenario / custom-kill / plan change; stale plan results are dropped
  whySeq: 0,
};
const stats = { calls: 0, times: [] };
const clock = new SweepClock();
let applyChain = Promise.resolve();

const map = new SeatMap($('#map'), { onSeatClick });
let client = null;

// ---------- engine chip, progress, live region ----------
function chip(kind, text) {
  $('#chip').dataset.state = kind;
  clear($('#chip-text')).textContent = text;
}
function readyChip() {
  const i = state.info;
  if (!i) return;
  $('#chip').dataset.state = 'ready';
  const t = clear($('#chip-text'));
  t.append(h('b', { text: `Relate WASM ${i.version}` }), h('span', { class: 'mid', text: ' running in this tab' }), ' ', h('span', { class: 'rest', text: `· ${n(i.nodes)} nodes · ${n(i.relationships)} rels` }));
  renderEngineCard();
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
  if (typeof x !== 'number') return;
  state.lastMs = x;
  stats.times.push(x);
  if (stats.times.length > 14) stats.times.shift();
  renderEngineCard();
}

// ---------- graph engine card (rail) ----------
function renderEngineCard() {
  const card = $('#enginecard');
  const ready = state.engine === 'ready';
  card.classList.toggle('ready', ready);
  $('#eng-live').textContent = ready ? 'LIVE' : state.engine === 'stopped' ? 'STOPPED' : 'LOADING';
  if (state.info) {
    $('#eng-nodes').textContent = n(state.info.nodes);
    $('#eng-rels').textContent = n(state.info.relationships);
  }
  $('#eng-calls').textContent = n(stats.calls);
  $('#eng-ms').textContent = state.lastMs === null ? '–' : state.lastMs < 1 ? '<1 ms' : ms(state.lastMs);
  const spark = clear($('#spark'));
  const max = Math.max(1, ...stats.times);
  stats.times.forEach((t, i) => {
    const bar = h('i', { class: i === stats.times.length - 1 ? 'hi' : null });
    bar.style.height = `${Math.max(8, Math.round((t / max) * 100))}%`;
    spark.append(bar);
  });
  spark.title = 'Recent engine timings (ms)';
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
  renderHero();
  renderWhy();
  renderTour();
  try {
    const outline = await fetch('data/outline.json').then((r) => r.json());
    state.outline = outline;
    $('#event').textContent = outline.venue.name.replace(/\s*\(fictional\)/, '');
    $('#event-meta').textContent = outline.event;
    map.drawOutline(outline);
    drawScale();
    renderSwitches();
    renderMapTop();
    renderTour();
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
        state.boot = { stage: 'wasm', frac: p.loaded / t };
        chip('loading', `Loading Relate (WASM) into this tab… ${Math.round(100 * (p.loaded / t))}%`);
        progress(0.8 * (p.loaded / t));
      } else if (p.stage === 'data') {
        state.boot = { stage: 'data', frac: 0 };
        chip('loading', 'Fetching Corniche Arena data…');
        progress(0.82);
      } else if (p.stage === 'graph') {
        state.boot = { stage: 'graph', frac: 0 };
        chip('loading', 'Loading Corniche Arena into Relate…');
        progress(0.9);
      }
      renderHero();
    },
  });
  // count every request to the engine for the engine card (console included)
  const rawCall = client.call.bind(client);
  client.call = (...a) => { stats.calls++; renderEngineCard(); return rawCall(...a); };
  const t0 = performance.now();
  try {
    state.info = await client.start();
  } catch (e) {
    return bootFailed(e);
  }
  progress(1);
  setTimeout(() => progress(0), 400);
  state.engine = 'ready';
  state.bootMs = performance.now() - t0;
  took(state.info.elapsed_ms);
  // the chip turns "ready" only once the seat map and switches are usable (R2: cold-load clicked S1 too early)
  chip('loading', 'Drawing the seat map…');
  const geo = await client.call('geometry');
  map.setGeometry(geo.seats);
  await refresh();
  readyChip();
  announce(`Relate loaded in ${secs(state.bootMs)}`);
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
    h('p', { text: 'Verified in desktop Chrome. Firefox, Safari and Edge are untested. The demo needs WebAssembly and module Web Workers.' }),
    h('p', {}, h('a', { href: 'cli.html', text: 'Other ways to run it (Node.js tests, optional CLI) →' })),
  );
  $('#mapwrap').append(panel);
  renderPanel();
  renderHero();
  renderEngineCard();
}

// ---------- data refresh ----------
async function refresh({ frame = false } = {}) {
  const before = new Set((state.states ?? []).filter((x) => x.state === 'killed').map((x) => x.id));
  const [fixtures, states, impact] = await Promise.all([
    client.call('fixtures'), client.call('seatStates'), client.call('impact'),
  ]);
  state.fixtures = fixtures;
  state.states = states;
  state.impact = impact;
  took(impact.elapsed_ms);
  state.active = new Set(fixtures.filter((f) => f.active && f.kind !== 'custom').map((f) => f.id));
  if (!state.desired || sameSet([...state.active], state.desired)) state.desired = new Set(state.active);
  if (!state.venue && !fixtures.some((f) => f.active)) {
    state.venue = { seats: states.length, sold: states.filter((x) => x.state === 'sold').length, held: states.filter((x) => x.state === 'held').length };
    $('#event-meta').textContent = `${state.outline?.event ?? ''} · ${n(state.venue.seats)} seats · ${n(state.venue.sold)} sold`;
  }
  drawSeats();
  renderSwitches();
  renderPanel();
  renderHero();
  renderWhy();
  renderTour();
  renderMapTop();
  updateExport();
  updateMapLabel();
  const killedNow = states.filter((x) => x.state === 'killed').map((x) => x.id);
  const fresh = killedNow.filter((id) => !before.has(id));
  map.hitMarkers(killedNow, frame && fresh.length > 0);
  if (frame) {
    // whole venue in view, never an auto-crop (S+ b); the new kills flash in seat order
    map.fit();
    drawScale();
    map.flashKills(fresh);
  }
}

function killedSold() {
  return new Set((state.impact?.rows ?? []).flatMap((r) => r.killedSeats));
}

function suggestedSeats() {
  return new Set((state.plan?.orders ?? []).flatMap((o) => o.suggestion?.seats ?? []));
}

function drawSeats(pending = new Set()) {
  const sold = killedSold();
  const unsold = new Set(state.states.filter((x) => x.state === 'killed' && !sold.has(x.id)).map((x) => x.id));
  const customSeats = state.states.filter((x) => x.state === 'killed').map((x) => x.id);
  map.drawFixtures(state.fixtures, customSeats.filter((id) => isCustomKill(id)));
  map.setStates(state.states, { unsoldKilled: unsold, pending, suggested: state.pendingRows ? new Set() : suggestedSeats() });
  map.dimSections(affectedSections());
}

// Sections the change touches: killed seats, plus new and suggested seats once a plan exists.
function affectedSections() {
  const killed = (state.states ?? []).filter((x) => x.state === 'killed').map((x) => x.id);
  if (!killed.length) return null;
  const ids = [...killed, ...(state.plan?.orders ?? []).flatMap((o) => [...(o.newSeats ?? []), ...(o.suggestion?.seats ?? [])])];
  return map.sectionsOf(ids);
}

function isCustomKill(id) {
  return state.customIds?.has(id) ?? false;
}

// ---------- hero strip (§3 p1, §4.5) ----------
const activeFixtures = () => state.fixtures.filter((f) => f.active);
const shortName = (f) => (f.kind === 'custom' ? 'Custom kill' : f.name.replace(/\s*\(.*\)$/, ''));
const where = (f) => f.name.match(/\(([^)]+)\)/)?.[1] ?? '';

function renderHero() {
  const el = $('#hero');
  const focusedPropose = document.activeElement?.id === 'propose';
  clear(el);
  const left = h('div', { class: 'hl' });
  const kpis = h('div', { class: 'kpis num' });
  const syn = h('p', { class: 'syn-m', text: 'Synthetic venue, people and orders. No real customer data.' });
  el.append(left, kpis);

  if (state.engine !== 'ready' || !state.impact) {
    if (state.engine === 'stopped') {
      left.append(h('div', { class: 'eyebrow' }, h('span', { class: 'tapechip idle', text: 'Engine stopped' })),
        h('h1', { text: 'Relate is not running in this tab.' }),
        h('p', { text: 'See the panel on the map for the cause and what to try next.' }), syn);
      return;
    }
    const st = state.boot.stage;
    const order = ['wasm', 'data', 'graph'];
    const at = order.indexOf(st);
    const stepCls = (k) => (order.indexOf(k) < at ? 'done' : order.indexOf(k) === at ? 'now' : null);
    left.append(
      h('div', { class: 'eyebrow' }, h('span', { class: 'tapechip idle', text: 'Loading' }), h('span', { class: 'label', text: 'Relate graph database · WebAssembly · this tab' })),
      h('h1', {}, 'When the rig changes after on-sale, Reseat finds every sold seat it kills ', h('strong', { text: 'and reseats each party together.' })),
      h('p', { text: 'Every answer is a Cypher query over a graph that runs here, in a Web Worker. No server, no account.' }),
      h('ol', { class: 'steps-load', 'aria-label': 'Loading steps' },
        h('li', { class: stepCls('wasm'), text: st === 'wasm' && state.boot.frac ? `Downloading Relate · ${Math.round(state.boot.frac * 100)}%` : 'Downloading Relate' }),
        h('li', { class: stepCls('data'), text: 'Fetching the venue' }),
        h('li', { class: stepCls('graph'), text: 'Building the graph' })),
      syn);
    return;
  }

  const imp = state.impact;
  const fx = activeFixtures();
  if (!fx.length) {
    const v = state.venue;
    left.append(
      h('div', { class: 'eyebrow' }, h('span', { class: 'tapechip idle', text: 'Ready' }), h('span', { class: 'label', text: `${state.outline?.event ?? ''} · tickets on sale` })),
      h('h1', {}, 'The rig changed after tickets went on sale. ', h('strong', { text: 'Pick a change to see who loses their seat.' })),
      h('p', {}, `Relate ${state.info.version} loaded `, h('span', { class: 'mono', text: `${n(state.info.nodes)} nodes · ${n(state.info.relationships)} relationships` }), state.bootMs ? ` in this tab in ${secs(state.bootMs)}.` : ' in this tab.'),
      syn);
    if (v) kpis.append(kpi('seats', v.seats, 'seats in the venue'), kpi('sold', v.sold, 'sold'), kpi('held', v.held, 'held (sponsor, house)'));
    return;
  }

  const scen = fx.map((f) => (f.kind === 'custom' ? 'Custom' : f.scenario));
  left.append(h('div', { class: 'eyebrow' },
    ...fx.map((f) => h('span', { class: 'tapechip' }, h('i', { 'aria-hidden': 'true' }), f.kind === 'custom' ? 'Custom kill' : `${f.scenario} · ${shortName(f)}`)),
    fx.length === 1 && f0Where(fx[0]) ? h('span', { class: 'label', text: `${f0Where(fx[0])} · added after on-sale` }) : null));
  const subject = fx.length === 1 ? (fx[0].kind === 'custom' ? 'The custom kill removes' : `The ${shortName(fx[0]).toLowerCase()} kills`) : `${scen.join(' + ')} kill`;
  const soldPart = imp.killedSold === imp.killed ? `${plural(imp.killed, 'seat')}, all of them sold.` : `${plural(imp.killed, 'seat')}, ${n(imp.killedSold)} of them sold.`;
  const h1 = h('h1', {}, `${subject} `, h('em', { text: soldPart }));
  const plan = state.plan && !state.pendingRows ? state.plan : null;
  if (imp.orders === 0) {
    h1.append(h('br'), 'Nobody needs to move.');
  } else if (plan) {
    const sm = plan.summary;
    h1.append(h('br'), h('strong', { text: `${n(sm.moved)} of ${plural(sm.affected, 'party', 'parties')}` }),
      ` reseated together${sm.upgraded ? `, ${n(sm.upgraded)} upgraded` : ', same tier'}.`);
  } else {
    h1.append(h('br'), h('strong', { text: `${plural(imp.orders, 'order')} · ${plural(imp.people, 'person', 'people')}` }), ' need new seats.');
  }
  left.append(h1);
  const proof = h('p', {}, 'One graph walk ', h('span', { class: 'mono', text: 'Fixture → Seat ← Ticket ← Order ← Customer' }));
  if (plan) proof.append(', then the nearest free run per party ', h('span', { class: 'mono num nowrap', text: `· ${ms(plan.ms)}` }));
  else proof.append(' ', h('span', { class: 'mono num nowrap', text: `· ${ms(imp.elapsed_ms ?? 0)}` }));
  left.append(h('div', { class: 'proofrow' }, proof), syn);

  kpis.append(kpi('orders', imp.orders, `orders · ${plural(imp.people, 'person', 'people')}`, 'kill'));
  kpis.append(kpi('wc', imp.accessibleOrders, imp.accessibleOrders === 1 ? 'wheelchair party' : 'wheelchair parties', null, wheelchairMark(20)));
  if (plan) {
    const sm = plan.summary;
    kpis.append(kpi('moved', sm.moved, sm.upgraded ? `together · ${n(sm.upgraded)} upgraded` : 'together, same tier', 'new', null, sm.affected));
    kpis.append(kpi('dec', sm.needsDecision, sm.needsDecision === 1 ? 'needs a person' : 'need a person', 'dec'));
  } else if (imp.orders > 0) {
    // before a plan: no placeholder dashes; the 4th tile is the Propose call to action (S+ R1 item 3)
    kpis.append(kpi('killed', imp.killed, `seats killed · ${n(imp.killedSold)} sold`, 'kill'));
    if (state.plan) {
      kpis.append(h('div', { class: 'kpi busy', role: 'status' }, h('span', { class: 't', text: `Placing ${plural(imp.orders, 'party', 'parties')}…` })));
    } else {
      const busy = !!state.planning;
      const btn = h('button', { class: 'kpi cta', id: 'propose', onclick: propose, 'aria-disabled': busy ? 'true' : null, 'aria-busy': busy ? 'true' : null,
        title: 'Finds a free block for every party: together, same tier or better, accessible seats kept, holds never touched' },
        h('span', { class: 't', text: busy ? `Planning ${plural(imp.orders, 'order')}…` : 'Propose reseats →' }),
        h('span', { class: 's', text: 'nearest free run per party' }));
      kpis.append(btn);
      if (focusedPropose) queueMicrotask(() => $('#propose')?.focus({ preventScroll: true }));
    }
  }
}

const f0Where = (f) => (f.kind === 'custom' ? '' : where(f).replace(/^Sec /, 'Section '));

// KPI tile; the number counts up from the last shown value (§4.4).
function kpi(key, value, label, tone = null, mark = null, of = null) {
  const b = h('b', {});
  const num = h('span', {});
  b.append(num);
  if (mark) b.append(' ', mark);
  if (of !== null) b.append(h('small', { text: `/${n(of)}` }));
  const tile = h('div', { class: `kpi${tone ? ' ' + tone : ''}` }, b, h('span', { text: label }));
  if (value === null) { num.textContent = '–'; delete state.kpi[key]; return tile; }
  const from = state.kpi[key] ?? 0;
  state.kpi[key] = value;
  countUp(num, from, value);
  if (of !== null) {
    const bar = h('i', {});
    tile.append(h('div', { class: 'bar', 'aria-hidden': 'true' }, bar));
    setTimeout(() => { bar.style.width = `${of ? Math.round((value / of) * 100) : 0}%`; }, 30);
  }
  return tile;
}

function countUp(el, from, to) {
  if (from === to || reducedMotion()) { el.textContent = n(to); return; }
  const t0 = performance.now(), D = 400;
  const tick = (t) => {
    const k = Math.min(1, (t - t0) / D);
    const e = 1 - (1 - k) ** 3;
    el.textContent = n(Math.round(from + (to - from) * e));
    if (k < 1 && el.isConnected) requestAnimationFrame(tick);
  };
  el.textContent = n(from);
  requestAnimationFrame(tick);
  // rAF does not run in a background tab: make sure the final value lands anyway
  setTimeout(() => { el.textContent = n(to); }, D + 120);
}

// ---------- map top bar: tier chips + spotlight ----------
function renderMapTop() {
  const top = clear($('#maptop'));
  const secs2 = state.outline?.sections ?? [];
  const byTier = new Map();
  for (const x of secs2) { if (!byTier.has(x.tier)) byTier.set(x.tier, []); byTier.get(x.tier).push(x); }
  for (const tier of ['PLAT', 'GOLD', 'SILVER']) {
    const list = byTier.get(tier);
    if (!list) continue;
    const ids = list.map((x) => x.id);
    const text = ids.every((id) => /^FL/.test(id)) ? 'floor' : compactIds(ids);
    top.append(h('span', { class: 'tier' }, h('i', { class: tier, 'aria-hidden': 'true' }), `${TIER_NAME[tier]} · ${text}`));
  }
  const aff = affectedSections();
  if (aff?.size) {
    const ids = [...aff].sort();
    const num = ids.filter((x) => /^\d+$/.test(x)), other = ids.filter((x) => !/^\d+$/.test(x));
    const label = `Affected: ${[...other, num.length ? `Sec ${compactIds(num)}` : null].filter(Boolean).join(', ')}`;
    // user-triggered only: framing never happens on its own (S+ b); Fit returns to the whole venue (S+ R1 item 1)
    top.append(h('button', { class: 'tier spot', type: 'button', 'aria-label': `${label}. Zoom the map to these sections`, onclick: () => zoomAffected(ids) },
      h('i', { 'aria-hidden': 'true' }), label, h('span', { class: 'z', 'aria-hidden': 'true', text: ' · Zoom ⤢' })));
  }
}

function zoomAffected(ids) {
  const box = map.sectionBox(ids);
  if (!box) return;
  map.frame(box, 2);
  drawScale();
}

// ['101','102','103','108'] -> '101–103, 108'
function compactIds(ids) {
  const nums = ids.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < nums.length;) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(j > i ? `${nums[i]}–${nums[j]}` : `${nums[i]}`);
    i = j + 1;
  }
  return out.join(', ');
}

// ---------- left rail: tour ----------
function renderTour() {
  const s1 = state.fixtures.find((f) => f.id === 'FX-S1') ?? state.outline?.fixtures?.find((f) => f.id === 'FX-S1');
  if (s1) $('#step-s1-sub').textContent = `${shortName(s1)} · ${where(s1)}`;
  // the tour follows the current state, so Clear plan, Stop, Reset or switching a change off un-tick it (QA m8)
  const planShown = !!state.plan && !state.pendingRows;
  const sm = planShown ? state.plan.summary : null;
  $('#step-propose-sub').textContent = sm ? `${n(sm.moved)} of ${plural(sm.affected, 'party', 'parties')} moved together` : 'Every party moved together, if it fits';
  const done = new Set();
  if (state.fixtures.some((f) => f.active && f.kind !== 'custom')) done.add('s1');
  if (planShown) done.add('propose');
  if (planShown && state.whyAskedFor === state.plan) done.add('why');
  const ready = state.engine === 'ready';
  const can = {
    s1: ready && !state.active.has('FX-S1'),
    propose: ready && !!state.impact?.orders && !state.plan && !state.planning,
    why: ready && !!state.plan && !state.pendingRows,
  };
  const order = ['s1', 'propose', 'why'];
  const now = order.find((k) => !done.has(k));
  for (const li of $$('#try li')) {
    const k = li.dataset.step;
    li.classList.toggle('done', done.has(k));
    li.classList.toggle('now', k === now);
    $('.sdot', li).textContent = done.has(k) ? '✓' : String(order.indexOf(k) + 1);
    const b = $('button', li);
    if (can[k]) b.removeAttribute('aria-disabled'); else b.setAttribute('aria-disabled', 'true');
    if (k === now) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  }
  $('#try-count').textContent = `${Math.min(3, done.size + (now ? 1 : 0))} of 3`;
}

$('#step-s1').addEventListener('click', () => { if (state.engine === 'ready' && !state.active.has('FX-S1')) toggleScenario('FX-S1'); });
$('#step-propose').addEventListener('click', () => { if (state.impact?.orders && !state.plan) propose(); });
$('#step-why').addEventListener('click', () => {
  if (!state.plan || state.pendingRows) return;
  const o = state.plan.orders.find((x) => x.accessible) ?? state.plan.orders[0];
  if (o) selectWhy(o.order, { focus: true });
});

// ---------- left rail: production change cards ----------
function renderSwitches() {
  const ul = $('#switches');
  const focused = document.activeElement?.dataset?.fx;
  clear(ul);
  const list = state.fixtures.length ? state.fixtures.filter((f) => f.kind !== 'custom') : (state.outline?.fixtures ?? []);
  const want = state.desired ?? state.active;
  const nothingOn = !want.size && !state.fixtures.some((f) => f.active);
  for (const f of list) {
    const on = want.has(f.id);
    const btn = h('button', {
      class: `switch${nothingOn && f.id === 'FX-S1' && state.engine === 'ready' ? ' suggest' : ''}`, role: 'switch', 'aria-checked': String(on), disabled: state.engine !== 'ready' ? true : null, 'data-fx': f.id,
      'aria-label': `${f.scenario} ${shortName(f)}, ${where(f)}${f.seats !== undefined ? `, kills ${plural(f.seats, 'seat')}, ${n(f.sold)} sold` : ''}`,
      onclick: () => toggleScenario(f.id),
    },
      miniVenue(f),
      h('span', { class: 'txt' },
        h('span', { class: 'title', text: shortName(f) }),
        h('span', { class: 'meta', text: `${f.scenario} · ${where(f)}` }),
        f.seats !== undefined ? h('span', { class: 'hit num' }, on ? '✕ ' : '', `${plural(f.seats, 'seat')} · ${n(f.sold)} sold`) : null),
      h('span', { class: 'tog', 'aria-hidden': 'true' }));
    ul.append(h('li', {}, btn));
    if (focused === f.id) btn.focus();
  }
  const custom = state.fixtures.find((f) => f.kind === 'custom' && f.active);
  const cs = $('#custom-status');
  cs.hidden = !custom;
  cs.textContent = custom ? `Custom kill on · ${plural(custom.seats, 'seat')} · ${n(custom.sold)} sold` : '';
}

// Tiny venue thumbnail with the fixture in tape yellow and the sections it touches tinted.
function miniVenue(f) {
  const o = state.outline;
  const svg = s('svg', { class: 'mini', viewBox: '-37 -10 74 76', 'aria-hidden': 'true' });
  if (!o) return svg;
  svg.append(s('rect', { class: 'm-stage', x: o.stage.x, y: o.stage.y, width: o.stage.w, height: o.stage.h, rx: 1 }));
  const fx = o.fixtures.find((x) => x.id === f.id) ?? f;
  const hit = (sec) => fx.x !== undefined && fx.x < sec.x + sec.w && fx.x + fx.w > sec.x && fx.y < sec.y + sec.h && fx.y + fx.h > sec.y;
  for (const sec of o.sections) svg.append(s('rect', { class: `m-sec${hit(sec) ? ' hit' : ''}`, x: sec.x, y: sec.y, width: sec.w, height: sec.h, rx: 1.2 }));
  if (fx.x !== undefined) svg.append(s('rect', { class: 'm-fx', x: fx.x - 1.4, y: fx.y - 1.4, width: fx.w + 2.8, height: fx.h + 2.8, rx: 1 }));
  return svg;
}

// Clicks update the wanted set at once and are applied to the engine in order,
// so quick clicks on S1, S2, S3 all count (m1).
function toggleScenario(id) {
  if (state.engine !== 'ready') return;
  const next = new Set(state.desired ?? state.active);
  if (next.has(id)) next.delete(id); else next.add(id);
  state.desired = next;
  cancelSweep();
  clearWhy();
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
  void k; // kept for call sites; the tour is derived from state (renderTour)
  renderTour();
}

async function applyCustom() {
  const text = $('#kill-ids').value;
  const err = $('#kill-err');
  err.textContent = '';
  try {
    cancelSweep();
    clearWhy();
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
    clearWhy();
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

// ---------- right column: plan list ----------
const shortRange = (ids) => seatRange(ids).replace(/ · /g, ' ');

function renderPanel() {
  const p = $('#panel-orders');
  const ae = document.activeElement;
  // keep keyboard focus in place across re-renders (mouse clicks don't move focus)
  const kb = ae && ae !== document.body && ae.matches(':focus-visible');
  const tools = $('#plan-tools');
  const focusOrder = kb && (p.contains(ae) || tools.contains(ae)) ? ae.dataset?.order ?? (ae.dataset?.filter ? `*filter:${ae.dataset.filter}` : null) : (kb && ae.id === 'propose' && state.plan ? '*first' : null);
  clear(p);
  clear(tools);
  queueMicrotask(() => {
    if (!focusOrder) return;
    let el;
    if (focusOrder === '*first') el = $('.stub', p);
    else if (focusOrder.startsWith('*filter:')) el = $(`.fchip[data-filter="${focusOrder.slice(8)}"]`, tools);
    else el = $(`.stub[data-order="${focusOrder}"]`, p);
    el?.focus({ preventScroll: true });
  });
  $('#tab-orders').textContent = state.impact?.orders ? `Reseat plan · ${n(state.impact.orders)}` : 'Reseat plan';
  if (state.engine !== 'ready' || !state.impact) {
    p.append(h('div', { class: 'empty' }, h('p', { text: state.engine === 'stopped' ? 'The engine is not running.' : 'Loading the venue into Relate…' })));
    return;
  }
  const imp = state.impact;
  const activeFx = activeFixtures();
  if (!activeFx.length) {
    const v = state.venue;
    p.append(h('div', { class: 'empty' },
      h('p', { text: 'No production change is on yet. Switch one on to see which sold seats it kills; the affected orders appear here.' }),
      v ? h('p', { class: 'num', text: `Venue: ${n(v.seats)} seats · ${n(v.sold)} sold · ${n(v.held)} held` }) : null));
    return;
  }
  const sum = h('section', { class: 'summary' });
  p.append(sum);
  if (imp.orders === 0) {
    sum.append(h('h2', { text: 'Nobody to move' }), h('p', { class: 'sub', text: `${activeFx.map((f) => (f.kind === 'custom' ? 'Custom kill' : f.scenario)).join(' + ')} kills ${plural(imp.killed, 'seat')}. None were sold, so nobody needs to move.` }));
    return;
  }
  // One header row (S+ R1 item 4a): the tabs carry the count, filter chips and Clear plan sit
  // beside them; the hero KPIs already show the totals, so the summary text is for screen readers.
  const plan = state.plan;
  sum.classList.add('sr-only');
  sum.append(h('h2', { text: plan ? 'Proposed moves' : 'Affected orders' }), h('span', { text: ` ${plural(imp.orders, 'order')}. ` }));
  const planBy = new Map((plan?.orders ?? []).map((o) => [o.order, o]));
  if (plan && !state.pendingRows) {
    const counts = { all: imp.rows.length, moved: plan.orders.filter((o) => o.status === 'MOVED').length, decide: plan.orders.filter((o) => o.status !== 'MOVED').length };
    const chips = h('div', { class: 'fchips', role: 'group', 'aria-label': 'Filter orders' });
    for (const [k, label] of [['all', 'All'], ['moved', 'Together'], ['decide', 'Decide']]) {
      if (k !== 'all' && !counts[k]) continue;
      chips.append(h('button', { class: `fchip${k === 'decide' ? ' decide' : ''}`, 'data-filter': k, 'aria-pressed': String(state.filter === k), onclick: () => { state.filter = k; renderPanel(); } }, `${label} `, h('i', { text: n(counts[k]) })));
    }
    tools.append(chips, h('button', { class: 'btn sm', onclick: clearPlan, title: 'Clear plan', 'aria-label': 'Clear plan', text: 'Clear' }));
    tools.hidden = $('#tab-orders').getAttribute('aria-selected') !== 'true';
    const sm = plan.summary;
    sum.append(h('p', { class: 'sub num', text: `${n(sm.movedSameTier)} moved together · ${n(sm.upgraded)} upgraded · ${plural(sm.needsDecision, 'needs a decision', 'need a decision')}` }));
  } else if (!plan) {
    sum.append(h('p', { class: 'sub num', text: `${plural(imp.killed, 'seat')} killed: ${n(imp.killedSold)} sold · ${n(imp.killedUnsold)} unsold. Propose reseats to find new seats.` }));
  }
  const ul = h('ul', { class: 'orders', 'aria-label': 'Affected orders' });
  for (const r of imp.rows) {
    const o = planBy.get(r.order);
    const show = !plan || state.pendingRows || state.filter === 'all' || (state.filter === 'moved' ? o?.status === 'MOVED' : o?.status !== 'MOVED');
    ul.append(h('li', { hidden: show ? null : true }, orderStub(r, o)));
  }
  p.append(ul);
}

function orderStub(r, o) {
  const tags = [];
  if (r.accessible) tags.push(h('span', { class: 'tag' }, wheelchairMark(), ' access'));
  if (r.vip) tags.push(h('span', { class: 'tag', text: 'VIP' }));
  const decide = o && o.status !== 'MOVED';
  if (decide) tags.push(h('span', { class: 'tag decide', text: `▲ no ${TIER_NAME[o.oldTier] ?? ''} run` }));
  const mv = h('span', { class: 'mv' }, h('span', { class: `from${o ? ' struck' : ''}`, text: shortRange(r.killedSeats) }));
  if (o) {
    const out = h('span', { class: `outcome${state.pendingRows?.has(r.order) ? ' pending' : ''}`, 'data-order': r.order }, h('span', { class: 'arrow', 'aria-hidden': 'true', text: '→' }));
    if (o.status === 'MOVED') out.append(h('span', { class: 'badge', text: `${shortRange(o.newSeats)}${o.upgraded ? ` ↑${TIER_NAME[o.newTier]}` : ''}` }));
    else if (o.suggestion) out.append(h('span', { class: 'badge decide', text: `${shortRange(o.suggestion.seats)} ?` }));
    else out.append(h('span', { class: 'badge decide', text: noSuggestionText(o) ?? 'no block' }));
    mv.append(out);
  }
  const btn = h('button', {
    class: `stub${decide ? ' decide' : ''}${state.selected === r.order ? ' sel' : ''}`, 'data-order': r.order,
    'aria-label': `${r.order}, ${r.customer}, party of ${r.party}${r.accessible ? ', wheelchair' : ''}${o ? `, ${o.status === 'MOVED' ? `moved to ${seatRange(o.newSeats)}` : 'needs a decision'}. Press Enter for why` : ''}`,
    'aria-pressed': o ? String(state.selected === r.order) : null,
    onclick: () => (o ? selectWhy(r.order, { focus: true }) : focusOrder(r.order)),
    onmouseenter: () => focusOrder(r.order, true), onmouseleave: () => unfocusOrder(),
    onfocus: () => focusOrder(r.order, true), onblur: () => unfocusOrder(),
  },
    h('span', { class: `av c${avatarTone(r.order)}`, 'aria-hidden': 'true', text: initialsOf(r.customer) }),
    h('span', { class: 'who' },
      h('bdi', { class: 'cust', dir: 'auto', text: r.customer }),
      h('span', { class: 'sub' }, h('span', { class: 'mono', text: r.order }), `· ${r.party} ppl`, tags)),
    mv);
  return btn;
}

const initialsOf = (name) => String(name ?? '').trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? '').join('').toUpperCase();
const avatarTone = (id) => [...String(id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 6;

function orderSeats(orderId) {
  const r = state.impact?.rows.find((x) => x.order === orderId);
  const o = state.plan?.orders.find((x) => x.order === orderId);
  return [...(r?.killedSeats ?? []), ...(o?.oldSeats ?? []), ...(o?.newSeats ?? []), ...(o?.suggestion?.seats ?? [])];
}

// hover / focus preview on the map; the selected order comes back on leave
function focusOrder(orderId, hover = false) {
  map.highlight(orderSeats(orderId));
  map.selectLeader(orderId);
  if (!hover) {
    state.selected = orderId;
    $$('.stub').forEach((b) => b.classList.toggle('sel', b.dataset.order === orderId));
  }
}
function unfocusOrder() {
  if (state.why) return whyOnMap();
  if (state.selected && state.impact?.rows.some((r) => r.order === state.selected)) {
    map.highlight(orderSeats(state.selected));
    map.selectLeader(state.selected);
    return;
  }
  map.highlight(null);
  map.selectLeader(null);
}

// ---------- plan + sweep ----------
async function propose() {
  if (state.planning || !state.impact?.orders) return;
  state.planning = true;
  // aria-disabled (not disabled) so keyboard focus stays on the tile
  renderHero();
  try {
    cancelSweep();
    const epoch = state.epoch;
    const plan = await client.call('plan', {}, { timeoutMs: 120000 });
    if (epoch !== state.epoch) return; // the scenario changed while planning: drop this plan
    state.plan = plan;
    state.filter = 'all';
    took(plan.ms);
    state.states = await client.call('seatStates');
    if (epoch !== state.epoch) return;
    step('propose');
    const finished = await sweep(plan);
    const sm = plan.summary;
    if (finished) {
      announce(`Plan ready: ${n(sm.moved)} moved, ${n(sm.upgraded)} upgraded, ${plural(sm.needsDecision, 'needs a decision', 'need a decision')}`);
      autoSelectWhy(epoch);
    }
  } catch (e) { engineFailed(e); } finally {
    state.planning = false;
    if (!state.plan) renderHero();
    renderTour();
  }
}

// Arcs draw on one party at a time, new seats pop (§4.4). Reduced motion: all at once.
async function sweep(plan) {
  const moved = plan.orders.filter((o) => o.status === 'MOVED');
  const animate = !reducedMotion();
  map.clearLeaders();
  if (!animate) {
    state.pendingRows = null;
    drawSeats();
    renderAll();
    for (const o of plan.orders) addLeader(o, false);
    return true;
  }
  const pending = new Set(moved.flatMap((o) => o.newSeats.filter((s2) => !o.oldSeats.includes(s2))));
  state.pendingRows = new Set(plan.orders.map((o) => o.order));
  drawSeats(pending);
  renderPanel();
  renderHero();
  updateExport();
  const STEP = 140, CAP = 1600, LINE = 300;
  const later = (fn, t) => clock.later(fn, t);
  const steps = plan.orders.slice(0, 10);
  const rest = plan.orders.slice(10);
  const gap = Math.min(STEP, (CAP - LINE) / Math.max(1, steps.length + (rest.length ? 1 : 0)));
  const play = (o) => {
    state.pendingRows?.delete(o.order);
    $(`.outcome[data-order="${o.order}"]`)?.classList.remove('pending');
    addLeader(o, true);
    if (o.status === 'MOVED') later(() => map.reveal(o.newSeats.filter((x) => pending.has(x)), true), LINE);
  };
  for (let i = 0; i < steps.length; i++) later(() => play(steps[i]), i * gap);
  if (rest.length) later(() => rest.forEach(play), steps.length * gap);
  // resolves false at once if the sweep is cancelled (scenario toggle, clear, custom kill…)
  if (!(await clock.wait(Math.min(CAP, (steps.length + 1) * gap + LINE)))) return false;
  state.pendingRows = null;
  drawSeats(); // suggested seats get their amber dashed ring now
  renderAll();
  return true;
}

function renderAll() {
  renderPanel();
  renderHero();
  renderWhy();
  renderTour();
  renderMapTop();
  updateExport();
  updateMapLabel();
}

function addLeader(o, animate) {
  if (o.status === 'MOVED') {
    const tag = o.upgraded ? `↑ ${TIER_NAME[o.newTier]}` : null;
    map.addLeader(o.order, o.killedSeats, o.newSeats, { tag, animate });
  } else if (o.suggestion) {
    map.addDecision(o.order, o.killedSeats, o.suggestion.seats, `▲ ${o.customer} · ${o.party} · ${TIER_NAME[o.suggestion.tier]} suggested`, { animate });
  }
}

async function clearPlan() {
  cancelSweep();
  clearWhy();
  try {
    await client.call('clearPlan');
    state.plan = null;
    map.clearLeaders();
    await refresh();
  } catch (e) { engineFailed(e); }
}

// ---------- Why card (persistent, right column) ----------
// Default selection once a plan exists: the wheelchair party, else the first moved order.
function autoSelectWhy(epoch) {
  if (epoch !== state.epoch || !state.plan) return;
  const os = state.plan.orders;
  const o = os.find((x) => x.accessible && x.status === 'MOVED') ?? os.find((x) => x.status === 'MOVED') ?? os[0];
  if (o) selectWhy(o.order, { focus: false, auto: true });
}

async function selectWhy(orderId, { focus = false, auto = false } = {}) {
  if (!state.plan || state.pendingRows) return focusOrder(orderId);
  const seq = ++state.whySeq;
  const epoch = state.epoch;
  let why;
  try { why = await client.call('why', { orderId }); } catch (e) { return engineFailed(e); }
  if (seq !== state.whySeq || epoch !== state.epoch || !why) return;
  why.totalRuns = await countRuns(why);
  if (seq !== state.whySeq || epoch !== state.epoch) return;
  state.why = why;
  state.selected = orderId;
  if (!auto) { state.whyAskedFor = state.plan; renderTour(); }
  $$('.stub').forEach((b) => {
    b.classList.toggle('sel', b.dataset.order === orderId);
    if (b.hasAttribute('aria-pressed')) b.setAttribute('aria-pressed', String(b.dataset.order === orderId));
  });
  renderWhy({ animate: true });
  whyOnMap();
  if (!stacked()) $(`.stub[data-order="${orderId}"]`)?.scrollIntoView({ block: 'nearest' });
  if (!auto) announce(`Why ${orderId}: ${why.row.status === 'MOVED' ? `moved to ${seatRange(why.row.newSeats)}` : 'needs a decision'}`);
  if (focus) $('#why-title')?.focus({ preventScroll: true });
  if (state.whyCollapsed) setWhyCollapsed(false);
  if (stacked() && focus) $('#why').scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
}

// The candidate query keeps the best 5 runs (LIMIT 5). For an honest "best of N" the
// card counts every run that fits with a COUNT form of the same query and the same
// parameters (read-only; QA m1). Fewer than 5 candidates means the list was complete.
async function countRuns(why) {
  const o = why.row;
  if (o.status !== 'MOVED') return null;
  const got = o.candidates?.length ?? 0;
  if (got < 5) return { runs: got, query: false };
  state.runCounts ??= new Map();
  const key = `${state.epoch}:${o.order}`;
  if (state.runCounts.has(key)) return state.runCounts.get(key);
  const q = why.query ?? '';
  const at = q.lastIndexOf('\nRETURN [s IN seats');
  if (at < 0) return null;
  try {
    const { env } = await client.call('console', { query: `${q.slice(0, at)}\nRETURN count(*) AS runs`, params: why.params ?? {} });
    const runs = env?.error ? null : env?.rows?.[0]?.runs;
    const res = Number.isInteger(runs) && runs >= got ? { runs, query: true, ms: env.elapsed_ms } : null;
    state.runCounts.set(key, res);
    return res;
  } catch { return null; }
}

function clearWhy() {
  state.whySeq++;
  if (!state.why) return;
  state.why = null;
  map.highlight(null);
  map.ring(null);
  map.outlineSections([], 'hop');
  map.outlineSections([], 'focus');
  map.outlineSections([], 'focus-dec');
  map.seatNumbers([]);
  map.hopBadge(null);
  map.callout(null);
  map.selectLeader(null);
  renderWhy();
}

// Map state for the selected order: its seats lit, the rest dimmed, hop sections outlined, a callout.
function whyOnMap() {
  const why = state.why;
  if (!why) return;
  const o = why.row;
  const seats = orderSeats(o.order);
  map.highlight(seats);
  map.selectLeader(o.order, false);
  const hopPath = why.hopPath;
  // a needs-decision party is amber end to end: target outline and hop badge too (S+ R1 item 6)
  const dec = o.status !== 'MOVED';
  map.outlineSections(hopPath?.slice(1, -1) ?? [], 'hop');
  map.outlineSections(!dec && hopPath && hopPath.length > 1 ? [hopPath.at(-1)] : [], 'focus');
  map.outlineSections(dec && hopPath && hopPath.length > 1 ? [hopPath.at(-1)] : [], 'focus-dec');
  if (hopPath && hopPath.length > 1) map.hopBadge(hopPath.at(-1), hopPath.length - 1, dec ? 'dec' : ''); else map.hopBadge(null);
  map.seatNumbers([...new Set(seats.map((x) => x.replace(/-\d+$/, '')))]);
  if (o.status === 'MOVED') {
    const hops = o.sectionHops ?? 0;
    map.callout(o.newSeats, `${o.customer} · ${o.party}${o.accessible ? ' · wheelchair' : ''}`, `${shortRange(o.newSeats)} · ${hops === 0 ? 'same section' : plural(hops, 'section')} · ${TIER_NAME[o.newTier]}`);
  } else map.callout(null);
}

function updateWhyCue() {
  const card = $('#why');
  const btn = $('.why-more', card);
  if (!btn) return;
  const hiddenBelow = card.scrollHeight - card.clientHeight - card.scrollTop > 24 && !card.classList.contains('collapsed') && !stacked();
  btn.hidden = !hiddenBelow;
  card.classList.toggle('has-more', hiddenBelow);
}
$('#why').addEventListener('scroll', updateWhyCue, { passive: true });
window.addEventListener('resize', () => updateWhyCue());

// Chevron that folds the Why card to its header row (S+ R1 item 4c).
function whyToggle() {
  const collapsed = !!state.whyCollapsed;
  return h('button', { class: 'btn sm why-toggle', type: 'button', 'aria-expanded': String(!collapsed), 'aria-controls': 'why', 'aria-label': collapsed ? 'Show the Why card' : 'Fold the Why card',
    onclick: () => setWhyCollapsed(!state.whyCollapsed) },
    s('svg', { width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': 'true' }, s('path', { d: 'M2.5 4.5 6 8l3.5-3.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })));
}

function setWhyCollapsed(v) {
  state.whyCollapsed = v;
  $('#why').classList.toggle('collapsed', v);
  const b = $('#why .why-toggle');
  if (b) { b.setAttribute('aria-expanded', String(!v)); b.setAttribute('aria-label', v ? 'Show the Why card' : 'Fold the Why card'); }
}

function renderWhy({ animate = false } = {}) {
  const card = $('#why');
  clear(card);
  card.classList.toggle('collapsed', !!state.whyCollapsed);
  const why = state.why;
  if (!why) {
    const imp = state.impact;
    const fx = activeFixtures();
    let lead;
    if (state.engine !== 'ready' || !imp) lead = 'Once Relate is loaded, pick a production change. This card then shows the graph path behind each move.';
    else if (!fx.length) lead = 'Switch on a production change. Every answer here is a path in the graph, read straight from Relate.';
    else if (!imp.orders) lead = 'No sold seat is killed, so there is no move to explain.';
    else if (state.pendingRows || state.planning) lead = 'Planning… each party is placed in turn.';
    else lead = `${plural(imp.orders, 'order')} ${imp.orders === 1 ? 'is' : 'are'} hit. Propose reseats and this card follows the graph path behind each move: who is hit, where they go, and the Cypher that found it.`;
    card.append(
      h('div', { class: 'why-h' }, h('div', { class: 't' },
        h('div', { class: 'label', text: 'Why this move' }),
        h('h2', { id: 'why-title', tabindex: -1, text: 'How Reseat answers' })), whyToggle()),
      h('div', { class: 'howto' }, h('p', { text: lead }),
        h('pre', { class: 'code', 'aria-label': 'The kill chain pattern' }, highlight('MATCH (:Fixture)-[:KILLS]->(:Seat)<-[:FOR]-(:Ticket)\n      <-[:HAS]-(:Order)<-[:PLACED]-(:Customer)'))));
    return;
  }
  const o = why.row;
  const moved = o.status === 'MOVED';
  const queries = 1 + (why.run ? 1 : 0) + (why.query ? 1 : 0) + (why.censusQuery ? 1 : 0) + (why.totalRuns?.query ? 1 : 0);
  why.queriesRun = queries;
  const pill = moved
    ? h('span', { class: 'pill ok', text: o.upgraded ? `↑ Upgraded · ${TIER_NAME[o.newTier]}` : o.kept ? `✓ Together · ${o.kept} kept` : '✓ Together · same tier' })
    : h('span', { class: 'pill dec', text: '▲ Needs a person' });
  card.append(h('div', { class: 'why-h' },
    h('div', { class: 't' },
      h('div', { class: 'label', text: 'Why this move' }),
      h('h2', { id: 'why-title', tabindex: -1 }, h('bdi', { text: o.customer }), h('span', { class: 'meta' }, ' · ', h('span', { class: 'nowrap', text: o.order }), ' · ', h('span', { class: 'nowrap' }, `party of ${o.party}`, o.accessible ? [' · ', wheelchairMark()] : null)))),
    pill, whyToggle()));
  const hover = (node) => {
    if (!node) { map.ring(null); whyOnMap(); return; }
    if (node.label === 'Seat') map.ring(node.id);
    if (node.label === 'Section') map.outlineSections([node.id], 'focus');
  };
  const model = whyGraphModel(why, { sectionTier, totalRuns: why.totalRuns?.runs ?? null });
  card.append(renderWhyGraph(model, { title: `Graph path for order ${o.order}`, onHover: hover, animate: animate && !reducedMotion(), vertical: narrow.matches }));
  card.append(whySentence(why));
  if (!moved) card.append(tally(o));
  card.append(cypherChip(why));
  // short screens: the card scrolls inside; say so, and jump to the end on click (QA m4)
  card.append(h('button', { class: 'why-more', type: 'button', hidden: true, onclick: () => card.scrollTo({ top: card.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' }) }, 'More below ↓'));
  requestAnimationFrame(updateWhyCue);
}

const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0] ?? '';

// One plain-English sentence, generated from the plan row (never hand-written per order).
function whySentence(why) {
  const o = why.row;
  const fxNode = why.killChain?.find((x) => x.kind === 'node' && x.labels?.[0] === 'Fixture');
  const fxName = fxNode?.properties?.kind === 'custom' ? 'custom kill' : (fxNode?.properties?.name ?? 'change').replace(/\s*\(.*\)$/, '').toLowerCase();
  const p = h('p', { class: 'explain' });
  p.append(`The ${fxName} kills `, h('span', { class: 'k', text: shortRange(o.killedSeats) }), ` on ${firstName(o.customer)}'s ${o.party}-person order. `);
  if (o.status === 'MOVED') {
    const total = why.totalRuns?.runs;
    const hops = o.sectionHops ?? 0;
    const kind = `${o.party}${o.accessible ? (o.party === 1 ? ' (accessible seat)' : ' (accessible + companion)') : ''}`;
    // R7 order: same tier first, then the smallest tier change, then fewest sections away
    if (Number.isInteger(total)) p.append('Relate ranked ', h('b', { text: `${total === 1 ? 'the 1 free run' : `all ${n(total)} free runs`}` }), ` of ${kind} that fit: same tier first, then fewest sections away. Best: `);
    else p.append(`Relate ranked the free runs of ${kind} that fit (it keeps the top 5): same tier first, then fewest sections away. Best: `);
    p.append(h('span', { class: 'n', text: shortRange(o.newSeats) }),
      `, ${hops === 0 ? 'in the same section' : `${plural(hops, 'section')} away`}, `,
      ...(o.upgraded ? ['an upgrade to ', h('b', { text: TIER_NAME[o.newTier] }), '.'] : ['same ', h('b', { text: TIER_NAME[o.newTier] }), ' tier.']));
    if (o.kept) p.append(` ${n(o.kept)} of the party keep their seats; ${n(o.party - o.kept)} move next to them.`);
  } else {
    const c = o.census ?? {};
    const total = Object.values(c).reduce((a, b) => a + b, 0);
    const parts = [['taken', 'taken'], ['hold', 'held'], ['killed', 'killed'], ['accessibility', 'without the accessible seat they need']].filter(([k]) => c[k]).map(([k, w]) => `${n(c[k])} ${w}`);
    p.append(`${reasonText(o)} `);
    // the counts themselves are in the stacked bar below; the sentence only says what they mean
    void parts;
    if (total) p.append(`None of the ${plural(total, 'run')} of ${o.party} within reach fits at ${TIER_NAME[o.oldTier] ?? o.oldTier} or better. `);
    if (o.suggestion) {
      const sh = o.suggestion.sectionHops ?? 0;
      p.append('The best lower-tier option is ', h('span', { class: 'd', text: shortRange(o.suggestion.seats) }), ` (${TIER_NAME[o.suggestion.tier]}, ${sh === 0 ? 'same section' : `${plural(sh, 'section')} away`}). `, h('b', { text: 'A person decides.' }));
    } else p.append(`${noSuggestionText(o) ?? 'No lower-tier option either'}. `, h('b', { text: 'A person decides.' }));
  }
  return p;
}

// Cypher behind a chip: one line + timing; expands to the full query and its parameters.
function cypherChip(why) {
  const o = why.row;
  const q = why.query ?? '';
  const firstLine = q.split('\n').find((l) => l.trim() && !l.trim().startsWith('//')) ?? '';
  const got = o.candidates?.length ?? 0, total = why.totalRuns?.runs;
  const runs = o.status !== 'MOVED' ? '0 runs fit' : Number.isInteger(total) && total > got ? `top ${got} of ${n(total)} runs` : Number.isInteger(total) ? plural(total, 'run') : `top ${got} runs`;
  const meta = `${plural(why.queriesRun ?? 1, 'query', 'queries')} · ${runs} · ${ms(o.candidatesMs ?? 0)}`;
  const paramsJson = JSON.stringify(why.params ?? {});
  const det = h('details', { class: 'cypher', ontoggle: () => requestAnimationFrame(updateWhyCue) },
    h('summary', { 'aria-label': `Cypher query: ${meta}. Show the query` },
      h('code', {}, highlight(firstLine)), h('span', { class: 'meta num', text: meta }), h('span', { class: 'btn sm', 'aria-hidden': 'true', text: 'Cypher' })),
    h('div', { class: 'body' },
      h('pre', { class: 'code q', tabindex: 0, 'aria-label': 'Cypher query' }, highlight(q)),
      h('pre', { class: 'code p', tabindex: 0, 'aria-label': 'Parameters' }, highlight(Object.entries(why.params ?? {}).map(([k, v]) => `$${k} = ${JSON.stringify(v)}`).join('\n'))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn sm copy', onclick: (e) => copyQuery(e.currentTarget, q, paramsJson), text: 'Copy' }),
        h('button', { class: 'btn sm', onclick: () => openInConsole(q, why.params), text: 'Open in console ↗' }))));
  return det;
}

// Wheelchair mark as text, not a colour emoji (UI-DESIGN §4: no emoji; QA m15).
// Wheelchair: ISA icon in currentColor (S+ R1 item 5); the word stays for screen readers.
function wheelchairMark(size = 12) {
  return h('span', { class: 'wc', title: 'Wheelchair user' }, isaIcon(size), h('span', { class: 'sr-only', text: ' wheelchair' }));
}

const stacked = () => window.matchMedia('(max-width: 1023px)').matches;
// phones: the Why lanes stack top-down instead of scaling a wide graph down (§3 p10)
const narrow = window.matchMedia('(max-width: 560px)');
narrow.addEventListener('change', () => { if (state.why) renderWhy(); });

function sectionTier(id) {
  return state.outline?.sections.find((x) => x.id === id)?.tier ?? '';
}

// Needs-decision census as one stacked bar + one-line legend (S+ R1 item 4b).
// Keeps the .tally / .count hooks QA's scripts read.
function tally(o) {
  const c = o.census ?? {};
  const rows = [['taken', 'taken'], ['hold', 'held'], ['killed', 'killed'], ['tier', 'lower tier'], ['accessibility', 'no accessible seat']].filter(([k]) => c[k]);
  if (!rows.length) return null;
  const total = rows.reduce((a, [k]) => a + c[k], 0) || 1;
  const stack = h('div', { class: 'stack', 'aria-hidden': 'true' });
  for (const [k] of rows) {
    const seg = h('i', { class: k });
    // widths via CSSOM (CSP: no inline style attributes)
    seg.style.flex = `${c[k] / total} 0 0`;
    stack.append(seg);
  }
  const legend = h('div', { class: 'legend-line tally num', role: 'list' },
    ...rows.map(([k, label]) => h('span', { class: `k-${k}`, role: 'listitem' }, h('span', { class: 'count', text: n(c[k]) }), ` ${label}`)));
  return h('div', { class: 'census' }, h('h3', { class: 'label', text: `${plural(total, 'run')} of ${o.party} within reach, by the first rule they fail` }), stack, legend);
}

// Copy the query with its parameters as a trailing "// params: {...}" line (the console
// reads that line when its Params box is empty), and say whether it worked (QA m10).
function copyQuery(btn, query, paramsJson) {
  const text = `${query.replace(/\s+$/, '')}\n// params: ${paramsJson}\n`;
  const done = (ok) => {
    btn.textContent = ok ? 'Copied ✓' : 'Copy failed';
    announce(ok ? 'Query and parameters copied' : 'Copy failed: the browser did not allow clipboard access');
    setTimeout(() => { if (btn.isConnected) btn.textContent = 'Copy'; }, 1600);
  };
  if (!navigator.clipboard?.writeText) return done(false);
  navigator.clipboard.writeText(text).then(() => done(true), () => done(false));
}

function openInConsole(query, params) {
  $('#cy').value = query;
  $('#params').value = JSON.stringify(params);
  location.hash = '#/console';
  // keyboard users land on Run, not on <body> (QA m9a)
  requestAnimationFrame(() => $('#run')?.focus());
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
    h('p', { class: 'sub muted', text: 'A hold can cover a section, a row or one seat. The graph walks the coverage down to the seat.' })));
  const ul = h('ul', { class: 'holds-list' });
  for (const r of pf.soldUnderHold) {
    // hold -> ... -> seat only (the ticket and order are named in the title), compact so it fits the panel (m2)
    const seatAt = r.chain.findIndex((x) => x.kind === 'node' && x.labels?.[0] === 'Seat');
    const c = fromRelatePath(r.chain.slice(0, seatAt + 1));
    const target = r.path[1];
    const go = () => frameHold(target, r.seat);
    ul.append(h('li', {}, h('div', { class: 'hold-row', role: 'button', tabindex: 0, 'aria-label': `Show ${r.seat} and the ${r.kind} hold coverage on the map`, onclick: go, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } } },
      h('div', { class: 'h1' }, `${cap(r.kind)} hold covers sold seat `, h('span', { class: 'mono', text: seatRange([r.seat]) }), ' (order ', h('span', { class: 'nowrap', text: r.order }), ')'),
      renderLane(c, { title: `Hold coverage ${r.hold}`, compact: true }))));
  }
  p.append(ul);
  if (pf.doubleHold.length) {
    p.append(h('h3', { class: 'label', text: 'Seats under two exclusive holds' }));
    for (const d of pf.doubleHold) p.append(h('p', {}, h('span', { class: 'mono', text: seatRange([d.seat]) }), ` is covered by ${d.holds.join(' and ')}.`));
  }
}

// Whole venue stays in view (S+ b): light up the seat and outline what the hold covers.
function frameHold(target, seat) {
  const secs2 = state.outline.sections.map((x) => x.id);
  map.highlight([seat]);
  map.ring(seat);
  map.outlineSections([], 'focus-dec');
  map.outlineSections(secs2.includes(target) ? [target] : [map.seats[map.index.get(seat)]?.section].filter(Boolean), 'focus');
}

const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// ---------- export ----------
function updateExport() {
  $('#exp-plan').disabled = !state.plan;
  $('#exp-kill').disabled = !(state.impact && state.impact.killed > 0);
  $('#export').classList.toggle('ready', !!state.plan && !state.pendingRows);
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
      s('path', { d: `M1,4 V12 H${px + 1} V4 M${px / 2 + 1},8 V12`, fill: 'none', stroke: 'var(--ink-3)', 'stroke-width': 1.2 }));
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
    renderEngineCard();
    renderTour();
    return;
  }
  if (e instanceof StoppedError) {
    cancelSweep();
    if (e.timeout) {
      state.engine = 'restarting';
      chip('loading', 'Restarting Relate…');
      renderSwitches();
      renderEngineCard();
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
  clearWhy();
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
  clearWhy();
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
  $('#plan-tools').hidden = !orders;
  // Holds needs the room: fold the Why card to its header; the plan tab unfolds it (S+ R1 item 4c)
  setWhyCollapsed(!orders);
  if (!orders) renderHolds();
  else unfocusOrder();
}

$('#tab-orders').addEventListener('click', () => selectTab('orders'));
$('#tab-holds').addEventListener('click', () => selectTab('holds'));
$('.plan .tabs[role="tablist"]').addEventListener('keydown', (e) => {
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
// Esc in the Why card returns focus to the selected order row (the card itself stays: it is persistent)
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if ($('#export').open) { $('#export').open = false; return; }
  if (state.selected && $('#why').contains(document.activeElement)) {
    let row = $(`.stub[data-order="${state.selected}"]`);
    if (row?.closest('li')?.hidden) { state.filter = 'all'; renderPanel(); row = $(`.stub[data-order="${state.selected}"]`); }
    row?.focus();
  }
});
window.addEventListener('hashchange', route);
window.addEventListener('resize', () => drawScale());
route();
boot();
