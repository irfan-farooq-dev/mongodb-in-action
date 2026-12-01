// Tab 7: Sharding (lecture §7). Shard keys, chunks, hotspots, balancer and
// query routing through mongos. See src/sharding.js for what is simulated.

import { api, el, esc, highlight, ms, busy, toast } from '../lib.js';

const KEY_HINTS = {
  roll_no: { type: 'Ranged', text: 'Contiguous ranges of roll numbers. Range queries are fast, but new admissions (BITF26M001, 002, 003 …) always have the highest value, so they all land in the last chunk.', tone: 'warn' },
  roll_no_hashed: { type: 'Hashed', text: 'MongoDB hashes each roll number first. Consecutive roll numbers get completely different hashes, so new writes spread over all shards. Range queries on roll_no must ask every shard.', tone: '' },
  enrolled_at: { type: 'Ranged on a timestamp', text: 'The lecture\'s warning case: a monotonically increasing timestamp. Every new document is "the newest", so every insert hits the same shard: a write hotspot.', tone: 'danger' },
  enrolled_at_hashed: { type: 'Hashed timestamp', text: 'The fix for the timestamp hotspot: hashing the time spreads inserts evenly.', tone: '' },
  city: { type: 'Low cardinality', text: 'Only a handful of distinct cities. A chunk cannot be split between two documents with the same key value, so "Lahore" becomes one huge jumbo chunk stuck on one shard.', tone: 'danger' },
};

const QUERIES = [
  ['Find one student by roll_no', '{ roll_no: "BITF23M014" }'],
  ['Several roll numbers ($in)', '{ roll_no: { $in: ["BITF23M001", "BITF23M030", "BITF26M005"] } }'],
  ['Range of roll numbers', '{ roll_no: { $gte: "BITF23M010", $lte: "BITF23M020" } }'],
  ['All students from Lahore', '{ city: "Lahore" }'],
  ['Admitted after a time', '{ enrolled_at: { $gte: ISODate("2026-09-01T09:30:00Z") } }'],
  ['CGPA above 3.5 (not a key)', '{ cgpa: { $gt: 3.5 } }'],
];

let root;
let st = null;

export async function init(r) {
  root = r;
  root.append(el(`<div class="intro">
    <div>
      <h2>Sharding: horizontal scaling</h2>
      <p class="lede">When one server cannot hold the data or the writes, MongoDB splits a collection across several <b>shards</b> (each one a replica set). The <b>shard key</b> decides which shard owns each document. Data is cut into <b>chunks</b> (key ranges); the <b>config servers</b> remember which shard owns which chunk; the <b>mongos</b> router sends each query to the right shard(s).</p>
    </div>
  </div>`));
  root.append(el(`<div class="callout info" style="margin-bottom:16px"><b>Analogy (lecture §7): a university library with several buildings.</b> mongos = the help desk at the gate · config servers = the master catalog ("call numbers A–F are in Building 1") · shard key = how you organise the books. Organise by <i>publication year</i> (ranged) and every new 2026 book piles up in the last building; organise by a <i>hash of the ISBN</i> and new books spread over all buildings.</div>`));
  root.append(setupCard());
  root.append(el('<div id="sh-body" class="stack" style="margin-top:16px"></div>'));

  st = await api('shard/state');
  if (!st.ready) st = await api('shard/reset', currentSettings());
  renderAll();
}

