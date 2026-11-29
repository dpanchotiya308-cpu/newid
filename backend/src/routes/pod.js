const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { podUpload } = require('../middleware/upload');
const { createNotification } = require('../services/notify');

const router = express.Router();

router.get('/:orderId', authenticateToken, (req, res) => {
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
});

router.post(
  '/:orderId',
  authenticateToken,
  requireRole('workshop'),
  podUpload.single('file'),
  (req, res) => {
    const db = getDb();
    const order = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.orderId);
    if (!order) return res.status(404).json({ error: 'Work order not found' });
    if (order.workshop_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });
    if (!req.file) return res.status(400).json({ error: 'Photo evidence file is required' });

    const stageType = req.body?.stageType || 'finished_part';
    if (!['raw_material_arrival', 'finished_part'].includes(stageType)) {
      return res.status(400).json({ error: 'stageType must be raw_material_arrival or finished_part' });
    }

    const podId = uuidv4();
    const photoPath = `/uploads/pod/${req.file.filename}`;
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

    createNotification({
      recipientId: order.supplier_id,
      orderId: order.id,
      type: 'pod_submitted',
      title: 'PoD Submitted',
      body: `Workshop submitted ${stageType.replace(/_/g, ' ')} evidence for Order #${order.order_number}.`,
    });

    const created = db.prepare('SELECT * FROM proof_of_delivery WHERE id = ?').get(podId);
    res.status(201).json({ pod: created });
  }
);

router.post('/:podId/approve', authenticateToken, requireRole('supplier'), (req, res) => {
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

  createNotification({
    recipientId: pod.submitted_by,
    orderId: pod.order_id,
    type: 'pod_approved',
    title: 'PoD Approved',
    body: `Your PoD for Order #${pod.order_number} was approved by the supplier.`,
  });

  res.json({ id: pod.id, approval_status: 'approved' });
});

router.post('/:podId/reject', authenticateToken, requireRole('supplier'), (req, res) => {
  const remarks = String(req.body?.remarks || '').trim();
  if (!remarks) {
    return res.status(400).json({ error: 'Rejection remarks are required' });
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

  createNotification({
    recipientId: pod.submitted_by,
    orderId: pod.order_id,
    type: 'pod_rejected',
    title: 'PoD Rejected',
    body: `PoD for Order #${pod.order_number} rejected: ${remarks}`,
  });

  res.json({ id: pod.id, approval_status: 'rejected', rejection_remarks: remarks });
});

module.exports = router;
