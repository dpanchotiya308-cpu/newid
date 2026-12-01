const express = require('express');
const { v4: uuidv4 } = require('uuid');
const env = require('../config/env');
const { getDb, query, withTransaction } = require('../db/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { createNotification } = require('../services/notify');

const router = express.Router();

const VALID_STAGES = [
  'material_dispatched',
  'material_received',
  'cutting_in_progress',
  'ready_for_quality_assembly',
];

router.get('/:orderId/history', authenticateToken, async (req, res, next) => {
  try {
    if (env.dbDriver === 'postgres') {
      const orderRes = await query('SELECT * FROM work_orders WHERE id = $1', [
        req.params.orderId,
      ]);
      const order = orderRes.rows[0];
      if (!order) return res.status(404).json({ error: 'Work order not found' });
      if (order.supplier_id !== req.user.id && order.workshop_id !== req.user.id) {
        return res.status(403).json({ error: 'Access denied' });
      }

      const histRes = await query(
        `SELECT h.*, u.full_name AS changed_by_name
         FROM order_status_history h
         LEFT JOIN users u ON u.id = h.changed_by
         WHERE h.order_id = $1
         ORDER BY h.changed_at ASC`,
        [order.id]
      );
      return res.json({ history: histRes.rows });
    }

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
  } catch (err) {
    next(err);
  }
});

router.post('/:orderId/dispatch', authenticateToken, requireRole('supplier'), async (req, res, next) => {
  try {
    const { issuedWeightKg, notes = '' } = req.body || {};
    if (!issuedWeightKg || Number(issuedWeightKg) <= 0) {
      return res.status(400).json({ error: 'issuedWeightKg must be greater than 0' });
    }

    if (env.dbDriver === 'postgres') {
      const orderRes = await query('SELECT * FROM work_orders WHERE id = $1', [
        req.params.orderId,
      ]);
      const order = orderRes.rows[0];
      if (!order) return res.status(404).json({ error: 'Work order not found' });
      if (order.supplier_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

      await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO material_dispatches (id, order_id, dispatched_by, issued_weight_kg, notes)
           VALUES ($1, $2, $3, $4, $5)`,
          [uuidv4(), order.id, req.user.id, Number(issuedWeightKg), String(notes)]
        );

        await client.query(
          "UPDATE work_orders SET production_status = 'material_dispatched', updated_at = NOW() WHERE id = $1",
          [order.id]
        );

        await client.query(
          `INSERT INTO order_status_history (id, order_id, stage, changed_by, remarks)
           VALUES ($1, $2, 'material_dispatched', $3, $4)`,
          [uuidv4(), order.id, req.user.id, `Dispatched ${issuedWeightKg} kg. ${notes}`.trim()]
        );

        if (order.workshop_id) {
          await createNotification({
            recipientId: order.workshop_id,
            orderId: order.id,
            type: 'material_dispatched',
            title: 'Raw Material Dispatched',
            body: `Order #${order.order_number}: ${issuedWeightKg} kg dispatched by supplier.`,
            client,
          });
        }
      });

      return res.status(201).json({
        orderId: order.id,
        stage: 'material_dispatched',
        issuedWeightKg: Number(issuedWeightKg),
      });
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
        await createNotification({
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
  } catch (err) {
    next(err);
  }
});

router.post('/:orderId/receipt', authenticateToken, requireRole('workshop'), async (req, res, next) => {
  try {
    const { receivedWeightKg, notes = '' } = req.body || {};
    if (receivedWeightKg === undefined || Number(receivedWeightKg) < 0) {
      return res.status(400).json({ error: 'receivedWeightKg must be >= 0' });
    }

    if (env.dbDriver === 'postgres') {
      const orderRes = await query('SELECT * FROM work_orders WHERE id = $1', [
        req.params.orderId,
      ]);
      const order = orderRes.rows[0];
      if (!order) return res.status(404).json({ error: 'Work order not found' });
      if (order.workshop_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

      await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO material_receipts (id, order_id, received_by, received_weight_kg, notes)
           VALUES ($1, $2, $3, $4, $5)`,
          [uuidv4(), order.id, req.user.id, Number(receivedWeightKg), String(notes)]
        );

        await client.query(
          "UPDATE work_orders SET production_status = 'material_received', updated_at = NOW() WHERE id = $1",
          [order.id]
        );

        await client.query(
          `INSERT INTO order_status_history (id, order_id, stage, changed_by, remarks)
           VALUES ($1, $2, 'material_received', $3, $4)`,
          [uuidv4(), order.id, req.user.id, `Received ${receivedWeightKg} kg. ${notes}`.trim()]
        );

        await createNotification({
          recipientId: order.supplier_id,
          orderId: order.id,
          type: 'material_received',
          title: 'Material Received by Workshop',
          body: `Order #${order.order_number}: ${receivedWeightKg} kg acknowledged by workshop.`,
          client,
        });
      });

      return res.status(201).json({
        orderId: order.id,
        stage: 'material_received',
        receivedWeightKg: Number(receivedWeightKg),
      });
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

      await createNotification({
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
  } catch (err) {
    next(err);
  }
});

router.patch('/:orderId/status', authenticateToken, requireRole('workshop'), async (req, res, next) => {
  try {
    const { stage, remarks = '', completedQuantity } = req.body || {};
    if (!stage || !VALID_STAGES.includes(stage)) {
      return res.status(400).json({ error: `Invalid stage. Must be one of: ${VALID_STAGES.join(', ')}` });
    }

    if (env.dbDriver === 'postgres') {
      const orderRes = await query('SELECT * FROM work_orders WHERE id = $1', [
        req.params.orderId,
      ]);
      const order = orderRes.rows[0];
      if (!order) return res.status(404).json({ error: 'Work order not found' });
      if (order.workshop_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

      const resolvedCompletedQty =
        stage === 'ready_for_quality_assembly'
          ? Number(completedQuantity ?? order.quantity)
          : order.completed_quantity;

      await withTransaction(async (client) => {
        await client.query(
          `UPDATE work_orders
           SET production_status = $1,
               completed_quantity = $2,
               completed_at = CASE WHEN $3 = 'ready_for_quality_assembly' THEN NOW() ELSE completed_at END,
               updated_at = NOW()
           WHERE id = $4`,
          [stage, resolvedCompletedQty, stage, order.id]
        );

        await client.query(
          `INSERT INTO order_status_history (id, order_id, stage, changed_by, remarks)
           VALUES ($1, $2, $3, $4, $5)`,
          [uuidv4(), order.id, stage, req.user.id, String(remarks || `Stage updated to ${stage}`)]
        );

        const notifTitleMap = {
          material_received: 'Material Received',
          cutting_in_progress: 'Cutting Started',
          ready_for_quality_assembly: 'Production Completed',
        };
        await createNotification({
          recipientId: order.supplier_id,
          orderId: order.id,
          type: stage,
          title: notifTitleMap[stage] || 'Production Stage Updated',
          body: `Order #${order.order_number} moved to ${stage.replace(/_/g, ' ')}.`,
          client,
        });
      });

      return res.json({
        orderId: order.id,
        production_status: stage,
        completed_quantity: resolvedCompletedQty,
      });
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
      await createNotification({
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
  } catch (err) {
    next(err);
  }
});

module.exports = router;
