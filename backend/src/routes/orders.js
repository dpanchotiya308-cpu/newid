const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { blueprintUpload } = require('../middleware/upload');
const { createNotification } = require('../services/notify');

const router = express.Router();

function formatOrderRow(row) {
  const created = row.created_at ? new Date(row.created_at) : new Date();
  return {
    ...row,
    company_name: row.client_company,
    workshop_name: row.workshop_name || 'Unassigned',
    display_date: `${String(created.getDate()).padLeft ? '' : ''}${String(
      created.getDate()
    ).padStart(2, '0')}/${String(created.getMonth() + 1).padStart(2, '0')}/${created.getFullYear()}`,
    display_time: created.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  };
}

function generateOrderNumber(db) {
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM work_orders').get();
  const nextNum = (countRow ? countRow.cnt : 0) + 1;
  return `WO-2026-${String(nextNum).padStart(3, '0')}`;
}

function ensureOrderAccess(order, user) {
  if (!order) return false;
  if (user.role === 'supplier') return order.supplier_id === user.id;
  if (user.role === 'workshop') return order.workshop_id === user.id;
  return false;
}

router.get('/', authenticateToken, (req, res) => {
  const db = getDb();
  const { status, search, sort = 'newest' } = req.query;

  const where = [];
  const params = [];

  if (req.user.role === 'supplier') {
    where.push('wo.supplier_id = ?');
    params.push(req.user.id);
  } else {
    where.push('wo.workshop_id = ?');
    params.push(req.user.id);
  }

  if (status && status !== 'all') {
    where.push('wo.production_status = ?');
    params.push(String(status));
  }

  if (search && String(search).trim() !== '') {
    const q = `%${String(search).trim()}%`;
    where.push(
      '(wo.order_number LIKE ? OR wo.client_company LIKE ? OR COALESCE(wp.workshop_name, \'\') LIKE ?)'
    );
    params.push(q, q, q);
  }

  let orderBy = 'wo.created_at DESC';
  if (sort === 'oldest') orderBy = 'wo.created_at ASC';
  if (sort === 'status') orderBy = 'wo.production_status ASC, wo.created_at DESC';

  const sql = `
    SELECT wo.*,
           wp.workshop_name,
           sp.company_name AS supplier_company
    FROM work_orders wo
    LEFT JOIN workshop_profiles wp ON wp.user_id = wo.workshop_id
    LEFT JOIN supplier_profiles sp ON sp.user_id = wo.supplier_id
    WHERE ${where.join(' AND ')}
    ORDER BY ${orderBy}
  `;

  const rows = db.prepare(sql).all(...params).map(formatOrderRow);
  res.json({ orders: rows });
});

router.get('/:id', authenticateToken, (req, res) => {
  const db = getDb();
  const order = db
    .prepare(
      `SELECT wo.*, wp.workshop_name, sp.company_name AS supplier_company
       FROM work_orders wo
       LEFT JOIN workshop_profiles wp ON wp.user_id = wo.workshop_id
       LEFT JOIN supplier_profiles sp ON sp.user_id = wo.supplier_id
       WHERE wo.id = ?`
    )
    .get(req.params.id);

  if (!order) return res.status(404).json({ error: 'Work order not found' });
  if (!ensureOrderAccess(order, req.user)) {
    return res.status(403).json({ error: 'Access denied to this work order' });
  }

  const statusHistory = db
    .prepare(
      `SELECT h.*, u.full_name AS changed_by_name
       FROM order_status_history h
       LEFT JOIN users u ON u.id = h.changed_by
       WHERE h.order_id = ?
       ORDER BY h.changed_at ASC`
    )
    .all(order.id);

  const blueprints = db
    .prepare('SELECT * FROM order_blueprints WHERE order_id = ? ORDER BY created_at DESC')
    .all(order.id);

  const pods = db
    .prepare('SELECT * FROM proof_of_delivery WHERE order_id = ? ORDER BY created_at DESC')
    .all(order.id);

  const ledger = db
    .prepare('SELECT * FROM material_ledger WHERE order_id = ? ORDER BY created_at DESC')
    .all(order.id);

  res.json({
    order: formatOrderRow(order),
    statusHistory,
    blueprints,
    pods,
    ledger,
  });
});

