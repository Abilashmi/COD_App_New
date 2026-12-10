/**
 * BRIX COD Checkout — pure helpers shared by the server (app/services/cod.server.js),
 * the admin page (app.cod.jsx) and the tests (tests/cod). No DB, no network.
 *
 * COD is India-first: phone numbers are Indian mobiles (+91) and the
 * address uses a 6-digit PIN code.
 */

import { DEFAULT_PRODUCT_PAYMENT, sanitizeProductPayment } from './product-payment.shared.js';
import { DEFAULT_CONTINUE_SHOPPING, sanitizeContinueShopping } from './continue-shopping.shared.js';
import { DEFAULT_PARTIAL_COD, sanitizePartialCod } from './partial-cod.shared.js';
import {
  COD_PAY_ONLINE_VIA, DEFAULT_PREPAID_PROMPT, sanitizePrepaidPrompt, DEFAULT_SHEET_COLORS, sanitizeSheetColors,
  DEFAULT_COD_FORM, sanitizeCodForm,
} from './cod-checkout.shared.js';

export const COD_SURFACES = ['drawer', 'product', 'combo'];
export const COD_SOURCES = COD_SURFACES; // where an order was placed from

// Where the COD button goes in a cart drawer (the theme's own drawer or the
// BRIX Cart Drawer), relative to that drawer's Checkout button.
export const COD_DRAWER_PLACEMENTS = ['replace', 'above', 'below'];
// Where it goes on a combo page, relative to the combo's Checkout button.
export const COD_COMBO_PLACEMENTS = COD_DRAWER_PLACEMENTS;
// Where it goes on a product page, relative to Shopify's Buy it now button.
// 'some' = replace it only on the products picked in productButton.replaceOn,
// and productButton.restPlacement (above | below) on every other product.
export const COD_BUY_NOW_PLACEMENTS = ['replace', 'above', 'below', 'some'];
export const COD_REST_PLACEMENTS = ['above', 'below'];
// Which product pages show the COD button (productButton.showOn): every one,
// all but the picked products / collections, or only those.
export const COD_SHOW_ON_MODES = ['all', 'except', 'only'];
// Unlisted products (Shopify status UNLISTED: opened by direct link only, not
// in search or collection pages) take COD only when settings.unlisted allows
// it: all of them, or only the picked products / collections.
export const COD_UNLISTED_MODES = ['all', 'only'];
// The most products / collections one pick list holds (all settings share
// cod_settings.php's 60,000 byte limit).
export const COD_PICK_MAX = Object.freeze({ products: 50, collections: 25 });
// simple = one price (shippingFee / freeShippingAbove); advanced = BRIX's dynamic
// rules (cod_shipping); shopify = the store's own Shopify shipping rates for the
// address and cart (draftOrderCalculate availableShippingRates).
export const COD_SHIPPING_MODES = ['simple', 'advanced', 'shopify'];

// Price tags in button texts ({price}, {cod_price}, ...): price-tags.shared.js.
export { COD_PRICE_TAGS, hasPriceTags, showsCodFee, fillPriceTags, codPriceValues, paymentPriceValues } from './price-tags.shared.js';
// What shoppers see when the cart (or product) has an excluded product tag.
export const COD_EXCLUDED_BEHAVIORS = ['unavailable', 'hide'];
export const COD_BUTTON_STYLES = ['filled', 'outline', 'minimal'];
export const COD_FEE_LABEL_DEFAULT = 'Cash on Delivery Fee';

