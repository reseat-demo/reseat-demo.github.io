#!/usr/bin/env node
// Deterministic generator for the fictional "Corniche Arena" dataset.
// Usage: node scripts/gen-venue.mjs [--out docs/data/venue.json]
//
// Everything here is synthetic. Fixed seed + fixed planted cases => the same
// bytes every run (checked by test/generator.test.mjs).

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SEED = 20261212;

// ---------- PRNG (mulberry32) ----------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ROW_LETTERS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ'.split(''); // no "I"

// ---------- venue shape ----------
const TIERS = [
  { code: 'PLAT', name: 'Platinum', rank: 1, price: 950 },
  { code: 'GOLD', name: 'Gold', rank: 2, price: 650 },
  { code: 'SILVER', name: 'Silver', rank: 3, price: 350 },
];

// side: where the section sits around the floor (for the map only).
// gap: max length of a random free gap; pGap: chance of a gap before an order.
const SECTIONS = [
  { id: 'FL-A', level: 'floor', name: 'Floor A', tier: 'PLAT', rows: 25, seats: 24, aisleAfter: 12, pGap: 0.14, gap: 4 },
  { id: 'FL-B', level: 'floor', name: 'Floor B', tier: 'PLAT', rows: 25, seats: 24, aisleAfter: 12, pGap: 0.14, gap: 4 },
  { id: '101', level: 'lower', name: 'Section 101', tier: 'SILVER', rows: 20, seats: 24, pGap: 0.22, gap: 6 },
  { id: '102', level: 'lower', name: 'Section 102', tier: 'SILVER', rows: 20, seats: 24, pGap: 0.22, gap: 6 },
  { id: '103', level: 'lower', name: 'Section 103', tier: 'SILVER', rows: 20, seats: 24, pGap: 0.2, gap: 6 },
  { id: '104', level: 'lower', name: 'Section 104', tier: 'GOLD', rows: 20, seats: 24, pGap: 0.12, gap: 4 },
  { id: '105', level: 'lower', name: 'Section 105', tier: 'GOLD', rows: 20, seats: 24, pGap: 0.12, gap: 4 },
  { id: '106', level: 'lower', name: 'Section 106', tier: 'GOLD', rows: 20, seats: 24, pGap: 0.12, gap: 4 },
  { id: '107', level: 'lower', name: 'Section 107', tier: 'GOLD', rows: 20, seats: 24, pGap: 0.12, gap: 4 },
  { id: '108', level: 'lower', name: 'Section 108', tier: 'SILVER', rows: 20, seats: 24, pGap: 0.08, gap: 2 },
  { id: '109', level: 'lower', name: 'Section 109', tier: 'SILVER', rows: 20, seats: 24, pGap: 0.08, gap: 2 },
  { id: '110', level: 'lower', name: 'Section 110', tier: 'SILVER', rows: 20, seats: 24, unsold: true },
];

// Walking connections between sections (undirected). Floor <-> bowl only
// through the vomitories next to 109/110 and 101/102.
const ADJACENCY = [
  ['101', '102'], ['102', '103'], ['103', '104'], ['104', '105'], ['105', '106'],
  ['106', '107'], ['107', '108'], ['108', '109'], ['109', '110'],
  ['FL-A', 'FL-B'], ['FL-A', '110'], ['FL-A', '109'], ['FL-B', '101'], ['FL-B', '102'],
];

// Accessible platform = first 6 seats of the last row, a separate segment
// (no NEXT_TO to seat 7). Odd seats accessible, even seats companion.
// Pattern per section: letters = one wheelchair order each, '.' = free.
const PLATFORMS = {
  'FL-A': 'aa..bb', 'FL-B': 'aabbcc', '101': 'aa..bb', '102': 'aabbcc', '103': '..aabb',
  '104': 'aa....', '105': '..aabb', '106': 'aabbcc', '107': 'aabb..', '108': 'aa..bb',
  '109': 'aaaaa.', '110': '......',
};

