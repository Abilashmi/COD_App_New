// The COD popup's checkout extras. Shared by the admin (app.cod_.customize.jsx),
// the server (api.cod.order.jsx, cod.server.js) and, through
// php/cod_storefront.php (which mirrors these rules), the storefront popup
// (extensions/brix-cod-theme/assets/brix_cod.js):
//
// - prepaidPrompt: when the shopper taps Place COD order, "Pay online and save
//   ₹X?" with Pay online / No, place COD order.
// - payOnlineVia: the checkout "Pay online" hands the cart to.
// - form: the address form's fields (labels, placeholders, the optional ones
//   shown or required, their order) and the merchant's own extra fields, which
//   go on the order as attributes.
// - sheet colours (settings.sheet.colors): the popup's background, text,
//   fields and borders.

/* ---------- Pay online: which checkout ---------- */

// auto = as before: Shiprocket where BRIX's Shiprocket switch is on, else the
// theme's own Checkout button (so a checkout app hooked to it still opens).
// shopify = Shopify checkout, the address filled in. shiprocket / gokwik =
// their checkout through brix_checkout.js. razorpay = Razorpay Magic Checkout,
// which only listens to the theme's Checkout button: BRIX presses it.
export const COD_PAY_ONLINE_VIA = ['auto', 'shopify', 'shiprocket', 'razorpay', 'gokwik'];

/* ---------- "Pay online and save?" prompt ---------- */

// Texts may hold {saving} (COD fee + prepaid discount the shopper skips by
// paying online), {cod_fee} and {total} (the COD order total).
export const DEFAULT_PREPAID_PROMPT = Object.freeze({
  enabled: false,
  // Ask only when paying online saves the shopper money.
  onlyWithSaving: false,
  title: 'Pay online and save {saving}?',
  titleNoSaving: 'Pay online instead?',
  text: 'Skip the cash at your door. Paying online is quick and safe.',
  payText: 'Pay online',
  codText: 'No, place COD order',
});
export const PREPAID_PROMPT_LIMITS = Object.freeze({ title: 80, titleNoSaving: 80, text: 160, payText: 40, codText: 40 });

const oneLine = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function sanitizePrepaidPrompt(patch, base = DEFAULT_PREPAID_PROMPT) {
  const b = { ...DEFAULT_PREPAID_PROMPT, ...(base && typeof base === 'object' ? base : {}) };
  const p = patch && typeof patch === 'object' ? patch : {};
  const has = (key) => Object.prototype.hasOwnProperty.call(p, key);
  const out = {
    enabled: has('enabled') ? Boolean(p.enabled) : Boolean(b.enabled),
    onlyWithSaving: has('onlyWithSaving') ? Boolean(p.onlyWithSaving) : Boolean(b.onlyWithSaving),
  };
  for (const [key, max] of Object.entries(PREPAID_PROMPT_LIMITS)) {
    const value = oneLine(has(key) ? p[key] : b[key], max);
    // The body text may be left empty; the others fall back to the default.
    out[key] = value || (key === 'text' ? '' : DEFAULT_PREPAID_PROMPT[key]);
  }
  return out;
}

/* ---------- popup colours ---------- */

const HEX_RE = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
// '' = the popup's own colour.
export const COD_SHEET_COLOR_KEYS = ['background', 'text', 'muted', 'fieldBg', 'border'];
export const DEFAULT_SHEET_COLORS = Object.freeze({ background: '', text: '', muted: '', fieldBg: '', border: '' });

export function sanitizeSheetColors(patch, base = DEFAULT_SHEET_COLORS) {
  const b = { ...DEFAULT_SHEET_COLORS, ...(base && typeof base === 'object' ? base : {}) };
  const p = patch && typeof patch === 'object' ? patch : {};
  const out = {};
  for (const key of COD_SHEET_COLOR_KEYS) {
    const value = String((key in p ? p[key] : b[key]) || '').trim();
    out[key] = HEX_RE.test(value) ? value.toLowerCase() : '';
  }
  return out;
}

/* ---------- the address form ---------- */

