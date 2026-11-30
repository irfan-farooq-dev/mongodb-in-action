// Tab 3: Embedding vs Referencing (lecture section 4)
import { api, el, esc, highlight, ms, bytes, busy, toast } from '../lib.js';

let root;

export async function init(r) {
  root = r;
  root.append(el(`<div class="intro">
    <div>
      <h2>Embedding vs referencing</h2>
      <p class="lede">Golden rule: <b>data that is accessed together should be stored together.</b> The same class data exists twice in this database: <code>students</code> with courses <b>embedded</b>, and <code>students_ref</code> + <code>enrollments</code> + <code>courses</code> linked by <b>references</b>. Compare them on reads, on updates and on growth.</p>
    </div>
  </div>`));

  root.append(el(`<div class="grid-2" style="margin-bottom:16px">
    <div class="callout"><b>Embedding = carry-on backpack.</b> Everything is inside the one bag in your hand. Best for one-to-one and one-to-few (an order and its line items, a student and their 5 courses).</div>
    <div class="callout info"><b>Referencing = baggage claim ticket.</b> You carry a small ticket (an <code>_id</code>) that points to a big suitcase stored elsewhere. Best for one-to-many that grows without limit, and many-to-many.</div>
  </div>`));

  root.append(readCard(), updateCard(), growthCard(), guideCard());
}

// ---------------------------------------------------------------------------
// 1. Reading a full profile
// ---------------------------------------------------------------------------
function readCard() {
  const card = el(`<div class="card">
    <div class="card-title"><h3>1 · Read one student's full profile (with course titles)</h3>
      <select class="stu" style="max-width:300px"></select>
      <button class="btn primary go">▶ Compare</button></div>
    <div class="out"><div class="empty">Press Compare to run all three approaches against the database.</div></div>
  </div>`);
  api('model/students').then((list) => {
    card.querySelector('.stu').innerHTML = list.map((s) => `<option value="${esc(s.roll_no)}" ${s.roll_no === 'BITF23M014' ? 'selected' : ''}>${esc(s.roll_no)} · ${esc(s.name)}</option>`).join('');
  });
  const btn = card.querySelector('.go');
  btn.addEventListener('click', () => busy(btn, async () => {
    try {
      const d = await api('embed/compare', { roll: card.querySelector('.stu').value });
      const max = Math.max(d.embedded.ms, d.manual.ms, d.lookup.ms);
      const box = (title, x, badge, note) => `<div class="approach ${x.ms === max ? 'slow' : ''}">
        <div class="row"><b>${title}</b>${badge}</div>
        <div class="row"><span class="badge ${x.roundTrips === 1 ? 'green' : 'amber'}">${x.roundTrips} round trip${x.roundTrips > 1 ? 's' : ''}</span><span class="badge">${ms(x.ms)} avg</span></div>
        <div class="meter"><div style="width:${(x.ms / max) * 100}%"></div></div>
        <pre class="code">${highlight(x.queries.join('\n'))}</pre>
        <p class="muted small">${note}</p>
        <details><summary>Result</summary><pre class="code" style="margin-top:6px">${highlight(x.result)}</pre></details>
      </div>`;
      card.querySelector('.out').innerHTML = `<div class="grid-3">
        ${box('A · Embedded', d.embedded, '<span class="badge green">students</span>', `One read returns everything (${bytes(d.embedded.bytes)}). The whole document is read and written atomically.`)}
        ${box('B · Referenced (app joins)', d.manual, '<span class="badge amber">3 collections</span>', 'The application sends 3 queries one after another and stitches the results together itself.')}
        ${box('C · Referenced + $lookup', d.lookup, '<span class="badge blue">server-side join</span>', 'One round trip, but the server still performs a join across collections on every read.')}
      </div>
      <p class="muted small" style="margin-top:10px">Times are averaged over ${d.repeat} runs on your machine. Here the database is on the same laptop; in the cloud every extra round trip also adds network latency (often 1–5 ms each), so B gets much slower.</p>`;
    } catch (err) { toast(err.message, 'err'); }
  }));
  return card;
}

// ---------------------------------------------------------------------------
// 2. Updating shared data
// ---------------------------------------------------------------------------
function updateCard() {
  const card = el(`<div class="card">
    <div class="card-title"><h3>2 · Rename a course (the cost of duplication)</h3></div>
    <p class="muted">Embedding copies the course title into every student who takes it. Renaming the course means touching all of those documents. With references, the title lives in one place.</p>
    <div class="row" style="margin:10px 0">
      <select class="code-sel"><option value="EI-339">EI-339</option><option value="CS-301">CS-301</option><option value="CC-311">CC-311</option><option value="IT-332">IT-332</option><option value="IT-352">IT-352</option><option value="CS-342">CS-342</option></select>
      <input type="text" class="title" value="Cloud Computing & DevOps" style="min-width:240px">
      <button class="btn primary go">▶ Rename in both designs</button>
    </div>
    <div class="out"></div>
  </div>`);
  const btn = card.querySelector('.go');
  btn.addEventListener('click', () => busy(btn, async () => {
    try {
      const d = await api('embed/rename-course', { code: card.querySelector('.code-sel').value, title: card.querySelector('.title').value });
      card.querySelector('.out').innerHTML = `<div class="grid-2">
        <div class="approach"><div class="row"><b>Embedded</b><span class="badge amber">${d.embedded.modified} documents modified</span><span class="badge">${ms(d.embedded.ms)}</span></div>
          <pre class="code">${highlight(d.embedded.query)}</pre><pre class="code">${highlight(d.embedded.result)}</pre></div>
        <div class="approach"><div class="row"><b>Referenced</b><span class="badge green">${d.referenced.modified} document modified</span><span class="badge">${ms(d.referenced.ms)}</span></div>
          <pre class="code">${highlight(d.referenced.query)}</pre><pre class="code">${highlight(d.referenced.result)}</pre></div>
      </div>
      <p class="muted small" style="margin-top:8px">Trade-off: embedding makes reads fast but writes to duplicated data touch many documents. Choose based on what your app does more often. Course titles rarely change, so embedding them is usually fine.</p>`;
    } catch (err) { toast(err.message, 'err'); }
  }));
  return card;
}

