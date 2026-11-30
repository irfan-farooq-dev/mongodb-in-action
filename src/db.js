// Connection manager.
// - If MONGODB_URI is set (local mongod, Docker or Atlas), we use it.
// - Otherwise we start a real MongoDB server in memory with mongodb-memory-server.
//   The mongod binary is downloaded automatically during `npm install`, so
//   students do not need to install MongoDB to try the playground.

const { MongoClient } = require('mongodb');

const DB_NAME = process.env.DB_NAME || 'university';

const state = {
  client: null,
  db: null,
  memoryServer: null,
  mode: null, // 'memory' | 'uri'
  uri: null,
  version: null,
};

async function connect() {
  let uri = process.env.MONGODB_URI;

  if (uri) {
    state.mode = 'uri';
  } else {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    console.log('• No MONGODB_URI set, so starting an in-memory MongoDB server...');
    state.memoryServer = await MongoMemoryServer.create();
    uri = state.memoryServer.getUri();
    state.mode = 'memory';
  }

  state.client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  await state.client.connect();
  state.db = state.client.db(DB_NAME);
  state.uri = uri;
  state.version = (await state.db.admin().serverInfo()).version;
  return state;
}

async function close() {
  if (state.client) await state.client.close();
  if (state.memoryServer) await state.memoryServer.stop();
}

function getDb() {
  if (!state.db) throw new Error('Database not connected yet');
  return state.db;
}

function info() {
  // Hide credentials if a full URI was supplied.
  const safeUri = state.uri ? state.uri.replace(/\/\/[^@/]*@/, '//***@') : null;
  return { mode: state.mode, uri: safeUri, version: state.version, dbName: DB_NAME };
}

module.exports = { connect, close, getDb, info, DB_NAME };
