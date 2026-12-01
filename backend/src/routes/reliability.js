const express = require('express');
const env = require('../config/env');
const { getDb, query } = require('../db/database');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

function normalizeCapabilities(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function computeWorkshopReliability(workshopUserId) {
  let profile;
  let orders;
  let scrapStats;
  let podStats;

  if (env.dbDriver === 'postgres') {
    const profileRes = await query('SELECT * FROM workshop_profiles WHERE user_id = $1', [
      workshopUserId,
    ]);
    profile = profileRes.rows[0];
    if (!profile) return null;

    const [ordersRes, scrapRes, podRes] = await Promise.all([
      query(
        "SELECT * FROM work_orders WHERE workshop_id = $1 AND acceptance_status != 'rejected'",
        [workshopUserId]
      ),
      query(
        'SELECT AVG(scrap_percentage)::float8 AS avg_scrap, AVG(yield_percentage)::float8 AS avg_yield FROM material_ledger WHERE workshop_id = $1',
        [workshopUserId]
      ),
      query(
        `SELECT COUNT(*)::int AS total,
                COALESCE(SUM(CASE WHEN approval_status = 'approved' THEN 1 ELSE 0 END), 0)::int AS approved
         FROM proof_of_delivery
         WHERE submitted_by = $1`,
        [workshopUserId]
      ),
    ]);
    orders = ordersRes.rows;
    scrapStats = scrapRes.rows[0];
    podStats = podRes.rows[0];
  } else {
    const db = getDb();
    profile = db
      .prepare('SELECT * FROM workshop_profiles WHERE user_id = ?')
      .get(workshopUserId);
    if (!profile) return null;

    orders = db
      .prepare("SELECT * FROM work_orders WHERE workshop_id = ? AND acceptance_status != 'rejected'")
      .all(workshopUserId);

    scrapStats = db
      .prepare(
        'SELECT AVG(scrap_percentage) AS avg_scrap, AVG(yield_percentage) AS avg_yield FROM material_ledger WHERE workshop_id = ?'
      )
      .get(workshopUserId);

    podStats = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN approval_status = 'approved' THEN 1 ELSE 0 END) AS approved
         FROM proof_of_delivery
         WHERE submitted_by = ?`
      )
      .get(workshopUserId);
  }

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

  const avgScrapPct = Number(Number(scrapStats?.avg_scrap ?? 0).toFixed(2));
  const avgYieldPct = Number(Number(scrapStats?.avg_yield ?? 100).toFixed(2));

  const podTotal = Number(podStats?.total ?? 0);
  const podApproved = Number(podStats?.approved ?? 0);
  const podApprovalRate =
    podTotal > 0 ? Number(((podApproved / podTotal) * 100).toFixed(1)) : 100.0;

  // Transparent weighted formula: 45% on-time + 35% PoD quality adherence + 20% material yield
  const reliabilityScore = Number(
    (0.45 * onTimePct + 0.35 * podApprovalRate + 0.2 * avgYieldPct).toFixed(1)
  );

  return {
    workshopId: workshopUserId,
    workshopName: profile.workshop_name,
    ownerName: profile.owner_name,
    machineCapabilities: normalizeCapabilities(profile.machine_capabilities),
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

router.get('/workshops', authenticateToken, async (_req, res, next) => {
  try {
    let workshops;
    if (env.dbDriver === 'postgres') {
      const { rows } = await query('SELECT user_id FROM workshop_profiles');
      workshops = rows;
    } else {
      const db = getDb();
      workshops = db.prepare('SELECT user_id FROM workshop_profiles').all();
    }

    const scorecards = (
      await Promise.all(workshops.map((w) => computeWorkshopReliability(w.user_id)))
    ).filter(Boolean);
    res.json({ scorecards });
  } catch (err) {
    next(err);
  }
});

router.get('/workshops/:workshopId', authenticateToken, async (req, res, next) => {
  try {
    const scorecard = await computeWorkshopReliability(req.params.workshopId);
    if (!scorecard) return res.status(404).json({ error: 'Workshop not found' });
    res.json({ scorecard });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