// ---------------------------------------------------------------------------
function setupCard() {
  const c = el(`<div class="card">
    <div class="card-title"><h3>1 · Shard the collection</h3><span class="badge">sh.shardCollection()</span></div>
    <div class="row" style="gap:14px">
      <label class="row small">Shard key <select class="key">
        <option value="roll_no">{ roll_no: 1 }  (ranged)</option>
        <option value="roll_no_hashed">{ roll_no: "hashed" }</option>
        <option value="enrolled_at">{ enrolled_at: 1 }  (ranged timestamp)</option>
        <option value="enrolled_at_hashed">{ enrolled_at: "hashed" }</option>
        <option value="city">{ city: 1 }  (low cardinality)</option>
      </select></label>
      <label class="row small">Shards <select class="shards"><option>2</option><option selected>3</option><option>4</option></select></label>
      <label class="row small" title="Real MongoDB splits at 128 MB; we split at a few documents so you can see it">Max docs per chunk <select class="chunk"><option>4</option><option selected>6</option><option>10</option></select></label>
      <button class="btn primary go">⚙ Shard & load the class</button>
    </div>
    <div class="key-hint" style="margin-top:10px"></div>
    <pre class="code cmd" style="margin-top:10px"></pre>
  </div>`);
  const hint = () => {
    const k = c.querySelector('.key').value;
    const h = KEY_HINTS[k];
    c.querySelector('.key-hint').innerHTML = `<div class="callout ${h.tone}"><b>${esc(h.type)}.</b> ${esc(h.text)}</div>`;
    const label = c.querySelector('.key').selectedOptions[0].textContent.split('  ')[0];
    c.querySelector('.cmd').innerHTML = highlight(`sh.enableSharding("university")\nsh.shardCollection("university.students", ${label})`);
  };
  c.querySelector('.key').addEventListener('change', hint);
  hint();
  const btn = c.querySelector('.go');
  btn.addEventListener('click', () => busy(btn, async () => {
    try { st = await api('shard/reset', currentSettings()); renderAll(); } catch (err) { toast(err.message, 'err'); }
  }));
  return c;
}

function currentSettings() {
  return {
    key: root.querySelector('.key').value,
    shards: Number(root.querySelector('.shards').value),
    chunkDocs: Number(root.querySelector('.chunk').value),
    balancer: root.querySelector('#sh-balancer') ? root.querySelector('#sh-balancer').checked : true,
  };
}

// ---------------------------------------------------------------------------
function renderAll() {
  if (st.config) {
    root.querySelector('.key').value = st.config.key;
    root.querySelector('.shards').value = String(st.config.shards);
    root.querySelector('.chunk').value = String(st.config.chunkDocs);
    root.querySelector('.key').dispatchEvent(new Event('change'));
  }
  const body = root.querySelector('#sh-body');
  if (!body.dataset.built) {
    body.dataset.built = '1';
    body.append(clusterCard(), keyspaceCard(), routerCard());
    const row = el('<div class="grid-2"></div>');
    row.append(configCard(), eventsCard());
    body.append(row, experimentsCard());
  }
  updateCluster();
  updateKeyspace();
  updateConfig();
  updateEvents();
}

// ---------------------------------------------------------------------------
function clusterCard() {
  const c = el(`<div class="card">
    <div class="card-title"><h3>2 · Insert through mongos</h3>
      <label class="small row"><input type="checkbox" id="sh-balancer" checked> Balancer on</label>
    </div>
    <div class="row" style="margin-bottom:12px">
      <button class="btn primary i10">+10 new admissions</button>
      <button class="btn i50">+50 new admissions</button>
      <button class="btn bal">⇄ Run balancer now</button>
      <span class="muted small">New admissions get increasing roll numbers (BITF26M001, 002 …) and increasing enrolment times.</span>
    </div>
    <div class="sh-arch">
      <div class="sh-top">
        <div class="sh-box app">📱 Application</div>
        <div class="sh-arrow">→</div>
        <div class="sh-box mongos"><b>mongos</b><small>query router (stateless)</small></div>
        <div class="sh-arrow">⇄</div>
        <div class="sh-box cfg"><b>Config servers</b><small class="cfg-sub"></small></div>
      </div>
      <div class="sh-shards"></div>
    </div>
    <div class="batch" style="margin-top:14px"></div>
  </div>`);
  const act = (btn, path, body) => busy(btn, async () => {
    try { st = await api(path, body); renderAll(); } catch (err) { toast(err.message, 'err'); }
  });
  c.querySelector('.i10').addEventListener('click', (e) => act(e.currentTarget, 'shard/insert', { n: 10 }));
  c.querySelector('.i50').addEventListener('click', (e) => act(e.currentTarget, 'shard/insert', { n: 50 }));
  c.querySelector('.bal').addEventListener('click', (e) => act(e.currentTarget, 'shard/balance', {}));
  c.querySelector('#sh-balancer').addEventListener('change', async (e) => {
    try { st = await api('shard/balancer', { on: e.target.checked }); renderAll(); } catch (err) { toast(err.message, 'err'); }
  });
  return c;
}

