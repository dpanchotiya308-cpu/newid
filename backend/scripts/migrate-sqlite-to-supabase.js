/**
 * SubSetu Phase 2: Standalone SQLite -> Supabase PostgreSQL Migration
 *
 * Safety & Verification Guarantees:
 * 1. Connects ONLY to DATABASE_URL from backend/.env (never logs credentials).
 * 2. Opens SQLite in read-only mode (never modifies backend/data/subsetu.db).
 * 3. Pre-migration check: verifies all 13 tables, required columns, and PostgreSQL data types.
 * 4. Pre-migration check: inspects existing row counts and detects conflicting IDs / unique keys
 *    across all 13 target tables, aborting cleanly before any write if conflicts exist.
 * 5. Executes all inserts in FK dependency order inside a single transaction (ROLLBACK on failure).
 * 6. Preserves all TEXT IDs, password hashes, timestamps, JSONB capabilities, and numerics.
 * 7. Syncs schema_migrations identity sequence safely.
 * 8. Post-migration check: verifies row counts for all 13 tables and FK integrity.
 */

const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { Client } = require('pg');

const SQLITE_PATH = path.resolve(__dirname, '../data/subsetu.db');

function toBool(val) {
  return val !== null && val !== undefined && Number(val) !== 0;
}

function toPgTimestamp(val) {
  if (val === null || val === undefined || val === '') return null;
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    return `${s.replace(' ', 'T')}Z`;
  }
  return s;
}

function parseCapabilitiesJson(val) {
  if (Array.isArray(val)) return JSON.stringify(val);
  try {
    const parsed = JSON.parse(val || '[]');
    return JSON.stringify(Array.isArray(parsed) ? parsed : []);
  } catch {
    return '[]';
  }
}

