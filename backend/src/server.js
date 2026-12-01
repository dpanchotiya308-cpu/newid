const env = require('./config/env');
const { getDb, closeDb, verifyPgConnection, closePgPool } = require('./db/database');
const { runMigrations } = require('./db/migrate');
const { seedDemoData } = require('./seed/seed');
const { createApp } = require('./app');

const SHUTDOWN_TIMEOUT_MS = 10000;

async function initializeDatabase(driver = env.dbDriver) {
  if (driver === 'sqlite') {
    const db = getDb();
    runMigrations(db);
    seedDemoData(db);
    return;
  }

  if (driver === 'postgres') {
    await verifyPgConnection();
    return;
  }

  throw new Error(`Unsupported DB_DRIVER "${driver}". Expected "sqlite" or "postgres".`);
}

async function closeDatabase(driver = env.dbDriver) {
  if (driver === 'sqlite') {
    closeDb();
    return;
  }

  if (driver === 'postgres') {
    await closePgPool();
  }
}

async function startServer({
  port = env.port,
  host = process.env.HOST || '0.0.0.0',
  registerSignalHandlers = require.main === module,
  exitOnShutdown = require.main === module,
} = {}) {
  const activeDriver = env.dbDriver;
  await initializeDatabase(activeDriver);

  const app = createApp();
  const server = await new Promise((resolve, reject) => {
    const srv = app.listen(port, host, () => resolve(srv));
    srv.on('error', reject);
  });

  if (registerSignalHandlers) {
    console.log(`SubSetu Backend listening on http://${host}:${server.address().port} (driver=${activeDriver})`);
  }

  let shutdownPromise = null;
  let onSigint = null;
  let onSigterm = null;

  async function shutdown(signal = 'MANUAL') {
    if (shutdownPromise) return shutdownPromise;

    shutdownPromise = (async () => {
      if (onSigint) process.off('SIGINT', onSigint);
      if (onSigterm) process.off('SIGTERM', onSigterm);

      let exitCode = 0;
      try {
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            if (typeof server.closeAllConnections === 'function') {
              server.closeAllConnections();
            }
            resolve();
          }, SHUTDOWN_TIMEOUT_MS);
          timer.unref();

          server.close(() => {
            clearTimeout(timer);
            resolve();
          });
        });

        await closeDatabase(activeDriver);
      } catch (err) {
        exitCode = 1;
        console.error(`Error during ${signal} shutdown:`, err.message);
      }

      if (exitOnShutdown) {
        process.exit(exitCode);
      }
    })();

    return shutdownPromise;
  }

  if (registerSignalHandlers) {
    onSigint = () => void shutdown('SIGINT');
    onSigterm = () => void shutdown('SIGTERM');
    process.on('SIGINT', onSigint);
    process.on('SIGTERM', onSigterm);
  }

  return { server, shutdown, driver: activeDriver };
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start SubSetu Backend:', err.message);
    process.exit(1);
  });
}

module.exports = { startServer, initializeDatabase, closeDatabase };
