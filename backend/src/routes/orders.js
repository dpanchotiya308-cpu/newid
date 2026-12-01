const express = require('express');
const { v4: uuidv4 } = require('uuid');
const env = require('../config/env');
const { getDb, query, withTransaction } = require('../db/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const {
  blueprintUpload,
  isPdfFileSignature,
  safeUnlink,
} = require('../middleware/upload');
const { createNotification } = require('../services/notify');

const router = express.Router();

function formatOrderRow(row) {
  const created = row.created_at ? new Date(row.created_at) : new Date();
  return {
    ...row,
    company_name: row.client_company,
    workshop_name: row.workshop_name || 'Unassigned',
    display_date: `${String(created.getDate()).padStart(2, '0')}/${String(
      created.getMonth() + 1
    ).padStart(2, '0')}/${created.getFullYear()}`,
    display_time: created.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  };
}

function generateOrderNumberSqlite(db) {
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM work_orders').get();
  const nextNum = (countRow ? countRow.cnt : 0) + 1;
  return `WO-2026-${String(nextNum).padStart(3, '0')}`;
}

async function generateOrderNumberPg(client) {
  const { rows } = await client.query('SELECT COUNT(*)::int AS cnt FROM work_orders');
  const nextNum = (rows[0]?.cnt || 0) + 1;
  return `WO-2026-${String(nextNum).padStart(3, '0')}`;
}

function ensureOrderAccess(order, user) {
  if (!order) return false;
  if (user.role === 'supplier') return order.supplier_id === user.id;
  if (user.role === 'workshop') return order.workshop_id === user.id;
  return false;
}

router.get('/', authenticateToken, async (req, res, next) => {
  try {
    const { status, search, sort = 'newest' } = req.query;

    let orderBy = 'wo.created_at DESC';
    if (sort === 'oldest') orderBy = 'wo.created_at ASC';
    if (sort === 'status') orderBy = 'wo.production_status ASC, wo.created_at DESC';

    if (env.dbDriver === 'postgres') {
      const where = [];
      const params = [];
      let idx = 1;

      if (req.user.role === 'supplier') {
        where.push(`wo.supplier_id = $${idx++}`);
        params.push(req.user.id);
      } else {
        where.push(`wo.workshop_id = $${idx++}`);
        params.push(req.user.id);
      }

      if (status && status !== 'all') {
        where.push(`wo.production_status = $${idx++}`);
        params.push(String(status));
      }

      if (search && String(search).trim() !== '') {
        const q = `%${String(search).trim()}%`;
        const p1 = `$${idx++}`;
        const p2 = `$${idx++}`;
        const p3 = `$${idx++}`;
        where.push(
          `(wo.order_number ILIKE ${p1} OR wo.client_company ILIKE ${p2} OR COALESCE(wp.workshop_name, '') ILIKE ${p3})`
        );
        params.push(q, q, q);
      }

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
      const { rows } = await query(sql, params);
      return res.json({ orders: rows.map(formatOrderRow) });
    }

    const db = getDb();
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
        "(wo.order_number LIKE ? OR wo.client_company LIKE ? OR COALESCE(wp.workshop_name, '') LIKE ?)"
      );
      params.push(q, q, q);
    }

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
  } catch (err) {
    next(err);
  }
});