const TABLES_IN_ORDER = [
  {
    name: 'users',
    uniqueKeys: ['id', 'email'],
    expectedTypes: {
      id: 'text',
      email: 'text',
      password_hash: 'text',
      role: 'text',
      full_name: 'text',
      phone: 'text',
      is_verified: 'boolean',
      is_demo: 'boolean',
      reset_code: 'text',
      reset_code_expires_at: 'timestamp with time zone',
      created_at: 'timestamp with time zone',
      updated_at: 'timestamp with time zone',
    },
    columns: [
      'id', 'email', 'password_hash', 'role', 'full_name', 'phone',
      'is_verified', 'is_demo', 'reset_code', 'reset_code_expires_at',
      'created_at', 'updated_at',
    ],
    mapRow: (r) => [
      r.id, r.email, r.password_hash, r.role, r.full_name, r.phone ?? '',
      toBool(r.is_verified), toBool(r.is_demo), r.reset_code ?? null,
      toPgTimestamp(r.reset_code_expires_at),
      toPgTimestamp(r.created_at), toPgTimestamp(r.updated_at),
    ],
  },
  {
    name: 'supplier_profiles',
    uniqueKeys: ['id', 'user_id'],
    expectedTypes: {
      id: 'text',
      user_id: 'text',
      company_name: 'text',
      gst_number: 'text',
      business_address: 'text',
      is_demo: 'boolean',
      created_at: 'timestamp with time zone',
      updated_at: 'timestamp with time zone',
    },
    columns: [
      'id', 'user_id', 'company_name', 'gst_number', 'business_address',
      'is_demo', 'created_at', 'updated_at',
    ],
    mapRow: (r) => [
      r.id, r.user_id, r.company_name, r.gst_number ?? '', r.business_address ?? '',
      toBool(r.is_demo), toPgTimestamp(r.created_at), toPgTimestamp(r.updated_at),
    ],
  },
  {
    name: 'workshop_profiles',
    uniqueKeys: ['id', 'user_id'],
    expectedTypes: {
      id: 'text',
      user_id: 'text',
      workshop_name: 'text',
      owner_name: 'text',
      address: 'text',
      machine_capabilities: 'jsonb',
      is_demo: 'boolean',
      created_at: 'timestamp with time zone',
      updated_at: 'timestamp with time zone',
    },
    columns: [
      'id', 'user_id', 'workshop_name', 'owner_name', 'address',
      'machine_capabilities', 'is_demo', 'created_at', 'updated_at',
    ],
    casts: { machine_capabilities: '::jsonb' },
    mapRow: (r) => [
      r.id, r.user_id, r.workshop_name, r.owner_name, r.address ?? '',
      parseCapabilitiesJson(r.machine_capabilities),
      toBool(r.is_demo), toPgTimestamp(r.created_at), toPgTimestamp(r.updated_at),
    ],
  },
  {
    name: 'work_orders',
    uniqueKeys: ['id', 'order_number'],
    expectedTypes: {
      id: 'text',
      order_number: 'text',
      supplier_id: 'text',
      workshop_id: 'text',
      client_company: 'text',
      material_type: 'text',
      material_grade: 'text',
      shape: 'text',
      length_mm: 'double precision',
      width_mm: 'double precision',
      diameter_mm: 'double precision',
      quantity: 'integer',
      completed_quantity: 'integer',
      tolerance: 'text',
      heat_treatment: 'text',
      machining_specs: 'text',
      blueprint_path: 'text',
      agreed_rate: 'double precision',
      acceptance_status: 'text',
      production_status: 'text',
      order_date: 'timestamp with time zone',
      expected_completion_date: 'timestamp with time zone',
      completed_at: 'timestamp with time zone',
      is_demo: 'boolean',
      created_at: 'timestamp with time zone',
      updated_at: 'timestamp with time zone',
    },
    columns: [
      'id', 'order_number', 'supplier_id', 'workshop_id', 'client_company',
      'material_type', 'material_grade', 'shape', 'length_mm', 'width_mm',
      'diameter_mm', 'quantity', 'completed_quantity', 'tolerance',
      'heat_treatment', 'machining_specs', 'blueprint_path', 'agreed_rate',
      'acceptance_status', 'production_status', 'order_date',
      'expected_completion_date', 'completed_at', 'is_demo',
      'created_at', 'updated_at',
    ],
    mapRow: (r) => [
      r.id, r.order_number, r.supplier_id, r.workshop_id ?? null,
      r.client_company, r.material_type, r.material_grade, r.shape ?? 'Round',
      r.length_mm, r.width_mm ?? 0, r.diameter_mm ?? 0, r.quantity,
      r.completed_quantity ?? 0, r.tolerance ?? '±0.05 mm',
      r.heat_treatment ?? 'Required', r.machining_specs ?? '',
      r.blueprint_path ?? null, r.agreed_rate ?? 0,
      r.acceptance_status ?? 'pending',
      r.production_status ?? 'material_dispatched',
      toPgTimestamp(r.order_date), toPgTimestamp(r.expected_completion_date),
      toPgTimestamp(r.completed_at), toBool(r.is_demo),
      toPgTimestamp(r.created_at), toPgTimestamp(r.updated_at),
    ],
  },
  {
    name: 'order_blueprints',
    uniqueKeys: ['id'],
    expectedTypes: {
      id: 'text', order_id: 'text', file_path: 'text', file_name: 'text',
      mime_type: 'text', uploaded_by: 'text', created_at: 'timestamp with time zone',
    },
    columns: ['id', 'order_id', 'file_path', 'file_name', 'mime_type', 'uploaded_by', 'created_at'],
    mapRow: (r) => [
      r.id, r.order_id, r.file_path, r.file_name, r.mime_type ?? 'application/pdf',
      r.uploaded_by, toPgTimestamp(r.created_at),
    ],
  },
  {
    name: 'order_status_history',
    uniqueKeys: ['id'],
    expectedTypes: {
      id: 'text', order_id: 'text', stage: 'text', changed_by: 'text',
      remarks: 'text', changed_at: 'timestamp with time zone',
    },
    columns: ['id', 'order_id', 'stage', 'changed_by', 'remarks', 'changed_at'],
    mapRow: (r) => [
      r.id, r.order_id, r.stage, r.changed_by, r.remarks ?? '', toPgTimestamp(r.changed_at),
    ],
  },
  {
    name: 'material_dispatches',
    uniqueKeys: ['id'],
    expectedTypes: {
      id: 'text', order_id: 'text', dispatched_by: 'text',
      issued_weight_kg: 'double precision', notes: 'text',
      dispatched_at: 'timestamp with time zone',
    },
    columns: ['id', 'order_id', 'dispatched_by', 'issued_weight_kg', 'notes', 'dispatched_at'],
    mapRow: (r) => [
      r.id, r.order_id, r.dispatched_by, r.issued_weight_kg, r.notes ?? '',
      toPgTimestamp(r.dispatched_at),
    ],
  },
  {
    name: 'material_receipts',
    uniqueKeys: ['id'],
    expectedTypes: {
      id: 'text', order_id: 'text', received_by: 'text',
      received_weight_kg: 'double precision', notes: 'text',
      received_at: 'timestamp with time zone',
    },
    columns: ['id', 'order_id', 'received_by', 'received_weight_kg', 'notes', 'received_at'],
    mapRow: (r) => [
      r.id, r.order_id, r.received_by, r.received_weight_kg, r.notes ?? '',
      toPgTimestamp(r.received_at),
    ],
  },
  {
    name: 'material_ledger',
    uniqueKeys: ['id'],
    expectedTypes: {
      id: 'text', order_id: 'text', workshop_id: 'text',
      issued_weight_kg: 'double precision', received_weight_kg: 'double precision',
      finished_weight_kg: 'double precision', scrap_weight_kg: 'double precision',
      usable_offcut_weight_kg: 'double precision', yield_percentage: 'double precision',
      scrap_percentage: 'double precision', offcut_percentage: 'double precision',
      reconciliation_status: 'text', recorded_by: 'text', is_demo: 'boolean',
      created_at: 'timestamp with time zone',
    },
    columns: [
      'id', 'order_id', 'workshop_id', 'issued_weight_kg', 'received_weight_kg',
      'finished_weight_kg', 'scrap_weight_kg', 'usable_offcut_weight_kg',
      'yield_percentage', 'scrap_percentage', 'offcut_percentage',
      'reconciliation_status', 'recorded_by', 'is_demo', 'created_at',
    ],
    mapRow: (r) => [
      r.id, r.order_id, r.workshop_id, r.issued_weight_kg, r.received_weight_kg ?? 0,
      r.finished_weight_kg, r.scrap_weight_kg, r.usable_offcut_weight_kg,
      r.yield_percentage, r.scrap_percentage, r.offcut_percentage,
      r.reconciliation_status ?? 'reconciled', r.recorded_by, toBool(r.is_demo),
      toPgTimestamp(r.created_at),
    ],
  },
  {
    name: 'proof_of_delivery',
    uniqueKeys: ['id'],
    expectedTypes: {
      id: 'text', order_id: 'text', submitted_by: 'text', stage_type: 'text',
      photo_path: 'text', file_name: 'text', notes: 'text', approval_status: 'text',
      rejection_remarks: 'text', reviewed_by: 'text',
      reviewed_at: 'timestamp with time zone', is_demo: 'boolean',
      created_at: 'timestamp with time zone',
    },
    columns: [
      'id', 'order_id', 'submitted_by', 'stage_type', 'photo_path', 'file_name',
      'notes', 'approval_status', 'rejection_remarks', 'reviewed_by', 'reviewed_at',
      'is_demo', 'created_at',
    ],
    mapRow: (r) => [
      r.id, r.order_id, r.submitted_by, r.stage_type, r.photo_path, r.file_name,
      r.notes ?? '', r.approval_status ?? 'pending', r.rejection_remarks ?? '',
      r.reviewed_by ?? null, toPgTimestamp(r.reviewed_at), toBool(r.is_demo),
      toPgTimestamp(r.created_at),
    ],
  },
  {
    name: 'notifications',
    uniqueKeys: ['id'],
    expectedTypes: {
      id: 'text', recipient_id: 'text', order_id: 'text', type: 'text',
      title: 'text', body: 'text', is_read: 'boolean', is_demo: 'boolean',
      created_at: 'timestamp with time zone',
    },
    columns: [
      'id', 'recipient_id', 'order_id', 'type', 'title', 'body',
      'is_read', 'is_demo', 'created_at',
    ],
    mapRow: (r) => [
      r.id, r.recipient_id, r.order_id ?? null, r.type, r.title, r.body,
      toBool(r.is_read), toBool(r.is_demo), toPgTimestamp(r.created_at),
    ],
  },
  {
    name: 'support_tickets',
    uniqueKeys: ['id'],
    expectedTypes: {
      id: 'text', user_id: 'text', category: 'text', message: 'text',
      status: 'text', created_at: 'timestamp with time zone',
    },
    columns: ['id', 'user_id', 'category', 'message', 'status', 'created_at'],
    mapRow: (r) => [
      r.id, r.user_id, r.category, r.message, r.status ?? 'open',
      toPgTimestamp(r.created_at),
    ],
  },
  {
    name: 'schema_migrations',
    uniqueKeys: ['id', 'filename'],
    expectedTypes: {
      id: 'bigint', filename: 'text', applied_at: 'timestamp with time zone',
    },
    columns: ['id', 'filename', 'applied_at'],
    mapRow: (r) => [r.id, r.filename, toPgTimestamp(r.applied_at)],
  },
];

