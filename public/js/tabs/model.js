// Tab 1: The document data model (lecture sections 2 and 3)
//  - one document vs the same data shredded into 5 SQL tables
//  - JSON vs Extended JSON vs the real BSON bytes
//  - anatomy of an ObjectId
//  - SQL <-> MongoDB terminology

import { api, el, esc, highlight, highlightSql, bytes, toast, onDataChanged } from '../lib.js';

let root;
let current = 'BITF23M014';

export async function init(r) {
  root = r;
  root.append(el(`<div class="intro">
    <div>
      <h2>The document data model</h2>
      <p class="lede">A student "admission folder": everything about one student lives in <b>one document</b>. Pick a student from the class to see how the same data looks in SQL tables, in JSON and as raw BSON bytes on disk.</p>
    </div>
    <label class="row">Student <select id="m-student" style="max-width:320px"></select></label>
  </div>`));
  root.append(el('<div id="m-body" class="stack"><div class="empty"><span class="spin"></span> Loading…</div></div>'));

  const roster = await api('model/students');
  const sel = root.querySelector('#m-student');
  sel.innerHTML = roster.map((s) => `<option value="${esc(s.roll_no)}" ${s.roll_no === current ? 'selected' : ''}>${esc(s.roll_no)} · ${esc(s.name)}</option>`).join('');
  sel.addEventListener('change', () => { current = sel.value; load(); });
  onDataChanged(() => load());
  load();
}

async function load() {
  const body = root.querySelector('#m-body');
  let d;
  try {
    d = await api(`model/${encodeURIComponent(current)}`);
  } catch (err) {
    body.innerHTML = `<div class="card empty">${esc(err.message)}</div>`;
    return;
  }
  body.innerHTML = '';
  body.append(sqlVsDoc(d), jsonVsBson(d), objectIdCard(d.objectId), terminology());
}

// ---------------------------------------------------------------------------
function miniTable(name, rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  return `<div class="mini-table"><div class="t-name">${esc(name)} <span class="muted">(${rows.length} row${rows.length > 1 ? 's' : ''})</span></div>
    <table><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>
    ${rows.map((r) => `<tr>${cols.map((c) => `<td class="${c.endsWith('_id') || c === 'course_code' ? 'fk' : ''}">${esc(r[c])}</td>`).join('')}</tr>`).join('')}</table></div>`;
}

function sqlVsDoc(d) {
  const tables = Object.entries(d.sql).map(([n, rows]) => miniTable(n, rows)).join('');
  return el(`<div class="card">
    <div class="card-title"><h3>Filing cabinet (SQL) vs admission folder (MongoDB)</h3><span class="badge">Lecture §2, Analogy 1</span></div>
    <div class="vs">
      <div class="stack">
        <div class="row"><b>Relational: 5 tables</b><span class="badge red">4 JOINs to read one student</span></div>
        <div class="sql-tables">${tables}</div>
        <pre class="code sql wrap">${highlightSql(d.sqlQuery)}</pre>
      </div>
      <div class="vs-mid">VS</div>
      <div class="stack">
        <div class="row"><b>MongoDB: 1 document</b><span class="badge green">1 read, no JOIN</span></div>
        <pre class="code">${highlight(d.mongoQuery)}</pre>
        <pre class="code" style="max-height:520px">${highlight(d.shell)}</pre>
      </div>
    </div>
    <p class="muted small" style="margin-top:10px">Blue columns are foreign keys: the "staples" that SQL needs to put the student back together. In MongoDB the address and courses are already inside the document.</p>
  </div>`);
}

