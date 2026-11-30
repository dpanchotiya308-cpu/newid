// backend/tests/startup_tls.test.js
// Tests driver-specific startup (SQLite vs PostgreSQL), graceful shutdown, and TLS cert resolution.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const env = require('../src/config/env');
const dbMod = require('../src/db/database');
const migrateMod = require('../src/db/migrate');
const seedMod = require('../src/seed/seed');
const { startServer } = require('../src/server');

describe('Driver-Aware Startup, Graceful Shutdown & TLS Certificate Resolution', () => {
  const origDriver = env.dbDriver;
  const origDbPath = env.dbPath;
  const origCaEnv = process.env.SUPABASE_CA_CERT_PATH;
  const origDbMod = {
    getDb: dbMod.getDb,
    closeDb: dbMod.closeDb,
    verifyPgConnection: dbMod.verifyPgConnection,
    closePgPool: dbMod.closePgPool,
  };
  const origMigrate = migrateMod.runMigrations;
  const origSeed = seedMod.seedDemoData;

  afterEach(() => {
    env.dbDriver = origDriver;
    env.dbPath = origDbPath;
    if (origCaEnv === undefined) {
      delete process.env.SUPABASE_CA_CERT_PATH;
    } else {
      process.env.SUPABASE_CA_CERT_PATH = origCaEnv;
    }
    dbMod.getDb = origDbMod.getDb;
    dbMod.closeDb = origDbMod.closeDb;
    dbMod.verifyPgConnection = origDbMod.verifyPgConnection;
    dbMod.closePgPool = origDbMod.closePgPool;
    migrateMod.runMigrations = origMigrate;
    seedMod.seedDemoData = origSeed;
    delete require.cache[require.resolve('../src/server')];
  });

  it('SQLite startup initializes SQLite without calling PostgreSQL and shuts down cleanly', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subsetu-sqlite-start-'));
    env.dbDriver = 'sqlite';
    env.dbPath = path.join(tempDir, 'test.db');

    let pgVerifyCalled = false;
    let pgCloseCalled = false;
    dbMod.verifyPgConnection = async () => {
      pgVerifyCalled = true;
      return true;
    };
    dbMod.closePgPool = async () => {
      pgCloseCalled = true;
    };

    delete require.cache[require.resolve('../src/server')];
    const { startServer: freshStart } = require('../src/server');
    const handle = await freshStart({ port: 0, registerSignalHandlers: false, exitOnShutdown: false });

    try {
      assert.equal(handle.driver, 'sqlite');
      assert.equal(pgVerifyCalled, false);
      const res = await fetch(`http://127.0.0.1:${handle.server.address().port}/api/health`);
      assert.equal(res.status, 200);
    } finally {
      await handle.shutdown('TEST');
      await handle.shutdown('TEST'); // idempotent double-shutdown
      assert.equal(pgCloseCalled, false);
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('PostgreSQL startup skips SQLite init/migrations/seeding, verifies PG, and closes pool on shutdown', async () => {
    env.dbDriver = 'postgres';

    let sqliteCalled = false;
    let migrateCalled = false;
    let seedCalled = false;
    let pgVerifyCalled = false;
    let pgCloseCount = 0;

    dbMod.getDb = () => {
      sqliteCalled = true;
      throw new Error('getDb must not be called in postgres mode');
    };
    migrateMod.runMigrations = () => {
      migrateCalled = true;
    };
    seedMod.seedDemoData = () => {
      seedCalled = true;
    };
    dbMod.verifyPgConnection = async () => {
      pgVerifyCalled = true;
      return true;
    };
    dbMod.closePgPool = async () => {
      pgCloseCount += 1;
    };

    delete require.cache[require.resolve('../src/server')];
    const { startServer: freshStart } = require('../src/server');
    const handle = await freshStart({ port: 0, registerSignalHandlers: false, exitOnShutdown: false });

    try {
      assert.equal(handle.driver, 'postgres');
      assert.equal(sqliteCalled, false);
      assert.equal(migrateCalled, false);
      assert.equal(seedCalled, false);
      assert.equal(pgVerifyCalled, true);
      const res = await fetch(`http://127.0.0.1:${handle.server.address().port}/api/health`);
      assert.equal(res.status, 200);
    } finally {
      await handle.shutdown('SIGTERM');
      await handle.shutdown('SIGTERM'); // idempotent double-shutdown
      assert.equal(pgCloseCount, 1);
    }
  });

  it('PostgreSQL startup fails clearly if PostgreSQL verification fails', async () => {
    env.dbDriver = 'postgres';
    dbMod.verifyPgConnection = async () => {
      throw new Error('Simulated PostgreSQL connection refusal');
    };

    delete require.cache[require.resolve('../src/server')];
    const { startServer: freshStart } = require('../src/server');
    await assert.rejects(
      () => freshStart({ port: 0, registerSignalHandlers: false, exitOnShutdown: false }),
      /Simulated PostgreSQL connection refusal/
    );
  });

  it('TLS certificate resolution supports default fallback, relative path, inline SUPABASE_CA_CERT, and fails clearly when missing', () => {
    delete process.env.SUPABASE_CA_CERT;
    delete process.env.SUPABASE_CA_CERT_PATH;
    const defaultPath = dbMod.resolveCaCertPath();
    assert.equal(defaultPath, path.resolve(__dirname, '../certs/prod-ca-2021.crt'));
    assert.equal(fs.existsSync(defaultPath), true);

    process.env.SUPABASE_CA_CERT_PATH = './certs/prod-ca-2021.crt';
    const relPath = dbMod.resolveCaCertPath();
    assert.equal(relPath, defaultPath);

    process.env.SUPABASE_CA_CERT_PATH = './certs/does-not-exist-ca.crt';
    assert.throws(() => dbMod.resolveCaCertPath(), /Supabase CA certificate not found/);

    // Inline PEM env var takes precedence and converts escaped \n newlines
    process.env.SUPABASE_CA_CERT = '-----BEGIN CERTIFICATE-----\\nTESTDATA\\n-----END CERTIFICATE-----';
    const pem = dbMod.resolveCaCert();
    assert.equal(pem, '-----BEGIN CERTIFICATE-----\nTESTDATA\n-----END CERTIFICATE-----');
    delete process.env.SUPABASE_CA_CERT;
  });
});
