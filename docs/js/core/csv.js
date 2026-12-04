// CSV export (AC-33, AC-34). UTF-8 with BOM so Excel shows Arabic names.

export const BOM = '﻿';

export function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = Array.isArray(v) ? v.join(' ') : String(v);
  // keep spreadsheet apps from evaluating cells as formulas
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header, rows) {
  return BOM + [header.join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

export const PLAN_COLUMNS = ['order', 'customer', 'lang', 'party', 'old_seats', 'new_seats', 'old_tier', 'new_tier', 'status', 'reason', 'notice'];

export function planCsv(orders) {
  return toCsv(PLAN_COLUMNS, orders.map((o) => [
    o.order, o.customer, o.lang, o.party, o.oldSeats, o.newSeats, o.oldTier, o.newTier ?? '', o.status, o.reason ?? '', o.notice ?? '',
  ]));
}

export const KILL_COLUMNS = ['fixture', 'seat', 'state_before', 'order'];

export function killSheetCsv(rows) {
  return toCsv(KILL_COLUMNS, rows.map((r) => [r.fixture, r.seat, r.stateBefore, r.order ?? '']));
}
