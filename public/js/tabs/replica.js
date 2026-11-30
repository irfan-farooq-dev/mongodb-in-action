// Tab 6: Replica sets, failover and tunable consistency (lecture §6 and §8)
// Drives a REAL 3-node replica set: crash nodes, watch elections, pause
// replication to get stale reads, and compare write concerns.

import { api, el, esc, highlight, ms, busy, toast } from '../lib.js';

let root;
let timer = null;
let polling = false;
let last = null;
const writeHistory = [];

const ROLE_CLASS = { PRIMARY: 'primary', SECONDARY: 'secondary', DOWN: 'down' };

export function init(r) {
  root = r;
  root.append(el(`<div class="intro">
    <div>
      <h2>Replica sets: high availability</h2>
      <p class="lede">Production MongoDB never runs on one server. A <b>replica set</b> keeps the same data on 3 nodes. The <b>PRIMARY</b> takes all writes and records them in the <b>oplog</b>; <b>SECONDARIES</b> copy the oplog and replay it. If the primary dies, the others hold an <b>election</b>. Everything below is a real 3-node replica set running on your laptop.</p>
    </div>
  </div>`));
  root.append(el('<div id="rs-body"></div>'));
  render();
}

export function onShow() { refresh(); startPolling(); }

function startPolling() {
  if (timer) return;
  timer = setInterval(() => {
    if (!root.classList.contains('active') || document.hidden) return;
    if (last && (last.running || last.starting)) refresh();
  }, 1000);
}

async function refresh() {
  if (polling) return;
  polling = true;
  try { last = await api('rs/status'); render(); } catch { /* server restarting */ } finally { polling = false; }
}

// ---------------------------------------------------------------------------
function render() {
  const body = root.querySelector('#rs-body');
  if (!last || !last.running) {
    const view = last && last.starting ? 'starting' : 'off';
    if (body.dataset.view === view) return;
    body.dataset.view = view;
    body.innerHTML = '';
    body.append(startCard());
    return;
  }
  if (body.dataset.view !== 'on') {
    body.dataset.view = 'on';
    body.innerHTML = '';
    body.append(clusterCard(), el('<div class="grid-2" style="margin-top:16px"></div>'));
    body.lastChild.append(writeCard(), readCard());
    const row = el('<div class="grid-2" style="margin-top:16px"></div>');
    row.append(oplogCard(), eventsCard());
    body.append(row, experimentsCard());
  }
  updateCluster();
  updateOplog();
  updateEvents();
}

// ---------------------------------------------------------------------------
function startCard() {
  const c = el(`<div class="card">
    <div class="grid-2">
      <div class="stack">
        <h3>Start a 3-node replica set</h3>
        <p class="muted">This launches 3 separate <code>mongod</code> processes named <b>rs0</b>, waits for them to elect a primary, and inserts a few attendance records. It takes about 10–15 seconds and uses roughly 300 MB of RAM. It is separate from the database used in the other tabs.</p>
        <div><button class="btn primary go">▶ Start replica set</button></div>
      </div>
      <div class="callout info">
        <b>How it works (lecture §6)</b>
        <ul style="margin:6px 0 0;padding-left:18px">
          <li>Nodes send <b>heartbeats every 2 s</b>.</li>
          <li>If the primary is silent for <b>10 s</b>, secondaries call an <b>election</b>.</li>
          <li>A candidate needs a <b>strict majority</b> of votes (2 of 3). That is why replica sets use an <b>odd</b> number of nodes.</li>
          <li>The most up-to-date secondary wins; failover usually completes in under 12 s.</li>
        </ul>
      </div>
    </div>
  </div>`);
  const btn = c.querySelector('.go');
  if (last && last.starting) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Starting…'; }
  btn.addEventListener('click', () => busy(btn, async () => {
    try { last = await api('rs/start', {}); toast('Replica set rs0 is running'); render(); startPolling(); } catch (err) { toast(err.message, 'err'); }
  }));
  return c;
}

