/**
 * WhatsApp for BRIX COD: what a store's message templates may contain.
 * Shared by the template builder (browser) and app/services/whatsapp.server.js,
 * so the owner sees the same checks before submitting that the server applies.
 *
 * Two senders (see the flow page agreed on 4 Dec 2026):
 *   - BRIX's own WhatsApp number sends every store's OTP (Meta's fixed
 *     authentication wording; stores set nothing up).
 *   - Each store's own connected number sends its order messages, from
 *     templates the owner writes here and Meta approves.
 */

/** Fields BRIX can fill from an order, with the sample value the preview and Meta's review use. */
export const WA_FIELDS = {
  customer_name: { label: 'Customer first name', sample: 'Priya' },
  store_name: { label: 'Store name', sample: 'Kurta House' },
  order_number: { label: 'Order number', sample: '#1042' },
  order_total: { label: 'Order total', sample: '₹1,499.00' },
  item_count: { label: 'Number of items', sample: '2' },
  delivery_city: { label: 'Delivery city', sample: 'Bengaluru' },
  pincode: { label: 'PIN code', sample: '560038' },
  advance_paid: { label: 'Advance paid online', sample: '₹300.00' },
  balance_due: { label: 'Balance to pay on delivery', sample: '₹1,199.00' },
};

/**
 * The store messages. `buttons: 'confirm'` = two quick replies (Confirm, Cancel)
 * whose taps come back to tag the Shopify order.
 */
export const WA_EVENTS = {
  order_placed: {
    label: 'COD order placed',
    when: 'Right after a COD order is placed in the BRIX popup.',
    category: 'UTILITY',
    fields: ['customer_name', 'store_name', 'order_number', 'order_total', 'item_count', 'delivery_city', 'pincode'],
    buttons: 'confirm',
    starter: {
      header: 'Confirm your COD order',
      body: 'Hi {{customer_name}}, thanks for shopping at {{store_name}}.\n\nOrder {{order_number}} for *{{order_total}}*, Cash on Delivery.\nDelivering to {{delivery_city}}, PIN {{pincode}}.\n\nPlease confirm below so we can ship it.',
      footer: 'Reply here if anything looks wrong',
      buttons: ['Confirm order', 'Cancel order'],
      replyConfirm: 'Thank you! Order {{order_number}} is confirmed. We will ship it soon.',
      replyCancel: 'Okay, we have noted that you want to cancel order {{order_number}}. Our team will take care of it.',
      language: 'en',
    },
  },
  partial_paid: {
    label: 'Partial COD advance paid',
    when: 'When the advance of a Partial COD order is paid online (needs the orders/create webhook).',
    category: 'UTILITY',
    fields: ['customer_name', 'store_name', 'order_number', 'advance_paid', 'balance_due', 'order_total', 'delivery_city'],
    buttons: 'none',
    starter: {
      header: 'Advance received',
      body: 'Hi {{customer_name}}, we received {{advance_paid}} for order {{order_number}}.\n\nPlease pay the balance of *{{balance_due}}* in cash or UPI when it reaches {{delivery_city}}.\n\nThank you for shopping at {{store_name}}, see you again soon.',
      footer: '',
      buttons: [],
      replyConfirm: '',
      replyCancel: '',
      language: 'en',
    },
  },
};

export const WA_EVENT_KEYS = Object.keys(WA_EVENTS);

/** Reply texts may use only the order number (the reply has no other order data). */
export const WA_REPLY_FIELDS = ['order_number'];

/** Meta's language codes the builder offers. */
export const WA_LANGUAGES = [
  ['en', 'English'], ['en_US', 'English (US)'], ['hi', 'Hindi'], ['ta', 'Tamil'], ['te', 'Telugu'],
  ['kn', 'Kannada'], ['ml', 'Malayalam'], ['mr', 'Marathi'], ['bn', 'Bengali'], ['gu', 'Gujarati'], ['pa', 'Punjabi'],
];

export const WA_LIMITS = { header: 60, body: 1024, footer: 60, button: 25, reply: 1000 };

const VAR_RE = /\{\{([^{}]*)\}\}/g;

/** The field names used in a text, in order ({{a}} … {{b}} → ['a', 'b']). */
export function templateVars(text) {
  return [...String(text || '').matchAll(VAR_RE)].map((m) => m[1].trim());
}

/** Replaces {{field}} with values[field] (missing → left as is). */
export function fillTemplateText(text, values) {
  return String(text || '').replace(VAR_RE, (m, name) => (values[name.trim()] != null ? String(values[name.trim()]) : m));
}

/** The sample values, for the preview and for Meta's review examples. */
export function sampleValues() {
  return Object.fromEntries(Object.entries(WA_FIELDS).map(([k, f]) => [k, f.sample]));
}

/** A draft with every field present and trimmed to Meta's limits (untrusted input → safe shape). */
export function cleanDraft(eventKey, raw = {}) {
  const event = WA_EVENTS[eventKey];
  const starter = event?.starter || {};
  const str = (v, max, fallback = '') => (typeof v === 'string' ? v : fallback).replace(/\r\n?/g, '\n').slice(0, max);
  const buttons = event?.buttons === 'confirm'
    ? [0, 1].map((i) => str(raw.buttons?.[i], WA_LIMITS.button, starter.buttons[i]).trim() || starter.buttons[i])
    : [];
  const language = WA_LANGUAGES.some(([code]) => code === raw.language) ? raw.language : (starter.language || 'en');
  return {
    header: str(raw.header, WA_LIMITS.header + 20).trim(),
    body: str(raw.body, WA_LIMITS.body + 200).trim(),
    footer: str(raw.footer, WA_LIMITS.footer + 20).trim(),
    buttons,
    replyConfirm: event?.buttons === 'confirm' ? str(raw.replyConfirm, WA_LIMITS.reply).trim() : '',
    replyCancel: event?.buttons === 'confirm' ? str(raw.replyCancel, WA_LIMITS.reply).trim() : '',
    language,
  };
}

