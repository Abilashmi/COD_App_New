// Form state for the COD customizer (app.cod_.customize.jsx):
// settings <-> form fields, validation, and the shared constants.
import {
  isValidCodLogo, isValidDrawerSelector, isValidTermsUrl, DEFAULT_COD_SETTINGS, GA4_ID_RE, META_PIXEL_RE, COD_FEE_PERCENT_MAX,
  COD_FEE_FIXED_MAX, codFeeTiersOf,
} from '../../utils/cod.shared';
import { isValidContinueUrl, sanitizeContinueShopping } from '../../utils/continue-shopping.shared';
import {
  DEFAULT_PREPAID_PROMPT, DEFAULT_COD_FORM, DEFAULT_SHEET_COLORS, COD_FORM_FIELDS, COD_CUSTOM_OPTIONS_MAX, sanitizeFormOrder,
} from '../../utils/cod-checkout.shared.js';
import {
  DEFAULT_PRODUCT_PAYMENT, parsePrepaidPercent, parsePrepaidAmount, prepaidType, parseMinSubtotal, PREPAID_PERCENT_MIN, PREPAID_PERCENT_MAX, PAY_HEX_RE,
} from '../../utils/product-payment.shared';

/* ---------- COD fee ranges ---------- */

/** One fee range as form text: { from, type, value } ('' = empty field). */
export const feeTierForm = (t) => ({ from: String(Number(t?.from) || 0), type: t?.type || 'none', value: t?.type === 'none' ? '' : numText(t?.value) });

/**
 * What's wrong with each fee range row: [{ from?, value? }] (messages), in the
 * order shown. Each range must start above the one before it; the first is 0.
 */
export function codFeeTierProblems(rows, fmt = (n) => `₹${n}`) {
  const list = Array.isArray(rows) ? rows : [];
  return list.map((r, i) => {
    const p = {};
    if (i > 0) {
      const from = Number(r.from);
      const prev = Number(list[i - 1].from);
      if (String(r.from).trim() === '' || !Number.isFinite(from) || from < 0) p.from = 'Enter the order value this range starts at.';
      else if (Number.isFinite(prev) && from <= prev) p.from = `Must be more than ${fmt(prev)}, where the range above starts.`;
    }
    const v = Number(r.value);
    if (r.type === 'fixed' && !(String(r.value).trim() !== '' && v > 0 && v <= COD_FEE_FIXED_MAX)) p.value = 'Enter a fee above 0, or choose No fee.';
    if (r.type === 'percent' && !(String(r.value).trim() !== '' && v > 0 && v <= COD_FEE_PERCENT_MAX)) p.value = `Enter 0.01 to ${COD_FEE_PERCENT_MAX}%, or choose No fee.`;
    return p;
  });
}

/* ---------- the popup's form (settings.form) ---------- */

/** The popup form as form state; a custom field's options are text, one per line. */
export function popupFormState(form) {
  const f = form || DEFAULT_COD_FORM;
  const fields = {};
  for (const key of COD_FORM_FIELDS) fields[key] = { ...DEFAULT_COD_FORM.fields[key], ...(f.fields?.[key] || {}) };
  return {
    fields,
    order: sanitizeFormOrder(f.order),
    custom: (f.custom || []).map((c) => ({
      id: c.id, type: c.type, label: c.label || '', placeholder: c.placeholder || '', required: Boolean(c.required), options: (c.options || []).join('\n'),
    })),
  };
}

