const express = require('express');
const { getDb } = require('../db/database');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

router.get('/', authenticateToken, (req, res) => {
  const db = getDb();
  const notifications = db
    .prepare(
      `SELECT * FROM notifications
       WHERE recipient_id = ?
       ORDER BY created_at DESC`
    )
    .all(req.user.id);
  const unreadCount = notifications.filter((n) => n.is_read === 0).length;
  res.json({ notifications, unreadCount });
});

router.patch('/:id/read', authenticateToken, (req, res) => {
  const db = getDb();
  const existing = db
    .prepare('SELECT id, recipient_id FROM notifications WHERE id = ?')
    .get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Notification not found' });
  if (existing.recipient_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(existing.id);
  res.json({ id: existing.id, is_read: 1 });
});

router.post('/mark-all-read', authenticateToken, (req, res) => {
  const db = getDb();
  db.prepare('UPDATE notifications SET is_read = 1 WHERE recipient_id = ?').run(req.user.id);
  res.json({ markedAllRead: true });
});

module.exports = router;
