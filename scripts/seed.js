// Load the sample data into your own MongoDB (local install or Atlas):
//   MONGODB_URI="mongodb://127.0.0.1:27017" npm run seed
// Then explore it in mongosh:  mongosh university

const db = require('../src/db');
const { seed } = require('../src/seed');

(async () => {
  if (!process.env.MONGODB_URI) {
    console.error('Set MONGODB_URI first, e.g.  MONGODB_URI="mongodb://127.0.0.1:27017" npm run seed');
    process.exit(1);
  }
  await db.connect();
  await seed(db.getDb());
  console.log(`Seeded database "${db.DB_NAME}": students, courses, students_ref, enrollments`);
  await db.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