const optionLines = (text) => String(text || '').split(/\n/).map((o) => o.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** What's wrong with each of the merchant's own fields: [{ label?, options? }]. */
export function customFieldProblems(list) {
  return (Array.isArray(list) ? list : []).map((c) => {
    const p = {};
    if (!String(c.label || '').trim()) p.label = 'Enter the question shoppers see.';
    if (c.type === 'select') {
      const options = optionLines(c.options);
      if (!options.length) p.options = 'Add at least one choice, one per line.';
      else if (options.length > COD_CUSTOM_OPTIONS_MAX) p.options = `Up to ${COD_CUSTOM_OPTIONS_MAX} choices.`;
    }
    return p;
  });
}

/* ---------- form state <-> settings ---------- */

const numText = (n) => (n ? String(n) : '');

export function sheetForm(sheet) {
  const sh = { ...DEFAULT_COD_SETTINGS.sheet, ...(sheet || {}) };
  return {
    sheetLogo: sh.logo,
    sheetLogoSize: sh.logoSize,
    sheetUseButton: !sh.accent,
    sheetAccent: sh.accent || '#4f46e5',
    sheetRadius: sh.radius,
    sheetSummary: sh.showSummary,
    sheetTrust: sh.showTrust,
    sheetThanks: sh.thankYouText,
    sheetTermsUrl: sh.termsUrl || '',
    sheetCoupon: sh.showCoupon,
    sheetCouponLabel: sh.couponLabel,
    sheetCouponOpen: sh.couponOpen,
    sheetOffers: (sh.offers || []).map((o) => ({ code: o.code, text: o.text })),
    sheetColors: { ...DEFAULT_SHEET_COLORS, ...(sh.colors || {}) },
  };
}

// Picked products / collections: { products: [{ id, title }], collections: [...] }.
const picksForm = (p) => ({ products: [...(p?.products || [])], collections: [...(p?.collections || [])] });
const nonePicked = (p) => !(p?.products?.length || p?.collections?.length);

export function productButtonForm(pb) {
  const b = { ...DEFAULT_COD_SETTINGS.productButton, ...(pb || {}) };
  return {
    pbBuyNowPlacement: b.buyNowPlacement || (b.replaceBuyNow === false ? 'above' : 'replace'),
    pbReplaceOn: picksForm(b.replaceOn),
    pbRestPlacement: b.restPlacement === 'below' ? 'below' : 'above',
    pbShowMode: b.showOn?.mode || 'all',
    pbShowOn: picksForm(b.showOn),
    pbBuyNowText: b.buyNowText || '',
    pbBuyNowSelector: b.buyNowSelector || '',
    pbMarginTop: b.marginTop,
    pbMarginBottom: b.marginBottom,
    pbPaddingY: b.paddingY,
    pbPaddingX: b.paddingX,
    pbRadius: b.radius,
  };
}

/**
 * Product page payment options: the settings object itself, with the two
 * typed numbers kept as text while editing ('' = empty field).
 */
export function paymentForm(pp) {
  const p = pp || DEFAULT_PRODUCT_PAYMENT;
  return {
    ...p,
    online: { ...p.online },
    cod: { ...p.cod },
    prepaid: { ...p.prepaid, percent: String(p.prepaid.percent), amount: String(p.prepaid.amount ?? DEFAULT_PRODUCT_PAYMENT.prepaid.amount), minSubtotal: numText(p.prepaid.minSubtotal), maxDiscount: numText(p.prepaid.maxDiscount) },
    layout: { ...p.layout },
    appearance: { ...p.appearance },
  };
}

export function paymentSettings(pf) {
  return {
    ...pf,
    prepaid: {
      ...pf.prepaid,
      percent: parsePrepaidPercent(pf.prepaid.percent) ?? pf.prepaid.percent,
      amount: parsePrepaidAmount(pf.prepaid.amount) ?? pf.prepaid.amount,
      minSubtotal: parseMinSubtotal(pf.prepaid.minSubtotal) ?? pf.prepaid.minSubtotal,
      maxDiscount: parseMinSubtotal(pf.prepaid.maxDiscount) ?? pf.prepaid.maxDiscount,
    },
  };
}

// Payment options' colour fields and their labels (Appearance section).
export const PAY_COLORS = [
  ['onlineColor', 'Pay Online selected'],
  ['codColor', 'Cash on Delivery selected'],
  ['cardBackground', 'Card background'],
  ['borderColor', 'Card border'],
  ['selectedBackground', 'Selected background'],
  ['badgeBackground', 'Discount badge'],
  ['badgeText', 'Discount badge text'],
];

export function paymentErrors(pf) {
  const e = {};
  if (!pf) return e;
  if (pf.prepaid.enabled && prepaidType(pf.prepaid) === 'fixed') {
    if (parsePrepaidAmount(pf.prepaid.amount) === null) e.ppAmount = 'Enter an amount of more than 0.';
  } else if (pf.prepaid.enabled && parsePrepaidPercent(pf.prepaid.percent) === null) {
    e.ppPercent = `Enter a percentage from ${PREPAID_PERCENT_MIN} to ${PREPAID_PERCENT_MAX}.`;
  }
  if (parseMinSubtotal(pf.prepaid.minSubtotal) === null) e.ppMinSubtotal = 'Enter an amount of 0 or more, or leave it empty.';
  if (parseMinSubtotal(pf.prepaid.maxDiscount) === null) e.ppMaxDiscount = 'Enter an amount of 0 or more, or leave it empty.';
  if (pf.prepaid.enabled && !String(pf.prepaid.title || '').trim()) e.ppTitle = 'Enter the name shoppers see at checkout.';
  if (!String(pf.online.label || '').trim()) e.ppOnlineLabel = 'Enter a label.';
  if (!String(pf.cod.label || '').trim()) e.ppCodLabel = 'Enter a label.';
  if (!String(pf.online.buttonText || '').trim()) e.ppOnlineButton = 'Enter the button text.';
  for (const [key] of PAY_COLORS) if (!PAY_HEX_RE.test(pf.appearance[key] || '')) e[`pp_${key}`] = 'Use a hex colour like #008060.';
  return e;
}

export function toForm(s) {
  return {
    enabled: s.enabled,
    drawer: s.surfaces.drawer !== false,
    product: s.surfaces.product !== false,
    combo: s.surfaces.combo !== false,
    drawerPlacement: s.drawerPlacement,
    comboPlacement: s.comboPlacement || 'below',
    drawerSelector: s.drawerSelector || '',
    drawerCheckoutText: s.drawerCheckoutText || '',
    drawerContinue: sanitizeContinueShopping(s.drawerContinue),
    codFeeEnabled: s.codFeeEnabled,
    codFeeTiers: codFeeTiersOf(s).map(feeTierForm),
    codFeeOwnProducts: s.codFeeProducts?.products || [],
    codFeeOwnAmount: s.codFeeProducts?.products?.length ? numText(s.codFeeProducts.fee) : '',
    showCodFee: s.showCodFee !== false,
    codFeeLabel: s.codFeeLabel,
    shippingFee: numText(s.shippingFee),
    freeShippingAbove: numText(s.freeShippingAbove),
    shippingMode: ['advanced', 'shopify'].includes(s.shippingMode) ? s.shippingMode : 'simple',
    minOrder: numText(s.minOrder),
    maxOrder: numText(s.maxOrder),
    rangePayOnline: s.rangePayOnline !== false,
    belowMinText: s.belowMinText || '',
    // Partial COD (utils/partial-cod.shared.js).
    partialEnabled: Boolean(s.partialCod?.enabled),
    partialMode: ['percent', 'charges'].includes(s.partialCod?.mode) ? s.partialCod.mode : 'fixed',
    partialAmount: numText(s.partialCod?.amount ?? 50),
    partialPercent: numText(s.partialCod?.percent ?? 10),
    partialMinOrder: numText(s.partialCod?.minOrder ?? 0),
    partialMaxOrder: numText(s.partialCod?.maxOrder ?? 0),
    partialOnly: Boolean(s.partialCod?.only),
    // Pay full amount online (settings.fullPay).
    fullEnabled: Boolean(s.fullPay?.enabled),
    fullMinOrder: numText(s.fullPay?.minOrder || ''),
    fullMaxOrder: numText(s.fullPay?.maxOrder || ''),
    fullMode: ['except', 'only'].includes(s.fullPay?.mode) ? s.fullPay.mode : 'all',
    fullPicks: picksForm(s.fullPay),
    fullOnly: Boolean(s.fullPay?.only),
    requireOtp: s.requireOtp,
    dailyLimitPerPhone: String(s.dailyLimitPerPhone),
    blockedPincodes: s.blockedPincodes.join(', '),
    excludedProductTags: s.excludedProductTags.join(', '),
    excludedBehavior: s.excludedBehavior,
    unlistedAllow: Boolean(s.unlisted?.allow),
    unlistedMode: s.unlisted?.mode === 'only' ? 'only' : 'all',
    unlistedPicks: picksForm(s.unlisted),
    allowCoupons: s.allowCoupons,
    couponMaxDiscount: numText(s.couponMaxDiscount),
    cartDiscounts: s.cartDiscounts !== false,
    prepaidNudgeText: s.prepaidNudgeText,
    // "Pay online and save?" before a COD order, and where Pay online goes.
    prompt: { ...DEFAULT_PREPAID_PROMPT, ...(s.prepaidPrompt || {}) },
    payOnlineVia: s.payOnlineVia || 'auto',
    popupForm: popupFormState(s.form),
    orderTags: s.orderTags.join(', '),
    drawerText: s.buttons.drawerText,
    productText: s.buttons.productText,
    comboText: s.buttons.comboText || DEFAULT_COD_SETTINGS.buttons.comboText,
    // Cart drawer button look.
    bg: s.buttons.bg,
    color: s.buttons.color,
    btnStyle: s.buttons.style || 'filled',
    btnRadius: s.buttons.radius ?? 12,
    btnFontSize: s.buttons.fontSize ?? 15,
    btnPaddingY: s.buttons.paddingY ?? 14,
    btnPaddingX: s.buttons.paddingX ?? 16,
    btnBold: s.buttons.bold !== false,
    btnUppercase: Boolean(s.buttons.uppercase),
    btnIcon: s.buttons.icon !== false,
    // Product page and combo page button looks (same = follow the cart drawer).
    productLook: { ...DEFAULT_COD_SETTINGS.buttons.product, ...(s.buttons.product || {}) },
    comboLook: { ...DEFAULT_COD_SETTINGS.buttons.combo, ...(s.buttons.combo || {}) },
    ...productButtonForm(s.productButton),
    ...sheetForm(s.sheet),
    ga4Id: s.tracking?.ga4Id || '',
    metaPixelId: s.tracking?.metaPixelId || '',
    metaContentId: s.tracking?.metaContentId || 'shopify',
    dataLayer: s.tracking?.dataLayer !== false,
    partialCodPurchase: s.tracking?.partialCodPurchase === true,
    // Write-only keys: '' = keep what's saved, a value = replace, null = remove.
    ga4ApiSecret: '',
    metaCapiToken: '',
    metaTestCode: '',
    msg91AuthKey: '',
    msg91TemplateId: '',
    pp: paymentForm(s.productPayment),
  };
}

export const SECRET_FIELDS = ['ga4ApiSecret', 'metaCapiToken', 'metaTestCode', 'msg91AuthKey', 'msg91TemplateId'];

/** Only the keys the merchant typed or removed; the rest keep their saved value. */
export function secretsPatch(f) {
  const patch = {};
  for (const key of SECRET_FIELDS) if (f[key] === null || f[key].trim()) patch[key] = f[key] === null ? null : f[key].trim();
  return patch;
}

export function toSettings(f) {
  return {
    enabled: f.enabled,
    surfaces: { drawer: f.drawer, product: f.product, combo: f.combo },
    drawerPlacement: f.drawerPlacement,
    comboPlacement: f.comboPlacement,
    drawerSelector: f.drawerSelector.trim(),
    drawerCheckoutText: f.drawerCheckoutText,
    drawerContinue: f.drawerContinue,
    codFeeEnabled: f.codFeeEnabled,
    codFeeTiers: (f.codFeeTiers || []).map((t, i) => ({
      from: i === 0 ? 0 : Number(t.from) || 0,
      type: t.type,
      value: t.type === 'none' ? 0 : Number(t.value) || 0,
    })),
    codFeeProducts: { fee: Number(f.codFeeOwnAmount) || 0, products: f.codFeeOwnProducts || [] },
    showCodFee: f.showCodFee,
    codFeeLabel: f.codFeeLabel,
    shippingFee: Number(f.shippingFee) || 0,
    freeShippingAbove: Number(f.freeShippingAbove) || 0,
    shippingMode: f.shippingMode,
    minOrder: Number(f.minOrder) || 0,
    maxOrder: Number(f.maxOrder) || 0,
    rangePayOnline: f.rangePayOnline,
    belowMinText: f.belowMinText,
    requireOtp: f.requireOtp,
    dailyLimitPerPhone: Number(f.dailyLimitPerPhone) || 3,
    blockedPincodes: f.blockedPincodes,
    excludedProductTags: f.excludedProductTags,
    excludedBehavior: f.excludedBehavior,
    unlisted: { allow: f.unlistedAllow, mode: f.unlistedMode, ...f.unlistedPicks },
    allowCoupons: f.allowCoupons,
    couponMaxDiscount: Number(f.couponMaxDiscount) || 0,
    cartDiscounts: f.cartDiscounts,
    prepaidNudgeText: f.prepaidNudgeText,
    prepaidPrompt: { ...f.prompt },
    payOnlineVia: f.payOnlineVia,
    form: {
      fields: f.popupForm.fields,
      order: f.popupForm.order,
      custom: f.popupForm.custom.map((c) => ({
        id: c.id, type: c.type, label: c.label, placeholder: c.placeholder, required: c.required, options: c.type === 'select' ? optionLines(c.options) : [],
      })),
    },
    orderTags: f.orderTags,
    buttons: {
      drawerText: f.drawerText,
      productText: f.productText,
      comboText: f.comboText,
      bg: f.bg,
      color: f.color,
      style: f.btnStyle,
      radius: f.btnRadius,
      fontSize: f.btnFontSize,
      paddingY: f.btnPaddingY,
      paddingX: f.btnPaddingX,
      bold: f.btnBold,
      uppercase: f.btnUppercase,
      icon: f.btnIcon,
      product: f.productLook,
      combo: f.comboLook,
    },
    productButton: {
      buyNowPlacement: f.pbBuyNowPlacement,
      replaceBuyNow: f.pbBuyNowPlacement === 'replace',
      replaceOn: f.pbReplaceOn,
      restPlacement: f.pbRestPlacement,
      showOn: { mode: f.pbShowMode, ...f.pbShowOn },
      buyNowText: f.pbBuyNowText,
      buyNowSelector: f.pbBuyNowSelector.trim(),
      marginTop: f.pbMarginTop,
      marginBottom: f.pbMarginBottom,
      paddingY: f.pbPaddingY,
      paddingX: f.pbPaddingX,
      radius: f.pbRadius,
    },
    sheet: {
      logo: f.sheetLogo,
      logoSize: f.sheetLogoSize,
      accent: f.sheetUseButton ? '' : f.sheetAccent,
      radius: f.sheetRadius,
      showSummary: f.sheetSummary,
      showTrust: f.sheetTrust,
      thankYouText: f.sheetThanks,
      termsUrl: f.sheetTermsUrl.trim(),
      showCoupon: f.sheetCoupon,
      couponLabel: f.sheetCouponLabel,
      couponOpen: f.sheetCouponOpen,
      offers: f.sheetOffers,
      colors: f.sheetColors,
    },
    tracking: {
      ga4Id: f.ga4Id.trim().toUpperCase(),
      metaPixelId: f.metaPixelId.trim(),
      metaContentId: f.metaContentId,
      dataLayer: f.dataLayer,
      partialCodPurchase: f.partialCodPurchase === true,
    },
    productPayment: paymentSettings(f.pp),
    fullPay: {
      enabled: f.fullEnabled,
      minOrder: Number(f.fullMinOrder) || 0,
      maxOrder: Number(f.fullMaxOrder) || 0,
      mode: f.fullMode,
      ...f.fullPicks,
      only: Boolean(f.fullOnly),
    },
    partialCod: {
      enabled: f.partialEnabled,
      mode: f.partialMode,
      amount: Number(f.partialAmount) || 0,
      percent: Number(f.partialPercent) || 0,
      minOrder: Number(f.partialMinOrder) || 0,
      maxOrder: Number(f.partialMaxOrder) || 0,
      only: Boolean(f.partialOnly),
    },
  };
}

export function formErrors(f) {
  const e = {};
  const money = (key) => { if (f[key] !== '' && !(Number(f[key]) >= 0)) e[key] = 'Enter an amount of 0 or more.'; };
  ['shippingFee', 'freeShippingAbove', 'minOrder', 'maxOrder', 'couponMaxDiscount', 'codFeeOwnAmount'].forEach(money);
  if (!e.maxOrder && Number(f.maxOrder) > 0 && Number(f.minOrder) > Number(f.maxOrder)) e.maxOrder = 'Maximum must be more than the minimum.';
  ['partialMinOrder', 'partialMaxOrder', 'fullMinOrder', 'fullMaxOrder'].forEach(money);
  if (!e.fullMaxOrder && Number(f.fullMaxOrder) > 0 && Number(f.fullMinOrder) > Number(f.fullMaxOrder)) e.fullMaxOrder = 'Maximum must be more than the minimum.';
  if (f.fullEnabled && f.fullMode !== 'all' && nonePicked(f.fullPicks)) e.fullPicks = 'Choose at least one product or collection.';
  if (f.partialEnabled && f.partialMode === 'fixed' && !(Number(f.partialAmount) >= 1 && Number(f.partialAmount) <= 100000)) e.partialAmount = 'Enter an amount from ₹1 to ₹1,00,000.';
  if (f.partialEnabled && f.partialMode === 'percent' && !(Number(f.partialPercent) >= 1 && Number(f.partialPercent) <= 90)) e.partialPercent = 'Enter 1 to 90%.';
  if (!e.partialMaxOrder && Number(f.partialMaxOrder) > 0 && Number(f.partialMinOrder) > Number(f.partialMaxOrder)) e.partialMaxOrder = 'Maximum must be more than the minimum.';
  if (f.codFeeEnabled) {
    const tiers = f.codFeeTiers || [];
    const bad = codFeeTierProblems(tiers).findIndex((p) => p.from || p.value);
    if (bad >= 0) e.codFeeTiers = `Fix range ${bad + 1} of the COD fee.`;
    else if (!tiers.some((t) => t.type !== 'none' && Number(t.value) > 0)) e.codFeeTiers = 'Set a fee for at least one order value range, or turn the fee off.';
  }
  if (f.pbBuyNowSelector.trim() && !isValidDrawerSelector(f.pbBuyNowSelector)) e.pbBuyNowSelector = 'That doesn\'t look like a CSS selector, e.g. .product-form__buy-now';
  if (f.product && f.pbShowMode !== 'all' && nonePicked(f.pbShowOn)) e.pbShowOn = 'Choose at least one product or collection.';
  // The Buy it now position is hidden (and unused) while payment options are on.
  if (f.product && !f.pp?.enabled && f.pbBuyNowPlacement === 'some' && nonePicked(f.pbReplaceOn)) e.pbReplaceOn = 'Choose the products where COD replaces Buy it now.';
  if (f.unlistedAllow && f.unlistedMode === 'only' && nonePicked(f.unlistedPicks)) e.unlistedPicks = 'Choose at least one product or collection.';
  if (f.sheetTermsUrl.trim() && !isValidTermsUrl(f.sheetTermsUrl)) e.sheetTermsUrl = 'Use a link starting with https:// or a page on your store, like /pages/terms.';
  if (f.codFeeEnabled && !f.codFeeLabel.trim()) e.codFeeLabel = 'Enter the name shoppers see for this fee.';
  const selector = f.drawerSelector.trim();
  if (selector && !isValidDrawerSelector(selector)) e.drawerSelector = 'Use a CSS selector like #CartDrawer-Checkout.';
  else if (selector && typeof document !== 'undefined') {
    try { document.querySelector(selector); } catch { e.drawerSelector = "This isn't a valid CSS selector."; }
  }
  const cont = f.drawerContinue;
  if (cont?.enabled && cont.action === 'link' && String(cont.url || '').trim() && !isValidContinueUrl(cont.url)) {
    e.drawerContinueUrl = 'Use a link starting with https:// or a page on your store, like /collections/new.';
  }
  const limit = Number(f.dailyLimitPerPhone);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) e.dailyLimitPerPhone = 'Enter a whole number from 1 to 50.';
  const badPins = f.blockedPincodes.split(/[,\n\s]+/).filter(Boolean).filter((p) => !/^[1-9]\d{5}$/.test(p));
  if (badPins.length) e.blockedPincodes = `These aren't 6-digit PIN codes: ${badPins.slice(0, 5).join(', ')}`;
  const hex = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
  if (!hex.test(f.bg)) e.bg = 'Use a hex colour like #111827.';
  if (!hex.test(f.color)) e.color = 'Use a hex colour like #ffffff.';
  if (!f.drawerText.trim()) e.drawerText = 'Enter the button text.';
  if (!f.productText.trim()) e.productText = 'Enter the button text.';
  if (!String(f.comboText || '').trim()) e.comboText = 'Enter the button text.';
  for (const [key, l] of [['product', f.productLook], ['combo', f.comboLook]]) {
    if (l && l.same === false) {
      if (!hex.test(l.bg || '')) e[`${key}Bg`] = 'Use a hex colour like #111827.';
      if (!hex.test(l.color || '')) e[`${key}Color`] = 'Use a hex colour like #ffffff.';
    }
  }
  if (f.sheetLogo && !isValidCodLogo(f.sheetLogo)) e.sheetLogo = 'Use an image link that starts with https://, or upload a logo.';
  if (!f.sheetUseButton && !hex.test(f.sheetAccent)) e.sheetAccent = 'Use a hex colour like #4f46e5.';
  if (Object.values(f.sheetColors || {}).some((c) => c && !hex.test(c))) e.sheetColors = 'Use hex colours like #ffffff, or leave a colour empty for the default.';
  const badField = customFieldProblems(f.popupForm?.custom).findIndex((p) => p.label || p.options);
  if (badField >= 0) e.formCustom = `Fix your field ${badField + 1}.`;
  if (f.ga4Id.trim() && !GA4_ID_RE.test(f.ga4Id.trim().toUpperCase())) e.ga4Id = 'A Measurement ID looks like G-ABC123XYZ.';
  if (f.metaPixelId.trim() && !META_PIXEL_RE.test(f.metaPixelId.trim())) e.metaPixelId = 'A Pixel ID is a 10 to 20 digit number.';
  for (const key of SECRET_FIELDS) {
    if (typeof f[key] === 'string' && f[key].trim() && !/^[A-Za-z0-9_-]{1,512}$/.test(f[key].trim())) e[key] = 'Paste it again without spaces.';
  }
  Object.assign(e, paymentErrors(f.pp));
  return e;
}

