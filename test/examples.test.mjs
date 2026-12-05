// QA L-m1: Run right after picking a console example must run that example,
// even when the example text is still loading over the network (~400 ms live).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ExampleLibrary, exampleParams } from '../docs/js/app/examples.js';

const TEXTS = { 'a.cypher': 'RETURN 1 // a', 'b.cypher': 'RETURN 2 // b\n// params: {"x": 1}', 'c.cypher': 'RETURN 3 // c' };
const slowFetch = (ms) => (file) => new Promise((r) => setTimeout(() => r(TEXTS[file]), ms));

// the console's Run: wait for the last pick, then read the editor
async function run(library, editor) {
  await library.settled();
  return editor.value;
}

test('L-m1 Run right after a pick runs the picked example, not the previous text (pick during preload)', async () => {
  const lib = new ExampleLibrary(slowFetch(80));
  const editor = { value: 'RETURN 0 // previous' };
  lib.preload(Object.keys(TEXTS));
  lib.choose('b.cypher', (t) => { editor.value = t; }); // pick while still loading
  assert.equal(await run(lib, editor), TEXTS['b.cypher']);
});

test('L-m1 only the latest of two quick picks is shown and run', async () => {
  const lib = new ExampleLibrary(slowFetch(60));
  const editor = { value: '' };
  lib.preload(Object.keys(TEXTS));
  lib.choose('a.cypher', (t) => { editor.value = t; });
  lib.choose('c.cypher', (t) => { editor.value = t; });
  assert.equal(await run(lib, editor), TEXTS['c.cypher']);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(editor.value, TEXTS['c.cypher'], 'a late "a" never overwrites "c"');
});

test('L-m1 after the preload, a pick is applied at once (no network wait)', async () => {
  const lib = new ExampleLibrary(slowFetch(30));
  await lib.preload(Object.keys(TEXTS));
  const editor = { value: '' };
  lib.choose('a.cypher', (t) => { editor.value = t; });
  assert.equal(editor.value, TEXTS['a.cypher']);
});

test('L-m1 a file missing from the preload is fetched on pick', async () => {
  let calls = 0;
  const lib = new ExampleLibrary((f) => { calls++; return calls === 1 ? Promise.reject(new Error('net')) : Promise.resolve(TEXTS[f]); });
  await lib.preload(['a.cypher']);
  const editor = { value: '' };
  lib.choose('a.cypher', (t) => { editor.value = t; });
  assert.equal(await run(lib, editor), TEXTS['a.cypher']);
});

test('example params comment is parsed', () => {
  assert.equal(exampleParams(TEXTS['b.cypher']), '{"x": 1}');
  assert.equal(exampleParams(TEXTS['a.cypher']), '{}');
});
