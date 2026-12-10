/**
 * BRIX Packs — shared (client + server) domain logic.
 *
 * Everything here is pure (no I/O, no React) so the admin builder, the admin
 * list/detail pages, the storefront API and the tests all use the exact same
 * pricing, validation and customization rules. Derived prices are NEVER the
 * source of truth: they are recomputed from the live Shopify variant price
 * every time a Pack is read, previewed, saved or served to the storefront.
 */
import { formatMoney } from './currency.shared.js';

// ─── Constants ───────────────────────────────────────────────────────────────

// Template ids are stored in brix_packs.template — keep them stable.
export const PACK_TEMPLATES = [
  { id: 'same_variant', name: 'Same Variant', description: 'Shoppers pick a quantity of the selected variant. Simple list of offers.', preview: 'Buy 1 · Buy 2 · Buy 3', recommended: 'Best for repeat purchases' },
  { id: 'choose_each_item', name: 'Choose Each Item', description: 'Shoppers pick a real Shopify variant for every item in the Pack.', preview: 'M · S · L', recommended: 'Best for mix and match' },
  { id: 'visual_offer', name: 'Visual Offer', description: 'Large promotional cards with product image and prominent savings.', preview: 'BEST VALUE — Save 12%', recommended: 'Best for promotions' },
  { id: 'fixed_combo', name: 'Fixed Combo', description: 'Each pack is this product plus products you choose, e.g. a main product + a matching add-on.', preview: 'Main product + Add-on', recommended: 'Best for sets and outfits' },
];
// Customer-facing Pack types. `template` (stored) stays the source of truth
// for rendering/behavior family: Standard = same_variant (or visual_offer,
// its image-card layout), Mix & Match = choose_each_item. `pack_type` (also
// stored, see below) is the authoritative merchant-facing axis the Pack
// belongs to a *product* on — same_variant vs mix_match — and always keeps
// `template` in sync: mix_match forces template='choose_each_item'.
export const PACK_TYPES = [
  { id: 'same_variant', name: 'Same Variant', templates: ['same_variant', 'visual_offer'], defaultTemplate: 'same_variant', description: 'Customer buys multiple quantities. With Horizontal Select or Image Variant Select each item is still chosen separately; Quick Add Picker uses one variant for all.', example: 'Black / Medium × 3' },
  { id: 'mix_match', name: 'Mix & Match', templates: ['choose_each_item'], defaultTemplate: 'choose_each_item', description: 'Customer can combine different variants in one Pack.', example: 'Black / Medium + White / Small + Blue / Medium' },
  // Fixed Combo: each tier is this product (the shopper picks its variant) plus fixed
  // products the merchant chose for that tier (tier.items, exact variants). The shopper
  // picks a pack; every item goes into the cart as one Pack.
  { id: 'combo', name: 'Fixed Combo', templates: ['fixed_combo'], defaultTemplate: 'fixed_combo', description: 'Each pack is this product plus fixed products you choose, e.g. Pack 2 = this product + a matching add-on. Shoppers only pick this product\'s variant.', example: 'Main product + Add-on' },
];
export const VALID_PACK_TYPES = new Set(PACK_TYPES.map((type) => type.id));
export const packTypeOf = (template) => PACK_TYPES.find((type) => type.templates.includes(template)) || PACK_TYPES[0];

// A Pack belongs to a Shopify product first, then declares which of that
// product's variants it applies to: every variant ('all'), or a merchant-
// curated subset ('selected'). Replaces the old "exactly one variant" model.
export const VARIANT_SCOPES = ['all', 'selected'];
export const VALID_VARIANT_SCOPES = new Set(VARIANT_SCOPES);

export const VALID_TEMPLATES = new Set(PACK_TEMPLATES.map((template) => template.id));
export const VALID_STATUSES = new Set(['draft', 'active', 'inactive', 'configuration_error']);
// 'set' = a set pack price ("Buy 2 for ₹999"): the discount is the pack's full price minus
// that price, never below zero (a pack that already costs less gets nothing).
export const DISCOUNT_TYPES = ['none', 'percentage', 'fixed', 'set'];
export const MAX_TIERS = 6;
export const MAX_TIER_QUANTITY = 100;

// Line-item property names written by the storefront and read by the
// checkout discount function (extensions/brix-packs-discount).
export const PACK_LINE_PROPERTIES = {
  packId: '_brix_pack_id',
  quantity: '_brix_pack_quantity',
  version: '_brix_pack_version',
  group: '_brix_pack_group',
  // Display only (the cart drawer's pack card): the pack's name, or a Fixed Combo's contents.
  name: '_brix_pack_name',
};

// ─── Shopify ID helpers ──────────────────────────────────────────────────────

const GID_RE = /^gid:\/\/shopify\/[A-Za-z]+\/(\d+)(?:\?.*)?$/;

/** "gid://shopify/Product/123" | 123 | "123" -> "123"; anything else -> null. */
export function toNumericId(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (/^\d+$/.test(text)) return text;
  const match = GID_RE.exec(text);
  return match ? match[1] : null;
}

export function toGid(type, value) {
  const id = toNumericId(value);
  return id ? `gid://shopify/${type}/${id}` : null;
}

/** Exact comparison — 123 never matches 1123 (unlike String#endsWith). */
export function sameShopifyId(a, b) {
  const left = toNumericId(a);
  const right = toNumericId(b);
  return left !== null && right !== null && left === right;
}

// ─── Variant coverage (pack_type + variant_scope + allowed_variant_ids) ───────

/** Coerce a raw (browser-submitted) list of variant ids to a deduped numeric-string array. */
export function normalizeVariantIds(rawIds) {
  if (!Array.isArray(rawIds)) return [];
  const seen = new Set();
  for (const raw of rawIds) {
    const id = toNumericId(raw);
    if (id) seen.add(id);
  }
  return [...seen];
}

/**
 * Validate how a Pack covers its product's variants, given the product's
 * REAL variant ids (from Shopify — never trust the browser's own list).
 * Returns { valid, errors, allowedVariantIds } where allowedVariantIds is the
 * normalised, product-scoped list to persist ('all' scope stores [] — it is
 * resolved against the live variant list on every read instead of a snapshot
 * that would silently go stale when the merchant adds a new variant).
 */
export function validateVariantCoverage({ packType, variantScope, allowedVariantIds }, productVariantIds) {
  const errors = [];
  if (!VALID_PACK_TYPES.has(packType)) errors.push({ field: 'packType', message: 'Choose a valid Pack type.' });
  if (!VALID_VARIANT_SCOPES.has(variantScope)) errors.push({ field: 'variantScope', message: 'Choose a valid variant scope.' });
  if (errors.length) return { valid: false, errors, allowedVariantIds: [] };

  const productIds = new Set(productVariantIds.map((id) => toNumericId(id)).filter(Boolean));
  if (variantScope === 'all') {
    if (productIds.size === 0) errors.push({ field: 'variantScope', message: 'This product has no variants to apply the Pack to.' });
    return { valid: errors.length === 0, errors, allowedVariantIds: [] };
  }

  const requested = normalizeVariantIds(allowedVariantIds);
  const foreign = requested.filter((id) => !productIds.has(id));
  if (foreign.length) errors.push({ field: 'allowedVariantIds', message: 'One or more selected variants do not belong to this product.' });
  const owned = requested.filter((id) => productIds.has(id));
  if (owned.length === 0) {
    errors.push({ field: 'allowedVariantIds', message: packType === 'mix_match' ? 'Select at least one variant customers can choose from.' : 'Select at least one variant this Pack applies to.' });
  }
  return { valid: errors.length === 0, errors, allowedVariantIds: owned };
}

