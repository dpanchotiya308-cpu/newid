const express = require('express');
const { v4: uuidv4 } = require('uuid');
const env = require('../config/env');
const { getDb, query } = require('../db/database');
const { authenticateToken, requireRole } = require('../middleware/auth');

const router = express.Router();

router.get('/', authenticateToken, async (req, res, next) => {
  try {
    const filterCol = req.user.role === 'supplier' ? 'wo.supplier_id' : 'wo.workshop_id';
    let records;

    if (env.dbDriver === 'postgres') {
      const { rows } = await query(
        `SELECT ml.*, wo.order_number, wo.client_company, wo.material_grade
         FROM material_ledger ml
         JOIN work_orders wo ON wo.id = ml.order_id
         WHERE ${filterCol} = $1
         ORDER BY ml.created_at DESC`,
        [req.user.id]
      );
      records = rows;
    } else {
      const db = getDb();
      records = db
        .prepare(
          `SELECT ml.*, wo.order_number, wo.client_company, wo.material_grade
           FROM material_ledger ml
           JOIN work_orders wo ON wo.id = ml.order_id
           WHERE ${filterCol} = ?
           ORDER BY ml.created_at DESC`
        )
        .all(req.user.id);
    }

    const summary = records.reduce(
      (acc, r) => {
        acc.totalIssued += Number(r.issued_weight_kg || 0);
        acc.totalFinished += Number(r.finished_weight_kg || 0);
        acc.totalScrap += Number(r.scrap_weight_kg || 0);
        acc.totalOffcut += Number(r.usable_offcut_weight_kg || 0);
        return acc;
      },
      { totalIssued: 0, totalFinished: 0, totalScrap: 0, totalOffcut: 0 }
    );

    res.json({ records, summary });
  } catch (err) {
    next(err);
  }
});

router.post('/:orderId', authenticateToken, requireRole('workshop'), async (req, res, next) => {
  try {
    const {
      issuedWeightKg,
      receivedWeightKg,
      scrapWeightKg,
      usableOffcutWeightKg,
      finishedWeightKg,
    } = req.body || {};

    const issued = Number(issuedWeightKg);
    const received = Number(receivedWeightKg ?? issued);
    const scrap = Number(scrapWeightKg ?? 0);
    const offcut = Number(usableOffcutWeightKg ?? 0);

    if (Number.isNaN(issued) || issued <= 0) {
      return res.status(400).json({ error: 'issuedWeightKg must be greater than 0' });
    }
    if (received < 0 || scrap < 0 || offcut < 0) {
      return res.status(400).json({ error: 'Material weights cannot be negative' });
    }
    if (scrap + offcut > issued) {
      return res.status(400).json({ error: 'Scrap + usable offcut cannot exceed issued material weight' });
    }

    const finished =
      finishedWeightKg !== undefined
        ? Number(finishedWeightKg)
        : Number((issued - scrap - offcut).toFixed(2));
    if (finished < 0) {
      return res.status(400).json({ error: 'finishedWeightKg cannot be negative' });
    }

    const accounted = finished + scrap + offcut;
    const yieldPct = Number(((finished / issued) * 100).toFixed(2));
    const scrapPct = Number(((scrap / issued) * 100).toFixed(2));
    const offcutPct = Number(((offcut / issued) * 100).toFixed(2));
    const reconciliationStatus = Math.abs(issued - accounted) < 0.05 ? 'reconciled' : 'variance';
    const id = uuidv4();

    if (env.dbDriver === 'postgres') {
      const orderRes = await query('SELECT * FROM work_orders WHERE id = $1', [
        req.params.orderId,
      ]);
      const order = orderRes.rows[0];
      if (!order) return res.status(404).json({ error: 'Work order not found' });
      if (order.workshop_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

      const { rows } = await query(
        `INSERT INTO material_ledger (
          id, order_id, workshop_id, issued_weight_kg, received_weight_kg,
          finished_weight_kg, scrap_weight_kg, usable_offcut_weight_kg,
          yield_percentage, scrap_percentage, offcut_percentage,
          reconciliation_status, recorded_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        RETURNING *`,
        [
          id,
          order.id,
          req.user.id,
          issued,
          received,
          finished,
          scrap,
          offcut,
          yieldPct,
          scrapPct,
          offcutPct,
          reconciliationStatus,
          req.user.id,
        ]
      );
      return res.status(201).json({ record: rows[0] });
    }

    const db = getDb();
    const order = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.orderId);
    if (!order) return res.status(404).json({ error: 'Work order not found' });
    if (order.workshop_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });

    db.prepare(
      `INSERT INTO material_ledger (
        id, order_id, workshop_id, issued_weight_kg, received_weight_kg,
        finished_weight_kg, scrap_weight_kg, usable_offcut_weight_kg,
        yield_percentage, scrap_percentage, offcut_percentage,
        reconciliation_status, recorded_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      order.id,
      req.user.id,
      issued,
      received,
      finished,
      scrap,
      offcut,
      yieldPct,
      scrapPct,
      offcutPct,
      reconciliationStatus,
      req.user.id
    );

    const created = db.prepare('SELECT * FROM material_ledger WHERE id = ?').get(id);
    res.status(201).json({ record: created });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
