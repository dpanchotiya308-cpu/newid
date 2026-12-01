// backend/tests/pg_integration.test.js
// Real PostgreSQL integration test suite against Supabase `subsetu_test` schema.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const dotenv = require('dotenv');
const bcrypt = require('bcryptjs');

// Load .env.test BEFORE importing any application modules
const envTestPath = path.resolve(__dirname, '../.env.test');
if (!fs.existsSync(envTestPath)) {
  throw new Error('Fail-closed: backend/.env.test is missing');
}
dotenv.config({ path: envTestPath, override: true });

if (process.env.DB_DRIVER !== 'postgres') {
  throw new Error(`Fail-closed: DB_DRIVER must be 'postgres', got '${process.env.DB_DRIVER}'`);
}
if (process.env.DB_SCHEMA !== 'subsetu_test') {
  throw new Error(`Fail-closed: DB_SCHEMA must be 'subsetu_test', got '${process.env.DB_SCHEMA}'`);
}
if (!process.env.DATABASE_URL) {
  throw new Error('Fail-closed: DATABASE_URL is missing');
}

const tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subsetu-pg-test-uploads-'));
process.env.UPLOAD_DIR = tempUploadDir;

const {
  getPgPool,
  query,
  withTransaction,
  verifyTestSchema,
  closePgPool,
} = require('../src/db/database');
const { createApp } = require('../src/app');

let server;
let baseUrl;

const FIXTURE_IDS = {
  supplierUser: 'test-user-sup-1',
  workshopUser: 'test-user-wrk-1',
  supplierProfile: 'test-sup-prof-1',
  workshopProfile: 'test-wrk-prof-1',
  seedOrder: 'test-order-seed-1',
};

async function cleanupTestData() {
  // Delete only test-created records inside subsetu_test (FK-safe order)
  await withTransaction(async (client) => {
    await client.query(
      "DELETE FROM notifications WHERE recipient_id LIKE 'test-%' OR order_id LIKE 'test-%' OR recipient_id IN (SELECT id FROM users WHERE email LIKE '%@subsetu.test')"
    );
    await client.query(
      "DELETE FROM support_tickets WHERE user_id LIKE 'test-%' OR user_id IN (SELECT id FROM users WHERE email LIKE '%@subsetu.test')"
    );
    await client.query(
      "DELETE FROM proof_of_delivery WHERE id LIKE 'test-%' OR order_id LIKE 'test-%' OR order_id IN (SELECT id FROM work_orders WHERE supplier_id LIKE 'test-%' OR supplier_id IN (SELECT id FROM users WHERE email LIKE '%@subsetu.test'))"
    );
    await client.query(
      "DELETE FROM material_ledger WHERE id LIKE 'test-%' OR order_id LIKE 'test-%' OR order_id IN (SELECT id FROM work_orders WHERE supplier_id LIKE 'test-%' OR supplier_id IN (SELECT id FROM users WHERE email LIKE '%@subsetu.test'))"
    );
    await client.query(
      "DELETE FROM material_receipts WHERE id LIKE 'test-%' OR order_id LIKE 'test-%' OR order_id IN (SELECT id FROM work_orders WHERE supplier_id LIKE 'test-%' OR supplier_id IN (SELECT id FROM users WHERE email LIKE '%@subsetu.test'))"
    );
    await client.query(
      "DELETE FROM material_dispatches WHERE id LIKE 'test-%' OR order_id LIKE 'test-%' OR order_id IN (SELECT id FROM work_orders WHERE supplier_id LIKE 'test-%' OR supplier_id IN (SELECT id FROM users WHERE email LIKE '%@subsetu.test'))"
    );
    await client.query(
      "DELETE FROM order_status_history WHERE id LIKE 'test-%' OR order_id LIKE 'test-%' OR order_id IN (SELECT id FROM work_orders WHERE supplier_id LIKE 'test-%' OR supplier_id IN (SELECT id FROM users WHERE email LIKE '%@subsetu.test'))"
    );
    await client.query(
      "DELETE FROM order_blueprints WHERE id LIKE 'test-%' OR order_id LIKE 'test-%' OR order_id IN (SELECT id FROM work_orders WHERE supplier_id LIKE 'test-%' OR supplier_id IN (SELECT id FROM users WHERE email LIKE '%@subsetu.test'))"
    );
    await client.query(
      "DELETE FROM work_orders WHERE id LIKE 'test-%' OR supplier_id LIKE 'test-%' OR supplier_id IN (SELECT id FROM users WHERE email LIKE '%@subsetu.test')"
    );
    await client.query(
      "DELETE FROM supplier_profiles WHERE id LIKE 'test-%' OR user_id IN (SELECT id FROM users WHERE email LIKE '%@subsetu.test')"
    );
    await client.query(
      "DELETE FROM workshop_profiles WHERE id LIKE 'test-%' OR user_id IN (SELECT id FROM users WHERE email LIKE '%@subsetu.test')"
    );
    await client.query("DELETE FROM users WHERE id LIKE 'test-%' OR email LIKE '%@subsetu.test'");
  });
}

