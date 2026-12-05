// Cross-cutting: examples run (AC-29 headless part), no secrets (AC-41), no third-party URLs at runtime (NF-01).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshService } from './helpers.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const ex = (f) => readFileSync(join(root, 'docs/cypher/examples', f), 'utf8');

import { exampleParams as paramsText } from '../docs/js/app/examples.js';
export function exampleParams(text) {
  return JSON.parse(paramsText(text));
}

test('AC-29 console examples: at least 6, each runs without an engine error', () => {
  const index = JSON.parse(ex('index.json'));
  assert.ok(index.length >= 6);
  const svc = freshService();
  svc.setScenarios(['FX-S1']);
  svc.plan();
  for (const e of index) {
    if (e.runaway) continue;
    const text = ex(e.file);
    const env = JSON.parse(svc.db.execute(text, JSON.stringify(exampleParams(text))));
    assert.equal(env.error, null, `${e.file}: ${env.error}`);
    assert.ok(env.rows.length > 0, `${e.file} returns rows`);
  }
});

function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    if (['node_modules', '.git'].includes(f)) continue;
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

test('AC-41 no secrets or .env files in the repo', () => {
  const files = walk(root);
  assert.equal(files.filter((f) => /(^|\/)\.env/.test(f)).length, 0);
  const pat = /(sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
  for (const f of files) {
    if (/\.(wasm|png|ico)$/.test(f)) continue;
    assert.equal(pat.test(readFileSync(f, 'utf8')), false, f);
  }
});

test('NF-01 the page loads nothing from other origins (no http(s) URLs in html/js/css)', () => {
  const files = walk(join(root, 'docs')).filter((f) => /\.(html|js|css)$/.test(f) && !f.includes('/vendor/'));
  for (const f of files) {
    const t = readFileSync(f, 'utf8');
    // the repo URL appears as text in cli.html ("git clone ..."); it is never loaded
    const urls = (t.match(/https?:\/\/[^\s"'`)<]+/g) || []).filter((u) => !u.startsWith('http://www.w3.org/') && u !== 'https://github.com/reseat-demo/reseat-demo.github.io');
    assert.deepEqual(urls, [], f);
  }
});
