// COD analytics for the standalone BRIX COD app (new; not part of BRIX Convert).
//
// Everything comes from this app's own local database and the store's own Shopify orders:
//   cod_orders / partial_cod_orders  COD orders placed (loadCodOrders / loadPartialCodOrders add
//                                    Shopify's live payment and fulfilment status)
//   cod_funnel_events                steps shoppers reached in the COD popup, and payment
//                                    choices on product pages (php/cod_events.php, counted by
//                                    the app embed only with the shopper's analytics consent)
import { getDb } from './db.server';
import { loadCodOrders, COD_ORDERS_VIEW_MAX } from './cod.server';
import { loadPartialCodOrders } from './partial-cod.server';

// The COD popup's steps, in order (brix_cod.js fires each at most once per popup).
export const FUNNEL_STEPS = [
  { key: 'popup_opened', label: 'Opened the COD popup' },
  { key: 'otp_verified', label: 'Verified phone (OTP)', otpOnly: true },
  { key: 'address_added', label: 'Entered address' },
  { key: 'payment_step', label: 'Reached order review' },
  { key: 'order_placed', label: 'Placed the order' },
];

export const SOURCES = { drawer: 'Cart drawer', product: 'Product page', combo: 'Combo page' };

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const pct = (part, whole) => (whole > 0 ? (part / whole) * 100 : null);
const change = (now, before) => (before > 0 ? ((now - before) / before) * 100 : null);

/** COD orders and their value in [startMs, endMs), straight from the database (no Shopify call). */
async function orderTotals(db, shop, startMs, endMs) {
  const window = [shop, Math.floor(startMs / 1000), Math.floor(endMs / 1000)];
  const [[cod], [partial]] = await Promise.all([
    db.execute(
      `SELECT COUNT(*) AS orders, COALESCE(SUM(total), 0) AS value FROM cod_orders
        WHERE shop = ? AND status = 'placed' AND created_at >= FROM_UNIXTIME(?) AND created_at < FROM_UNIXTIME(?)`, window),
    db.execute(
      `SELECT COUNT(*) AS orders, COALESCE(SUM(expected_total), 0) AS value FROM partial_cod_orders
        WHERE shop = ? AND order_id IS NOT NULL AND status IN ('processing', 'done', 'failed')
          AND created_at >= FROM_UNIXTIME(?) AND created_at < FROM_UNIXTIME(?)`, window),
  ]);
  return { orders: num(cod[0]?.orders) + num(partial[0]?.orders), value: num(cod[0]?.value) + num(partial[0]?.value) };
}

async function funnelCounts(db, shop, startMs, endMs) {
  const [rows] = await db.execute(
    `SELECT event, detail, COUNT(*) AS n, COALESCE(SUM(value), 0) AS value FROM cod_funnel_events
      WHERE shop = ? AND created_at >= FROM_UNIXTIME(?) AND created_at < FROM_UNIXTIME(?)
      GROUP BY event, detail`,
    [shop, Math.floor(startMs / 1000), Math.floor(endMs / 1000)],
  );
  return rows;
}

/** Where an order is after it was placed: Shopify order webhooks (lifecycle), else its live fulfilment. */
function deliveryOf(o) {
  if (o.lifecycle && o.lifecycle !== 'placed') return o.lifecycle;
  if (o.status === 'cancelled') return 'cancelled';
  if (['FULFILLED', 'PARTIALLY_FULFILLED'].includes(o.fulfillment)) return 'shipped';
  return 'placed';
}

/**
 * Everything the Analytics page shows for the date filter's period (`range` from
 * resolveCodRange), compared with the period of the same length just before it.
 */
