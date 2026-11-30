const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

const tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subsetu-batchb-uploads-'));
process.env.UPLOAD_DIR = tempUploadDir;

const env = require('../src/config/env');
const dbMod = require('../src/db/database');
const { errorHandler } = require('../src/middleware/errorHandler');

describe('Batch B PostgreSQL Query & Transaction Verification (Mocked PG Driver)', () => {
  let server;
  let baseUrl;
  let prevDriver;
  let forceBlueprintTxFail = false;

  const supplierId = 'pg-sup-1';
  const workshopId = 'pg-ws-1';
  const orderId = 'pg-order-1';
  const supplierToken = jwt.sign({ id: supplierId, email: 'sup@pg.test', role: 'supplier' }, env.jwtSecret);
  const workshopToken = jwt.sign({ id: workshopId, email: 'ws@pg.test', role: 'workshop' }, env.jwtSecret);

  const sampleOrder = {
    id: orderId,
    order_number: 'WO-2026-001',
    supplier_id: supplierId,
    workshop_id: workshopId,
    client_company: 'Bharat Auto',
    material_type: 'Alloy Steel',
    material_grade: 'EN-24',
    shape: 'Round',
    length_mm: 100,
    width_mm: 20,
    diameter_mm: 0,
    quantity: 40,
    completed_quantity: 0,
    agreed_rate: 150,
    acceptance_status: 'pending',
    production_status: 'material_dispatched',
    created_at: new Date().toISOString(),
  };

  before(async () => {
    prevDriver = env.dbDriver;
    env.dbDriver = 'postgres';

    dbMod.query = async (sql, params = []) => {
      if (sql.includes('FROM work_orders wo') && sql.includes('WHERE wo.id = $1')) {
        return { rows: [{ ...sampleOrder, workshop_name: 'Precision CNC' }] };
      }
      if (sql.includes('SELECT * FROM work_orders WHERE id = $1')) {
        return { rows: [params[0] === orderId ? sampleOrder : null].filter(Boolean) };
      }
      return { rows: [] };
    };

    dbMod.withTransaction = async (cb) => {
      const client = {
        async query(sql, _params = []) {
          if (sql.includes('SELECT COUNT(*)::int AS cnt FROM work_orders')) {
            return { rows: [{ cnt: 0 }] };
          }
          if (forceBlueprintTxFail && sql.includes('UPDATE work_orders SET blueprint_path')) {
            throw new Error('Simulated PG blueprint failure');
          }
          return { rows: [] };
        },
      };
      return cb(client);
    };

    for (const p of [
      '../src/services/notify',
      '../src/routes/orders',
      '../src/routes/production',
    ]) {
      delete require.cache[require.resolve(p)];
    }

    const app = express();
    app.use(express.json());
    app.use('/api/orders', require('../src/routes/orders'));
    app.use('/api/production', require('../src/routes/production'));
    app.use(errorHandler);

    await new Promise((resolve) => {
      server = app.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    env.dbDriver = prevDriver;
    try {
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
    } finally {
      fs.rmSync(tempUploadDir, { recursive: true, force: true });
      for (const p of [
        '../src/services/notify',
        '../src/routes/orders',
        '../src/routes/production',
      ]) {
        delete require.cache[require.resolve(p)];
      }
    }
  });

  it('creates, updates, accepts, and rejects orders in PG mode', async () => {
    const createRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${supplierToken}` },
      body: JSON.stringify({
        workshopId,
        clientCompany: 'Bharat Auto',
        materialGrade: 'EN-24',
        lengthMm: 100,
        quantity: 40,
      }),
    });
    assert.equal(createRes.status, 201);

    const putRes = await fetch(`${baseUrl}/api/orders/${orderId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${supplierToken}` },
      body: JSON.stringify({ quantity: 50 }),
    });
    assert.equal(putRes.status, 200);

    const acceptRes = await fetch(`${baseUrl}/api/orders/${orderId}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workshopToken}` },
    });
    assert.equal(acceptRes.status, 200);
    assert.equal((await acceptRes.json()).acceptance_status, 'accepted');

    const rejectRes = await fetch(`${baseUrl}/api/orders/${orderId}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${workshopToken}` },
      body: JSON.stringify({ remarks: 'Machine busy' }),
    });
    assert.equal(rejectRes.status, 200);
    assert.equal((await rejectRes.json()).acceptance_status, 'rejected');
  });

  it('handles dispatch, receipt, and 4-stage status transitions in PG mode', async () => {
    const dispRes = await fetch(`${baseUrl}/api/production/${orderId}/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${supplierToken}` },
      body: JSON.stringify({ issuedWeightKg: 200 }),
    });
    assert.equal(dispRes.status, 201);

    const rcptRes = await fetch(`${baseUrl}/api/production/${orderId}/receipt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${workshopToken}` },
      body: JSON.stringify({ receivedWeightKg: 200 }),
    });
    assert.equal(rcptRes.status, 201);

    const statusRes = await fetch(`${baseUrl}/api/production/${orderId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${workshopToken}` },
      body: JSON.stringify({ stage: 'ready_for_quality_assembly', completedQuantity: 40 }),
    });
    assert.equal(statusRes.status, 200);
    assert.equal((await statusRes.json()).production_status, 'ready_for_quality_assembly');
  });

  it('cleans up blueprint file when PG transaction fails', async () => {
    const bpDir = path.join(tempUploadDir, 'blueprints');
    const beforeFiles = fs.existsSync(bpDir) ? fs.readdirSync(bpDir).length : 0;
    forceBlueprintTxFail = true;

    try {
      const form = new FormData();
      form.append('file', new Blob(['%PDF-1.4 pg-fail'], { type: 'application/pdf' }), 'pg.pdf');
      const res = await fetch(`${baseUrl}/api/orders/${orderId}/blueprint`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${supplierToken}` },
        body: form,
      });
      assert.equal(res.status, 500);
      const afterFiles = fs.existsSync(bpDir) ? fs.readdirSync(bpDir).length : 0;
      assert.equal(afterFiles, beforeFiles);
    } finally {
      forceBlueprintTxFail = false;
    }
  });
});
