/**
 * WhatsApp for BRIX COD (new in this app; the flow agreed on 4 Dec 2026).
 *
 * Two senders:
 *   - BRIX's own number sends every store's OTP code, with BRIX's approved
 *     authentication template (WA_BRIX_* below). Stores set nothing up; each
 *     OTP sent is counted against the store for its monthly bill.
 *   - Each store's own number sends its order messages (WA_EVENTS in
 *     utils/whatsapp.shared.js), from templates the owner writes in the app and
 *     Meta approves. Meta bills the store's WhatsApp account for these.
 *
 * Connecting a store's number: manual for now (the owner pastes the account ID,
 * phone number ID and a permanent token). Embedded Signup replaces it once BRIX
 * is a Meta Tech Provider. Off production, a demo account (no Meta at all) lets
 * the whole flow be tried locally.
 *
 * Nothing goes to a customer unless sends are live: WA_SEND_MODE=live, which is
 * the default only when NODE_ENV=production. Otherwise every message is printed
 * to the server log and recorded as "logged".
 *
 * Environment:
 *   WA_SEND_MODE             live | log (default: live in production, else log)
 *   WA_BRIX_PHONE_NUMBER_ID  BRIX's own number (OTP)
 *   WA_BRIX_TOKEN            a permanent token for BRIX's WhatsApp account
 *   WA_OTP_TEMPLATE          BRIX's authentication template (default brix_cod_otp, copy-code button)
 *   WA_OTP_LANGUAGE          its language code (default en)
 *   WA_OTP_DEV_LOG=1         log mode only: offer WhatsApp OTP without BRIX's number (the code is printed)
 *   WA_OTP_PRICE_PAISE       what one WhatsApp OTP costs a store (default 50)
 *   WA_STORE_FEE_PAISE       BRIX's fee per message from a store's own number (default 0)
 *   WA_APP_SECRET            the Meta app's secret: checks X-Hub-Signature-256 on webhooks
 *   WA_VERIFY_TOKEN          any string; typed into the Meta app's webhook settings too
 *   WA_TOKEN_KEY             optional: key for storing store tokens (default derived from SHOPIFY_API_SECRET)
 *   WA_GRAPH_VERSION         default v23.0;  WA_GRAPH_URL  default https://graph.facebook.com (tests)
 *
 * Phones: like the rest of COD, raw numbers are never stored. Messages are sent
 * while the number is in memory (right after the order); the log keeps a masked
 * number, and a button reply finds its order through the message it answers.
 */
import crypto from 'node:crypto';
import { getDb } from './db.server';
import { maskPhone, moneyFormatter, normalizeIndianPhone } from '../utils/cod.shared.js';
import {
  WA_EVENTS, WA_EVENT_KEYS, checkWaTemplate, cleanDraft, fillTemplateText, sampleValues, templateVars, waTemplateName,
} from '../utils/whatsapp.shared.js';

export class WaError extends Error {
  constructor(code, message, { status = 400, metaCode = null } = {}) {
    super(message);
    this.name = 'WaError';
    this.code = code;
    this.status = status;
    this.metaCode = metaCode;
  }
}

/* ───────────────────────── configuration ───────────────────────── */