router.get('/:id', authenticateToken, async (req, res, next) => {
  try {
    if (env.dbDriver === 'postgres') {
      const orderRes = await query(
        `SELECT wo.*, wp.workshop_name, sp.company_name AS supplier_company
         FROM work_orders wo
         LEFT JOIN workshop_profiles wp ON wp.user_id = wo.workshop_id
         LEFT JOIN supplier_profiles sp ON sp.user_id = wo.supplier_id
         WHERE wo.id = $1`,
        [req.params.id]
      );
      const order = orderRes.rows[0];
      if (!order) return res.status(404).json({ error: 'Work order not found' });
      if (!ensureOrderAccess(order, req.user)) {
        return res.status(403).json({ error: 'Access denied to this work order' });
      }

      const [histRes, bpRes, podRes, ledRes] = await Promise.all([
        query(
          `SELECT h.*, u.full_name AS changed_by_name
           FROM order_status_history h
           LEFT JOIN users u ON u.id = h.changed_by
           WHERE h.order_id = $1
           ORDER BY h.changed_at ASC`,
          [order.id]
        ),
        query(
          'SELECT * FROM order_blueprints WHERE order_id = $1 ORDER BY created_at DESC',
          [order.id]
        ),
        query(
          'SELECT * FROM proof_of_delivery WHERE order_id = $1 ORDER BY created_at DESC',
          [order.id]
        ),
        query(
          'SELECT * FROM material_ledger WHERE order_id = $1 ORDER BY created_at DESC',
          [order.id]
        ),
      ]);

      return res.json({
        order: formatOrderRow(order),
        statusHistory: histRes.rows,
        blueprints: bpRes.rows,
        pods: podRes.rows,
        ledger: ledRes.rows,
      });
    }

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
  } catch (err) {
    next(err);
  }
});

router.post('/', authenticateToken, requireRole('supplier'), async (req, res, next) => {
  try {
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

    const orderId = uuidv4();

    if (env.dbDriver === 'postgres') {
      await withTransaction(async (client) => {
        const orderNumber = await generateOrderNumberPg(client);
        await client.query(
          `INSERT INTO work_orders (
            id, order_number, supplier_id, workshop_id, client_company,
            material_type, material_grade, shape, length_mm, width_mm, diameter_mm,
            quantity, tolerance, heat_treatment, machining_specs, agreed_rate,
            expected_completion_date
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
          [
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
            expectedCompletionDate || null,
          ]
        );

        await client.query(
          `INSERT INTO order_status_history (id, order_id, stage, changed_by, remarks)
           VALUES ($1, $2, 'material_dispatched', $3, 'Work order created')`,
          [uuidv4(), orderId, req.user.id]
        );

        if (workshopId) {
          await createNotification({
            recipientId: workshopId,
            orderId,
            type: 'new_order',
            title: 'New Work Order Assigned',
            body: `${clientCompany} assigned Order #${orderNumber} (${materialGrade}, ${quantity} pcs).`,
            client,
          });
        }
      });

      const createdRes = await query(
        `SELECT wo.*, wp.workshop_name
         FROM work_orders wo
         LEFT JOIN workshop_profiles wp ON wp.user_id = wo.workshop_id
         WHERE wo.id = $1`,
        [orderId]
      );
      return res.status(201).json({ order: formatOrderRow(createdRes.rows[0]) });
    }

    const db = getDb();
    const orderNumber = generateOrderNumberSqlite(db);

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
        await createNotification({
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
  } catch (err) {
    next(err);
  }
});

