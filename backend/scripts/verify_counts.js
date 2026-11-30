// Verify public and subsetu_test schema record counts
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env.test'), override: true });
const { getPgPool, closePgPool } = require('../src/db/database');

(async () => {
  const pool = getPgPool();

  async function countSchema(schemaName) {
    const tRes = await pool.query(
      'SELECT tablename FROM pg_tables WHERE schemaname = $1 ORDER BY tablename',
      [schemaName]
    );
    let total = 0;
    for (const row of tRes.rows) {
      const cRes = await pool.query(
        `SELECT COUNT(*)::int AS cnt FROM "${schemaName}"."${row.tablename}"`
      );
      total += cRes.rows[0].cnt;
    }
    return { tables: tRes.rows.length, records: total };
  }

  const pub = await countSchema('public');
  const test = await countSchema('subsetu_test');

  console.log('=== public schema ===');
  console.log('Tables:', pub.tables, ' Total records:', pub.records);

  console.log('=== subsetu_test schema ===');
  console.log('Tables:', test.tables, ' Total records:', test.records);

  // Verify no test fixtures leaked into public
  const leakCheck = await pool.query(
    "SELECT COUNT(*)::int AS cnt FROM public.users WHERE id LIKE 'test-%' OR email LIKE '%@subsetu.test'"
  );
  console.log('Test fixtures leaked into public.users:', leakCheck.rows[0].cnt);

  await closePgPool();
})();