// ---------------------------------------------------------------------------
// 3. The 16 MB limit
// ---------------------------------------------------------------------------
function growthCard() {
  const card = el(`<div class="card">
    <div class="card-title"><h3>3 · Unbounded arrays hit the 16 MB document limit</h3><span class="badge red">never embed unbounded data</span></div>
    <p class="muted">An IoT temperature sensor sends a reading every 5 seconds (17,280 per day). If we embed every reading inside the device document, the document keeps growing until MongoDB refuses the write. Click to add days of logs.</p>
    <div class="row" style="margin:12px 0">
      <button class="btn primary d1">+1 day</button>
      <button class="btn d7">+7 days</button>
      <button class="btn fix">🔧 Fix: move logs to their own collection</button>
      <button class="btn ghost reset">↺ Start over</button>
    </div>
    <div class="size-bar"><div style="width:0"></div><span>0 B of 16 MB</span></div>
    <div class="row small muted" style="margin-top:6px"><span class="info"></span></div>
    <div class="err-box" style="margin-top:10px"></div>
    <div class="buckets"></div>
    <pre class="code q" style="margin-top:10px;display:none"></pre>
  </div>`);

  const bar = card.querySelector('.size-bar > div');
  const label = card.querySelector('.size-bar > span');
  const info = card.querySelector('.info');
  const errBox = card.querySelector('.err-box');
  const bucketsEl = card.querySelector('.buckets');
  const qEl = card.querySelector('.q');

  function render(s) {
    const dev = s.device;
    const size = dev ? dev.bytes : 0;
    bar.style.width = `${Math.min(100, (size / s.limit) * 100)}%`;
    label.textContent = `device document: ${bytes(size)} of 16 MB (${((size / s.limit) * 100).toFixed(1)}%)`;
    if (!dev) { info.textContent = 'No device yet.'; return; }
    info.innerHTML = dev.design === 'referenced'
      ? `Design: <b>referenced</b>. Device document stays tiny; <b>${s.buckets}</b> day-documents in <code>sensor_logs</code> (one per day, the "bucket pattern"). Keep adding days: it never fails.`
      : `Design: <b>embedded</b>. ${dev.days} days, <b>${dev.readings.toLocaleString()}</b> readings inside one document.`;
    bucketsEl.innerHTML = dev.design === 'referenced' ? Array.from({ length: Math.min(s.buckets, 120) }, (_, i) => `<span>day ${i}</span>`).join('') + (s.buckets > 120 ? `<span>+${s.buckets - 120}</span>` : '') : '';
  }

  async function call(path, body, btn) {
    await busy(btn, async () => {
      try {
        const s = await api(path, body);
        render(s);
        if (s.writeError) {
          errBox.innerHTML = `<div class="callout danger"><b>MongoDB refused the write:</b><br><code>${esc(s.writeError)}</code><br>The document cannot grow past 16 MB. Embedding was the wrong choice here: use <b>🔧 Fix</b>.</div>`;
        } else errBox.innerHTML = '';
        const q = s.query || (s.queries && s.queries.join('\n'));
        if (q) { qEl.style.display = ''; qEl.innerHTML = highlight(q); }
      } catch (err) { toast(err.message, 'err'); }
    });
  }

  card.querySelector('.d1').addEventListener('click', (e) => call('embed/device/grow', { days: 1 }, e.currentTarget));
  card.querySelector('.d7').addEventListener('click', (e) => call('embed/device/grow', { days: 7 }, e.currentTarget));
  card.querySelector('.fix').addEventListener('click', (e) => call('embed/device/fix', {}, e.currentTarget));
  card.querySelector('.reset').addEventListener('click', (e) => { qEl.style.display = 'none'; call('embed/device/reset', {}, e.currentTarget); });
  api('embed/device').then(render).catch(() => {});
  return card;
}

// ---------------------------------------------------------------------------
function guideCard() {
  const rows = [
    ['Student → address', 'One-to-one', 'Embed', 'Always read together'],
    ['Order → line items', 'One-to-few (bounded)', 'Embed', 'Small, read together, atomic update'],
    ['Student → courses (5–6)', 'One-to-few', 'Embed', 'Fast profile page; titles rarely change'],
    ['Instructor → 10,000 submissions', 'One-to-many (unbounded)', 'Reference', 'Would grow past 16 MB'],
    ['Device → sensor logs', 'One-to-millions', 'Reference (bucket per day)', 'Unbounded growth'],
    ['Students ↔ Courses (whole university)', 'Many-to-many', 'Reference', 'Avoid duplicating big shared data'],
  ];
  return el(`<div class="card">
    <div class="card-title"><h3>Decision guide</h3></div>
    <div style="overflow:auto"><table class="plain"><tr><th>Relationship</th><th>Type</th><th>Choose</th><th>Why</th></tr>
    ${rows.map((r) => `<tr><td>${esc(r[0])}</td><td class="muted">${esc(r[1])}</td><td><span class="badge ${r[2].startsWith('Embed') ? 'green' : 'blue'}">${esc(r[2])}</span></td><td class="muted">${esc(r[3])}</td></tr>`).join('')}</table></div>
  </div>`);
}
