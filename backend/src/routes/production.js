const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { createNotification } = require('../services/notify');

const router = express.Router();

const VALID_STAGES = [
  'material_dispatched',
  'material_received',
  'cutting_in_progress',
  'ready_for_quality_assembly',
];

router.get('/:orderId/history', authenticateToken, (req, res) => {
  const db = getDb();
  const order = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.orderId);
  if (!order) return res.status(404).json({ error: 'Work order not found' });
  if (order.supplier_id !== req.user.id && order.workshop_id !== req.user.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const history = db
    .prepare(
      `SELECT h.*, u.full_name AS changed_by_name
       FROM order_status_history h
       LEFT JOIN users u ON u.id = h.changed_by
       WHERE h.order_id = ?
       ORDER BY h.changed_at ASC`
    )
    .all(order.id);
  res.json({ history });
});

router.post('/:orderId/dispatch', authenticateToken, requireRole('supplier'), (req, res) => {
  const { issuedWeightKg, notes = '' } = req.body || {};
  if (!issuedWeightKg || Number(issuedWeightKg) <= 0) {
    return res.status(400).json({ error: 'issuedWeightKg must be greater than 0' });
  }

  const db = getDb();
  const order = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.orderId);
  if (!order) return res.status(404).json({ error: 'Work order not found' });
  if (order.supplier_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO material_dispatches (id, order_id, dispatched_by, issued_weight_kg, notes)
       VALUES (?, ?, ?, ?, ?)`
    ).run(uuidv4(), order.id, req.user.id, Number(issuedWeightKg), String(notes));

    db.prepare(
      "UPDATE work_orders SET production_status = 'material_dispatched', updated_at = datetime('now') WHERE id = ?"
    ).run(order.id);

    db.prepare(
      `INSERT INTO order_status_history (id, order_id, stage, changed_by, remarks)
       VALUES (?, ?, 'material_dispatched', ?, ?)`
    ).run(uuidv4(), order.id, req.user.id, `Dispatched ${issuedWeightKg} kg. ${notes}`.trim());

    if (order.workshop_id) {
      createNotification({
        recipientId: order.workshop_id,
        orderId: order.id,
        type: 'material_dispatched',
        title: 'Raw Material Dispatched',
        body: `Order #${order.order_number}: ${issuedWeightKg} kg dispatched by supplier.`,
      });
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  res.status(201).json({ orderId: order.id, stage: 'material_dispatched', issuedWeightKg: Number(issuedWeightKg) });
});

router.post('/:orderId/receipt', authenticateToken, requireRole('workshop'), (req, res) => {
  const { receivedWeightKg, notes = '' } = req.body || {};
  if (receivedWeightKg === undefined || Number(receivedWeightKg) < 0) {
    return res.status(400).json({ error: 'receivedWeightKg must be >= 0' });
  }

  const db = getDb();
  const order = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.orderId);
  if (!order) return res.status(404).json({ error: 'Work order not found' });
  if (order.workshop_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO material_receipts (id, order_id, received_by, received_weight_kg, notes)
       VALUES (?, ?, ?, ?, ?)`
    ).run(uuidv4(), order.id, req.user.id, Number(receivedWeightKg), String(notes));

    db.prepare(
      "UPDATE work_orders SET production_status = 'material_received', updated_at = datetime('now') WHERE id = ?"
    ).run(order.id);

    db.prepare(
      `INSERT INTO order_status_history (id, order_id, stage, changed_by, remarks)
       VALUES (?, ?, 'material_received', ?, ?)`
    ).run(uuidv4(), order.id, req.user.id, `Received ${receivedWeightKg} kg. ${notes}`.trim());

    createNotification({
      recipientId: order.supplier_id,
      orderId: order.id,
      type: 'material_received',
      title: 'Material Received by Workshop',
      body: `Order #${order.order_number}: ${receivedWeightKg} kg acknowledged by workshop.`,
    });
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  res.status(201).json({ orderId: order.id, stage: 'material_received', receivedWeightKg: Number(receivedWeightKg) });
});

router.patch('/:orderId/status', authenticateToken, requireRole('workshop'), (req, res) => {
  const { stage, remarks = '', completedQuantity } = req.body || {};
  if (!stage || !VALID_STAGES.includes(stage)) {
    return res.status(400).json({ error: `Invalid stage. Must be one of: ${VALID_STAGES.join(', ')}` });
  }

  const db = getDb();
  const order = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.orderId);
  if (!order) return res.status(404).json({ error: 'Work order not found' });
  if (order.workshop_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

  const resolvedCompletedQty =
    stage === 'ready_for_quality_assembly'
      ? Number(completedQuantity ?? order.quantity)
      : order.completed_quantity;

  db.exec('BEGIN;');
  try {
    db.prepare(
      `UPDATE work_orders
       SET production_status = ?,
           completed_quantity = ?,
           completed_at = CASE WHEN ? = 'ready_for_quality_assembly' THEN datetime('now') ELSE completed_at END,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(stage, resolvedCompletedQty, stage, order.id);

    db.prepare(
      `INSERT INTO order_status_history (id, order_id, stage, changed_by, remarks)
       VALUES (?, ?, ?, ?, ?)`
    ).run(uuidv4(), order.id, stage, req.user.id, String(remarks || `Stage updated to ${stage}`));

    const notifTitleMap = {
      material_received: 'Material Received',
      cutting_in_progress: 'Cutting Started',
      ready_for_quality_assembly: 'Production Completed',
    };
    createNotification({
      recipientId: order.supplier_id,
      orderId: order.id,
      type: stage,
      title: notifTitleMap[stage] || 'Production Stage Updated',
      body: `Order #${order.order_number} moved to ${stage.replace(/_/g, ' ')}.`,
    });
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  res.json({ orderId: order.id, production_status: stage, completed_quantity: resolvedCompletedQty });
});

module.exports = router;