// ---------------------------------------------------------------------------
function jsonVsBson(d) {
  const card = el(`<div class="card">
    <div class="card-title"><h3>JSON vs BSON: what is stored on disk?</h3><span class="badge">Lecture §3</span></div>
    <div class="stats-row">
      <div class="stat"><b>${bytes(d.jsonBytes)}</b><span>as JSON text</span></div>
      <div class="stat"><b>${bytes(d.bson.size)}</b><span>as BSON bytes</span></div>
      <div class="stat"><b>${d.bson.fields.length}</b><span>fields (incl. nested)</span></div>
    </div>
    <div class="grid-2">
      <div>
        <div class="row" style="margin-bottom:6px"><b>Plain JSON</b><span class="badge red">types lost</span></div>
        <pre class="code" style="max-height:300px">${highlight(d.plainJson)}</pre>
        <p class="muted small" style="margin-top:6px">JSON only knows string, number, boolean, array, object and null. The ObjectId and the date became plain strings, and the money amount became an object.</p>
      </div>
      <div>
        <div class="row" style="margin-bottom:6px"><b>Extended JSON (canonical)</b><span class="badge green">types kept</span></div>
        <pre class="code" style="max-height:300px">${highlight(d.canonical)}</pre>
        <p class="muted small" style="margin-top:6px">MongoDB tools write BSON types as <code>$oid</code>, <code>$date</code>, <code>$numberDecimal</code>, <code>$numberInt</code>, <code>$numberDouble</code> when they need to export them as text.</p>
      </div>
    </div>
    <h3 style="margin:18px 0 6px">The actual BSON bytes</h3>
    <p class="muted small">Hover a byte (or click a field on the right) to see what it means. Every value is prefixed by a <b>type byte</b> and its <b>field name</b>; strings and sub-documents also carry a <b>length</b>, so MongoDB can skip over a field without reading it.</p>
    <div class="legend legend-bson" style="margin:6px 0 10px"><span><i class="size"></i>length (int32)</span><span><i class="type"></i>type byte</span><span><i class="name"></i>field name</span><span><i class="value"></i>value</span><span><i class="end"></i>end 0x00</span></div>
    <div class="hex-layout">
      <div class="hex"></div>
      <div>
        <div class="byte-info muted">Hover a byte…</div>
        <div class="field-list"></div>
      </div>
    </div>
  </div>`);

  // Render the hex dump: one span per byte, coloured by its role
  const hex = d.bson.hex;
  const n = hex.length / 2;
  const owner = new Array(n);
  d.bson.tokens.forEach((t, i) => { for (let k = t.start; k < t.start + t.len; k++) owner[k] = i; });
  const lines = [];
  for (let row = 0; row < n; row += 16) {
    let bytesHtml = '';
    let ascii = '';
    for (let k = row; k < Math.min(row + 16, n); k++) {
      const t = d.bson.tokens[owner[k]] || { role: 'end' };
      const b = hex.slice(k * 2, k * 2 + 2);
      bytesHtml += `<span class="b r-${t.role}" data-t="${owner[k]}">${b}</span>`;
      const c = parseInt(b, 16);
      ascii += c >= 32 && c < 127 ? esc(String.fromCharCode(c)) : '·';
    }
    lines.push(`<div class="line"><span class="off">${row.toString(16).padStart(4, '0')}</span>${bytesHtml}<span class="ascii">${ascii}</span></div>`);
  }
  const hexEl = card.querySelector('.hex');
  hexEl.innerHTML = lines.join('');
  const info = card.querySelector('.byte-info');

  function hot(pred, label) {
    hexEl.querySelectorAll('.b.hot').forEach((b) => b.classList.remove('hot'));
    hexEl.querySelectorAll('.b').forEach((b) => { if (pred(d.bson.tokens[b.dataset.t])) b.classList.add('hot'); });
    info.innerHTML = label;
    info.classList.remove('muted');
  }

  hexEl.addEventListener('mouseover', (e) => {
    const b = e.target.closest('.b');
    if (!b) return;
    const ti = Number(b.dataset.t);
    const t = d.bson.tokens[ti];
    hot((x) => x === t, `<b>${esc(t.path || 'document')}</b><br>${esc(t.label)} <span class="muted">· ${t.len} byte${t.len > 1 ? 's' : ''} at offset ${t.start}</span>`);
  });

  const fl = card.querySelector('.field-list');
  d.bson.fields.forEach((f) => {
    const row = el(`<div style="padding-left:${8 + f.depth * 14}px"><span>${esc(f.path.split('.').pop())}</span><span class="f-type">${esc(f.type)} · ${f.bytes} B</span></div>`);
    row.addEventListener('click', () => {
      fl.querySelectorAll('.on').forEach((x) => x.classList.remove('on'));
      row.classList.add('on');
      hot((x) => x && x.path && (x.path === f.path || x.path.startsWith(`${f.path}.`)) || false, `<b>${esc(f.path)}</b>: ${esc(f.type)}, ${f.bytes} bytes in total (type + name + value)`);
      const first = hexEl.querySelector('.b.hot');
      if (first) first.scrollIntoView({ block: 'nearest' });
    });
    fl.append(row);
  });
  return card;
}