// ---------------------------------------------------------------------------
function clusterCard() {
  const c = el(`<div class="card">
    <div class="card-title">
      <h3>Cluster rs0</h3>
      <span class="badge quorum"></span>
      <span class="badge term"></span>
      <button class="btn sm stepdown" title="replSetStepDown: planned maintenance">⤵ Step down primary</button>
      <button class="btn sm ghost stopall" title="Stop all 3 mongod processes">■ Stop replica set</button>
    </div>
    <div class="rs-banner"></div>
    <div class="rs-app"><span class="rs-app-box">📱 Application (MongoDB driver)<small class="mono">mongodb://node-0,node-1,node-2/?replicaSet=rs0</small></span></div>
    <div class="rs-nodes"></div>
    <p class="muted small" style="margin-top:10px">💥 <b>Crash</b> = kill -9 (the node vanishes, others must wait for heartbeats to time out). ⏻ <b>Shutdown</b> = clean stop (a primary steps down and hands over immediately). ⏸ <b>Pause</b> = the secondary stops applying the oplog, simulating a slow or lagging replica.</p>
  </div>`);
  c.querySelector('.stepdown').addEventListener('click', (e) => act(e.currentTarget, 'rs/stepdown'));
  c.querySelector('.stopall').addEventListener('click', (e) => {
    if (confirm('Stop all 3 nodes of the replica set?')) act(e.currentTarget, 'rs/stop');
  });
  c.querySelector('.rs-nodes').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (b) act(b, `rs/node/${b.dataset.i}/${b.dataset.act}`);
  });
  return c;
}

async function act(btn, path) {
  await busy(btn, async () => {
    try { last = await api(path, {}); render(); } catch (err) { toast(err.message, 'err'); }
  });
}

function updateCluster() {
  const s = last;
  const c = root.querySelector('#rs-body');
  c.querySelector('.quorum').className = `badge quorum ${s.hasQuorum ? 'green' : 'red'}`;
  c.querySelector('.quorum').textContent = `${s.upCount} of 3 nodes up · majority = ${s.majority} ${s.hasQuorum ? '✓' : '✗'}`;
  c.querySelector('.term').textContent = `election term ${s.term ?? '–'}`;
  c.querySelector('.stepdown').disabled = !s.primary;

  // Banner: election in progress / no quorum / healthy
  const banner = c.querySelector('.rs-banner');
  if (!s.primary && !s.hasQuorum) {
    banner.innerHTML = `<div class="callout danger"><b>No majority.</b> Only ${s.upCount} of 3 nodes can see each other, so no node can win an election (it needs 2 votes). The cluster is <b>read-only</b>: writes are refused, reads work only with a read preference that allows secondaries. This is MongoDB being <b>CP</b>: it gives up Availability to keep Consistency. Start a node to restore the majority.</div>`;
  } else if (!s.primary) {
    const since = s.primaryLostAt ? (Date.now() - s.primaryLostAt) / 1000 : 0;
    const pct = Math.min(100, (since * 1000 / (s.electionTimeoutMs + 2000)) * 100);
    banner.innerHTML = `<div class="callout warn"><b>No PRIMARY: ${since.toFixed(1)} s</b>. Secondaries are waiting for the old primary's heartbeats (every ${s.heartbeatMs / 1000} s). After ${s.electionTimeoutMs / 1000} s of silence one of them calls an election. Writes are refused right now.
      <div class="size-bar" style="margin-top:8px;height:14px"><div style="width:${pct}%"></div></div></div>`;
  } else {
    banner.innerHTML = '';
  }

  const nodesEl = c.querySelector('.rs-nodes');
  nodesEl.innerHTML = s.nodes.map((n) => {
    const cls = ROLE_CLASS[n.role] || 'other';
    const actions = [];
    if (n.up) {
      actions.push(`<button class="btn sm" data-act="crash" data-i="${n.i}" title="kill -9">💥 Crash</button>`);
      actions.push(`<button class="btn sm" data-act="shutdown" data-i="${n.i}">⏻ Shutdown</button>`);
      if (n.role === 'SECONDARY') {
        actions.push(n.paused
          ? `<button class="btn sm" data-act="resume" data-i="${n.i}">⏵ Resume</button>`
          : `<button class="btn sm" data-act="pause" data-i="${n.i}">⏸ Pause replication</button>`);
      }
    } else {
      actions.push(`<button class="btn sm primary" data-act="start" data-i="${n.i}">▶ Start node</button>`);
    }
    const lines = [];
    if (n.up) {
      lines.push(`<div><span class="muted">attendance docs</span> <b class="mono">${n.count ?? '–'}</b></div>`);
      if (n.role !== 'PRIMARY') {
        lines.push(n.behind > 0
          ? `<div class="behind"><span class="badge amber">${n.behind} doc${n.behind === 1 ? '' : 's'} behind the primary</span></div>`
          : '<div><span class="badge green">up to date</span></div>');
      }
      if (n.syncingFrom) lines.push(`<div class="muted small sync ${n.paused ? 'paused' : ''}">⇠ pulling oplog from <b>${esc(n.syncingFrom)}</b>${n.paused ? ' (paused)' : ''}</div>`);
      if (n.role === 'PRIMARY') lines.push('<div class="muted small">✍ accepts all writes · writes the oplog</div>');
    } else {
      const ago = n.down ? Math.round((Date.now() - n.down.at) / 1000) : 0;
      lines.push(`<div class="muted small">${n.down ? `${n.down.how === 'crash' ? 'crashed' : 'shut down'} ${ago} s ago` : 'unreachable'}</div>`);
    }
    return `<div class="rs-node ${cls} ${n.paused ? 'paused' : ''}">
      <div class="rs-node-head"><b>${esc(n.name)}</b><span class="mono small muted">${esc(n.host)}</span></div>
      <div class="rs-role">${n.role === 'PRIMARY' ? '👑 ' : ''}${esc(n.role)}${n.paused ? ' <span class="badge amber">paused</span>' : ''}</div>
      <div class="rs-lines">${lines.join('')}</div>
      <div class="row rs-actions">${actions.join('')}</div>
    </div>`;
  }).join('');
}

