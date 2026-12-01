const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const env = require('../config/env');
const { getDb, query, withTransaction } = require('../db/database');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

function signToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    env.jwtSecret,
    { expiresIn: '7d' }
  );
}

function normalizeCapabilities(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function getFullUserProfile(userId) {
  if (env.dbDriver === 'postgres') {
    const userRes = await query(
      'SELECT id, email, role, full_name, phone, is_verified, is_demo, created_at FROM users WHERE id = $1',
      [userId]
    );
    const user = userRes.rows[0];
    if (!user) return null;

    if (user.role === 'supplier') {
      const spRes = await query('SELECT * FROM supplier_profiles WHERE user_id = $1', [userId]);
      return { ...user, supplierProfile: spRes.rows[0] || null };
    } else {
      const wpRes = await query('SELECT * FROM workshop_profiles WHERE user_id = $1', [userId]);
      const workshop = wpRes.rows[0] || null;
      if (workshop) {
        workshop.machine_capabilities = normalizeCapabilities(workshop.machine_capabilities);
      }
      return { ...user, workshopProfile: workshop };
    }
  }

  const db = getDb();
  const user = db
    .prepare(
      'SELECT id, email, role, full_name, phone, is_verified, is_demo, created_at FROM users WHERE id = ?'
    )
    .get(userId);
  if (!user) return null;

  if (user.role === 'supplier') {
    const supplier = db
      .prepare('SELECT * FROM supplier_profiles WHERE user_id = ?')
      .get(userId);
    return { ...user, supplierProfile: supplier || null };
  } else {
    const workshop = db
      .prepare('SELECT * FROM workshop_profiles WHERE user_id = ?')
      .get(userId);
    if (workshop) {
      workshop.machine_capabilities = normalizeCapabilities(workshop.machine_capabilities);
    }
    return { ...user, workshopProfile: workshop || null };
  }
}

router.post('/register', async (req, res, next) => {
  try {
    const {
      email,
      password,
      role,
      fullName,
      phone = '',
      companyName = '',
      gstNumber = '',
      businessAddress = '',
      workshopName = '',
      ownerName = '',
      address = '',
      machineCapabilities = [],
    } = req.body || {};

    if (!email || !password || !role || !['supplier', 'workshop'].includes(role)) {
      return res.status(400).json({
        error: 'Valid email, password, and role (supplier or workshop) are required',
      });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const userId = uuidv4();
    const passwordHash = bcrypt.hashSync(String(password), 10);
    const resolvedFullName =
      String(fullName || ownerName || workshopName || companyName || 'User').trim();

    if (env.dbDriver === 'postgres') {
      const existingRes = await query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
      if (existingRes.rows.length > 0) {
        return res.status(409).json({ error: 'Email is already registered' });
      }

      await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO users (id, email, password_hash, role, full_name, phone, is_verified)
           VALUES ($1, $2, $3, $4, $5, $6, TRUE)`,
          [userId, normalizedEmail, passwordHash, role, resolvedFullName, String(phone)]
        );

        if (role === 'supplier') {
          await client.query(
            `INSERT INTO supplier_profiles (id, user_id, company_name, gst_number, business_address)
             VALUES ($1, $2, $3, $4, $5)`,
            [
              uuidv4(),
              userId,
              String(companyName || `${resolvedFullName} Enterprises`).trim(),
              String(gstNumber),
              String(businessAddress || address),
            ]
          );
        } else {
          const caps = Array.isArray(machineCapabilities) ? machineCapabilities : [];
          await client.query(
            `INSERT INTO workshop_profiles (id, user_id, workshop_name, owner_name, address, machine_capabilities)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
            [
              uuidv4(),
              userId,
              String(workshopName || `${resolvedFullName} Workshop`).trim(),
              String(ownerName || resolvedFullName).trim(),
              String(address),
              JSON.stringify(caps),
            ]
          );
        }
      });

      const profile = await getFullUserProfile(userId);
      const token = signToken(profile);
      return res.status(201).json({ token, user: profile });
    }

    const db = getDb();
    const existing = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(normalizedEmail);
    if (existing) {
      return res.status(409).json({ error: 'Email is already registered' });
    }

    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO users (id, email, password_hash, role, full_name, phone, is_verified)
         VALUES (?, ?, ?, ?, ?, ?, 1)`
      ).run(userId, normalizedEmail, passwordHash, role, resolvedFullName, String(phone));

      if (role === 'supplier') {
        db.prepare(
          `INSERT INTO supplier_profiles (id, user_id, company_name, gst_number, business_address)
           VALUES (?, ?, ?, ?, ?)`
        ).run(
          uuidv4(),
          userId,
          String(companyName || `${resolvedFullName} Enterprises`).trim(),
          String(gstNumber),
          String(businessAddress || address)
        );
      } else {
        const caps = Array.isArray(machineCapabilities) ? machineCapabilities : [];
        db.prepare(
          `INSERT INTO workshop_profiles (id, user_id, workshop_name, owner_name, address, machine_capabilities)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(
          uuidv4(),
          userId,
          String(workshopName || `${resolvedFullName} Workshop`).trim(),
          String(ownerName || resolvedFullName).trim(),
          String(address),
          JSON.stringify(caps)
        );
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const profile = await getFullUserProfile(userId);
    const token = signToken(profile);
    res.status(201).json({ token, user: profile });
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const { email, password, role } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    let user;
    if (env.dbDriver === 'postgres') {
      const { rows } = await query('SELECT * FROM users WHERE email = $1', [normalizedEmail]);
      user = rows[0];
    } else {
      const db = getDb();
      user = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);
    }

    if (!user || !bcrypt.compareSync(String(password), user.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (role && ['supplier', 'workshop'].includes(role) && user.role !== role) {
      return res.status(403).json({
        error: `Account is registered as ${user.role}, not ${role}`,
      });
    }

    const profile = await getFullUserProfile(user.id);
    const token = signToken(profile);
    res.json({ token, user: profile });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', authenticateToken, (_req, res) => {
  res.json({ message: 'Logged out successfully' });
});