// ---------------------------------------------------------------------------
function objectIdCard(o) {
  const card = el(`<div class="card">
    <div class="card-title"><h3>Anatomy of an ObjectId (12 bytes)</h3><button class="btn sm gen">Generate a new ObjectId</button></div>
    <div class="oid"><span class="ts"></span><span class="rnd"></span><span class="ctr"></span></div>
    <div class="oid-legend">
      <div><b style="color:#7c4ddb">4 bytes: timestamp</b><span class="when"></span></div>
      <div><b style="color:#0b7bb3">5 bytes: random value</b>unique per machine/process, so two servers never create the same id</div>
      <div><b style="color:#c06400">3 bytes: counter</b><span class="ctrv"></span></div>
    </div>
    <p class="muted small" style="margin-top:10px">ObjectIds are created by the <b>driver on the client</b>, not by a central server. That is why MongoDB can generate unique ids on many machines at once without coordination, which matters in a distributed cloud database. They are also roughly sorted by creation time.</p>
  </div>`);
  const show = (x) => {
    card.querySelector('.ts').textContent = x.timestampHex;
    card.querySelector('.rnd').textContent = x.randomHex;
    card.querySelector('.ctr').textContent = x.counterHex;
    card.querySelector('.when').textContent = ` = ${parseInt(x.timestampHex, 16)} seconds since 1970 → ${new Date(parseInt(x.timestampHex, 16) * 1000).toUTCString()}`;
    card.querySelector('.ctrv').textContent = ` = ${parseInt(x.counterHex, 16)}, increases with every id this process creates`;
  };
  show(o);
  let counter = Math.floor(Math.random() * 0xffffff);
  const rnd = Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, '0')).join('');
  card.querySelector('.gen').addEventListener('click', () => {
    counter = (counter + 1) % 0xffffff;
    const ts = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
    show({ timestampHex: ts, randomHex: rnd, counterHex: counter.toString(16).padStart(6, '0') });
    toast(`ObjectId('${ts}${rnd}${counter.toString(16).padStart(6, '0')}')`);
  });
  return card;
}

// ---------------------------------------------------------------------------
function terminology() {
  const rows = [
    ['Database', 'Database', 'Logical container for collections; its own namespace and permissions.'],
    ['Table', 'Collection', 'Group of documents; does NOT enforce a fixed column schema by default.'],
    ['Row / Tuple', 'Document (BSON)', 'Dynamic key-value structure with nested objects and arrays.'],
    ['Column', 'Field', 'Exists only in the documents that use it.'],
    ['Primary key (id)', '_id field (ObjectId)', 'Mandatory, immutable, unique, automatically indexed.'],
    ['JOIN / Foreign key', 'Embedding or $lookup', 'Related data is usually embedded to avoid JOINs.'],
    ['Index', 'Index', 'B-tree indexes, including on nested fields and arrays.'],
  ];
  return el(`<div class="card">
    <div class="card-title"><h3>Terminology: SQL → MongoDB</h3></div>
    <div style="overflow:auto"><table class="plain"><tr><th>Relational (SQL)</th><th>MongoDB</th><th>Key difference</th></tr>
    ${rows.map((r) => `<tr><td>${esc(r[0])}</td><td><b>${esc(r[1])}</b></td><td class="muted">${esc(r[2])}</td></tr>`).join('')}</table></div>
  </div>`);
}