const FK_CHECKS = [
  ['supplier_profiles', 'user_id', 'users', 'id', false],
  ['workshop_profiles', 'user_id', 'users', 'id', false],
  ['work_orders', 'supplier_id', 'users', 'id', false],
  ['work_orders', 'workshop_id', 'users', 'id', true],
  ['order_blueprints', 'order_id', 'work_orders', 'id', false],
  ['order_blueprints', 'uploaded_by', 'users', 'id', false],
  ['order_status_history', 'order_id', 'work_orders', 'id', false],
  ['order_status_history', 'changed_by', 'users', 'id', false],
  ['material_dispatches', 'order_id', 'work_orders', 'id', false],
  ['material_dispatches', 'dispatched_by', 'users', 'id', false],
  ['material_receipts', 'order_id', 'work_orders', 'id', false],
  ['material_receipts', 'received_by', 'users', 'id', false],
  ['material_ledger', 'order_id', 'work_orders', 'id', false],
  ['material_ledger', 'workshop_id', 'users', 'id', false],
  ['material_ledger', 'recorded_by', 'users', 'id', false],
  ['proof_of_delivery', 'order_id', 'work_orders', 'id', false],
  ['proof_of_delivery', 'submitted_by', 'users', 'id', false],
  ['proof_of_delivery', 'reviewed_by', 'users', 'id', true],
  ['notifications', 'recipient_id', 'users', 'id', false],
  ['notifications', 'order_id', 'work_orders', 'id', true],
  ['support_tickets', 'user_id', 'users', 'id', false],
];