router.get('/me', authenticateToken, async (req, res, next) => {
  try {
    const profile = await getFullUserProfile(req.user.id);
    if (!profile) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ user: profile });
  } catch (err) {
    next(err);
  }
});

router.put('/profile', authenticateToken, async (req, res, next) => {
  try {
    const {
      fullName,
      phone,
      companyName,
      gstNumber,
      businessAddress,
      workshopName,
      ownerName,
      address,
      machineCapabilities,
    } = req.body || {};

    if (env.dbDriver === 'postgres') {
      await withTransaction(async (client) => {
        if (fullName !== undefined || phone !== undefined) {
          await client.query(
            `UPDATE users
             SET full_name = COALESCE($1, full_name),
                 phone = COALESCE($2, phone),
                 updated_at = NOW()
             WHERE id = $3`,
            [
              fullName !== undefined ? String(fullName).trim() : null,
              phone !== undefined ? String(phone).trim() : null,
              req.user.id,
            ]
          );
        }

        if (req.user.role === 'supplier') {
          await client.query(
            `UPDATE supplier_profiles
             SET company_name = COALESCE($1, company_name),
                 gst_number = COALESCE($2, gst_number),
                 business_address = COALESCE($3, business_address),
                 updated_at = NOW()
             WHERE user_id = $4`,
            [
              companyName !== undefined ? String(companyName).trim() : null,
              gstNumber !== undefined ? String(gstNumber).trim() : null,
              businessAddress !== undefined ? String(businessAddress).trim() : null,
              req.user.id,
            ]
          );
        } else {
          const capsJson = Array.isArray(machineCapabilities)
            ? JSON.stringify(machineCapabilities)
            : null;
          await client.query(
            `UPDATE workshop_profiles
             SET workshop_name = COALESCE($1, workshop_name),
                 owner_name = COALESCE($2, owner_name),
                 address = COALESCE($3, address),
                 machine_capabilities = COALESCE($4::jsonb, machine_capabilities),
                 updated_at = NOW()
             WHERE user_id = $5`,
            [
              workshopName !== undefined ? String(workshopName).trim() : null,
              ownerName !== undefined ? String(ownerName).trim() : null,
              address !== undefined ? String(address).trim() : null,
              capsJson,
              req.user.id,
            ]
          );
        }
      });

      const updated = await getFullUserProfile(req.user.id);
      return res.json({ user: updated });
    }

    const db = getDb();
    db.exec('BEGIN;');
    try {
      if (fullName !== undefined || phone !== undefined) {
        db.prepare(
          `UPDATE users
           SET full_name = COALESCE(?, full_name),
               phone = COALESCE(?, phone),
               updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          fullName !== undefined ? String(fullName).trim() : null,
          phone !== undefined ? String(phone).trim() : null,
          req.user.id
        );
      }

      if (req.user.role === 'supplier') {
        db.prepare(
          `UPDATE supplier_profiles
           SET company_name = COALESCE(?, company_name),
               gst_number = COALESCE(?, gst_number),
               business_address = COALESCE(?, business_address),
               updated_at = datetime('now')
           WHERE user_id = ?`
        ).run(
          companyName !== undefined ? String(companyName).trim() : null,
          gstNumber !== undefined ? String(gstNumber).trim() : null,
          businessAddress !== undefined ? String(businessAddress).trim() : null,
          req.user.id
        );
      } else {
        const capsJson = Array.isArray(machineCapabilities)
          ? JSON.stringify(machineCapabilities)
          : null;
        db.prepare(
          `UPDATE workshop_profiles
           SET workshop_name = COALESCE(?, workshop_name),
               owner_name = COALESCE(?, owner_name),
               address = COALESCE(?, address),
               machine_capabilities = COALESCE(?, machine_capabilities),
               updated_at = datetime('now')
           WHERE user_id = ?`
        ).run(
          workshopName !== undefined ? String(workshopName).trim() : null,
          ownerName !== undefined ? String(ownerName).trim() : null,
          address !== undefined ? String(address).trim() : null,
          capsJson,
          req.user.id
        );
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const updated = await getFullUserProfile(req.user.id);
    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

router.post('/forgot-password', async (req, res, next) => {
  try {
    const { email } = req.body || {};
    if (!email) return res.status(400).json({ error: 'Email is required' });

    const normalizedEmail = String(email).trim().toLowerCase();
    let user;
    if (env.dbDriver === 'postgres') {
      const { rows } = await query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
      user = rows[0];
    } else {
      const db = getDb();
      user = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
    }

    let devCode = null;
    if (user) {
      devCode = String(Math.floor(1000 + Math.random() * 9000));
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      if (env.dbDriver === 'postgres') {
        await query(
          'UPDATE users SET reset_code = $1, reset_code_expires_at = $2 WHERE id = $3',
          [devCode, expiresAt, user.id]
        );
      } else {
        const db = getDb();
        db.prepare(
          'UPDATE users SET reset_code = ?, reset_code_expires_at = ? WHERE id = ?'
        ).run(devCode, expiresAt, user.id);
      }
    }

    res.json({
      message: 'If the email is registered, a verification code has been generated.',
      ...(process.env.NODE_ENV !== 'production' && devCode ? { devOtp: devCode } : {}),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/verify-otp', async (req, res, next) => {
  try {
    const { email, code } = req.body || {};
    if (!email || !code) {
      return res.status(400).json({ error: 'Email and verification code are required' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    let user;
    if (env.dbDriver === 'postgres') {
      const { rows } = await query(
        'SELECT id, reset_code, reset_code_expires_at FROM users WHERE email = $1',
        [normalizedEmail]
      );
      user = rows[0];
    } else {
      const db = getDb();
      user = db
        .prepare('SELECT id, reset_code, reset_code_expires_at FROM users WHERE email = ?')
        .get(normalizedEmail);
    }

    if (
      !user ||
      !user.reset_code ||
      user.reset_code !== String(code).trim() ||
      (user.reset_code_expires_at && new Date(user.reset_code_expires_at) < new Date())
    ) {
      return res.status(400).json({ error: 'Invalid or expired verification code' });
    }

    res.json({ verified: true });
  } catch (err) {
    next(err);
  }
});

router.post('/reset-password', async (req, res, next) => {
  try {
    const { email, code, newPassword } = req.body || {};
    if (!email || !code || !newPassword || String(newPassword).length < 6) {
      return res.status(400).json({
        error: 'Email, verification code, and a new password (min 6 chars) are required',
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    let user;
    if (env.dbDriver === 'postgres') {
      const { rows } = await query(
        'SELECT id, reset_code, reset_code_expires_at FROM users WHERE email = $1',
        [normalizedEmail]
      );
      user = rows[0];
    } else {
      const db = getDb();
      user = db
        .prepare('SELECT id, reset_code, reset_code_expires_at FROM users WHERE email = ?')
        .get(normalizedEmail);
    }

    if (
      !user ||
      !user.reset_code ||
      user.reset_code !== String(code).trim() ||
      (user.reset_code_expires_at && new Date(user.reset_code_expires_at) < new Date())
    ) {
      return res.status(400).json({ error: 'Invalid or expired verification code' });
    }

    const hash = bcrypt.hashSync(String(newPassword), 10);
    if (env.dbDriver === 'postgres') {
      await query(
        `UPDATE users
         SET password_hash = $1, reset_code = NULL, reset_code_expires_at = NULL, updated_at = NOW()
         WHERE id = $2`,
        [hash, user.id]
      );
    } else {
      const db = getDb();
      db.prepare(
        `UPDATE users
         SET password_hash = ?, reset_code = NULL, reset_code_expires_at = NULL, updated_at = datetime('now')
         WHERE id = ?`
      ).run(hash, user.id);
    }

    res.json({ message: 'Password reset successful' });
  } catch (err) {
    next(err);
  }
});

router.post('/change-password', authenticateToken, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword || String(newPassword).length < 6) {
      return res.status(400).json({
        error: 'Current password and new password (min 6 chars) are required',
      });
    }

    let user;
    if (env.dbDriver === 'postgres') {
      const { rows } = await query('SELECT id, password_hash FROM users WHERE id = $1', [
        req.user.id,
      ]);
      user = rows[0];
    } else {
      const db = getDb();
      user = db.prepare('SELECT id, password_hash FROM users WHERE id = ?').get(req.user.id);
    }

    if (!user || !bcrypt.compareSync(String(currentPassword), user.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    const hash = bcrypt.hashSync(String(newPassword), 10);
    if (env.dbDriver === 'postgres') {
      await query(
        'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2',
        [hash, req.user.id]
      );
    } else {
      const db = getDb();
      db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
        hash,
        req.user.id
      );
    }
    res.json({ message: 'Password updated successfully' });
  } catch (err) {
    next(err);
  }
});

router.get('/workshops', authenticateToken, async (_req, res, next) => {
  try {
    let rawRows;
    if (env.dbDriver === 'postgres') {
      const { rows } = await query(
        `SELECT u.id AS user_id, u.email, u.phone, wp.workshop_name, wp.owner_name, wp.address, wp.machine_capabilities
         FROM users u
         JOIN workshop_profiles wp ON wp.user_id = u.id
         WHERE u.role = 'workshop'
         ORDER BY wp.workshop_name ASC`
      );
      rawRows = rows;
    } else {
      const db = getDb();
      rawRows = db
        .prepare(
          `SELECT u.id AS user_id, u.email, u.phone, wp.workshop_name, wp.owner_name, wp.address, wp.machine_capabilities
           FROM users u
           JOIN workshop_profiles wp ON wp.user_id = u.id
           WHERE u.role = 'workshop'
           ORDER BY wp.workshop_name ASC`
        )
        .all();
    }

    const workshops = rawRows.map((r) => ({
      ...r,
      machine_capabilities: normalizeCapabilities(r.machine_capabilities),
    }));
    res.json({ workshops });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
