// MongoDB in Action: interactive playground for Cloud Computing Lecture 23
// Run:  npm install && npm start   then open http://localhost:3000

const path = require('path');
const express = require('express');
const db = require('./src/db');
const { seed } = require('./src/seed');
const routes = require('./src/routes');
const rsRoutes = require('./src/rsRoutes');
const shardRoutes = require('./src/shardRoutes');
const replset = require('./src/replset');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

async function main() {
  const state = await db.connect();
  // The in-memory server always starts empty, so seed it. With your own
  // MONGODB_URI we only seed if the students collection is empty.
  const seeded = await seed(db.getDb(), { onlyIfEmpty: state.mode === 'uri' });

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/rs', rsRoutes);
  app.use('/api/shard', shardRoutes);
  app.use('/api', routes);
  app.use(express.static(path.join(__dirname, 'public')));

  app.listen(PORT, HOST, () => {
    console.log(`\n  MongoDB ${state.version} (${state.mode === 'memory' ? 'in-memory server' : 'MONGODB_URI'})  db: ${db.DB_NAME}${seeded ? '  (sample data loaded)' : ''}`);
    console.log(`  Open  http://localhost:${PORT}\n`);
  });
}

async function shutdown() {
  await replset.stopAll().catch(() => {});
  await db.close().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main().catch((err) => {
  console.error('Failed to start:', err.message);
  if (process.env.MONGODB_URI) console.error('Check that MongoDB is running and MONGODB_URI is correct.');
  process.exit(1);
});
