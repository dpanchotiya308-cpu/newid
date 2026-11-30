// backend/scripts/setup_test_schema.js
// Safe, fail-closed bootstrapper for the isolated `subsetu_test` PostgreSQL schema.

const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const envTestPath = path.resolve(__dirname, '../.env.test');
if (!fs.existsSync(envTestPath)) {
  throw new Error('Missing backend/.env.test');
}
dotenv.config({ path: envTestPath, override: true });

if (process.env.DB_DRIVER !== 'postgres') {
  throw new Error(`Fail-closed: DB_DRIVER must be 'postgres', got '${process.env.DB_DRIVER}'`);
}
if (process.env.DB_SCHEMA !== 'subsetu_test') {
  throw new Error(`Fail-closed: DB_SCHEMA must be 'subsetu_test', got '${process.env.DB_SCHEMA}'`);
}
if (!process.env.DATABASE_URL) {
  throw new Error('Fail-closed: DATABASE_URL is missing in backend/.env.test');
}

const { getPgPool, verifyTestSchema, closePgPool } = require('../src/db/database');

async function main() {
  const mode = process.argv.includes('--apply') ? 'apply' : 'check';
  const pool = getPgPool();

  try {
    const infoRes = await pool.query('SELECT current_database() AS db, current_user AS usr');
    const { db, usr } = infoRes.rows[0];
    console.log(`Connected to database="${db}" as user="${usr}" (TLS verified)`);

    const nsRes = await pool.query(
      "SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'subsetu_test') AS exists"
    );
    const existedBefore = nsRes.rows[0].exists;
    console.log(`Schema subsetu_test existed before run: ${existedBefore}`);

    if (existedBefore) {
      const tblRes = await pool.query(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'subsetu_test' ORDER BY tablename"
      );
      console.log('Existing tables in subsetu_test:', tblRes.rows.map((r) => r.tablename));
      if (tblRes.rows.length > 0 && mode === 'apply') {
        throw new Error('subsetu_test already contains tables; stopping to preserve existing objects');
      }
    }

    const pubRes = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM pg_tables WHERE schemaname = 'public'"
    );
    console.log(`public schema table count: ${pubRes.rows[0].cnt}`);

    if (mode === 'check') {
      return;
    }

    if (!existedBefore) {
      await pool.query('CREATE SCHEMA subsetu_test');
      console.log('Created schema subsetu_test');
    }

    await verifyTestSchema();
    console.log('Verified transaction-local schema isolation via verifyTestSchema()');

    const ddlPath = path.resolve(__dirname, '../../supabase/migrations/001_initial_schema.sql');
    const ddlSql = fs.readFileSync(ddlPath, 'utf8');

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('search_path', $1, true)", ['subsetu_test, pg_temp']);
      const curRes = await client.query('SELECT current_schema() AS cur, current_schemas(false) AS schemas');
      if (curRes.rows[0].cur !== 'subsetu_test' || curRes.rows[0].schemas.includes('public')) {
        throw new Error('Schema isolation verification failed before DDL execution');
      }
      await client.query(ddlSql);
      await client.query('COMMIT');
      console.log('Applied 001_initial_schema.sql to subsetu_test inside a transaction');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      client.release();
    }

    const createdTablesRes = await pool.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'subsetu_test' ORDER BY tablename"
    );
    const createdIndexesRes = await pool.query(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'subsetu_test' ORDER BY indexname"
    );
    console.log(`Created tables (${createdTablesRes.rows.length}):`, createdTablesRes.rows.map((r) => r.tablename));
    console.log(`Created indexes (${createdIndexesRes.rows.length}):`, createdIndexesRes.rows.map((r) => r.indexname));
  } finally {
    await closePgPool();
  }
}

main().catch((err) => {
  console.error('Schema setup failed:', err.message);
  process.exit(1);
});
