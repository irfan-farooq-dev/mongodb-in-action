const express = require('express');
const { getDb, info } = require('./db');
const { seed } = require('./seed');
const shell = require('./shell');
const { inspect, objectIdParts } = require('./bsonInspect');
const roster = require('../data/students.json');

const router = express.Router();
const { toJson, format, formatInline } = shell;

// Wrap async handlers so errors become JSON { error } responses.
const h = (fn) => (req, res) => fn(req, res).catch((err) => {
  const status = err instanceof shell.ShellError ? 400 : 500;
  res.status(status).json({ error: shell.describeError(err) });
});

async function timed(fn, repeat = 1) {
  let value;
  // When averaging, do a few warm-up runs first so caches/connections are equal for every approach
  if (repeat > 1) for (let i = 0; i < 5; i++) await fn();
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < repeat; i++) value = await fn();
  return { value, ms: Number(process.hrtime.bigint() - t0) / 1e6 / repeat };
}

// ---------------------------------------------------------------------------
// General
// ---------------------------------------------------------------------------

router.get('/status', h(async (_req, res) => {
  res.json({ ...info(), collections: await collectionList() });
}));

async function collectionList() {
  const db = getDb();
  const cols = await db.listCollections({}, { nameOnly: true }).toArray();
  const out = [];
  for (const c of cols.sort((a, b) => a.name.localeCompare(b.name))) {
    out.push({ name: c.name, count: await db.collection(c.name).estimatedDocumentCount() });
  }
  return out;
}

router.get('/collections', h(async (_req, res) => res.json(await collectionList())));

router.post('/reset', h(async (_req, res) => {
  await seed(getDb());
  res.json({ ok: true, collections: await collectionList() });
}));

router.post('/shell', h(async (req, res) => {
  const results = await shell.execute(getDb(), String(req.body.source || ''));
  res.json({ results });
}));

router.get('/docs/:coll', h(async (req, res) => {
  const coll = getDb().collection(req.params.coll);
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const sort = req.query.sort ? { [req.query.sort]: Number(req.query.dir) || 1 } : { _id: 1 };
  const [docs, total] = await Promise.all([coll.find({}).sort(sort).limit(limit).toArray(), coll.estimatedDocumentCount()]);
  res.json({ total, docs: docs.map(toJson) });
}));

// ---------------------------------------------------------------------------
// Tab 1: Document model (JSON vs BSON, ObjectId, SQL mapping)
// ---------------------------------------------------------------------------

router.get('/model/students', h(async (_req, res) => {
  res.json(roster);
}));

router.get('/model/:roll', h(async (req, res) => {
  const doc = await getDb().collection('students').findOne({ roll_no: req.params.roll });
  if (!doc) return res.status(404).json({ error: `No student with roll_no ${req.params.roll}. Try "Reset data".` });

  const plainJson = JSON.stringify(doc, null, 2); // what a normal JSON.stringify gives (types lost)
  const canonical = JSON.stringify(shell.BSON.EJSON.serialize(doc, { relaxed: false }), null, 2);
  const bson = inspect(doc);

  // The same student "shredded" into normalized SQL tables
  const sql = {
    students: [{ id: 1, roll_no: doc.roll_no, name: doc.name, cgpa: doc.cgpa, city: doc.city, active: doc.active, semester: doc.semester }],
    addresses: [{ id: 1, student_id: 1, street: doc.address?.street, area: doc.address?.area, campus: doc.address?.campus }],
    enrollments: (doc.courses || []).map((c, i) => ({ id: i + 1, student_id: 1, course_code: c.code, mid_marks: c.mid_marks })),
    courses: (doc.courses || []).map((c) => ({ code: c.code, title: c.title })),
    fees: [{ id: 1, student_id: 1, amount: doc.fee?.amount?.toString(), paid: doc.fee?.paid }],
  };
  const sqlQuery = `SELECT s.*, a.street, a.area, a.campus, e.course_code, c.title, e.mid_marks, f.amount, f.paid
FROM students s
JOIN addresses   a ON a.student_id = s.id
JOIN enrollments e ON e.student_id = s.id
JOIN courses     c ON c.code = e.course_code
JOIN fees        f ON f.student_id = s.id
WHERE s.roll_no = '${doc.roll_no}';`;

  res.json({
    shell: format(doc),
    plainJson,
    canonical,
    jsonBytes: Buffer.byteLength(JSON.stringify(doc)),
    bson,
    objectId: objectIdParts(doc._id),
    sql,
    sqlQuery,
    mongoQuery: `db.students.findOne({ roll_no: '${doc.roll_no}' })`,
  });
}));