const OFFER_RE = /(\boff\b|discount|\boffer|\bsale\b|coupon|cashback|\bsave\b|% ?off|\bfree gift)/i;

/**
 * Meta's rules, checked before submitting. Returns { errors: [...], warnings: [...] }
 * (plain strings). Errors block submitting; warnings are common rejection reasons.
 */
export function checkWaTemplate(eventKey, draft) {
  const event = WA_EVENTS[eventKey];
  const errors = [];
  const warnings = [];
  if (!event) return { errors: ['Unknown message.'], warnings };
  const allowed = new Set(event.fields);
  const { header = '', body = '', footer = '', buttons = [], replyConfirm = '', replyCancel = '' } = draft || {};

  if (!body.trim()) errors.push('The message is empty.');
  if (body.length > WA_LIMITS.body) errors.push(`The message is ${body.length} characters; Meta allows ${WA_LIMITS.body}.`);
  if (header.length > WA_LIMITS.header) errors.push(`The header is ${header.length} characters; Meta allows ${WA_LIMITS.header}.`);
  if (footer.length > WA_LIMITS.footer) errors.push(`The footer is ${footer.length} characters; Meta allows ${WA_LIMITS.footer}.`);

  const bodyVars = templateVars(body);
  const headerVars = templateVars(header);
  for (const name of new Set([...headerVars, ...bodyVars])) {
    if (!/^[a-z_]+$/.test(name)) errors.push(`{{${name}}}: field names use lowercase letters and underscores only.`);
    else if (!allowed.has(name)) errors.push(`{{${name}}} is not a field BRIX can fill for this message.`);
  }
  if (headerVars.length > 1) errors.push('The header can hold one field at most.');
  if (templateVars(footer).length) errors.push('Footers cannot contain fields.');
  if (/[\n]/.test(header)) errors.push('The header must be one line.');
  if (/\*|_|~/.test(header)) warnings.push('Meta does not allow *bold* or _italic_ in the header; it may be rejected.');

  buttons.forEach((label, i) => {
    if (!String(label || '').trim()) errors.push(`Button ${i + 1} has no text.`);
    else if (label.length > WA_LIMITS.button) errors.push(`Button "${label}" is ${label.length} characters; Meta allows ${WA_LIMITS.button}.`);
    else if (templateVars(label).length) errors.push('Button text cannot contain fields.');
  });
  if (buttons.length === 2 && buttons[0].trim().toLowerCase() === buttons[1].trim().toLowerCase()) errors.push('The two buttons need different text.');

  for (const [label, text] of [['confirm', replyConfirm], ['cancel', replyCancel]]) {
    for (const name of templateVars(text)) {
      if (!WA_REPLY_FIELDS.includes(name)) errors.push(`The ${label} reply can use only {{order_number}}, not {{${name}}}.`);
    }
  }

  const trimmed = body.trim();
  if (/^[*_~]?\{\{/.test(trimmed) || /\}\}[*_~]?[.!?]?$/.test(trimmed)) warnings.push('The message starts or ends with a field; Meta often rejects that.');
  if (/\}\}\s*\{\{/.test(body)) warnings.push('Two fields sit next to each other; put words between them.');
  const words = body.replace(VAR_RE, ' ').trim().split(/\s+/).filter(Boolean).length;
  if (bodyVars.length && words < bodyVars.length * 3) warnings.push('Many fields for this little text; Meta may reject it.');
  if (event.category === 'UTILITY' && OFFER_RE.test(`${header} ${body} ${footer}`)) {
    warnings.push('Reads like an offer: Meta may move it to Marketing, which costs more and needs a marketing opt-in.');
  }
  return { errors, warnings };
}

/** Template names: lowercase letters, digits and underscores (Meta's rule). */
export function waTemplateName(eventKey, version) {
  return `brix_cod_${eventKey}_v${Math.max(1, Number(version) || 1)}`.toLowerCase().replace(/[^a-z0-9_]/g, '_');
}

/** WhatsApp's own formatting (*bold*, _italic_, ~strike~) as HTML-safe segments for the preview. */
export function formatWhatsAppSegments(text) {
  const out = [];
  const re = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g;
  let last = 0;
  for (const m of String(text || '').matchAll(re)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    const mark = m[0][0];
    out.push({ text: m[0].slice(1, -1), style: mark === '*' ? 'bold' : mark === '_' ? 'italic' : 'strike' });
    last = m.index + m[0].length;
  }
  if (last < String(text || '').length) out.push({ text: text.slice(last) });
  return out;
}

/** Meta's template status → what the owner sees. */
export const WA_STATUS_LABELS = {
  DRAFT: 'Not submitted',
  PENDING: 'Waiting for Meta',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  PAUSED: 'Paused by Meta',
  DISABLED: 'Disabled by Meta',
  IN_APPEAL: 'In appeal',
  FLAGGED: 'Flagged by Meta',
  DELETED: 'Deleted',
};