// ---------- planted cases (seat ranges inclusive) ----------
// Each: section, row letter, from, to, order props. 'free' plants an empty gap.
const PLANTED = [
  // S1 camera platform, Section 104 rows S-U seats 1-8.
  // (104-U-1..2 wheelchair party comes from PLATFORMS['104'])
  { sec: '104', row: 'U', from: 7, to: 8, tag: 'S1-u78' },
  { sec: '104', row: 'T', from: 1, to: 2, tag: 'S1-t12', notes: 'Birthday celebration' },
  { sec: '104', row: 'T', from: 3, to: 8, tag: 'S1-party6', notes: 'Family group of six' },
  { sec: '104', row: 'S', from: 1, to: 3, tag: 'S1-s123' },
  { sec: '104', row: 'S', from: 4, to: 4, free: true },
  { sec: '104', row: 'S', from: 5, to: 6, tag: 'S1-vip', vip: true, notes: 'VIP hospitality guests' },
  { sec: '104', row: 'S', from: 7, to: 10, tag: 'S1-partial', notes: 'Two adults, two children' },
  { sec: '104', row: 'S', from: 11, to: 12, free: true },
  // S3 sound desk, Section 109 rows T-U seats 1-10 (platform 'aaaaa.' = wheelchair party of 5).
  { sec: '109', row: 'U', from: 7, to: 10, tag: 'S3-u7' },
  { sec: '109', row: 'T', from: 1, to: 3, tag: 'S3-t1' },
  { sec: '109', row: 'T', from: 4, to: 6, tag: 'S3-t4', notes: 'عيد ميلاد' },
  { sec: '109', row: 'T', from: 7, to: 10, tag: 'S3-t7' },
  // Hold conflicts (pre-flight): sold seats sitting under exclusive holds.
  { sec: '110', row: 'A', from: 1, to: 1, tag: 'HOLD-section-conflict', notes: 'Sold before the sponsor hold was placed' },
  { sec: '106', row: 'A', from: 12, to: 12, tag: 'HOLD-row-conflict' },
];

// Rows held from the start (production hold), so not on sale.
const UNSOLD_ROWS = new Set(['106-A']);

const SCENARIOS = [
  { id: 'S1', fixture: 'FX-S1', name: 'Camera platform (Sec 104)', kind: 'camera',
    kills: [['104', ['S', 'T', 'U'], 1, 8]] },
  { id: 'S2', fixture: 'FX-S2', name: 'Stage thrust (Floor front)', kind: 'stage',
    kills: [['FL-A', ['A', 'B', 'C', 'D'], 7, 12], ['FL-B', ['A', 'B', 'C', 'D'], 13, 18]] },
  { id: 'S3', fixture: 'FX-S3', name: 'Sound-desk move (Sec 109)', kind: 'sound',
    kills: [['109', ['T', 'U'], 1, 10]] },
];

const HOLDS = [
  { id: 'H-SPONSOR-110', kind: 'sponsor', exclusive: true, active: true, holder: 'Falcon Mobile (fictional sponsor)', covers: [['Section', '110']] },
  { id: 'H-PROD-106A', kind: 'production', exclusive: true, active: true, holder: 'Broadcast camera row', covers: [['Row', '106-A']] },
  { id: 'H-HOUSE-110B5', kind: 'house', exclusive: true, active: true, holder: 'Venue house seat', covers: [['Seat', '110-B-5']] },
  { id: 'H-ACC-107', kind: 'accessibility', exclusive: false, active: true, holder: 'Accessibility desk', covers: [['Row', '107-U']] },
  { id: 'H-OLD-105C', kind: 'sponsor', exclusive: true, active: false, holder: 'Expired sponsor hold', covers: [['Row', '105-C']] },
];

