const env = require('./config/env');
const { getDb } = require('./db/database');
const { runMigrations } = require('./db/migrate');
const { seedDemoData } = require('./seed/seed');
const { createApp } = require('./app');

function startServer() {
  const db = getDb();
  runMigrations(db);
  seedDemoData(db);

  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`SubSetu Backend listening on http://localhost:${env.port}`);
  });
  return server;
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer };
