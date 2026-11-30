# SubSetu Backend — Deployment & Database Operations Guide

## 1. Supported Database Drivers

The SubSetu Express backend supports two database drivers controlled by `DB_DRIVER`:

| Mode | `DB_DRIVER` | Startup Behavior |
|------|-------------|------------------|
| **SQLite (Default)** | `sqlite` (or unset) | Opens local SQLite DB (`DB_PATH`), runs SQLite migrations (`src/db/migrate.js`), and runs idempotent demo seed (`src/seed/seed.js`). |
| **Supabase PostgreSQL** | `postgres` | Verifies PostgreSQL connectivity & strict TLS (`verifyPgConnection()`) before listening. **Skips** SQLite DB creation, SQLite migrations, and demo seeding. |

Both drivers support graceful shutdown on `SIGINT` and `SIGTERM` (stops accepting new HTTP connections with a 10-second timeout, then closes SQLite or ends the `pg.Pool`).

---

## 2. Required Environment Variables

### Production PostgreSQL (`backend/.env`)

```dotenv
PORT=4000
JWT_SECRET=<strong-random-secret>
DB_DRIVER=postgres
DATABASE_URL=postgresql://postgres.<project-ref>:<password>@<pooler-host>:6543/postgres
SUPABASE_CA_CERT_PATH=./certs/prod-ca-2021.crt
UPLOAD_DIR=./uploads
```

> **Important:**
> - **Do NOT set `DB_SCHEMA`** in production. Leaving `DB_SCHEMA` unset ensures queries target the default `public` schema directly via `pg.Pool`.
> - `DB_SCHEMA=subsetu_test` is strictly for isolated integration testing and is enforced by an allowlist in `backend/src/db/database.js`.
> - Never commit `.env`, `.env.test`, `backend/certs/`, or database credentials.

### Development SQLite (Default)

```dotenv
PORT=4000
JWT_SECRET=<dev-secret>
# DB_DRIVER defaults to sqlite when unset
DB_PATH=./data/subsetu.db
UPLOAD_DIR=./uploads
```

---

## 3. Secure TLS Certificate Setup

PostgreSQL connections enforce strict TLS verification (`rejectUnauthorized: true`).

1. Obtain the Supabase Root CA certificate (`prod-ca-2021.crt`) from the Supabase Dashboard (**Project Settings → Database → SSL Configuration**).
2. Place it securely on the host (e.g., `backend/certs/prod-ca-2021.crt`, or a mounted secret path such as `/etc/ssl/certs/supabase-prod-ca-2021.crt`).
3. Set `SUPABASE_CA_CERT_PATH` to the certificate path:
   - Relative paths are resolved from the `backend/` root directory (regardless of the working directory used to launch `node`).
   - If `SUPABASE_CA_CERT_PATH` is unset, the backend falls back to `backend/certs/prod-ca-2021.crt`.
4. Startup fails immediately if the certificate file is missing or invalid.

---

## 4. Startup Commands

From `backend/`:

- **SQLite mode (default):**
  ```bash
  npm start
  ```
- **PostgreSQL mode:**
  ```bash
  DB_DRIVER=postgres npm start
  ```

---

## 5. Test Execution Commands

From `backend/`:

- **SQLite regression + PG mock tests + Startup/TLS unit tests:**
  ```bash
  node --test tests/api.test.js tests/batch_a_pg.test.js tests/batch_b_pg.test.js tests/batch_c_pg.test.js tests/startup_tls.test.js
  ```
- **Real Supabase PostgreSQL integration tests** (requires `backend/.env.test` with `DB_DRIVER=postgres` and `DB_SCHEMA=subsetu_test`):
  ```bash
  node --test tests/pg_integration.test.js
  ```

---

## 6. Deployment Prerequisites & Backup Requirements

Before cutting over production traffic to Supabase PostgreSQL:

1. **Database Backup:** Take a fresh Supabase point-in-time / `pg_dump` backup of `public` and preserve a copy of `backend/data/subsetu.db`.
2. **Schema & Data Verification:** Confirm `public` contains all 13 tables, indexes, constraints, and expected records.
3. **Restricted DB Role (Recommended):** While `subsetu_test` uses transaction-local `search_path` isolation, running application traffic under a least-privilege PostgreSQL role (instead of `postgres` superuser) provides stronger schema and privilege boundaries.
4. **TLS Certificate:** Confirm `SUPABASE_CA_CERT_PATH` (or `backend/certs/prod-ca-2021.crt`) is readable by the Node.js process user.
5. **Upload Storage:** Ensure `UPLOAD_DIR` points to persistent disk storage.

---

## 7. Production Cutover Checklist

- [ ] Backup Supabase `public` schema and `backend/data/subsetu.db`.
- [ ] Verify `backend/certs/prod-ca-2021.crt` (or `SUPABASE_CA_CERT_PATH`) is present on the server.
- [ ] Set `DB_DRIVER=postgres` and `DATABASE_URL` in `backend/.env` (ensure `DB_SCHEMA` is **not** set).
- [ ] Run `node --check src/server.js` and `node --check src/db/database.js`.
- [ ] Start backend and confirm log shows `SubSetu Backend listening on ... (driver=postgres)`.
- [ ] Verify `/api/health`, login, order listing, and upload endpoints against production.

---

## 8. Rollback Procedure

If any issue occurs after cutover:

1. Stop the backend process (`SIGTERM` / `SIGINT` for graceful shutdown).
2. Set `DB_DRIVER=sqlite` (or remove `DB_DRIVER`) in `backend/.env`.
3. Restart the backend (`npm start`).
4. Confirm startup log shows `(driver=sqlite)` and `/api/health` returns `200 OK`.