export const DEFAULT_COD_SETTINGS = Object.freeze({
  enabled: false,
  surfaces: { drawer: true, product: true, combo: true },
  drawerPlacement: 'above',
  comboPlacement: 'below', // where combo pages always had it: after Checkout
  // Advanced: CSS selector for the theme drawer's Checkout button, for themes
  // brix_cod.js doesn't recognise on its own. '' = find it automatically.
  drawerSelector: '',
  // Text for the theme cart drawer's own Checkout button; may hold price tags.
  // '' = the theme's text. (The BRIX Cart Drawer's is set in the Cart Editor.)
  drawerCheckoutText: '',
  // "Continue shopping" above or below the drawer's Pay now + COD buttons
  // (utils/continue-shopping.shared.js); in the BRIX Cart Drawer it takes the
  // place of the Cart Editor's own one while on.
  drawerContinue: DEFAULT_CONTINUE_SHOPPING,
  codFeeEnabled: false, // the fee is charged only while this is on
  // The COD fee by order value (after discounts): each range starts at `from`
  // and runs to the next one; the first starts at 0. type: none | fixed (₹ value)
  // | percent (value % of the order). E.g. no fee up to ₹1,999, 20% from ₹2,000:
  // [{ from: 0, type: 'none', value: 0 }, { from: 2000, type: 'percent', value: 20 }].
  codFeeTiers: [{ from: 0, type: 'none', value: 0 }],
  // Before codFeeTiers: a fixed codFee, and codFeePercent % from codFeePercentFrom
  // on. Read only to build the ranges for settings saved before them.
  codFee: 0,
  codFeePercent: 0,
  codFeePercentFrom: 0,
  // These products have their own COD fee (instead of codFee / the %): an
  // order of only them pays `fee`; mixed with other products, the higher of
  // the two. Only while the fee switch is on. [{ id: gid, title }].
  codFeeProducts: { fee: 0, products: [] },
  showCodFee: true, // false = fee is still charged, but folded into one "Delivery charges" line
  codFeeLabel: COD_FEE_LABEL_DEFAULT,
  shippingFee: 0,
  freeShippingAbove: 0, // 0 = shippingFee always applies
  // 'simple' = shippingFee / freeShippingAbove above; 'advanced' = delivery
  // options, zones and rules (utils/shipping.shared.js, stored in cod_shipping).
  shippingMode: 'simple',
  minOrder: 0, // 0 = no minimum
  maxOrder: 0, // 0 = no maximum
  // "Pay online" on the popup screen that refuses COD for the order value.
  rangePayOnline: true,
  // The merchant's words under the greyed COD button below the minimum ('' = the default).
  belowMinText: '',
  requireOtp: true,
  dailyLimitPerPhone: 3,
  blockedPincodes: [],
  excludedProductTags: [],
  excludedBehavior: 'unavailable',
  allowCoupons: true,
  // The most a code typed in the popup may take off one order (0 = no limit).
  couponMaxDiscount: 0,
  // Apply the cart's own discounts (automatic ones, app / Function ones, and
  // codes already on the cart) to COD orders, as Shopify checkout does.
  cartDiscounts: true,
  prepaidNudgeText: '',
  // "Pay online and save ₹X?" asked when the shopper taps Place COD order
  // (utils/cod-checkout.shared.js).
  prepaidPrompt: DEFAULT_PREPAID_PROMPT,
  // The checkout "Pay online" hands the cart to: auto | shopify | shiprocket | razorpay | gokwik.
  payOnlineVia: 'auto',
  // The popup's address form: field labels, placeholders, optional fields
  // shown / required, their order, and the merchant's own fields.
  form: DEFAULT_COD_FORM,
  orderTags: ['COD'],
  // The COD button's look, per place. The top-level fields are the cart
  // drawer button; `product` and `combo` either follow it (same: true) or
  // have their own look. Resolve with codButtonLook(settings, surface).
  buttons: {
    drawerText: 'Cash on Delivery',
    productText: 'Buy with Cash on Delivery',
    comboText: 'Cash on Delivery',
    bg: '#111827',
    color: '#ffffff',
    style: 'filled', // filled | outline | minimal (outline/minimal use bg for text and border)
    radius: 12, // cart drawer button corners, px (product page has productButton.radius)
    fontSize: 15,
    // Cart drawer button inner spacing, px (product page has productButton.padding*).
    paddingY: 14,
    paddingX: 16,
    bold: true,
    uppercase: false,
    icon: true, // the cash icon before the text
    product: { same: true, style: 'filled', bg: '#111827', color: '#ffffff', fontSize: 15, bold: true, uppercase: false, icon: true },
    // Matches how combo pages drew it before it was configurable here.
    combo: { same: false, style: 'outline', bg: '#111827', color: '#ffffff', radius: 8, fontSize: 15, bold: true, uppercase: false, icon: false },
  },
  // The product page COD button (brix_cod.js initProductButton). Sizes in px.
  productButton: {
    replaceBuyNow: true, // take the place of Shopify's "Buy it now" button and hide it
    // Where COD goes next to Shopify's Buy it now: replace (hide it), above or
    // below it. Settings saved before this only had replaceBuyNow
    // (true = replace, false = above); replaceBuyNow is kept in step.
    buyNowPlacement: 'replace',
    // Text for Shopify's own "Buy it now" while it shows (not replaced); may
    // hold price tags ("Buy it now {prepaid_price} Prepaid"). '' = Shopify's text.
    buyNowText: '',
    // CSS selector of the theme's Buy it now, for themes BRIX doesn't find it
    // in by itself. '' = find it automatically.
    buyNowSelector: '',
    // buyNowPlacement 'some': COD replaces Buy it now on these products and
    // the products in these collections ([{ id: gid, title }])...
    replaceOn: { products: [], collections: [] },
    // ...and sits above or below it on every other product.
    restPlacement: 'above',
    // Which product pages show the COD button at all: all | except | only.
    showOn: { mode: 'all', products: [], collections: [] },
    marginTop: 10,
    marginBottom: 0,
    paddingY: 14,
    paddingX: 16,
    radius: 12,
  },
  // Unlisted products (Shopify status UNLISTED). Off: COD never sells them
  // (the order is refused, and product pages BRIX knows are unlisted hide the
  // button). On: all of them (mode 'all') or only the picked ones.
  unlisted: { allow: false, mode: 'all', products: [], collections: [] },
  // Look of the shopper's COD checkout popup (extensions/cart-drawer/assets/brix_cod.js).
  sheet: {
    logo: '', // '' | https URL | small data:image/... URL (resized in the admin)
    logoSize: 'md', // sm | md | lg
    accent: '', // '' = use the button colours
    radius: 'rounded', // rounded | soft | sharp
    showSummary: true,
    showTrust: true,
    thankYouText: '',
    // The "I agree to the Terms and conditions" link: https URL or a store
    // path. '' = the store's own /policies/terms-of-service.
    termsUrl: '',
    // Coupon field on the review step (only when allowCoupons is on).
    showCoupon: true,
    couponLabel: 'Have a coupon code?',
    couponOpen: false, // show the code box open instead of the "Add" row
    offers: [], // [{ code, text }] suggested codes, tap to apply (max 5)
    // The popup's own colours ('' = as designed): background, text, muted
    // (labels, notes), fieldBg (text boxes), border.
    colors: DEFAULT_SHEET_COLORS,
  },
  // GA4 / Meta Pixel for the popup. Public IDs only; the GA4 API secret and the
  // Meta Conversions API token live in the separate cod_secrets table.
  tracking: {
    ga4Id: '', // G-XXXXXXX
    metaPixelId: '',
    metaContentId: 'shopify', // shopify (shopify_IN_<product>_<variant>) | variant | sku
    dataLayer: true, // also push brix_cod_* events to GTM's dataLayer when present
    // Partial COD orders: send Meta their full value as Purchase (only for
    // stores with no other app sending Shopify checkout purchases to Meta),
    // else as the custom event PartialCodOrder (cod-tracking.server.js).
    partialCodPurchase: false,
  },
  // Product page payment selector (Pay Online / Cash on Delivery) and the
  // prepaid discount it advertises. See utils/product-payment.shared.js.
  productPayment: DEFAULT_PRODUCT_PAYMENT,
  // Partial COD: a small advance paid online in Shopify checkout, the rest on
  // delivery (utils/partial-cod.shared.js, services/partial-cod.server.js).
  partialCod: DEFAULT_PARTIAL_COD,
  // "Pay full amount online": a third choice in the popup's Payment step, next
  // to Cash on Delivery and Part payment (it hands over to the store's normal
  // checkout). Eligibility: fullPayFor below, decided by the server on the quote.
  fullPay: Object.freeze({
    enabled: false,
    minOrder: 0, // order total range (the same total Partial COD's range uses), 0 = no limit
    maxOrder: 0,
    mode: 'all', // all | except | only the picked products / collections
    products: [],
    collections: [],
    only: false, // where it's offered, neither COD nor Part payment is
  }),
});

export const GA4_ID_RE = /^G-[A-Z0-9]{4,12}$/;

