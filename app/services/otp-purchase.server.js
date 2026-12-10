/**
 * Buying prepaid OTP credits through Shopify (replaces the Razorpay recharge):
 *
 *   startOtpPurchase(admin, shop, codes)   appPurchaseOneTimeCreate for a pack → Shopify's approval page
 *   confirmOtpPurchase(admin, shop, id)    once Shopify says the purchase is ACTIVE (paid), adds the
 *                                          pack's codes to the wallet (otp_wallet.php `purchase_credit`,
 *                                          ref shopify:<id>, so never twice)
 *   reconcileOtpPurchases(admin, shop)     confirms the store's purchases still waiting (admin page load)
 *
 * Called from the approval return (charge_id on COD → Customize), the
 * app_purchases_one_time/update webhook and every load of that page, so a
 * missed webhook or a closed tab still credits. The amount always comes from
 * the purchase BRIX recorded (MySQL otp_shopify_purchases), never the browser.
 * Rules: app/utils/otp-credits.shared.js.
 */
import { BASE_PHP_URL } from '../utils/api-helpers';
import { internalAuthHeaders } from '../utils/internal-auth';
import { otpPack, otpPackName, otpPackPaise, otpPurchaseGid } from '../utils/otp-credits.shared';

let dbOverride = null;
/** Tests only: a stand-in for getDb() (null = the real one). */
export function setOtpPurchaseDbForTests(db) { dbOverride = db; }

async function purchasesDb() {
  const db = dbOverride || (await import('./db.server')).getDb();
  await db.execute(`
    CREATE TABLE IF NOT EXISTS otp_shopify_purchases (
      purchase_id  VARCHAR(80) NOT NULL,
      shop_domain  VARCHAR(255) NOT NULL,
      codes        INT NOT NULL,
      usd          DECIMAL(10,2) NOT NULL,
      status       VARCHAR(20) NOT NULL DEFAULT 'PENDING',
      test         TINYINT(1) NOT NULL DEFAULT 0,
      credited_at  DATETIME NULL,
      created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (purchase_id),
      KEY idx_otpp_shop (shop_domain, credited_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  return db;
}

async function gql(admin, query, variables) {
  const res = await admin.graphql(query, variables ? { variables } : undefined);
  const json = await res.json();
  if (json?.errors && (Array.isArray(json.errors) ? json.errors.length : true)) {
    throw new Error(JSON.stringify(json.errors).slice(0, 300));
  }
  return json.data;
}

// Shopify refuses real charges on development stores; they get test purchases.
async function isDevelopmentStore(admin) {
  const data = await gql(admin, 'query { shop { plan { partnerDevelopment } } }');
  return data?.shop?.plan?.partnerDevelopment === true;
}

const CREATE = `
  mutation OtpCredits($name: String!, $price: MoneyInput!, $returnUrl: URL!, $test: Boolean) {
    appPurchaseOneTimeCreate(name: $name, price: $price, returnUrl: $returnUrl, test: $test) {
      userErrors { field message }
      confirmationUrl
      appPurchaseOneTime { id status }
    }
  }
`;

/** Returns { confirmationUrl } or { error }. */
export async function startOtpPurchase(admin, shop, codes, { returnUrl }) {
  const pack = otpPack(codes);
  if (!pack) return { error: 'Pick one of the credit packs.' };
  const test = await isDevelopmentStore(admin).catch(() => false);
  const data = await gql(admin, CREATE, {
    name: otpPackName(pack),
    price: { amount: pack.usd.toFixed(2), currencyCode: 'USD' },
    returnUrl,
    test,
  });
  const err = data?.appPurchaseOneTimeCreate?.userErrors?.[0];
  if (err) return { error: err.message };
  const id = data?.appPurchaseOneTimeCreate?.appPurchaseOneTime?.id;
  const url = data?.appPurchaseOneTimeCreate?.confirmationUrl;
  if (!id || !url) return { error: 'Shopify did not return a payment page. Please try again.' };
  const db = await purchasesDb();
  await db.execute(
    'INSERT INTO otp_shopify_purchases (purchase_id, shop_domain, codes, usd, status, test) VALUES (?, ?, ?, ?, ?, ?)',
    [id, shop, pack.codes, pack.usd, 'PENDING', test ? 1 : 0],
  );
  return { confirmationUrl: url };
}

async function phpCredit(shop, amountPaise, ref, note) {
  const res = await fetch(`${BASE_PHP_URL}/otp_wallet.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...internalAuthHeaders() },
    body: JSON.stringify({ action: 'purchase_credit', shop, amount_paise: amountPaise, ref, note }),
    signal: AbortSignal.timeout(15000),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) throw new Error(`otp_wallet.php purchase_credit: ${res.status} ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

const STATUS = `
  query OtpPurchase($id: ID!) {
    node(id: $id) { ... on AppPurchaseOneTime { id status } }
  }
`;

/**
 * Credits one purchase if Shopify says it's paid. Returns
 * { credited: codes } | { already: true } | { status } (not paid yet / declined) | { unknown: true }.
 * Never credits a purchase BRIX didn't record for this store.
 */
export async function confirmOtpPurchase(admin, shop, purchaseId) {
  const id = otpPurchaseGid(purchaseId);
  if (!id) return { unknown: true };
  const db = await purchasesDb();
  const [rows] = await db.execute('SELECT codes, credited_at FROM otp_shopify_purchases WHERE purchase_id = ? AND shop_domain = ? LIMIT 1', [id, shop]);
  const row = rows[0];
  if (!row) return { unknown: true };
  if (row.credited_at) return { already: true };
  const data = await gql(admin, STATUS, { id });
  const status = String(data?.node?.status || '').toUpperCase();
  if (status !== 'ACTIVE') {
    if (status) await db.execute('UPDATE otp_shopify_purchases SET status = ? WHERE purchase_id = ?', [status, id]);
    return { status: status || 'UNKNOWN' };
  }
  const codes = Number(row.codes);
  const pack = otpPack(codes) || { codes };
  // The ref makes the credit happen once, even when the return, the webhook and a page load all arrive.
  await phpCredit(shop, otpPackPaise(pack), `shopify:${id.split('/').pop()}`, `${codes.toLocaleString('en-IN')} OTP codes bought on Shopify`);
  await db.execute('UPDATE otp_shopify_purchases SET status = ?, credited_at = NOW() WHERE purchase_id = ? AND credited_at IS NULL', ['ACTIVE', id]);
  return { credited: codes };
}

/** Confirms this store's purchases still waiting (last 14 days). Never throws; returns the codes credited. */
export async function reconcileOtpPurchases(admin, shop) {
  let credited = 0;
  try {
    const db = await purchasesDb();
    const [rows] = await db.execute(
      "SELECT purchase_id FROM otp_shopify_purchases WHERE shop_domain = ? AND credited_at IS NULL AND status IN ('PENDING', 'ACCEPTED') AND created_at > NOW() - INTERVAL 14 DAY ORDER BY created_at DESC LIMIT 5",
      [shop],
    );
    for (const r of rows) {
      const result = await confirmOtpPurchase(admin, shop, r.purchase_id).catch((error) => {
        console.warn('[otp-purchase] confirm failed for', shop, String(error?.message || error).slice(0, 200));
        return {};
      });
      credited += result.credited || 0;
    }
  } catch (error) {
    console.warn('[otp-purchase] reconcile failed for', shop, String(error?.message || error).slice(0, 200));
  }
  return credited;
}