// ---------------------------------------------------------------------------
function writeCard() {
  const c = el(`<div class="card">
    <div class="card-title"><h3>✍ Write concern</h3><span class="badge">Lecture §8</span></div>
    <p class="muted small">How many nodes must confirm a write before MongoDB says "OK" to the application?</p>
    <div class="row" style="margin:8px 0">
      <select class="w">
        <option value="1">w: 1 (primary only, fastest)</option>
        <option value="majority">w: "majority" (2 of 3, durable)</option>
        <option value="3">w: 3 (all nodes)</option>
        <option value="0">w: 0 (fire and forget)</option>
      </select>
      <label class="small"><input type="checkbox" class="j"> j: true (journal)</label>
    </div>
    <div class="row"><button class="btn primary one">Mark 1 attendance</button><button class="btn many">Mark 50 (timing test)</button></div>
    <div class="out" style="margin-top:12px"></div>
    <div class="hist" style="margin-top:12px"></div>
  </div>`);
  const go = (n, btn) => busy(btn, async () => {
    const w = c.querySelector('.w').value;
    const j = c.querySelector('.j').checked;
    c.querySelector('.out').innerHTML = '<div class="muted small"><span class="spin"></span> Waiting for the write to be acknowledged…</div>';
    try {
      const { result: r } = await api('rs/write', { w, j, n });
      c.querySelector('.out').innerHTML = `
        <pre class="code">${highlight(r.query)}</pre>
        <div style="margin-top:8px">${r.ok
          ? `<span class="badge green">✓ acknowledged</span> <span class="badge">${r.count} write${r.count > 1 ? 's' : ''} in ${ms(r.ms)}</span> <span class="badge blue">${ms(r.perWriteMs)} per write</span>`
          : `<div class="result-error" style="border-radius:8px">${esc(r.error)}${r.done ? `\n(${r.done} of ${r.count} writes succeeded before this)` : ''}</div>`}</div>
        ${r.hint ? `<div class="callout ${r.ok ? '' : 'warn'}" style="margin-top:8px">${esc(r.hint)}</div>` : ''}`;
      if (r.ok && r.count > 1) {
        writeHistory.unshift({ wc: r.writeConcern, per: r.perWriteMs });
        writeHistory.length = Math.min(writeHistory.length, 6);
        renderHist(c.querySelector('.hist'));
      }
      refresh();
    } catch (err) { toast(err.message, 'err'); }
  });
  c.querySelector('.one').addEventListener('click', (e) => go(1, e.currentTarget));
  c.querySelector('.many').addEventListener('click', (e) => go(50, e.currentTarget));
  return c;
}