// ─── Fixed Combo items (pack type 'combo') ─────────────────────────────────
//
// tier.items = [{ productId, variantId, quantity, handle, title, variantTitle, image, pick? }]:
// the products in that pack besides this product (one unit of it, the shopper's
// variant). The tier's quantity is always 1 + the items' quantities.
// `pick: true` = the shopper chooses that product's variant too (a blouse's size): any of its
// variants counts, and `variantId` is just one of them (for prices before the shopper picks).

export const COMBO_MAX_ITEMS = 5;
export const COMBO_MAX_ITEM_QUANTITY = 10;

export function sanitizeComboItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    const productId = toNumericId(item?.productId);
    const variantId = toNumericId(item?.variantId);
    const quantity = Math.round(Number(item?.quantity ?? 1));
    if (!productId || !variantId || !Number.isFinite(quantity) || quantity < 1) continue;
    const pick = item?.pick === true;
    // One entry per variant; a "shoppers choose" product is one entry for the whole product.
    const existing = out.find((x) => (pick || x.pick ? x.pick === pick && x.productId === productId : x.variantId === variantId));
    if (existing) { existing.quantity = Math.min(COMBO_MAX_ITEM_QUANTITY, existing.quantity + quantity); continue; }
    out.push({
      productId,
      variantId,
      quantity: Math.min(COMBO_MAX_ITEM_QUANTITY, quantity),
      handle: typeof item?.handle === 'string' ? item.handle.trim().slice(0, 255) : '',
      title: typeof item?.title === 'string' ? item.title.trim().slice(0, 255) : '',
      variantTitle: pick ? '' : (typeof item?.variantTitle === 'string' ? item.variantTitle.trim().slice(0, 255) : ''),
      image: typeof item?.image === 'string' && /^https:\/\//.test(item.image.trim()) ? item.image.trim().slice(0, 1000) : '',
      ...(pick ? { pick: true } : {}),
    });
    if (out.length >= COMBO_MAX_ITEMS) break;
  }
  return out;
}

function comboContentsKey(items) {
  return items.map((item) => `${item.pick ? `p${item.productId}` : item.variantId}x${item.quantity}`).sort().join(',');
}

/** A combo tier's item count: this product (1) + its fixed items. */
export function comboTierQuantity(tier) {
  return 1 + sanitizeComboItems(tier?.items).reduce((sum, item) => sum + item.quantity, 0);
}

/**
 * Combo tiers are valid when each fixed item is another product (not this
 * one). Returns { valid, errors: [{ index, field, message }] }.
 */
export function validateComboTiers(tiers, productId) {
  const errors = [];
  const main = toNumericId(productId);
  (Array.isArray(tiers) ? tiers : []).forEach((tier, index) => {
    const items = sanitizeComboItems(tier?.items);
    if (items.some((item) => item.productId === main)) errors.push({ index, field: 'items', message: 'A pack\'s other products can\'t include this product itself.' });
    if (Array.isArray(tier?.items) && tier.items.length > COMBO_MAX_ITEMS) errors.push({ index, field: 'items', message: `A pack can hold at most ${COMBO_MAX_ITEMS} other products.` });
    // A product the shopper chooses can't also be in the same pack as one fixed variant (checkout couldn't tell them apart).
    const both = items.find((item) => item.pick && items.some((other) => !other.pick && other.productId === item.productId));
    if (both) errors.push({ index, field: 'items', message: `${both.title || 'A product'} is in this pack twice: once for shoppers to choose and once as a fixed variant. Keep one.` });
    // Two packs with the same contents: checkout couldn't tell which one the shopper chose.
    const key = comboContentsKey(items);
    const twin = (Array.isArray(tiers) ? tiers : []).findIndex((other, i) => i < index && comboContentsKey(sanitizeComboItems(other?.items)) === key);
    if (twin >= 0) errors.push({ index, field: 'items', message: items.length ? `This pack holds the same products as pack ${twin + 1}. Change its products.` : `Add products to this pack: pack ${twin + 1} is already this product on its own.` });
  });
  return { valid: errors.length === 0, errors };
}

// ─── Extra products (a Mix & Match pack may draw from other products too) ─────
//
// The pack's own product stays the "main" product (productId / variantId /
// variantScope, unchanged). `extraProducts` are more products shoppers can pick
// items from, each with its own variant coverage. `showOn` = extra product
// pages the pack is shown on (it always shows on the main product's page).

export const MAX_EXTRA_PRODUCTS = 6;
export const MAX_SHOW_ON = 20;
const HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,254}$/;

/** Browser-submitted extra products → a clean list (numeric ids, safe handle, https image). Never throws. */
export function sanitizeExtraProducts(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const productId = toNumericId(item?.productId);
    if (!productId || seen.has(productId)) continue;
    seen.add(productId);
    const variantScope = item?.variantScope === 'all' ? 'all' : 'selected';
    out.push({
      productId,
      handle: HANDLE_RE.test(String(item?.handle || '')) ? String(item.handle) : '',
      title: String(item?.title || '').slice(0, 255),
      image: /^https:\/\//.test(String(item?.image || '')) ? String(item.image).slice(0, 500) : '',
      variantScope,
      allowedVariantIds: variantScope === 'all' ? [] : normalizeVariantIds(item?.allowedVariantIds),
    });
    if (out.length >= MAX_EXTRA_PRODUCTS) break;
  }
  return out;
}

// ─── One Pack on many products (appliesTo) ────────────────────────────────────
//
// Besides its own product (productId, used for previews and variant setup), a Pack can be
// used on more products and on whole collections. On each of those product pages it sells
// that page's product (every variant), with the same packs, prices and design. `sync` on a
// collection: products added to it later get the Pack too (checked live: the storefront
// passes the page's collections, checkout asks Shopify via inCollections). `excluded`:
// products of a collection the merchant left out. A product with its own Pack keeps it.
export const MAX_APPLIES_PRODUCTS = 100;
export const MAX_APPLIES_COLLECTIONS = 10;
export const MAX_APPLIES_EXCLUDED = 100;
export const MAX_FROZEN_PRODUCTS = 250;