router.post('/', authenticateToken, requireRole('supplier'), (req, res) => {
  const {
    workshopId = null,
    clientCompany,
    materialType = 'Alloy Steel',
    materialGrade,
    shape = 'Round',
    lengthMm,
    widthMm = 0,
    diameterMm = 0,
    quantity,
    tolerance = '±0.05 mm',
    heatTreatment = 'Required',
    machiningSpecs = '',
    agreedRate = 0,
    expectedCompletionDate = null,
  } = req.body || {};

  if (!clientCompany || !materialGrade || !lengthMm || !quantity) {
    return res.status(400).json({
      error: 'clientCompany, materialGrade, lengthMm, and quantity are required',
    });
  }
  if (Number(lengthMm) <= 0 || Number(quantity) <= 0) {
    return res.status(400).json({ error: 'lengthMm and quantity must be positive' });
  }

  const db = getDb();
  const orderId = uuidv4();
  const orderNumber = generateOrderNumber(db);

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO work_orders (
        id, order_number, supplier_id, workshop_id, client_company,
        material_type, material_grade, shape, length_mm, width_mm, diameter_mm,
        quantity, tolerance, heat_treatment, machining_specs, agreed_rate,
        expected_completion_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      orderId,
      orderNumber,
      req.user.id,
      workshopId || null,
      String(clientCompany).trim(),
      String(materialType).trim(),
      String(materialGrade).trim(),
      String(shape).trim(),
      Number(lengthMm),
      Number(widthMm || 0),
      Number(diameterMm || 0),
      Number(quantity),
      String(tolerance),
      String(heatTreatment),
      String(machiningSpecs),
      Number(agreedRate || 0),
      expectedCompletionDate || null
    );

    db.prepare(
      `INSERT INTO order_status_history (id, order_id, stage, changed_by, remarks)
       VALUES (?, ?, 'material_dispatched', ?, 'Work order created')`
    ).run(uuidv4(), orderId, req.user.id);

    if (workshopId) {
      createNotification({
        recipientId: workshopId,
        orderId,
        type: 'new_order',
        title: 'New Work Order Assigned',
        body: `${clientCompany} assigned Order #${orderNumber} (${materialGrade}, ${quantity} pcs).`,
      });
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const created = db
    .prepare(
      `SELECT wo.*, wp.workshop_name
       FROM work_orders wo
       LEFT JOIN workshop_profiles wp ON wp.user_id = wo.workshop_id
       WHERE wo.id = ?`
    )
    .get(orderId);
  res.status(201).json({ order: formatOrderRow(created) });
});

router.put('/:id', authenticateToken, requireRole('supplier'), (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Work order not found' });
  if (existing.supplier_id !== req.user.id) {
    return res.status(403).json({ error: 'Only the owning supplier can edit this order' });
  }

  const {
    workshopId,
    clientCompany,
    materialType,
    materialGrade,
    shape,
    lengthMm,
    widthMm,
    diameterMm,
    quantity,
    tolerance,
    heatTreatment,
    machiningSpecs,
    agreedRate,
    expectedCompletionDate,
  } = req.body || {};

  db.prepare(
    `UPDATE work_orders
     SET workshop_id = COALESCE(?, workshop_id),
         client_company = COALESCE(?, client_company),
         material_type = COALESCE(?, material_type),
         material_grade = COALESCE(?, material_grade),
         shape = COALESCE(?, shape),
         length_mm = COALESCE(?, length_mm),
         width_mm = COALESCE(?, width_mm),
         diameter_mm = COALESCE(?, diameter_mm),
         quantity = COALESCE(?, quantity),
         tolerance = COALESCE(?, tolerance),
         heat_treatment = COALESCE(?, heat_treatment),
         machining_specs = COALESCE(?, machining_specs),
         agreed_rate = COALESCE(?, agreed_rate),
         expected_completion_date = COALESCE(?, expected_completion_date),
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    workshopId ?? null,
    clientCompany ?? null,
    materialType ?? null,
    materialGrade ?? null,
    shape ?? null,
    lengthMm !== undefined ? Number(lengthMm) : null,
    widthMm !== undefined ? Number(widthMm) : null,
    diameterMm !== undefined ? Number(diameterMm) : null,
    quantity !== undefined ? Number(quantity) : null,
    tolerance ?? null,
    heatTreatment ?? null,
    machiningSpecs ?? null,
    agreedRate !== undefined ? Number(agreedRate) : null,
    expectedCompletionDate ?? null,
    existing.id
  );

  if (workshopId && workshopId !== existing.workshop_id) {
    createNotification({
      recipientId: workshopId,
      orderId: existing.id,
      type: 'new_order',
      title: 'Work Order Assigned',
      body: `You were assigned Order #${existing.order_number}.`,
    });
  }

  const updated = db
    .prepare(
      `SELECT wo.*, wp.workshop_name
       FROM work_orders wo
       LEFT JOIN workshop_profiles wp ON wp.user_id = wo.workshop_id
       WHERE wo.id = ?`
    )
    .get(existing.id);
  res.json({ order: formatOrderRow(updated) });
});