function renderHist(elm) {
  const max = Math.max(...writeHistory.map((h) => h.per), 0.001);
  elm.innerHTML = `<div class="small muted" style="margin-bottom:4px">Average time per write (last timing tests)</div>
    <div class="ex-bars" style="grid-template-columns: 230px 1fr 80px">${writeHistory.map((h) => `
      <span class="mono small">${esc(h.wc)}</span><div class="bar"><div style="width:${(h.per / max) * 100}%"></div></div><span class="num">${ms(h.per)}</span>`).join('')}</div>`;
}

// ---------------------------------------------------------------------------
function readCard() {
  const c = el(`<div class="card">
    <div class="card-title"><h3>👀 Read preference</h3><span class="badge">Lecture §8</span></div>
    <p class="muted small">Which node should answer a read? Reading from secondaries spreads the load but may return <b>stale</b> data (eventual consistency).</p>
    <div class="row" style="margin:8px 0">
      <select class="rp">
        <option value="primary">primary (default, strong consistency)</option>
        <option value="primaryPreferred">primaryPreferred</option>
        <option value="secondary">secondary</option>
        <option value="secondaryPreferred">secondaryPreferred</option>
        <option value="nearest">nearest</option>
        <optgroup label="Connect straight to one node">
          <option value="node-0">node-0 directly</option>
          <option value="node-1">node-1 directly</option>
          <option value="node-2">node-2 directly</option>
        </optgroup>
      </select>
      <select class="rc" title="readConcern">
        <option value="local">readConcern: local</option>
        <option value="majority">readConcern: majority</option>
      </select>
    </div>
    <button class="btn primary go">Read latest attendance</button>
    <div class="out" style="margin-top:12px"></div>
  </div>`);
  const btn = c.querySelector('.go');
  btn.addEventListener('click', () => busy(btn, async () => {
    c.querySelector('.out').innerHTML = '<div class="muted small"><span class="spin"></span> Selecting a server and reading…</div>';
    try {
      const { result: r } = await api('rs/read', { readPreference: c.querySelector('.rp').value, readConcern: c.querySelector('.rc').value });
      if (!r.ok) {
        c.querySelector('.out').innerHTML = `<pre class="code">${highlight(r.query)}</pre><div class="result-error" style="border-radius:8px;margin-top:8px">${esc(r.error)}</div>${r.hint ? `<div class="callout warn" style="margin-top:8px">${esc(r.hint)}</div>` : ''}`;
        return;
      }
      const stale = r.primaryCount != null && r.total < r.primaryCount;
      c.querySelector('.out').innerHTML = `
        <pre class="code">${highlight(r.query)}</pre>
        <div class="row" style="margin-top:8px"><span class="badge blue">served by ${esc(r.servedBy)}</span><span class="badge">${ms(r.ms)}</span>
        ${stale ? `<span class="badge red">STALE: ${r.total} of ${r.primaryCount} records</span>` : r.primaryCount != null ? `<span class="badge green">up to date: ${r.total} records</span>` : `<span class="badge amber">${r.total} records (no primary to compare)</span>`}</div>
        ${stale ? `<div class="callout warn" style="margin-top:8px">${esc(r.servedBy)} has not applied the latest ${r.primaryCount - r.total} write(s) yet. The primary already has them. This is <b>eventual consistency</b>: the replica will catch up, but right now the app sees old data. Use <code>readPreference: "primary"</code> when users must see their own writes immediately.</div>` : ''}
        <table class="plain" style="margin-top:8px"><tr><th>roll_no</th><th>name</th><th>marked_at</th></tr>
        ${r.docs.map((d) => `<tr><td class="mono">${esc(d.roll_no)}</td><td>${esc(d.name)}</td><td class="mono small">${esc(new Date(d.marked_at).toLocaleTimeString())}</td></tr>`).join('')}</table>`;
    } catch (err) { toast(err.message, 'err'); }
  }));
  return c;
}

