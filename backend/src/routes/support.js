const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db/database');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

router.get('/', authenticateToken, (req, res) => {
  const db = getDb();
  const tickets = db
    .prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user.id);
  res.json({ tickets });
});

router.post('/', authenticateToken, (req, res) => {
  const { category, message } = req.body || {};
  if (!category || !message) {
    return res.status(400).json({ error: 'category and message are required' });
  }
  const db = getDb();
  const id = uuidv4();
  db.prepare(
    'INSERT INTO support_tickets (id, user_id, category, message) VALUES (?, ?, ?, ?)'
  ).run(id, req.user.id, String(category), String(message));
  const created = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(id);
  res.status(201).json({ ticket: created });
});

module.exports = router;