/** Browser-submitted appliesTo -> { products, collections, excluded }. Never throws. */
export function sanitizeAppliesTo(raw, mainProductId = null) {
  const main = toNumericId(mainProductId);
  const products = [];
  const seen = new Set(main ? [main] : []);
  for (const item of Array.isArray(raw?.products) ? raw.products : []) {
    const productId = toNumericId(item?.productId);
    if (!productId || seen.has(productId)) continue;
    seen.add(productId);
    products.push({
      productId,
      handle: HANDLE_RE.test(String(item?.handle || '')) ? String(item.handle) : '',
      title: String(item?.title || '').slice(0, 255),
      image: /^https:\/\//.test(String(item?.image || '')) ? String(item.image).slice(0, 500) : '',
    });
    if (products.length >= MAX_APPLIES_PRODUCTS) break;
  }
  const collections = [];
  const seenCollections = new Set();
  for (const item of Array.isArray(raw?.collections) ? raw.collections : []) {
    const collectionId = toNumericId(item?.collectionId);
    if (!collectionId || seenCollections.has(collectionId)) continue;
    seenCollections.add(collectionId);
    collections.push({
      collectionId,
      handle: HANDLE_RE.test(String(item?.handle || '')) ? String(item.handle) : '',
      title: String(item?.title || '').slice(0, 255),
      productsCount: Number.isInteger(Number(item?.productsCount)) && Number(item.productsCount) >= 0 ? Number(item.productsCount) : null,
      sync: item?.sync !== false,
      // Not synced: the collection's products when the Pack was saved (the server fills these in).
      ...(item?.sync === false ? { frozenIds: [...new Set((Array.isArray(item?.frozenIds) ? item.frozenIds : []).map((id) => toNumericId(id)).filter(Boolean))].slice(0, MAX_FROZEN_PRODUCTS) } : {}),
    });
    if (collections.length >= MAX_APPLIES_COLLECTIONS) break;
  }
  const excluded = [...new Set((Array.isArray(raw?.excluded) ? raw.excluded : []).map((id) => toNumericId(id)).filter((id) => id && id !== main))].slice(0, MAX_APPLIES_EXCLUDED);
  return { products, collections, excluded };
}

/** Product ids the Pack runs on besides its own product: listed products + products of collections that don't sync. */
export function appliesProductIds(appliesTo) {
  const applies = appliesTo || {};
  const excluded = new Set(applies.excluded || []);
  const ids = [...(applies.products || []).map((item) => item.productId), ...(applies.collections || []).flatMap((item) => (item.sync === false ? item.frozenIds || [] : []))];
  return [...new Set(ids)].filter((id) => !excluded.has(id));
}

/** Collection ids whose products (now and later) get the Pack. */
export function appliesCollectionIds(appliesTo) {
  return [...new Set(((appliesTo || {}).collections || []).filter((item) => item.sync !== false).map((item) => item.collectionId))];
}

/** Does this Pack also run on other products or collections? */
export function isSharedPack(pack) {
  const applies = pack?.appliesTo;
  return Boolean(applies && ((applies.products || []).length || (applies.collections || []).length));
}

/** Product ids (numeric strings) of extra pages a pack is shown on, deduped and capped. */
export function sanitizeShowOn(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((id) => toNumericId(id)).filter(Boolean))].slice(0, MAX_SHOW_ON);
}

/**
 * Rules that need no Shopify data. Extra products only make sense when shoppers
 * pick each item (Mix & Match); the main product can't be listed twice; every
 * "selected" product needs at least one variant. Returns { valid, errors }.
 */
export function validateExtraProducts({ packType, productId, extraProducts }) {
  const errors = [];
  const extras = Array.isArray(extraProducts) ? extraProducts : [];
  if (extras.length === 0) return { valid: true, errors };
  if (packType !== 'mix_match') errors.push({ field: 'extraProducts', message: 'Other products can only be added to a Mix & Match Pack.' });
  if (extras.length > MAX_EXTRA_PRODUCTS) errors.push({ field: 'extraProducts', message: `A Pack can include at most ${MAX_EXTRA_PRODUCTS} other products.` });
  const main = toNumericId(productId);
  extras.forEach((item) => {
    if (toNumericId(item.productId) === main) errors.push({ field: 'extraProducts', message: 'The Pack’s main product is already included.' });
    else if (item.variantScope !== 'all' && normalizeVariantIds(item.allowedVariantIds).length === 0) {
      errors.push({ field: 'extraProducts', message: `Select at least one variant of ${item.title || 'each added product'}.` });
    }
  });
  return { valid: errors.length === 0, errors };
}


/**
 * One flat list of variants for a Pack that draws from several products. The slot pickers
 * (packs_widget.js) work on "option name -> values", so a multi-product Pack gets two synthetic
 * options: Product (the product's title) and Variant (that variant's title, or "Standard" for a
 * single-variant product). Each variant keeps its own price, stock, image and product id.
 * Mirrored by flattenPackProducts in packs_widget.js: keep in sync.
 *   products: [{ productId, title, image, variants: [{ id, title, price, ... }] }]  main product first
 */
export const PACK_PRODUCT_OPTION_NAMES = ['Product', 'Variant'];

export function flattenPackProducts(products) {
  const used = {};
  const rows = [];
  (products || []).forEach((product) => {
    const base = String(product.title || 'Product');
    used[base] = (used[base] || 0) + 1;
    // Two products can share a title: the option value must stay unique.
    const label = used[base] > 1 ? `${base} (${used[base]})` : base;
    (product.variants || []).forEach((variant) => {
      const title = variant.title && variant.title !== DEFAULT_OPTION_VALUE ? String(variant.title) : 'Standard';
      rows.push({ ...variant, id: String(variant.id), productId: product.productId, productTitle: product.title, image: variant.image || product.image || '', options: [label, title] });
    });
  });
  return { productOptions: PACK_PRODUCT_OPTION_NAMES.slice(), variants: rows };
}

// ─── Item selection: Shopify options -> real variants ────────────────────────
//
// A Pack of N lets the shopper pick N items, each a REAL Shopify variant. These
// helpers are the single description of that logic; packs_widget.js (plain
// browser JS, no imports) mirrors them function for function — keep in sync.
// Option names/values are always read from Shopify data, never assumed.

const DEFAULT_OPTION_VALUE = 'Default Title';

/**
 * Normalise option data for a Pack's variants.
 *  - productOptions: Shopify option names (['Size','Color'], as Liquid's
 *    product.options) or [{ name, values }]; may be missing.
 *  - variants: [{ id, title, options?: ['M','Black'], ... }] — `options` are the
 *    variant's option values in product-option order.
 * Returns { options: [{ name, values }], variants } where each variant gains
 * `optionValues` and `options` only lists values these variants really use (in
 * Shopify's order). A product without real options (Shopify's single "Default
 * Title" variant) has no options. If option data is missing but there are
 * several variants, one "Variant" option of their titles is used instead, so
 * a shopper can still pick every variant.
 */