/** A Terms and conditions link: an https URL or a path on the store ("/pages/terms"). Mirrored by cod_storefront.php cods_sheet(). */
export function isValidTermsUrl(value) {
  return typeof value === 'string' && /^(https:\/\/[^\s"'<>\\]{1,300}|\/[^\s"'<>\\]{0,300})$/.test(value.trim());
}
export const META_PIXEL_RE = /^\d{10,20}$/;
export const META_CONTENT_ID_FORMATS = ['shopify', 'variant', 'sku'];

// Allowed range for each productButton size: [min, max].
export const COD_PRODUCT_BUTTON_LIMITS = Object.freeze({
  marginTop: [0, 60],
  marginBottom: [0, 60],
  paddingY: [4, 32],
  paddingX: [4, 48],
  radius: [0, 40],
});

const COUPON_CODE_RE = /^[\w-]{1,60}$/;

/** Suggested offers for the popup: valid, unique codes with a short line of text, max 5. */
export function parseCodOffers(value) {
  const seen = new Set();
  return (Array.isArray(value) ? value : [])
    .map((o) => ({ code: String(o?.code ?? '').trim(), text: String(o?.text ?? '').trim().slice(0, 80) }))
    .filter((o) => COUPON_CODE_RE.test(o.code) && !seen.has(o.code.toLowerCase()) && seen.add(o.code.toLowerCase()))
    .slice(0, 5);
}

export const COD_LOGO_MAX_CHARS = 40000;
const LOGO_URL_RE = /^https:\/\/[^\s"'<>()\\]{1,500}$/;
const LOGO_DATA_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

/** A logo the storefront may put in an <img src>: https URL or a small raster data URL. */
export function isValidCodLogo(value) {
  if (typeof value !== 'string' || !value) return false;
  if (value.startsWith('data:')) return value.length <= COD_LOGO_MAX_CHARS && LOGO_DATA_RE.test(value);
  return LOGO_URL_RE.test(value);
}

const HEX_RE = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
// A CSS selector, nothing that could end a style block or an HTML attribute.
const SELECTOR_RE = /^[\w\s\-#.:[\]="'>~+*(),^$|/]{1,200}$/;

export function isValidDrawerSelector(value) {
  return typeof value === 'string' && SELECTOR_RE.test(value.trim());
}
const PIN_RE = /^[1-9]\d{5}$/;
const TAG_RE = /^[\w\- .:/]{1,40}$/;

export const COD_FEE_PERCENT_MAX = 50;

/** A COD fee percentage: 0 (off) to COD_FEE_PERCENT_MAX, 2 decimals; invalid = fallback. */
function feePercent(value, fallback = 0) {
  if (value === '' || value === null || value === undefined) return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > COD_FEE_PERCENT_MAX) return Number(fallback) || 0;
  return Math.round(n * 100) / 100;
}

function money(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.round(n * 100) / 100;
}

export const COD_FEE_TIER_TYPES = ['none', 'fixed', 'percent'];
export const COD_FEE_TIERS_MAX = 10;
export const COD_FEE_FIXED_MAX = 100000;
const NO_FEE_TIERS = Object.freeze([Object.freeze({ from: 0, type: 'none', value: 0 })]);

/**
 * COD fee ranges, cleaned: sorted by `from`, one per starting value, at most
 * COD_FEE_TIERS_MAX, the first starting at 0 (orders below the lowest one the
 * merchant typed pay no fee). Unusable rows are dropped; never empty.
 */
export function sanitizeCodFeeTiers(list) {
  const rows = [];
  for (const t of Array.isArray(list) ? list : []) {
    if (!t || typeof t !== 'object' || !COD_FEE_TIER_TYPES.includes(t.type)) continue;
    const from = money(t.from, null);
    if (from === null) continue;
    let value = 0;
    if (t.type === 'fixed') value = Math.min(COD_FEE_FIXED_MAX, money(t.value, 0));
    if (t.type === 'percent') value = feePercent(t.value, 0);
    rows.push({ from, type: t.type, value });
  }
  rows.sort((a, b) => a.from - b.from);
  const out = rows.filter((t, i) => i === 0 || t.from !== rows[i - 1].from);
  if (!out.length || out[0].from > 0) out.unshift({ from: 0, type: 'none', value: 0 });
  return out.slice(0, COD_FEE_TIERS_MAX);
}

/** The ranges that charge what settings saved before codFeeTiers charged. */
export function legacyCodFeeTiers({ codFee = 0, codFeePercent = 0, codFeePercentFrom = 0 } = {}) {
  const fixed = money(codFee);
  const pct = feePercent(codFeePercent, 0);
  const from = money(codFeePercentFrom);
  const base = fixed > 0 ? { from: 0, type: 'fixed', value: fixed } : { from: 0, type: 'none', value: 0 };
  if (!(pct > 0)) return [base];
  if (from <= 0) return [{ from: 0, type: 'percent', value: pct }];
  return [base, { from, type: 'percent', value: pct }];
}

/** The settings' fee ranges (built from the older fields when they have none). */
export function codFeeTiersOf(settings) {
  if (Array.isArray(settings?.codFeeTiers) && settings.codFeeTiers.length) return settings.codFeeTiers;
  return legacyCodFeeTiers(settings || {});
}

/**
 * The fee the ranges charge on an order of `subtotal`: the last range whose
 * `from` it reaches. With the order value not known yet (null), the first
 * range's fixed fee, if it has one.
 */
export function codTierFee(tiers, subtotal = null) {
  const list = Array.isArray(tiers) && tiers.length ? tiers : NO_FEE_TIERS;
  const value = Number(subtotal);
  const known = subtotal !== null && subtotal !== undefined && subtotal !== '' && Number.isFinite(value);
  let tier = list[0];
  if (known) for (const t of list) if (value >= Number(t.from)) tier = t;
  if (tier.type === 'fixed') return money(tier.value);
  if (tier.type === 'percent' && known) return Math.round(value * Number(tier.value)) / 100;
  return 0;
}

/** True when the fee changes with the order value (several ranges, or a %). */
export function codFeeVaries(settings) {
  const tiers = codFeeTiersOf(settings);
  return tiers.length > 1 || tiers.some((t) => t.type === 'percent' && t.value > 0);
}

function int(value, fallback, min, max) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function text(value, fallback, max) {
  if (typeof value !== 'string') return fallback;
  const t = value.trim().slice(0, max);
  return t || fallback;
}

function list(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') return value.split(/[,\n]/);
  return [];
}

export function parsePincodes(value) {
  return [...new Set(list(value).map((p) => String(p).trim()).filter((p) => PIN_RE.test(p)))].slice(0, 2000);
}

export function parseTags(value) {
  return [...new Set(list(value).map((t) => String(t).trim()).filter((t) => TAG_RE.test(t)))].slice(0, 50);
}

const PICK_GID_RE = { products: /^gid:\/\/shopify\/Product\/\d{1,20}$/, collections: /^gid:\/\/shopify\/Collection\/\d{1,20}$/ };

/**
 * Picked products and collections: { products: [{ id: gid, title }],
 * collections: [...] }, unique, at most COD_PICK_MAX each. A list missing
 * from `value` keeps `base`'s. Numeric ids become gids.
 */
export function sanitizeCodPicks(value, base = null) {
  const v = value && typeof value === 'object' ? value : {};
  const b = base && typeof base === 'object' ? base : {};
  const clean = (items, kind) => {
    const type = kind === 'products' ? 'Product' : 'Collection';
    const seen = new Set();
    const out = [];
    for (const item of Array.isArray(items) ? items : []) {
      const raw = String((item && typeof item === 'object' ? item.id : item) ?? '');
      const id = /^\d{1,20}$/.test(raw) ? `gid://shopify/${type}/${raw}` : raw;
      if (!PICK_GID_RE[kind].test(id) || seen.has(id)) continue;
      seen.add(id);
      const title = item && typeof item === 'object' && typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
      out.push({ id, title });
      if (out.length >= COD_PICK_MAX[kind]) break;
    }
    return out;
  };
  return {
    products: clean('products' in v ? v.products : b.products, 'products'),
    collections: clean('collections' in v ? v.collections : b.collections, 'collections'),
  };
}

function sanitizeShowOn(patch, base) {
  const q = patch && typeof patch === 'object' ? patch : {};
  const b = base && typeof base === 'object' ? base : {};
  return {
    mode: COD_SHOW_ON_MODES.includes(q.mode) ? q.mode : COD_SHOW_ON_MODES.includes(b.mode) ? b.mode : 'all',
    ...sanitizeCodPicks(q, b),
  };
}

function sanitizeCodFeeProducts(patch, base) {
  const q = patch && typeof patch === 'object' ? patch : {};
  const b = base && typeof base === 'object' ? base : DEFAULT_COD_SETTINGS.codFeeProducts;
  return {
    fee: 'fee' in q ? money(q.fee, b.fee) : money(b.fee),
    products: sanitizeCodPicks({ products: 'products' in q ? q.products : b.products }, {}).products,
  };
}

function sanitizeUnlisted(patch, base) {
  const q = patch && typeof patch === 'object' ? patch : {};
  const b = base && typeof base === 'object' ? base : DEFAULT_COD_SETTINGS.unlisted;
  return {
    allow: 'allow' in q ? Boolean(q.allow) : Boolean(b.allow),
    mode: COD_UNLISTED_MODES.includes(q.mode) ? q.mode : COD_UNLISTED_MODES.includes(b.mode) ? b.mode : 'all',
    ...sanitizeCodPicks(q, b),
  };
}

function sanitizeFullPay(patch, base) {
  const q = patch && typeof patch === 'object' ? patch : {};
  const b = base && typeof base === 'object' ? base : DEFAULT_COD_SETTINGS.fullPay;
  const out = {
    enabled: 'enabled' in q ? Boolean(q.enabled) : Boolean(b.enabled),
    minOrder: 'minOrder' in q ? money(q.minOrder, 0) : money(b.minOrder, 0),
    maxOrder: 'maxOrder' in q ? money(q.maxOrder, 0) : money(b.maxOrder, 0),
    mode: COD_SHOW_ON_MODES.includes(q.mode) ? q.mode : COD_SHOW_ON_MODES.includes(b.mode) ? b.mode : 'all',
    ...sanitizeCodPicks({ products: q.products ?? b.products, collections: q.collections ?? b.collections }, {}),
    only: 'only' in q ? Boolean(q.only) : Boolean(b.only),
  };
  if (out.maxOrder > 0 && out.maxOrder < out.minOrder) out.maxOrder = out.minOrder;
  return out;
}

// The number at the end of a gid ("gid://shopify/Product/42" → "42"), or the id itself.
function numericId(value) {
  const m = /(\d{1,20})$/.exec(String(value ?? ''));
  return m ? m[1] : '';
}

/**
 * Is the product among the picks? `product` = { id, collections }: its id and
 * the collections it is in (gids or numeric ids), as far as the caller knows.
 * Mirrored by brix_cod.js picksMatch.
 */
export function codPicksMatch(picks, product) {
  const id = numericId(product?.id);
  if (id && (picks?.products || []).some((p) => numericId(p.id) === id)) return true;
  const mine = new Set((product?.collections || []).map(numericId).filter(Boolean));
  return (picks?.collections || []).some((c) => mine.has(numericId(c.id)));
}

/**
 * "Pay full amount online" for an order of `total` holding `products`
 * ([{ id, collections }]): { offered, only }. `only` = the order can't be
 * placed with Cash on Delivery or Part payment. One product the rules leave
 * out takes the choice away from the whole order.
 */
export function fullPayFor(settings, { total, products = [] } = {}) {
  const f = settings?.fullPay;
  const value = Number(total);
  let offered = Boolean(f?.enabled) && value > 0
    && !(f.minOrder > 0 && value < f.minOrder)
    && !(f.maxOrder > 0 && value > f.maxOrder);
  if (offered && f.mode === 'except') offered = !products.some((p) => codPicksMatch(f, p));
  if (offered && f.mode === 'only') offered = products.length > 0 && products.every((p) => codPicksMatch(f, p));
  return { offered, only: offered && Boolean(f.only) };
}

/** Product pages: does this product's page show the COD button (productButton.showOn)? */
export function codShownOnProduct(settings, product) {
  const showOn = settings?.productButton?.showOn;
  if (!showOn || !COD_SHOW_ON_MODES.includes(showOn.mode) || showOn.mode === 'all') return true;
  const hit = codPicksMatch(showOn, product);
  return showOn.mode === 'only' ? hit : !hit;
}

/** Where COD goes next to Buy it now on this product's page: replace | above | below. Mirrored by brix_cod.js placementFor. */
export function codBuyNowPlacementFor(settings, product) {
  const pb = settings?.productButton || {};
  if (pb.buyNowPlacement === 'some') return codPicksMatch(pb.replaceOn, product) ? 'replace' : pb.restPlacement === 'below' ? 'below' : 'above';
  if (['replace', 'above', 'below'].includes(pb.buyNowPlacement)) return pb.buyNowPlacement;
  return pb.replaceBuyNow === false ? 'above' : 'replace';
}

/** May an unlisted product (Shopify status UNLISTED) be bought with COD (settings.unlisted)? */
export function unlistedCodAllowed(settings, product) {
  const u = settings?.unlisted;
  if (!u || !u.allow) return false;
  return u.mode !== 'only' || codPicksMatch(u, product);
}

/**
 * Collections (gids) the server has to check an order's products against:
 * the picked unlisted collections, and for product page orders the "show COD
 * on" collections. Picked products match by id with no lookup.
 */
export function codRuleCollections(settings, surface) {
  const out = new Set();
  const u = settings?.unlisted;
  if (u?.allow && u.mode === 'only') (u.collections || []).forEach((c) => out.add(c.id));
  const showOn = settings?.productButton?.showOn;
  if (surface === 'product' && showOn && showOn.mode !== 'all') (showOn.collections || []).forEach((c) => out.add(c.id));
  const full = settings?.fullPay;
  if (full?.enabled && full.mode !== 'all') (full.collections || []).forEach((c) => out.add(c.id));
  return [...out];
}

export const COD_BUTTON_FONT_SIZES = [12, 22];
// Cart drawer COD button padding, px: [min, max] (same ranges as the product page's).
export const COD_BUTTON_PADDING = Object.freeze({ paddingY: [4, 32], paddingX: [4, 48] });

/**
 * One COD button look: { style, bg, color, fontSize, bold, uppercase, icon }
 * (+ radius, + same). Valid fields of `patch` win, the rest keep `base`.
 */
function sanitizeButtonLook(patch, base, { radius = false, same = false, padding = false } = {}) {
  const q = patch && typeof patch === 'object' ? patch : {};
  const out = {
    style: COD_BUTTON_STYLES.includes(q.style) ? q.style : (COD_BUTTON_STYLES.includes(base.style) ? base.style : 'filled'),
    bg: HEX_RE.test(q.bg || '') ? q.bg : (HEX_RE.test(base.bg || '') ? base.bg : '#111827'),
    color: HEX_RE.test(q.color || '') ? q.color : (HEX_RE.test(base.color || '') ? base.color : '#ffffff'),
    fontSize: int('fontSize' in q ? q.fontSize : base.fontSize, 15, ...COD_BUTTON_FONT_SIZES),
    bold: 'bold' in q ? Boolean(q.bold) : base.bold !== false,
    uppercase: 'uppercase' in q ? Boolean(q.uppercase) : Boolean(base.uppercase),
    icon: 'icon' in q ? Boolean(q.icon) : base.icon !== false,
  };
  if (radius) out.radius = int('radius' in q ? q.radius : base.radius, 12, 0, 40);
  if (padding) {
    out.paddingY = int('paddingY' in q ? q.paddingY : base.paddingY, 14, ...COD_BUTTON_PADDING.paddingY);
    out.paddingX = int('paddingX' in q ? q.paddingX : base.paddingX, 16, ...COD_BUTTON_PADDING.paddingX);
  }
  if (same) out.same = 'same' in q ? Boolean(q.same) : base.same !== false;
  return out;
}

/**
 * The COD button for one place ('drawer' | 'product' | 'combo'), as drawn:
 * { text, style, bg, color, radius, fontSize, bold, uppercase, icon }.
 * Product and combo use the cart drawer look while their `same` is on. The
 * product page's corners are productButton.radius (with its other sizes).
 * Mirrored by php_backend/cod_storefront.php cods_button_looks().
 */
export function codButtonLook(settings, surface = 'drawer') {
  const b = { ...DEFAULT_COD_SETTINGS.buttons, ...(settings?.buttons || {}) };
  const pick = (l) => ({ style: l.style, bg: l.bg, color: l.color, fontSize: l.fontSize ?? 15, bold: l.bold !== false, uppercase: Boolean(l.uppercase), icon: l.icon !== false });
  const drawer = { ...pick(b), radius: b.radius ?? 12, paddingY: b.paddingY ?? 14, paddingX: b.paddingX ?? 16 };
  if (surface === 'product') {
    const own = b.product && b.product.same === false ? b.product : b;
    const pbRadius = settings?.productButton?.radius ?? DEFAULT_COD_SETTINGS.productButton.radius;
    return { ...pick(own), radius: pbRadius, text: b.productText };
  }
  if (surface === 'combo') {
    const own = b.combo && b.combo.same === false ? b.combo : null;
    return own ? { ...pick(own), radius: own.radius ?? 8, text: b.comboText } : { ...drawer, text: b.comboText };
  }
  return { ...drawer, text: b.drawerText };
}

/**
 * Merge a (possibly partial / untrusted) settings patch onto `base`, returning
 * a complete, valid settings object. Unknown keys are dropped.
 */
export function sanitizeCodSettings(patch = {}, base = DEFAULT_COD_SETTINGS) {
  const p = patch && typeof patch === 'object' ? patch : {};
  const b = { ...DEFAULT_COD_SETTINGS, ...base };
  const surfaces = { ...DEFAULT_COD_SETTINGS.surfaces, ...(b.surfaces || {}) };
  if (p.surfaces && typeof p.surfaces === 'object') {
    for (const key of COD_SURFACES) if (key in p.surfaces) surfaces[key] = Boolean(p.surfaces[key]);
  }
  const D = DEFAULT_COD_SETTINGS.buttons;
  const bb = b.buttons || {};
  const pb = p.buttons && typeof p.buttons === 'object' ? p.buttons : null;
  const buttons = {
    ...sanitizeButtonLook(pb, { ...D, ...bb }, { radius: true, padding: true }),
    drawerText: text(pb?.drawerText, bb.drawerText || D.drawerText, 60),
    productText: text(pb?.productText, bb.productText || D.productText, 60),
    comboText: text(pb?.comboText, bb.comboText || D.comboText, 60),
    product: sanitizeButtonLook(pb?.product, { ...D.product, ...(bb.product || {}) }, { same: true }),
    combo: sanitizeButtonLook(pb?.combo, { ...D.combo, ...(bb.combo || {}) }, { same: true, radius: true }),
  };
  const productButton = { ...DEFAULT_COD_SETTINGS.productButton, ...(b.productButton || {}) };
  // Stored before buyNowPlacement existed: its replaceBuyNow decides.
  if (!COD_BUY_NOW_PLACEMENTS.includes(b.productButton?.buyNowPlacement)) productButton.buyNowPlacement = b.productButton?.replaceBuyNow === false ? 'above' : 'replace';
  productButton.replaceOn = sanitizeCodPicks(null, productButton.replaceOn);
  if (!COD_REST_PLACEMENTS.includes(productButton.restPlacement)) productButton.restPlacement = 'above';
  productButton.showOn = sanitizeShowOn(null, productButton.showOn);
  if (p.productButton && typeof p.productButton === 'object') {
    const q = p.productButton;
    if (COD_BUY_NOW_PLACEMENTS.includes(q.buyNowPlacement)) productButton.buyNowPlacement = q.buyNowPlacement;
    else if ('replaceBuyNow' in q) productButton.buyNowPlacement = q.replaceBuyNow ? 'replace' : (productButton.buyNowPlacement === 'below' ? 'below' : 'above');
    if (q.replaceOn && typeof q.replaceOn === 'object') productButton.replaceOn = sanitizeCodPicks(q.replaceOn, productButton.replaceOn);
    if (COD_REST_PLACEMENTS.includes(q.restPlacement)) productButton.restPlacement = q.restPlacement;
    if (q.showOn && typeof q.showOn === 'object') productButton.showOn = sanitizeShowOn(q.showOn, productButton.showOn);
    if ('buyNowSelector' in q) productButton.buyNowSelector = isValidDrawerSelector(String(q.buyNowSelector ?? '')) ? String(q.buyNowSelector).trim() : '';
    if ('buyNowText' in q) productButton.buyNowText = typeof q.buyNowText === 'string' ? q.buyNowText.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    for (const [key, [min, max]] of Object.entries(COD_PRODUCT_BUTTON_LIMITS)) {
      if (key in q) productButton[key] = int(q[key], productButton[key], min, max);
    }
  }
  productButton.replaceBuyNow = productButton.buyNowPlacement === 'replace';
  const sheet = { ...DEFAULT_COD_SETTINGS.sheet, ...(b.sheet || {}) };
  if (p.sheet && typeof p.sheet === 'object') {
    const q = p.sheet;
    if ('logo' in q) sheet.logo = isValidCodLogo(q.logo) ? q.logo : '';
    if (['sm', 'md', 'lg'].includes(q.logoSize)) sheet.logoSize = q.logoSize;
    if ('accent' in q) sheet.accent = HEX_RE.test(q.accent || '') ? q.accent : '';
    if (['rounded', 'soft', 'sharp'].includes(q.radius)) sheet.radius = q.radius;
    if ('showSummary' in q) sheet.showSummary = Boolean(q.showSummary);
    if ('showTrust' in q) sheet.showTrust = Boolean(q.showTrust);
    if ('thankYouText' in q) sheet.thankYouText = typeof q.thankYouText === 'string' ? q.thankYouText.trim().slice(0, 120) : '';
    if ('termsUrl' in q) sheet.termsUrl = isValidTermsUrl(q.termsUrl) ? String(q.termsUrl).trim() : '';
    if ('showCoupon' in q) sheet.showCoupon = Boolean(q.showCoupon);
    if ('couponLabel' in q) sheet.couponLabel = text(q.couponLabel, DEFAULT_COD_SETTINGS.sheet.couponLabel, 40);
    if ('couponOpen' in q) sheet.couponOpen = Boolean(q.couponOpen);
    if ('offers' in q) sheet.offers = parseCodOffers(q.offers);
  }
  sheet.colors = sanitizeSheetColors(p.sheet?.colors, sheet.colors);
  const tracking = { ...DEFAULT_COD_SETTINGS.tracking, ...(b.tracking || {}) };
  if (p.tracking && typeof p.tracking === 'object') {
    const t = p.tracking;
    if ('ga4Id' in t) {
      const id = String(t.ga4Id || '').trim().toUpperCase();
      tracking.ga4Id = GA4_ID_RE.test(id) ? id : '';
    }
    if ('metaPixelId' in t) {
      const id = String(t.metaPixelId || '').trim();
      tracking.metaPixelId = META_PIXEL_RE.test(id) ? id : '';
    }
    if (META_CONTENT_ID_FORMATS.includes(t.metaContentId)) tracking.metaContentId = t.metaContentId;
    if ('dataLayer' in t) tracking.dataLayer = Boolean(t.dataLayer);
    if ('partialCodPurchase' in t) tracking.partialCodPurchase = t.partialCodPurchase === true;
  }
  const has = (key) => Object.prototype.hasOwnProperty.call(p, key);
  const pick = (key, allowed) => (has(key) && allowed.includes(p[key]) ? p[key] : allowed.includes(b[key]) ? b[key] : DEFAULT_COD_SETTINGS[key]);
  const codFee = has('codFee') ? money(p.codFee, b.codFee) : money(b.codFee);
  const codFeePercent = has('codFeePercent') ? feePercent(p.codFeePercent, b.codFeePercent) : feePercent(b.codFeePercent, 0);
  const codFeePercentFrom = has('codFeePercentFrom') ? money(p.codFeePercentFrom, b.codFeePercentFrom) : money(b.codFeePercentFrom);
  // The fee ranges: as given; else built from the older fields when those are
  // given (settings saved before the ranges, or a patch of only them); else the base's.
  const legacyFee = ['codFee', 'codFeePercent', 'codFeePercentFrom'].some(has);
  const codFeeTiers = has('codFeeTiers') ? sanitizeCodFeeTiers(p.codFeeTiers)
    : legacyFee ? legacyCodFeeTiers({ codFee, codFeePercent, codFeePercentFrom })
      : sanitizeCodFeeTiers(codFeeTiersOf(b));
  // Before the fee switch existed, codFee itself was the switch (charged
  // whenever above 0). So a patch or stored settings with an amount but no
  // switch mean "on when there's an amount".
  const baseFeeFlag = base !== DEFAULT_COD_SETTINGS && typeof base?.codFeeEnabled === 'boolean' ? base.codFeeEnabled : null;
  let drawerSelector = has('drawerSelector') ? String(p.drawerSelector ?? '').trim() : String(b.drawerSelector || '').trim();
  if (drawerSelector && !isValidDrawerSelector(drawerSelector)) drawerSelector = has('drawerSelector') ? String(b.drawerSelector || '') : '';
  const out = {
    enabled: has('enabled') ? Boolean(p.enabled) : Boolean(b.enabled),
    surfaces,
    drawerPlacement: pick('drawerPlacement', COD_DRAWER_PLACEMENTS),
    comboPlacement: pick('comboPlacement', COD_COMBO_PLACEMENTS),
    drawerSelector,
    drawerCheckoutText: has('drawerCheckoutText')
      ? (typeof p.drawerCheckoutText === 'string' ? p.drawerCheckoutText.replace(/\s+/g, ' ').trim().slice(0, 60) : '')
      : String(b.drawerCheckoutText || ''),
    drawerContinue: sanitizeContinueShopping(has('drawerContinue') ? p.drawerContinue : null, b.drawerContinue),
    codFeeEnabled: has('codFeeEnabled') ? Boolean(p.codFeeEnabled) : has('codFee') ? codFee > 0 : baseFeeFlag ?? codFee > 0,
    codFeeTiers,
    codFee,
    codFeePercent,
    codFeePercentFrom,
    codFeeProducts: sanitizeCodFeeProducts(has('codFeeProducts') ? p.codFeeProducts : null, b.codFeeProducts),
    showCodFee: has('showCodFee') ? Boolean(p.showCodFee) : b.showCodFee !== false,
    codFeeLabel: text(has('codFeeLabel') ? p.codFeeLabel : b.codFeeLabel, COD_FEE_LABEL_DEFAULT, 40),
    shippingFee: has('shippingFee') ? money(p.shippingFee, b.shippingFee) : money(b.shippingFee),
    freeShippingAbove: has('freeShippingAbove') ? money(p.freeShippingAbove, b.freeShippingAbove) : money(b.freeShippingAbove),
    shippingMode: pick('shippingMode', COD_SHIPPING_MODES),
    minOrder: has('minOrder') ? money(p.minOrder, b.minOrder) : money(b.minOrder),
    maxOrder: has('maxOrder') ? money(p.maxOrder, b.maxOrder) : money(b.maxOrder),
    rangePayOnline: has('rangePayOnline') ? Boolean(p.rangePayOnline) : b.rangePayOnline !== false,
    belowMinText: has('belowMinText')
      ? (typeof p.belowMinText === 'string' ? p.belowMinText.replace(/\s+/g, ' ').trim().slice(0, 80) : '')
      : String(b.belowMinText || ''),
    requireOtp: has('requireOtp') ? Boolean(p.requireOtp) : Boolean(b.requireOtp),
    dailyLimitPerPhone: int(has('dailyLimitPerPhone') ? p.dailyLimitPerPhone : b.dailyLimitPerPhone, 3, 1, 50),
    blockedPincodes: parsePincodes(has('blockedPincodes') ? p.blockedPincodes : b.blockedPincodes),
    excludedProductTags: parseTags(has('excludedProductTags') ? p.excludedProductTags : b.excludedProductTags),
    excludedBehavior: pick('excludedBehavior', COD_EXCLUDED_BEHAVIORS),
    unlisted: sanitizeUnlisted(p.unlisted, b.unlisted),
    allowCoupons: has('allowCoupons') ? Boolean(p.allowCoupons) : b.allowCoupons !== false,
    couponMaxDiscount: has('couponMaxDiscount') ? money(p.couponMaxDiscount, b.couponMaxDiscount) : money(b.couponMaxDiscount),
    cartDiscounts: has('cartDiscounts') ? Boolean(p.cartDiscounts) : b.cartDiscounts !== false,
    prepaidNudgeText: has('prepaidNudgeText') ? (typeof p.prepaidNudgeText === 'string' ? p.prepaidNudgeText.trim().slice(0, 140) : '') : String(b.prepaidNudgeText || ''),
    prepaidPrompt: sanitizePrepaidPrompt(p.prepaidPrompt, b.prepaidPrompt),
    payOnlineVia: pick('payOnlineVia', COD_PAY_ONLINE_VIA),
    form: sanitizeCodForm(p.form, b.form),
    orderTags: parseTags(has('orderTags') ? p.orderTags : b.orderTags),
    buttons,
    productButton,
    sheet,
    tracking,
    productPayment: sanitizeProductPayment(p.productPayment, b.productPayment),
    partialCod: sanitizePartialCod(p.partialCod, b.partialCod),
    fullPay: sanitizeFullPay(p.fullPay, b.fullPay),
  };
  return out;
}

const GA_CLIENT_RE = /^\d{1,20}\.\d{1,20}$/;
const GA_SESSION_RE = /^\d{1,20}$/;
const FB_COOKIE_RE = /^fb\.\d\.\d{1,20}\.[\w.-]{1,200}$/;

/**
 * The shopper's analytics context sent with a COD order (from brix_cod.js):
 * GA client/session ids, Meta _fbp/_fbc cookies, consent flags and the page URL.
 * Untrusted input — anything that doesn't look right is dropped. Missing consent = false.
 */
export function sanitizeCodTrack(input) {
  const t = input && typeof input === 'object' ? input : {};
  const pick = (value, re) => (typeof value === 'string' && re.test(value) ? value : '');
  let pageUrl = '';
  if (typeof t.pageUrl === 'string' && t.pageUrl.length <= 500) {
    try {
      const u = new URL(t.pageUrl);
      if (u.protocol === 'https:' || u.protocol === 'http:') pageUrl = u.href;
    } catch { /* ignore */ }
  }
  return {
    gaClientId: pick(t.gaClientId, GA_CLIENT_RE),
    gaSessionId: pick(t.gaSessionId, GA_SESSION_RE),
    fbp: pick(t.fbp, FB_COOKIE_RE),
    fbc: pick(t.fbc, FB_COOKIE_RE),
    consent: {
      analytics: t.consent?.analytics === true,
      marketing: t.consent?.marketing === true,
    },
    pageUrl,
  };
}

/** "+91 98765 43210", "09876543210", "919876543210" → "9876543210", else null. */
export function normalizeIndianPhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function isValidPincode(value) {
  return PIN_RE.test(String(value || '').trim());
}

export function maskPhone(phone) {
  const p = String(phone || '');
  return p.length === 10 ? `${p.slice(0, 2)}XXXX${p.slice(6)}` : 'XXXXXXXXXX';
}

export function splitName(full) {
  const parts = String(full || '').trim().replace(/\s+/g, ' ').split(' ');
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
}

/**
 * Line properties that mark lines whose price only Shopify checkout can apply:
 * free reward gifts. (Packs are fine: COD gives them the Pack price itself,
 * cod.server.js packAdjustments.)
 */
export function isCheckoutOnlyLine(properties) {
  const props = properties || {};
  return props._brixReward === 'true' || props._brixReward === true;
}

/**
 * The COD fee actually charged for an order of `subtotal` (0 while the fee
 * switch is off): the fee of the range the order value falls in
 * (codFeeTiers). Without a subtotal, the first range's fixed fee.
 * brix_cod.js codFeeFor mirrors this exactly (same rounding).
 */
export function codFeeOf(settings, subtotal = null, productIds = null) {
  if (settings.codFeeEnabled === false) return 0;
  return codProductFee(settings, codTierFee(codFeeTiersOf(settings), subtotal), productIds);
}

/**
 * The fee for an order of these products (`productIds`, gids or numeric;
 * null = not known, the normal fee): products with their own fee
 * (codFeeProducts) only → that fee; mixed with others → the higher of the
 * two; none of them → `normal`. Mirrored by brix_cod.js codFeeFor.
 */
export function codProductFee(settings, normal, productIds) {
  const own = settings?.codFeeProducts;
  const picked = new Set((own?.products || []).map((p) => numericId(p?.id ?? p)).filter(Boolean));
  const ids = (Array.isArray(productIds) ? productIds : []).map(numericId).filter(Boolean);
  if (!picked.size || !ids.some((id) => picked.has(id))) return normal;
  const fee = money(own.fee);
  return ids.every((id) => picked.has(id)) ? fee : Math.max(normal, fee);
}

/**
 * Shipping + COD fee charged as the order's shipping line. `shipping` = the
 * chosen delivery option's price under advanced shipping (shipping.shared.js
 * quoteShipping); without it, the simple flat fee and free-shipping threshold.
 */
export function codCharges(settings, subtotal, shipping = null, productIds = null) {
  if (shipping == null) {
    // Shopify's rates are known only with an address (quoteCod): none until then.
    shipping = settings.shippingMode !== 'shopify' && settings.shippingFee > 0 && !(settings.freeShippingAbove > 0 && subtotal >= settings.freeShippingAbove)
      ? settings.shippingFee
      : 0;
  }
  shipping = money(shipping);
  const codFee = codFeeOf(settings, subtotal, productIds);
  return { shipping, codFee, total: money(shipping + codFee) };
}

/**
 * The line under the greyed COD button below the minimum: the merchant's words
 * with {amount} (the minimum) and {remaining} (how much more to add), or the
 * default. brix_cod.js belowMinReason does the same on the storefront.
 */
export function belowMinMessage(settings, subtotal, format = formatInr) {
  const own = String(settings.belowMinText || '').trim();
  if (!own) return `Available on orders from ${format(settings.minOrder)}`;
  const values = { amount: format(settings.minOrder), remaining: format(Math.max(0, Math.round((settings.minOrder - subtotal) * 100) / 100)) };
  return own.replace(/\{\{?\s*(amount|remaining)\s*\}?\}/g, (all, key) => values[key]);
}

/**
 * Rules checked against the real (Shopify-calculated) subtotal.
 * Returns null when COD is allowed, else { code, message } safe to show shoppers.
 */
export function checkCodRules({ settings, subtotal, pincode, productTags = [], surface, format = formatInr }) {
  if (!settings.enabled) return { code: 'cod_disabled', message: 'Cash on Delivery is not available right now.' };
  if (surface && settings.surfaces[surface] === false) return { code: 'cod_disabled', message: 'Cash on Delivery is not available here.' };
  if (settings.minOrder > 0 && subtotal < settings.minOrder) {
    return { code: 'below_min', message: `Cash on Delivery is available on orders from ${format(settings.minOrder)}.` };
  }
  if (settings.maxOrder > 0 && subtotal > settings.maxOrder) {
    return { code: 'above_max', message: `Cash on Delivery is available on orders up to ${format(settings.maxOrder)}.` };
  }
  if (pincode && settings.blockedPincodes.includes(String(pincode).trim())) {
    return { code: 'pincode_blocked', message: `Cash on Delivery isn't available for PIN code ${String(pincode).trim()}.` };
  }
  const excluded = settings.excludedProductTags.map((t) => t.toLowerCase());
  if (excluded.length && productTags.some((t) => excluded.includes(String(t).toLowerCase()))) {
    return { code: 'product_excluded', message: 'One of these products is not available with Cash on Delivery.' };
  }
  return null;
}

/** Money formatter for the store's real currency (never hardcoded). */
export function moneyFormatter(currencyCode = 'INR') {
  let nf;
  try { nf = new Intl.NumberFormat('en-IN', { style: 'currency', currency: currencyCode }); } catch { nf = null; }
  return (amount) => {
    const n = Number(amount) || 0;
    return nf ? nf.format(n) : `${currencyCode} ${n.toFixed(2)}`;
  };
}

export const formatInr = moneyFormatter('INR');

// Shopify's province codes for India (CountryCode IN).
const INDIA_STATE_CODES = {
  'andaman and nicobar islands': 'AN', 'andhra pradesh': 'AP', 'arunachal pradesh': 'AR', assam: 'AS', bihar: 'BR',
  chandigarh: 'CH', chhattisgarh: 'CG', 'dadra and nagar haveli and daman and diu': 'DN', 'dadra and nagar haveli': 'DN',
  'daman and diu': 'DD', delhi: 'DL', goa: 'GA', gujarat: 'GJ', haryana: 'HR', 'himachal pradesh': 'HP',
  'jammu and kashmir': 'JK', jharkhand: 'JH', karnataka: 'KA', kerala: 'KL', ladakh: 'LA', lakshadweep: 'LD',
  'madhya pradesh': 'MP', maharashtra: 'MH', manipur: 'MN', meghalaya: 'ML', mizoram: 'MZ', nagaland: 'NL',
  odisha: 'OR', orissa: 'OR', puducherry: 'PY', pondicherry: 'PY', punjab: 'PB', rajasthan: 'RJ', sikkim: 'SK',
  'tamil nadu': 'TN', telangana: 'TS', tripura: 'TR', 'uttar pradesh': 'UP', uttarakhand: 'UK', 'west bengal': 'WB',
};

export const INDIA_STATES = Object.keys(INDIA_STATE_CODES)
  .filter((s) => !['orissa', 'pondicherry', 'dadra and nagar haveli', 'daman and diu'].includes(s))
  .map((s) => s.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bAnd\b/g, 'and'));

export function provinceCodeFor(state) {
  const key = String(state || '').toLowerCase().replace(/&/g, 'and').replace(/\s+/g, ' ').trim();
  return INDIA_STATE_CODES[key] || null;
}

/** Validate the shopper's address form. Returns { address } or { error }. */
export function validateAddress(input = {}) {
  const name = String(input.name || '').trim().replace(/\s+/g, ' ');
  const address1 = String(input.address1 || '').trim();
  const address2 = String(input.address2 || '').trim();
  const city = String(input.city || '').trim();
  const state = String(input.state || '').trim();
  const pincode = String(input.pincode || '').trim();
  const email = String(input.email || '').trim();
  if (name.length < 2) return { error: 'Enter your full name.' };
  if (address1.length < 5) return { error: 'Enter your house number, street and area.' };
  if (!isValidPincode(pincode)) return { error: 'Enter a valid 6-digit PIN code.' };
  if (city.length < 2) return { error: 'Enter your city.' };
  if (state.length < 2) return { error: 'Choose your state.' };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Enter a valid email address, or leave it empty.' };
  return {
    address: {
      name: name.slice(0, 80), address1: address1.slice(0, 200), address2: address2.slice(0, 200),
      city: city.slice(0, 80), state: state.slice(0, 80), pincode, email: email.slice(0, 120),
    },
  };
}

/** Normalize storefront line input: [{ variantId, quantity, properties }]. */
export function normalizeLines(items) {
  if (!Array.isArray(items) || items.length === 0) return { error: 'Your cart is empty.' };
  if (items.length > 50) return { error: 'Too many items for one Cash on Delivery order.' };
  const merged = new Map();
  for (const item of items) {
    const id = String(item?.variantId ?? item?.variant_id ?? '').split('/').pop();
    const quantity = Math.trunc(Number(item?.quantity));
    if (!/^\d+$/.test(id) || !Number.isFinite(quantity) || quantity < 1 || quantity > 100) {
      return { error: 'One of the items in your cart is not valid. Refresh the page and try again.' };
    }
    const properties = {};
    for (const [k, v] of Object.entries(item?.properties || {})) {
      if (typeof k === 'string' && k.length <= 60 && v != null && String(v).length <= 250) properties[k] = String(v);
    }
    const key = `${id}|${JSON.stringify(properties)}`;
    const prev = merged.get(key);
    merged.set(key, { variantId: id, quantity: (prev?.quantity || 0) + quantity, properties });
  }
  return { lines: [...merged.values()] };
}
