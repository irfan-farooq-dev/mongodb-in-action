// A real 3-node MongoDB replica set for the "Replica Set" tab (lecture §6 and §8).
//
// It is separate from the main playground database and only starts when a
// student opens the tab and presses "Start", because three mongod processes
// take ~10 s to start and elect a primary.
//
// What students can do to it:
//   crash(i)    kill -9 a node: secondaries notice missing heartbeats (every 2 s)
//               and hold an election after the 10 s election timeout
//   shutdown(i) clean shutdown: a primary steps down and hands over at once
//   start(i)    restart a node: it rejoins as SECONDARY and catches up from the oplog
//   pause(i)    fsyncLock a secondary: it stops applying the oplog, so reads
//               from it return stale data (eventual consistency)
//   stepDown()  ask the primary to step down (planned maintenance)

const { MongoClient } = require('mongodb');
const roster = require('../data/students.json');

const DB = 'university';
const COLL = 'attendance';
const ELECTION_TIMEOUT_MS = 10000;
const HEARTBEAT_MS = 2000;

const state = {
  rs: null,
  starting: null,
  client: null,     // replica-set aware client (what an application uses)
  direct: [],       // one direct connection per node (to inspect each node)
  paused: new Set(),
  down: new Map(),  // index -> { how: 'crash'|'shutdown', at }
  events: [],
  prev: null,       // previous status snapshot, to detect changes
  primaryLostAt: null,
  readOwners: new Map(),
};

const nodeName = (i) => `node-${i}`;

function log(msg, type = 'info') {
  state.events.unshift({ at: Date.now(), msg, type });
  state.events.length = Math.min(state.events.length, 60);
}

async function start() {
  if (state.rs) return;
  if (state.starting) return state.starting;
  state.starting = (async () => {
    const { MongoMemoryReplSet } = require('mongodb-memory-server');
    log('Starting 3 mongod processes and electing a primary…');
    const rs = await MongoMemoryReplSet.create({
      replSet: {
        count: 3,
        name: 'rs0',
        storageEngine: 'wiredTiger',
        configSettings: { electionTimeoutMillis: ELECTION_TIMEOUT_MS, heartbeatIntervalMillis: HEARTBEAT_MS },
      },
    });
    state.client = new MongoClient(rs.getUri(), { serverSelectionTimeoutMS: 4000, monitorCommands: true });
    state.client.on('commandStarted', (e) => {
      const c = e.command && e.command.comment;
      if (typeof c === 'string' && c.startsWith('read-')) state.readOwners.set(c, e.address);
    });
    await state.client.connect();
    state.direct = rs.servers.map((s) => new MongoClient(`${s.getUri()}?directConnection=true`, {
      serverSelectionTimeoutMS: 700, connectTimeoutMS: 700, socketTimeoutMS: 2000,
    }));
    // A few attendance records to start with
    const docs = roster.slice(0, 5).map((s, i) => ({ roll_no: s.roll_no, name: s.name, lecture: 23, status: 'present', marked_at: new Date(Date.now() - (5 - i) * 60000) }));
    await state.client.db(DB).collection(COLL).insertMany(docs, { writeConcern: { w: 'majority' } });
    state.rs = rs;
    log('Replica set rs0 is ready: 1 PRIMARY + 2 SECONDARIES', 'good');
  })();
  try { await state.starting; } finally { state.starting = null; }
}

async function stopAll() {
  if (!state.rs) return;
  await Promise.allSettled(state.direct.map((c) => c.close()));
  await state.client?.close().catch(() => {});
  await state.rs.stop().catch(() => {});
  Object.assign(state, { rs: null, client: null, direct: [], prev: null, primaryLostAt: null });
  state.paused.clear();
  state.down.clear();
  log('Replica set stopped');
}

