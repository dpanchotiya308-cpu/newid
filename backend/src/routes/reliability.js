const express = require('express');
const { getDb } = require('../db/database');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

function computeWorkshopReliability(db, workshopUserId) {
  const profile = db
    .prepare('SELECT * FROM workshop_profiles WHERE user_id = ?')
    .get(workshopUserId);
  if (!profile) return null;

  const orders = db
    .prepare("SELECT * FROM work_orders WHERE workshop_id = ? AND acceptance_status != 'rejected'")
    .all(workshopUserId);

  const completedOrders = orders.filter(
    (o) => o.production_status === 'ready_for_quality_assembly'
  );
  let onTimeCount = 0;
  let delayedCount = 0;

  for (const o of completedOrders) {
    if (o.expected_completion_date && o.completed_at) {
      if (new Date(o.completed_at) <= new Date(o.expected_completion_date)) {
        onTimeCount++;
      } else {
        delayedCount++;
      }
    } else {
      onTimeCount++;
    }
  }

  const onTimePct =
    completedOrders.length > 0
      ? Number(((onTimeCount / completedOrders.length) * 100).toFixed(1))
      : 100.0;

  const scrapStats = db
    .prepare(
      'SELECT AVG(scrap_percentage) AS avg_scrap, AVG(yield_percentage) AS avg_yield FROM material_ledger WHERE workshop_id = ?'
    )
    .get(workshopUserId);

  const avgScrapPct = Number((scrapStats?.avg_scrap ?? 0).toFixed(2));
  const avgYieldPct = Number((scrapStats?.avg_yield ?? 100).toFixed(2));

  const podStats = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN approval_status = 'approved' THEN 1 ELSE 0 END) AS approved
       FROM proof_of_delivery
       WHERE submitted_by = ?`
    )
    .get(workshopUserId);

  const podTotal = podStats?.total || 0;
  const podApproved = podStats?.approved || 0;
  const podApprovalRate =
    podTotal > 0 ? Number(((podApproved / podTotal) * 100).toFixed(1)) : 100.0;

  // Transparent weighted formula: 45% on-time + 35% PoD quality adherence + 20% material yield
  const reliabilityScore = Number(
    (0.45 * onTimePct + 0.35 * podApprovalRate + 0.2 * avgYieldPct).toFixed(1)
  );

  let capabilities = [];
  try {
    capabilities = JSON.parse(profile.machine_capabilities || '[]');
  } catch {
    capabilities = [];
  }

  return {
    workshopId: workshopUserId,
    workshopName: profile.workshop_name,
    ownerName: profile.owner_name,
    machineCapabilities: capabilities,
    totalAssignedOrders: orders.length,
    completedOrders: completedOrders.length,
    onTimeDeliveries: onTimeCount,
    delayedOrders: delayedCount,
    onTimeDeliveryPercentage: onTimePct,
    avgScrapPercentage: avgScrapPct,
    qualityAdherencePercentage: podApprovalRate,
    podApprovedCount: podApproved,
    podTotalCount: podTotal,
    reliabilityScore,
  };
}

router.get('/workshops', authenticateToken, (_req, res) => {
  const db = getDb();
  const workshops = db.prepare('SELECT user_id FROM workshop_profiles').all();
  const scorecards = workshops
    .map((w) => computeWorkshopReliability(db, w.user_id))
    .filter(Boolean);
  res.json({ scorecards });
});

router.get('/workshops/:workshopId', authenticateToken, (req, res) => {
  const db = getDb();
  const scorecard = computeWorkshopReliability(db, req.params.workshopId);
  if (!scorecard) return res.status(404).json({ error: 'Workshop not found' });
  res.json({ scorecard });
});

module.exports = router;
