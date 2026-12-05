// Cypher console (US-06): examples, Run / Stop / Reset data, table + path view.
import { h, $, clear } from './dom.js';
import { ms, secs } from './format.js';
import { renderLane, fromRelatePath } from './chain.js';
import { StoppedError } from '../engine/client.js';
import { ExampleLibrary, exampleParams } from './examples.js';

const MAX_ROWS = 500;
const MAX_PATHS = 20;

export function initConsole({ getClient, onStopped, onReset, took, notice }) {
  let running = false;
  let last = null;
  let view = 'table';
  const library = new ExampleLibrary((file) => fetch(`cypher/examples/${file}`).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  }));

  loadExamples();
  const mac = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform || '');
  $('#run-kbd').textContent = mac ? '⌘↵' : 'Ctrl+Enter';

  async function loadExamples() {
    const ul = $('#examples');
    try {
      const index = await fetch('cypher/examples/index.json').then((r) => r.json());
      library.preload(index.map((ex) => ex.file)); // all examples in the background (L-m1)
      const show = (text) => {
        $('#cy').value = text;
        $('#params').value = exampleParams(text);
      };
      for (const ex of index) {
        ul.append(h('li', {}, h('button', {
          text: ex.title,
          onclick: () => {
            library.choose(ex.file, show).catch(() => { $('#console-err').textContent = `Example ${ex.file} could not be loaded.`; });
            $('#cy').focus();
          },
        })));
      }
      if (!$('#cy').value) library.choose(index[0].file, (t) => { if (!$('#cy').value) show(t); });
    } catch {
      ul.append(h('li', { class: 'muted', text: 'Examples could not be loaded.' }));
    }
  }

  async function run() {
    if (running) return;
    await library.settled(); // an example picked a moment ago is in the editor before we read it
    const query = $('#cy').value;
    let params = {};
    const err = $('#console-err');
    err.textContent = '';
    try {
      let raw = $('#params').value.trim();
      // a query copied from a Why card carries its parameters as "// params: {...}" (QA m10)
      if ((!raw || raw === '{}') && /^\/\/ params: \{/m.test(query)) { raw = exampleParams(query); $('#params').value = raw; }
      params = raw ? JSON.parse(raw) : {};
      if (typeof params !== 'object' || Array.isArray(params) || params === null) throw new Error('params must be a JSON object');
    } catch (e) {
      err.textContent = `Params are not valid JSON: ${e.message}`;
      return;
    }
    running = true;
    $('#stop').hidden = false;
    $('#run').disabled = true;
    $('#console-ms').textContent = 'running…';
    $('#console-summary').textContent = '';
    clear($('#console-notice'));
    try {
      const { env, render } = await getClient().call('console', { query, params }, { timeoutMs: 0 });
      if (env.error) {
        err.textContent = `Relate said: ${env.error}`;
        $('#result').classList.add('stale');
        $('#console-ms').textContent = '';
      } else {
        last = { env, render };
        $('#result').classList.remove('stale');
        $('#console-ms').textContent = `${env.rows.length} rows · ${ms(env.elapsed_ms)}`;
        // Relate's own renderResult summary line: row count and any write statistics (m9)
        $('#console-summary').textContent = renderSummary(render);
        took(env.elapsed_ms);
        draw();
      }
    } catch (e) {
      if (!(e instanceof StoppedError)) err.textContent = `Relate said: ${e.message}`;
    } finally {
      running = false;
      $('#stop').hidden = true;
      $('#run').disabled = false;
    }
  }

  async function stop() {
    const t0 = performance.now();
    $('#console-ms').textContent = 'stopping…';
    try {
      await getClient().restart('stop');
      await onStopped();
      notice('#console-notice', 'info', `Query stopped. The engine was restarted and the data reloaded (${secs(performance.now() - t0)}).`);
    } catch (e) {
      notice('#console-notice', 'error', `Restart failed: ${e.message}`);
    }
    $('#console-ms').textContent = '';
  }

  async function reset() {
    try {
      const t0 = performance.now();
      const info = await getClient().call('resetData', {}, { timeoutMs: 30000 });
      await onReset(info);
      notice('#console-notice', 'info', `Data reset to the seed: ${info.nodes.toLocaleString('en-US')} nodes, ${info.relationships.toLocaleString('en-US')} relationships (${secs(performance.now() - t0)}). Scenarios are off.`);
    } catch (e) {
      notice('#console-notice', 'error', `Reset failed: ${e.message}`);
    }
  }

  // The summary line from Relate's renderResult: tables end with "N rows",
  // graph (gram) and write results start with a "// ..." comment line.
  // A bare row count repeats the "N rows · ms" next to Run, so only write
  // statistics and other notes are shown (m9; S+ R1 item 7).
  function renderSummary(render) {
    if (!render?.text) return '';
    const lines = render.text.split('\n').map((l) => l.trim()).filter(Boolean);
    const line = (lines.find((l) => l.startsWith('//')) ?? (render.kind === 'table' ? lines.at(-1) : '')).replace(/^\/\/\s*/, '');
    if (!line || /^\d[\d,]*\s+rows?$/i.test(line)) return '';
    return `Relate: ${line}`;
  }

  function pathsOf(env) {
    const out = [];
    for (const row of env.rows) {
      for (const c of env.columns) {
        const v = row[c];
        if (Array.isArray(v) && v.length && v[0]?.kind === 'node' && v.some((x) => x?.kind === 'relationship')) out.push(v);
      }
      if (out.length >= MAX_PATHS) break;
    }
    return out;
  }

  function draw() {
    const body = $('#result-body');
    clear(body);
    if (!last) return;
    const { env } = last;
    const paths = pathsOf(env);
    $('#result-tabs').hidden = paths.length === 0;
    if (!paths.length) view = 'table';
    $('#rt-table').setAttribute('aria-selected', String(view === 'table'));
    $('#rt-path').setAttribute('aria-selected', String(view === 'path'));
    if (view === 'path') {
      body.append(h('p', { class: 'muted', text: `${paths.length} path${paths.length === 1 ? '' : 's'}${paths.length >= MAX_PATHS ? ' (first 20)' : ''}` }));
      for (const p of paths) body.append(renderLane(fromRelatePath(p), { title: 'Result path' }));
      return;
    }
    const table = h('table', { class: 'grid' });
    table.append(h('thead', {}, h('tr', {}, ...env.columns.map((c) => h('th', { scope: 'col', text: c })))));
    const tb = h('tbody');
    for (const row of env.rows.slice(0, MAX_ROWS)) tb.append(h('tr', {}, ...env.columns.map((c) => h('td', { dir: 'auto', text: cell(row[c]) }))));
    table.append(tb);
    body.append(table);
    if (!env.rows.length) body.append(h('p', { class: 'muted', text: 'No rows.' }));
    if (env.rows.length > MAX_ROWS) body.append(h('p', { class: 'muted', text: `Showing ${MAX_ROWS} of ${env.rows.length} rows.` }));
  }

  function cell(v) {
    if (v === null || v === undefined) return 'null';
    if (Array.isArray(v) && v[0]?.kind) return v.map((x) => (x.kind === 'node' ? `(${x.properties?.id ?? x.id})` : `-[:${x.type}]-`)).join('');
    if (typeof v === 'object' && v.kind === 'node') return `(:${v.labels.join(':')} ${v.properties?.id ?? ''})`;
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }

  $('#run').addEventListener('click', run);
  $('#stop').addEventListener('click', stop);
  $('#reset').addEventListener('click', reset);
  $('#rt-table').addEventListener('click', () => { view = 'table'; draw(); });
  $('#rt-path').addEventListener('click', () => { view = 'path'; draw(); });
  $('#cy').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); run(); }
  });
}
