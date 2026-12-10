/**
 * Prepaid OTP credits bought through Shopify (one-time purchases on the
 * merchant's Shopify bill, otp-purchase.server.js). Each code costs the wallet
 * 50 paise (php_backend/otp_wallet_lib.php OTPW_PRICE_PAISE); a pack of N codes
 * costs N × OTP_USD_PER_CODE in USD (Shopify bills apps in USD) and adds N × 50
 * paise to the wallet once Shopify says the purchase is paid.
 *
 * Pure: no imports, used by the server, the admin page and the tests.
 */

export const OTP_USD_PER_CODE = 0.006;
export const OTP_PAISE_PER_CODE = 50;

export const OTP_PACKS = [
  { codes: 1000, usd: 6 },
  { codes: 2500, usd: 15 },
  { codes: 5000, usd: 30 },
  { codes: 10000, usd: 60 },
];

/** The pack with exactly `codes` codes, else null (only listed packs can be bought). */
export function otpPack(codes) {
  return OTP_PACKS.find((p) => p.codes === Number(codes)) || null;
}

/** What a pack adds to the wallet, in paise. */
export function otpPackPaise(pack) {
  return pack.codes * OTP_PAISE_PER_CODE;
}

/** The purchase's name on Shopify's approval page and the merchant's bill. */
export function otpPackName(pack) {
  return `BRIX OTP SMS credits: ${pack.codes.toLocaleString('en-US')} codes`;
}

/** Shopify's charge_id (number) or gid → the gid of the one-time purchase, else null. */
export function otpPurchaseGid(value) {
  const raw = String(value || '').trim();
  if (/^gid:\/\/shopify\/AppPurchaseOneTime\/\d+$/.test(raw)) return raw;
  if (/^\d{1,20}$/.test(raw)) return `gid://shopify/AppPurchaseOneTime/${raw}`;
  return null;
}
