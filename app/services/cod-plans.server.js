// Plans for the standalone BRIX COD app (new; not part of BRIX Convert).
//
// The plans themselves are app/config/plans.js, the tiers the COD module already
// checks (Free 50 / Lite 250 / Starter 500 / Growth 2,000 / Pro 5,000 / Scale 10,000
// COD orders a month, Enterprise no limit). Every plan has every COD feature.
//
// Local only, test mode: a plan is a row in this app's own database (shops.plan_key).
// Choosing one charges nothing and never touches Shopify billing. Customprinter1's
// real subscriptions belong to brix-bundle-packs.
//
// Usage = COD orders placed this month (COD popup + Partial COD): the
// analytics_daily_rollup view (scripts/setup-db.php). Past the limit, COD pauses on
// the storefront until next month (php/plan_helpers.php, billing.server.js
// isStorefrontPaused).
import { getDb } from './db.server';
import { ensurePlanTables } from './plan-schema.server';
import { PLANS, PLAN_KEYS, isValidPlanKey } from '../config/plans';

export function planCards() {
  return PLAN_KEYS.map((key) => {
    const p = PLANS[key];
    return { key, label: p.label, tagline: p.tagline, monthly: p.price.monthly, annual: p.price.annual, orderCap: p.orderCap, rank: p.rank };
  });
}

export async function getLocalPlan(shop) {
  const db = getDb();
  await ensurePlanTables(db);
  const [[rows], [usage]] = await Promise.all([
    db.execute('SELECT plan_key, updated_at FROM shops WHERE shop_domain = ? LIMIT 1', [shop]),
    db.execute(
      "SELECT COALESCE(SUM(billable_order_count), 0) AS total FROM analytics_daily_rollup WHERE shop_domain = ? AND date >= DATE_FORMAT(NOW(), '%Y-%m-01')",
      [shop],
    ),
  ]);
  const planKey = isValidPlanKey(rows[0]?.plan_key) ? rows[0].plan_key : 'free';
  const cap = PLANS[planKey].orderCap;
  const used = Number(usage[0]?.total || 0);
  return { planKey, used, cap, paused: cap !== null && used >= cap };
}

export async function setLocalPlan(shop, planKey) {
  if (!isValidPlanKey(planKey)) throw new Error('Unknown plan');
  const db = getDb();
  await ensurePlanTables(db);
  await db.execute(
    `INSERT INTO shops (shop_domain, plan_key, plan_name, pending_plan_key, billing_interval, plan_synced_at, updated_at)
     VALUES (?, ?, ?, NULL, 'monthly', NOW(), NOW())
     ON DUPLICATE KEY UPDATE plan_key = VALUES(plan_key), plan_name = VALUES(plan_name), pending_plan_key = NULL,
       billing_interval = 'monthly', plan_synced_at = NOW(), updated_at = NOW()`,
    [shop, planKey, PLANS[planKey].label],
  );
}
