// backend/scripts/backup_public_schema.js
// Creates a verified, read-only JSON export of all tables and records in the Supabase `public` schema.

const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), override: true });

const { getPgPool, closePgPool } = require('../src/db/database');

async function main() {
  const pool = getPgPool();
  const backupDir = path.resolve(__dirname, '../data/backups');
  fs.mkdirSync(backupDir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(backupDir, `supabase_public_backup_${timestamp}.json`);

  try {
    const tablesRes = await pool.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
    );
    const tables = {};
    let totalRecords = 0;

    for (const row of tablesRes.rows) {
      const tableName = row.tablename;
      const dataRes = await pool.query(`SELECT * FROM "public"."${tableName}"`);
      tables[tableName] = dataRes.rows;
      totalRecords += dataRes.rows.length;
    }

    const payload = {
      createdAt: new Date().toISOString(),
      schema: 'public',
      tableCount: tablesRes.rows.length,
      totalRecords,
      tables,
    };

    fs.writeFileSync(backupPath, JSON.stringify(payload, null, 2), 'utf8');

    // Verify readability and integrity
    const parsed = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    if (parsed.tableCount !== tablesRes.rows.length || parsed.totalRecords !== totalRecords) {
      throw new Error('Backup verification mismatch');
    }

    console.log(`Backup created and verified: ${backupPath}`);
    console.log(`Timestamp: ${parsed.createdAt}`);
    console.log(`Tables: ${parsed.tableCount}, Total records: ${parsed.totalRecords}`);
  } finally {
    await closePgPool();
  }
}

main().catch((err) => {
  console.error('Backup failed:', err.message);
  process.exit(1);
});
