// Tab 5: Indexes and explain(). Not a separate lecture section, but it explains
// why _id is "auto-indexed" and what a shard key index is for (next lecture).
import { api, el, busy, toast, dataChanged } from '../lib.js';
import { createConsole } from '../console.js';

const EX = '.explain("executionStats")';

const PRESETS = [
  {
    group: 'Without an index', title: '1. Find one roll number', op: 'COLLSCAN',
    explain: 'First press <b>Generate students_big</b> (top right of the editor) to create 100,000 students. Then run this. Look at <b>Documents examined</b>: MongoDB checked every document to find one.',
    code: `db.students_big.find({ roll_no: "BIG054321" })${EX}`,
    sql: "EXPLAIN ANALYZE SELECT * FROM students_big WHERE roll_no = 'BIG054321';",
  },
  {
    group: 'Without an index', title: '2. Range query on CGPA', op: 'COLLSCAN',
    explain: 'Same problem for a range query: every document is read, most are thrown away.',
    code: `db.students_big.find({ cgpa: { $gte: 3.95 } })${EX}`,
  },
  {
    group: 'Create indexes', title: '3. Index on roll_no (unique)', op: 'createIndex()',
    explain: 'Builds a B-tree on <code>roll_no</code>. <code>unique: true</code> also stops duplicate roll numbers. Now go back and run step 1 again.',
    code: 'db.students_big.createIndex({ roll_no: 1 }, { unique: true })',
    sql: 'CREATE UNIQUE INDEX roll_no_1 ON students_big (roll_no);',
  },
  {
    group: 'Create indexes', title: '4. Index on cgpa', op: 'createIndex()',
    explain: 'Now run step 2 again: IXSCAN, and documents examined ≈ documents returned.',
    code: 'db.students_big.createIndex({ cgpa: 1 })',
    sql: 'CREATE INDEX cgpa_1 ON students_big (cgpa);',
  },
  {
    group: 'With indexes', title: '5. Find one roll number again', op: 'IXSCAN',
    explain: 'With the index, MongoDB jumps straight to the right key: 1 key examined, 1 document examined.',
    code: `db.students_big.find({ roll_no: "BIG054321" })${EX}`,
  },
  {
    group: 'With indexes', title: '6. Compound index (ESR rule)', op: '{ city, semester, cgpa }',
    explain: 'For a query with <b>E</b>quality filters + a <b>S</b>ort + a <b>R</b>ange, put fields in the index in that order. Run the query first (look for an in-memory <code>SORT</code> stage), then create the index, then run it again.',
    code: `db.students_big.find({ city: "Multan", semester: 3 }).sort({ cgpa: -1 })${EX};
// db.students_big.createIndex({ city: 1, semester: 1, cgpa: -1 })`,
    tip: 'Remove the <code>//</code> in front of the second line to create the index, run, then put the <code>//</code> back and run again to compare.',
    tipType: 'info',
  },
  {
    group: 'With indexes', title: '7. Covered query', op: 'PROJECTION_COVERED',
    explain: 'If the filter <b>and</b> the returned fields are all in the index (and <code>_id</code> is excluded), MongoDB answers from the index alone: <b>0 documents examined</b>. Needs the compound index from step 6.',
    code: `db.students_big.find({ city: "Multan", semester: 3 }, { _id: 0, city: 1, semester: 1, cgpa: 1 })${EX}`,
  },
  {
    group: 'Manage', title: 'List indexes', op: 'getIndexes()',
    explain: 'Every collection automatically has a unique index on <code>_id</code>. That is why looking up by <code>_id</code> is always fast.',
    code: `db.students_big.getIndexes();
db.students.getIndexes()`,
  },
  {
    group: 'Manage', title: 'Index sizes', op: 'stats()',
    explain: 'Indexes are not free: they use RAM/disk and every insert/update must also update them.',
    code: 'db.students_big.stats()',
  },
  {
    group: 'Manage', title: 'Drop an index', op: 'dropIndex()',
    explain: 'Remove an index by its name. Run step 2 again to see COLLSCAN come back.',
    code: 'db.students_big.dropIndex("cgpa_1")',
    sql: 'DROP INDEX cgpa_1;',
  },
  {
    group: 'Manage', title: 'Lookup by _id (always indexed)', op: 'IDHACK',
    explain: 'Lookups by <code>_id</code> use a special fast path on the built-in <code>_id</code> index.',
    code: `db.students.find({ _id: ObjectId("651a88ac633130756400006d") })${EX}`,
  },
];

export function init(root) {
  root.append(el(`<div class="intro">
    <div>
      <h2>Indexes & explain()</h2>
      <p class="lede">An index is like the index at the back of a book: instead of reading every page (<b>COLLSCAN</b>), MongoDB jumps to the right entries (<b>IXSCAN</b>). Follow steps 1 → 7 and use the <b>Explain</b> view to compare how much work each query did.</p>
    </div>
  </div>`));

  const gen = el('<span class="row"><select class="n"><option value="50000">50,000</option><option value="100000" selected>100,000</option><option value="200000">200,000</option></select><button class="btn sm">⚙ Generate students_big</button></span>');
  const btn = gen.querySelector('button');
  const con = createConsole(root, { presets: PRESETS, viewerCollection: 'students_big', extraToolbar: gen });
  btn.addEventListener('click', () => busy(btn, async () => {
    try {
      const r = await api('indexes/generate', { count: Number(gen.querySelector('.n').value) });
      toast(`Created ${r.count.toLocaleString()} students in ${r.ms} ms (no indexes except _id)`);
      con.viewer.show('students_big');
      dataChanged({ source: 'generate' });
    } catch (err) { toast(err.message, 'err'); }
  }));
}