async function seedSyntheticFixtures() {
  const passwordHash = bcrypt.hashSync('TestPass123!', 10);
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO users (id, email, password_hash, role, full_name, phone, is_verified, is_demo)
       VALUES ($1, $2, $3, 'supplier', 'Synthetic Supplier', '+91-9000000001', TRUE, FALSE)`,
      [FIXTURE_IDS.supplierUser, 'fixture-supplier@subsetu.test', passwordHash]
    );
    await client.query(
      `INSERT INTO supplier_profiles (id, user_id, company_name, gst_number, business_address, is_demo)
       VALUES ($1, $2, 'Synthetic Forge Pvt Ltd', '24TEST0001A1Z5', 'Test Industrial Estate', FALSE)`,
      [FIXTURE_IDS.supplierProfile, FIXTURE_IDS.supplierUser]
    );

    await client.query(
      `INSERT INTO users (id, email, password_hash, role, full_name, phone, is_verified, is_demo)
       VALUES ($1, $2, $3, 'workshop', 'Synthetic Workshop Owner', '+91-9000000002', TRUE, FALSE)`,
      [FIXTURE_IDS.workshopUser, 'fixture-workshop@subsetu.test', passwordHash]
    );
    await client.query(
      `INSERT INTO workshop_profiles (id, user_id, workshop_name, owner_name, address, machine_capabilities, is_demo)
       VALUES ($1, $2, 'Synthetic CNC Works', 'Synthetic Owner', 'Plot 99, Test GIDC', $3::jsonb, FALSE)`,
      [
        FIXTURE_IDS.workshopProfile,
        FIXTURE_IDS.workshopUser,
        JSON.stringify(['CNC Turning', 'VMC 4-Axis']),
      ]
    );

    await client.query(
      `INSERT INTO work_orders (
        id, order_number, supplier_id, workshop_id, client_company, material_type, material_grade,
        shape, length_mm, width_mm, diameter_mm, quantity, agreed_rate, acceptance_status, production_status, is_demo
      ) VALUES (
        $1, 'TEST-ORD-0001', $2, $3, 'Synthetic Forge Pvt Ltd', 'Alloy Steel', 'EN-24',
        'Round', 120.5, 0, 35.0, 20, 250.0, 'pending', 'material_dispatched', FALSE
      )`,
      [FIXTURE_IDS.seedOrder, FIXTURE_IDS.supplierUser, FIXTURE_IDS.workshopUser]
    );
  });
}

async function api(urlPath, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

before(async () => {
  const pool = getPgPool();
  assert.equal(pool.options.ssl?.rejectUnauthorized, true, 'TLS rejectUnauthorized must be true');

  const dbCheck = await pool.query('SELECT current_database() AS db');
  assert.equal(dbCheck.rows[0].db, 'postgres', 'Unexpected database name');

  const verified = await verifyTestSchema();
  assert.equal(verified, true);

  await cleanupTestData();
  await seedSyntheticFixtures();

  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  try {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await cleanupTestData();
    await closePgPool();
  } finally {
    fs.rmSync(tempUploadDir, { recursive: true, force: true });
  }
});

describe('SubSetu Real PostgreSQL Integration Suite (subsetu_test)', () => {
  let regSupplierToken;
  let regWorkshopToken;
  let regWorkshopId;
  let createdOrderId;
  let createdPodId;

  it('A. Database layer: TLS, transaction-local schema isolation, commit/rollback, and pool release', async () => {
    const schemaRes = await query(
      'SELECT current_schema() AS cur, current_schemas(false) AS schemas'
    );
    assert.equal(schemaRes.rows[0].cur, 'subsetu_test');
    assert.equal(schemaRes.rows[0].schemas.includes('public'), false);

    // Rollback test inside withTransaction
    await assert.rejects(
      () =>
        withTransaction(async (client) => {
          await client.query(
            `INSERT INTO support_tickets (id, user_id, category, message)
             VALUES ('test-ticket-rollback', $1, 'billing', 'Should roll back')`,
            [FIXTURE_IDS.supplierUser]
          );
          throw new Error('Intentional rollback test');
        }),
      /Intentional rollback test/
    );

    const rbCheck = await query(
      "SELECT COUNT(*)::int AS cnt FROM support_tickets WHERE id = 'test-ticket-rollback'"
    );
    assert.equal(rbCheck.rows[0].cnt, 0);

    // Error query should still release client
    await assert.rejects(() => query('SELECT * FROM nonexistent_table_xyz'));
    const pool = getPgPool();
    assert.equal(pool.waitingCount, 0);
  });

  it('B. Authentication: registration, login (valid & invalid), JWT, /me, and RBAC', async () => {
    const supReg = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'pg-reg-supplier@subsetu.test',
        password: 'Password123',
        role: 'supplier',
        fullName: 'PG Test Supplier',
        companyName: 'PG Auto Corp',
        gstNumber: '24PG0001F1Z5',
      },
    });
    assert.equal(supReg.status, 201);
    assert.ok(supReg.data.token);
    regSupplierToken = supReg.data.token;

    const wrkReg = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'pg-reg-workshop@subsetu.test',
        password: 'Password123',
        role: 'workshop',
        ownerName: 'PG Workshop Owner',
        workshopName: 'PG CNC Works',
        machineCapabilities: ['CNC', 'Grinding'],
      },
    });
    assert.equal(wrkReg.status, 201);
    regWorkshopToken = wrkReg.data.token;
    regWorkshopId = wrkReg.data.user.id;
    assert.deepEqual(wrkReg.data.user.workshopProfile.machine_capabilities, ['CNC', 'Grinding']);

    // Logout newly registered Business (workshop) account, then log back in with same credentials
    const wrkLogout = await api('/api/auth/logout', { method: 'POST', token: regWorkshopToken });
    assert.equal(wrkLogout.status, 200);

    const wrkLoginSame = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'pg-reg-workshop@subsetu.test', password: 'Password123', role: 'workshop' },
    });
    assert.equal(wrkLoginSame.status, 200);
    assert.ok(wrkLoginSame.data.token);
    assert.equal(wrkLoginSame.data.user.role, 'workshop');

    // Mixed-case email login for newly registered Business account
    const wrkLoginMixedCase = await api('/api/auth/login', {
      method: 'POST',
      body: { email: '  PG-Reg-Workshop@SubSetu.TEST ', password: 'Password123', role: 'workshop' },
    });
    assert.equal(wrkLoginMixedCase.status, 200);
    assert.equal(wrkLoginMixedCase.data.user.id, regWorkshopId);

    // Wrong password for newly registered Business account
    const wrkLoginBad = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'pg-reg-workshop@subsetu.test', password: 'WrongPassword123', role: 'workshop' },
    });
    assert.equal(wrkLoginBad.status, 401);

    // Login valid (supplier)
    const loginOk = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'fixture-supplier@subsetu.test', password: 'TestPass123!' },
    });
    assert.equal(loginOk.status, 200);
    assert.ok(loginOk.data.token);

    // Login invalid
    const loginBad = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'fixture-supplier@subsetu.test', password: 'WrongPassword' },
    });
    assert.equal(loginBad.status, 401);

    // /me
    const meRes = await api('/api/auth/me', { token: regWorkshopToken });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.role, 'workshop');

    // RBAC: workshop cannot create order
    const rbacRes = await api('/api/orders', {
      method: 'POST',
      token: regWorkshopToken,
      body: { clientCompany: 'Blocked', materialGrade: 'EN-8', lengthMm: 50, quantity: 5 },
    });
    assert.equal(rbacRes.status, 403);
  });

  it('C. Orders: create, retrieve, blueprint upload, accept, and permission checks', async () => {
    const createRes = await api('/api/orders', {
      method: 'POST',
      token: regSupplierToken,
      body: {
        workshopId: regWorkshopId,
        clientCompany: 'PG Auto Corp',
        materialType: 'Alloy Steel',
        materialGrade: 'EN-24',
        shape: 'Round',
        lengthMm: 100,
        widthMm: 25,
        quantity: 40,
        agreedRate: 150,
      },
    });
    assert.equal(createRes.status, 201);
    createdOrderId = createRes.data.order.id;

    const listRes = await api('/api/orders', { token: regSupplierToken });
    assert.equal(listRes.status, 200);
    assert.ok(listRes.data.orders.some((o) => o.id === createdOrderId));

    const form = new FormData();
    form.append('file', new Blob(['%PDF-1.4 pg test'], { type: 'application/pdf' }), 'pg-part.pdf');
    const bpRes = await api(`/api/orders/${createdOrderId}/blueprint`, {
      method: 'POST',
      token: regSupplierToken,
      body: form,
    });
    assert.equal(bpRes.status, 201);
    assert.ok(bpRes.data.blueprint.file_path.includes('/uploads/blueprints/'));

    // Unauthorized workshop blueprint upload -> 403
    const badForm = new FormData();
    badForm.append('file', new Blob(['%PDF-1.4 hack'], { type: 'application/pdf' }), 'hack.pdf');
    const badBp = await api(`/api/orders/${createdOrderId}/blueprint`, {
      method: 'POST',
      token: regWorkshopToken,
      body: badForm,
    });
    assert.equal(badBp.status, 403);

    const detailRes = await api(`/api/orders/${createdOrderId}`, { token: regSupplierToken });
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.data.blueprints.length, 1);

    const acceptRes = await api(`/api/orders/${createdOrderId}/accept`, {
      method: 'POST',
      token: regWorkshopToken,
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.data.acceptance_status, 'accepted');
  });

  it('D & E. Production workflow and Proof of Delivery (create, retrieve, RBAC, approve)', async () => {
    const dispRes = await api(`/api/production/${createdOrderId}/dispatch`, {
      method: 'POST',
      token: regSupplierToken,
      body: { issuedWeightKg: 200, notes: 'PG Batch #1' },
    });
    assert.equal(dispRes.status, 201);

    const rcptRes = await api(`/api/production/${createdOrderId}/receipt`, {
      method: 'POST',
      token: regWorkshopToken,
      body: { receivedWeightKg: 200 },
    });
    assert.equal(rcptRes.status, 201);

    const cutRes = await api(`/api/production/${createdOrderId}/status`, {
      method: 'PATCH',
      token: regWorkshopToken,
      body: { stage: 'cutting_in_progress' },
    });
    assert.equal(cutRes.status, 200);

    const podForm = new FormData();
    podForm.append('file', new Blob(['fake-jpg-bytes'], { type: 'image/jpeg' }), 'pg-finished.jpg');
    podForm.append('stageType', 'finished_part');
    const podRes = await api(`/api/pod/${createdOrderId}`, {
      method: 'POST',
      token: regWorkshopToken,
      body: podForm,
    });
    assert.equal(podRes.status, 201);
    createdPodId = podRes.data.pod.id;

    const getPodRes = await api(`/api/pod/${createdOrderId}`, { token: regSupplierToken });
    assert.equal(getPodRes.status, 200);
    assert.equal(getPodRes.data.pods.length, 1);

    // Workshop cannot approve PoD -> 403
    const wrkApprove = await api(`/api/pod/${createdPodId}/approve`, {
      method: 'POST',
      token: regWorkshopToken,
    });
    assert.equal(wrkApprove.status, 403);

    const supApprove = await api(`/api/pod/${createdPodId}/approve`, {
      method: 'POST',
      token: regSupplierToken,
    });
    assert.equal(supApprove.status, 200);
    assert.equal(supApprove.data.approval_status, 'approved');

    const readyRes = await api(`/api/production/${createdOrderId}/status`, {
      method: 'PATCH',
      token: regWorkshopToken,
      body: { stage: 'ready_for_quality_assembly', completedQuantity: 40 },
    });
    assert.equal(readyRes.status, 200);
  });

  it('F, G & H. Ledger, Financials, Notifications, Reliability, and Support', async () => {
    const badLedger = await api(`/api/ledger/${createdOrderId}`, {
      method: 'POST',
      token: regWorkshopToken,
      body: { issuedWeightKg: 200, scrapWeightKg: -5, usableOffcutWeightKg: 10 },
    });
    assert.equal(badLedger.status, 400);

    const goodLedger = await api(`/api/ledger/${createdOrderId}`, {
      method: 'POST',
      token: regWorkshopToken,
      body: { issuedWeightKg: 200, scrapWeightKg: 10, usableOffcutWeightKg: 20 },
    });
    assert.equal(goodLedger.status, 201);
    assert.equal(goodLedger.data.record.finished_weight_kg, 170);
    assert.equal(goodLedger.data.record.yield_percentage, 85);

    const ledgerList = await api('/api/ledger', { token: regSupplierToken });
    assert.equal(ledgerList.status, 200);
    assert.equal(ledgerList.data.records.length, 1);

    const finRes = await api('/api/financials/summary', { token: regWorkshopToken });
    assert.equal(finRes.status, 200);
    assert.equal(finRes.data.summary.workshopEarnings, 6000);

    const notifRes = await api('/api/notifications', { token: regSupplierToken });
    assert.equal(notifRes.status, 200);
    assert.ok(notifRes.data.unreadCount >= 1);

    const markAll = await api('/api/notifications/mark-all-read', {
      method: 'POST',
      token: regSupplierToken,
    });
    assert.equal(markAll.status, 200);

    const notifAfter = await api('/api/notifications', { token: regSupplierToken });
    assert.equal(notifAfter.data.unreadCount, 0);

    const relRes = await api(`/api/reliability/workshops/${regWorkshopId}`, {
      token: regSupplierToken,
    });
    assert.equal(relRes.status, 200);
    assert.equal(relRes.data.scorecard.completedOrders, 1);

    const badSupport = await api('/api/support', {
      method: 'POST',
      token: regSupplierToken,
      body: { category: 'general', message: '' },
    });
    assert.equal(badSupport.status, 400);

    const supTicket = await api('/api/support', {
      method: 'POST',
      token: regSupplierToken,
      body: { category: 'technical', message: 'PG integration test ticket' },
    });
    assert.equal(supTicket.status, 201);

    const listTickets = await api('/api/support', { token: regSupplierToken });
    assert.equal(listTickets.status, 200);
    assert.ok(listTickets.data.tickets.some((t) => t.id === supTicket.data.ticket.id));
  });

  it('J. Order update (PUT /api/orders/:id): authorized update, RBAC, 404, and invalid input', async () => {
    const updateRes = await api(`/api/orders/${createdOrderId}`, {
      method: 'PUT',
      token: regSupplierToken,
      body: { clientCompany: 'PG Updated Corp', quantity: 55, agreedRate: 175 },
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.data.order.client_company, 'PG Updated Corp');
    assert.equal(updateRes.data.order.quantity, 55);
    assert.equal(updateRes.data.order.agreed_rate, 175);

    // Workshop role blocked (403)
    const wrkUpdate = await api(`/api/orders/${createdOrderId}`, {
      method: 'PUT',
      token: regWorkshopToken,
      body: { clientCompany: 'Hack Corp' },
    });
    assert.equal(wrkUpdate.status, 403);

    // Different supplier blocked (403) — fixture supplier does not own createdOrderId
    const otherLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'fixture-supplier@subsetu.test', password: 'TestPass123!' },
    });
    assert.equal(otherLogin.status, 200);
    const otherUpdate = await api(`/api/orders/${createdOrderId}`, {
      method: 'PUT',
      token: otherLogin.data.token,
      body: { clientCompany: 'Other Corp' },
    });
    assert.equal(otherUpdate.status, 403);

    // Nonexistent order (404)
    const missingUpdate = await api('/api/orders/test-nonexistent-order', {
      method: 'PUT',
      token: regSupplierToken,
      body: { clientCompany: 'Missing' },
    });
    assert.equal(missingUpdate.status, 404);

    // Invalid quantity violating CHECK (quantity > 0) rejected and row preserved
    const badQty = await api(`/api/orders/${createdOrderId}`, {
      method: 'PUT',
      token: regSupplierToken,
      body: { quantity: -10 },
    });
    assert.ok(badQty.status >= 400);
    const verifyRow = await query('SELECT quantity FROM work_orders WHERE id = $1', [createdOrderId]);
    assert.equal(verifyRow.rows[0].quantity, 55);
  });

  it('K. Order rejection (POST /api/orders/:id/reject): assigned workshop, RBAC, 404, and notification', async () => {
    // Create a fresh order assigned to regWorkshopId for rejection testing
    const newOrd = await api('/api/orders', {
      method: 'POST',
      token: regSupplierToken,
      body: {
        workshopId: regWorkshopId,
        clientCompany: 'PG Reject Test Corp',
        materialType: 'Carbon Steel',
        materialGrade: 'EN-8',
        lengthMm: 80,
        quantity: 10,
      },
    });
    assert.equal(newOrd.status, 201);
    const rejectOrderId = newOrd.data.order.id;

    // Supplier cannot reject (403)
    const supReject = await api(`/api/orders/${rejectOrderId}/reject`, {
      method: 'POST',
      token: regSupplierToken,
      body: { remarks: 'Supplier cannot reject' },
    });
    assert.equal(supReject.status, 403);

    // Non-assigned workshop cannot reject (403)
    const otherWrkLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'fixture-workshop@subsetu.test', password: 'TestPass123!' },
    });
    assert.equal(otherWrkLogin.status, 200);
    const wrongWrkReject = await api(`/api/orders/${rejectOrderId}/reject`, {
      method: 'POST',
      token: otherWrkLogin.data.token,
      body: { remarks: 'Not my order' },
    });
    assert.equal(wrongWrkReject.status, 403);

    // Nonexistent order (404)
    const missingReject = await api('/api/orders/test-nonexistent-order/reject', {
      method: 'POST',
      token: regWorkshopToken,
      body: { remarks: 'Missing' },
    });
    assert.equal(missingReject.status, 404);

    // Assigned workshop rejects (200)
    const okReject = await api(`/api/orders/${rejectOrderId}/reject`, {
      method: 'POST',
      token: regWorkshopToken,
      body: { remarks: 'Capacity full this week' },
    });
    assert.equal(okReject.status, 200);
    assert.equal(okReject.data.acceptance_status, 'rejected');

    const dbOrd = await query('SELECT acceptance_status FROM work_orders WHERE id = $1', [rejectOrderId]);
    assert.equal(dbOrd.rows[0].acceptance_status, 'rejected');

    const notif = await query(
      "SELECT type, body FROM notifications WHERE order_id = $1 AND type = 'order_rejected'",
      [rejectOrderId]
    );
    assert.equal(notif.rows.length, 1);
  });

  it('L. PoD rejection (POST /api/pod/:podId/reject): remarks validation, RBAC, 404, and notification', async () => {
    // Upload a fresh PoD on createdOrderId to test rejection
    const podForm = new FormData();
    podForm.append('file', new Blob(['fake-jpg-2'], { type: 'image/jpeg' }), 'pg-reject.jpg');
    podForm.append('stageType', 'finished_part');
    const podRes = await api(`/api/pod/${createdOrderId}`, {
      method: 'POST',
      token: regWorkshopToken,
      body: podForm,
    });
    assert.equal(podRes.status, 201);
    const rejectPodId = podRes.data.pod.id;

    // Missing remarks -> 400
    const emptyRemarks = await api(`/api/pod/${rejectPodId}/reject`, {
      method: 'POST',
      token: regSupplierToken,
      body: { remarks: '   ' },
    });
    assert.equal(emptyRemarks.status, 400);

    // Workshop blocked -> 403
    const wrkReject = await api(`/api/pod/${rejectPodId}/reject`, {
      method: 'POST',
      token: regWorkshopToken,
      body: { remarks: 'Self reject' },
    });
    assert.equal(wrkReject.status, 403);

    // Nonexistent PoD -> 404
    const missingPod = await api('/api/pod/test-nonexistent-pod/reject', {
      method: 'POST',
      token: regSupplierToken,
      body: { remarks: 'Not found' },
    });
    assert.equal(missingPod.status, 404);

    // Owning supplier rejects -> 200 + notification
    const okPodReject = await api(`/api/pod/${rejectPodId}/reject`, {
      method: 'POST',
      token: regSupplierToken,
      body: { remarks: 'Surface finish out of tolerance' },
    });
    assert.equal(okPodReject.status, 200);
    assert.equal(okPodReject.data.approval_status, 'rejected');
    assert.equal(okPodReject.data.rejection_remarks, 'Surface finish out of tolerance');

    const dbPod = await query(
      'SELECT approval_status, rejection_remarks FROM proof_of_delivery WHERE id = $1',
      [rejectPodId]
    );
    assert.equal(dbPod.rows[0].approval_status, 'rejected');
    assert.equal(dbPod.rows[0].rejection_remarks, 'Surface finish out of tolerance');

    const podNotif = await query(
      "SELECT type FROM notifications WHERE order_id = $1 AND type = 'pod_rejected'",
      [createdOrderId]
    );
    assert.ok(podNotif.rows.length >= 1);
  });

  it('M. Order deletion (DELETE /api/orders/:id): RBAC, 404, FK cascade, and isolation', async () => {
    // Workshop blocked -> 403
    const wrkDel = await api(`/api/orders/${createdOrderId}`, {
      method: 'DELETE',
      token: regWorkshopToken,
    });
    assert.equal(wrkDel.status, 403);

    // Non-owning supplier blocked -> 403
    const otherLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'fixture-supplier@subsetu.test', password: 'TestPass123!' },
    });
    const otherDel = await api(`/api/orders/${createdOrderId}`, {
      method: 'DELETE',
      token: otherLogin.data.token,
    });
    assert.equal(otherDel.status, 403);

    // Nonexistent order -> 404
    const missingDel = await api('/api/orders/test-nonexistent-order', {
      method: 'DELETE',
      token: regSupplierToken,
    });
    assert.equal(missingDel.status, 404);

    // Owning supplier deletes createdOrderId -> 200, unrelated seedOrder preserved
    const okDel = await api(`/api/orders/${createdOrderId}`, {
      method: 'DELETE',
      token: regSupplierToken,
    });
    assert.equal(okDel.status, 200);
    assert.equal(okDel.data.deleted, true);

    const checkDeleted = await query('SELECT COUNT(*)::int AS cnt FROM work_orders WHERE id = $1', [
      createdOrderId,
    ]);
    assert.equal(checkDeleted.rows[0].cnt, 0);

    const checkSeedStillThere = await query('SELECT COUNT(*)::int AS cnt FROM work_orders WHERE id = $1', [
      FIXTURE_IDS.seedOrder,
    ]);
    assert.equal(checkSeedStillThere.rows[0].cnt, 1);
  });

  it('I. Isolation check: public schema untouched and contains no test fixtures', async () => {
    const pool = getPgPool();
    const pubCount = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM public.users WHERE id LIKE 'test-%' OR email LIKE '%@subsetu.test'"
    );
    assert.equal(pubCount.rows[0].cnt, 0);
  });
});