// Product page button sizes (settings.productButton), in the order they're shown.
export const PB_SIZES = [
  { key: 'marginTop', field: 'pbMarginTop', label: 'Space above', help: 'Gap between Add to Cart and the COD button.' },
  { key: 'marginBottom', field: 'pbMarginBottom', label: 'Space below', help: 'Gap under the COD button.' },
  { key: 'paddingY', field: 'pbPaddingY', label: 'Padding top and bottom', help: 'Makes the button taller or shorter.' },
  { key: 'paddingX', field: 'pbPaddingX', label: 'Padding left and right', help: 'Room beside the text on narrow screens.' },
  { key: 'radius', field: 'pbRadius', label: 'Corner rounding', help: '0 for square corners.' },
];

export const STYLE_PRESETS = [
  { name: 'Midnight', bg: '#111827', color: '#ffffff' },
  { name: 'Forest', bg: '#0c7a43', color: '#ffffff' },
  { name: 'Ocean', bg: '#1d4ed8', color: '#ffffff' },
  { name: 'Grape', bg: '#6d28d9', color: '#ffffff' },
  { name: 'Rose', bg: '#be185d', color: '#ffffff' },
  { name: 'Sunset', bg: '#c2410c', color: '#ffffff' },
  { name: 'Mint', bg: '#d1fae5', color: '#065f46' },
  { name: 'Sand', bg: '#fdf0d5', color: '#5c3d00' },
];
export const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;

export function fullHex(hex) {
  if (!HEX.test(hex)) return '#000000';
  return hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex.toLowerCase();
}

// WCAG contrast ratio between two hex colours.
export function contrastRatio(a, b) {
  const lum = (hex) => {
    const h = fullHex(hex);
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(h.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

export const RADII = [
  { id: 'rounded', label: 'Rounded', r: 14 },
  { id: 'soft', label: 'Soft', r: 7 },
  { id: 'sharp', label: 'Sharp', r: 2 },
];