// ---------------------------------------------------------------------------
// Tab 3: Embedding vs Referencing
// ---------------------------------------------------------------------------

router.post('/embed/compare', h(async (req, res) => {
  const db = getDb();
  const roll = String(req.body.roll || 'BITF23M014');
  const REPEAT = 50; // average several runs; a single run is too fast to compare fairly

  // A) Embedded: one read
  const embedded = await timed(() => db.collection('students').findOne({ roll_no: roll }), REPEAT);
  if (!embedded.value) throw new shell.ShellError(`No student ${roll}`);

  // B) Referenced, done by the application: 3 round trips
  const manual = await timed(async () => {
    const s = await db.collection('students_ref').findOne({ roll_no: roll });
    const enr = await db.collection('enrollments').find({ student_id: s._id }).toArray();
    const courses = await db.collection('courses').find({ _id: { $in: enr.map((e) => e.course_id) } }).toArray();
    return { s, enr, courses };
  }, REPEAT);
  const { s, enr, courses } = manual.value;

  // C) Referenced, joined on the server with $lookup
  const pipeline = [
    { $match: { roll_no: roll } },
    { $lookup: { from: 'enrollments', localField: '_id', foreignField: 'student_id', as: 'enrollments',
      pipeline: [
        { $lookup: { from: 'courses', localField: 'course_id', foreignField: '_id', as: 'course' } },
        { $unwind: '$course' },
        { $project: { _id: 0, code: '$course.code', title: '$course.title', mid_marks: 1 } },
      ] } },
  ];
  const lookup = await timed(() => db.collection('students_ref').aggregate(pipeline).toArray(), REPEAT);

  res.json({
    repeat: REPEAT,
    embedded: {
      queries: [`db.students.findOne({ roll_no: '${roll}' })`],
      roundTrips: 1, ms: embedded.ms, result: format(embedded.value),
      bytes: shell.BSON.calculateObjectSize(embedded.value),
    },
    manual: {
      queries: [
        `db.students_ref.findOne({ roll_no: '${roll}' })`,
        `db.enrollments.find({ student_id: ${formatInline(s._id)} })`,
        `db.courses.find({ _id: { $in: ${formatInline(enr.map((e) => e.course_id))} } })`,
      ],
      roundTrips: 3, ms: manual.ms,
      result: `// 1. students_ref\n${format(s)}\n\n// 2. enrollments (${enr.length})\n${format(enr)}\n\n// 3. courses (${courses.length})\n${format(courses)}`,
    },
    lookup: {
      queries: [`db.students_ref.aggregate(${format(pipeline)})`],
      roundTrips: 1, ms: lookup.ms, result: format(lookup.value[0]),
    },
  });
}));

// Renaming a course title shows the cost of duplication when you embed.
router.post('/embed/rename-course', h(async (req, res) => {
  const db = getDb();
  const code = String(req.body.code || 'EI-339');
  const title = String(req.body.title || 'Cloud Computing').slice(0, 80);

  const emb = await timed(() => db.collection('students').updateMany(
    { 'courses.code': code },
    { $set: { 'courses.$[c].title': title } },
    { arrayFilters: [{ 'c.code': code }] },
  ));
  const ref = await timed(() => db.collection('courses').updateOne({ code }, { $set: { title } }));

  res.json({
    embedded: {
      query: `db.students.updateMany(\n  { 'courses.code': '${code}' },\n  { $set: { 'courses.$[c].title': ${formatInline(title)} } },\n  { arrayFilters: [ { 'c.code': '${code}' } ] }\n)`,
      result: format(emb.value), modified: emb.value.modifiedCount, ms: emb.ms,
    },
    referenced: {
      query: `db.courses.updateOne({ code: '${code}' }, { $set: { title: ${formatInline(title)} } })`,
      result: format(ref.value), modified: ref.value.modifiedCount, ms: ref.ms,
    },
  });
}));

