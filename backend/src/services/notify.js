const { v4: uuidv4 } = require('uuid');
const env = require('../config/env');
const { getDb, query } = require('../db/database');

async function createNotification({
  recipientId,
  orderId = null,
  type,
  title,
  body,
  isDemo = 0,
  client = null,
}) {
  if (!recipientId) return null;
  const id = uuidv4();

  if (env.dbDriver === 'postgres') {
    const sql = `
      INSERT INTO notifications (id, recipient_id, order_id, type, title, body, is_read, is_demo)
      VALUES ($1, $2, $3, $4, $5, $6, FALSE, $7)
    `;
    const params = [id, recipientId, orderId, type, title, body, Boolean(isDemo)];
    if (client) {
      await client.query(sql, params);
    } else {
      await query(sql, params);
    }
    return id;
  }

  const db = getDb();
  db.prepare(
    `INSERT INTO notifications (id, recipient_id, order_id, type, title, body, is_read, is_demo)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(id, recipientId, orderId, type, title, body, isDemo ? 1 : 0);
  return id;
}

module.exports = { createNotification };