export function normalizeOptionData(productOptions, variants) {
  const list = Array.isArray(variants) ? variants : [];
  const names = (Array.isArray(productOptions) ? productOptions : []).map((option) => (option && typeof option === 'object' ? option.name : option)).filter((name) => typeof name === 'string' && name);
  const valueOrder = (Array.isArray(productOptions) ? productOptions : []).map((option) => (option && Array.isArray(option.values) ? option.values.map(String) : []));
  const usable = names.length > 0 && list.length > 0 && list.every((variant) => Array.isArray(variant.options) && variant.options.length >= names.length);
  if (!usable) {
    const withTitles = list.map((variant) => ({ ...variant, optionValues: list.length > 1 ? [String(variant.title)] : [] }));
    return { options: list.length > 1 ? [{ name: 'Variant', values: withTitles.map((variant) => variant.optionValues[0]) }] : [], variants: withTitles };
  }
  const shaped = list.map((variant) => ({ ...variant, optionValues: variant.options.slice(0, names.length).map(String) }));
  if (names.length === 1 && shaped.every((variant) => variant.optionValues[0] === DEFAULT_OPTION_VALUE)) {
    return { options: [], variants: shaped.map((variant) => ({ ...variant, optionValues: [] })) };
  }
  const options = names.map((name, index) => {
    const used = [];
    for (const variant of shaped) if (!used.includes(variant.optionValues[index])) used.push(variant.optionValues[index]);
    const order = valueOrder[index] || [];
    return { name, values: [...order.filter((value) => used.includes(value)), ...used.filter((value) => !order.includes(value))] };
  });
  return { options, variants: shaped };
}

/** A fresh item selection: '' per option, except options with only one value. */
export function emptySelection(options) {
  return options.map((option) => (option.values.length === 1 ? option.values[0] : ''));
}

/** The variant matching every selected value exactly, or null. Never a "closest" match. */
export function resolveVariant(variants, options, values) {
  if (options.length === 0) return variants.length === 1 ? variants[0] : null;
  if (!Array.isArray(values) || values.length !== options.length || values.some((value) => !value)) return null;
  return variants.find((variant) => variant.optionValues.every((value, index) => value === values[index])) || null;
}

/**
 * The choices for option `index` given the options chosen BEFORE it (Shopify's
 * own cascading rule: option 1 is always open; option 2 is filtered by
 * option 1; and so on). A value is `exists` when some variant has it with the
 * earlier picks, and `available` when such a variant is also for sale.
 */
export function optionChoices(variants, options, values, index) {
  return options[index].values.map((value) => {
    const matching = variants.filter((variant) => variant.optionValues[index] === value
      && variant.optionValues.slice(0, index).every((earlier, j) => !values[j] || earlier === values[j]));
    return { value, exists: matching.length > 0, available: matching.some((variant) => variant.availableForSale !== false) };
  });
}

/**
 * Where one item stands: { variant, problem } with problem one of
 *   null | 'incomplete' (an option is not chosen) | 'unavailable' (no such
 *   combination) | 'sold_out'. `missing` lists the unchosen option names.
 */
export function selectionStatus(variants, options, values) {
  const missing = options.filter((option, index) => !values?.[index]).map((option) => option.name);
  if (missing.length) return { variant: null, problem: 'incomplete', missing };
  const variant = resolveVariant(variants, options, values);
  if (!variant) return { variant: null, problem: 'unavailable', missing };
  if (variant.availableForSale === false) return { variant, problem: 'sold_out', missing };
  return { variant, problem: null, missing };
}

/**
 * The Pack's selection rules, from its existing configuration — no separate
 * setting exists. Same Variant Packs ("multiple quantities of the same
 * selected variant") use one variant for every item. Mix & Match Packs let
 * every item be its own variant, and repeats are allowed (the builder has
 * always told merchants so, and the checkout Function prices any mix).
 */
export function packSelectionRules(pack) {
  return { sameVariant: pack?.packType !== 'mix_match', allowDuplicates: true };
}

/**
 * Can one more `variant` be added to `picks` (variant ids already chosen)?
 * Returns null when it can, else 'full' | 'duplicate' | 'stock' | 'sold_out'.
 * `maxQuantity` (Shopify stock when overselling is denied) caps how many
 * units of ONE variant a Pack may hold — the Pack never has stock of its own.
 */
export function pickBlockReason(picks, variant, { quantity, allowDuplicates = true }) {
  if (variant.availableForSale === false) return 'sold_out';
  if (picks.length >= quantity) return 'full';
  const already = picks.filter((id) => String(id) === String(variant.id)).length;
  if (already > 0 && !allowDuplicates) return 'duplicate';
  if (variant.maxQuantity !== null && variant.maxQuantity !== undefined && already + 1 > Number(variant.maxQuantity)) return 'stock';
  return null;
}

/** ['200','201','200'] -> [{ id:'200', quantity:2 }, { id:'201', quantity:1 }] — one cart line per real variant. */
export function groupCartItems(variantIds) {
  const lines = [];
  for (const id of variantIds) {
    const line = lines.find((item) => item.id === String(id));
    if (line) line.quantity += 1;
    else lines.push({ id: String(id), quantity: 1 });
  }
  return lines;
}

// ─── Money ───────────────────────────────────────────────────────────────────

// Currencies Intl doesn't need to be asked about — fast path; anything else
// is resolved through Intl.NumberFormat so we honour ISO 4217 minor units.
export function currencyDecimals(currencyCode) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: currencyCode }).resolvedOptions().maximumFractionDigits;
  } catch {
    return 2;
  }
}

