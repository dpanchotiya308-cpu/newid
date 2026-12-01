// backend/src/db/database.js
// Central SQLite and PostgreSQL helpers with transaction-local test-schema isolation.

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { Pool } = require('pg');
const env = require('../config/env');

const ALLOWED_TEST_SCHEMA = 'subsetu_test';

// ---------------------------------------------------------------------------
// SQLite helpers
// ---------------------------------------------------------------------------
let _db = null;

function getDb(customPath) {
  if (_db && !customPath) return _db;
  const targetPath = customPath || env.dbPath;
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  if (!customPath) _db = db;
  return db;
}

function setDb(dbInstance) {
  _db = dbInstance;
}

function closeDb() {
  if (_db) {
    _db.close();
    _db = null;
  }
}

// ---------------------------------------------------------------------------
// PostgreSQL helpers
// ---------------------------------------------------------------------------
let _pgPool = null;

const BACKEND_ROOT = path.resolve(__dirname, '../..');
const DEFAULT_CA_CERT_PATH = path.resolve(BACKEND_ROOT, 'certs/prod-ca-2021.crt');

/**
 * Resolve the Supabase CA certificate path safely from the backend project root.
 * Supports SUPABASE_CA_CERT_PATH (env) with development fallback to backend/certs/prod-ca-2021.crt.
 */
function resolveCaCertPath() {
  const configured = (process.env.SUPABASE_CA_CERT_PATH || env.supabaseCaCertPath || '').trim();
  const caPath = configured
    ? path.isAbsolute(configured)
      ? configured
      : path.resolve(BACKEND_ROOT, configured)
    : DEFAULT_CA_CERT_PATH;

  if (!fs.existsSync(caPath)) {
    throw new Error(`Supabase CA certificate not found at ${caPath}`);
  }
  return caPath;
}

/**
 * Resolve the Supabase CA certificate PEM content.
 * Priority: SUPABASE_CA_CERT (inline PEM env var) -> SUPABASE_CA_CERT_PATH -> backend/certs/prod-ca-2021.crt.
 * Never logs certificate contents.
 */
function resolveCaCert() {
  const inlinePem = (process.env.SUPABASE_CA_CERT || env.supabaseCaCert || '').trim();
  if (inlinePem) {
    return inlinePem.includes('\\n') ? inlinePem.replace(/\\n/g, '\n') : inlinePem;
  }
  const caPath = resolveCaCertPath();
  return fs.readFileSync(caPath, 'utf8');
}

/**
 * Create or return the singleton pg.Pool.
 * Resolves the Supabase CA certificate from SUPABASE_CA_CERT or SUPABASE_CA_CERT_PATH / local fallback.
 */
function getPgPool() {
  if (_pgPool) return _pgPool;
  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL is not configured');
  }
  const ca = resolveCaCert();
  _pgPool = new Pool({
    connectionString: env.databaseUrl,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl: {
      rejectUnauthorized: true,
      ca,
    },
  });
  return _pgPool;
}

/**
 * Validate DB_SCHEMA against a strict allowlist when configured.
 * Returns null if DB_SCHEMA is unset (production/default path).
 */
function getValidatedTestSchema() {
  const schema = process.env.DB_SCHEMA;
  if (!schema) return null;
  if (schema !== ALLOWED_TEST_SCHEMA) {
    throw new Error(`Invalid DB_SCHEMA "${schema}": only "${ALLOWED_TEST_SCHEMA}" is permitted`);
  }
  return schema;
}

/**
 * Acquire a raw PostgreSQL client from the pool.
 * Does NOT set search_path here because transaction-local settings require an active transaction.
 */
async function acquireClient() {
  const client = await getPgPool().connect();
  try {
    return client;
  } catch (err) {
    client.release();
    throw err;
  }
}

/**
 * Apply and verify transaction-local search_path inside an already-started transaction.
 * Must be called strictly AFTER `BEGIN`.
 */
