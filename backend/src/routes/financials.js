const express = require('express');
const env = require('../config/env');
const { getDb, query } = require('../db/database');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

router.get('/summary', authenticateToken, async (req, res, next) => {
  try {
    const filterCol = req.user.role === 'supplier' ? 'supplier_id' : 'workshop_id';
    let orders;

    if (env.dbDriver === 'postgres') {
      const { rows } = await query(
        `SELECT id, order_number, client_company, quantity, completed_quantity, agreed_rate, production_status, acceptance_status
         FROM work_orders
         WHERE ${filterCol} = $1 AND acceptance_status != 'rejected'`,
        [req.user.id]
      );
      orders = rows;
    } else {
      const db = getDb();
      orders = db
        .prepare(
          `SELECT id, order_number, client_company, quantity, completed_quantity, agreed_rate, production_status, acceptance_status
           FROM work_orders
           WHERE ${filterCol} = ? AND acceptance_status != 'rejected'`
        )
        .all(req.user.id);
    }

    let totalMachiningFee = 0;
    let completedJobAmount = 0;
    let pendingPayout = 0;

    const breakdown = orders.map((o) => {
      const rate = Number(o.agreed_rate || 0);
      const qty = Number(o.quantity || 0);
      const totalFee = Number((rate * qty).toFixed(2));
      const isCompleted = o.production_status === 'ready_for_quality_assembly';
      const completedQty = isCompleted ? Number(o.completed_quantity || qty) : 0;
      const completedAmt = Number((rate * completedQty).toFixed(2));
      const pendingAmt = Number((totalFee - completedAmt).toFixed(2));

      totalMachiningFee += totalFee;
      completedJobAmount += completedAmt;
      pendingPayout += pendingAmt > 0 ? pendingAmt : 0;

      return {
        orderId: o.id,
        orderNumber: o.order_number,
        clientCompany: o.client_company,
        perPieceRate: rate,
        quantity: qty,
        completedQuantity: completedQty,
        totalMachiningFee: totalFee,
        completedJobAmount: completedAmt,
        pendingPayout: pendingAmt > 0 ? pendingAmt : 0,
        status: o.production_status,
      };
    });

    res.json({
      summary: {
        totalMachiningFee: Number(totalMachiningFee.toFixed(2)),
        completedJobAmount: Number(completedJobAmount.toFixed(2)),
        pendingPayout: Number(pendingPayout.toFixed(2)),
        workshopEarnings: Number(completedJobAmount.toFixed(2)),
      },
      orders: breakdown,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