async function verifyTargetSchema(pg) {
  const { rows } = await pg.query(`
    SELECT table_name, column_name, data_type
    FROM information_schema.columns
    WHERE table_schema = 'public'
  `);
  const schemaMap = new Map();
  for (const r of rows) {
    if (!schemaMap.has(r.table_name)) schemaMap.set(r.table_name, new Map());
    schemaMap.get(r.table_name).set(r.column_name, r.data_type);
  }

  const errors = [];
  for (const t of TABLES_IN_ORDER) {
    const cols = schemaMap.get(t.name);
    if (!cols) {
      errors.push(`Missing target table: ${t.name}`);
      continue;
    }
    for (const [col, expectedType] of Object.entries(t.expectedTypes)) {
      const actualType = cols.get(col);
      if (!actualType) {
        errors.push(`Missing column: ${t.name}.${col}`);
      } else if (actualType !== expectedType) {
        errors.push(`Type mismatch on ${t.name}.${col}: expected "${expectedType}", got "${actualType}"`);
      }
    }
  }
  if (errors.length > 0) {
    throw new Error(`Target schema verification failed:\n  - ${errors.join('\n  - ')}`);
  }
}

async function preflightExistingAndConflicts(pg, sqlite) {
  console.log('Pre-migration check (existing Supabase rows & conflicts):');
  const conflicts = [];

  for (const t of TABLES_IN_ORDER) {
    const existingRes = await pg.query(`SELECT COUNT(*)::int AS c FROM ${t.name}`);
    const existingCount = existingRes.rows[0].c;
    const sqliteRows = sqlite.prepare(`SELECT * FROM ${t.name}`).all();
    console.log(`  ${t.name}: existing=${existingCount}, to_import=${sqliteRows.length}`);

    if (existingCount > 0 && sqliteRows.length > 0) {
      for (const keyCol of t.uniqueKeys) {
        const values = sqliteRows.map((r) => r[keyCol]).filter((v) => v !== null && v !== undefined);
        if (values.length === 0) continue;
        const dupRes = await pg.query(
          `SELECT ${keyCol} AS val FROM ${t.name} WHERE ${keyCol} = ANY($1)`,
          [values]
        );
        for (const d of dupRes.rows) {
          conflicts.push(`${t.name}.${keyCol} = ${d.val}`);
        }
      }
    }
  }

  if (conflicts.length > 0) {
    throw new Error(
      `Conflicting IDs or unique keys detected in Supabase (aborting without changes):\n  - ${conflicts.join('\n  - ')}`
    );
  }
}

