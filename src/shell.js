// A tiny "mongosh" so students can type real shell syntax in the browser:
//
//   db.students.find({ city: "Lahore", cgpa: { $gte: 3.5 } }, { name: 1 }).sort({ cgpa: -1 })
//
// How it works:
//   1. parse()   runs the text in a sandboxed JS context where `db` is a fake
//                object. It records which collection/method/arguments were used.
//   2. execute() replays each recorded call against the real MongoDB driver.
//   3. format()  prints values the way mongosh does: ObjectId('...'), ISODate('...').
//
// Note: Node's `vm` module is not a hard security boundary. This app is meant
// to run on a student's own laptop (it binds to 127.0.0.1 only).

const vm = require('vm');
const { ObjectId, Decimal128, Long, Int32, Double, Timestamp, UUID, BSON } = require('mongodb');

const { EJSON } = BSON;

const DISPLAY_CAP = 100; // max documents returned to the browser per query

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

const COLLECTION_METHODS = new Set([
  'find', 'findOne', 'insertOne', 'insertMany', 'updateOne', 'updateMany', 'replaceOne',
  'deleteOne', 'deleteMany', 'countDocuments', 'estimatedDocumentCount', 'distinct', 'aggregate',
  'createIndex', 'dropIndex', 'dropIndexes', 'getIndexes', 'drop',
  'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace', 'stats',
]);
const CURSOR_METHODS = ['sort', 'limit', 'skip', 'project', 'projection', 'count', 'explain', 'toArray', 'pretty', 'hint', 'itcount', 'size'];
const DB_METHODS = new Set(['getCollectionNames', 'createCollection', 'dropDatabase', 'getCollection', 'stats']);

// ---------------------------------------------------------------------------
// 1. Parse
// ---------------------------------------------------------------------------

class ShellError extends Error {}

function shellHelpers() {
  return {
    ObjectId: (hex) => (hex === undefined ? new ObjectId() : new ObjectId(String(hex))),
    ISODate: (s) => (s === undefined ? new Date() : new Date(String(s))),
    NumberDecimal: (s) => Decimal128.fromString(String(s)),
    Decimal128: (s) => Decimal128.fromString(String(s)),
    NumberInt: (n) => new Int32(Number(n)),
    Int32: (n) => new Int32(Number(n)),
    NumberLong: (n) => Long.fromString(String(n)),
    Long: (n) => Long.fromString(String(n)),
    Double: (n) => new Double(Number(n)),
    UUID: (s) => (s === undefined ? new UUID() : new UUID(String(s))),
    Timestamp: (o) => new Timestamp(o || { t: 0, i: 0 }),
  };
}

function parse(source) {
  const calls = [];

  const makeCursor = (rec) => {
    const cursor = {};
    for (const m of CURSOR_METHODS) {
      cursor[m] = (...args) => { rec.chain.push({ method: m, args }); return cursor; };
    }
    return cursor;
  };

  const collectionProxy = (name) => {
    if (typeof name !== 'string' || !NAME_RE.test(name)) throw new ShellError(`Invalid collection name: ${String(name)}`);
    return new Proxy({}, {
      get(_t, method) {
        if (typeof method !== 'string') return undefined;
        if (!COLLECTION_METHODS.has(method)) {
          // Allow sub-collections like db.system.indexes? No: treat unknown props as a typo.
          throw new ShellError(`db.${name}.${method}() is not supported in this playground.\nSupported: ${[...COLLECTION_METHODS].join(', ')}`);
        }
        return (...args) => {
          const rec = { collection: name, method, args, chain: [] };
          calls.push(rec);
          return makeCursor(rec);
        };
      },
    });
  };

  const db = new Proxy({}, {
    get(_t, prop) {
      if (typeof prop !== 'string') return undefined;
      if (prop === 'getCollection') return (n) => collectionProxy(n);
      if (DB_METHODS.has(prop)) {
        return (...args) => { calls.push({ collection: null, method: prop, args, chain: [] }); return makeCursor(calls[calls.length - 1]); };
      }
      return collectionProxy(prop);
    },
  });

  // Strip a leading `use xyz` line, which is mongosh syntax but not JavaScript.
  const code = source.replace(/^\s*use\s+\w+\s*;?\s*$/gm, '');
  if (!code.trim()) throw new ShellError('Type a command, for example: db.students.find()');

  const sandbox = { db, ...shellHelpers(), print: () => {}, printjson: () => {} };
  try {
    vm.runInNewContext(code, sandbox, { timeout: 500, displayErrors: false });
  } catch (err) {
    if (err instanceof ShellError) throw err;
    throw new ShellError(`${err.name || 'Error'}: ${err.message}`);
  }
  if (!calls.length) throw new ShellError('No database command found. Commands start with db.<collection>.<method>(...)');

  // Values created inside the sandbox come from another JS "realm"; copy them
  // into ordinary objects so the BSON serializer recognises them.
  for (const c of calls) {
    c.args = normalize(c.args);
    for (const ch of c.chain) ch.args = normalize(ch.args);
  }
  return calls;
}

