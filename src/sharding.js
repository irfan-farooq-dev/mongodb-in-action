// Sharding simulator for the "Sharding" tab (lecture §7).
//
// A real sharded cluster needs the `mongos` router binary, which is not part
// of mongodb-memory-server, so this module plays the roles of mongos and the
// config servers. Everything else is real:
//   - each shard is its own MongoDB database (shard_0, shard_1, ...), and
//     documents are really inserted into / moved between them
//   - hashed shard keys use MongoDB's own hash function ($toHashedIndexKey)
//   - queries are really executed only on the shards that the router targets
//
// Simplifications (said on the page too): a chunk holds a few documents
// instead of 128 MB, and the balancer compares chunk counts per shard.

const { getDb } = require('./db');
const roster = require('../data/students.json');

const MIN = { $minKey: 1 };
const MAX = { $maxKey: 1 };
const isMin = (k) => k === MIN;
const isMax = (k) => k === MAX;
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

const KEYS = {
  roll_no: { field: 'roll_no', hashed: false, label: '{ roll_no: 1 }' },
  roll_no_hashed: { field: 'roll_no', hashed: true, label: '{ roll_no: "hashed" }' },
  enrolled_at: { field: 'enrolled_at', hashed: false, label: '{ enrolled_at: 1 }' },
  enrolled_at_hashed: { field: 'enrolled_at', hashed: true, label: '{ enrolled_at: "hashed" }' },
  city: { field: 'city', hashed: false, label: '{ city: 1 }' },
};

const CITIES = ['Lahore', 'Lahore', 'Lahore', 'Faisalabad', 'Gujranwala', 'Multan', 'Sialkot', 'Kasur', 'Sheikhupura'];

const sim = {
  config: null,     // { key, shards, chunkDocs, balancer }
  chunks: [],       // { id, min, max, shard, count, jumbo }
  events: [],
  lastBatch: null,
  nextChunkId: 1,
  admission: 0,     // counter for new roll numbers
  clock: 0,         // simulated enrolment time
};

const shardName = (i) => `shard-${i}`;
const shardColl = (i) => getDb().client.db(`sim_shard_${i}`).collection('students');
const keyDef = () => KEYS[sim.config.key];
const storeField = () => (keyDef().hashed ? '_hash' : keyDef().field);

function log(msg, type = 'info') {
  sim.events.unshift({ at: Date.now(), msg, type });
  sim.events.length = Math.min(sim.events.length, 80);
}

// ---------------------------------------------------------------------------
// Key helpers
// ---------------------------------------------------------------------------

// Comparable form of a key value: bigint (hashed), number (date ms) or string
function comparable(v) {
  if (v === MIN || v === MAX) return v;
  if (typeof v === 'bigint') return v;
  if (v instanceof Date) return v.getTime();
  return v;
}