const TIMEOUT_MS = 10_000;
const graphVersion = () => process.env.WA_GRAPH_VERSION || 'v23.0';
const graphBase = () => (process.env.WA_GRAPH_URL || 'https://graph.facebook.com').replace(/\/$/, '');
const intEnv = (name, fallback) => {
  const n = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** 'live' sends to Meta; 'log' prints every message instead. */
export function waSendMode() {
  const mode = String(process.env.WA_SEND_MODE || '').trim().toLowerCase();
  if (mode === 'live' || mode === 'log') return mode;
  return process.env.NODE_ENV === 'production' ? 'live' : 'log';
}

/** The demo account (no Meta) exists only off production. */
export function waDemoAllowed() {
  return process.env.NODE_ENV !== 'production';
}

export const waOtpPricePaise = () => intEnv('WA_OTP_PRICE_PAISE', 50);
export const waStoreFeePaise = () => intEnv('WA_STORE_FEE_PAISE', 0);

function brixOtpSender() {
  const phoneNumberId = String(process.env.WA_BRIX_PHONE_NUMBER_ID || '').trim();
  const token = String(process.env.WA_BRIX_TOKEN || '').trim();
  if (!phoneNumberId || !token) return null;
  return {
    phoneNumberId, token,
    template: String(process.env.WA_OTP_TEMPLATE || 'brix_cod_otp').trim(),
    language: String(process.env.WA_OTP_LANGUAGE || 'en').trim(),
  };
}

/** Can OTP codes go by WhatsApp from BRIX's number? */
export function waOtpConfigured() {
  return Boolean(brixOtpSender()) || (waSendMode() === 'log' && process.env.WA_OTP_DEV_LOG === '1');
}

/** For the admin page: how OTP is sent, without secrets. */
export function waOtpStatus() {
  const sender = brixOtpSender();
  return {
    configured: waOtpConfigured(),
    fromBrixNumber: Boolean(sender),
    template: sender?.template || null,
    mode: waSendMode(),
    pricePaise: waOtpPricePaise(),
  };
}

/* ───────────────────────── Meta Graph API ───────────────────────── */

function metaMessage(error) {
  const text = error?.error_user_msg || error?.error_data?.details || error?.message || 'Meta refused the request.';
  return String(text).replace(/\s+/g, ' ').slice(0, 300);
}

async function graph(method, path, token, body) {
  const url = `${graphBase()}/${graphVersion()}/${String(path).replace(/^\//, '')}`;
  let res;
  let json;
  try {
    res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    json = await res.json().catch(() => ({}));
  } catch (error) {
    console.error('[whatsapp] Meta unreachable:', String(error?.message || error).slice(0, 200));
    throw new WaError('meta_unreachable', 'Meta could not be reached. Try again in a minute.', { status: 503 });
  }
  if (!res.ok || json?.error) {
    const e = json?.error || {};
    throw new WaError('meta_error', metaMessage(e), { status: 502, metaCode: e.code ?? null });
  }
  return json;
}

/* ───────────────────────── storage ───────────────────────── */

export const WA_TABLES = [
  `CREATE TABLE IF NOT EXISTS wa_accounts (
    shop            VARCHAR(255) NOT NULL,
    method          VARCHAR(16)  NOT NULL DEFAULT 'manual',
    waba_id         VARCHAR(32)  NOT NULL,
    phone_number_id VARCHAR(32)  NOT NULL,
    display_phone   VARCHAR(32)  NULL,
    verified_name   VARCHAR(255) NULL,
    quality_rating  VARCHAR(16)  NULL,
    token_enc       TEXT         NULL,
    subscribed      TINYINT(1)   NOT NULL DEFAULT 0,
    connected_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (shop),
    KEY idx_wa_accounts_phone (phone_number_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS wa_templates (
    shop             VARCHAR(255) NOT NULL,
    event_key        VARCHAR(32)  NOT NULL,
    enabled          TINYINT(1)   NOT NULL DEFAULT 0,
    draft_json       TEXT         NULL,
    version          INT          NOT NULL DEFAULT 0,
    name             VARCHAR(255) NULL,
    language         VARCHAR(16)  NULL,
    meta_template_id VARCHAR(64)  NULL,
    status           VARCHAR(24)  NOT NULL DEFAULT 'DRAFT',
    rejected_reason  VARCHAR(255) NULL,
    submitted_json   TEXT         NULL,
    live_name        VARCHAR(255) NULL,
    live_language    VARCHAR(16)  NULL,
    live_json        TEXT         NULL,
    submitted_at     DATETIME     NULL,
    updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (shop, event_key),
    KEY idx_wa_templates_meta (meta_template_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS wa_messages (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    shop          VARCHAR(255) NOT NULL,
    event_key     VARCHAR(32)  NOT NULL,
    sender        VARCHAR(8)   NOT NULL,
    order_id      VARCHAR(64)  NULL,
    order_name    VARCHAR(32)  NULL,
    phone_masked  VARCHAR(16)  NOT NULL,
    template_name VARCHAR(255) NULL,
    wamid         VARCHAR(160) NULL,
    status        VARCHAR(16)  NOT NULL,
    error_code    VARCHAR(16)  NULL,
    error_text    VARCHAR(255) NULL,
    reply         VARCHAR(16)  NULL,
    reply_at      DATETIME     NULL,
    billable      TINYINT(1)   NOT NULL DEFAULT 0,
    price_paise   INT          NOT NULL DEFAULT 0,
    created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_wa_messages_shop (shop, created_at),
    KEY idx_wa_messages_wamid (wamid),
    KEY idx_wa_messages_order (shop, order_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

let tablesReady = null;
export function ensureWaTables(db = getDb()) {
  if (!tablesReady) {
    tablesReady = (async () => { for (const ddl of WA_TABLES) await db.execute(ddl); })()
      .catch((error) => { tablesReady = null; throw error; });
  }
  return tablesReady;
}

async function q(sql, params = [], db = getDb()) {
  await ensureWaTables(db);
  const [rows] = await db.execute(sql, params);
  return rows;
}

/* ───────────────────────── store tokens (encrypted at rest) ───────────────────────── */

function tokenKey() {
  const base = process.env.WA_TOKEN_KEY || process.env.SHOPIFY_API_SECRET;
  if (!base) throw new WaError('not_configured', 'WhatsApp is not set up on this server.', { status: 503 });
  return crypto.createHash('sha256').update(`brix-wa-token:${base}`).digest();
}

export function sealToken(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', tokenKey(), iv);
  const enc = Buffer.concat([cipher.update(String(token), 'utf8'), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64')}`;
}

export function openToken(sealed) {
  if (typeof sealed !== 'string' || !sealed.startsWith('v1:')) return '';
  try {
    const buf = Buffer.from(sealed.slice(3), 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', tokenKey(), buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return ''; // the key changed: the owner connects again
  }
}

/* ───────────────────────── the store's number ───────────────────────── */

const accountView = (r) => (r ? {
  method: r.method,
  wabaId: r.waba_id,
  phoneNumberId: r.phone_number_id,
  displayPhone: r.display_phone || '',
  verifiedName: r.verified_name || '',
  qualityRating: r.quality_rating || '',
  subscribed: Number(r.subscribed) === 1,
  connectedAt: r.connected_at,
} : null);

/** The connected number (no token), or null. */
export async function getWaAccount(shop) {
  const rows = await q('SELECT * FROM wa_accounts WHERE shop = ? LIMIT 1', [shop]);
  return accountView(rows[0]);
}

async function accountWithToken(shop) {
  const rows = await q('SELECT * FROM wa_accounts WHERE shop = ? LIMIT 1', [shop]);
  const r = rows[0];
  if (!r) return null;
  return { ...accountView(r), token: r.method === 'demo' ? '' : openToken(r.token_enc) };
}

const ID_RE = /^\d{5,32}$/;
const TOKEN_RE = /^[A-Za-z0-9_\-.|]{20,2048}$/;

/**
 * Manual connect: checks the IDs and token with Meta, subscribes BRIX's Meta app
 * to the account's webhooks, and saves the number. Throws a WaError the owner can read.
 */
export async function connectWaManual(shop, { wabaId, phoneNumberId, token }) {
  const waba = String(wabaId || '').trim();
  const phoneId = String(phoneNumberId || '').trim();
  const tok = String(token || '').trim();
  if (!ID_RE.test(waba)) throw new WaError('invalid_waba', 'The WhatsApp Business account ID is a long number. Copy it from WhatsApp Manager.');
  if (!ID_RE.test(phoneId)) throw new WaError('invalid_phone_id', 'The phone number ID is a long number, not the phone number itself.');
  if (!TOKEN_RE.test(tok)) throw new WaError('invalid_token', 'The access token does not look right. Paste it again without spaces.');

  const info = await graph('GET', `${phoneId}?fields=display_phone_number,verified_name,quality_rating`, tok);
  const numbers = await graph('GET', `${waba}/phone_numbers?fields=id`, tok);
  if (!(numbers?.data || []).some((p) => String(p.id) === phoneId)) {
    throw new WaError('phone_not_in_account', 'That phone number ID does not belong to this WhatsApp Business account.');
  }
  let subscribed = false;
  try {
    await graph('POST', `${waba}/subscribed_apps`, tok);
    subscribed = true;
  } catch (error) {
    console.warn('[whatsapp] subscribed_apps failed for', shop, error?.message);
  }
  await saveAccount(shop, {
    method: 'manual', wabaId: waba, phoneNumberId: phoneId,
    displayPhone: String(info.display_phone_number || '').slice(0, 32),
    verifiedName: String(info.verified_name || '').slice(0, 255),
    qualityRating: String(info.quality_rating || '').slice(0, 16),
    tokenEnc: sealToken(tok), subscribed,
  });
  return getWaAccount(shop);
}

/** A number that never talks to Meta, for trying the flow locally. */
export async function connectWaDemo(shop) {
  if (!waDemoAllowed()) throw new WaError('demo_off', 'The demo account is only for local testing.');
  await saveAccount(shop, {
    method: 'demo', wabaId: '100000000000001', phoneNumberId: '100000000000002',
    displayPhone: '+91 90000 00000', verifiedName: 'Demo store (no Meta)', qualityRating: 'GREEN', tokenEnc: null, subscribed: true,
  });
  return getWaAccount(shop);
}

async function saveAccount(shop, a) {
  const before = await q('SELECT waba_id FROM wa_accounts WHERE shop = ? LIMIT 1', [shop]);
  // Another WhatsApp account: the templates approved in the old one don't exist in the new one.
  if (before[0] && before[0].waba_id !== a.wabaId) await resetTemplates(shop);
  await q(
    `INSERT INTO wa_accounts (shop, method, waba_id, phone_number_id, display_phone, verified_name, quality_rating, token_enc, subscribed, connected_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE method = VALUES(method), waba_id = VALUES(waba_id), phone_number_id = VALUES(phone_number_id),
       display_phone = VALUES(display_phone), verified_name = VALUES(verified_name), quality_rating = VALUES(quality_rating),
       token_enc = VALUES(token_enc), subscribed = VALUES(subscribed), connected_at = NOW()`,
    [shop, a.method, a.wabaId, a.phoneNumberId, a.displayPhone || null, a.verifiedName || null, a.qualityRating || null, a.tokenEnc, a.subscribed ? 1 : 0],
  );
}

async function resetTemplates(shop) {
  await q(
    `UPDATE wa_templates SET enabled = 0, status = 'DRAFT', name = NULL, meta_template_id = NULL, rejected_reason = NULL,
       submitted_json = NULL, live_name = NULL, live_language = NULL, live_json = NULL, submitted_at = NULL WHERE shop = ?`,
    [shop],
  );
}

/** Forgets the number and its token. The owner's template text is kept as drafts. */
export async function disconnectWa(shop) {
  await resetTemplates(shop);
  await q('DELETE FROM wa_accounts WHERE shop = ?', [shop]);
}

/* ───────────────────────── templates ───────────────────────── */

const parse = (json) => { try { return JSON.parse(json || 'null'); } catch { return null; } };

function templateView(eventKey, r) {
  const event = WA_EVENTS[eventKey];
  return {
    eventKey,
    label: event.label,
    when: event.when,
    category: event.category,
    enabled: Number(r?.enabled) === 1,
    draft: cleanDraft(eventKey, parse(r?.draft_json) || event.starter),
    status: r?.status || 'DRAFT',
    rejectedReason: r?.rejected_reason || '',
    name: r?.name || '',
    language: r?.language || '',
    live: Boolean(r?.live_name),
    liveName: r?.live_name || '',
    // A newer version waits for Meta while the approved one keeps sending.
    newerPending: Boolean(r?.live_name && r?.name && r.live_name !== r.name && r.status === 'PENDING'),
    submittedAt: r?.submitted_at || null,
  };
}

export async function listWaTemplates(shop) {
  const rows = await q('SELECT * FROM wa_templates WHERE shop = ?', [shop]);
  return WA_EVENT_KEYS.map((key) => templateView(key, rows.find((r) => r.event_key === key)));
}

export async function getWaTemplate(shop, eventKey) {
  if (!WA_EVENTS[eventKey]) return null;
  const rows = await q('SELECT * FROM wa_templates WHERE shop = ? AND event_key = ? LIMIT 1', [shop, eventKey]);
  return templateView(eventKey, rows[0]);
}

/** Saves the owner's text without sending it to Meta. */
export async function saveWaDraft(shop, eventKey, raw) {
  if (!WA_EVENTS[eventKey]) throw new WaError('unknown_event', 'Unknown message.');
  const draft = cleanDraft(eventKey, raw);
  await q(
    `INSERT INTO wa_templates (shop, event_key, draft_json) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE draft_json = VALUES(draft_json)`,
    [shop, eventKey, JSON.stringify(draft)],
  );
  return draft;
}

/** Meta's create-template request for a draft (named fields, sample values for review). */
export function buildTemplateRequest(eventKey, draft, name) {
  const event = WA_EVENTS[eventKey];
  const samples = sampleValues();
  const named = (vars) => [...new Set(vars)].map((n) => ({ param_name: n, example: samples[n] }));
  const components = [];
  if (draft.header) {
    const hv = templateVars(draft.header);
    components.push({ type: 'HEADER', format: 'TEXT', text: draft.header, ...(hv.length ? { example: { header_text_named_params: named(hv) } } : {}) });
  }
  const bv = templateVars(draft.body);
  components.push({ type: 'BODY', text: draft.body, ...(bv.length ? { example: { body_text_named_params: named(bv) } } : {}) });
  if (draft.footer) components.push({ type: 'FOOTER', text: draft.footer });
  if (draft.buttons.length) components.push({ type: 'BUTTONS', buttons: draft.buttons.map((text) => ({ type: 'QUICK_REPLY', text })) });
  return { name, language: draft.language, category: event.category, parameter_format: 'NAMED', components };
}

/**
 * Checks the draft, submits it to Meta as a new template version and stores the
 * result. The approved version (if any) keeps sending until this one is approved.
 */
export async function submitWaTemplate(shop, eventKey, raw) {
  if (!WA_EVENTS[eventKey]) throw new WaError('unknown_event', 'Unknown message.');
  const draft = cleanDraft(eventKey, raw);
  const { errors } = checkWaTemplate(eventKey, draft);
  if (errors.length) throw new WaError('invalid_template', errors[0]);
  const account = await accountWithToken(shop);
  if (!account) throw new WaError('not_connected', 'Connect your WhatsApp number first.');
  if (account.method !== 'demo' && !account.token) throw new WaError('token_lost', 'Your WhatsApp token could not be read. Connect your number again.');

  const rows = await q('SELECT version FROM wa_templates WHERE shop = ? AND event_key = ? LIMIT 1', [shop, eventKey]);
  const version = (Number(rows[0]?.version) || 0) + 1;
  const name = waTemplateName(eventKey, version);
  const result = account.method === 'demo'
    ? { id: `demo-${eventKey}-${version}`, status: 'APPROVED' }
    : await graph('POST', `${account.wabaId}/message_templates`, account.token, buildTemplateRequest(eventKey, draft, name));
  const status = String(result.status || 'PENDING').toUpperCase();
  const json = JSON.stringify(draft);
  await q(
    `INSERT INTO wa_templates (shop, event_key, draft_json, version, name, language, meta_template_id, status, rejected_reason, submitted_json, submitted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NOW())
     ON DUPLICATE KEY UPDATE draft_json = VALUES(draft_json), version = VALUES(version), name = VALUES(name), language = VALUES(language),
       meta_template_id = VALUES(meta_template_id), status = VALUES(status), rejected_reason = NULL, submitted_json = VALUES(submitted_json), submitted_at = NOW()`,
    [shop, eventKey, json, version, name, draft.language, String(result.id || ''), status, json],
  );
  if (status === 'APPROVED') await promote(shop, eventKey);
  return getWaTemplate(shop, eventKey);
}

async function promote(shop, eventKey) {
  await q(
    `UPDATE wa_templates SET live_name = name, live_language = language, live_json = submitted_json
      WHERE shop = ? AND event_key = ? AND submitted_json IS NOT NULL`,
    [shop, eventKey],
  );
}

async function applyTemplateStatus(row, status, reason) {
  const next = String(status || '').toUpperCase();
  if (!next) return;
  const why = reason && !/^none$/i.test(String(reason)) ? String(reason).replace(/_/g, ' ').toLowerCase().slice(0, 255) : null;
  await q('UPDATE wa_templates SET status = ?, rejected_reason = ? WHERE shop = ? AND event_key = ?', [next, next === 'REJECTED' ? why : null, row.shop, row.event_key]);
  if (next === 'APPROVED') await promote(row.shop, row.event_key);
}

/** Asks Meta for the latest status of each submitted template (when webhooks can't reach this app). */
export async function refreshWaTemplates(shop) {
  const account = await accountWithToken(shop);
  if (!account || account.method === 'demo' || !account.token) return listWaTemplates(shop);
  const rows = await q("SELECT * FROM wa_templates WHERE shop = ? AND meta_template_id IS NOT NULL AND meta_template_id <> ''", [shop]);
  for (const row of rows) {
    try {
      const t = await graph('GET', `${row.meta_template_id}?fields=status,rejected_reason`, account.token);
      if (t?.status && t.status !== row.status) await applyTemplateStatus(row, t.status, t.rejected_reason);
    } catch (error) {
      console.warn('[whatsapp] template status refresh failed:', row.name, error?.message);
    }
  }
  return listWaTemplates(shop);
}

/** Turns a message on or off. On needs an approved version. */
export async function setWaEventEnabled(shop, eventKey, enabled) {
  const t = await getWaTemplate(shop, eventKey);
  if (!t) throw new WaError('unknown_event', 'Unknown message.');
  if (enabled && !t.live) throw new WaError('not_approved', 'This message can be turned on once Meta approves it.');
  await q(
    `INSERT INTO wa_templates (shop, event_key, enabled) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)`,
    [shop, eventKey, enabled ? 1 : 0],
  );
}

/* ───────────────────────── sending ───────────────────────── */

const numericId = (gid) => String(gid || '').split('/').pop();
const paramText = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || '-';

/** The send-time components: named fields, and the order id on each quick reply. */
export function buildSendComponents(draft, values, orderId = null) {
  const components = [];
  const hv = [...new Set(templateVars(draft.header))];
  if (hv.length) components.push({ type: 'header', parameters: hv.map((n) => ({ type: 'text', parameter_name: n, text: paramText(values[n]) })) });
  const bv = [...new Set(templateVars(draft.body))];
  if (bv.length) components.push({ type: 'body', parameters: bv.map((n) => ({ type: 'text', parameter_name: n, text: paramText(values[n]) })) });
  if (orderId && draft.buttons.length === 2) {
    ['C', 'X'].forEach((action, i) => components.push({
      type: 'button', sub_type: 'quick_reply', index: String(i), parameters: [{ type: 'payload', payload: `${action}:${numericId(orderId)}` }],
    }));
  }
  return components;
}

function previewText(draft, values) {
  return [draft.header, draft.body, draft.footer].filter(Boolean).map((t) => fillTemplateText(t, values)).join('\n')
    + (draft.buttons.length ? `\n[${draft.buttons.join('] [')}]` : '');
}

async function logRow(shop, row) {
  try {
    await q(
      `INSERT INTO wa_messages (shop, event_key, sender, order_id, order_name, phone_masked, template_name, wamid, status, error_code, error_text, billable, price_paise)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [shop, row.eventKey, row.sender, row.orderId || null, row.orderName || null, row.phoneMasked, row.template || null, row.wamid || null,
        row.status, row.errorCode || null, row.errorText ? String(row.errorText).slice(0, 255) : null, row.billable ? 1 : 0, row.pricePaise || 0],
    );
  } catch (error) {
    console.warn('[whatsapp] message log write failed:', String(error?.message || error).slice(0, 200));
  }
}

/**
 * Sends one store message (an order event, or a test). Never throws: returns
 * { status: 'logged' | 'accepted' | 'failed' | 'skipped', reason? }.
 */
export async function sendWaStoreEvent(shop, eventKey, { phone, values = {}, orderId = null, orderName = null, test = false } = {}) {
  try {
    const p = normalizeIndianPhone(phone);
    if (!p) return { status: 'skipped', reason: 'no_phone' };
    if (!WA_EVENTS[eventKey]) return { status: 'skipped', reason: 'unknown_event' };
    const account = await accountWithToken(shop);
    if (!account) return { status: 'skipped', reason: 'not_connected' };
    const rows = await q('SELECT * FROM wa_templates WHERE shop = ? AND event_key = ? LIMIT 1', [shop, eventKey]);
    const t = rows[0];
    if (!t?.live_name) return { status: 'skipped', reason: 'not_approved' };
    if (!test && Number(t.enabled) !== 1) return { status: 'skipped', reason: 'off' };
    if (t.live_name === t.name && ['PAUSED', 'DISABLED'].includes(t.status)) return { status: 'skipped', reason: 'paused' };

    const draft = cleanDraft(eventKey, parse(t.live_json) || {});
    const base = { eventKey: test ? `${eventKey}:test` : eventKey, sender: 'store', orderId, orderName, phoneMasked: maskPhone(p), template: t.live_name };
    if (account.method === 'demo' || waSendMode() !== 'live') {
      console.log(`[whatsapp] LOGGED (not sent) ${t.live_name} from ${account.displayPhone} to ${maskPhone(p)}:\n${previewText(draft, values)}`);
      await logRow(shop, { ...base, status: 'logged' });
      return { status: 'logged' };
    }
    if (!account.token) {
      await logRow(shop, { ...base, status: 'failed', errorText: 'Token unreadable: connect the number again.' });
      return { status: 'failed', reason: 'token_lost' };
    }
    try {
      const res = await graph('POST', `${account.phoneNumberId}/messages`, account.token, {
        messaging_product: 'whatsapp', recipient_type: 'individual', to: `91${p}`, type: 'template',
        template: { name: t.live_name, language: { code: t.live_language || draft.language }, components: buildSendComponents(draft, values, orderId) },
      });
      const fee = waStoreFeePaise();
      await logRow(shop, { ...base, status: 'accepted', wamid: res?.messages?.[0]?.id, billable: !test && fee > 0, pricePaise: fee });
      return { status: 'accepted' };
    } catch (error) {
      await logRow(shop, { ...base, status: 'failed', errorCode: error?.metaCode, errorText: error?.message });
      return { status: 'failed', reason: error?.code || 'send_failed' };
    }
  } catch (error) {
    console.warn('[whatsapp] store message not sent:', shop, eventKey, String(error?.message || error).slice(0, 200));
    return { status: 'failed', reason: 'internal' };
  }
}

const storeNames = new Map();
async function storeName(admin, shop) {
  const hit = storeNames.get(shop);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.name;
  let name = '';
  try {
    const res = await admin.graphql('#graphql\n query BrixWaShopName { shop { name } }');
    name = String((await res.json())?.data?.shop?.name || '');
  } catch { /* fall back below */ }
  name = name || shop.replace(/\.myshopify\.com$/, '');
  storeNames.set(shop, { name, at: Date.now() });
  return name;
}

const firstName = (full) => String(full || '').trim().split(/\s+/)[0] || 'there';

/**
 * After a COD order (cod.server.js placeCodOrder): the order_placed message with
 * Confirm / Cancel. Called without await; never throws.
 */
export async function notifyWaOrderPlaced(admin, { shop, order, phone, address, itemCount, optIn }) {
  if (!optIn) return { status: 'skipped', reason: 'no_opt_in' };
  try {
    const values = {
      customer_name: firstName(address?.name),
      store_name: await storeName(admin, shop),
      order_number: order.orderName,
      order_total: moneyFormatter(order.currency || 'INR')(order.total),
      item_count: String(itemCount || 1),
      delivery_city: address?.city || '',
      pincode: address?.pincode || '',
    };
    return await sendWaStoreEvent(shop, 'order_placed', { phone, values, orderId: order.orderId, orderName: order.orderName });
  } catch (error) {
    console.warn('[whatsapp] order_placed not sent:', String(error?.message || error).slice(0, 200));
    return { status: 'failed', reason: 'internal' };
  }
}

/** Partial COD (partial-cod.server.js, orders/create): the advance is in. Never throws. */
export async function notifyWaPartialPaid(admin, { shop, payload, advance, balance, total, currency }) {
  try {
    const a = payload?.shipping_address || payload?.billing_address || {};
    const phone = a.phone || payload?.phone || payload?.customer?.phone || payload?.billing_address?.phone;
    const money = moneyFormatter(currency || payload?.currency || 'INR');
    const values = {
      customer_name: firstName(a.first_name || payload?.customer?.first_name || a.name),
      store_name: await storeName(admin, shop),
      order_number: String(payload?.name || ''),
      advance_paid: money(advance),
      balance_due: money(balance),
      order_total: money(total),
      delivery_city: a.city || '',
    };
    const orderId = payload?.admin_graphql_api_id || (payload?.id ? `gid://shopify/Order/${payload.id}` : null);
    return await sendWaStoreEvent(shop, 'partial_paid', { phone, values, orderId, orderName: values.order_number });
  } catch (error) {
    console.warn('[whatsapp] partial_paid not sent:', String(error?.message || error).slice(0, 200));
    return { status: 'failed', reason: 'internal' };
  }
}

/** A test send of an approved message to the owner's own phone, with sample values. */
export async function sendWaTest(shop, eventKey, phone) {
  if (!normalizeIndianPhone(phone)) throw new WaError('invalid_phone', 'Enter a 10-digit Indian mobile number.');
  return sendWaStoreEvent(shop, eventKey, { phone, values: sampleValues(), test: true });
}

/**
 * OTP from BRIX's own number (cod.server.js sendCodOtp). Returns { sent, logged? }:
 * sent = Meta accepted it (or, in log mode, it was printed). Never throws.
 */
export async function sendWaOtp(shop, phone, code) {
  const p = normalizeIndianPhone(phone);
  if (!p || !waOtpConfigured()) return { sent: false, reason: 'not_configured' };
  const sender = brixOtpSender();
  const base = { eventKey: 'otp', sender: 'brix', phoneMasked: maskPhone(p), template: sender?.template || 'brix_cod_otp' };
  if (!sender || waSendMode() !== 'live') {
    console.log(`[whatsapp] LOGGED (not sent) OTP for ${shop} to ${maskPhone(p)}: ${code}`);
    await logRow(shop, { ...base, status: 'logged' });
    return { sent: true, logged: true };
  }
  try {
    const res = await graph('POST', `${sender.phoneNumberId}/messages`, sender.token, {
      messaging_product: 'whatsapp', recipient_type: 'individual', to: `91${p}`, type: 'template',
      template: {
        name: sender.template,
        language: { code: sender.language },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: code }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
        ],
      },
    });
    await logRow(shop, { ...base, status: 'accepted', wamid: res?.messages?.[0]?.id, billable: true, pricePaise: waOtpPricePaise() });
    return { sent: true };
  } catch (error) {
    console.error('[whatsapp] OTP not accepted by Meta:', error?.metaCode, String(error?.message || '').slice(0, 160));
    await logRow(shop, { ...base, status: 'failed', errorCode: error?.metaCode, errorText: error?.message });
    return { sent: false, reason: 'rejected' };
  }
}

/** Free text inside the 24-hour window (the thank-you after a button tap). */
async function sendWaText(account, toWaId, text) {
  if (!text) return;
  if (account.method === 'demo' || waSendMode() !== 'live' || !account.token) {
    console.log(`[whatsapp] LOGGED (not sent) reply from ${account.displayPhone} to ${maskPhone(String(toWaId).slice(-10))}: ${text}`);
    return;
  }
  try {
    await graph('POST', `${account.phoneNumberId}/messages`, account.token, {
      messaging_product: 'whatsapp', recipient_type: 'individual', to: String(toWaId), type: 'text', text: { body: text.slice(0, 4096) },
    });
  } catch (error) {
    console.warn('[whatsapp] reply not sent:', error?.metaCode, error?.message);
  }
}

/* ───────────────────────── admin page data ───────────────────────── */

/** This month's WhatsApp usage for the store (test mode: shown, not charged). */
export async function waUsageThisMonth(shop) {
  const rows = await q(
    `SELECT sender, status, COUNT(*) AS n, COALESCE(SUM(billable * price_paise), 0) AS paise
       FROM wa_messages
      WHERE shop = ? AND created_at >= DATE_FORMAT(NOW(), '%Y-%m-01') AND event_key NOT LIKE '%:test'
      GROUP BY sender, status`,
    [shop],
  );
  const out = { otpSent: 0, otpLogged: 0, otpFailed: 0, storeSent: 0, storeLogged: 0, storeFailed: 0, billablePaise: 0 };
  for (const r of rows) {
    const who = r.sender === 'brix' ? 'otp' : 'store';
    const n = Number(r.n) || 0;
    if (r.status === 'logged') out[`${who}Logged`] += n;
    else if (r.status === 'failed') out[`${who}Failed`] += n;
    else out[`${who}Sent`] += n;
    out.billablePaise += Number(r.paise) || 0;
  }
  return out;
}

/** Order confirmations this month: confirmed, cancel requested, no reply yet. */
export async function waConfirmStats(shop) {
  const rows = await q(
    `SELECT reply, COUNT(*) AS n FROM wa_messages
      WHERE shop = ? AND event_key = 'order_placed' AND status <> 'failed' AND created_at >= DATE_FORMAT(NOW(), '%Y-%m-01')
      GROUP BY reply`,
    [shop],
  );
  const out = { confirmed: 0, cancelled: 0, waiting: 0 };
  for (const r of rows) {
    if (r.reply === 'confirmed') out.confirmed += Number(r.n) || 0;
    else if (r.reply === 'cancelled') out.cancelled += Number(r.n) || 0;
    else out.waiting += Number(r.n) || 0;
  }
  return out;
}

export async function recentWaMessages(shop, limit = 30) {
  const n = Math.max(1, Math.min(100, Number(limit) || 30));
  const rows = await q(
    `SELECT id, event_key, sender, order_name, phone_masked, template_name, status, error_code, error_text, reply, created_at
       FROM wa_messages WHERE shop = ? ORDER BY id DESC LIMIT ${n}`,
    [shop],
  );
  return rows.map((r) => ({
    id: Number(r.id), eventKey: r.event_key, sender: r.sender, orderName: r.order_name || '', phone: r.phone_masked,
    template: r.template_name || '', status: r.status, errorCode: r.error_code || '', errorText: r.error_text || '', reply: r.reply || '', at: r.created_at,
  }));
}

/** What the storefront popup needs (stored in the COD settings' _runtime). Never throws. */
export async function waStorefrontFacts(shop) {
  try {
    const [account, rows] = await Promise.all([
      getWaAccount(shop),
      q("SELECT enabled, live_name FROM wa_templates WHERE shop = ? AND event_key IN ('order_placed', 'partial_paid')", [shop]),
    ]);
    const on = Boolean(account) && rows.some((r) => Number(r.enabled) === 1 && r.live_name);
    return { orderUpdates: on };
  } catch {
    return { orderUpdates: false };
  }
}

/* ───────────────────────── Meta webhooks ───────────────────────── */

/** GET verification: the challenge to echo back, or null. */
export function waWebhookChallenge(url) {
  const expected = String(process.env.WA_VERIFY_TOKEN || '');
  const p = url.searchParams;
  if (!expected || p.get('hub.mode') !== 'subscribe' || p.get('hub.verify_token') !== expected) return null;
  return p.get('hub.challenge') || '';
}

/** X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(raw body, app secret). */
export function waSignatureValid(rawBody, header) {
  const secret = process.env.WA_APP_SECRET || '';
  if (!secret || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`;
  return expected.length === header.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(header));
}

const STATUS_RANK = { logged: 0, accepted: 1, sent: 2, delivered: 3, read: 4, failed: 5 };

async function onStatus(s) {
  if (!s?.id || !(s.status in STATUS_RANK)) return;
  const rows = await q('SELECT id, status FROM wa_messages WHERE wamid = ? LIMIT 1', [String(s.id)]);
  const row = rows[0];
  if (!row) return;
  if (s.status !== 'failed' && (STATUS_RANK[s.status] <= (STATUS_RANK[row.status] ?? 0))) return;
  const err = s.errors?.[0];
  await q(
    // Meta doesn't charge for a message it couldn't deliver, so neither does BRIX.
    `UPDATE wa_messages SET status = ?, error_code = ?, error_text = ?, billable = IF(? = 'failed', 0, billable) WHERE id = ?`,
    [s.status, err?.code != null ? String(err.code).slice(0, 16) : null, err ? String(err.message || err.title || '').slice(0, 255) : null, s.status, row.id],
  );
}

async function onTemplateStatus(v) {
  if (!v?.message_template_id) return;
  const rows = await q('SELECT * FROM wa_templates WHERE meta_template_id = ? LIMIT 1', [String(v.message_template_id)]);
  if (rows[0]) await applyTemplateStatus(rows[0], v.event, v.reason);
}

const TAGS = { C: 'cod-confirmed', X: 'cod-cancel-request' };
const TAG_MUTATION = `#graphql
  mutation BrixWaReplyTags($id: ID!, $add: [String!]!, $remove: [String!]!) {
    added: tagsAdd(id: $id, tags: $add) { userErrors { message } }
    removed: tagsRemove(id: $id, tags: $remove) { userErrors { message } }
  }`;

/** A shopper tapped Confirm or Cancel: tag the order, note the reply, thank them. */
async function onButton(phoneNumberId, m, getAdmin) {
  const accounts = await q('SELECT * FROM wa_accounts WHERE phone_number_id = ? LIMIT 1', [String(phoneNumberId || '')]);
  const acc = accounts[0];
  if (!acc) return;
  const shop = acc.shop;

  let action = null;
  let orderNumeric = null;
  const payload = String(m.button?.payload || '');
  const match = /^([CX]):(\d{1,20})$/.exec(payload);
  if (match) [, action, orderNumeric] = match;

  // The message the shopper answered (always sent by Meta): the order when the
  // payload didn't come back, and the row to note the reply on.
  let sent = null;
  if (m.context?.id) {
    sent = (await q("SELECT * FROM wa_messages WHERE shop = ? AND wamid = ? AND event_key = 'order_placed' LIMIT 1", [shop, String(m.context.id)]))[0] || null;
  }
  if (!sent && orderNumeric) {
    sent = (await q("SELECT * FROM wa_messages WHERE shop = ? AND order_id = ? AND event_key = 'order_placed' ORDER BY id DESC LIMIT 1", [shop, `gid://shopify/Order/${orderNumeric}`]))[0] || null;
  }
  if (!sent?.order_id) return;
  const t = (await q("SELECT live_json FROM wa_templates WHERE shop = ? AND event_key = 'order_placed' LIMIT 1", [shop]))[0];
  const draft = cleanDraft('order_placed', parse(t?.live_json) || {});
  if (!action) {
    const label = String(m.button?.text || payload).trim().toLowerCase();
    if (label === draft.buttons[0].toLowerCase()) action = 'C';
    else if (label === draft.buttons[1].toLowerCase()) action = 'X';
  }
  if (!action) return;
  const reply = action === 'C' ? 'confirmed' : 'cancelled';
  if (sent.reply === reply) return; // the same tap again

  try {
    const admin = await getAdmin(shop);
    const res = await admin.graphql(TAG_MUTATION, { variables: { id: sent.order_id, add: [TAGS[action]], remove: [TAGS[action === 'C' ? 'X' : 'C']] } });
    const json = await res.json();
    const errors = [...(json?.data?.added?.userErrors || []), ...(json?.data?.removed?.userErrors || [])];
    if (errors.length) console.warn('[whatsapp] order tag refused:', sent.order_name, JSON.stringify(errors).slice(0, 200));
  } catch (error) {
    console.warn('[whatsapp] could not tag', sent.order_name, String(error?.message || error).slice(0, 200));
  }
  await q('UPDATE wa_messages SET reply = ?, reply_at = NOW() WHERE id = ?', [reply, sent.id]);
  const text = fillTemplateText(action === 'C' ? draft.replyConfirm : draft.replyCancel, { order_number: sent.order_name || '' });
  await sendWaText({ ...accountView(acc), token: acc.method === 'demo' ? '' : openToken(acc.token_enc) }, m.from, text);
}

/** An Admin API client for the store (offline session), to tag orders. */
async function shopAdmin(shop) {
  const { unauthenticated } = await import('../shopify.server');
  return (await unauthenticated.admin(shop)).admin;
}

/** One webhook delivery from Meta (already signature-checked). Never throws. */
export async function handleWaWebhook(body, { getAdmin = shopAdmin } = {}) {
  if (body?.object !== 'whatsapp_business_account') return;
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const v = change?.value || {};
      try {
        if (change.field === 'message_template_status_update') await onTemplateStatus(v);
        else if (change.field === 'messages') {
          for (const s of v.statuses || []) await onStatus(s);
          for (const m of v.messages || []) if (m?.type === 'button') await onButton(v.metadata?.phone_number_id, m, getAdmin);
        }
      } catch (error) {
        console.error('[whatsapp] webhook change failed:', change?.field, String(error?.message || error).slice(0, 300));
      }
    }
  }
}