export async function loadCodAnalytics(admin, shop, range, { otpOn = false } = {}) {
  const db = getDb();
  const { startMs, endMs } = range;
  const prevStart = startMs - (endMs - startMs);
  const warnings = [];

  const [cod, partial, before, funnelRows] = await Promise.all([
    loadCodOrders(admin, shop, { limit: COD_ORDERS_VIEW_MAX, startMs, endMs }),
    loadPartialCodOrders(admin, shop, { startMs, endMs, limit: COD_ORDERS_VIEW_MAX })
      .catch((e) => { console.warn('[analytics] partial COD orders:', e?.message); return []; }),
    orderTotals(db, shop, prevStart, startMs)
      .catch((e) => { console.warn('[analytics] previous period:', e?.message); warnings.push('previous'); return null; }),
    funnelCounts(db, shop, startMs, endMs)
      .catch((e) => { console.warn('[analytics] funnel:', e?.message); warnings.push('funnel'); return []; }),
  ]);

  const orders = [...cod.orders, ...partial]
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const totalInPeriod = num(cod.total) + partial.length;
  const cut = totalInPeriod > orders.length;

  // Headline numbers, against the previous period.
  const value = orders.reduce((s, o) => s + num(o.total), 0);
  const aov = orders.length ? value / orders.length : 0;
  const prevAov = before && before.orders ? before.value / before.orders : 0;
  const verified = cod.orders.filter((o) => o.phoneVerified).length;
  const kpis = {
    orders: { value: totalInPeriod, change: before ? change(totalInPeriod, before.orders) : null, before: before?.orders ?? null },
    value: { value, change: before && !cut ? change(value, before.value) : null, before: before?.value ?? null },
    aov: { value: aov, change: before && !cut ? change(aov, prevAov) : null, before: before ? prevAov : null },
    verified: { value: pct(verified, cod.orders.length), count: verified, of: cod.orders.length },
  };

  // Payment and delivery, as Shopify reports them now.
  const count = (fn) => orders.filter(fn).length;
  const outcome = {
    total: orders.length,
    payment: [
      { key: 'pending', label: 'Cash still to collect', n: count((o) => o.status === 'pending') },
      { key: 'paid', label: 'Paid', n: count((o) => o.status === 'paid') },
      { key: 'cancelled', label: 'Cancelled or refunded', n: count((o) => o.status === 'cancelled') },
      { key: 'unknown', label: 'Status not available', n: count((o) => !['pending', 'paid', 'cancelled'].includes(o.status)) },
    ].filter((r) => r.n > 0 || r.key !== 'unknown'),
    delivery: [
      { key: 'placed', label: 'Not shipped yet', n: count((o) => deliveryOf(o) === 'placed') },
      { key: 'shipped', label: 'Shipped', n: count((o) => deliveryOf(o) === 'shipped') },
      { key: 'delivered', label: 'Delivered', n: count((o) => ['delivered', 'paid'].includes(deliveryOf(o))) },
      { key: 'rto', label: 'Delivery failed (RTO)', n: count((o) => deliveryOf(o) === 'rto') },
      { key: 'cancelled', label: 'Cancelled or refunded', n: count((o) => ['cancelled', 'refunded'].includes(deliveryOf(o))) },
    ],
    toCollect: orders.filter((o) => o.status === 'pending').reduce((s, o) => s + (o.partial ? num(o.partial.balance) : num(o.total)), 0),
  };

  // Where COD orders start.
  const bySource = Object.entries(SOURCES).map(([key, label]) => {
    const list = orders.filter((o) => o.source === key);
    return { key, label, n: list.length, value: list.reduce((s, o) => s + num(o.total), 0) };
  });
  const unknownSource = orders.filter((o) => !SOURCES[o.source]).length;
  if (unknownSource) bySource.push({ key: 'other', label: 'Not recorded', n: unknownSource, value: 0 });

  // PIN codes with the most COD orders, and how many of those were cancelled or failed.
  const pins = new Map();
  for (const o of orders) {
    if (!o.pincode) continue;
    const p = pins.get(o.pincode) || { pincode: o.pincode, n: 0, value: 0, lost: 0 };
    p.n += 1;
    p.value += num(o.total);
    if (o.status === 'cancelled' || deliveryOf(o) === 'rto') p.lost += 1;
    pins.set(o.pincode, p);
  }
  const topPincodes = [...pins.values()].sort((a, b) => b.n - a.n || b.value - a.value).slice(0, 8);

  // The COD popup funnel (only what the app embed counted) and product page payment choices.
  const events = (key, detail = null) => funnelRows
    .filter((r) => r.event === key && (detail === null || r.detail === detail))
    .reduce((s, r) => s + num(r.n), 0);
  const opened = events('popup_opened');
  const funnel = {
    tracked: funnelRows.length > 0,
    steps: FUNNEL_STEPS.filter((s) => !s.otpOnly || otpOn || events(s.key) > 0)
      .map((s) => ({ ...s, n: events(s.key), ofOpened: pct(events(s.key), opened) })),
    openedValue: funnelRows.filter((r) => r.event === 'popup_opened').reduce((s, r) => s + num(r.value), 0),
  };
  funnel.conversion = pct(events('order_placed'), opened);

  const payment = {
    viewed: events('payment_options_viewed'),
    chose: [
      { key: 'cod', label: 'Chose Cash on Delivery', n: events('payment_method_selected', 'cod') },
      { key: 'online', label: 'Chose Pay online', n: events('payment_method_selected', 'online') },
    ],
    offerViewed: events('prepaid_offer_viewed'),
    offerClicked: events('prepaid_offer_clicked'),
  };

  const partialSummary = {
    n: partial.length,
    advance: partial.reduce((s, o) => s + num(o.partial?.advance), 0),
    balance: partial.reduce((s, o) => s + num(o.partial?.balance), 0),
  };

  return { orders, cut, kpis, outcome, bySource, topPincodes, funnel, payment, partial: partialSummary, warnings };
}