export const COD_FORM_FIELDS = ['name', 'address1', 'address2', 'pincode', 'city', 'state', 'email'];
// Shopify needs these for the order: always shown, always required.
export const COD_FORM_CORE = ['name', 'address1', 'pincode', 'city', 'state'];
// These can be hidden, or made required.
export const COD_FORM_OPTIONAL = ['address2', 'email'];
export const COD_CUSTOM_FIELD_TYPES = ['text', 'number', 'select', 'checkbox'];
export const COD_CUSTOM_FIELDS_MAX = 8;
export const COD_CUSTOM_OPTIONS_MAX = 12;
export const COD_FORM_LIMITS = Object.freeze({ label: 60, placeholder: 80, option: 40, value: 200, number: 20 });
export const COD_CUSTOM_ID_RE = /^f[a-z0-9]{2,12}$/;

// What shoppers see when a label or placeholder is left empty (brix_cod.js
// shows the same, in the shopper's language). labelRequired: the optional
// fields' label once they're made required.
export const COD_FIELD_DEFAULTS = Object.freeze({
  name: { label: 'Full name', placeholder: '' },
  address1: { label: 'House no., building, street, area', placeholder: '' },
  address2: { label: 'Landmark (optional)', labelRequired: 'Landmark', placeholder: 'e.g. Near City Mall' },
  pincode: { label: 'PIN code', placeholder: '6 digits' },
  city: { label: 'City', placeholder: '' },
  state: { label: 'State', placeholder: 'Select state' },
  email: { label: 'Email (optional, for order updates)', labelRequired: 'Email (for order updates)', placeholder: '' },
});

export const DEFAULT_COD_FORM = Object.freeze({
  // label / placeholder '' = the default above. show / required: only the optional fields.
  fields: Object.freeze({
    name: { label: '', placeholder: '' },
    address1: { label: '', placeholder: '' },
    address2: { label: '', placeholder: '', show: true, required: false },
    pincode: { label: '', placeholder: '' },
    city: { label: '', placeholder: '' },
    state: { label: '', placeholder: '' },
    email: { label: '', placeholder: '', show: true, required: false },
  }),
  // The built-in fields top to bottom. PIN code and City side by side when next to each other.
  order: Object.freeze([...COD_FORM_FIELDS]),
  // The merchant's own fields, after the address (shown even while a saved
  // address is folded into its card): [{ id, type, label, placeholder,
  // required, options }]. Each goes on the order as an attribute named after its label.
  custom: Object.freeze([]),
});

function sanitizeField(key, patch, base) {
  const b = { ...DEFAULT_COD_FORM.fields[key], ...(base && typeof base === 'object' ? base : {}) };
  const p = patch && typeof patch === 'object' ? patch : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(p, k);
  const out = {
    label: oneLine(has('label') ? p.label : b.label, COD_FORM_LIMITS.label),
    placeholder: oneLine(has('placeholder') ? p.placeholder : b.placeholder, COD_FORM_LIMITS.placeholder),
  };
  if (COD_FORM_OPTIONAL.includes(key)) {
    out.show = has('show') ? p.show !== false : b.show !== false;
    out.required = out.show && (has('required') ? Boolean(p.required) : Boolean(b.required));
  }
  return out;
}

function sanitizeCustomField(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '');
  const type = COD_CUSTOM_FIELD_TYPES.includes(raw.type) ? raw.type : null;
  const label = oneLine(raw.label, COD_FORM_LIMITS.label);
  if (!COD_CUSTOM_ID_RE.test(id) || !type || !label) return null;
  const options = [];
  if (type === 'select') {
    for (const o of Array.isArray(raw.options) ? raw.options : []) {
      const text = oneLine(o, COD_FORM_LIMITS.option);
      if (text && !options.some((x) => x.toLowerCase() === text.toLowerCase())) options.push(text);
      if (options.length >= COD_CUSTOM_OPTIONS_MAX) break;
    }
    if (!options.length) return null;
  }
  return {
    id,
    type,
    label,
    placeholder: type === 'checkbox' ? '' : oneLine(raw.placeholder, COD_FORM_LIMITS.placeholder),
    required: Boolean(raw.required),
    options,
  };
}