export function roundMoney(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

// ─── Tier calculation (single authoritative implementation) ──────────────────

/**
 * Price a Pack tier given the unit price of every item in it. Works in integer
 * minor units so 0.1 + 0.2 style float drift can't leak into prices.
 *
 * Example: unitPrices = [80,80,80], 10% -> subtotal 240, discount 24,
 * price 216, savings 24, effectiveUnitPrice 72.
 */
export function calculateTierFromPrices(unitPrices, tier, decimals = 2) {
  const factor = 10 ** decimals;
  const quantity = Number(tier.quantity);
  const discountType = DISCOUNT_TYPES.includes(tier.discountType) ? tier.discountType : 'none';
  const discountValue = discountType === 'none' ? 0 : Number(tier.discountValue || 0);
  const subtotalMinor = unitPrices.reduce((sum, price) => sum + Math.round((Number(price) + Number.EPSILON) * factor), 0);
  let discountMinor = 0;
  if (discountType === 'percentage') discountMinor = Math.round((subtotalMinor * discountValue) / 100);
  else if (discountType === 'fixed') discountMinor = Math.round((discountValue + Number.EPSILON) * factor);
  else if (discountType === 'set') discountMinor = subtotalMinor - Math.round((discountValue + Number.EPSILON) * factor);
  discountMinor = Math.min(Math.max(discountMinor, 0), subtotalMinor);
  const priceMinor = subtotalMinor - discountMinor;
  return {
    quantity,
    discountType,
    discountValue,
    baseUnitPrice: unitPrices.length ? unitPrices[0] : 0,
    subtotal: subtotalMinor / factor,
    discountAmount: discountMinor / factor,
    price: priceMinor / factor,
    savings: discountMinor / factor,
    effectiveUnitPrice: quantity > 0 ? Math.round(priceMinor / quantity) / factor : 0,
  };
}

/** Price a tier for `quantity` copies of one variant, with formatted strings. */
export function calculateTier(basePrice, tier, options = {}) {
  const quantity = Number(tier.quantity);
  return calculateTierForPrices(Array.from({ length: Math.max(0, quantity) }, () => Number(basePrice)), tier, options, Number(basePrice));
}

/**
 * Fixed Combo: a tier priced from this product's price (one unit) plus each of
 * its items' prices (`itemPrices` = { variantId: price }). An item without a
 * known price makes the result null (never priced from a guess).
 */
export function calculateComboTier(basePrice, tier, itemPrices, options = {}) {
  const prices = [Number(basePrice)];
  for (const item of sanitizeComboItems(tier?.items)) {
    const price = itemPrices?.[item.variantId];
    if (price === null || price === undefined || !Number.isFinite(Number(price))) return null;
    for (let i = 0; i < item.quantity; i += 1) prices.push(Number(price));
  }
  return calculateTierForPrices(prices, { ...tier, quantity: prices.length }, options, Number(basePrice));
}

function calculateTierForPrices(unitPrices, tier, { currencyCode = null, locale } = {}, baseUnitPrice = unitPrices[0] ?? 0) {
  const decimals = currencyCode ? currencyDecimals(currencyCode) : 2;
  const result = calculateTierFromPrices(unitPrices, tier, decimals);
  result.baseUnitPrice = Number(baseUnitPrice);
  if (!currencyCode) return result;
  const fmt = (value) => formatMoney(value, { currencyCode, locale });
  return {
    ...result,
    formatted: {
      baseUnitPrice: fmt(result.baseUnitPrice),
      subtotal: fmt(result.subtotal),
      discountAmount: fmt(result.discountAmount),
      price: fmt(result.price),
      savings: fmt(result.savings),
      effectiveUnitPrice: fmt(result.effectiveUnitPrice),
    },
  };
}

// ─── Tier normalisation + validation ─────────────────────────────────────────

/** Coerce raw (possibly string-typed, browser-submitted) tiers to a clean shape, sorted by quantity. */
export function normalizeTiers(rawTiers) {
  if (!Array.isArray(rawTiers)) return [];
  const tiers = rawTiers.map((tier) => {
    const quantity = Number(tier?.quantity);
    const discountType = DISCOUNT_TYPES.includes(tier?.discountType) ? tier.discountType : 'none';
    const discountValue = discountType === 'none' ? 0 : Number(tier?.discountValue === '' ? NaN : tier?.discountValue ?? 0);
    const badge = typeof tier?.badge === 'string' ? tier.badge.trim() : '';
    const name = typeof tier?.name === 'string' ? tier.name.trim() : '';
    // Fixed Combo: the tier's products; its quantity follows them.
    if (Array.isArray(tier?.items)) {
      const items = sanitizeComboItems(tier.items);
      return { name, quantity: comboTierQuantity({ items }), discountType, discountValue, badge, items };
    }
    return { name, quantity, discountType, discountValue, badge };
  });
  return tiers.sort((a, b) => (Number.isFinite(a.quantity) ? a.quantity : Infinity) - (Number.isFinite(b.quantity) ? b.quantity : Infinity));
}

/**
 * Validate tiers (already normalised or raw). Returns { valid, errors } where
 * each error is { index, field, message } — index null means "whole list".
 * Pass basePrice/currencyCode to also reject fixed discounts that would make
 * the Pack price negative.
 */
export function validateTiers(rawTiers, { basePrice = null, currencyCode = null, packType = null, tierSubtotals = null, sharedPrices = false } = {}) {
  const errors = [];
  if (!Array.isArray(rawTiers) || rawTiers.length === 0) {
    return { valid: false, errors: [{ index: null, field: 'tiers', message: 'Add at least one Pack tier.' }] };
  }
  if (rawTiers.length > MAX_TIERS) errors.push({ index: null, field: 'tiers', message: `A Pack can have at most ${MAX_TIERS} tiers.` });
  const seen = new Set();
  let previous = -Infinity;
  rawTiers.forEach((tier, index) => {
    const quantity = Number(tier?.quantity);
    if (tier?.quantity === '' || tier?.quantity === null || tier?.quantity === undefined || !Number.isInteger(quantity) || quantity <= 0) {
      errors.push({ index, field: 'quantity', message: 'Quantity must be a positive whole number.' });
    } else if (quantity > MAX_TIER_QUANTITY) {
      errors.push({ index, field: 'quantity', message: `Quantity cannot exceed ${MAX_TIER_QUANTITY}.` });
    } else {
      // Fixed Combo packs may hold the same number of items (kurta + dupatta, kurta + scarf).
      if (packType !== 'combo' && seen.has(quantity)) errors.push({ index, field: 'quantity', message: 'Each tier needs a unique quantity.' });
      else if (packType !== 'combo' && quantity < previous) errors.push({ index, field: 'quantity', message: 'Tiers must be in ascending quantity order.' });
      seen.add(quantity);
      previous = Math.max(previous, quantity);
    }
    const discountType = tier?.discountType ?? 'none';
    if (!DISCOUNT_TYPES.includes(discountType)) {
      errors.push({ index, field: 'discountType', message: 'Choose a valid discount type.' });
      return;
    }
    if (discountType !== 'none') {
      const raw = tier?.discountValue;
      const value = Number(raw);
      if (raw === '' || raw === null || raw === undefined || !Number.isFinite(value)) {
        errors.push({ index, field: 'discountValue', message: 'Enter a discount value.' });
      } else if (value < 0) {
        errors.push({ index, field: 'discountValue', message: 'Discount cannot be negative.' });
      } else if (discountType === 'percentage' && (value <= 0 || value > 100)) {
        errors.push({ index, field: 'discountValue', message: 'Percentage must be greater than 0 and at most 100.' });
      } else if (discountType === 'set') {
        // A set price must save something on the pack's own product. A Pack used on several
        // products (appliesTo) is checked per product by the builder; the storefront leaves a
        // pack off a product's page when the price saves nothing there.
        const decimals = currencyCode ? currencyDecimals(currencyCode) : 2;
        const full = Array.isArray(tierSubtotals) && Number.isFinite(Number(tierSubtotals[index])) ? Number(tierSubtotals[index])
          : (basePrice !== null && Number.isInteger(quantity) && quantity > 0 ? Number(basePrice) * quantity : null);
        if (value <= 0) errors.push({ index, field: 'discountValue', message: 'Pack price must be greater than 0.' });
        else if (full !== null && !sharedPrices && Math.round(value * 10 ** decimals) >= Math.round(full * 10 ** decimals)) {
          errors.push({ index, field: 'discountValue', message: 'Pack price must be lower than the full price of the pack.' });
        }
      } else if (discountType === 'fixed') {
        if (value <= 0) errors.push({ index, field: 'discountValue', message: 'Fixed discount must be greater than 0.' });
        else if (Array.isArray(tierSubtotals) && Number.isFinite(Number(tierSubtotals[index]))) {
          // Fixed Combo: against what this pack's own items cost.
          const decimals = currencyCode ? currencyDecimals(currencyCode) : 2;
          if (Math.round(value * 10 ** decimals) > Math.round(Number(tierSubtotals[index]) * 10 ** decimals)) {
            errors.push({ index, field: 'discountValue', message: 'Fixed discount cannot be larger than the Pack subtotal.' });
          }
        } else if (basePrice !== null && Number.isInteger(quantity) && quantity > 0) {
          const decimals = currencyCode ? currencyDecimals(currencyCode) : 2;
          if (Math.round(value * 10 ** decimals) > Math.round(Number(basePrice) * quantity * 10 ** decimals)) {
            errors.push({ index, field: 'discountValue', message: 'Fixed discount cannot be larger than the Pack subtotal.' });
          }
        }
      }
    }
    if (typeof tier?.badge === 'string' && tier.badge.trim().length > 24) errors.push({ index, field: 'badge', message: 'Badge text must be 24 characters or fewer.' });
    if (typeof tier?.name === 'string' && tier.name.trim().length > 60) errors.push({ index, field: 'name', message: 'Name must be 60 characters or fewer.' });
  });
  return { valid: errors.length === 0, errors };
}

// ─── Customization ───────────────────────────────────────────────────────────

// Only fields the storefront widget (app/routes/packs.js.jsx) actually renders
// live here — a control that has no rendering effect must not be saved.
export const DEFAULT_CUSTOMIZATION = {
  // showBuyNow: the widget's own Buy Now button (checks out only the Pack, in a
  // cart of its own). While it's on, the theme's Buy it now button is hidden.
  // showAddToCart / showBuyNow: which buttons the widget shows (both off falls back to
  // Add to Cart on the storefront, so a Pack is never unbuyable).
  content: { heading: 'Choose Your Pack', subheading: 'Buy more and save more.', cta: 'Add Pack to Cart', promoText: '', buyNow: 'Buy Now', showBuyNow: true, showAddToCart: true, showThemeButtons: false, themeAddsPack: true, hideVariants: false, matchThemeButtons: false, buttonMode: 'theme', themeAddLabel: '', themeBuyLabel: '', themeAddBg: '', themeAddText: '', themeAddBorder: '', themeBuyBg: '', themeBuyText: '', themeBuyBorder: '' },
  // style 'chip' draws the savings as a filled pill (like "SAVE Rs. 500") instead of plain text.
  savings: { visible: true, mode: 'save_amount', label: 'Save', style: 'text', chipBackground: '#008060', chipText: '#ffffff' },
  // Tier badges ("Most Popular"). style: pill | square | outline | ribbon | tag | seal.
  // position: auto (cards: top-left corner, rows: beside the name) | top_left | top_right | inline.
  // textColor '' = the widget's text color; size 0 = automatic (10px on cards, 11px on rows).
  badge: { style: 'pill', position: 'auto', textColor: '', size: 0, uppercase: true, fontWeight: 700 },
  // How amounts are drawn. weight 0 = follow Typography; wasColor '' = the old faded look;
  // prefix / suffix are the merchant's own words around the amount ("From", "/ pack");
  // symbol 'hide' shows the number without the currency sign (use prefix for "Rs.").
  price: { weight: 0, wasColor: '', showWas: true, prefix: '', suffix: '', symbol: 'show' },
  colors: { primary: '#008060', background: '#ffffff', cardBackground: '#ffffff', selectedCard: '#e6f4f1', border: '#dfe3e8', text: '#202223', price: '#202223', discount: '#008060', badge: '#fff4d6', button: '#008060', buttonText: '#ffffff' },
  borders: { radius: 8, width: 1, style: 'solid', shadow: false },
  typography: { headingSize: 20, packTitleSize: 15, priceSize: 18, descriptionSize: 13, fontWeight: 600, alignment: 'left' },
  spacing: { cardPadding: 18, cardGap: 12, sectionSpacing: 20, buttonSpacing: 16 },
  // Add to Cart + Buy Now buttons. Add to Cart's fill/text stay colors.button /
  // colors.buttonText. Packs saved before this group existed get it derived
  // from their colors (see mergeCustomization), so their look doesn't change.
  buttons: {
    layout: 'side_by_side', order: 'add_first', radius: 8, fontSize: 15, fontWeight: 700, paddingY: 13, borderWidth: 2, uppercase: false,
    addBorder: '#008060', buyNowBackground: '#ffffff', buyNowText: '#008060', buyNowBorder: '#008060',
  },
  images: { enabled: true, size: 'medium', position: 'top' },
  // Offer band: a strip of moving text ("Limited time offer") wrapped round a pack.
  // target: which packs get it (badge = packs with a badge text, selected = the
  // chosen pack, all = every pack). speed = px a second (0 = still), thickness =
  // the strip's width in px. Drawn by packs_widget.js mountBands on the templates
  // that show packs as cards or rows (every template but Quantity Rail and Savings Ladder).
  band: { enabled: false, target: 'badge', text: 'Limited time offer', background: '#13312b', textColor: '#ffffff', speed: 30, textSize: 10, thickness: 18 },
  design: { preset: 'slots' },
  // Where the storefront widget sits: right below the product price, or in a
  // "BRIX Packs position" app block the merchant places in the theme editor.
  placement: { position: 'below_price' },
};

// Storefront templates (stored as customization.design.preset). The first three show
// the packs as a horizontal row of cards; the chosen pack's quantity decides
// how many items the shopper picks. They differ in HOW items are picked, and
// are rendered by packs_widget.js (the admin PackPreview mounts that same
// widget): 'slots' = one compact slot per item with a dropdown per Shopify
// option, 'quick_add' = a grid of variant cards with a top-right "+" button,
// 'image_slots' = the packs as rows instead; the chosen row shows each item's
// photo with a dropdown per option side by side, like 'slots' (a photo
// dropdown for an option whose values have their own variant photos, e.g.
// Color). Nothing is pre-selected. `style` only nudges shape/spacing — never colors, so switching
// keeps the merchant's palette (content, savings and Pack behaviour too).
export const PACK_DESIGNS = [
  { id: 'slots', name: 'Horizontal Select', description: 'Pack cards in a row. Each item gets its own slot with a dropdown for every product option.',
    highlights: ['Horizontal packs', 'One slot per item', 'Option dropdowns'], style: { borders: { radius: 10 }, spacing: { cardPadding: 14, cardGap: 10 } } },
  { id: 'quick_add', name: 'Quick Add Picker', description: 'Pack cards in a row over a grid of variant photos. Shoppers tap + to add each item.',
    highlights: ['Horizontal packs', 'Variant photo grid', '+ quick add', 'Selected count'], style: { borders: { radius: 12 }, spacing: { cardPadding: 14, cardGap: 10 } } },
  { id: 'image_slots', name: 'Image Variant Select', description: 'Packs as rows. Each item shows its photo and a dropdown per option (size, color…) side by side — with variant photos for options that have them.',
    highlights: ['Stacked packs', 'Option dropdowns', 'Variant photos'], style: { borders: { radius: 12 }, spacing: { cardPadding: 16, cardGap: 12 } } },
  // The minimal templates. Items are picked with option chips (photo chips for
  // options whose values have variant photos) instead of dropdowns.
  { id: 'rail', name: 'Quantity Rail', description: 'One segmented bar for the pack size, a big price, and a circle per item. Tap a circle, then its options.',
    highlights: ['Segmented pack bar', 'Item circles', 'Option chips'], style: { borders: { radius: 12 }, spacing: { cardPadding: 14, cardGap: 10 } } },
  { id: 'list', name: 'Price List', description: 'Packs as plain rows with a radio, like a menu. The chosen row opens one line per item with option chips.',
    highlights: ['Stacked rows', 'Per-item lines', 'Option chips'], style: { borders: { radius: 10 }, spacing: { cardPadding: 14, cardGap: 0 } } },
  { id: 'ladder', name: 'Savings Ladder', description: 'No pack to choose first: shoppers add items to a tray and the savings ladder climbs to the next pack.',
    highlights: ['Build as you go', 'Savings ladder', 'Item tray'], style: { borders: { radius: 12 }, spacing: { cardPadding: 14, cardGap: 8 } } },
  { id: 'stack', name: 'Stack Cards', description: 'Pack cards side by side, each showing that many product photos stacked. Made for products with one variant.',
    highlights: ['Stacked photos', 'One tap', 'One-variant products'], style: { borders: { radius: 12 }, spacing: { cardPadding: 14, cardGap: 8 } } },
  { id: 'offer_rows', name: 'Offer Rows', description: 'Full-width rows with a radio, price and a % OFF tag, with a moving offer band round the highlighted pack.',
    highlights: ['% OFF tag', 'Offer band', 'Heading and footer lines'], style: { borders: { radius: 10, width: 2 }, spacing: { cardPadding: 14, cardGap: 10 }, band: { enabled: true } } },
];

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const str = (max) => ({ type: 'string', max });
const num = (min, max) => ({ type: 'number', min, max });
const oneOf = (...values) => ({ type: 'enum', values });
const bool = () => ({ type: 'boolean' });
const color = () => ({ type: 'color' });
// A color that may also be left empty ("follow the default").
const colorOrEmpty = () => ({ type: 'color', empty: true });

export const CUSTOMIZATION_SCHEMA = {
  content: { heading: str(80), subheading: str(160), cta: str(40), promoText: str(160), buyNow: str(40), showBuyNow: bool(), showAddToCart: bool(), showThemeButtons: bool(), themeAddsPack: bool(), hideVariants: bool(), matchThemeButtons: bool(), buttonMode: oneOf('theme', 'brix'), themeAddLabel: str(40), themeBuyLabel: str(40), themeAddBg: colorOrEmpty(), themeAddText: colorOrEmpty(), themeAddBorder: colorOrEmpty(), themeBuyBg: colorOrEmpty(), themeBuyText: colorOrEmpty(), themeBuyBorder: colorOrEmpty() },
  savings: { visible: bool(), mode: oneOf('save_amount', 'save_percent'), label: str(24), style: oneOf('text', 'chip'), chipBackground: color(), chipText: color() },
  badge: { style: oneOf('pill', 'square', 'outline', 'ribbon', 'tag', 'seal'), position: oneOf('auto', 'top_left', 'top_right', 'inline'), textColor: colorOrEmpty(), size: num(0, 20), uppercase: bool(), fontWeight: oneOf(400, 500, 600, 700, 800) },
  price: { weight: oneOf(0, 400, 500, 600, 700, 800), wasColor: colorOrEmpty(), showWas: bool(), prefix: str(12), suffix: str(24), symbol: oneOf('show', 'hide') },
  colors: Object.fromEntries(Object.keys(DEFAULT_CUSTOMIZATION.colors).map((key) => [key, color()])),
  borders: { radius: num(0, 32), width: num(0, 6), style: oneOf('solid', 'dashed', 'dotted'), shadow: bool() },
  typography: { headingSize: num(12, 40), packTitleSize: num(11, 28), priceSize: num(12, 36), descriptionSize: num(10, 24), fontWeight: oneOf(400, 500, 600, 700), alignment: oneOf('left', 'center', 'right') },
  spacing: { cardPadding: num(4, 40), cardGap: num(0, 32), sectionSpacing: num(0, 60), buttonSpacing: num(0, 40) },
  buttons: {
    layout: oneOf('side_by_side', 'stacked'), order: oneOf('add_first', 'buy_first'), radius: num(0, 40), fontSize: num(11, 24), fontWeight: oneOf(400, 500, 600, 700),
    paddingY: num(6, 24), borderWidth: num(0, 4), uppercase: bool(), addBorder: color(), buyNowBackground: color(), buyNowText: color(), buyNowBorder: color(),
  },
  images: { enabled: bool(), size: oneOf('small', 'medium', 'large'), position: oneOf('top', 'left') },
  band: { enabled: bool(), target: oneOf('badge', 'selected', 'all'), text: str(40), background: color(), textColor: color(), speed: num(0, 80), textSize: num(8, 16), thickness: num(12, 28) },
  design: { preset: oneOf(...PACK_DESIGNS.map((design) => design.id)) },
  placement: { position: oneOf('below_price', 'custom') },
};

export function defaultCustomization() {
  return JSON.parse(JSON.stringify(DEFAULT_CUSTOMIZATION));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validate a (possibly partial) customization object against the schema.
 * Unknown groups/keys are dropped; wrong types / out-of-range values are
 * reported. Returns { value, errors } where `value` only contains valid fields.
 */
// Layouts that were removed, mapped to their closest current layout so Packs
// saved with them keep working (also mirrored in packs_widget.js layoutOf,
// which reads raw saved customization from the PHP endpoint).
// The pre-redesign layouts: Pack tabs / Stacked packs -> Horizontal Select,
// Visual picker (photo per item) -> Image Variant Select.
export const LEGACY_DESIGN_MAP = { classic: 'slots', highlight: 'slots', premium: 'slots', tabs: 'slots', stacked: 'slots', visual: 'image_slots' };
// Placements that were removed (next to the buy buttons) now show below the price.
const LEGACY_PLACEMENTS = new Set(['above_buttons', 'below_buttons']);

export function sanitizeCustomization(input) {
  const errors = [];
  const value = {};
  if (input === undefined || input === null) return { value, errors };
  if (!isPlainObject(input)) return { value, errors: ['Customization must be an object.'] };
  const legacy = isPlainObject(input.design) && LEGACY_DESIGN_MAP[input.design.preset];
  if (legacy) input = { ...input, design: { ...input.design, preset: legacy } };
  if (isPlainObject(input.placement) && LEGACY_PLACEMENTS.has(input.placement.position)) input = { ...input, placement: { ...input.placement, position: 'below_price' } };
  for (const [group, fields] of Object.entries(CUSTOMIZATION_SCHEMA)) {
    if (input[group] === undefined) continue;
    if (!isPlainObject(input[group])) { errors.push(`Customization "${group}" must be an object.`); continue; }
    for (const [key, rule] of Object.entries(fields)) {
      const raw = input[group][key];
      if (raw === undefined) continue;
      const label = `${group}.${key}`;
      let parsed;
      if (rule.type === 'string') {
        if (typeof raw !== 'string') { errors.push(`${label} must be text.`); continue; }
        if (raw.length > rule.max) { errors.push(`${label} must be ${rule.max} characters or fewer.`); continue; }
        parsed = raw;
      } else if (rule.type === 'color' && rule.empty && raw === '') {
        parsed = '';
      } else if (rule.type === 'color') {
        if (typeof raw !== 'string' || !HEX.test(raw.trim())) { errors.push(`${label} must be a hex color like #008060.`); continue; }
        parsed = raw.trim();
      } else if (rule.type === 'number') {
        const n = typeof raw === 'string' && raw.trim() === '' ? NaN : Number(raw);
        if (!Number.isFinite(n) || n < rule.min || n > rule.max) { errors.push(`${label} must be between ${rule.min} and ${rule.max}.`); continue; }
        parsed = n;
      } else if (rule.type === 'boolean') {
        if (typeof raw !== 'boolean') { errors.push(`${label} must be true or false.`); continue; }
        parsed = raw;
      } else if (rule.type === 'enum') {
        const candidate = typeof rule.values[0] === 'number' ? Number(raw) : raw;
        if (!rule.values.includes(candidate)) { errors.push(`${label} must be one of: ${rule.values.join(', ')}.`); continue; }
        parsed = candidate;
      }
      value[group] = value[group] || {};
      value[group][key] = parsed;
    }
  }
  return { value, errors };
}

/**
 * Deep-merge customization layers group by group, key by key. Later layers
 * override earlier ones only for keys they actually contain, so changing the
 * colors never drops typography/spacing/etc. Always starts from the defaults.
 */
export function mergeCustomization(...layers) {
  const merged = defaultCustomization();
  let hasButtons = false;
  for (const layer of layers) {
    if (!isPlainObject(layer)) continue;
    if (isPlainObject(layer.buttons)) hasButtons = true;
    for (const group of Object.keys(CUSTOMIZATION_SCHEMA)) {
      if (!isPlainObject(layer[group])) continue;
      for (const key of Object.keys(CUSTOMIZATION_SCHEMA[group])) {
        if (layer[group][key] !== undefined) merged[group][key] = layer[group][key];
      }
    }
  }
  // buttonMode ('theme' = the theme's own Add to cart / Buy it now drawn inside the Pack, 'brix' =
  // BRIX's buttons): Packs saved before it existed keep the look they had.
  if (!layers.some((layer) => isPlainObject(layer) && isPlainObject(layer.content) && layer.content.buttonMode !== undefined)) {
    merged.content.buttonMode = merged.content.matchThemeButtons === true ? 'theme' : (layers.some((layer) => isPlainObject(layer) && isPlainObject(layer.content)) ? 'brix' : 'theme');
  }
  if (!hasButtons) merged.buttons = { ...merged.buttons, ...legacyButtonColors(merged) };
  if (LEGACY_DESIGN_MAP[merged.design.preset]) merged.design = { ...merged.design, preset: LEGACY_DESIGN_MAP[merged.design.preset] };
  return merged;
}

// Saved before the `buttons` group existed: Buy Now was an outline in the
// Add to Cart color on the card background, both using the card corner radius.
// Mirrored in packs_widget.js buttonVars (it reads raw saved customization).
function legacyButtonColors(custom) {
  const button = custom.colors.button;
  return { addBorder: button, buyNowBackground: custom.colors.cardBackground, buyNowText: button, buyNowBorder: button, radius: custom.borders.radius };
}

/**
 * Restyle `customization` with a design preset: colors/borders/typography/spacing/buttons
 * reset to defaults + the preset's style; content, savings and images are kept.
 * Also serves as "Reset to default" for the styling groups.
 */
export function applyDesign(customization, designId) {
  const design = PACK_DESIGNS.find((item) => item.id === designId) || PACK_DESIGNS[0];
  const current = mergeCustomization(customization);
  const next = { ...current, design: { preset: design.id } };
  for (const group of ['colors', 'borders', 'typography', 'spacing', 'buttons', 'badge', 'price']) {
    next[group] = { ...DEFAULT_CUSTOMIZATION[group], ...(design.style[group] || {}) };
  }
  // The offer band is the merchant's own setting: a template can switch it on
  // (Offer Rows), never off, and its text and colors are kept.
  if (design.style.band) next.band = { ...current.band, ...design.style.band };
  return next;
}

// ─── Misc display helpers ────────────────────────────────────────────────────

export function tierLabel(tier) {
  return tier.name || `Buy ${tier.quantity}`;
}

/** "Buy 1 – Buy 3 · save up to 10%" style one-liner for list pages. */
export function summarizeTiers(tiers, calc) {
  if (!tiers?.length) return 'No tiers';
  const percents = tiers.filter((tier) => tier.discountType === 'percentage').map((tier) => Number(tier.discountValue));
  const best = calc?.length ? Math.max(...calc.map((item) => item.subtotal > 0 ? (item.savings / item.subtotal) * 100 : 0)) : Math.max(0, ...percents);
  const range = tiers.length > 1 ? `${tiers[0].quantity}–${tiers[tiers.length - 1].quantity} items` : `${tiers[0].quantity} item${tiers[0].quantity === 1 ? '' : 's'}`;
  return best > 0 ? `${range} · save up to ${Math.round(best * 10) / 10}%` : range;
}

// ─── Plan gating ─────────────────────────────────────────────────────────────

/**
 * Decide the status a save may actually persist. `requested` comes from the
 * browser and is only a request: activating needs planState === 'enabled'
 * (the shop's real plan, resolved server-side). 'keep' preserves the stored
 * status, but an already-active Pack on a shop that has since lost the plan is
 * parked as 'inactive' instead of silently staying live.
 * Returns { status } or { error: 'invalid_status' | 'plan_restricted' }.
 */
export function resolveSaveStatus({ requested, existingStatus = null, planState }) {
  if (!['draft', 'active', 'keep'].includes(requested)) return { error: 'invalid_status' };
  let status = requested === 'keep' ? (existingStatus || 'draft') : requested;
  if (status === 'active' && planState !== 'enabled') {
    if (requested === 'active') return { error: 'plan_restricted' };
    status = 'inactive';
  }
  return { status };
}
