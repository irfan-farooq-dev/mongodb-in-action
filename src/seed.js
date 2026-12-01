// Builds the demo dataset from the BSIT F23 class list.
// Marks, CGPA and cities are random but generated with a fixed seed, so every
// student who clones the repo sees exactly the same data and query results.

const { ObjectId, Decimal128 } = require('mongodb');
const roster = require('../data/students.json');

// Small deterministic PRNG (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COURSES = [
  { code: 'EI-339', title: 'Cloud Computing', credit_hours: 3, instructor: 'Cloud Computing Instructor' },
  { code: 'CS-301', title: 'Operating Systems', credit_hours: 3, instructor: 'OS Instructor' },
  { code: 'CC-311', title: 'Computer Networks', credit_hours: 3, instructor: 'Networks Instructor' },
  { code: 'IT-332', title: 'Web Engineering', credit_hours: 3, instructor: 'Web Instructor' },
  { code: 'IT-352', title: 'Information Security', credit_hours: 3, instructor: 'Security Instructor' },
  { code: 'CS-342', title: 'Artificial Intelligence', credit_hours: 3, instructor: 'AI Instructor' },
];

// city -> areas (Lahore is weighted, since the campus is in Lahore)
const CITIES = {
  Lahore: ['Johar Town', 'Model Town', 'Iqbal Town', 'Gulberg', 'Samanabad', 'Shadman', 'Township', 'Wapda Town'],
  Gujranwala: ['Satellite Town', 'Model Town', 'Peoples Colony'],
  Sheikhupura: ['Housing Colony', 'Civil Lines'],
  Kasur: ['Kot Haleem Khan', 'Railway Road'],
  Faisalabad: ['Madina Town', 'Peoples Colony', 'D Ground'],
  Sialkot: ['Cantt', 'Paris Road'],
  Multan: ['Gulgasht', 'Shah Rukn-e-Alam'],
};
const CITY_WEIGHTS = [['Lahore', 0.5], ['Gujranwala', 0.1], ['Sheikhupura', 0.08], ['Kasur', 0.08], ['Faisalabad', 0.1], ['Sialkot', 0.07], ['Multan', 0.07]];

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

function pickWeighted(r, items) {
  let x = r();
  for (const [v, w] of items) { if ((x -= w) <= 0) return v; }
  return items[items.length - 1][0];
}

// ObjectIds normally embed the current time. We build them from a fixed
// timestamp + counter so the _id values are stable across runs.
function stableId(seconds, n) {
  const buf = Buffer.alloc(12);
  buf.writeUInt32BE(seconds, 0);
  buf.write('c10ud', 4, 'latin1'); // the 5 "random" bytes are fixed so ids never change
  buf.writeUIntBE(n, 9, 3);
  return new ObjectId(buf);
}

function buildData() {
  const r = rng(23);
  const enrolledTs = Math.floor(Date.UTC(2023, 9, 2, 9, 0, 0) / 1000); // 2 Oct 2023

  const courses = COURSES.map((c, i) => ({ _id: stableId(enrolledTs - 86400, i + 1), ...c }));

  const students = roster.map((s, i) => {
    const city = pickWeighted(r, CITY_WEIGHTS);
    const areas = CITIES[city];
    const cgpa = round(3 + r() * 0.99); // 3.00 to 3.99 (made up)
    // Everyone is in Cloud Computing, plus 2 to 4 other courses
    const others = courses.slice(1).filter(() => r() < 0.6).slice(0, 4);
    while (others.length < 2) {
      const c = courses[1 + Math.floor(r() * (courses.length - 1))];
      if (!others.includes(c)) others.push(c);
    }
    const myCourses = [courses[0], ...others].map((c) => ({
      code: c.code,
      title: c.title,
      mid_marks: Math.min(35, Math.round(12 + r() * 21 + (cgpa - 3) * 3)),
    }));
    const doc = {
      _id: stableId(enrolledTs + i * 60, 100 + i),
      roll_no: s.roll_no,
      name: s.name,
      cgpa,
      city,
      active: r() > 0.1,
      semester: s.roll_no.startsWith('BITF23') ? 6 : 8,
      address: {
        street: `House ${1 + Math.floor(r() * 300)}, Street ${1 + Math.floor(r() * 25)}`,
        area: areas[Math.floor(r() * areas.length)],
        campus: 'Old Campus',
      },
      courses: myCourses,
      fee: { amount: Decimal128.fromString(r() > 0.5 ? '64500.00' : '58250.50'), paid: r() > 0.2 },
      enrolled_on: new Date((enrolledTs + i * 60) * 1000),
    };
    return doc;
  });

  // Referenced (normalized) version of the same data:
  //   students_ref  (no embedded courses)
  //   enrollments   { student_id -> students_ref._id, course_id -> courses._id }
  //   courses
  const studentsRef = students.map(({ courses: _c, ...rest }) => rest);
  const enrollments = [];
  let n = 1;
  for (const s of students) {
    for (const c of s.courses) {
      const course = courses.find((x) => x.code === c.code);
      enrollments.push({ _id: stableId(enrolledTs + 86400, n++), student_id: s._id, course_id: course._id, mid_marks: c.mid_marks });
    }
  }

  return { students, courses, studentsRef, enrollments };
}

async function seed(db, { onlyIfEmpty = false } = {}) {
  if (onlyIfEmpty && (await db.collection('students').estimatedDocumentCount()) > 0) return false;
  const existing = await db.listCollections({}, { nameOnly: true }).toArray();
  for (const c of existing) await db.collection(c.name).drop();

  const { students, courses, studentsRef, enrollments } = buildData();
  await db.collection('students').insertMany(students);
  await db.collection('courses').insertMany(courses);
  await db.collection('students_ref').insertMany(studentsRef);
  await db.collection('enrollments').insertMany(enrollments);
  await db.collection('students').createIndex({ roll_no: 1 }, { unique: true });
  return true;
}

module.exports = { seed, buildData };
