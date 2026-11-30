// Reusable "query console": preset list + lesson + editable mongosh command +
// results (shell / table / explain views) + live collection viewer.

import { api, el, esc, highlight, highlightSql, docTable, toast, busy, ms, idKey, dataChanged, onDataChanged } from './lib.js';
import { explainView } from './explain.js';

/**
 * @param {HTMLElement} root
 * @param {{ presets: Array, viewerCollection: string, extraToolbar?: HTMLElement }} opts
 *   preset = { group, title, op, code, explain (html), sql?, tip? (html), collection? }
 */
export function createConsole(root, opts) {
  const node = el(`
    <div>
      <div class="console">
        <aside class="card presets"></aside>
        <section class="stack" style="min-width:0">
          <div class="card">
            <div class="lesson"></div>
            <div class="editor-wrap">
              <textarea class="editor" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="mongosh command"></textarea>
            </div>
            <div class="editor-bar">
              <button class="btn primary run">▶ Run</button>
              <span class="muted small"><kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>Enter</kbd> to run · edit the command freely · several commands can be separated with <code>;</code></span>
              <span class="spacer"></span>
              <span class="toolbar-extra"></span>
            </div>
            <div class="results"></div>
          </div>
          <div class="card viewer"></div>
        </section>
      </div>
    </div>`);
  root.append(node);

  const presetsEl = node.querySelector('.presets');
  const lessonEl = node.querySelector('.lesson');
  const editor = node.querySelector('.editor');
  const runBtn = node.querySelector('.run');
  const resultsEl = node.querySelector('.results');
  if (opts.extraToolbar) node.querySelector('.toolbar-extra').append(opts.extraToolbar);

  const viewer = createViewer(node.querySelector('.viewer'), opts.viewerCollection);

  // ----- presets -----
  let group = null;
  opts.presets.forEach((p, i) => {
    if (p.group !== group) { presetsEl.append(el(`<h4>${esc(p.group)}</h4>`)); group = p.group; }
    const b = el(`<button class="preset" data-i="${i}">${esc(p.title)}<span class="op">${esc(p.op || '')}</span></button>`);
    b.addEventListener('click', () => select(i));
    presetsEl.append(b);
  });

  function select(i) {
    const p = opts.presets[i];
    presetsEl.querySelectorAll('.preset').forEach((b) => b.classList.toggle('active', Number(b.dataset.i) === i));
    lessonEl.innerHTML = `
      <h3>${esc(p.title)}</h3>
      <div class="muted">${p.explain || ''}</div>
      ${p.tip ? `<div class="callout ${p.tipType || ''}" style="margin-top:10px">${p.tip}</div>` : ''}
      ${p.sql ? `<details class="sql-eq" open><summary>SQL equivalent</summary><pre class="code sql wrap" style="margin-top:6px">${highlightSql(p.sql)}</pre></details>` : ''}`;
    editor.value = p.code;
    autosize();
    resultsEl.innerHTML = '';
    const coll = p.collection || (p.code.match(/db\.([A-Za-z_][\w]*)\./) || [])[1];
    if (coll && coll !== viewer.collection) viewer.show(coll);
  }

  function autosize() {
    editor.style.height = 'auto';
    editor.style.height = `${Math.max(110, editor.scrollHeight + 4)}px`;
  }
  editor.addEventListener('input', autosize);
  editor.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); }
    if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); }
  });
  runBtn.addEventListener('click', run);

  async function run() {
    await busy(runBtn, async () => {
      try {
        const { results } = await api('shell', { source: editor.value });
        renderResults(results);
        // Show the collection the (last) command touched, with highlights
        const last = [...results].reverse().find((r) => r.collection);
        if (last) {
          const hl = { inserted: new Set(), updated: new Set(), deleted: [] };
          for (const r of results) {
            if (r.collection !== last.collection || !r.changes) continue;
            (r.changes.inserted || []).forEach((id) => hl.inserted.add(id));
            (r.changes.updated || []).forEach((id) => hl.updated.add(id));
            hl.deleted.push(...(r.changes.deleted || []));
          }
          await viewer.show(last.collection, hl);
          if (results.some((r) => r.changes)) dataChanged({ source: 'console' });
        }
      } catch (err) {
        resultsEl.innerHTML = '';
        resultsEl.append(el(`<div class="result-block"><div class="result-error">${esc(err.message)}</div></div>`));
      }
    });
  }

  function renderResults(results) {
    resultsEl.innerHTML = '';
    for (const r of results) {
      const block = el(`<div class="result-block">
        <div class="result-head">
          <code title="${esc(r.command)}">${esc(r.command)}</code>
          ${r.error ? '<span class="badge red">error</span>' : `<span class="badge">${ms(r.ms)}</span>`}
          ${summaryBadges(r)}
          <span class="view-toggle"></span>
        </div>
        <div class="result-body"></div>
      </div>`);
      const body = block.querySelector('.result-body');
      if (r.error) {
        body.append(el(`<div class="result-error">${esc(r.error)}</div>`));
        resultsEl.append(block);
        continue;
      }
      const views = { Shell: () => el(`<pre class="code">${highlight(r.output)}</pre>`) };
      if (r.kind === 'docs' && Array.isArray(r.data) && r.data.length) views.Table = () => docTable(r.data);
      if (r.kind === 'explain') views.Explain = () => explainView(r.data);
      const toggle = block.querySelector('.view-toggle');
      const names = Object.keys(views);
      const show = (name) => {
        body.innerHTML = '';
        body.append(views[name]());
        toggle.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.textContent === name));
      };
      if (names.length > 1) {
        names.forEach((n) => { const b = el(`<button>${n}</button>`); b.onclick = () => show(n); toggle.append(b); });
      }
      show(r.kind === 'explain' ? 'Explain' : 'Shell');
      resultsEl.append(block);
    }
  }

  select(0);
  return { select, viewer, run, setCode: (c) => { editor.value = c; autosize(); } };
}

