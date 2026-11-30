const express = require('express');
const { v4: uuidv4 } = require('uuid');
const env = require('../config/env');
const { getDb, query } = require('../db/database');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

router.get('/', authenticateToken, async (req, res, next) => {
  try {
    if (env.dbDriver === 'postgres') {
      const { rows } = await query(
        'SELECT * FROM support_tickets WHERE user_id = $1 ORDER BY created_at DESC',
        [req.user.id]
      );
      return res.json({ tickets: rows });
    }

    const db = getDb();
    const tickets = db
      .prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC')
      .all(req.user.id);
    res.json({ tickets });
  } catch (err) {
    next(err);
  }
});

router.post('/', authenticateToken, async (req, res, next) => {
  try {
    const { category, message } = req.body || {};
    if (!category || !message) {
      return res.status(400).json({ error: 'category and message are required' });
    }
    const id = uuidv4();

    if (env.dbDriver === 'postgres') {
      const { rows } = await query(
        `INSERT INTO support_tickets (id, user_id, category, message)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [id, req.user.id, String(category), String(message)]
      );
      return res.status(201).json({ ticket: rows[0] });
    }

    const db = getDb();
    db.prepare(
      'INSERT INTO support_tickets (id, user_id, category, message) VALUES (?, ?, ?, ?)'
    ).run(id, req.user.id, String(category), String(message));
    const created = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(id);
    res.status(201).json({ ticket: created });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