router.delete('/:id', authenticateToken, requireRole('supplier'), (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Work order not found' });
  if (existing.supplier_id !== req.user.id) {
    return res.status(403).json({ error: 'Access denied' });
  }
  db.prepare('DELETE FROM work_orders WHERE id = ?').run(existing.id);
  res.json({ deleted: true, id: existing.id });
});

router.post(
  '/:id/blueprint',
  authenticateToken,
  requireRole('supplier'),
  blueprintUpload.single('file'),
  (req, res) => {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Work order not found' });
    if (existing.supplier_id !== req.user.id) {
      return res.status(403).json({ error: 'Access denied' });
    }
    if (!req.file) return res.status(400).json({ error: 'Blueprint file is required' });

    const relativePath = `/uploads/blueprints/${req.file.filename}`;
    const bpId = uuidv4();
    db.prepare(
      `INSERT INTO order_blueprints (id, order_id, file_path, file_name, mime_type, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(bpId, existing.id, relativePath, req.file.originalname, req.file.mimetype, req.user.id);

    db.prepare(
      "UPDATE work_orders SET blueprint_path = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(relativePath, existing.id);

    res.status(201).json({
      blueprint: {
        id: bpId,
        order_id: existing.id,
        file_path: relativePath,
        file_name: req.file.originalname,
      },
    });
  }
);

router.post('/:id/accept', authenticateToken, requireRole('workshop'), (req, res) => {
  const db = getDb();
  const order = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Work order not found' });
  if (order.workshop_id !== req.user.id) {
    return res.status(403).json({ error: 'Order is not assigned to your workshop' });
  }

  db.prepare(
    "UPDATE work_orders SET acceptance_status = 'accepted', updated_at = datetime('now') WHERE id = ?"
  ).run(order.id);

  createNotification({
    recipientId: order.supplier_id,
    orderId: order.id,
    type: 'order_accepted',
    title: 'Work Order Accepted',
    body: `Order #${order.order_number} was accepted by the workshop.`,
  });

  res.json({ id: order.id, acceptance_status: 'accepted' });
});

router.post('/:id/reject', authenticateToken, requireRole('workshop'), (req, res) => {
  const db = getDb();
  const order = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Work order not found' });
  if (order.workshop_id !== req.user.id) {
    return res.status(403).json({ error: 'Order is not assigned to your workshop' });
  }

  const remarks = req.body?.remarks || 'Declined by workshop';
  db.prepare(
    "UPDATE work_orders SET acceptance_status = 'rejected', updated_at = datetime('now') WHERE id = ?"
  ).run(order.id);

  createNotification({
    recipientId: order.supplier_id,
    orderId: order.id,
    type: 'order_rejected',
    title: 'Work Order Declined',
    body: `Order #${order.order_number} was declined: ${remarks}`,
  });

  res.json({ id: order.id, acceptance_status: 'rejected', remarks });
});

module.exports = router;