router.put('/:id', authenticateToken, requireRole('supplier'), async (req, res, next) => {
  try {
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

    if (env.dbDriver === 'postgres') {
      const existingRes = await query('SELECT * FROM work_orders WHERE id = $1', [req.params.id]);
      const existing = existingRes.rows[0];
      if (!existing) return res.status(404).json({ error: 'Work order not found' });
      if (existing.supplier_id !== req.user.id) {
        return res.status(403).json({ error: 'Only the owning supplier can edit this order' });
      }

      await query(
        `UPDATE work_orders
         SET workshop_id = COALESCE($1, workshop_id),
             client_company = COALESCE($2, client_company),
             material_type = COALESCE($3, material_type),
             material_grade = COALESCE($4, material_grade),
             shape = COALESCE($5, shape),
             length_mm = COALESCE($6, length_mm),
             width_mm = COALESCE($7, width_mm),
             diameter_mm = COALESCE($8, diameter_mm),
             quantity = COALESCE($9, quantity),
             tolerance = COALESCE($10, tolerance),
             heat_treatment = COALESCE($11, heat_treatment),
             machining_specs = COALESCE($12, machining_specs),
             agreed_rate = COALESCE($13, agreed_rate),
             expected_completion_date = COALESCE($14, expected_completion_date),
             updated_at = NOW()
         WHERE id = $15`,
        [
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
          existing.id,
        ]
      );

      if (workshopId && workshopId !== existing.workshop_id) {
        await createNotification({
          recipientId: workshopId,
          orderId: existing.id,
          type: 'new_order',
          title: 'Work Order Assigned',
          body: `You were assigned Order #${existing.order_number}.`,
        });
      }

      const updatedRes = await query(
        `SELECT wo.*, wp.workshop_name
         FROM work_orders wo
         LEFT JOIN workshop_profiles wp ON wp.user_id = wo.workshop_id
         WHERE wo.id = $1`,
        [existing.id]
      );
      return res.json({ order: formatOrderRow(updatedRes.rows[0]) });
    }

    const db = getDb();
    const existing = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Work order not found' });
    if (existing.supplier_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the owning supplier can edit this order' });
    }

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
      await createNotification({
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
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', authenticateToken, requireRole('supplier'), async (req, res, next) => {
  try {
    if (env.dbDriver === 'postgres') {
      const existingRes = await query('SELECT * FROM work_orders WHERE id = $1', [req.params.id]);
      const existing = existingRes.rows[0];
      if (!existing) return res.status(404).json({ error: 'Work order not found' });
      if (existing.supplier_id !== req.user.id) {
        return res.status(403).json({ error: 'Access denied' });
      }
      await query('DELETE FROM work_orders WHERE id = $1', [existing.id]);
      return res.json({ deleted: true, id: existing.id });
    }

    const db = getDb();
    const existing = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Work order not found' });
    if (existing.supplier_id !== req.user.id) {
      return res.status(403).json({ error: 'Access denied' });
    }
    db.prepare('DELETE FROM work_orders WHERE id = ?').run(existing.id);
    res.json({ deleted: true, id: existing.id });
  } catch (err) {
    next(err);
  }
});

async function requireOwnedSupplierOrder(req, res, next) {
  try {
    let existing;
    if (env.dbDriver === 'postgres') {
      const { rows } = await query('SELECT * FROM work_orders WHERE id = $1', [req.params.id]);
      existing = rows[0];
    } else {
      const db = getDb();
      existing = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.id);
    }

    if (!existing) return res.status(404).json({ error: 'Work order not found' });
    if (existing.supplier_id !== req.user.id) {
      return res.status(403).json({ error: 'Access denied' });
    }
    req.workOrder = existing;
    next();
  } catch (err) {
    next(err);
  }
}

router.post(
  '/:id/blueprint',
  authenticateToken,
  requireRole('supplier'),
  requireOwnedSupplierOrder,
  blueprintUpload.single('file'),
  async (req, res, next) => {
    if (!req.file) return res.status(400).json({ error: 'Blueprint file is required' });

    if (!isPdfFileSignature(req.file.path)) {
      safeUnlink(req.file.path);
      return res.status(400).json({ error: 'Invalid PDF file content' });
    }

    const existing = req.workOrder;
    const relativePath = `/uploads/blueprints/${req.file.filename}`;
    const bpId = uuidv4();

    if (env.dbDriver === 'postgres') {
      try {
        await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO order_blueprints (id, order_id, file_path, file_name, mime_type, uploaded_by)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [bpId, existing.id, relativePath, req.file.originalname, req.file.mimetype, req.user.id]
          );

          await client.query(
            'UPDATE work_orders SET blueprint_path = $1, updated_at = NOW() WHERE id = $2',
            [relativePath, existing.id]
          );
        });
      } catch (err) {
        safeUnlink(req.file.path);
        return next(err);
      }

      return res.status(201).json({
        blueprint: {
          id: bpId,
          order_id: existing.id,
          file_path: relativePath,
          file_name: req.file.originalname,
        },
      });
    }

    const db = getDb();
    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO order_blueprints (id, order_id, file_path, file_name, mime_type, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(bpId, existing.id, relativePath, req.file.originalname, req.file.mimetype, req.user.id);

      db.prepare(
        "UPDATE work_orders SET blueprint_path = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(relativePath, existing.id);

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

router.post('/:id/accept', authenticateToken, requireRole('workshop'), async (req, res, next) => {
  try {
    if (env.dbDriver === 'postgres') {
      const { rows } = await query('SELECT * FROM work_orders WHERE id = $1', [req.params.id]);
      const order = rows[0];
      if (!order) return res.status(404).json({ error: 'Work order not found' });
      if (order.workshop_id !== req.user.id) {
        return res.status(403).json({ error: 'Order is not assigned to your workshop' });
      }

      await query(
        "UPDATE work_orders SET acceptance_status = 'accepted', updated_at = NOW() WHERE id = $1",
        [order.id]
      );

      await createNotification({
        recipientId: order.supplier_id,
        orderId: order.id,
        type: 'order_accepted',
        title: 'Work Order Accepted',
        body: `Order #${order.order_number} was accepted by the workshop.`,
      });

      return res.json({ id: order.id, acceptance_status: 'accepted' });
    }

    const db = getDb();
    const order = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.id);
    if (!order) return res.status(404).json({ error: 'Work order not found' });
    if (order.workshop_id !== req.user.id) {
      return res.status(403).json({ error: 'Order is not assigned to your workshop' });
    }

    db.prepare(
      "UPDATE work_orders SET acceptance_status = 'accepted', updated_at = datetime('now') WHERE id = ?"
    ).run(order.id);

    await createNotification({
      recipientId: order.supplier_id,
      orderId: order.id,
      type: 'order_accepted',
      title: 'Work Order Accepted',
      body: `Order #${order.order_number} was accepted by the workshop.`,
    });

    res.json({ id: order.id, acceptance_status: 'accepted' });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reject', authenticateToken, requireRole('workshop'), async (req, res, next) => {
  try {
    const remarks = req.body?.remarks || 'Declined by workshop';

    if (env.dbDriver === 'postgres') {
      const { rows } = await query('SELECT * FROM work_orders WHERE id = $1', [req.params.id]);
      const order = rows[0];
      if (!order) return res.status(404).json({ error: 'Work order not found' });
      if (order.workshop_id !== req.user.id) {
        return res.status(403).json({ error: 'Order is not assigned to your workshop' });
      }

      await query(
        "UPDATE work_orders SET acceptance_status = 'rejected', updated_at = NOW() WHERE id = $1",
        [order.id]
      );

      await createNotification({
        recipientId: order.supplier_id,
        orderId: order.id,
        type: 'order_rejected',
        title: 'Work Order Declined',
        body: `Order #${order.order_number} was declined: ${remarks}`,
      });

      return res.json({ id: order.id, acceptance_status: 'rejected', remarks });
    }

    const db = getDb();
    const order = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.id);
    if (!order) return res.status(404).json({ error: 'Work order not found' });
    if (order.workshop_id !== req.user.id) {
      return res.status(403).json({ error: 'Order is not assigned to your workshop' });
    }

    db.prepare(
      "UPDATE work_orders SET acceptance_status = 'rejected', updated_at = datetime('now') WHERE id = ?"
    ).run(order.id);

    await createNotification({
      recipientId: order.supplier_id,
      orderId: order.id,
      type: 'order_rejected',
      title: 'Work Order Declined',
      body: `Order #${order.order_number} was declined: ${remarks}`,
    });

    res.json({ id: order.id, acceptance_status: 'rejected', remarks });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
