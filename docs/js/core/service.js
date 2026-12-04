// Reseat service: everything the app does with the graph. Runs inside the
// Web Worker in the browser and directly in Node for the tests. It only
// needs `db` with Relate WASM's `execute(query, paramsJson)` and
// `executeScript(script, paramsJson)`.

import * as Q from './queries.js';
import { planCsv, killSheetCsv } from './csv.js';
import { noticeFor } from './notices.js';

export class EngineError extends Error {
  constructor(message, query) {
    super(message);
    this.name = 'EngineError';
    this.query = query;
  }
}

export const MAX_CUSTOM_IDS = 500;

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function parseSeatIds(text) {
  const ids = String(text ?? '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set(ids)];
}

export class ReseatService {
  constructor(db) {
    this.db = db;
    this.loaded = false;
    this.lastPlan = null;
  }

  // ---- low level ----
  run(query, params) {
    const json = this.db.execute(query, params ? JSON.stringify(params) : null);
    const env = JSON.parse(json);
    if (env.error) throw new EngineError(env.error, query);
    return env;
  }
  rows(query, params) {
    return this.run(query, params).rows;
  }
  script(statements, params) {
    let ms = 0;
    for (const s of statements) ms += this.run(s, params ? params : undefined).elapsed_ms ?? 0;
    return ms;
  }

  // ---- load / reset ----
  load(venue, loadScript) {
    const t0 = now();
    const envs = this.db.executeScript(loadScript, JSON.stringify({ venue }));
    for (const e of envs) {
      const env = JSON.parse(e);
      if (env.error) throw new EngineError(env.error, 'load.cypher');
    }
    this.recompute();
    this.loaded = true;
    this.lastPlan = null;
    return { ms: now() - t0, statements: envs.length };
  }

  // Reset data (AC-32): empty the store and load the seed again.
  reset(venue, loadScript) {
    this.db.reset();
    return this.load(venue, loadScript);
  }

  info() {
    const c = this.run(Q.COUNTS);
    const v = this.rows(Q.VERSION);
    return {
      version: v[0]?.version ?? 'unknown',
      nodes: c.rows[0].nodes,
      relationships: c.rows[0].relationships,
      elapsed_ms: c.elapsed_ms,
    };
  }

  recompute() {
    return this.script(Q.RECOMPUTE_STATE);
  }

  // ---- scenarios ----
  fixtures() {
    return this.rows(Q.FIXTURES);
  }

  hasPlan() {
    return this.rows('MATCH (p:Plan) RETURN count(p) AS n')[0].n > 0;
  }

  setScenarios(fixtureIds) {
    const active = [...new Set(fixtureIds)].filter((id) => typeof id === 'string');
    const t0 = now();
    if (this.hasPlan()) this.clearPlan(false);
    // custom fixture stays active if it exists
    this.run(Q.SET_FIXTURES, { active: [...active, 'FX-CUSTOM'] });
    this.recompute();
    return { ms: now() - t0 };
  }

  // Replace the custom kill set. Unknown ids reject the whole input (AC-11).
  customKill(text) {
    const ids = parseSeatIds(text);
    if (ids.length === 0) return { ok: false, error: 'Paste at least one seat id, e.g. 104-A-1' };
    if (ids.length > MAX_CUSTOM_IDS) return { ok: false, error: `At most ${MAX_CUSTOM_IDS} seat ids at a time` };
    const unknown = this.rows(Q.UNKNOWN_SEATS, { ids })[0].unknown;
    if (unknown.length) return { ok: false, error: `Unknown seat ids: ${unknown.slice(0, 20).join(', ')}${unknown.length > 20 ? ` (+${unknown.length - 20} more)` : ''}`, unknown };
    if (this.hasPlan()) this.clearPlan(false);
    this.run(Q.DROP_CUSTOM);
    this.run(Q.CREATE_CUSTOM, { ids });
    this.recompute();
    return { ok: true, ids };
  }

  clearCustom() {
    if (this.hasPlan()) this.clearPlan(false);
    this.run(Q.DROP_CUSTOM);
    this.recompute();
    return { ok: true };
  }

  // ---- views ----
  seatStates() {
    return this.rows(Q.SEAT_STATES);
  }
  stateHash() {
    return fnv1a(this.seatStates().map((r) => `${r.id}=${r.state}`).join('\n'));
  }
  geometry() {
    return { seats: this.rows(Q.SEAT_GEOMETRY), sections: this.rows(Q.SECTIONS) };
  }

  impact() {
    const env = this.run(Q.IMPACT);
    const summary = this.rows(Q.KILL_SUMMARY)[0];
    const people = env.rows.reduce((a, r) => a + r.party, 0);
    return {
      rows: env.rows,
      killed: summary.killed,
      killedSold: summary.killedSold,
      killedUnsold: summary.killedUnsold,
      orders: env.rows.length,
      people,
      accessibleOrders: env.rows.filter((r) => r.accessible).length,
      elapsed_ms: env.elapsed_ms,
      query: Q.IMPACT,
    };
  }

  killSheet() {
    return this.rows(Q.KILL_SHEET);
  }

  // ---- planner (rules r2, see REQUIREMENTS §3.4, Draft 2) ----
  plan() {
    const t0 = now();
    if (this.hasPlan()) this.clearPlan(false);
    const fx = this.fixtures().filter((f) => f.active);
    const scenario = fx.map((f) => f.scenario).join('+') || 'none';
    const planId = 'PLAN-1';
    this.run(Q.CREATE_PLAN, { planId, scenario, rulesVersion: Q.RULES_VERSION });
    const impact = this.run(Q.IMPACT).rows; // already in R6 order
    const tiers = Object.fromEntries(this.rows('MATCH (t:PriceTier) RETURN t.code AS code, t.rank AS rank').map((t) => [t.code, t.rank]));
    const sectionTier = Object.fromEntries(this.rows(Q.SECTIONS).map((s) => [s.id, s.tier]));
    const reserved = [];
    const out = [];
    let rank = 0;
    for (const o of impact) {
      rank++;
      const seats = this.rows(Q.ORDER_SEATS, { orderId: o.order });
      const own = seats.filter((s) => s.state !== 'killed').map((s) => s.seat);
      const k = o.party;
      const base = {
        rank, order: o.order, customer: o.customer, customerId: o.customerId, lang: o.lang, party: k,
        accessible: o.accessible, vip: o.vip, fixtures: o.fixtures,
        oldSeats: seats.map((s) => s.seat), killedSeats: o.killedSeats,
        oldSection: o.section, oldTier: o.tier,
      };
      if (k > Q.MAX_PARTY) {
        const row = { ...base, status: 'NEEDS_DECISION', reason: 'PARTY_TOO_LARGE', detail: `party of ${k} exceeds ${Q.MAX_PARTY}`, newSeats: [], suggestion: null, census: null };
        this.run(Q.WRITE_DECISION, { planId, orderId: o.order, rank, reason: row.reason, detail: row.detail });
        out.push(row);
        continue;
      }
      const params = { orderId: o.order, own, reserved: [...reserved], tierMode: 'same-or-better' };
      const query = Q.candidateQuery(k);
      const candEnv = this.run(query, params);
      const cands = candEnv.rows;
      if (cands.length) {
        const best = cands[0];
        // tickets already on a seat of the run keep it; the rest fill the
        // remaining seats in ticket-id order.
        const runSet = new Set(best.seats);
        const keepTickets = seats.filter((s) => runSet.has(s.seat));
        const keptSeats = new Set(keepTickets.map((s) => s.seat));
        const freeSeats = best.seats.filter((s) => !keptSeats.has(s));
        const movers = seats.filter((s) => !runSet.has(s.seat));
        const moves = movers.map((t, i) => ({ ticket: t.ticket, from: t.seat, seat: freeSeats[i] }));
        this.run(Q.WRITE_MOVE, { planId, orderId: o.order, rank, moves: moves.map(({ ticket, seat }) => ({ ticket, seat })) });
        for (const m of moves) reserved.push(m.seat);
        const newTier = best.tier;
        out.push({
          ...base, status: 'MOVED', reason: null, detail: null,
          newSeats: best.seats, newSection: best.section, newTier,
          kept: keepTickets.length, upgraded: tiers[newTier] < tiers[o.tier],
          sectionHops: best.sectionHops, hopPath: best.hopPath,
          moves, candidates: cands, query, params, candidatesMs: candEnv.elapsed_ms,
        });
      } else {
        const reason = o.accessible ? 'NO_ACCESSIBLE_RUN' : 'NO_RUN_SAME_OR_BETTER_TIER';
        const census = Object.fromEntries(this.rows(Q.censusQuery(k), params).map((r) => [r.verdict, r.runs]));
        // suggestion and the NEEDS_DECISION edge come after all moves (R9)
        out.push({ ...base, status: 'NEEDS_DECISION', reason, detail: null, newSeats: [], suggestion: null, census, query, params, candidatesMs: candEnv.elapsed_ms, censusQuery: Q.censusQuery(k), own });
      }
    }
    // R9: lower-tier suggestions after all moves, in processing order; never a
    // seat moved in this plan or suggested to an earlier order. Advisory only.
    const suggested = [];
    for (const row of out) {
      if (row.status !== 'NEEDS_DECISION' || row.reason === 'PARTY_TOO_LARGE') continue;
      const k = row.party;
      const sParams = { orderId: row.order, own: row.own, reserved: [...reserved, ...suggested], tierMode: 'lower' };
      const sugg = this.rows(Q.candidateQuery(k), sParams);
      row.suggestion = sugg[0] ? { seats: sugg[0].seats, section: sugg[0].section, tier: sugg[0].tier, sectionHops: sugg[0].sectionHops, hopPath: sugg[0].hopPath } : null;
      // why there is no suggestion: no tier below this one at all, or no free block in the lower tiers
      row.noSuggestion = row.suggestion ? null : (Object.values(tiers).some((r) => r > tiers[row.oldTier]) ? 'NO_FREE_LOWER_RUN' : 'NO_LOWER_TIER');
      row.suggestionParams = sParams;
      if (row.suggestion) suggested.push(...row.suggestion.seats.filter((x) => !row.own.includes(x)));
      const need = `no run of ${k} at ${row.oldTier} or better${row.accessible ? (k === 1 ? ' on an accessible seat' : ' with an accessible + companion seat') : ''}`;
      row.detail = row.suggestion
        ? `${need}; best lower-tier option: ${row.suggestion.seats[0]}..${row.suggestion.seats.at(-1)} (${row.suggestion.tier})`
        : `${need}; ${row.noSuggestion === 'NO_LOWER_TIER' ? 'no lower tier exists' : 'no lower-tier option either'}`;
      this.run(Q.WRITE_DECISION, { planId, orderId: row.order, rank: row.rank, reason: row.reason, detail: row.detail });
      delete row.own;
    }
    const ms = now() - t0;
    const summary = summarize(out, sectionTier);
    this.lastPlan = { planId, scenario, rulesVersion: Q.RULES_VERSION, orders: out, summary, ms };
    return this.lastPlan;
  }

  clearPlan(recompute = true) {
    for (const s of Q.CLEAR_PLAN) this.run(s);
    this.lastPlan = null;
    if (recompute) this.recompute();
    return { ok: true };
  }

  why(orderId) {
    const row = this.lastPlan?.orders.find((o) => o.order === orderId);
    if (!row) return null;
    const killChain = this.rows(Q.WHY_KILL_CHAIN, { orderId })[0]?.p ?? null;
    let run = null;
    const seats = row.status === 'MOVED' ? row.newSeats : row.suggestion?.seats;
    if (seats?.length) run = this.rows(Q.WHY_RUN, { first: seats[0], last: seats.at(-1) })[0]?.p ?? null;
    return {
      row, killChain, run,
      hopPath: row.status === 'MOVED' ? row.hopPath : row.suggestion?.hopPath ?? null,
      query: row.query, params: row.params,
      censusQuery: row.censusQuery ?? null,
    };
  }

  // Deterministic, comparable form of a plan (R8, goldens).
  static planJson(plan) {
    return JSON.stringify({
      scenario: plan.scenario,
      rulesVersion: plan.rulesVersion,
      summary: plan.summary,
      orders: plan.orders.map((o) => ({
        rank: o.rank, order: o.order, party: o.party, accessible: o.accessible,
        status: o.status, reason: o.reason,
        oldSeats: o.oldSeats, newSeats: o.newSeats, oldTier: o.oldTier, newTier: o.newTier ?? null,
        kept: o.kept ?? 0, sectionHops: o.sectionHops ?? null, hopPath: o.hopPath ?? null,
        suggestion: o.suggestion ?? null, census: o.census ?? null,
      })),
    }, null, 1);
  }

  // ---- checks ----
  checkR1() {
    return this.rows(Q.CHECK_R1);
  }
  finalSeats() {
    return this.rows(Q.CHECK_FINAL_SEATS);
  }

  // ---- pre-flight ----
  preflight() {
    return {
      soldUnderHold: this.rows(Q.PREFLIGHT_SOLD_UNDER_HOLD),
      doubleHold: this.rows(Q.PREFLIGHT_DOUBLE_HOLD),
      query: Q.PREFLIGHT_SOLD_UNDER_HOLD,
    };
  }

  // ---- search ----
  search(q, affectedOnly) {
    const text = String(q ?? '').trim();
    if (text.length < 2) return { ok: false, error: 'Type at least 2 characters' };
    try {
      const env = this.run(affectedOnly ? Q.SEARCH_AFFECTED : Q.SEARCH_ALL, { q: text });
      return { ok: true, rows: env.rows, elapsed_ms: env.elapsed_ms };
    } catch (e) {
      if (e instanceof EngineError) return { ok: false, error: e.message };
      throw e;
    }
  }

  // ---- exports ----
  planCsv() {
    if (!this.lastPlan) return null;
    return planCsv(this.lastPlan.orders.map((o) => ({ ...o, notice: o.status === 'MOVED' ? noticeFor(o) : '' })));
  }
  killSheetCsv() {
    return killSheetCsv(this.killSheet());
  }
}

function summarize(orders, sectionTier) {
  const s = { affected: orders.length, people: 0, moved: 0, movedSameTier: 0, upgraded: 0, kept: 0, needsDecision: 0, byReason: {}, byTier: {} };
  for (const o of orders) {
    s.people += o.party;
    const t = (s.byTier[o.oldTier] ??= { affected: 0, sameTier: 0, upgraded: 0, needsDecision: 0 });
    t.affected++;
    if (o.status === 'MOVED') {
      s.moved++;
      if (o.upgraded) { s.upgraded++; t.upgraded++; } else { s.movedSameTier++; t.sameTier++; }
      if (o.kept) s.kept++;
    } else {
      s.needsDecision++;
      t.needsDecision++;
      s.byReason[o.reason] = (s.byReason[o.reason] ?? 0) + 1;
    }
  }
  return s;
}

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
