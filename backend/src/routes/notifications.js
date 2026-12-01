const express = require('express');
const env = require('../config/env');
const { getDb, query } = require('../db/database');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

router.get('/', authenticateToken, async (req, res, next) => {
  try {
    let notifications;
    if (env.dbDriver === 'postgres') {
      const { rows } = await query(
        `SELECT * FROM notifications
         WHERE recipient_id = $1
         ORDER BY created_at DESC`,
        [req.user.id]
      );
      notifications = rows;
    } else {
      const db = getDb();
      notifications = db
        .prepare(
          `SELECT * FROM notifications
           WHERE recipient_id = ?
           ORDER BY created_at DESC`
        )
        .all(req.user.id);
    }

    const unreadCount = notifications.filter((n) => !n.is_read).length;
    res.json({ notifications, unreadCount });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/read', authenticateToken, async (req, res, next) => {
  try {
    if (env.dbDriver === 'postgres') {
      const { rows } = await query(
        'SELECT id, recipient_id FROM notifications WHERE id = $1',
        [req.params.id]
      );
      const existing = rows[0];
      if (!existing) return res.status(404).json({ error: 'Notification not found' });
      if (existing.recipient_id !== req.user.id) {
        return res.status(403).json({ error: 'Access denied' });
      }
      await query('UPDATE notifications SET is_read = TRUE WHERE id = $1', [existing.id]);
      return res.json({ id: existing.id, is_read: 1 });
    }

    const db = getDb();
    const existing = db
      .prepare('SELECT id, recipient_id FROM notifications WHERE id = ?')
      .get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Notification not found' });
    if (existing.recipient_id !== req.user.id) {
      return res.status(403).json({ error: 'Access denied' });
    }

    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(existing.id);
    res.json({ id: existing.id, is_read: 1 });
  } catch (err) {
    next(err);
  }
});

router.post('/mark-all-read', authenticateToken, async (req, res, next) => {
  try {
    if (env.dbDriver === 'postgres') {
      await query('UPDATE notifications SET is_read = TRUE WHERE recipient_id = $1', [
        req.user.id,
      ]);
      return res.json({ markedAllRead: true });
    }

    const db = getDb();
    db.prepare('UPDATE notifications SET is_read = 1 WHERE recipient_id = ?').run(req.user.id);
    res.json({ markedAllRead: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
