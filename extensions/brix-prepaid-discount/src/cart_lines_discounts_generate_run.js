// BRIX prepaid discount — checkout discount (Shopify Discount Function API,
// target cart.lines.discounts.generate.run).
//
// The merchant's "pay online and save X%" offer, advertised on product pages
// by the BRIX payment selector (brix_cod.js). Shopify checkout is where
// shoppers pay online, so this takes X% off the order subtotal there.
//
// Trust model: the shopper's browser never decides anything here. The
// percentage, the minimum and the on/off switch come only from the app-owned
// shop metafield `$app:prepaid_discount_config`, written by the BRIX server
// from the merchant's saved settings (app/services/prepaid-discount-shopify.server.js).
//
// Cash on Delivery never gets it: BRIX COD orders are draft orders that the
// BRIX server marks with `_brixCod` (an order attribute and an attribute on
// every line — app/services/cod.server.js). Any cart or line carrying that
// key gets no discount. A shopper can't remove the marker: COD orders are
// built on the server, not in the browser.
//
// Config shape:
//   { version: 1, enabled: true, percent: 10, minSubtotal: 0, currency: "INR", title: "Prepaid discount" }
//   maxDiscount (optional, > 0): the most it takes off, in the shop currency;
//   when X% would be more, it takes off exactly that amount instead.
//   type: "fixed" + amount (> 0, shop currency): a set amount off the order
//   instead of a percentage (never more than the paid lines come to, and only
//   in the shop currency); a config without `type` is a percentage, as before.
// Excluded collections come as the input variable $collectionIds (a metafield
// on the discount, see shopify.extension.toml).

const NONE = { operations: [] };

// BRIX's one-time combo box code (app/services/combo-box-code.server.js
// newBoxCode: "BX" + 10 of its letters). It already gives the box price, on a
// checkout that holds only that box (Shiprocket, or its Shopify fallback),
// where the lines carry no box marker: the prepaid discount stays out.
const BOX_CODE = /^BX[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/;

const marked = (attr) => attr != null && attr.value != null && String(attr.value).trim() !== '';

/**
 * @param {object} input Function run input (see the .graphql query)
 * @returns {{ operations: object[] }}
 */
export function cartLinesDiscountsGenerateRun(input) {
  const config = input?.shop?.metafield?.jsonValue;
  if (!config || typeof config !== 'object' || config.enabled !== true) return NONE;
  const fixed = config.type === 'fixed';
  const percent = Number(config.percent);
  const fixedAmount = Number(config.amount);
  if (fixed) {
    if (!Number.isFinite(fixedAmount) || fixedAmount <= 0) return NONE;
  } else if (!Number.isFinite(percent) || percent < 1 || percent > 50) return NONE;
  const classes = input?.discount?.discountClasses;
  if (Array.isArray(classes) && !classes.includes('ORDER')) return NONE;

  const cart = input?.cart;
  const lines = cart?.lines;
  if (!Array.isArray(lines) || lines.length === 0) return NONE;

  // Cash on Delivery: never discounted.
  if (marked(cart.cod) || lines.some((line) => marked(line.cod))) return NONE;
  // A BRIX box code: that box is already at its box price.
  if ((input?.enteredDiscountCodes || []).some((entry) => BOX_CODE.test(String(entry?.code || '').trim().toUpperCase()))) return NONE;

  // Free reward gifts (BRIX Progress Bar) are already free, combo box lines
  // (_brix_combo_id) already carry the box price, and products the merchant
  // left out (by collection or one by one: config.excludedProducts, numeric
  // ids) never get it: all are left out of the discount and of the minimum.
  const gifts = lines.filter((line) => String(line.reward?.value ?? '') === 'true' || marked(line.combo)).map((line) => line.id);
  const leftOutProducts = new Set((Array.isArray(config.excludedProducts) ? config.excludedProducts : []).map(String));
  const productNumber = (line) => {
    const match = /(\d+)$/.exec(String(line.merchandise?.product?.id ?? ''));
    return match ? match[1] : '';
  };
  const excluded = lines
    .filter((line) => (line.merchandise?.product?.inCollections || []).some((membership) => membership.isMember)
      || leftOutProducts.has(productNumber(line)))
    .map((line) => line.id);
  const left = gifts.concat(excluded.filter((id) => !gifts.includes(id)));
  const paid = lines.filter((line) => !left.includes(line.id));
  if (paid.length === 0) return NONE;

  const min = Number(config.minSubtotal) || 0;
  const cap = fixed ? 0 : Number(config.maxDiscount) || 0;
  let subtotal = 0;
  if (min > 0 || cap > 0 || fixed) {
    let currency = null;
    for (const line of paid) {
      const amount = Number(line.cost?.subtotalAmount?.amount);
      if (!Number.isFinite(amount)) continue;
      subtotal += amount;
      currency = currency || line.cost.subtotalAmount.currencyCode;
    }
    // The minimum and the cap are in the shop currency; without a conversion
    // rate here, only compare when the cart is in that same currency (never guess).
    if (!config.currency || currency !== config.currency) return NONE;
    if (min > 0 && subtotal < min) return NONE;
  }

  const title = typeof config.title === 'string' && config.title.trim() ? config.title.trim().slice(0, 40) : 'Prepaid discount';
  // A fixed amount: that much off, never more than the paid lines come to.
  if (fixed) {
    const amount = Math.min(fixedAmount, subtotal);
    if (!(amount > 0)) return NONE;
    return {
      operations: [{
        orderDiscountsAdd: {
          candidates: [{
            message: title,
            targets: [{ orderSubtotal: { excludedCartLineIds: left } }],
            value: { fixedAmount: { amount: (Math.round(amount * 100) / 100).toFixed(2) } },
          }],
          selectionStrategy: 'FIRST',
        },
      }],
    };
  }
  // Over the cap: exactly the cap off (a fixed amount on the same lines).
  const capped = cap > 0 && (subtotal * percent) / 100 > cap;
  return {
    operations: [{
      orderDiscountsAdd: {
        candidates: [{
          message: title,
          targets: [{ orderSubtotal: { excludedCartLineIds: left } }],
          value: capped ? { fixedAmount: { amount: (Math.round(cap * 100) / 100).toFixed(2) } } : { percentage: { value: String(percent) } },
        }],
        selectionStrategy: 'FIRST',
      },
    }],
  };
}
