const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
// Native fetch is available in Node 22+ (no need for node-fetch)

const env = require('../src/config/env');
const dbMod = require('../src/db/database');

// Mutable dispatch table — routes capture the stub function reference at load time,
// but each test swaps the response list via this shared array.
let activeResponses = [];

function stubQuery(responses) {
  activeResponses = responses;
}

describe('Batch C PostgreSQL Mock Tests', () => {
  let server;
  let baseUrl;
  let prevDriver;
  let capturedQueries = [];
  let txClientUsed = false;
  let supplierToken;

  before(async () => {
    prevDriver = env.dbDriver;
    env.dbDriver = 'postgres';

    // Generate a test JWT for a supplier user
    supplierToken = jwt.sign(
      { id: 'mock-sup-1', email: 'mock-supplier@test.com', role: 'supplier' },
      env.jwtSecret,
      { expiresIn: '1h' }
    );

    // Stub query BEFORE routes are loaded so they capture this function reference.
    // The function dispatches based on the mutable `activeResponses` array.
    dbMod.query = async (sql, params = []) => {
      for (const { pattern, result } of activeResponses) {
        if (sql.includes(pattern)) {
          return result(params);
        }
      }
      return { rows: [] };
    };

    // Stub withTransaction to capture client queries
    dbMod.withTransaction = async (cb) => {
      txClientUsed = true;
      const client = {
        async query(sql, params = []) {
          capturedQueries.push({ sql, params, via: 'txClient' });
          // Simple mock: return empty rows
          return { rows: [] };
        },
      };
      return cb(client);
    };

    // Clear route caches before loading so they pick up the stubs
    for (const p of [
      '../src/routes/pod',
      '../src/routes/ledger',
      '../src/routes/financials',
      '../src/routes/reliability',
    ]) {
      delete require.cache[require.resolve(p)];
    }

    const app = express();
    app.use(express.json());
    app.use('/api/pod', require('../src/routes/pod'));
    app.use('/api/ledger', require('../src/routes/ledger'));
    app.use('/api/financials', require('../src/routes/financials'));
    app.use('/api/reliability', require('../src/routes/reliability'));

    await new Promise((resolve) => {
      server = app.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    env.dbDriver = prevDriver;
    activeResponses = [];
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    for (const p of [
      '../src/routes/pod',
      '../src/routes/ledger',
      '../src/routes/financials',
      '../src/routes/reliability',
    ]) {
      delete require.cache[require.resolve(p)];
    }
  });

  it('GET /ledger returns records and summary', async () => {
    // Stub query for ledger list
    stubQuery([
      {
        pattern: 'FROM material_ledger',
        result: () => ({ rows: [
          { issued_weight_kg: 100, finished_weight_kg: 80, scrap_weight_kg: 10, usable_offcut_weight_kg: 5 },
          { issued_weight_kg: 50, finished_weight_kg: 45, scrap_weight_kg: 3, usable_offcut_weight_kg: 2 },
        ] })
      }
    ]);
    const res = await fetch(`${baseUrl}/api/ledger`, {
      headers: { Authorization: `Bearer ${supplierToken}` },
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(data.records));
    assert.equal(data.summary.totalIssued, 150);
    assert.equal(data.summary.totalFinished, 125);
    assert.equal(data.summary.totalScrap, 13);
    assert.equal(data.summary.totalOffcut, 7);
  });

  it('GET /financials/summary returns calculations', async () => {
    stubQuery([
      {
        pattern: 'FROM work_orders',
        result: () => ({ rows: [
          { id: 'o1', order_number: 'ORD-1', client_company: 'Acme', quantity: 10, completed_quantity: 8, agreed_rate: 5, production_status: 'ready_for_quality_assembly', acceptance_status: 'accepted' },
          { id: 'o2', order_number: 'ORD-2', client_company: 'Beta', quantity: 20, completed_quantity: 0, agreed_rate: 3, production_status: 'in_progress', acceptance_status: 'pending' },
        ] })
      }
    ]);
    const res = await fetch(`${baseUrl}/api/financials/summary`, {
      headers: { Authorization: `Bearer ${supplierToken}` },
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    // totalMachiningFee = (10*5)+(20*3)=50+60=110
    assert.equal(data.summary.totalMachiningFee, 110);
    // completedJobAmount = 8*5=40 (second order not completed)
    assert.equal(data.summary.completedJobAmount, 40);
    // pendingPayout = (50-40)=10 + (60-0)=60 => 70
    assert.equal(data.summary.pendingPayout, 70);
  });

  it('POST /pod/:orderId approves PoD and creates notification', async () => {
    // Stub query to fetch pod record — supplier_id must match the JWT user id
    stubQuery([
      {
        pattern: 'FROM proof_of_delivery',
        result: () => ({ rows: [
          { id: 'pod123', order_id: 'ord1', supplier_id: 'mock-sup-1', order_number: 'ORD-1', submitted_by: 'workshop1' }
        ] })
      }
    ]);
    // Capture transaction client queries via withTransaction stub already set
    const res = await fetch(`${baseUrl}/api/pod/pod123/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${supplierToken}` },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.approval_status, 'approved');
    // Ensure transaction was used
    assert.ok(txClientUsed);
  });
});
