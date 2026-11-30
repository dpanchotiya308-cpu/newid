// backend/scripts/verify_pg_public_readonly.js
// Read-only live PostgreSQL startup, TLS, and /api/health smoke check against `public` schema.
// Does NOT modify backend/.env or mutate any database records.

const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), override: true });

process.env.DB_DRIVER = 'postgres';
delete process.env.DB_SCHEMA; // Production mode targets `public` directly

const env = require('../src/config/env');
env.dbDriver = 'postgres';

const { startServer } = require('../src/server');
const { getPgPool, query } = require('../src/db/database');

async function main() {
  const handle = await startServer({ port: 0, registerSignalHandlers: false, exitOnShutdown: false });
  try {
    const port = handle.server.address().port;
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    const healthJson = await healthRes.json();

    const schemaRes = await query('SELECT current_database() AS db, current_schema() AS schema');
    const pool = getPgPool();

    console.log('Active driver:', handle.driver);
    console.log('GET /api/health:', healthRes.status, JSON.stringify(healthJson));
    console.log('Connected DB/Schema:', schemaRes.rows[0].db, '/', schemaRes.rows[0].schema);
    console.log('TLS rejectUnauthorized:', pool.options?.ssl?.rejectUnauthorized === true);
  } finally {
    await handle.shutdown('VERIFY');
  }
}

main().catch((err) => {
  console.error('Read-only PG verification failed:', err.message);
  process.exit(1);
});