// Parse a single shell value such as an aggregation stage: { $match: { city: 'Lahore' } }
function parseValue(text) {
  if (!String(text).trim()) throw new ShellError('Empty value');
  let v;
  try {
    v = vm.runInNewContext(`(${text}\n)`, shellHelpers(), { timeout: 200, displayErrors: false });
  } catch (err) {
    throw new ShellError(`${err.name || 'Error'}: ${err.message}`);
  }
  return normalize(v);
}

function normalize(v) {
  if (v === null || typeof v !== 'object') {
    if (typeof v === 'function') throw new ShellError('Functions are not allowed inside queries.');
    return v;
  }
  if (v._bsontype) return v; // ObjectId, Decimal128 ... created by our helpers
  const tag = Object.prototype.toString.call(v);
  if (tag === '[object RegExp]') return new RegExp(v.source, v.flags);
  if (tag === '[object Date]') return new Date(v.getTime());
  if (Array.isArray(v)) return v.map(normalize);
  const out = {};
  for (const k of Object.keys(v)) out[k] = normalize(v[k]);
  return out;
}

// ---------------------------------------------------------------------------
// 2. Format (mongosh style)
// ---------------------------------------------------------------------------

const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const quote = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
const fmtKey = (k) => (IDENT_RE.test(k) ? k : quote(k));

function fmtScalar(v) {
  if (v === null) return 'null';
  if (v === undefined) return 'undefined';
  if (typeof v === 'string') return quote(v);
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (v instanceof Date) return isNaN(v) ? 'Invalid Date' : `ISODate('${v.toISOString()}')`;
  if (v instanceof RegExp) return String(v);
  switch (v._bsontype) {
    case 'ObjectId': return `ObjectId('${v.toHexString()}')`;
    case 'Decimal128': return `Decimal128('${v.toString()}')`;
    case 'Long': return `Long('${v.toString()}')`;
    case 'Int32': return String(v.value);
    case 'Double': return String(v.value);
    case 'Timestamp': return `Timestamp({ t: ${v.high >>> 0}, i: ${v.low >>> 0} })`;
    case 'BSONRegExp': return `/${v.pattern}/${v.options}`;
    case 'Binary':
      if (v.sub_type === 4) return `UUID('${v.toUUID().toHexString(true)}')`;
      return `Binary.createFromBase64('${v.toString('base64')}', ${v.sub_type})`;
    case 'MinKey': return 'MinKey()';
    case 'MaxKey': return 'MaxKey()';
    default: return null;
  }
}

function isContainer(v) {
  return v !== null && typeof v === 'object' && fmtScalar(v) === null;
}

function formatInline(v) {
  if (!isContainer(v)) return fmtScalar(v) ?? String(v);
  if (Array.isArray(v)) return v.length ? `[ ${v.map(formatInline).join(', ')} ]` : '[]';
  const keys = Object.keys(v);
  return keys.length ? `{ ${keys.map((k) => `${fmtKey(k)}: ${formatInline(v[k])}`).join(', ')} }` : '{}';
}

function format(v, indent = 0, width = 76) {
  if (!isContainer(v)) return fmtScalar(v) ?? String(v);
  const inline = formatInline(v);
  if (inline.length + indent <= width) return inline;
  const pad = ' '.repeat(indent + 2);
  const end = ' '.repeat(indent);
  if (Array.isArray(v)) {
    return `[\n${v.map((x) => pad + format(x, indent + 2, width)).join(',\n')}\n${end}]`;
  }
  const keys = Object.keys(v);
  return `{\n${keys.map((k) => `${pad}${fmtKey(k)}: ${format(v[k], indent + 2, width)}`).join(',\n')}\n${end}}`;
}

// Rebuild a clean, normalised command string from a parsed call.
function commandText(call) {
  const args = call.args.map(formatInline).join(', ');
  const head = call.collection === null ? `db.${call.method}(${args})` : `db.${call.collection}.${call.method}(${args})`;
  return head + call.chain.map((c) => `.${c.method}(${c.args.map(formatInline).join(', ')})`).join('');
}