function cmp(a, b) {
  if (a === b) return 0;
  if (isMin(a) || isMax(b)) return -1;
  if (isMax(a) || isMin(b)) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

// Value as stored in the shard collection (for range queries on the shard)
function toStored(k) {
  if (!keyDef().hashed && keyDef().field === 'enrolled_at' && typeof k === 'number') return new Date(k);
  return k;
}

function rangeFilter(chunk) {
  const f = {};
  if (!isMin(chunk.min)) f.$gte = toStored(chunk.min);
  if (!isMax(chunk.max)) f.$lt = toStored(chunk.max);
  return Object.keys(f).length ? { [storeField()]: f } : {};
}

function chunkFor(k) {
  return sim.chunks.find((c) => cmp(c.min, k) <= 0 && cmp(k, c.max) < 0);
}

// MongoDB's own hash of a value
async function hashValues(values) {
  if (!values.length) return [];
  const rows = await getDb().aggregate(
    [{ $documents: values.map((v) => ({ v })) }, { $project: { _id: 0, h: { $toHashedIndexKey: '$v' } } }],
    { useBigInt64: true },
  ).toArray();
  return rows.map((r) => r.h);
}

function display(k) {
  if (isMin(k)) return 'MinKey';
  if (isMax(k)) return 'MaxKey';
  if (typeof k === 'bigint') return `Long('${k}')`;
  if (keyDef().field === 'enrolled_at' && typeof k === 'number') return `ISODate('${new Date(k).toISOString().slice(0, 19)}Z')`;
  return `'${k}'`;
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

async function reset({ key = 'roll_no', shards = 3, chunkDocs = 6, balancer = true, load = true } = {}) {
  if (!KEYS[key]) key = 'roll_no';
  shards = Math.max(2, Math.min(Number(shards) || 3, 4));
  chunkDocs = Math.max(3, Math.min(Number(chunkDocs) || 6, 30));
  for (let i = 0; i < 4; i++) await getDb().client.db(`sim_shard_${i}`).dropDatabase();

  sim.config = { key, shards, chunkDocs, balancer: Boolean(balancer) };
  sim.events = [];
  sim.lastBatch = null;
  sim.nextChunkId = 1;
  sim.admission = 0;
  sim.clock = Date.UTC(2026, 8, 1, 9, 0, 0);

  for (let i = 0; i < shards; i++) {
    const c = shardColl(i);
    await c.createIndex({ [storeField()]: 1 });
  }

  if (keyDef().hashed) {
    // Hashed sharding pre-splits the hash space: 2 chunks per shard.
    const n = shards * 2;
    const span = (INT64_MAX - INT64_MIN) / BigInt(n);
    sim.chunks = Array.from({ length: n }, (_, i) => ({
      id: sim.nextChunkId++,
      min: i === 0 ? MIN : INT64_MIN + span * BigInt(i),
      max: i === n - 1 ? MAX : INT64_MIN + span * BigInt(i + 1),
      shard: Math.floor(i / 2),
      count: 0,
      jumbo: false,
    }));
    log(`sh.shardCollection("university.students", ${keyDef().label}): hash space pre-split into ${n} chunks, 2 per shard`, 'good');
  } else {
    sim.chunks = [{ id: sim.nextChunkId++, min: MIN, max: MAX, shard: 0, count: 0, jumbo: false }];
    log(`sh.shardCollection("university.students", ${keyDef().label}): one chunk [MinKey, MaxKey) on shard-0`, 'good');
  }

  if (load) await insert({ kind: 'class' });
  return state();
}

// ---------------------------------------------------------------------------
// Inserts (through "mongos")
// ---------------------------------------------------------------------------

function newAdmission() {
  sim.admission += 1;
  sim.clock += 60 * 1000; // one admission per minute: a monotonically increasing timestamp
  const s = roster[(sim.admission * 7) % roster.length];
  return {
    roll_no: `BITF26M${String(sim.admission).padStart(3, '0')}`,
    name: `${s.name.split(' ')[0]} (new)`,
    city: CITIES[sim.admission % CITIES.length],
    cgpa: Math.round((3 + ((sim.admission * 37) % 100) / 100) * 100) / 100,
    enrolled_at: new Date(sim.clock),
  };
}

function classDocs() {
  return roster.map((s, i) => ({
    roll_no: s.roll_no,
    name: s.name,
    city: CITIES[(i * 5) % CITIES.length],
    cgpa: Math.round((3 + ((i * 53) % 100) / 100) * 100) / 100,
    enrolled_at: new Date(Date.UTC(2023, 9, 2, 9, 0, 0) + i * 60000),
  }));
}

async function insert({ kind = 'new', n = 10 } = {}) {
  if (!sim.config) await reset({ load: false });
  const docs = kind === 'class' ? classDocs() : Array.from({ length: Math.max(1, Math.min(Number(n) || 10, 200)) }, newAdmission);
  const def = keyDef();
  if (def.hashed) {
    const hashes = await hashValues(docs.map((d) => d[def.field]));
    docs.forEach((d, i) => { d._hash = hashes[i]; });
  }

  const perShard = Array(sim.config.shards).fill(0);
  const perChunk = {};
  const groups = Array.from({ length: sim.config.shards }, () => []);
  for (const d of docs) {
    const k = comparable(def.hashed ? d._hash : d[def.field]);
    const ch = chunkFor(k);
    ch.count += 1;
    perShard[ch.shard] += 1;
    perChunk[ch.id] = (perChunk[ch.id] || 0) + 1;
    groups[ch.shard].push(d);
  }
  for (let i = 0; i < groups.length; i++) if (groups[i].length) await shardColl(i).insertMany(groups[i]);

  const label = kind === 'class' ? `Loaded the ${docs.length} class students` : `Inserted ${docs.length} new admissions (${docs[0].roll_no} … ${docs[docs.length - 1].roll_no})`;
  const busiest = Math.max(...perShard);
  const hot = docs.length >= 5 && busiest / docs.length >= 0.7;
  log(`${label} → ${perShard.map((c, i) => `${shardName(i)}: ${c}`).join(', ')}${hot ? `  🔥 hotspot: ${Math.round((busiest / docs.length) * 100)}% hit one shard` : ''}`, hot ? 'bad' : 'info');

  sim.lastBatch = { kind, total: docs.length, perShard, perChunk, first: docs[0].roll_no, last: docs[docs.length - 1].roll_no, hot };
  await splitOversized();
  if (sim.config.balancer) await balance();
  // After splits, show which of the (new) chunks now hold this batch's documents
  const after = {};
  for (const d of docs) {
    const ch = chunkFor(comparable(def.hashed ? d._hash : d[def.field]));
    after[ch.id] = (after[ch.id] || 0) + 1;
  }
  sim.lastBatch.perChunk = after;
  return state();
}

// ---------------------------------------------------------------------------
// Chunk splitting and the balancer
// ---------------------------------------------------------------------------

async function splitOversized() {
  const field = storeField();
  let guard = 0;
  for (;;) {
    const big = sim.chunks.find((c) => c.count > sim.config.chunkDocs && !c.jumbo);
    if (!big || guard++ > 200) break;
    const docs = await shardColl(big.shard).find(rangeFilter(big), { projection: { [field]: 1 }, sort: { [field]: 1 }, useBigInt64: true }).toArray();
    const keys = docs.map((d) => comparable(d[field]));
    // Split at the middle document, moved forward to a key boundary
    let m = Math.floor(keys.length / 2);
    while (m < keys.length && m > 0 && cmp(keys[m], keys[m - 1]) === 0) m++;
    if (m >= keys.length) {
      m = Math.floor(keys.length / 2);
      while (m > 0 && cmp(keys[m], keys[m - 1]) === 0) m--;
    }
    if (m <= 0 || m >= keys.length) {
      big.jumbo = true;
      log(`⚠ Chunk #${big.id} has ${big.count} docs but every one has the same shard key value (${display(keys[0])}). It cannot be split: a "jumbo" chunk. Low-cardinality shard keys cause this.`, 'bad');
      continue;
    }
    const splitAt = keys[m];
    const right = { id: sim.nextChunkId++, min: splitAt, max: big.max, shard: big.shard, count: keys.length - m, jumbo: false };
    big.max = splitAt;
    big.count = m;
    sim.chunks.splice(sim.chunks.indexOf(big) + 1, 0, right);
    log(`✂ Split chunk #${big.id} at ${display(splitAt)} → #${big.id} (${big.count} docs) + #${right.id} (${right.count} docs)`);
  }
}

function chunkCounts() {
  const counts = Array(sim.config.shards).fill(0);
  for (const c of sim.chunks) counts[c.shard] += 1;
  return counts;
}

async function migrate(chunk, to) {
  const from = chunk.shard;
  const docs = await shardColl(from).find(rangeFilter(chunk), { useBigInt64: true }).toArray();
  if (docs.length) {
    await shardColl(to).insertMany(docs);
    await shardColl(from).deleteMany({ _id: { $in: docs.map((d) => d._id) } });
  }
  chunk.shard = to;
  log(`⇄ Balancer moved chunk #${chunk.id} [${display(chunk.min)}, ${display(chunk.max)}) with ${docs.length} docs: ${shardName(from)} → ${shardName(to)}`, 'warn');
}

async function balance() {
  let moves = 0;
  for (let round = 0; round < 50; round++) {
    const counts = chunkCounts();
    const max = Math.max(...counts);
    const min = Math.min(...counts);
    if (max - min < 2) break; // balanced enough (migration threshold)
    const from = counts.indexOf(max);
    const to = counts.indexOf(min);
    const candidate = sim.chunks.find((c) => c.shard === from && !c.jumbo);
    if (!candidate) break;
    await migrate(candidate, to);
    moves++;
  }
  return moves;
}

async function runBalancer() {
  if (!sim.config) await reset();
  const moves = await balance();
  if (!moves) log('Balancer: chunks are already evenly spread, nothing to move');
  return state();
}

async function setBalancer(on) {
  if (!sim.config) await reset();
  sim.config.balancer = Boolean(on);
  log(`sh.${on ? 'startBalancer' : 'stopBalancer'}()`);
  if (on) await balance();
  return state();
}

// ---------------------------------------------------------------------------
// Query routing (what mongos does)
// ---------------------------------------------------------------------------

async function route(filter) {
  const def = keyDef();
  const cond = filter[def.field];
  const all = () => [...new Set(sim.chunks.map((c) => c.shard))].sort();
  const isPlain = (v) => v !== null && (typeof v !== 'object' || v instanceof Date);

  if (cond === undefined) {
    return { shards: all(), targeted: false, reason: `The filter does not contain the shard key field "${def.field}", so mongos cannot know where the documents live. It must ask every shard (scatter-gather).` };
  }
  let values = null;
  if (isPlain(cond)) values = [cond];
  else if (cond && typeof cond === 'object' && !(cond instanceof RegExp)) {
    if ('$eq' in cond && isPlain(cond.$eq)) values = [cond.$eq];
    else if (Array.isArray(cond.$in) && cond.$in.every(isPlain)) values = cond.$in;
  }

  if (values) {
    const keys = def.hashed ? await hashValues(values) : values.map(comparable);
    const chunks = keys.map((k) => chunkFor(comparable(k)));
    const shards = [...new Set(chunks.map((c) => c.shard))].sort();
    const how = def.hashed ? 'hashes the value with MongoDB\'s hash function and looks up which chunk owns that hash' : 'looks up which chunk range contains the value';
    return {
      shards, targeted: shards.length < sim.config.shards, chunkIds: chunks.map((c) => c.id),
      hashes: def.hashed ? keys.map((k) => `Long('${k}')`) : null,
      reason: `Equality on the shard key: mongos ${how} in the config servers' routing table → ${chunks.map((c) => `chunk #${c.id}`).join(', ')}.`,
    };
  }

  const ops = cond && typeof cond === 'object' && !(cond instanceof RegExp) ? Object.keys(cond) : [];
  if (ops.length && ops.every((o) => ['$gt', '$gte', '$lt', '$lte'].includes(o))) {
    if (def.hashed) {
      return { shards: all(), targeted: false, reason: 'A RANGE on a HASHED shard key: neighbouring values are scattered across the hash space, so mongos must ask every shard. This is the price of hashed sharding (slow range scans).' };
    }
    const lo = cond.$gt ?? cond.$gte;
    const hi = cond.$lt ?? cond.$lte;
    const L = lo === undefined ? MIN : comparable(lo);
    const H = hi === undefined ? MAX : comparable(hi);
    const chunks = sim.chunks.filter((c) => cmp(c.max, L) > 0 && cmp(c.min, H) <= 0);
    const shards = [...new Set(chunks.map((c) => c.shard))].sort();
    return { shards, targeted: shards.length < sim.config.shards, chunkIds: chunks.map((c) => c.id), reason: `A range on a RANGED shard key: only chunks overlapping the range are needed (${chunks.map((c) => `#${c.id}`).join(', ')}).` };
  }

  return { shards: all(), targeted: false, reason: 'This kind of condition (regex, $ne, $exists …) cannot be mapped to chunk ranges, so mongos asks every shard.' };
}

async function query(filter) {
  if (!sim.config) await reset();
  const r = await route(filter);
  const perShard = [];
  let docs = [];
  for (let i = 0; i < sim.config.shards; i++) {
    if (!r.shards.includes(i)) { perShard.push({ shard: shardName(i), contacted: false }); continue; }
    const t0 = process.hrtime.bigint();
    const [found, count] = await Promise.all([
      shardColl(i).find(filter, { projection: { _hash: 0 }, limit: 10, sort: { roll_no: 1 } }).toArray(),
      shardColl(i).countDocuments(filter),
    ]);
    perShard.push({ shard: shardName(i), contacted: true, matched: count, ms: Number(process.hrtime.bigint() - t0) / 1e6 });
    docs = docs.concat(found.map((d) => ({ ...d, _shard: shardName(i) })));
  }
  docs.sort((a, b) => (a.roll_no < b.roll_no ? -1 : 1));
  return { ...r, shards: r.shards.map(shardName), perShard, docs: docs.slice(0, 15), total: perShard.reduce((s, p) => s + (p.matched || 0), 0) };
}

// ---------------------------------------------------------------------------
// State for the UI
// ---------------------------------------------------------------------------

function state() {
  if (!sim.config) return { ready: false, keys: Object.fromEntries(Object.entries(KEYS).map(([k, v]) => [k, v.label])) };
  const counts = Array(sim.config.shards).fill(0);
  for (const c of sim.chunks) counts[c.shard] += c.count;
  const chunkCnt = chunkCounts();
  return {
    ready: true,
    config: { ...sim.config, keyLabel: keyDef().label, field: keyDef().field, hashed: keyDef().hashed },
    keys: Object.fromEntries(Object.entries(KEYS).map(([k, v]) => [k, v.label])),
    shards: counts.map((n, i) => ({ name: shardName(i), docs: n, chunks: chunkCnt[i] })),
    chunks: sim.chunks.map((c) => ({ id: c.id, min: display(c.min), max: display(c.max), shard: c.shard, count: c.count, jumbo: c.jumbo })),
    lastBatch: sim.lastBatch,
    total: counts.reduce((a, b) => a + b, 0),
    events: sim.events.slice(0, 40),
  };
}

module.exports = { reset, insert, runBalancer, setBalancer, query, state, KEYS };