// --- 16 MB document limit demo (IoT device with an unbounded logs array) ---
const DEVICE_ID = 'sensor-lab-01';
const READINGS_PER_DAY = 17280; // one reading every 5 seconds

function makeReadings(dayIndex, n = READINGS_PER_DAY) {
  const base = Date.UTC(2026, 0, 1) + dayIndex * 86400000;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = { t: new Date(base + i * 5000), temp: Math.round((22 + Math.sin(i / 500) * 4 + (i % 7) / 10) * 10) / 10 };
  }
  return out;
}

async function deviceState() {
  const db = getDb();
  const [d] = await db.collection('devices').aggregate([
    { $match: { _id: DEVICE_ID } },
    { $project: { name: 1, days: 1, readings: { $size: { $ifNull: ['$logs', []] } }, bytes: { $bsonSize: '$$ROOT' }, design: 1 } },
  ]).toArray();
  const buckets = await db.collection('sensor_logs').countDocuments({ device_id: DEVICE_ID });
  return { device: d || null, limit: 16 * 1024 * 1024, buckets };
}

router.get('/embed/device', h(async (_req, res) => res.json(await deviceState())));

router.post('/embed/device/reset', h(async (_req, res) => {
  const db = getDb();
  await db.collection('devices').deleteOne({ _id: DEVICE_ID });
  await db.collection('sensor_logs').deleteMany({ device_id: DEVICE_ID });
  await db.collection('devices').insertOne({ _id: DEVICE_ID, name: 'Temperature sensor, Cloud Lab', design: 'embedded', days: 0, logs: [] });
  res.json(await deviceState());
}));

router.post('/embed/device/grow', h(async (req, res) => {
  const db = getDb();
  const days = Math.max(1, Math.min(Number(req.body.days) || 1, 14));
  let dev = await db.collection('devices').findOne({ _id: DEVICE_ID }, { projection: { days: 1, design: 1 } });
  if (!dev) {
    await db.collection('devices').insertOne({ _id: DEVICE_ID, name: 'Temperature sensor, Cloud Lab', design: 'embedded', days: 0, logs: [] });
    dev = { days: 0, design: 'embedded' };
  }
  let error = null;
  let query;
  for (let d = 0; d < days; d++) {
    const day = dev.days + d;
    const readings = makeReadings(day);
    try {
      if (dev.design === 'referenced') {
        query = `db.sensor_logs.insertOne({ device_id: '${DEVICE_ID}', day: ${day}, readings: [ ...${READINGS_PER_DAY} readings ] })`;
        await db.collection('sensor_logs').insertOne({ device_id: DEVICE_ID, day, readings });
        await db.collection('devices').updateOne({ _id: DEVICE_ID }, { $inc: { days: 1 } });
      } else {
        query = `db.devices.updateOne(\n  { _id: '${DEVICE_ID}' },\n  { $push: { logs: { $each: [ ...${READINGS_PER_DAY} readings ] } }, $inc: { days: 1 } }\n)`;
        await db.collection('devices').updateOne({ _id: DEVICE_ID }, { $push: { logs: { $each: readings } }, $inc: { days: 1 } });
      }
    } catch (err) {
      error = shell.describeError(err);
      break;
    }
  }
  res.json({ ...(await deviceState()), writeError: error, query, sample: format(makeReadings(0, 2)) });
}));

// Fix: move the logs out into their own collection, one document per day (bucket pattern)
router.post('/embed/device/fix', h(async (_req, res) => {
  const db = getDb();
  const dev = await db.collection('devices').findOne({ _id: DEVICE_ID });
  const days = dev ? dev.days : 0;
  await db.collection('sensor_logs').deleteMany({ device_id: DEVICE_ID });
  for (let day = 0; day < days; day++) {
    await db.collection('sensor_logs').insertOne({ device_id: DEVICE_ID, day, readings: makeReadings(day) });
  }
  await db.collection('devices').updateOne({ _id: DEVICE_ID }, { $set: { design: 'referenced' }, $unset: { logs: '' } }, { upsert: true });
  await db.collection('sensor_logs').createIndex({ device_id: 1, day: 1 });
  res.json({
    ...(await deviceState()),
    queries: [
      `db.sensor_logs.insertOne({ device_id: '${DEVICE_ID}', day: 0, readings: [...] })   // one document per day`,
      `db.devices.updateOne({ _id: '${DEVICE_ID}' }, { $unset: { logs: '' } })`,
      `db.sensor_logs.createIndex({ device_id: 1, day: 1 })`,
    ],
  });
}));

