const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const express = require('express');

const env = require('../src/config/env');
const dbMod = require('../src/db/database');

describe('Batch A PostgreSQL Query & Response Verification (Mocked PG Driver)', () => {
  let server;
  let baseUrl;
  let prevDriver;
  let capturedQueries = [];
  let txClientUsed = false;

  const fakeUserId = 'pg-user-1';
  const fakePasswordHash = bcrypt.hashSync('Secret@123', 10);

  before(async () => {
    prevDriver = env.dbDriver;
    env.dbDriver = 'postgres';

    // Stub query and withTransaction before requiring routes
    dbMod.query = async (sql, params = []) => {
      capturedQueries.push({ sql, params, via: 'pool' });

      if (sql.includes('FROM users WHERE email = $1') && sql.includes('SELECT id FROM')) {
        return { rows: [] };
      }
      if (sql.includes('FROM users WHERE email = $1')) {
        return {
          rows: [
            {
              id: fakeUserId,
              email: params[0],
              password_hash: fakePasswordHash,
              role: 'workshop',
              full_name: 'PG Workshop',
              phone: '9999999999',
              is_verified: true,
              is_demo: false,
            },
          ],
        };
      }
      if (sql.includes('FROM users WHERE id = $1')) {
        return {
          rows: [
            {
              id: params[0],
              email: 'pg@test.com',
              role: 'workshop',
              full_name: 'PG Workshop',
              phone: '9999999999',
              is_verified: true,
              is_demo: false,
              created_at: new Date().toISOString(),
            },
          ],
        };
      }
      if (sql.includes('FROM workshop_profiles WHERE user_id = $1')) {
        return {
          rows: [
            {
              id: 'wp-pg-1',
              user_id: params[0],
              workshop_name: 'PG CNC',
              owner_name: 'PG Owner',
              address: 'Rajkot',
              machine_capabilities: ['CNC', 'Lathe'], // PG JSONB arrives parsed
            },
          ],
        };
      }
      if (sql.includes('INSERT INTO support_tickets')) {
        return {
          rows: [
            {
              id: params[0],
              user_id: params[1],
              category: params[2],
              message: params[3],
              status: 'open',
              created_at: new Date().toISOString(),
            },
          ],
        };
      }
      if (sql.includes('FROM support_tickets WHERE user_id = $1')) {
        return { rows: [{ id: 't1', user_id: params[0], category: 'PoD', message: 'Help' }] };
      }
      if (sql.includes('FROM notifications') && sql.includes('recipient_id = $1')) {
        return {
          rows: [
            { id: 'n1', recipient_id: params[0], is_read: false },
            { id: 'n2', recipient_id: params[0], is_read: true },
          ],
        };
      }
      if (sql.includes('SELECT id, recipient_id FROM notifications WHERE id = $1')) {
        return { rows: [{ id: params[0], recipient_id: fakeUserId }] };
      }
      if (sql.includes('UPDATE notifications SET is_read = TRUE')) {
        return { rows: [] };
      }
      return { rows: [] };
    };

    dbMod.withTransaction = async (cb) => {
      txClientUsed = true;
      const client = {
        async query(sql, params = []) {
          capturedQueries.push({ sql, params, via: 'txClient' });
          return { rows: [] };
        },
      };
      return cb(client);
    };

    // Clear route caches so they bind to stubbed dbMod
    for (const p of [
      '../src/routes/auth',
      '../src/routes/support',
      '../src/routes/notifications',
    ]) {
      delete require.cache[require.resolve(p)];
    }

    const app = express();
    app.use(express.json());
    app.use('/api/auth', require('../src/routes/auth'));
    app.use('/api/support', require('../src/routes/support'));
    app.use('/api/notifications', require('../src/routes/notifications'));

    await new Promise((resolve) => {
      server = app.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    env.dbDriver = prevDriver;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    for (const p of [
      '../src/routes/auth',
      '../src/routes/support',
      '../src/routes/notifications',
    ]) {
      delete require.cache[require.resolve(p)];
    }
  });

  it('registers workshop via withTransaction using $1..$6 and ::jsonb', async () => {
    capturedQueries = [];
    txClientUsed = false;

    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'pg@test.com',
        password: 'Secret@123',
        role: 'workshop',
        ownerName: 'PG Owner',
        workshopName: 'PG CNC',
        machineCapabilities: ['CNC', 'Lathe'],
      }),
    });
    const data = await res.json();
    assert.equal(res.status, 201);
    assert.equal(txClientUsed, true);
    assert.ok(data.token);
    assert.deepEqual(data.user.workshopProfile.machine_capabilities, ['CNC', 'Lathe']);
    assert.ok(capturedQueries.some((q) => q.via === 'txClient' && q.sql.includes('$6::jsonb')));
  });

  it('logs in, creates support ticket, and handles boolean notifications', async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pg@test.com', password: 'Secret@123', role: 'workshop' }),
    });
    const loginData = await loginRes.json();
    assert.equal(loginRes.status, 200);
    const token = loginData.token;

    const supRes = await fetch(`${baseUrl}/api/support`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ category: 'PoD', message: 'Check PoD' }),
    });
    assert.equal(supRes.status, 201);

    const notifRes = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const notifData = await notifRes.json();
    assert.equal(notifRes.status, 200);
    assert.equal(notifData.unreadCount, 1);

    const readRes = await fetch(`${baseUrl}/api/notifications/n1/read`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
    });
    const readData = await readRes.json();
    assert.equal(readRes.status, 200);
    assert.equal(readData.is_read, 1);
  });
});
