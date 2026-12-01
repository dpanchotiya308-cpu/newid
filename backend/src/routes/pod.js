const express = require('express');
const { v4: uuidv4 } = require('uuid');
const env = require('../config/env');
const { getDb, query, withTransaction } = require('../db/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { podUpload, safeUnlink } = require('../middleware/upload');
const { createNotification } = require('../services/notify');

const router = express.Router();

async function requireAssignedWorkshopOrder(req, res, next) {
  try {
    let order;
    if (env.dbDriver === 'postgres') {
      const { rows } = await query('SELECT * FROM work_orders WHERE id = $1', [
        req.params.orderId,
      ]);
      order = rows[0];
    } else {
      const db = getDb();
      order = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.orderId);
    }

    if (!order) return res.status(404).json({ error: 'Work order not found' });
    if (order.workshop_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });
    req.workOrder = order;
    next();
  } catch (err) {
    next(err);
  }
}

router.get('/:orderId', authenticateToken, async (req, res, next) => {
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

      const podsRes = await query(
        `SELECT p.*, u.full_name AS submitted_by_name
         FROM proof_of_delivery p
         LEFT JOIN users u ON u.id = p.submitted_by
         WHERE p.order_id = $1
         ORDER BY p.created_at DESC`,
        [order.id]
      );
      return res.json({ pods: podsRes.rows });
    }

    const db = getDb();
    const order = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.orderId);
    if (!order) return res.status(404).json({ error: 'Work order not found' });
    if (order.supplier_id !== req.user.id && order.workshop_id !== req.user.id) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const pods = db
      .prepare(
        `SELECT p.*, u.full_name AS submitted_by_name
         FROM proof_of_delivery p
         LEFT JOIN users u ON u.id = p.submitted_by
         WHERE p.order_id = ?
         ORDER BY p.created_at DESC`
      )
      .all(order.id);
    res.json({ pods });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/:orderId',
  authenticateToken,
  requireRole('workshop'),
  requireAssignedWorkshopOrder,
  podUpload.single('file'),
  async (req, res, next) => {
    if (!req.file) return res.status(400).json({ error: 'Photo evidence file is required' });

    const stageType = req.body?.stageType || 'finished_part';
    if (!['raw_material_arrival', 'finished_part'].includes(stageType)) {
      safeUnlink(req.file.path);
      return res.status(400).json({ error: 'stageType must be raw_material_arrival or finished_part' });
    }

    const order = req.workOrder;
    const podId = uuidv4();
    const photoPath = `/uploads/pod/${req.file.filename}`;

    if (env.dbDriver === 'postgres') {
      let created;
      try {
        created = await withTransaction(async (client) => {
          const { rows } = await client.query(
            `INSERT INTO proof_of_delivery (id, order_id, submitted_by, stage_type, photo_path, file_name, notes)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING *`,
            [
              podId,
              order.id,
              req.user.id,
              stageType,
              photoPath,
              req.file.originalname,
              String(req.body?.notes || ''),
            ]
          );

          await createNotification({
            recipientId: order.supplier_id,
            orderId: order.id,
            type: 'pod_submitted',
            title: 'PoD Submitted',
            body: `Workshop submitted ${stageType.replace(/_/g, ' ')} evidence for Order #${order.order_number}.`,
            client,
          });
          return rows[0];
        });
      } catch (err) {
        safeUnlink(req.file.path);
        return next(err);
      }
      return res.status(201).json({ pod: created });
    }

    const db = getDb();
    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO proof_of_delivery (id, order_id, submitted_by, stage_type, photo_path, file_name, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        podId,
        order.id,
        req.user.id,
        stageType,
        photoPath,
        req.file.originalname,
        String(req.body?.notes || '')
      );

      await createNotification({
        recipientId: order.supplier_id,
        orderId: order.id,
        type: 'pod_submitted',
        title: 'PoD Submitted',
        body: `Workshop submitted ${stageType.replace(/_/g, ' ')} evidence for Order #${order.order_number}.`,
      });
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      safeUnlink(req.file.path);
      return next(err);
    }

    const created = db.prepare('SELECT * FROM proof_of_delivery WHERE id = ?').get(podId);
    res.status(201).json({ pod: created });
  }
);

