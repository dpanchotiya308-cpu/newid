const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { setDb } = require('../src/db/database');
const { runMigrations } = require('../src/db/migrate');
const { seedDemoData } = require('../src/seed/seed');
const { createApp } = require('../src/app');

let server;
let baseUrl;
let db;

before(async () => {
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  setDb(db);
  runMigrations(db);
  seedDemoData(db);
  // Run seed a second time to verify idempotency
  seedDemoData(db);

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
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (db) db.close();
});

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

describe('SubSetu Backend API & Database Suite', () => {
  let supplierToken;
  let workshopToken;
  let workshopUserId;
  let createdOrderId;
  let createdPodId;

  it('health endpoint returns ok', async () => {
    const res = await api('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.status, 'ok');
  });

  it('seed data is idempotent with 2 suppliers, 5 workshops, 14 orders', () => {
    const sCount = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'supplier'").get().c;
    const wCount = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'workshop'").get().c;
    const oCount = db.prepare('SELECT COUNT(*) AS c FROM work_orders').get().c;
    assert.equal(sCount, 2);
    assert.equal(wCount, 5);
    assert.equal(oCount, 14);
  });

  it('registers and logs in supplier and workshop users', async () => {
    const supReg = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'newsupplier@test.com',
        password: 'Password123',
        role: 'supplier',
        fullName: 'Test Supplier',
        companyName: 'Test Auto Corp',
        gstNumber: '24TEST1234F1Z5',
      },
    });
    assert.equal(supReg.status, 201);
    supplierToken = supReg.data.token;
    assert.equal(supReg.data.user.role, 'supplier');

    const workReg = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'newworkshop@test.com',
        password: 'Password123',
        role: 'workshop',
        ownerName: 'Test Owner',
        workshopName: 'Test CNC Works',
        machineCapabilities: ['CNC', 'Lathe'],
      },
    });
    assert.equal(workReg.status, 201);
    workshopToken = workReg.data.token;
    workshopUserId = workReg.data.user.id;
    assert.deepEqual(workReg.data.user.workshopProfile.machine_capabilities, ['CNC', 'Lathe']);
  });

  it('enforces RBAC: workshop cannot create work order', async () => {
    const res = await api('/api/orders', {
      method: 'POST',
      token: workshopToken,
      body: { clientCompany: 'X', materialGrade: 'EN-8', lengthMm: 50, quantity: 10 },
    });
    assert.equal(res.status, 403);
  });

  it('supplier creates order, uploads blueprint, and dispatches material', async () => {
    const createRes = await api('/api/orders', {
      method: 'POST',
      token: supplierToken,
      body: {
        workshopId: workshopUserId,
        clientCompany: 'Test Auto Corp',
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

    const form = new FormData();
    form.append('file', new Blob(['%PDF-1.4 test blueprint'], { type: 'application/pdf' }), 'part.pdf');
    const bpRes = await api(`/api/orders/${createdOrderId}/blueprint`, {
      method: 'POST',
      token: supplierToken,
      body: form,
    });
    assert.equal(bpRes.status, 201);
    assert.ok(bpRes.data.blueprint.file_path.includes('/uploads/blueprints/'));

    const dispRes = await api(`/api/production/${createdOrderId}/dispatch`, {
      method: 'POST',
      token: supplierToken,
      body: { issuedWeightKg: 200, notes: 'Batch #A1' },
    });
    assert.equal(dispRes.status, 201);
  });

  it('workshop accepts order, receives material, uploads PoD, updates 4-stage status, and logs ledger', async () => {
    const acceptRes = await api(`/api/orders/${createdOrderId}/accept`, {
      method: 'POST',
      token: workshopToken,
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.data.acceptance_status, 'accepted');

    const rcptRes = await api(`/api/production/${createdOrderId}/receipt`, {
      method: 'POST',
      token: workshopToken,
      body: { receivedWeightKg: 200 },
    });
    assert.equal(rcptRes.status, 201);

    const cutRes = await api(`/api/production/${createdOrderId}/status`, {
      method: 'PATCH',
      token: workshopToken,
      body: { stage: 'cutting_in_progress' },
    });
    assert.equal(cutRes.status, 200);

    const podForm = new FormData();
    podForm.append('file', new Blob(['fake-image-bytes'], { type: 'image/jpeg' }), 'finished.jpg');
    podForm.append('stageType', 'finished_part');
    const podRes = await api(`/api/pod/${createdOrderId}`, {
      method: 'POST',
      token: workshopToken,
      body: podForm,
    });
    assert.equal(podRes.status, 201);
    createdPodId = podRes.data.pod.id;

    const readyRes = await api(`/api/production/${createdOrderId}/status`, {
      method: 'PATCH',
      token: workshopToken,
      body: { stage: 'ready_for_quality_assembly', completedQuantity: 40 },
    });
    assert.equal(readyRes.status, 200);

    // Invalid negative ledger rejected
    const badLedger = await api(`/api/ledger/${createdOrderId}`, {
      method: 'POST',
      token: workshopToken,
      body: { issuedWeightKg: 200, scrapWeightKg: -5, usableOffcutWeightKg: 10 },
    });
    assert.equal(badLedger.status, 400);

    // Valid ledger calculated automatically
    const goodLedger = await api(`/api/ledger/${createdOrderId}`, {
      method: 'POST',
      token: workshopToken,
      body: { issuedWeightKg: 200, scrapWeightKg: 10, usableOffcutWeightKg: 20 },
    });
    assert.equal(goodLedger.status, 201);
    assert.equal(goodLedger.data.record.finished_weight_kg, 170);
    assert.equal(goodLedger.data.record.yield_percentage, 85);
  });

  it('supplier approves PoD, checks financials, reliability, and notifications', async () => {
    const approveRes = await api(`/api/pod/${createdPodId}/approve`, {
      method: 'POST',
      token: supplierToken,
    });
    assert.equal(approveRes.status, 200);

    const finRes = await api('/api/financials/summary', { token: workshopToken });
    assert.equal(finRes.status, 200);
    assert.equal(finRes.data.summary.workshopEarnings, 6000); // 40 * 150

    const relRes = await api(`/api/reliability/workshops/${workshopUserId}`, { token: supplierToken });
    assert.equal(relRes.status, 200);
    assert.equal(relRes.data.scorecard.completedOrders, 1);

    const notifRes = await api('/api/notifications', { token: supplierToken });
    assert.equal(notifRes.status, 200);
    assert.ok(notifRes.data.unreadCount >= 1);

    const markAll = await api('/api/notifications/mark-all-read', {
      method: 'POST',
      token: supplierToken,
    });
    assert.equal(markAll.status, 200);
  });
});
