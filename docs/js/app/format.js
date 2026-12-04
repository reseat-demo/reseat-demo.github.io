// Display formats (UI-DESIGN §4.2, §10).
const nf = new Intl.NumberFormat('en-US');
export const n = (x) => nf.format(x);
export const ms = (x) => `${Math.round(x)} ms`;
export const secs = (x) => `${(x / 1000).toFixed(1)} s`;

// "104-S-7" -> { sec: '104', row: 'S', num: 7 }  (sections may contain a dash: FL-A)
export function splitSeat(id) {
  const m = /^(.*)-([A-Z])-(\d+)$/.exec(id);
  return m ? { sec: m[1], row: m[2], num: Number(m[3]) } : { sec: id, row: '', num: 0 };
}

// ['104-S-7','104-S-8'] -> '104 · S · 7–8' ; several rows joined with '; '
export function seatRange(ids) {
  if (!ids || !ids.length) return '';
  const groups = new Map();
  for (const id of ids) {
    const p = splitSeat(id);
    const key = `${p.sec} · ${p.row}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p.num);
  }
  const out = [];
  for (const [key, nums] of groups) {
    nums.sort((a, b) => a - b);
    const parts = [];
    let a = nums[0], b = nums[0];
    for (let i = 1; i <= nums.length; i++) {
      if (nums[i] === b + 1) { b = nums[i]; continue; }
      parts.push(a === b ? `${a}` : `${a}–${b}`);
      a = b = nums[i];
    }
    out.push(`${key} · ${parts.join(', ')}`);
  }
  return out.join('; ');
}

export const seatLabel = (id) => { const p = splitSeat(id); return `${p.sec}·${p.row}·${p.num}`; };

export const TIER_NAME = { PLAT: 'Platinum', GOLD: 'Gold', SILVER: 'Silver' };

// Reason sentence; a wheelchair party of 1 needs no companion seat (r3, R-d).
export function reasonText(o) {
  if (o.reason === 'NO_ACCESSIBLE_RUN' && o.party === 1) return 'No free accessible seat at the same or better tier.';
  return REASON_TEXT[o.reason] ?? '';
}

export const REASON_TEXT = {
  NO_RUN_SAME_OR_BETTER_TIER: 'No block at the same or better tier.',
  NO_ACCESSIBLE_RUN: 'No accessible block with a companion seat at the same or better tier.',
  PARTY_TOO_LARGE: 'Party is larger than the planner handles.',
};

// Text for a Needs-decision order that has no lower-tier suggestion.
export function noSuggestionText(o) {
  if (!o || o.status !== 'NEEDS_DECISION' || o.suggestion) return null;
  if (o.noSuggestion === 'NO_LOWER_TIER') return 'No lower tier exists';
  if (o.noSuggestion === 'NO_FREE_LOWER_RUN') return 'No lower-tier option either';
  return null;
}

export function plural(k, one, many = `${one}s`) {
  return `${n(k)} ${k === 1 ? one : many}`;
}

// Light Cypher colouring: keywords, strings, params, comments. Returns DOM nodes.
const KW = /\b(MATCH|OPTIONAL|WHERE|WITH|RETURN|ORDER|BY|LIMIT|SKIP|UNWIND|AS|AND|OR|NOT|IN|CASE|WHEN|THEN|ELSE|END|CREATE|SET|DELETE|DETACH|MERGE|DISTINCT|ANY|SHORTEST|EXISTS|COUNT|SEARCH|FULLTEXT|INDEX|FOR|SCORE|CALL|YIELD|DESC|ASC|true|false|null)\b/;
export function highlight(code) {
  const frag = document.createDocumentFragment();
  const re = /(\/\/[^\n]*)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|(\$[A-Za-z_][A-Za-z0-9_]*)|([A-Za-z_]+)|([\s\S])/g;
  let m, buf = '';
  const flush = () => { if (buf) { frag.append(document.createTextNode(buf)); buf = ''; } };
  const span = (cls, t) => { flush(); const e = document.createElement('span'); e.className = cls; e.textContent = t; frag.append(e); };
  while ((m = re.exec(code))) {
    if (m[1]) span('cm', m[1]);
    else if (m[2]) span('str', m[2]);
    else if (m[3]) span('par', m[3]);
    else if (m[4] && KW.test(m[4]) && m[4].match(KW)[0] === m[4]) span('kw', m[4]);
    else buf += m[0];
  }
  flush();
  return frag;
}
