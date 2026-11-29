-- SubSetu Operations Core — Initial Normalized Schema (SQLite / PostgreSQL-compatible design)

CREATE TABLE IF NOT EXISTS schema_migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT NOT NULL UNIQUE,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('supplier', 'workshop')),
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  is_verified INTEGER NOT NULL DEFAULT 1,
  is_demo INTEGER NOT NULL DEFAULT 0,
  reset_code TEXT,
  reset_code_expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS supplier_profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  company_name TEXT NOT NULL,
  gst_number TEXT NOT NULL DEFAULT '',
  business_address TEXT NOT NULL DEFAULT '',
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS workshop_profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  workshop_name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  machine_capabilities TEXT NOT NULL DEFAULT '[]', -- JSON array of tags e.g. ["CNC","Lathe"]
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS work_orders (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  supplier_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  workshop_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  client_company TEXT NOT NULL,
  material_type TEXT NOT NULL,
  material_grade TEXT NOT NULL,
  shape TEXT NOT NULL DEFAULT 'Round',
  length_mm REAL NOT NULL CHECK (length_mm > 0),
  width_mm REAL NOT NULL DEFAULT 0 CHECK (width_mm >= 0),
  diameter_mm REAL NOT NULL DEFAULT 0 CHECK (diameter_mm >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  completed_quantity INTEGER NOT NULL DEFAULT 0 CHECK (completed_quantity >= 0),
  tolerance TEXT NOT NULL DEFAULT '±0.05 mm',
  heat_treatment TEXT NOT NULL DEFAULT 'Required',
  machining_specs TEXT NOT NULL DEFAULT '',
  blueprint_path TEXT,
  agreed_rate REAL NOT NULL DEFAULT 0 CHECK (agreed_rate >= 0),
  acceptance_status TEXT NOT NULL DEFAULT 'pending' CHECK (acceptance_status IN ('pending', 'accepted', 'rejected')),
  production_status TEXT NOT NULL DEFAULT 'material_dispatched' CHECK (
    production_status IN (
      'material_dispatched',
      'material_received',
      'cutting_in_progress',
      'ready_for_quality_assembly'
    )
  ),
  order_date TEXT NOT NULL DEFAULT (datetime('now')),
  expected_completion_date TEXT,
  completed_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_work_orders_supplier ON work_orders(supplier_id);
CREATE INDEX IF NOT EXISTS idx_work_orders_workshop ON work_orders(workshop_id);
CREATE INDEX IF NOT EXISTS idx_work_orders_status ON work_orders(production_status);

CREATE TABLE IF NOT EXISTS order_blueprints (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/pdf',
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_status_history (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  changed_by TEXT NOT NULL REFERENCES users(id),
  remarks TEXT NOT NULL DEFAULT '',
  changed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_status_history_order ON order_status_history(order_id);

CREATE TABLE IF NOT EXISTS material_dispatches (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  dispatched_by TEXT NOT NULL REFERENCES users(id),
  issued_weight_kg REAL NOT NULL CHECK (issued_weight_kg > 0),
  notes TEXT NOT NULL DEFAULT '',
  dispatched_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS material_receipts (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  received_by TEXT NOT NULL REFERENCES users(id),
  received_weight_kg REAL NOT NULL CHECK (received_weight_kg >= 0),
  notes TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS material_ledger (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  workshop_id TEXT NOT NULL REFERENCES users(id),
  issued_weight_kg REAL NOT NULL CHECK (issued_weight_kg >= 0),
  received_weight_kg REAL NOT NULL DEFAULT 0 CHECK (received_weight_kg >= 0),
  finished_weight_kg REAL NOT NULL CHECK (finished_weight_kg >= 0),
  scrap_weight_kg REAL NOT NULL CHECK (scrap_weight_kg >= 0),
  usable_offcut_weight_kg REAL NOT NULL CHECK (usable_offcut_weight_kg >= 0),
  yield_percentage REAL NOT NULL CHECK (yield_percentage >= 0 AND yield_percentage <= 100),
  scrap_percentage REAL NOT NULL CHECK (scrap_percentage >= 0 AND scrap_percentage <= 100),
  offcut_percentage REAL NOT NULL CHECK (offcut_percentage >= 0 AND offcut_percentage <= 100),
  reconciliation_status TEXT NOT NULL DEFAULT 'reconciled' CHECK (reconciliation_status IN ('pending', 'reconciled', 'variance')),
  recorded_by TEXT NOT NULL REFERENCES users(id),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS proof_of_delivery (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  submitted_by TEXT NOT NULL REFERENCES users(id),
  stage_type TEXT NOT NULL CHECK (stage_type IN ('raw_material_arrival', 'finished_part')),
  photo_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  rejection_remarks TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_pod_order ON proof_of_delivery(order_id);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id TEXT REFERENCES work_orders(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id, is_read);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'resolved')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
