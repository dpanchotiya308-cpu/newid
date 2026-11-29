const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db/database');

function createNotification({ recipientId, orderId = null, type, title, body, isDemo = 0 }) {
  if (!recipientId) return null;
  const db = getDb();
  const id = uuidv4();
  db.prepare(
    `INSERT INTO notifications (id, recipient_id, order_id, type, title, body, is_read, is_demo)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(id, recipientId, orderId, type, title, body, isDemo);
  return id;
}

module.exports = { createNotification };
