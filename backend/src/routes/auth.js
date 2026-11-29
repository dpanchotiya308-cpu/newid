const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db/database');
const env = require('../config/env');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

function signToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    env.jwtSecret,
    { expiresIn: '7d' }
  );
}

function getFullUserProfile(db, userId) {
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
    if (workshop && typeof workshop.machine_capabilities === 'string') {
      try {
        workshop.machine_capabilities = JSON.parse(workshop.machine_capabilities);
      } catch {
        workshop.machine_capabilities = [];
      }
    }
    return { ...user, workshopProfile: workshop || null };
  }
}

router.post('/register', (req, res) => {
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

  const db = getDb();
  const normalizedEmail = String(email).trim().toLowerCase();
  const existing = db
    .prepare('SELECT id FROM users WHERE email = ?')
    .get(normalizedEmail);
  if (existing) {
    return res.status(409).json({ error: 'Email is already registered' });
  }

  const userId = uuidv4();
  const passwordHash = bcrypt.hashSync(String(password), 10);
  const resolvedFullName =
    String(fullName || ownerName || workshopName || companyName || 'User').trim();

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

  const profile = getFullUserProfile(db, userId);
  const token = signToken(profile);
  res.status(201).json({ token, user: profile });
});

router.post('/login', (req, res) => {
  const { email, password, role } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  const db = getDb();
  const normalizedEmail = String(email).trim().toLowerCase();
  const user = db
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(normalizedEmail);

  if (!user || !bcrypt.compareSync(String(password), user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  if (role && ['supplier', 'workshop'].includes(role) && user.role !== role) {
    return res.status(403).json({
      error: `Account is registered as ${user.role}, not ${role}`,
    });
  }

  const profile = getFullUserProfile(db, user.id);
  const token = signToken(profile);
  res.json({ token, user: profile });
});

router.post('/logout', authenticateToken, (_req, res) => {
  res.json({ message: 'Logged out successfully' });
});

router.get('/me', authenticateToken, (req, res) => {
  const db = getDb();
  const profile = getFullUserProfile(db, req.user.id);
  if (!profile) {
    return res.status(404).json({ error: 'User not found' });
  }
  res.json({ user: profile });
});

router.put('/profile', authenticateToken, (req, res) => {
  const db = getDb();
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

  const updated = getFullUserProfile(db, req.user.id);
  res.json({ user: updated });
});

router.post('/forgot-password', (req, res) => {
  const { email } = req.body || {};
  if (!email) return res.status(400).json({ error: 'Email is required' });

  const db = getDb();
  const normalizedEmail = String(email).trim().toLowerCase();
  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);

  // Always return 200 to prevent email enumeration; store OTP if user exists
  let devCode = null;
  if (user) {
    devCode = String(Math.floor(1000 + Math.random() * 9000));
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    db.prepare(
      'UPDATE users SET reset_code = ?, reset_code_expires_at = ? WHERE id = ?'
    ).run(devCode, expiresAt, user.id);
  }

  res.json({
    message: 'If the email is registered, a verification code has been generated.',
    ...(process.env.NODE_ENV !== 'production' && devCode ? { devOtp: devCode } : {}),
  });
});

router.post('/verify-otp', (req, res) => {
  const { email, code } = req.body || {};
  if (!email || !code) {
    return res.status(400).json({ error: 'Email and verification code are required' });
  }
  const db = getDb();
  const user = db
    .prepare('SELECT id, reset_code, reset_code_expires_at FROM users WHERE email = ?')
    .get(String(email).trim().toLowerCase());

  if (
    !user ||
    !user.reset_code ||
    user.reset_code !== String(code).trim() ||
    (user.reset_code_expires_at && new Date(user.reset_code_expires_at) < new Date())
  ) {
    return res.status(400).json({ error: 'Invalid or expired verification code' });
  }

  res.json({ verified: true });
});

router.post('/reset-password', (req, res) => {
  const { email, code, newPassword } = req.body || {};
  if (!email || !code || !newPassword || String(newPassword).length < 6) {
    return res.status(400).json({
      error: 'Email, verification code, and a new password (min 6 chars) are required',
    });
  }

  const db = getDb();
  const user = db
    .prepare('SELECT id, reset_code, reset_code_expires_at FROM users WHERE email = ?')
    .get(String(email).trim().toLowerCase());

  if (
    !user ||
    !user.reset_code ||
    user.reset_code !== String(code).trim() ||
    (user.reset_code_expires_at && new Date(user.reset_code_expires_at) < new Date())
  ) {
    return res.status(400).json({ error: 'Invalid or expired verification code' });
  }

  const hash = bcrypt.hashSync(String(newPassword), 10);
  db.prepare(
    `UPDATE users
     SET password_hash = ?, reset_code = NULL, reset_code_expires_at = NULL, updated_at = datetime('now')
     WHERE id = ?`
  ).run(hash, user.id);

  res.json({ message: 'Password reset successful' });
});

router.post('/change-password', authenticateToken, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword || String(newPassword).length < 6) {
    return res.status(400).json({
      error: 'Current password and new password (min 6 chars) are required',
    });
  }

  const db = getDb();
  const user = db.prepare('SELECT id, password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!user || !bcrypt.compareSync(String(currentPassword), user.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }

  const hash = bcrypt.hashSync(String(newPassword), 10);
  db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
    hash,
    req.user.id
  );
  res.json({ message: 'Password updated successfully' });
});

router.get('/workshops', authenticateToken, (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT u.id AS user_id, u.email, u.phone, wp.workshop_name, wp.owner_name, wp.address, wp.machine_capabilities
       FROM users u
       JOIN workshop_profiles wp ON wp.user_id = u.id
       WHERE u.role = 'workshop'
       ORDER BY wp.workshop_name ASC`
    )
    .all()
    .map((r) => ({
      ...r,
      machine_capabilities: (() => {
        try {
          return JSON.parse(r.machine_capabilities || '[]');
        } catch {
          return [];
        }
      })(),
    }));
  res.json({ workshops: rows });
});

module.exports = router;