/** The built-in fields' order: each once, unknown keys dropped, missing ones added in their usual place. */
export function sanitizeFormOrder(order) {
  const out = [];
  for (const key of Array.isArray(order) ? order : []) if (COD_FORM_FIELDS.includes(key) && !out.includes(key)) out.push(key);
  COD_FORM_FIELDS.forEach((key, i) => {
    if (out.includes(key)) return;
    // After the field it normally follows (or first).
    const prev = COD_FORM_FIELDS.slice(0, i).reverse().find((k) => out.includes(k));
    out.splice(prev ? out.indexOf(prev) + 1 : 0, 0, key);
  });
  return out;
}

export function sanitizeCodForm(patch, base = DEFAULT_COD_FORM) {
  const b = base && typeof base === 'object' ? base : DEFAULT_COD_FORM;
  const p = patch && typeof patch === 'object' ? patch : {};
  const fields = {};
  for (const key of COD_FORM_FIELDS) fields[key] = sanitizeField(key, p.fields?.[key], b.fields?.[key]);
  const custom = [];
  for (const raw of Array.isArray(p.custom) ? p.custom : Array.isArray(b.custom) ? b.custom : []) {
    const field = sanitizeCustomField(raw);
    if (field && !custom.some((c) => c.id === field.id)) custom.push(field);
    if (custom.length >= COD_CUSTOM_FIELDS_MAX) break;
  }
  return { fields, order: sanitizeFormOrder(Array.isArray(p.order) ? p.order : b.order), custom };
}

/** The label a built-in field shows (the merchant's, else the default). */
export function codFieldLabel(form, key) {
  const f = form?.fields?.[key] || {};
  const d = COD_FIELD_DEFAULTS[key] || {};
  return f.label || (f.required && d.labelRequired) || d.label || key;
}

// Order attribute names that BRIX or the order itself uses.
const RESERVED_KEY = /^(_|brix|payment_method$)/i;

/** The order attribute name for a custom field's label. */
export function customFieldKey(label) {
  const key = oneLine(String(label || '').replace(/[\u0000-\u001f\u007f]/g, ''), COD_FORM_LIMITS.label);
  return RESERVED_KEY.test(key) ? `Form: ${key}`.slice(0, COD_FORM_LIMITS.label) : key;
}

/**
 * Checks the shopper's address against the merchant's form (required
 * landmark / email, hidden ones dropped) and cleans their custom field
 * answers (`values`: { [id]: string | boolean }).
 * → { address, attributes: [{ key, value }] } or { error, field }.
 */
export function checkCodForm(form, address, values) {
  const f = sanitizeCodForm(form);
  const a = { ...(address || {}) };
  for (const key of COD_FORM_OPTIONAL) {
    const field = f.fields[key];
    if (!field.show) { a[key] = ''; continue; }
    if (field.required && !String(a[key] || '').trim()) {
      const named = field.label;
      const error = key === 'email'
        ? (named ? `Fill in ${named}.` : 'Enter your email address.')
        : (named ? `Fill in ${named}.` : 'Enter a landmark.');
      return { error, field: key };
    }
  }
  const given = values && typeof values === 'object' ? values : {};
  const attributes = [];
  for (const c of f.custom) {
    const raw = given[c.id];
    let value = '';
    if (c.type === 'checkbox') value = raw === true || raw === 'true' || raw === 'Yes' ? 'Yes' : '';
    else if (c.type === 'select') value = c.options.find((o) => o === String(raw ?? '').trim()) || '';
    else if (c.type === 'number') {
      value = String(raw ?? '').replace(/\s+/g, '');
      if (value && !/^-?\d+(\.\d+)?$/.test(value)) return { error: `Enter a number for ${c.label}.`, field: c.id };
      value = value.slice(0, COD_FORM_LIMITS.number);
    } else value = oneLine(String(raw ?? ''), COD_FORM_LIMITS.value);
    if (!value) {
      if (c.required) return { error: c.type === 'checkbox' ? `Tick "${c.label}" to continue.` : `Fill in ${c.label}.`, field: c.id };
      continue;
    }
    let key = customFieldKey(c.label);
    // Two fields with the same label: number the later one.
    for (let n = 2; attributes.some((x) => x.key === key); n += 1) key = `${customFieldKey(c.label).slice(0, COD_FORM_LIMITS.label - 3)} ${n}`;
    attributes.push({ key, value });
  }
  return { address: a, attributes };
}
