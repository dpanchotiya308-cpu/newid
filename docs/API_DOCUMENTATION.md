# SubSetu REST API Documentation

Base URL: `http://localhost:4000/api` (configurable via `--dart-define=API_BASE_URL=...`)  
Authentication: Bearer JWT (`Authorization: Bearer <token>`)

## 1. Health
- `GET /api/health` — Returns `{ status: "ok", service: "subsetu-backend" }`.

## 2. Authentication & Profiles (`/api/auth`)
- `POST /api/auth/register` — Register `supplier` or `workshop` with profile details & machine capabilities.
- `POST /api/auth/login` — Authenticate with `email`, `password`, and optional `role`. Returns `{ token, user }`.
- `POST /api/auth/logout` — Protected. Ends session.
- `GET /api/auth/me` — Protected. Returns current user + role profile.
- `PUT /api/auth/profile` — Protected. Updates user & supplier/workshop profile fields.
- `POST /api/auth/forgot-password` — Generates 4-digit OTP code.
- `POST /api/auth/verify-otp` — Verifies OTP code.
- `POST /api/auth/reset-password` — Resets password using OTP.
- `POST /api/auth/change-password` — Protected. Updates password after verifying current password.
- `GET /api/auth/workshops` — Protected. Lists registered workshops & machine capabilities.

## 3. Work Orders (`/api/orders`)
- `GET /api/orders?status=&search=&sort=newest|oldest|status` — Protected. Scoped to owning supplier or assigned workshop.
- `GET /api/orders/:id` — Protected. Full order details + status history, blueprints, PoDs, and material ledger.
- `POST /api/orders` — Supplier only. Create work order.
- `PUT /api/orders/:id` — Supplier only. Edit work order & assign workshop.
- `DELETE /api/orders/:id` — Supplier only. Delete work order.
- `POST /api/orders/:id/blueprint` — Supplier only (`multipart/form-data` field `file`). Uploads CAD/PDF blueprint to `/uploads/blueprints/`.
- `POST /api/orders/:id/accept` — Workshop only. Accepts assigned work order.
- `POST /api/orders/:id/reject` — Workshop only. Rejects assigned work order with optional `remarks`.

## 4. Production Tracking & Material Dispatch (`/api/production`)
- `GET /api/production/:orderId/history` — Protected. Returns chronological status history.
- `POST /api/production/:orderId/dispatch` — Supplier only. Logs raw material dispatch weight (`issuedWeightKg`).
- `POST /api/production/:orderId/receipt` — Workshop only. Logs received weight (`receivedWeightKg`).
- `PATCH /api/production/:orderId/status` — Workshop only. Updates 4-stage status (`material_dispatched`, `material_received`, `cutting_in_progress`, `ready_for_quality_assembly`), records history, and notifies supplier.

## 5. Proof of Delivery (`/api/pod`)
- `GET /api/pod/:orderId` — Protected. Lists PoD submissions for an order.
- `POST /api/pod/:orderId` — Workshop only (`multipart/form-data` `file`, `stageType`: `raw_material_arrival` | `finished_part`, `notes`).
- `POST /api/pod/:podId/approve` — Supplier only. Approves PoD and notifies workshop.
- `POST /api/pod/:podId/reject` — Supplier only. Rejects PoD with required `remarks`.

## 6. Material & Scrap Ledger (`/api/ledger`)
- `GET /api/ledger` — Protected. Returns ledger records and summary totals.
- `POST /api/ledger/:orderId` — Workshop only. Validates non-negative weights and `scrap + offcut <= issued`, auto-calculates `finished_weight_kg`, `yield_percentage`, `scrap_percentage`, `offcut_percentage`, and `reconciliation_status`.

## 7. Financials (`/api/financials`)
- `GET /api/financials/summary` — Protected. Computes `totalMachiningFee`, `completedJobAmount`, `pendingPayout`, and `workshopEarnings` from actual order rates & quantities.

## 8. Vendor Reliability (`/api/reliability`)
- `GET /api/reliability/workshops` — Protected. Returns reliability scorecards for all workshops computed from completed orders, on-time delivery %, scrap %, and PoD approval rate.
- `GET /api/reliability/workshops/:workshopId` — Protected. Returns scorecard for a specific workshop.

## 9. Notifications (`/api/notifications`) & Support (`/api/support`)
- `GET /api/notifications` — Protected. Returns user-specific notifications and `unreadCount`.
- `PATCH /api/notifications/:id/read` — Protected. Marks one notification read.
- `POST /api/notifications/mark-all-read` — Protected. Marks all notifications read.
- `GET /api/support` / `POST /api/support` — Protected. Lists or submits support tickets.