async function verifyPostMigration(pg, sqlite) {
  let hasError = false;
  console.log('\nPost-migration row count verification:');
  for (const t of TABLES_IN_ORDER) {
    const sqliteCount = sqlite.prepare(`SELECT COUNT(*) AS c FROM ${t.name}`).get().c;
    const pgCount = (await pg.query(`SELECT COUNT(*)::int AS c FROM ${t.name}`)).rows[0].c;
    const ok = pgCount >= sqliteCount && sqliteCount === pgCount;
    if (!ok) hasError = true;
    console.log(`  ${t.name}: SQLite=${sqliteCount}, Supabase=${pgCount} [${ok ? 'OK' : 'MISMATCH'}]`);
  }

  console.log('\nForeign-key integrity verification:');
  for (const [child, fkCol, parent, pkCol, nullable] of FK_CHECKS) {
    const nullClause = nullable ? `c.${fkCol} IS NOT NULL AND ` : '';
    const { rows } = await pg.query(`
      SELECT COUNT(*)::int AS orphans
      FROM ${child} c
      LEFT JOIN ${parent} p ON p.${pkCol} = c.${fkCol}
      WHERE ${nullClause}p.${pkCol} IS NULL
    `);
    const orphans = rows[0].orphans;
    if (orphans > 0) {
      hasError = true;
      console.error(`  FAIL: ${child}.${fkCol} -> ${parent}.${pkCol} has ${orphans} orphan(s)`);
    }
  }
  if (!hasError) {
    console.log('  All 21 foreign-key relationships verified: 0 orphans.');
  } else {
    process.exitCode = 1;
  }
}

async function run() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL is not configured in backend/.env');
    process.exit(1);
  }

  const sqlite = new DatabaseSync(SQLITE_PATH, { readOnly: true });
  const pg = new Client({
    connectionString: databaseUrl,
    ssl: { rejectUnauthorized: false },
  });

  await pg.connect();
  try {
    await pg.query("SET TIME ZONE 'UTC';");
    await verifyTargetSchema(pg);
    await preflightExistingAndConflicts(pg, sqlite);

    await pg.query('BEGIN;');
    for (const table of TABLES_IN_ORDER) {
      const rows = sqlite.prepare(`SELECT * FROM ${table.name}`).all();
      const placeholders = table.columns
        .map((col, idx) => `$${idx + 1}${table.casts?.[col] || ''}`)
        .join(', ');
      const sql = `
        INSERT INTO ${table.name} (${table.columns.join(', ')})
        VALUES (${placeholders})
      `;
      for (const row of rows) {
        await pg.query(sql, table.mapRow(row));
      }
    }

    await pg.query(`
      SELECT setval(
        pg_get_serial_sequence('schema_migrations', 'id'),
        COALESCE((SELECT MAX(id) FROM schema_migrations), 1),
        true
      );
    `);
    await pg.query('COMMIT;');
    console.log('\nMigration committed successfully.');

    await verifyPostMigration(pg, sqlite);
  } catch (err) {
    try {
      await pg.query('ROLLBACK;');
    } catch {
      // ignore rollback error
    }
    console.error('Migration aborted/rolled back:', err.message);
    process.exitCode = 1;
  } finally {
    sqlite.close();
    await pg.end();
  }
}

run();