function summaryBadges(r) {
  if (r.error) return '';
  const d = r.data;
  const b = [];
  if (r.kind === 'docs') b.push(`<span class="badge blue">${d.length}${r.truncated ? '+' : ''} document${d.length === 1 ? '' : 's'}</span>`);
  if (r.truncated) b.push('<span class="badge amber" title="The playground shows at most 100 documents">showing first 100</span>');
  if (d && typeof d === 'object' && !Array.isArray(d)) {
    if ('insertedId' in d || 'insertedCount' in d) b.push(`<span class="badge green">inserted ${d.insertedCount ?? 1}</span>`);
    if ('matchedCount' in d) b.push(`<span class="badge">matched ${d.matchedCount}</span><span class="badge amber">modified ${d.modifiedCount}</span>`);
    if (d.upsertedCount) b.push('<span class="badge green">upserted 1</span>');
    if ('deletedCount' in d) b.push(`<span class="badge red">deleted ${d.deletedCount}</span>`);
  }
  return b.join('');
}

// ---------------------------------------------------------------------------
// Collection viewer: the live contents of a collection with changed rows marked
// ---------------------------------------------------------------------------
export function createViewer(root, initial) {
  root.innerHTML = `
    <div class="viewer-head">
      <h3>Collection</h3>
      <select class="coll" aria-label="collection"></select>
      <span class="badge count"></span>
      <span class="spacer" style="flex:1"></span>
      <span class="legend"><span><i style="background:var(--accent-2)"></i>inserted</span><span><i style="background:var(--warn)"></i>updated</span><span><i style="background:var(--danger)"></i>deleted</span><span><b style="color:var(--faint)">—</b> field missing</span></span>
      <button class="btn sm ghost refresh" title="Reload">⟳</button>
    </div>
    <div class="tbl"></div>
    <p class="muted small" style="margin:8px 0 0">Click a row to see the full document. Columns are the union of all fields, because documents in one collection don't have to share a schema.</p>`;
  const sel = root.querySelector('.coll');
  const countEl = root.querySelector('.count');
  const tbl = root.querySelector('.tbl');
  const state = { collection: initial };

  async function loadNames() {
    const cols = await api('collections');
    const names = cols.map((c) => c.name);
    if (state.collection && !names.includes(state.collection)) names.push(state.collection);
    sel.innerHTML = names.map((n) => `<option ${n === state.collection ? 'selected' : ''}>${esc(n)}</option>`).join('');
  }

  async function show(collection, hl = {}) {
    state.collection = collection;
    await loadNames();
    try {
      const { docs, total } = await api(`docs/${encodeURIComponent(collection)}?limit=100`);
      countEl.textContent = `${total} document${total === 1 ? '' : 's'}${total > 100 ? ' · showing 100' : ''}`;
      tbl.innerHTML = '';
      tbl.append(docTable(docs, hl));
      const first = tbl.querySelector('tr.hl-ins, tr.hl-upd, tr.hl-del');
      // Scroll only inside the table, so the page stays on the query result
      const wrap = tbl.querySelector('.table-wrap');
      if (first && wrap) wrap.scrollTo({ top: Math.max(0, first.offsetTop - wrap.clientHeight / 2), behavior: 'smooth' });
    } catch (err) {
      tbl.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
    }
  }

  sel.addEventListener('change', () => show(sel.value));
  root.querySelector('.refresh').addEventListener('click', () => show(state.collection));
  onDataChanged((info) => { if (info.source === 'reset') show(state.collection); });
  show(initial);

  return { show, get collection() { return state.collection; } };
}

export { idKey };
