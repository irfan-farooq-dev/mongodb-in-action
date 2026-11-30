// Tab 2: CRUD (lecture section 5) + schema flexibility (lecture section 2)
import { el } from '../lib.js';
import { createConsole } from '../console.js';

const PRESETS = [
  // ---------------- CREATE ----------------
  {
    group: 'Create', title: 'Insert one student', op: 'insertOne()',
    explain: 'Listing 2, step 1. Adds a new document. We did not give an <code>_id</code>, so the driver generates an <b>ObjectId</b> automatically. Watch the new green row appear in the collection below.',
    code: `db.students.insertOne({
  roll_no: "BITF23M099",
  name: "Bilal Tariq",
  city: "Lahore",
  cgpa: 3.65,
  active: true
})`,
    sql: `INSERT INTO students (roll_no, name, city, cgpa, active)
VALUES ('BITF23M099', 'Bilal Tariq', 'Lahore', 3.65, TRUE);`,
    tip: 'The new document has fewer fields than the others (no address, no courses). MongoDB accepts it: there is no fixed schema by default.',
  },
  {
    group: 'Create', title: 'Insert with nested data', op: 'insertOne()',
    explain: 'One document can hold a sub-document (<code>address</code>) and an array of sub-documents (<code>courses</code>). In SQL this would be 3 inserts into 3 tables.',
    code: `db.students.insertOne({
  roll_no: "BITF23M098",
  name: "Sara Khan",
  cgpa: 3.71,
  city: "Lahore",
  active: true,
  address: { street: "House 7, Street 3", area: "Model Town", campus: "Old Campus" },
  courses: [
    { code: "EI-339", title: "Cloud Computing", mid_marks: 30 },
    { code: "CS-301", title: "Operating Systems", mid_marks: 27 }
  ],
  enrolled_on: ISODate("2023-10-02T09:00:00Z")
})`,
    sql: `INSERT INTO students (roll_no, name, cgpa, city, active) VALUES ('BITF23M098', 'Sara Khan', 3.71, 'Lahore', TRUE);
INSERT INTO addresses (student_id, street, area, campus) VALUES (LAST_INSERT_ID(), 'House 7, Street 3', 'Model Town', 'Old Campus');
INSERT INTO enrollments (student_id, course_code, mid_marks) VALUES (LAST_INSERT_ID(), 'EI-339', 30), (LAST_INSERT_ID(), 'CS-301', 27);`,
  },
  {
    group: 'Create', title: 'Insert many at once', op: 'insertMany()',
    explain: 'Inserts several documents in one round trip. Each gets its own ObjectId.',
    code: `db.students.insertMany([
  { roll_no: "BITF23M201", name: "Guest Student A", city: "Kasur", cgpa: 3.1, active: true },
  { roll_no: "BITF23M202", name: "Guest Student B", city: "Multan", cgpa: 2.9, active: true },
  { roll_no: "BITF23M203", name: "Guest Student C", city: "Lahore", cgpa: 3.8, active: false }
])`,
    sql: `INSERT INTO students (roll_no, name, city, cgpa, active) VALUES
  ('BITF23M201', 'Guest Student A', 'Kasur', 3.1, TRUE),
  ('BITF23M202', 'Guest Student B', 'Multan', 2.9, TRUE),
  ('BITF23M203', 'Guest Student C', 'Lahore', 3.8, FALSE);`,
  },
  {
    group: 'Create', title: 'Duplicate key error', op: 'unique index',
    explain: 'The <code>roll_no</code> field has a <b>unique index</b>. Inserting an existing roll number fails with error <code>E11000</code>. This is how you enforce uniqueness in MongoDB.',
    code: `db.students.insertOne({ roll_no: "BITF23M014", name: "Someone Else" })`,
    sql: `-- roll_no is UNIQUE, so this fails just like in SQL
INSERT INTO students (roll_no, name) VALUES ('BITF23M014', 'Someone Else');`,
  },

  // ---------------- READ ----------------
  {
    group: 'Read', title: 'Find all students', op: 'find()',
    explain: 'An empty filter matches every document. Switch to the <b>Table</b> view in the result to compare it with the raw shell output.',
    code: 'db.students.find()',
    sql: 'SELECT * FROM students;',
  },
  {
    group: 'Read', title: 'Filter + projection (Listing 2)', op: 'find(filter, projection)',
    explain: 'Listing 2, step 2. <code>$gte</code> means "greater than or equal". The second argument is a <b>projection</b>: 1 = include the field, 0 = exclude it (<code>_id</code> is included unless you exclude it).',
    code: `db.students.find(
  { city: "Lahore", cgpa: { $gte: 3.5 } },
  { name: 1, cgpa: 1, _id: 0 }
)`,
    sql: `SELECT name, cgpa FROM students
WHERE city = 'Lahore' AND cgpa >= 3.5;`,
  },
  {
    group: 'Read', title: '$or, $in, $lt operators', op: 'find({ $or: [...] })',
    explain: 'Query operators: <code>$eq $ne $gt $gte $lt $lte $in $nin</code> and logical <code>$and $or $not $nor</code>.',
    code: `db.students.find(
  { $or: [ { cgpa: { $lt: 2.6 } }, { city: { $in: ["Kasur", "Multan"] } } ] },
  { roll_no: 1, name: 1, city: 1, cgpa: 1 }
)`,
    sql: `SELECT _id, roll_no, name, city, cgpa FROM students
WHERE cgpa < 2.6 OR city IN ('Kasur', 'Multan');`,
  },
  {
    group: 'Read', title: 'Nested field (dot notation)', op: '"address.area"',
    explain: 'Use quotes and a dot to reach inside a sub-document. No JOIN with an addresses table is needed.',
    code: `db.students.find(
  { "address.area": "Johar Town" },
  { name: 1, city: 1, address: 1, _id: 0 }
)`,
    sql: `SELECT s.name, s.city, a.*
FROM students s JOIN addresses a ON a.student_id = s.id
WHERE a.area = 'Johar Town';`,
  },
  {
    group: 'Read', title: 'Query inside an array', op: '"courses.code"',
    explain: 'A filter on an array field matches if <b>any</b> element matches. <code>"courses.$": 1</code> projects only the matching element.',
    code: `db.students.find(
  { "courses.code": "CS-301" },
  { name: 1, "courses.$": 1, _id: 0 }
)`,
    sql: `SELECT s.name, e.course_code, e.mid_marks
FROM students s JOIN enrollments e ON e.student_id = s.id
WHERE e.course_code = 'CS-301';`,
  },
  {
    group: 'Read', title: '$elemMatch: same element', op: '$elemMatch',
    explain: 'Find students who scored 30 or more <b>in Cloud Computing</b>. <code>$elemMatch</code> makes both conditions apply to the <i>same</i> array element.',
    code: `db.students.find(
  { courses: { $elemMatch: { code: "EI-339", mid_marks: { $gte: 30 } } } },
  { name: 1, "courses.$": 1, _id: 0 }
)`,
    sql: `SELECT s.name, e.mid_marks
FROM students s JOIN enrollments e ON e.student_id = s.id
WHERE e.course_code = 'EI-339' AND e.mid_marks >= 30;`,
    tip: 'Try it without <code>$elemMatch</code>: <code>{ "courses.code": "EI-339", "courses.mid_marks": { $gte: 30 } }</code>. That matches if <i>any</i> course is EI-339 and <i>any</i> course has ≥ 30, so you get more (wrong) results.',
    tipType: 'info',
  },
  {
    group: 'Read', title: 'Regex search', op: '/^muhammad/i',
    explain: 'Regular expressions work like SQL <code>LIKE</code>. The <code>i</code> flag ignores case.',
    code: 'db.students.find({ name: /^muhammad/i }, { name: 1, roll_no: 1 })',
    sql: "SELECT _id, name, roll_no FROM students WHERE name ILIKE 'muhammad%';",
  },
  {
    group: 'Read', title: 'Sort, skip, limit (top 5)', op: '.sort().limit()',
    explain: 'Cursor methods are chained. <code>-1</code> sorts descending. Change <code>skip(0)</code> to <code>skip(5)</code> to get "page 2".',
    code: `db.students.find({}, { name: 1, cgpa: 1, _id: 0 })
  .sort({ cgpa: -1 })
  .skip(0)
  .limit(5)`,
    sql: 'SELECT name, cgpa FROM students ORDER BY cgpa DESC LIMIT 5 OFFSET 0;',
  },
  {
    group: 'Read', title: 'Count & distinct', op: 'countDocuments() / distinct()',
    explain: 'Two commands separated by <code>;</code>. Each one gets its own result block.',
    code: `db.students.countDocuments({ active: true });
db.students.distinct("city")`,
    sql: `SELECT COUNT(*) FROM students WHERE active = TRUE;
SELECT DISTINCT city FROM students;`,
  },
  {
    group: 'Read', title: 'Find one by roll number', op: 'findOne()',
    explain: '<code>findOne</code> returns a single document (or <code>null</code>) instead of a cursor.',
    code: 'db.students.findOne({ roll_no: "BITF23M014" })',
    sql: "SELECT * FROM students WHERE roll_no = 'BITF23M014' LIMIT 1;",
  },

  // ---------------- UPDATE ----------------
  {
    group: 'Update', title: '$set fields', op: 'updateOne + $set',
    explain: '<code>$set</code> changes only the listed fields. Everything else in the document stays the same. Dot notation works for nested fields.',
    code: `db.students.updateOne(
  { roll_no: "BITF23M014" },
  { $set: { city: "Lahore", "address.area": "Johar Town" } }
)`,
    sql: `UPDATE students SET city = 'Lahore' WHERE roll_no = 'BITF23M014';
UPDATE addresses SET area = 'Johar Town' WHERE student_id = (SELECT id FROM students WHERE roll_no = 'BITF23M014');`,
  },
  {
    group: 'Update', title: '$inc marks (Listing 2)', op: 'updateOne + $inc',
    explain: 'Listing 2, step 3. <code>$inc</code> adds to a number <b>atomically</b> on the server, so two teachers clicking at the same time can\'t overwrite each other. <code>courses.0</code> is the first element of the array.',
    code: `db.students.updateOne(
  { roll_no: "BITF23M014" },
  { $inc: { "courses.0.mid_marks": 2 } }
)`,
    sql: `UPDATE enrollments SET mid_marks = mid_marks + 2
WHERE student_id = (SELECT id FROM students WHERE roll_no = 'BITF23M014')
  AND course_code = 'EI-339';`,
  },
  {
    group: 'Update', title: '$push into an array', op: '$push',
    explain: 'Append a new course to the embedded <code>courses</code> array. Use <code>$pull</code> to remove elements and <code>$addToSet</code> to avoid duplicates.',
    code: `db.students.updateOne(
  { roll_no: "BITF23M030" },
  { $push: { courses: { code: "CS-342", title: "Artificial Intelligence", mid_marks: 0 } } }
)`,
    sql: "INSERT INTO enrollments (student_id, course_code, mid_marks) VALUES (30, 'CS-342', 0);",
  },
  {
    group: 'Update', title: '$pull from an array', op: '$pull',
    explain: 'Remove every array element that matches a condition.',
    code: `db.students.updateOne(
  { roll_no: "BITF23M030" },
  { $pull: { courses: { code: "CS-342" } } }
)`,
    sql: "DELETE FROM enrollments WHERE student_id = 30 AND course_code = 'CS-342';",
  },
  {
    group: 'Update', title: 'Grace marks with arrayFilters', op: 'updateMany + $[c]',
    explain: 'Give +2 marks in <b>Cloud Computing only</b> to every student below 20. <code>$[c]</code> updates only the array elements that match the <code>arrayFilters</code> condition.',
    code: `db.students.updateMany(
  { courses: { $elemMatch: { code: "EI-339", mid_marks: { $lt: 20 } } } },
  { $inc: { "courses.$[c].mid_marks": 2 } },
  { arrayFilters: [ { "c.code": "EI-339", "c.mid_marks": { $lt: 20 } } ] }
)`,
    sql: "UPDATE enrollments SET mid_marks = mid_marks + 2 WHERE course_code = 'EI-339' AND mid_marks < 20;",
  },
  {
    group: 'Update', title: 'updateMany: Dean\'s list', op: 'updateMany',
    explain: 'Updates every matching document. The <code>deans_list</code> field did not exist before; <code>$set</code> creates it.',
    code: `db.students.updateMany(
  { cgpa: { $gte: 3.5 } },
  { $set: { deans_list: true } }
)`,
    sql: `ALTER TABLE students ADD COLUMN deans_list BOOLEAN;  -- needed first in SQL!
UPDATE students SET deans_list = TRUE WHERE cgpa >= 3.5;`,
  },
  {
    group: 'Update', title: 'Upsert (update or insert)', op: '{ upsert: true }',
    explain: 'If no document matches, <code>upsert: true</code> inserts a new one built from the filter + update. Run it twice: the first run inserts, the second run updates.',
    code: `db.students.updateOne(
  { roll_no: "BITF23M100" },
  { $set: { name: "New Admission", city: "Lahore", active: true }, $inc: { visits: 1 } },
  { upsert: true }
)`,
    sql: `INSERT INTO students (roll_no, name, city, active, visits) VALUES ('BITF23M100', 'New Admission', 'Lahore', TRUE, 1)
ON CONFLICT (roll_no) DO UPDATE SET name = EXCLUDED.name, visits = students.visits + 1;`,
  },
  {
    group: 'Update', title: 'Find and update in one step', op: 'findOneAndUpdate',
    explain: 'Updates a document and returns it in one atomic step. <code>returnNewDocument: true</code> returns the version after the update.',
    code: `db.students.findOneAndUpdate(
  { roll_no: "BITF23M022" },
  { $set: { "fee.paid": true } },
  { returnNewDocument: true, projection: { name: 1, fee: 1 } }
)`,
  },

  // ---------------- DELETE ----------------
  {
    group: 'Delete', title: 'Delete one', op: 'deleteOne()',
    explain: 'Deletes the <b>first</b> matching document. Run "Insert one student" first so there is something to delete. Deleted rows are shown in red in the collection below.',
    code: 'db.students.deleteOne({ roll_no: "BITF23M099" })',
    sql: "DELETE FROM students WHERE roll_no = 'BITF23M099' LIMIT 1;",
  },
  {
    group: 'Delete', title: 'Delete many (inactive)', op: 'deleteMany()',
    explain: 'Deletes <b>every</b> matching document. Use <b>↺ Reset data</b> at the top to get them back.',
    code: 'db.students.deleteMany({ active: false })',
    sql: 'DELETE FROM students WHERE active = FALSE;',
    tip: '<code>db.students.deleteMany({})</code> with an empty filter deletes <b>everything</b>. Always run the same filter with <code>find()</code> first.',
    tipType: 'danger',
  },

  // ---------------- SCHEMA ----------------
  {
    group: 'Flexible schema', title: 'Add a field to one student', op: 'linkedin_url',
    explain: 'Lecture section 2: adding an optional attribute in SQL needs <code>ALTER TABLE</code> on every row. In MongoDB, only the documents that need it get the field.',
    code: `db.students.updateOne(
  { roll_no: "BITF23M030" },
  { $set: { linkedin_url: "https://www.linkedin.com/in/example" } }
)`,
    sql: `ALTER TABLE students ADD COLUMN linkedin_url VARCHAR(200);  -- locks the table, NULL in every other row
UPDATE students SET linkedin_url = '...' WHERE roll_no = 'BITF23M030';`,
    tip: 'Scroll the collection table to the right: <code>linkedin_url</code> appears as a column, and every other row shows <b>—</b> (field missing), not NULL.',
  },
  {
    group: 'Flexible schema', title: 'Who has the field? ($exists)', op: '$exists',
    explain: 'Find documents by whether a field exists at all.',
    code: `db.students.find({ linkedin_url: { $exists: true } }, { name: 1, linkedin_url: 1 });
db.students.countDocuments({ linkedin_url: { $exists: false } })`,
    sql: `SELECT _id, name, linkedin_url FROM students WHERE linkedin_url IS NOT NULL;
SELECT COUNT(*) FROM students WHERE linkedin_url IS NULL;`,
  },
  {
    group: 'Flexible schema', title: 'A totally different shape', op: 'polymorphic docs',
    explain: 'A visiting student with a different set of fields lives in the same collection. Use this power carefully: your application must handle both shapes.',
    code: `db.students.insertOne({
  roll_no: "GUEST-UET-01",
  name: "Visiting Student",
  university: "UET Lahore",
  skills: ["Docker", "Kubernetes", "AWS"],
  exchange: { from: ISODate("2026-09-01"), to: ISODate("2027-01-31") }
})`,
  },
  {
    group: 'Flexible schema', title: 'Check BSON types ($type)', op: '$type',
    explain: 'Because there is no fixed schema, a field can hold different types in different documents. <code>$type</code> checks the stored BSON type.',
    code: `db.students.find({ cgpa: { $type: "double" } }).count();
db.students.find({ semester: { $type: "int" } }).count();
db.students.find({ "fee.amount": { $type: "decimal" } }).count()`,
  },
];

export function init(root) {
  root.append(el(`<div class="intro">
    <div>
      <h2>CRUD: Create, Read, Update, Delete</h2>
      <p class="lede">Pick an operation on the left, read what it does, then press <b>Run</b>. You can edit any command. The collection at the bottom updates live: <span class="badge green">inserted</span> <span class="badge amber">updated</span> <span class="badge red">deleted</span></p>
    </div>
  </div>`));
  createConsole(root, { presets: PRESETS, viewerCollection: 'students' });
}