// ---------------------------------------------------------------------------
function oplogCard() {
  return el(`<div class="card">
    <div class="card-title"><h3>📜 Oplog on the primary</h3><span class="muted small">local.oplog.rs · newest first</span></div>
    <p class="muted small">Every write becomes an entry in this capped collection. Secondaries read it in order and replay it, so all nodes end up with the same data.</p>
    <div class="oplog"></div>
  </div>`);
}

function updateOplog() {
  const elm = root.querySelector('#rs-body .oplog');
  if (!elm) return;
  const ops = last.oplog || [];
  const OP = { i: 'insert', u: 'update', d: 'delete', c: 'command' };
  elm.innerHTML = ops.length ? `<div class="table-wrap" style="max-height:300px"><table class="docs"><thead><tr><th>ts</th><th>op</th><th>ns</th><th>o (document)</th></tr></thead><tbody>
    ${ops.map((o) => `<tr><td class="mono small">${esc(o.ts)}</td><td><span class="badge ${o.op === 'i' ? 'green' : o.op === 'd' ? 'red' : 'amber'}">${o.op} · ${OP[o.op] || ''}${o.batch ? ` ×${o.batch}` : ''}</span></td><td class="mono small">${esc(o.ns)}</td><td class="mono small">${esc(JSON.stringify(o.o))}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty">No entries (no reachable primary)</div>';
}

function eventsCard() {
  return el(`<div class="card">
    <div class="card-title"><h3>🕒 Event timeline</h3></div>
    <div class="rs-events"></div>
  </div>`);
}

function updateEvents() {
  const elm = root.querySelector('#rs-body .rs-events');
  if (!elm) return;
  elm.innerHTML = (last.events || []).slice(0, 25).map((e) => `<div class="rs-ev ${e.type}"><span class="mono small muted">${new Date(e.at).toLocaleTimeString()}</span> ${esc(e.msg)}</div>`).join('') || '<div class="empty">No events yet</div>';
}

// ---------------------------------------------------------------------------
function experimentsCard() {
  const ex = [
    ['Automatic failover', 'Press <b>💥 Crash</b> on the PRIMARY. Watch the yellow banner count up: nothing happens for ~10 s (missed heartbeats), then a secondary becomes PRIMARY and the term increases. Now <b>▶ Start</b> the old node: it comes back as a SECONDARY and copies what it missed.'],
    ['Planned maintenance', 'Press <b>⤵ Step down primary</b>. The primary hands over voluntarily, so the election takes ~1 s instead of ~11 s. Compare with <b>⏻ Shutdown</b> vs <b>💥 Crash</b>.'],
    ['Stale reads (eventual consistency)', '<b>⏸ Pause replication</b> on one secondary. Mark 5 attendances with <code>w: 1</code>. Read with "<i>that node directly</i>": the result is <b>STALE</b>. Read with <code>primary</code>: up to date. Press <b>⏵ Resume</b> and read again.'],
    ['Write concern speed vs safety', 'Run <b>Mark 50</b> with <code>w: 1</code>, then with <code>w: "majority"</code>. Majority is slower because the primary waits for a secondary to confirm each write. With one secondary paused, <code>w: 3</code> times out but <code>w: "majority"</code> still works (2 of 3).'],
    ['Losing the majority (CAP)', 'Crash or shut down <b>two</b> nodes. The last node cannot get 2 votes, so it steps down to SECONDARY: no writes at all. Reads with <code>secondaryPreferred</code> still work. MongoDB picks <b>Consistency over Availability</b> (CP).'],
  ];
  return el(`<div class="card" style="margin-top:16px">
    <div class="card-title"><h3>🧪 Try these experiments</h3></div>
    <ol class="experiments">${ex.map(([t, d]) => `<li><b>${t}.</b> <span class="muted">${d}</span></li>`).join('')}</ol>
  </div>`);
}