// ---------------------------------------------------------------------------
// 3. Execute
// ---------------------------------------------------------------------------

const toJson = (v) => EJSON.serialize(v, { relaxed: true });
const idsOf = (docs) => docs.map((d) => (d._id && d._id.toHexString ? d._id.toHexString() : JSON.stringify(toJson(d._id))));

function optionsFor(call, idx) {
  const o = call.args[idx];
  return o && typeof o === 'object' && !Array.isArray(o) ? { ...o } : {};
}

// mongosh accepts { returnNewDocument: true }; the Node driver wants returnDocument: 'after'
function fixFindAndModifyOptions(o) {
  if ('returnNewDocument' in o) { o.returnDocument = o.returnNewDocument ? 'after' : 'before'; delete o.returnNewDocument; }
  if (o.projection === undefined && o.fields) { o.projection = o.fields; delete o.fields; }
  return o;
}

async function runCall(db, call, command) {
  const result = { collection: call.collection, method: call.method, command, kind: 'value', changes: null, truncated: false };
  const chain = Object.fromEntries(call.chain.map((c) => [c.method, c.args]));

  if (call.collection === null) {
    switch (call.method) {
      case 'getCollectionNames': result.value = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort(); break;
      case 'createCollection': await db.createCollection(call.args[0], call.args[1]); result.value = { ok: 1 }; break;
      case 'stats': result.value = await db.stats(); break;
      case 'dropDatabase': throw new ShellError('dropDatabase() is disabled. Use the "Reset data" button instead.');
      default: throw new ShellError(`db.${call.method}() is not supported`);
    }
    return result;
  }

  const coll = db.collection(call.collection);
  const [a0, a1, a2] = call.args;

  switch (call.method) {
    case 'find': {
      let cursor = coll.find(a0 || {}, a1 ? { projection: a1 } : {});
      if (chain.sort) cursor = cursor.sort(chain.sort[0]);
      if (chain.skip) cursor = cursor.skip(chain.skip[0]);
      if (chain.project || chain.projection) cursor = cursor.project((chain.project || chain.projection)[0]);
      if (chain.hint) cursor = cursor.hint(chain.hint[0]);
      if (chain.explain) {
        result.kind = 'explain';
        if (chain.limit) cursor = cursor.limit(chain.limit[0]);
        result.value = await cursor.explain(chain.explain[0] || 'queryPlanner');
        break;
      }
      if (chain.count || chain.itcount || chain.size) {
        result.value = chain.count ? await coll.countDocuments(a0 || {}) : (await cursor.limit(chain.limit ? chain.limit[0] : 0).toArray()).length;
        break;
      }
      const limit = chain.limit ? chain.limit[0] : 0;
      cursor = cursor.limit(limit && limit <= DISPLAY_CAP ? limit : DISPLAY_CAP + 1);
      let docs = await cursor.toArray();
      if (docs.length > DISPLAY_CAP) { docs = docs.slice(0, DISPLAY_CAP); result.truncated = true; }
      result.kind = 'docs';
      result.value = docs;
      break;
    }
    case 'findOne':
      result.kind = 'doc';
      result.value = await coll.findOne(a0 || {}, a1 ? { projection: a1 } : {});
      break;

    case 'insertOne': {
      const r = await coll.insertOne(a0, optionsFor(call, 1));
      result.kind = 'write';
      result.value = { acknowledged: r.acknowledged, insertedId: r.insertedId };
      result.changes = { inserted: [r.insertedId.toHexString ? r.insertedId.toHexString() : String(r.insertedId)] };
      break;
    }
    case 'insertMany': {
      if (!Array.isArray(a0)) throw new ShellError('insertMany() expects an array of documents');
      const r = await coll.insertMany(a0, optionsFor(call, 1));
      result.kind = 'write';
      result.value = { acknowledged: r.acknowledged, insertedCount: r.insertedCount, insertedIds: r.insertedIds };
      result.changes = { inserted: Object.values(r.insertedIds).map((id) => (id.toHexString ? id.toHexString() : String(id))) };
      break;
    }
    case 'updateOne':
    case 'updateMany':
    case 'replaceOne': {
      const many = call.method === 'updateMany';
      // Capture which documents match BEFORE the write so the UI can highlight them.
      const before = await coll.find(a0 || {}, { projection: { _id: 1 } }).limit(many ? 10000 : 1).toArray();
      const r = await coll[call.method](a0 || {}, a1, optionsFor(call, 2));
      result.kind = 'write';
      result.value = r;
      const updated = r.modifiedCount ? idsOf(before) : [];
      result.changes = { updated, inserted: r.upsertedId ? idsOf([{ _id: r.upsertedId }]) : [] };
      break;
    }
    case 'deleteOne':
    case 'deleteMany': {
      const many = call.method === 'deleteMany';
      const before = await coll.find(a0 || {}).limit(many ? 10000 : 1).toArray();
      const r = await coll[call.method](a0 || {}, optionsFor(call, 1));
      result.kind = 'write';
      result.value = r;
      result.changes = { deleted: before.slice(0, 200).map(toJson) };
      break;
    }
    case 'findOneAndUpdate':
    case 'findOneAndReplace':
    case 'findOneAndDelete': {
      const isDelete = call.method === 'findOneAndDelete';
      const opts = fixFindAndModifyOptions(optionsFor(call, isDelete ? 1 : 2));
      const doc = isDelete ? await coll.findOneAndDelete(a0 || {}, opts) : await coll[call.method](a0 || {}, a1, opts);
      result.kind = 'doc';
      result.value = doc;
      if (doc) result.changes = isDelete ? { deleted: [toJson(doc)] } : { updated: idsOf([doc]) };
      break;
    }
    case 'countDocuments': result.value = await coll.countDocuments(a0 || {}, a1 || {}); break;
    case 'estimatedDocumentCount': result.value = await coll.estimatedDocumentCount(); break;
    case 'distinct': result.value = await coll.distinct(a0, a1 || {}); break;
    case 'aggregate': {
      if (!Array.isArray(a0)) throw new ShellError('aggregate() expects an array of stages: db.coll.aggregate([ { $match: {...} }, ... ])');
      if (a0.some((s) => s && (s.$out || s.$merge))) result.changes = { note: 'pipeline wrote to another collection' };
      const cursor = coll.aggregate(a0, a1 || {});
      if (chain.explain) { result.kind = 'explain'; result.value = await cursor.explain(chain.explain[0] || 'queryPlanner'); break; }
      let docs = await cursor.toArray();
      if (docs.length > DISPLAY_CAP) { docs = docs.slice(0, DISPLAY_CAP); result.truncated = true; }
      result.kind = 'docs';
      result.value = docs;
      break;
    }
    case 'createIndex': result.value = await coll.createIndex(a0, a1 || {}); break;
    case 'dropIndex': await coll.dropIndex(a0); result.value = { ok: 1 }; break;
    case 'dropIndexes': await coll.dropIndexes(); result.value = { ok: 1, msg: 'non-_id indexes dropped' }; break;
    case 'getIndexes': result.value = await coll.indexes(); break;
    case 'drop': result.value = await coll.drop().catch(() => false); break;
    case 'stats': {
      const [s] = await coll.aggregate([{ $collStats: { storageStats: {} } }]).toArray();
      const st = s.storageStats;
      result.value = { ns: s.ns, count: st.count, size: st.size, avgObjSize: st.avgObjSize, storageSize: st.storageSize, nindexes: st.nindexes, totalIndexSize: st.totalIndexSize, indexSizes: st.indexSizes };
      break;
    }
    default:
      throw new ShellError(`Unsupported method ${call.method}`);
  }
  return result;
}

async function execute(db, source) {
  const calls = parse(source);
  if (calls.length > 20) throw new ShellError('Too many commands at once (max 20).');
  const results = [];
  for (const call of calls) {
    const t0 = process.hrtime.bigint();
    // Build the command text first: insertOne() adds an _id to the document it is given.
    const command = commandText(call);
    let r;
    try {
      r = await runCall(db, call, command);
    } catch (err) {
      // Show the real MongoDB error (e.g. E11000 duplicate key) and stop.
      results.push({ collection: call.collection, method: call.method, command, error: describeError(err) });
      break;
    }
    r.ms = Number(process.hrtime.bigint() - t0) / 1e6;
    r.output = format(r.value);
    r.data = r.value === undefined ? null : toJson(r.value);
    delete r.value;
    results.push(r);
  }
  return results;
}

function describeError(err) {
  if (err instanceof ShellError) return err.message;
  const name = err.codeName ? `MongoServerError[${err.codeName}]` : err.name || 'Error';
  return `${name}: ${err.message}`;
}

module.exports = { parseValue, describeError, parse, execute, format, formatInline, ShellError, toJson, DISPLAY_CAP, BSON };
