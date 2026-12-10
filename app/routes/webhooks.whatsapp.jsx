import { handleWaWebhook, waSignatureValid, waWebhookChallenge } from '../services/whatsapp.server';

/**
 * Meta's WhatsApp webhook (set in the Meta app: WhatsApp → Configuration →
 * Webhook, callback <app url>/webhooks/whatsapp, fields: messages and
 * message_template_status_update).
 *
 *   GET  verification: echoes hub.challenge when hub.verify_token = WA_VERIFY_TOKEN.
 *   POST deliveries, signed with the Meta app secret (X-Hub-Signature-256):
 *        message statuses, Confirm / Cancel taps, template review results
 *        (app/services/whatsapp.server.js handleWaWebhook).
 */
export async function loader({ request }) {
  const challenge = waWebhookChallenge(new URL(request.url));
  if (challenge === null) return new Response('Forbidden', { status: 403 });
  return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
}

export async function action({ request }) {
  if (request.method !== 'POST') return new Response('POST only', { status: 405 });
  const raw = await request.text();
  if (raw.length > 512 * 1024) return new Response('Too large', { status: 413 });
  if (!waSignatureValid(raw, request.headers.get('x-hub-signature-256'))) {
    return new Response('Bad signature', { status: 401 });
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response('Bad JSON', { status: 400 });
  }
  await handleWaWebhook(body);
  // 200 even when one change failed (logged): Meta would otherwise resend the whole batch.
  return new Response('OK', { status: 200 });
}