function requireRs() {
  if (!state.rs) {
    const e = new Error('The replica set is not running. Press "Start replica set" first.');
    e.status = 400;
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

async function nodeView(i) {
  const c = state.direct[i];
  try {
    const [st, count] = await Promise.all([
      c.db('admin').command({ replSetGetStatus: 1 }),
      c.db(DB).collection(COLL).countDocuments({}),
    ]);
    return { ok: true, st, count };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function status() {
  if (!state.rs) return { running: false, starting: Boolean(state.starting), events: state.events };
  const views = await Promise.all(state.rs.servers.map((_, i) => nodeView(i)));
  const ports = state.rs.servers.map((s) => s.instanceInfo?.port);

  // Prefer the primary's view of the cluster; otherwise any reachable node.
  const ref = views.find((v) => v.ok && v.st.myState === 1) || views.find((v) => v.ok);
  const members = ref ? ref.st.members : [];
  const primaryMember = members.find((m) => m.stateStr === 'PRIMARY');
  const primaryOptime = primaryMember ? new Date(primaryMember.optimeDate).getTime() : null;

  const nodes = state.rs.servers.map((s, i) => {
    const v = views[i];
    const m = members.find((x) => Number(x.name.split(':')[1]) === ports[i]) || {};
    const self = v.ok ? v.st.members.find((x) => x.self) : null;
    const role = v.ok ? self.stateStr : 'DOWN';
    const optime = self ? new Date(self.optimeDate).getTime() : null;
    return {
      i,
      name: nodeName(i),
      host: `127.0.0.1:${ports[i]}`,
      role,
      up: v.ok,
      paused: state.paused.has(i),
      down: state.down.get(i) || null,
      count: v.ok ? v.count : null,
      optime,
      lagMs: primaryOptime && optime != null && role !== 'PRIMARY' ? Math.max(0, primaryOptime - optime) : 0,
      syncingFrom: self && self.syncSourceHost ? `node-${ports.indexOf(Number(self.syncSourceHost.split(':')[1]))}` : null,
      pingMs: m.pingMs ?? null,
      lastHeartbeat: m.lastHeartbeat ? new Date(m.lastHeartbeat).getTime() : null,
      votes: 1,
    };
  });

  const primary = nodes.find((n) => n.role === 'PRIMARY') || null;
  for (const n of nodes) n.behind = primary && n.up && n.count != null ? Math.max(0, primary.count - n.count) : 0;
  const term = ref ? Number(ref.st.term) : null;
  detectChanges(nodes, primary, term);

  // Latest oplog entries from the primary (or any reachable node)
  let oplog = [];
  const src = primary ? state.direct[primary.i] : (views.findIndex((v) => v.ok) >= 0 ? state.direct[views.findIndex((v) => v.ok)] : null);
  if (src) {
    try {
      const entries = await src.db('local').collection('oplog.rs')
        .find({ $or: [{ ns: `${DB}.${COLL}` }, { 'o.applyOps.ns': `${DB}.${COLL}` }] })
        .sort({ $natural: -1 }).limit(8).toArray();
      oplog = entries.map((e) => {
        const ops = e.op === 'c' && e.o.applyOps ? e.o.applyOps : [e];
        const first = ops[0];
        return {
          ts: `Timestamp({ t: ${e.ts.high >>> 0}, i: ${e.ts.low >>> 0} })`,
          op: first.op,
          ns: first.ns,
          batch: ops.length > 1 ? ops.length : null,
          o: first.op === 'i' ? { roll_no: first.o.roll_no, name: first.o.name, status: first.o.status } : first.o,
          wall: e.wall,
        };
      });
    } catch { /* node went away mid-request */ }
  }

  const upCount = nodes.filter((n) => n.up).length;
  return {
    running: true,
    nodes,
    primary: primary ? primary.name : null,
    term,
    majority: 2,
    upCount,
    hasQuorum: upCount >= 2,
    primaryLostAt: state.primaryLostAt,
    electionTimeoutMs: ELECTION_TIMEOUT_MS,
    heartbeatMs: HEARTBEAT_MS,
    oplog,
    events: state.events,
    uri: state.rs.getUri(),
  };
}

function detectChanges(nodes, primary, term) {
  const prev = state.prev;
  state.prev = { roles: nodes.map((n) => n.role), primary: primary?.name || null, term };
  if (!prev) return;
  nodes.forEach((n, i) => {
    if (prev.roles[i] !== n.role) log(`${n.name}: ${prev.roles[i]} → ${n.role}`, n.role === 'DOWN' ? 'bad' : 'info');
  });
  if (prev.primary && !primary && !state.primaryLostAt) {
    state.primaryLostAt = Date.now();
    log('No PRIMARY! Writes are refused until a majority elects a new one.', 'bad');
  }
  if (primary && prev.primary !== primary.name) {
    const gap = state.primaryLostAt ? Date.now() - state.primaryLostAt : null;
    const took = gap == null ? '' : ` ${gap < 1000 ? `${gap} ms` : `${(gap / 1000).toFixed(1)} s`} after the old primary was lost`;
    log(`Election: ${primary.name} is the new PRIMARY (term ${term})${took}`, 'good');
    state.primaryLostAt = null;
  }
}

// ---------------------------------------------------------------------------
// Node actions
// ---------------------------------------------------------------------------

function server(i) {
  requireRs();
  const s = state.rs.servers[i];
  if (!s) throw Object.assign(new Error('No such node'), { status: 400 });
  return s;
}

async function isPrimary(i) {
  try { return (await state.direct[i].db('admin').command({ hello: 1 })).isWritablePrimary; } catch { return false; }
}

async function crash(i) {
  const s = server(i);
  if (state.down.has(i)) throw Object.assign(new Error(`${nodeName(i)} is already down`), { status: 400 });
  const wasPrimary = await isPrimary(i);
  state.paused.delete(i);
  s.instanceInfo.instance.mongodProcess.kill('SIGKILL');
  state.down.set(i, { how: 'crash', at: Date.now() });
  if (wasPrimary) state.primaryLostAt = Date.now();
  log(`💥 You crashed ${nodeName(i)} (kill -9)${wasPrimary ? ': it was the PRIMARY. Secondaries will notice the missing heartbeats…' : ''}`, 'bad');
}

async function shutdown(i) {
  const s = server(i);
  if (state.down.has(i)) throw Object.assign(new Error(`${nodeName(i)} is already down`), { status: 400 });
  const wasPrimary = await isPrimary(i);
  if (state.paused.has(i)) await resume(i).catch(() => {});
  if (wasPrimary) state.primaryLostAt = Date.now();
  log(`⏻ Clean shutdown of ${nodeName(i)}${wasPrimary ? ' (PRIMARY steps down and hands over immediately)' : ''}`);
  state.down.set(i, { how: 'shutdown', at: Date.now() });
  await s.stop({ doCleanup: false });
}

async function restart(i) {
  const s = server(i);
  if (!state.down.has(i)) throw Object.assign(new Error(`${nodeName(i)} is already running`), { status: 400 });
  log(`▶ Restarting ${nodeName(i)}: it will rejoin as SECONDARY and copy missed writes from the oplog`);
  // After kill -9 the library still thinks the process runs; stop() resets it (keeps the data files).
  if (s.state === 'running') await s.stop({ doCleanup: false }).catch(() => {});
  await s.start(true);
  state.down.delete(i);
}

async function pause(i) {
  server(i);
  if (await isPrimary(i)) throw Object.assign(new Error('Pause a SECONDARY, not the primary (pausing the primary would block all writes).'), { status: 400 });
  await state.direct[i].db('admin').command({ fsync: 1, lock: true });
  state.paused.add(i);
  log(`⏸ ${nodeName(i)} stopped applying the oplog (simulated replication lag). Reads from it are now stale.`, 'warn');
}

async function resume(i) {
  server(i);
  await state.direct[i].db('admin').command({ fsyncUnlock: 1 });
  state.paused.delete(i);
  log(`⏵ ${nodeName(i)} resumed replication and is catching up`);
}

async function stepDown() {
  requireRs();
  const st = await status();
  if (!st.primary) throw Object.assign(new Error('There is no primary to step down'), { status: 400 });
  const i = st.nodes.find((n) => n.role === 'PRIMARY').i;
  state.primaryLostAt = Date.now();
  log(`⤵ Asked ${nodeName(i)} to step down (planned maintenance)`);
  try {
    await state.direct[i].db('admin').command({ replSetStepDown: 30, secondaryCatchUpPeriodSecs: 5 });
  } catch (err) {
    // The primary closes connections while stepping down; that is expected.
    if (!/connection|closed|interrupted|stepdown|not primary/i.test(err.message)) throw err;
  }
}

// ---------------------------------------------------------------------------
// Client operations: write concern and read preference (lecture §8)
// ---------------------------------------------------------------------------

function hintFor(err) {
  const m = `${err.name} ${err.codeName || ''} ${err.message}`;
  if (/ServerSelection|ECONNREFUSED|not primary|NotWritablePrimary|PrimarySteppedDown|InterruptedDueToReplStateChange/i.test(m)) {
    return 'No PRIMARY was available. Writes (and primary reads) need a primary, and a primary needs a majority (2 of 3) of nodes that can see each other. During an election MongoDB refuses writes rather than risk conflicting data: it chooses Consistency over Availability (CP).';
  }
  if (/WriteConcernTimeout|waiting for replication timed out/i.test(m)) {
    return 'The primary saved the write, but not enough nodes confirmed it within wtimeout (3 s). The write is NOT rolled back; the client just could not be told it is durable on the requested number of nodes.';
  }
  return null;
}
const errText = (err) => `${err.codeName ? `MongoServerError[${err.codeName}]` : err.name}: ${err.message}`;

function parseW(w) {
  if (w === 'majority') return 'majority';
  const n = Number(w);
  return Number.isInteger(n) && n >= 0 && n <= 3 ? n : 1;
}

async function write({ w = 1, j = false, n = 1 }) {
  requireRs();
  const writeConcern = { w: parseW(w), wtimeout: 3000 };
  if (j) writeConcern.journal = true;
  const count = Math.max(1, Math.min(Number(n) || 1, 200));
  const coll = state.client.db(DB).collection(COLL);
  const wcText = `{ w: ${typeof writeConcern.w === 'string' ? `"${writeConcern.w}"` : writeConcern.w}${j ? ', j: true' : ''}, wtimeout: 3000 }`;
  const pick = () => roster[Math.floor(Math.random() * roster.length)];
  const sample = pick();
  const query = count === 1
    ? `db.attendance.insertOne(\n  { roll_no: "${sample.roll_no}", name: "${sample.name}", lecture: 23, status: "present", marked_at: new Date() },\n  { writeConcern: ${wcText} }\n)`
    : `// ${count} separate inserts, one after another\ndb.attendance.insertOne({ ... }, { writeConcern: ${wcText} })`;

  const t0 = process.hrtime.bigint();
  let done = 0;
  try {
    for (let k = 0; k < count; k++) {
      const s = k === 0 ? sample : pick();
      await coll.insertOne({ roll_no: s.roll_no, name: s.name, lecture: 23, status: 'present', marked_at: new Date() }, { writeConcern });
      done++;
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    return { ok: true, ms, perWriteMs: ms / count, count, query, writeConcern: wcText };
  } catch (err) {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    return { ok: false, ms, count, done, query, writeConcern: wcText, error: errText(err), hint: hintFor(err) };
  }
}

async function read({ readPreference = 'primary', readConcern = 'local' }) {
  requireRs();
  const prefs = ['primary', 'primaryPreferred', 'secondary', 'secondaryPreferred', 'nearest'];
  const directIdx = /^node-\d$/.test(readPreference) ? Number(readPreference.slice(5)) : -1;
  const rp = directIdx >= 0 ? readPreference : prefs.includes(readPreference) ? readPreference : 'primary';
  const rc = ['local', 'majority', 'available'].includes(readConcern) ? readConcern : 'local';
  const token = `read-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const query = directIdx >= 0
    ? `// mongosh connected straight to ${rp} (directConnection=true)\ndb.attendance.find({}).sort({ marked_at: -1 }).limit(3)\n  .readConcern("${rc}")`
    : `db.attendance.find({}).sort({ marked_at: -1 }).limit(3)\n  .readPref("${rp}")              // where to read\n  .readConcern("${rc}")             // how "committed" the data must be`;
  const t0 = process.hrtime.bigint();
  try {
    if (directIdx >= 0 && !state.direct[directIdx]) throw new Error('No such node');
    const coll = directIdx >= 0
      ? state.direct[directIdx].db(DB).collection(COLL, { readPreference: 'secondaryPreferred', readConcern: { level: rc } })
      : state.client.db(DB).collection(COLL, { readPreference: rp, readConcern: { level: rc } });
    // One command, so the count and the documents come from the same node
    const [res] = await coll.aggregate([
      { $facet: {
        total: [{ $count: 'n' }],
        latest: [{ $sort: { marked_at: -1 } }, { $limit: 3 }, { $project: { _id: 0, roll_no: 1, name: 1, marked_at: 1 } }],
      } },
    ], { comment: token }).toArray();
    const docs = res.latest;
    const total = res.total[0] ? res.total[0].n : 0;
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const addr = state.readOwners.get(token);
    state.readOwners.delete(token);
    const port = addr ? Number(addr.split(':')[1]) : null;
    const i = directIdx >= 0 ? directIdx : state.rs.servers.findIndex((s) => s.instanceInfo?.port === port);
    let primaryCount = null;
    try { primaryCount = await state.client.db(DB).collection(COLL).countDocuments({}); } catch { /* no primary */ }
    return { ok: true, ms, servedBy: i >= 0 ? nodeName(i) : addr, servedByIndex: i, total, primaryCount, docs, query, readPreference: rp, readConcern: rc };
  } catch (err) {
    return { ok: false, query, readPreference: rp, readConcern: rc, error: errText(err), hint: hintFor(err) };
  }
}

module.exports = { start, stopAll, status, crash, shutdown, restart, pause, resume, stepDown, write, read };