// ---------------------------------------------------------------------------
// Tab 4: Aggregation pipeline, stage by stage
// ---------------------------------------------------------------------------

router.post('/aggregate/stages', h(async (req, res) => {
  const db = getDb();
  const collection = String(req.body.collection || 'students');
  if (!/^[A-Za-z_][\w.-]*$/.test(collection)) throw new shell.ShellError('Invalid collection name');
  const texts = Array.isArray(req.body.stages) ? req.body.stages : [];
  if (!texts.length) throw new shell.ShellError('Add at least one stage');

  const pipeline = [];
  for (let i = 0; i < texts.length; i++) {
    let st;
    try { st = shell.parseValue(texts[i]); } catch (e) { throw new shell.ShellError(`Stage ${i + 1}: ${e.message}`); }
    if (!st || typeof st !== 'object' || Array.isArray(st) || Object.keys(st).length !== 1 || !Object.keys(st)[0].startsWith('$')) {
      throw new shell.ShellError(`Stage ${i + 1} must look like { $stageName: { ... } }`);
    }
    if (st.$out || st.$merge) throw new shell.ShellError('$out / $merge are disabled in the stage visualizer; use the console instead.');
    pipeline.push(st);
  }

  const coll = db.collection(collection);
  const inputCount = await coll.countDocuments();
  const stages = [];
  for (let i = 0; i < pipeline.length; i++) {
    const prefix = pipeline.slice(0, i + 1);
    try {
      const t = await timed(() => coll.aggregate([...prefix, { $facet: { n: [{ $count: 'n' }], sample: [{ $limit: 3 }] } }]).toArray());
      const [{ n, sample }] = t.value;
      stages.push({ name: Object.keys(pipeline[i])[0], text: formatInline(pipeline[i]), count: n[0] ? n[0].n : 0, sample: format(sample), ms: t.ms });
    } catch (err) {
      stages.push({ name: Object.keys(pipeline[i])[0], text: formatInline(pipeline[i]), error: shell.describeError(err) });
      break;
    }
  }
  let output = null;
  let ms = null;
  if (!stages.some((s) => s.error)) {
    const t = await timed(() => coll.aggregate(pipeline).toArray());
    output = t.value.slice(0, 100);
    ms = t.ms;
  }
  res.json({
    command: `db.${collection}.aggregate(${format(pipeline)})`,
    inputCount, stages,
    output: output ? format(output) : null,
    data: output ? toJson(output) : null,
    ms,
  });
}));

// ---------------------------------------------------------------------------
// Tab 5: Indexes. Generate a big collection so COLLSCAN vs IXSCAN is visible.
// ---------------------------------------------------------------------------

router.post('/indexes/generate', h(async (req, res) => {
  const db = getDb();
  const count = Math.max(1000, Math.min(Number(req.body.count) || 100000, 300000));
  const coll = db.collection('students_big');
  await coll.drop().catch(() => {});
  const cities = ['Lahore', 'Lahore', 'Lahore', 'Gujranwala', 'Sheikhupura', 'Kasur', 'Faisalabad', 'Sialkot', 'Multan', 'Karachi', 'Islamabad'];
  const t0 = Date.now();
  let r = 7;
  const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff; };
  for (let start = 0; start < count; start += 10000) {
    const batch = [];
    for (let i = start; i < Math.min(start + 10000, count); i++) {
      const n = roster[i % roster.length];
      batch.push({
        roll_no: `BIG${String(i + 1).padStart(6, '0')}`,
        name: n.name,
        cgpa: Math.round((3 + rnd() * 0.99) * 100) / 100,
        city: cities[Math.floor(rnd() * cities.length)],
        active: rnd() > 0.1,
        semester: 1 + Math.floor(rnd() * 8),
      });
    }
    await coll.insertMany(batch, { ordered: false });
  }
  res.json({ ok: true, count, ms: Date.now() - t0, collections: await collectionList() });
}));

module.exports = router;