async function applyTransactionLocalTestSchema(client) {
  const schema = getValidatedTestSchema();
  if (!schema) return;

  await client.query("SELECT set_config('search_path', $1, true)", [`${schema}, pg_temp`]);

  const currentSchemaRes = await client.query('SELECT current_schema() AS current_schema');
  const currentSchema = currentSchemaRes.rows[0]?.current_schema;
  if (currentSchema !== schema) {
    throw new Error(`Unexpected current_schema: ${currentSchema} (expected ${schema})`);
  }

  const schemasRes = await client.query('SELECT current_schemas(false) AS schemas');
  const schemas = schemasRes.rows[0]?.schemas || [];
  if (schemas.includes('public')) {
    throw new Error('public schema is present in current_schemas(false) – test isolation broken');
  }
}

/**
 * Verify test-schema isolation within a real transaction.
 * Requires DB_SCHEMA to equal `subsetu_test`.
 */
async function verifyTestSchema() {
  const schema = getValidatedTestSchema();
  if (schema !== ALLOWED_TEST_SCHEMA) {
    throw new Error(`DB_SCHEMA must be set to ${ALLOWED_TEST_SCHEMA} for test verification`);
  }

  const client = await acquireClient();
  try {
    await client.query('BEGIN');
    await applyTransactionLocalTestSchema(client);

    const dbRes = await client.query('SELECT current_database() AS current_database');
    const userRes = await client.query('SELECT current_user AS current_user');
    const pathRes = await client.query('SHOW search_path');
    const existsRes = await client.query(
      'SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1) AS exists',
      [schema]
    );

    if (!dbRes.rows[0]?.current_database) {
      throw new Error('Failed to verify current_database()');
    }
    if (!userRes.rows[0]?.current_user) {
      throw new Error('Failed to verify current_user');
    }
    const searchPath = pathRes.rows[0]?.search_path || '';
    if (!searchPath.includes(schema) || searchPath.includes('public')) {
      throw new Error(`Unexpected search_path: ${searchPath}`);
    }
    if (!existsRes.rows[0]?.exists) {
      throw new Error(`Test schema ${schema} does not exist`);
    }

    await client.query('ROLLBACK');
    return true;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Execute a PostgreSQL query.
 * - When DB_SCHEMA is unset: uses getPgPool().query(sql, params) directly (production behavior).
 * - When DB_SCHEMA is set: wraps execution in BEGIN -> set_config(..., true) -> verify -> query -> COMMIT.
 */
async function query(sql, params = []) {
  const schema = getValidatedTestSchema();
  if (!schema) {
    return getPgPool().query(sql, params);
  }

  const client = await acquireClient();
  try {
    await client.query('BEGIN');
    await applyTransactionLocalTestSchema(client);
    const res = await client.query(sql, params);
    await client.query('COMMIT');
    return res;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Run a callback inside a PostgreSQL transaction.
 * When DB_SCHEMA is set, applies and verifies transaction-local search_path after BEGIN.
 */
async function withTransaction(callback) {
  const schema = getValidatedTestSchema();
  const client = await acquireClient();
  try {
    await client.query('BEGIN');
    if (schema) {
      await applyTransactionLocalTestSchema(client);
    }
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Verify PostgreSQL connectivity and TLS configuration before accepting requests.
 * When DB_SCHEMA is configured, verifies transaction-local test schema isolation.
 */
async function verifyPgConnection() {
  if (process.env.DB_SCHEMA) {
    return verifyTestSchema();
  }
  await query('SELECT 1 AS ok');
  return true;
}

async function closePgPool() {
  if (_pgPool) {
    await _pgPool.end();
    _pgPool = null;
  }
}

module.exports = {
  getDb,
  setDb,
  closeDb,
  getPgPool,
  resolveCaCertPath,
  resolveCaCert,
  verifyPgConnection,
  query,
  withTransaction,
  closePgPool,
  verifyTestSchema,
};