router.post('/:podId/approve', authenticateToken, requireRole('supplier'), async (req, res, next) => {
  try {
    if (env.dbDriver === 'postgres') {
      const { rows } = await query(
        `SELECT p.*, wo.supplier_id, wo.order_number
         FROM proof_of_delivery p
         JOIN work_orders wo ON wo.id = p.order_id
         WHERE p.id = $1`,
        [req.params.podId]
      );
      const pod = rows[0];
      if (!pod) return res.status(404).json({ error: 'PoD record not found' });
      if (pod.supplier_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

      await withTransaction(async (client) => {
        await client.query(
          `UPDATE proof_of_delivery
           SET approval_status = 'approved', rejection_remarks = '', reviewed_by = $1, reviewed_at = NOW()
           WHERE id = $2`,
          [req.user.id, pod.id]
        );

        await createNotification({
          recipientId: pod.submitted_by,
          orderId: pod.order_id,
          type: 'pod_approved',
          title: 'PoD Approved',
          body: `Your PoD for Order #${pod.order_number} was approved by the supplier.`,
          client,
        });
      });

      return res.json({ id: pod.id, approval_status: 'approved' });
    }

    const db = getDb();
    const pod = db
      .prepare(
        `SELECT p.*, wo.supplier_id, wo.order_number
         FROM proof_of_delivery p
         JOIN work_orders wo ON wo.id = p.order_id
         WHERE p.id = ?`
      )
      .get(req.params.podId);

    if (!pod) return res.status(404).json({ error: 'PoD record not found' });
    if (pod.supplier_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

    db.prepare(
      `UPDATE proof_of_delivery
       SET approval_status = 'approved', rejection_remarks = '', reviewed_by = ?, reviewed_at = datetime('now')
       WHERE id = ?`
    ).run(req.user.id, pod.id);

    await createNotification({
      recipientId: pod.submitted_by,
      orderId: pod.order_id,
      type: 'pod_approved',
      title: 'PoD Approved',
      body: `Your PoD for Order #${pod.order_number} was approved by the supplier.`,
    });

    res.json({ id: pod.id, approval_status: 'approved' });
  } catch (err) {
    next(err);
  }
});

router.post('/:podId/reject', authenticateToken, requireRole('supplier'), async (req, res, next) => {
  try {
    const remarks = String(req.body?.remarks || '').trim();
    if (!remarks) {
      return res.status(400).json({ error: 'Rejection remarks are required' });
    }

    if (env.dbDriver === 'postgres') {
      const { rows } = await query(
        `SELECT p.*, wo.supplier_id, wo.order_number
         FROM proof_of_delivery p
         JOIN work_orders wo ON wo.id = p.order_id
         WHERE p.id = $1`,
        [req.params.podId]
      );
      const pod = rows[0];
      if (!pod) return res.status(404).json({ error: 'PoD record not found' });
      if (pod.supplier_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

      await withTransaction(async (client) => {
        await client.query(
          `UPDATE proof_of_delivery
           SET approval_status = 'rejected', rejection_remarks = $1, reviewed_by = $2, reviewed_at = NOW()
           WHERE id = $3`,
          [remarks, req.user.id, pod.id]
        );

        await createNotification({
          recipientId: pod.submitted_by,
          orderId: pod.order_id,
          type: 'pod_rejected',
          title: 'PoD Rejected',
          body: `PoD for Order #${pod.order_number} rejected: ${remarks}`,
          client,
        });
      });

      return res.json({ id: pod.id, approval_status: 'rejected', rejection_remarks: remarks });
    }

    const db = getDb();
    const pod = db
      .prepare(
        `SELECT p.*, wo.supplier_id, wo.order_number
         FROM proof_of_delivery p
         JOIN work_orders wo ON wo.id = p.order_id
         WHERE p.id = ?`
      )
      .get(req.params.podId);

    if (!pod) return res.status(404).json({ error: 'PoD record not found' });
    if (pod.supplier_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

    db.prepare(
      `UPDATE proof_of_delivery
       SET approval_status = 'rejected', rejection_remarks = ?, reviewed_by = ?, reviewed_at = datetime('now')
       WHERE id = ?`
    ).run(remarks, req.user.id, pod.id);

    await createNotification({
      recipientId: pod.submitted_by,
      orderId: pod.order_id,
      type: 'pod_rejected',
      title: 'PoD Rejected',
      body: `PoD for Order #${pod.order_number} rejected: ${remarks}`,
    });

    res.json({ id: pod.id, approval_status: 'rejected', rejection_remarks: remarks });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
