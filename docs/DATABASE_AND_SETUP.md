# SubSetu Database & Local Setup Guide

## 1. Persistent Database Choice
PostgreSQL is not installed on the local development machine, so the backend uses **SQLite (`node:sqlite` built into Node.js v22)** stored persistently at `backend/data/subsetu.db` with `PRAGMA foreign_keys = ON` and WAL journaling enabled.

- **Schema Parity for Future Supabase/PostgreSQL Migration:** All 13 tables in `backend/src/db/migrations/001_initial_schema.sql` use UUID primary keys, explicit foreign keys, `CHECK` constraints, indexes, and ISO timestamps, matching the planned PostgreSQL/Supabase schema so future migration requires only swapping the DB adapter.

## 2. Tables
1. `schema_migrations`
2. `users`
3. `supplier_profiles`
4. `workshop_profiles`
5. `work_orders`
6. `order_blueprints`
7. `order_status_history`
8. `material_dispatches`
9. `material_receipts`
10. `material_ledger`
11. `proof_of_delivery`
12. `notifications`
13. `support_tickets`

## 3. Local Setup & Running

### Start the Backend
```bash
cd backend
npm install
npm run migrate
npm run seed
npm start
```
The server listens on `http://localhost:4000` by default.

### Run Backend Tests
```bash
cd backend
npm test
```

### Run the Flutter App
```bash
flutter pub get
flutter run --dart-define=API_BASE_URL=http://localhost:4000/api
```

### Run Flutter Tests
```bash
flutter analyze
flutter test
```

## 4. Demo Accounts (Seeded Idempotently with `is_demo = 1`)
Password for all demo accounts: `Demo@123`

**Suppliers:**
- `supplier1@subsetu.demo` — Bharat Auto Gears Ltd (`Aarav Mehta`)
- `supplier2@subsetu.demo` — Shakti Drivetrain Systems Pvt Ltd (`Priya Deshmukh`)

**Workshops:**
- `workshop1@subsetu.demo` — Excel Machinery Pvt.Ltd (`Dhruv Patel`) — `CNC, Lathe, Laser`
- `workshop2@subsetu.demo` — Precision CNC Works (`Ramesh Solanki`) — `CNC, Fabrication`
- `workshop3@subsetu.demo` — Apex Lathe Hub (`Kiran Joshi`) — `Lathe, Manual Milling`
- `workshop4@subsetu.demo` — Prime Auto Cutters (`Vikram Jadeja`) — `Laser, CNC, Lathe`
- `workshop5@subsetu.demo` — Navrang Fabrication & Milling (`Suresh Parmar`) — `Fabrication, Manual Milling`