function updateCluster() {
  const c = root.querySelector('#sh-body');
  c.querySelector('#sh-balancer').checked = st.config.balancer;
  c.querySelector('.cfg-sub').textContent = `routing table: ${st.chunks.length} chunks`;
  const lb = st.lastBatch;
  const maxDocs = Math.max(...st.shards.map((s) => s.docs), 1);
  c.querySelector('.sh-shards').innerHTML = st.shards.map((s, i) => {
    const got = lb ? lb.perShard[i] : 0;
    const share = lb && lb.total ? got / lb.total : 0;
    const chunks = st.chunks.filter((ch) => ch.shard === i);
    return `<div class="sh-shard s${i} ${share >= 0.7 && lb.total >= 5 ? 'hot' : ''}">
      <div class="row"><b>${esc(s.name)}</b><span class="muted small">replica set</span><span style="flex:1"></span>${got ? `<span class="badge ${share >= 0.7 ? 'red' : 'green'}">+${got} last batch</span>` : ''}</div>
      <div class="sh-docs"><b>${s.docs}</b> <span class="muted small">documents · ${s.chunks} chunk${s.chunks === 1 ? '' : 's'}</span></div>
      <div class="sh-bar"><div style="width:${(s.docs / maxDocs) * 100}%"></div></div>
      <div class="sh-chunks">${chunks.map((ch) => `<span class="chip ${ch.jumbo ? 'jumbo' : ''} ${lb && lb.perChunk[ch.id] ? 'fresh' : ''}" title="[${esc(ch.min)}, ${esc(ch.max)})">#${ch.id} · ${ch.count}${ch.jumbo ? ' JUMBO' : ''}</span>`).join('') || '<span class="muted small">no chunks</span>'}</div>
    </div>`;
  }).join('');

  const batch = c.querySelector('.batch');
  if (!lb) { batch.innerHTML = ''; return; }
  const maxB = Math.max(...lb.perShard, 1);
  batch.innerHTML = `<div class="small muted" style="margin-bottom:6px"><b>Where did the last batch go?</b> ${lb.kind === 'class' ? `${lb.total} class students` : `${lb.total} new admissions ${esc(lb.first)} … ${esc(lb.last)}`}</div>
    <div class="ex-bars" style="grid-template-columns: 80px 1fr 60px">${lb.perShard.map((n, i) => `<span class="mono small">shard-${i}</span><div class="bar"><div class="sbar s${i}" style="width:${(n / maxB) * 100}%"></div></div><span class="num">${n}</span>`).join('')}</div>
    ${lb.hot ? `<div class="callout danger" style="margin-top:10px">🔥 <b>Write hotspot:</b> ${Math.round((Math.max(...lb.perShard) / lb.total) * 100)}% of the inserts went to one shard while the others sat idle. ${st.config.hashed ? '' : st.config.field === 'city' ? 'Most new students share a few cities.' : 'Every new key value is larger than all existing ones, so it always falls into the last chunk (…, MaxKey). The balancer can move <i>old</i> chunks away, but it cannot spread <i>new</i> writes.'}</div>` : lb.total >= 5 ? '<div class="callout" style="margin-top:10px">✓ Writes were spread across the shards: every shard does part of the work, so write throughput scales with the number of shards.</div>' : ''}`;
}

// ---------------------------------------------------------------------------
function keyspaceCard() {
  return el(`<div class="card">
    <div class="card-title"><h3>Key space: chunks from MinKey to MaxKey</h3><span class="muted small ks-label"></span></div>
    <div class="ks"></div>
    <p class="muted small" style="margin-top:8px">Each block is one chunk (a key range), coloured by the shard that owns it. The number is how many documents it holds. Outlined blocks received documents in the last batch. Hover for the exact range.</p>
  </div>`);
}

function updateKeyspace() {
  const c = root.querySelector('#sh-body');
  c.querySelector('.ks-label').textContent = st.config.hashed ? `hashed values of ${st.config.field} (64-bit integers)` : `values of ${st.config.field}`;
  const lb = st.lastBatch;
  c.querySelector('.ks').innerHTML = st.chunks.map((ch) => `<div class="ks-seg s${ch.shard} ${lb && lb.perChunk[ch.id] ? 'fresh' : ''} ${ch.jumbo ? 'jumbo' : ''}" title="chunk #${ch.id}: [${esc(ch.min)}, ${esc(ch.max)}) on shard-${ch.shard}: ${ch.count} docs${ch.jumbo ? ' (jumbo)' : ''}">
      <span class="n">${ch.count}</span>${lb && lb.perChunk[ch.id] ? `<span class="plus">+${lb.perChunk[ch.id]}</span>` : ''}
    </div>`).join('');
}

// ---------------------------------------------------------------------------
function routerCard() {
  const c = el(`<div class="card">
    <div class="card-title"><h3>3 · Query routing: targeted vs scatter-gather</h3></div>
    <p class="muted small">mongos checks whether the filter contains the shard key. If it does, it looks in the routing table and only asks the shard(s) that own matching chunks (<b>targeted</b>). If not, it must ask <b>every</b> shard and merge the answers (<b>scatter-gather</b>), which gets slower as you add shards.</p>
    <div class="row" style="margin:10px 0">${QUERIES.map(([t], i) => `<button class="btn sm q" data-i="${i}">${esc(t)}</button>`).join('')}</div>
    <div class="row" style="align-items:stretch">
      <span class="mono small" style="align-self:center">db.students.find(</span>
      <textarea class="editor filter" spellcheck="false" style="min-height:44px;flex:1;min-width:240px"></textarea>
      <span class="mono small" style="align-self:center">)</span>
      <button class="btn primary route">▶ Route</button>
    </div>
    <div class="route-out" style="margin-top:12px"></div>
  </div>`);
  const ta = c.querySelector('.filter');
  ta.value = QUERIES[0][1];
  c.querySelectorAll('.q').forEach((b) => b.addEventListener('click', () => { ta.value = QUERIES[Number(b.dataset.i)][1]; c.querySelector('.route').click(); }));
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); c.querySelector('.route').click(); } });
  const btn = c.querySelector('.route');
  btn.addEventListener('click', () => busy(btn, async () => {
    try {
      const { result: r } = await api('shard/query', { filter: ta.value });
      const n = st.config.shards;
      c.querySelector('.route-out').innerHTML = `
        <div class="row"><span class="badge ${r.targeted ? 'green' : 'amber'}">${r.targeted ? 'TARGETED' : 'SCATTER-GATHER'}: asked ${r.shards.length} of ${n} shards</span><span class="badge blue">${r.total} document${r.total === 1 ? "" : "s"} found</span><span class="badge">shard key ${esc(st.config.keyLabel)}</span></div>
        <div class="route-vis">
          <div class="sh-box mongos"><b>mongos</b></div>
          <div class="route-lines">${r.perShard.map((p, i) => `<div class="route-line ${p.contacted ? 'on' : ''}"><span class="ln"></span><span class="sh-box s${i} ${p.contacted ? '' : 'idle'}"><b>${esc(p.shard)}</b><small>${p.contacted ? `${p.matched} match${p.matched === 1 ? '' : 'es'} · ${ms(p.ms)}` : 'not contacted'}</small></span></div>`).join('')}</div>
        </div>
        <div class="callout ${r.targeted ? '' : 'warn'}" style="margin-top:10px">${esc(r.reason)}${r.hashes ? `<br><span class="mono small">hash = ${r.hashes.map(esc).join(', ')}</span>` : ''}</div>
        ${r.docs.length ? `<div class="table-wrap" style="margin-top:10px;max-height:260px"><table class="docs"><thead><tr><th>from shard</th><th>roll_no</th><th>name</th><th>city</th><th>cgpa</th><th>enrolled_at</th></tr></thead><tbody>${r.docs.map((d) => `<tr><td><span class="chip s${d._shard.slice(-1)}">${esc(d._shard)}</span></td><td class="mono">${esc(d.roll_no)}</td><td>${esc(d.name)}</td><td>${esc(d.city)}</td><td class="mono">${d.cgpa}</td><td class="mono small">${esc(String(d.enrolled_at).slice(0, 16))}</td></tr>`).join('')}</tbody></table></div>${r.total > r.docs.length ? `<p class="muted small">Showing ${r.docs.length} of ${r.total}.</p>` : ''}` : ''}`;
    } catch (err) {
      c.querySelector('.route-out').innerHTML = `<div class="result-error" style="border-radius:8px">${esc(err.message)}</div>`;
    }
  }));
  return c;
}

// ---------------------------------------------------------------------------
function configCard() {
  return el(`<div class="card">
    <div class="card-title"><h3>Routing table on the config servers</h3><span class="muted small">config.chunks</span></div>
    <div class="cfg-table"></div>
  </div>`);
}

function updateConfig() {
  const f = st.config.field;
  const k = st.config.hashed ? `${f} (hashed)` : f;
  root.querySelector('#sh-body .cfg-table').innerHTML = `<div class="table-wrap" style="max-height:340px"><table class="docs"><thead><tr><th>chunk</th><th>min: { ${esc(k)} }</th><th>max: { ${esc(k)} }</th><th>shard</th><th>docs</th></tr></thead><tbody>
    ${st.chunks.map((ch) => `<tr><td class="mono">#${ch.id}${ch.jumbo ? ' <span class="badge red">jumbo</span>' : ''}</td><td class="mono small">${esc(ch.min)}</td><td class="mono small">${esc(ch.max)}</td><td><span class="chip s${ch.shard}">shard-${ch.shard}</span></td><td class="mono">${ch.count}</td></tr>`).join('')}
  </tbody></table></div>`;
}

function eventsCard() {
  return el(`<div class="card">
    <div class="card-title"><h3>🕒 Splits, migrations and inserts</h3></div>
    <div class="rs-events sh-events"></div>
  </div>`);
}

function updateEvents() {
  root.querySelector('#sh-body .sh-events').innerHTML = st.events.map((e) => `<div class="rs-ev ${e.type}"><span class="mono small muted">${new Date(e.at).toLocaleTimeString()}</span> ${esc(e.msg)}</div>`).join('') || '<div class="empty">No events</div>';
}

// ---------------------------------------------------------------------------
function experimentsCard() {
  const ex = [
    ['The hotspot', 'Choose <code>{ roll_no: 1 }</code>, shard, then press <b>+10 new admissions</b> several times. Every batch goes to the same shard (🔥). The balancer moves old chunks away, so the <i>stored</i> data looks even, but the <i>new writes</i> never spread.'],
    ['Hashing fixes it', 'Switch to <code>{ roll_no: "hashed" }</code> and repeat. Each batch spreads over all shards. Notice that the routing table now holds 64-bit hash ranges, not roll numbers.'],
    ['The lecture\'s timestamp example', 'Try <code>{ enrolled_at: 1 }</code> (like organising books by publication year) and then <code>{ enrolled_at: "hashed" }</code>.'],
    ['Low cardinality', 'Try <code>{ city: 1 }</code>. Chunks that contain only one city cannot be split ("jumbo"). Lahore students all stay on one shard, even though every shard has the same number of chunks.'],
    ['Targeted vs scatter-gather', 'With a <code>roll_no</code> key, "Find one student" asks 1 shard. "All students from Lahore" asks all of them. With the hashed key, the "Range of roll numbers" query becomes scatter-gather. Ranged keys are good for ranges, hashed keys are good for spreading writes.'],
    ['The balancer', 'Untick <b>Balancer on</b>, add 50 admissions, and watch chunks pile up on one shard. Then press <b>⇄ Run balancer now</b> and read the migrations in the event log.'],
  ];
  return el(`<div class="card">
    <div class="card-title"><h3>🧪 Try these experiments</h3></div>
    <ol class="experiments">${ex.map(([t, d]) => `<li><b>${t}.</b> <span class="muted">${d}</span></li>`).join('')}</ol>
    <p class="muted small" style="margin-top:12px">What is simulated: the <b>mongos</b> router, the <b>config servers</b> and the <b>balancer</b> logic run in this app (the router binary isn't part of the test MongoDB download). Real: each shard is its own MongoDB database, documents really move between them, hashed keys use MongoDB's own <code>$toHashedIndexKey</code>, and every query really runs on the shards shown. Real chunks split at 128 MB, not after a few documents.</p>
  </div>`);
}