// ---------- synthetic names ----------
const EN_FIRST = ['Alex', 'Sam', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Jamie', 'Avery', 'Quinn', 'Rowan', 'Harper', 'Elliot', 'Reese', 'Dana', 'Robin', 'Kai', 'Noor', 'Lena', 'Omar'];
const EN_LAST = ['Archer', 'Bennett', 'Calloway', 'Dunmore', 'Ellery', 'Fairbank', 'Greaves', 'Holloway', 'Ingram', 'Jessup', 'Kendrick', 'Lockhart', 'Merriman', 'Northcott', 'Oakley', 'Pemberton', 'Quill', 'Ravenscroft', 'Stroud', 'Tolliver'];
const AR_FIRST = ['محمد', 'أحمد', 'فاطمة', 'نورة', 'خالد', 'سارة', 'عبدالله', 'مريم', 'يوسف', 'ليلى', 'هند', 'سلمان', 'ريم', 'فيصل', 'دانة', 'ماجد'];
const AR_LAST = ['الساحلي', 'النخيل', 'الواحة', 'الكثبان', 'المرسى', 'الشروق', 'الغيمة', 'الندى', 'السدرة', 'الرمال'];
const NOTES = ['Birthday celebration', 'Aisle seat preferred if possible', 'Hearing loop requested', 'Corporate group', 'First concert for our daughter', 'Anniversary', 'عيد ميلاد', 'زيارة عائلية', 'Late arrival expected', ''];

function sizeFor(r) {
  // 1:16%, 2:42%, 3:15%, 4:17%, 5:5%, 6:5%
  const x = r();
  if (x < 0.16) return 1;
  if (x < 0.58) return 2;
  if (x < 0.73) return 3;
  if (x < 0.9) return 4;
  if (x < 0.95) return 5;
  return 6;
}

export function generate() {
  const r = rng(SEED);
  const venue = { id: 'V-CORNICHE', name: 'Corniche Arena (fictional)' };
  const sections = [];
  const rows = [];
  const seats = [];
  const nextTo = [];
  const seatIndex = new Map();

  // Map layout in METRES, origin at stage centre front, y away from the stage.
  // Seat width 0.50 m, row depth 0.85 m. Floor centre aisle 1.0 m; the
  // accessible platform has a 0.5 m gap before seat 7.
  const W = 0.5, D = 0.85;
  const layout = {
    'FL-A': { x: -13.75, y: 3, dir: 'down' }, 'FL-B': { x: 1.25, y: 3, dir: 'down' },
    // right side (101 nearest the stage): rows grow outwards (+x), seat 1 nearest the stage
    '101': { x: 17, y: 0, dir: 'right' }, '102': { x: 17, y: 13.5, dir: 'right' }, '103': { x: 17, y: 27, dir: 'right' },
    // back, facing the stage: rows grow away from the stage (+y), seat 1 on the viewer's left
    '107': { x: -26.25, y: 42, dir: 'down' }, '106': { x: -12.75, y: 42, dir: 'down' }, '105': { x: 0.75, y: 42, dir: 'down' }, '104': { x: 14.25, y: 42, dir: 'down' },
    // left side (110 nearest the stage): rows grow outwards (-x)
    '110': { x: -17, y: 0, dir: 'left' }, '109': { x: -17, y: 13.5, dir: 'left' }, '108': { x: -17, y: 27, dir: 'left' },
  };
  const r2 = (n) => Math.round(n * 100) / 100;

  for (const s of SECTIONS) {
    sections.push({ id: s.id, level: s.level, name: s.name, tier: s.tier });
    const L = layout[s.id];
    for (let ri = 0; ri < s.rows; ri++) {
      const letter = ROW_LETTERS[ri];
      const rowId = `${s.id}-${letter}`;
      rows.push({ id: rowId, section: s.id, letter, order: ri + 1 });
      const last = ri === s.rows - 1;
      for (let n = 1; n <= s.seats; n++) {
        const id = `${rowId}-${n}`;
        const onPlatform = last && n <= 6;
        // local coords: u along the row, v away from the stage / floor
        const u = (n - 1) * W + (s.aisleAfter && n > s.aisleAfter ? 1.0 : 0) + (last && n > 6 ? 0.5 : 0);
        const v = ri * D;
        let x, y;
        if (L.dir === 'down') { x = L.x + u; y = L.y + v; }
        else if (L.dir === 'right') { x = L.x + v; y = L.y + u; }
        else { x = L.x - v; y = L.y + u; }
        const seat = {
          id, row: rowId, num: n,
          accessible: onPlatform && n % 2 === 1,
          companion: onPlatform && n % 2 === 0,
          x: r2(x), y: r2(y),
        };
        seats.push(seat);
        seatIndex.set(id, seat);
        const breakBefore = (s.aisleAfter && n === s.aisleAfter + 1) || (last && n === 7);
        if (n > 1 && !breakBefore) nextTo.push([`${rowId}-${n - 1}`, id]);
      }
    }
  }

  // ---------- sales ----------
  const owner = new Map(); // seatId -> order index, or 'FREE' for planted gaps
  const orders = [];
  const plantedTags = {};
  const newOrder = (seatIds, props = {}) => {
    const o = { seats: seatIds, vip: !!props.vip, needsAccessible: !!props.needsAccessible, notes: props.notes ?? null, tag: props.tag ?? null };
    orders.push(o);
    for (const sid of seatIds) owner.set(sid, orders.length - 1);
    if (o.tag) plantedTags[o.tag] = orders.length - 1;
    return o;
  };
  const range = (sec, row, a, b) => Array.from({ length: b - a + 1 }, (_, i) => `${sec}-${row}-${a + i}`);

  for (const p of PLANTED) {
    const ids = range(p.sec, p.row, p.from, p.to);
    if (p.free) ids.forEach((id) => owner.set(id, 'FREE'));
    else newOrder(ids, p);
  }
  for (const s of SECTIONS) {
    const lastRow = ROW_LETTERS[s.rows - 1];
    const pat = PLATFORMS[s.id];
    let cur = null, buf = [];
    const flush = () => { if (buf.length) newOrder(buf, { needsAccessible: true, notes: buf.length > 2 ? `Wheelchair user, party of ${buf.length}` : 'Wheelchair space + companion seat', tag: `PLAT-${s.id}-${buf[0].split('-').pop()}` }); buf = []; };
    for (let i = 0; i < 6; i++) {
      const id = `${s.id}-${lastRow}-${i + 1}`;
      const ch = pat[i];
      if (ch !== cur) { flush(); cur = ch; }
      if (ch === '.') owner.set(id, 'FREE'); else buf.push(id);
    }
    flush();
  }
  if (plantedTags['PLAT-104-1'] !== undefined) {
    // the S1 wheelchair party is the planted platform order in 104; alias it
    plantedTags['S1-wheelchair'] = plantedTags['PLAT-104-1'];
  }
  if (plantedTags['PLAT-109-1'] !== undefined) plantedTags['S3-wheelchair5'] = plantedTags['PLAT-109-1'];

  // random fill, segment by segment
  for (const s of SECTIONS) {
    if (s.unsold) continue;
    for (let ri = 0; ri < s.rows; ri++) {
      const rowId = `${s.id}-${ROW_LETTERS[ri]}`;
      const last = ri === s.rows - 1;
      if (UNSOLD_ROWS.has(rowId)) {
        // held before on-sale: only the planted conflict seat was sold
        for (let n = 1; n <= s.seats; n++) if (!owner.has(`${rowId}-${n}`)) owner.set(`${rowId}-${n}`, 'FREE');
        continue;
      }
      const segs = [];
      if (s.aisleAfter) {
        if (last) segs.push([7, s.aisleAfter], [s.aisleAfter + 1, s.seats]);
        else segs.push([1, s.aisleAfter], [s.aisleAfter + 1, s.seats]);
      } else segs.push([last ? 7 : 1, s.seats]);
      for (const [a, b] of segs) {
        let freeRun = 0; // consecutive free seats immediately before position
        let n = a;
        while (n <= b) {
          const id = `${rowId}-${n}`;
          if (owner.has(id)) {
            freeRun = owner.get(id) === 'FREE' ? freeRun + 1 : 0;
            n++;
            continue;
          }
          // length of the unassigned stretch from n
          let m = n;
          while (m <= b && !owner.has(`${rowId}-${m}`)) m++;
          const stretchEnd = m - 1;
          const nextIsFree = m <= b && owner.get(`${rowId}-${m}`) === 'FREE';
          if (freeRun === 0 && r() < s.pGap) {
            let g = 1 + Math.floor(r() * s.gap);
            g = Math.min(g, s.gap - freeRun, stretchEnd - n + 1);
            if (nextIsFree && n + g - 1 === stretchEnd) g = Math.max(0, g - 1);
            for (let i = 0; i < g; i++) owner.set(`${rowId}-${n + i}`, 'FREE');
            if (g > 0) { n += g; freeRun = g; continue; }
          }
          let k = Math.min(sizeFor(r), stretchEnd - n + 1);
          newOrder(range(s.id, ROW_LETTERS[ri], n, n + k - 1), { vip: r() < 0.04 });
          n += k;
          freeRun = 0;
        }
      }
    }
  }

  // ---------- customers, orders, tickets ----------
  const customers = [];
  const outOrders = [];
  const tickets = [];
  const nCustomers = Math.round(orders.length * 0.95);
  for (let i = 0; i < nCustomers; i++) {
    const ar = r() < 0.4;
    const name = ar
      ? `${AR_FIRST[Math.floor(r() * AR_FIRST.length)]} ${AR_LAST[Math.floor(r() * AR_LAST.length)]}`
      : `${EN_FIRST[Math.floor(r() * EN_FIRST.length)]} ${EN_LAST[Math.floor(r() * EN_LAST.length)]}`;
    customers.push({ id: `C-${String(i + 1).padStart(5, '0')}`, name, lang: ar ? 'ar' : 'en' });
  }
  const start = Date.UTC(2026, 7, 1); // 2026-08-01
  let tno = 100001;
  const tagByOrderId = {};
  orders.forEach((o, i) => {
    const id = `O-${10001 + i}`;
    // first nCustomers orders get one customer each, the rest a returning customer
    const cust = i < nCustomers ? customers[i] : customers[Math.floor(r() * nCustomers)];
    const placedAt = new Date(start + Math.floor(r() * 92 * 86400) * 1000).toISOString().replace('.000Z', 'Z');
    let notes = o.notes;
    if (notes === null) notes = r() < 0.12 ? NOTES[Math.floor(r() * NOTES.length)] : '';
    outOrders.push({ id, customer: cust.id, placedAt, partySize: o.seats.length, notes, vip: o.vip, needsAccessible: o.needsAccessible });
    if (o.tag) tagByOrderId[o.tag] = id;
    for (const sid of o.seats) tickets.push({ id: `T-${tno++}`, order: id, seat: sid });
  });
  const planted = {};
  for (const [tag, idx] of Object.entries(plantedTags)) planted[tag] = `O-${10001 + idx}`;

  // ---------- fixtures (scenarios) ----------
  const fixtures = [];
  const kills = [];
  for (const sc of SCENARIOS) {
    fixtures.push({ id: sc.fixture, name: sc.name, kind: sc.kind, scenario: sc.id, active: false });
    for (const [sec, letters, a, b] of sc.kills) {
      for (const L of letters) for (const id of range(sec, L, a, b)) kills.push([sc.fixture, id]);
    }
  }

  // footprints: bounding box of the killed seats, padded 0.4 m (UI-DESIGN §5.1)
  const box = (ids, pad) => {
    const pts = ids.map((id) => seatIndex.get(id));
    const x0 = Math.min(...pts.map((p) => p.x)) - pad, x1 = Math.max(...pts.map((p) => p.x)) + pad;
    const y0 = Math.min(...pts.map((p) => p.y)) - pad, y1 = Math.max(...pts.map((p) => p.y)) + pad;
    return { x: r2(x0), y: r2(y0), w: r2(x1 - x0), h: r2(y1 - y0) };
  };
  for (const f of fixtures) Object.assign(f, box(kills.filter((k) => k[0] === f.id).map((k) => k[1]), 0.4));
  for (const sec of sections) {
    const ids = seats.filter((st) => st.id.startsWith(sec.id + '-')).map((st) => st.id);
    Object.assign(sec, box(ids, 0.6));
    const L = layout[sec.id];
    sec.labelSide = L.dir === 'down' ? 'top' : L.dir === 'right' ? 'left' : 'right';
  }

  const holds = HOLDS.map(({ covers, ...h }) => h);
  const covers = HOLDS.flatMap((h) => h.covers.map(([label, id]) => ({ hold: h.id, label, id })));
  const coversBy = (label) => covers.filter((c) => c.label === label).map((c) => [c.hold, c.id]);

  for (const s of seats) if (!seatIndex.has(s.id)) throw new Error('bad seat');

  return {
    meta: {
      generator: 'scripts/gen-venue.mjs', seed: SEED, synthetic: true, units: 'metres, origin at stage centre front, y away from the stage',
      stage: { x: -12, y: -6, w: 24, h: 6 }, event: 'Sat 19 Dec 2026',
      note: 'Fictional venue, people and orders. Any resemblance to real persons or companies is coincidental.',
      planted,
      counts: { seats: seats.length, rows: rows.length, sections: sections.length, orders: outOrders.length, tickets: tickets.length, customers: customers.length },
    },
    venue, tiers: TIERS, sections, adjacency: ADJACENCY, rows,
    seats, nextTo, fixtures, kills, holds,
    coversSection: coversBy('Section'), coversRow: coversBy('Row'), coversSeat: coversBy('Seat'),
    customers, orders: outOrders, tickets,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const outIdx = process.argv.indexOf('--out');
  const out = resolve(outIdx > 0 ? process.argv[outIdx + 1] : fileURLToPath(new URL('../docs/data/venue.json', import.meta.url)));
  const data = generate();
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(data) + '\n');
  // small file the page draws before the engine is up (UI-DESIGN §7, S0)
  const outline = {
    venue: data.venue, event: data.meta.event, stage: data.meta.stage,
    sections: data.sections, fixtures: data.fixtures.map(({ active, ...f }) => f),
  };
  writeFileSync(join(dirname(out), 'outline.json'), JSON.stringify(outline) + '\n');
  console.log(`wrote ${out}`, data.meta.counts);
}
