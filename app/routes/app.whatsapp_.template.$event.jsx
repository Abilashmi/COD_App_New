/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
// /app/whatsapp/template/:event: write one WhatsApp message (template) and
// submit it to Meta. The live preview and the checks use the same helpers the
// server applies (app/utils/whatsapp.shared.js), so what passes here passes there.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFetcher, useLoaderData, useNavigate, useRouteError } from 'react-router';
import { boundary } from '@shopify/shopify-app-react-router/server';
import { useAppBridge } from '@shopify/app-bridge-react';
import {
  Page, Layout, Card, BlockStack, InlineStack, Text, TextField, Select, Button, Badge, Banner, List,
} from '@shopify/polaris';
import { authenticate } from '../shopify.server';
import { syncCodRuntime } from '../services/cod.server';
import { WaError, getWaAccount, getWaTemplate, saveWaDraft, submitWaTemplate } from '../services/whatsapp.server';
import {
  WA_EVENTS, WA_FIELDS, WA_LANGUAGES, WA_LIMITS, WA_REPLY_FIELDS, WA_STATUS_LABELS,
  checkWaTemplate, cleanDraft, fillTemplateText, formatWhatsAppSegments, sampleValues,
} from '../utils/whatsapp.shared.js';

export async function loader({ request, params }) {
  const { session } = await authenticate.admin(request);
  const eventKey = String(params.event || '');
  if (!WA_EVENTS[eventKey]) return { notFound: true };
  try {
    const [template, account] = await Promise.all([getWaTemplate(session.shop, eventKey), getWaAccount(session.shop)]);
    return { eventKey, template, connected: Boolean(account), demo: account?.method === 'demo', loadError: null };
  } catch (error) {
    console.error('[app.whatsapp.template] load failed:', String(error?.message || error).slice(0, 300));
    return { eventKey, template: null, connected: false, demo: false, loadError: 'This message could not be loaded. Check that MySQL (XAMPP) is running, then reload.' };
  }
}

export async function action({ request, params }) {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const eventKey = String(params.event || '');
  const form = await request.formData();
  const intent = String(form.get('intent') || '');
  let raw = {};
  try { raw = JSON.parse(String(form.get('draft') || '{}')); } catch { /* cleanDraft fills the gaps */ }
  try {
    if (intent === 'save') {
      await saveWaDraft(shop, eventKey, raw);
      return { ok: true, message: 'Draft saved. Nothing sent to Meta yet.' };
    }
    if (intent === 'submit') {
      const t = await submitWaTemplate(shop, eventKey, raw);
      await syncCodRuntime(shop).catch(() => {});
      const message = t.status === 'APPROVED'
        ? 'Approved. Turn it on from the WhatsApp page.'
        : 'Submitted to Meta. Approval usually takes a few minutes, sometimes up to a day.';
      return { ok: true, message, template: t };
    }
    return { ok: false, error: 'Unknown action.' };
  } catch (error) {
    if (error instanceof WaError) return { ok: false, error: error.message };
    console.error('[app.whatsapp.template] action failed:', intent, String(error?.message || error).slice(0, 300));
    return { ok: false, error: 'That did not work. Please try again.' };
  }
}

function statusTone(status) {
  if (status === 'APPROVED') return 'success';
  if (status === 'PENDING' || status === 'IN_APPEAL') return 'attention';
  if (['REJECTED', 'PAUSED', 'DISABLED', 'FLAGGED'].includes(status)) return 'critical';
  return undefined;
}

/** WhatsApp's *bold* / _italic_ / ~strike~ as React nodes (text only, never HTML). */
function Formatted({ text }) {
  return formatWhatsAppSegments(text).map((seg, i) => {
    if (seg.style === 'bold') return <strong key={i}>{seg.text}</strong>;
    if (seg.style === 'italic') return <em key={i}>{seg.text}</em>;
    if (seg.style === 'strike') return <s key={i}>{seg.text}</s>;
    return <span key={i}>{seg.text}</span>;
  });
}

const bubble = {
  background: '#fff', borderRadius: '0 8px 8px 8px', padding: '6px 8px 4px', boxShadow: '0 1px 0.5px rgba(11,20,26,.13)',
  fontSize: 14, lineHeight: '19px', color: '#111b21', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
};

/** How the message looks on the customer's phone, with the sample values filled in. */
function Preview({ draft, storeName }) {
  const values = sampleValues();
  const fill = (t) => fillTemplateText(t, values);
  return (
    <div style={{ background: '#efeae2', borderRadius: 12, padding: 12, fontFamily: '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif' }}>
      <div style={{ textAlign: 'center', fontSize: 12, color: '#54656f', marginBottom: 8 }}>{storeName}</div>
      <div style={{ maxWidth: 300 }}>
        <div style={bubble}>
          {draft.header ? <div style={{ fontWeight: 700, marginBottom: 4 }}>{fill(draft.header)}</div> : null}
          <div><Formatted text={fill(draft.body) || ' '} /></div>
          {draft.footer ? <div style={{ fontSize: 13, color: '#667781', marginTop: 4 }}>{draft.footer}</div> : null}
          <div style={{ fontSize: 11, color: '#667781', textAlign: 'right', marginTop: 2 }}>10:42</div>
        </div>
        {draft.buttons.map((label, i) => (
          <div key={i} style={{ ...bubble, borderRadius: 8, marginTop: 2, textAlign: 'center', color: '#027eb5', fontWeight: 500, padding: '9px 8px' }}>
            {`↩ ${label || ' '}`}
          </div>
        ))}
        {draft.buttons.length && draft.replyConfirm ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
              <div style={{ ...bubble, background: '#d9fdd3', borderRadius: '8px 0 8px 8px' }}>{draft.buttons[0]}</div>
            </div>
            <div style={{ ...bubble, marginTop: 6 }}>
              <Formatted text={fill(draft.replyConfirm)} />
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** Inserts {{field}} at the cursor of the header or message box. */
function insertAtCursor(id, current, token) {
  const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
  if (!el || typeof el.selectionStart !== 'number') return { text: `${current}${token}`, caret: current.length + token.length };
  const start = el.selectionStart;
  const end = el.selectionEnd ?? start;
  return { text: current.slice(0, start) + token + current.slice(end), caret: start + token.length };
}

function Builder({ eventKey, template, connected, demo }) {
  const event = WA_EVENTS[eventKey];
  const shopify = useAppBridge();
  const navigate = useNavigate();
  const fetcher = useFetcher();
  const [draft, setDraft] = useState(() => cleanDraft(eventKey, template?.draft || event.starter));
  const [saved, setSaved] = useState(() => JSON.stringify(cleanDraft(eventKey, template?.draft || event.starter)));
  const [target, setTarget] = useState('wa-body');
  const [status, setStatus] = useState(template);
  const sent = useRef('');
  const dirty = JSON.stringify(draft) !== saved;
  const { errors, warnings } = useMemo(() => checkWaTemplate(eventKey, draft), [eventKey, draft]);
  const busy = fetcher.state !== 'idle';
  const running = busy ? fetcher.formData?.get('intent') : null;

  useEffect(() => {
    const data = fetcher.data;
    if (fetcher.state !== 'idle' || !data) return;
    if (data.ok) {
      shopify.toast.show(data.message);
      setSaved(sent.current);
      if (data.template) setStatus(data.template);
    } else {
      shopify.toast.show(data.error, { isError: true });
    }
    // Only when a request finishes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.state, fetcher.data]);

  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const setButton = (i) => (value) => setDraft((d) => ({ ...d, buttons: d.buttons.map((b, j) => (j === i ? value : b)) }));
  const send = (intent) => {
    sent.current = JSON.stringify(draft);
    fetcher.submit({ intent, draft: sent.current }, { method: 'post' });
  };

  const addField = (name) => {
    const key = target === 'wa-header' ? 'header' : 'body';
    const { text, caret } = insertAtCursor(target, draft[key], `{{${name}}}`);
    setDraft((d) => ({ ...d, [key]: text }));
    requestAnimationFrame(() => {
      const el = document.getElementById(target);
      if (el) { el.focus(); el.setSelectionRange(caret, caret); }
    });
  };

  const st = status?.status || 'DRAFT';
  const submitLabel = status?.live ? 'Submit new version to Meta' : 'Submit to Meta';
  const blockedWhy = !connected ? 'Connect your WhatsApp number first.' : errors.length ? 'Fix the problems above first.' : '';

  return (
    <Page
      backAction={{ content: 'WhatsApp', onAction: () => navigate('/app/whatsapp') }}
      title={event.label}
      subtitle={event.when}
      titleMetadata={<Badge tone={statusTone(st)}>{WA_STATUS_LABELS[st] || st}</Badge>}
      primaryAction={{ content: submitLabel, onAction: () => send('submit'), loading: running === 'submit', disabled: Boolean(blockedWhy) || busy }}
      secondaryActions={[{ content: 'Save draft', onAction: () => send('save'), loading: running === 'save', disabled: !dirty || busy }]}
    >
      <BlockStack gap="400">
        {st === 'REJECTED' ? (
          <Banner tone="critical" title="Meta rejected this message">
            {status?.rejectedReason ? `Reason: ${status.rejectedReason}. ` : ''}Change the text and submit again. Common causes: an offer in a Utility message, a field at the very start or end, or too many fields for the text.
          </Banner>
        ) : null}
        {st === 'PENDING' ? (
          <Banner tone="info">
            {status?.newerPending ? 'Meta is reviewing your new version. The approved version keeps sending until then.' : 'Meta is reviewing this message. Use "Check status with Meta" on the WhatsApp page to update it.'}
          </Banner>
        ) : null}
        {['PAUSED', 'DISABLED', 'FLAGGED'].includes(st) ? (
          <Banner tone="warning">Meta has limited this message, usually after customers blocked or reported it. Make it clearer and more useful, then submit a new version.</Banner>
        ) : null}
        {!connected ? <Banner tone="info">You can write and save this now. Connect your WhatsApp number to submit it to Meta.</Banner> : null}
        {demo ? <Banner tone="info">Demo number: submitting approves at once and nothing goes to Meta.</Banner> : null}

        <Layout>
          <Layout.Section>
            <Card>
              <BlockStack gap="400">
                <InlineStack gap="400" wrap>
                  <div style={{ minWidth: 220 }}>
                    <Select label="Language" options={WA_LANGUAGES.map(([value, label]) => ({ value, label }))} value={draft.language} onChange={set('language')}
                      helpText="Write the text in this language. Meta checks it." />
                  </div>
                  <BlockStack gap="100">
                    <Text as="span" tone="subdued">Category</Text>
                    <Text as="span">Utility (about an order the customer placed)</Text>
                  </BlockStack>
                </InlineStack>

                <TextField id="wa-header" label="Header (optional)" value={draft.header} onChange={set('header')} onFocus={() => setTarget('wa-header')}
                  autoComplete="off" maxLength={WA_LIMITS.header} showCharacterCount helpText="Bold first line. One field at most." />

                <BlockStack gap="200">
                  <TextField id="wa-body" label="Message" value={draft.body} onChange={set('body')} onFocus={() => setTarget('wa-body')}
                    autoComplete="off" multiline={8} maxLength={WA_LIMITS.body} showCharacterCount
                    helpText="*bold*, _italic_ and ~strike~ work as in WhatsApp. Fields are filled in for each order." />
                  <BlockStack gap="100">
                    <Text as="span" variant="bodySm" tone="subdued">{`Add a field to the ${target === 'wa-header' ? 'header' : 'message'} at the cursor:`}</Text>
                    <InlineStack gap="200" wrap>
                      {event.fields.map((name) => (
                        <Button key={name} size="slim" onClick={() => addField(name)}>{WA_FIELDS[name].label}</Button>
                      ))}
                    </InlineStack>
                  </BlockStack>
                </BlockStack>

                <TextField label="Footer (optional)" value={draft.footer} onChange={set('footer')} autoComplete="off"
                  maxLength={WA_LIMITS.footer} showCharacterCount helpText="Small grey line. No fields." />

                {event.buttons === 'confirm' ? (
                  <BlockStack gap="300">
                    <Text as="h3" variant="headingSm">Reply buttons</Text>
                    <InlineStack gap="300" wrap>
                      <div style={{ minWidth: 200 }}>
                        <TextField label="Confirm button" value={draft.buttons[0] || ''} onChange={setButton(0)} autoComplete="off" maxLength={WA_LIMITS.button} showCharacterCount />
                      </div>
                      <div style={{ minWidth: 200 }}>
                        <TextField label="Cancel button" value={draft.buttons[1] || ''} onChange={setButton(1)} autoComplete="off" maxLength={WA_LIMITS.button} showCharacterCount />
                      </div>
                    </InlineStack>
                    <Text as="p" variant="bodySm" tone="subdued">A tap tags the Shopify order cod-confirmed or cod-cancel-request, and BRIX answers with the text below from your number.</Text>
                    <TextField label="Answer to Confirm" value={draft.replyConfirm} onChange={set('replyConfirm')} autoComplete="off" multiline={2}
                      maxLength={WA_LIMITS.reply} helpText={`Optional. Only ${WA_REPLY_FIELDS.map((f) => `{{${f}}}`).join(', ')} can be used here.`} />
                    <TextField label="Answer to Cancel" value={draft.replyCancel} onChange={set('replyCancel')} autoComplete="off" multiline={2}
                      maxLength={WA_LIMITS.reply} />
                  </BlockStack>
                ) : null}

                <InlineStack>
                  <Button variant="plain" onClick={() => setDraft(cleanDraft(eventKey, event.starter))}>Reset to BRIX&apos;s suggested text</Button>
                </InlineStack>
              </BlockStack>
            </Card>
          </Layout.Section>

          <Layout.Section variant="oneThird">
            <BlockStack gap="400">
              <Card>
                <BlockStack gap="300">
                  <Text as="h2" variant="headingMd">Preview</Text>
                  <Preview draft={draft} storeName={WA_FIELDS.store_name.sample} />
                  <Text as="p" variant="bodySm" tone="subdued">With sample values. Meta sees these samples when it reviews the message.</Text>
                </BlockStack>
              </Card>
              <Card>
                <BlockStack gap="200">
                  <Text as="h2" variant="headingMd">Before you submit</Text>
                  {!errors.length && !warnings.length ? <Text as="p" tone="success">Looks good for Meta&apos;s review.</Text> : null}
                  {errors.length ? (
                    <Banner tone="critical" title="Fix these to submit">
                      <List>{errors.map((e) => <List.Item key={e}>{e}</List.Item>)}</List>
                    </Banner>
                  ) : null}
                  {warnings.length ? (
                    <Banner tone="warning" title="Meta may reject this">
                      <List>{warnings.map((w) => <List.Item key={w}>{w}</List.Item>)}</List>
                    </Banner>
                  ) : null}
                  {blockedWhy && !errors.length ? <Text as="p" tone="subdued">{blockedWhy}</Text> : null}
                  {status?.liveName ? <Text as="p" variant="bodySm" tone="subdued">{`Sending now: ${status.liveName}`}</Text> : null}
                </BlockStack>
              </Card>
            </BlockStack>
          </Layout.Section>
        </Layout>
      </BlockStack>
    </Page>
  );
}

export default function WhatsAppTemplatePage() {
  const data = useLoaderData();
  const navigate = useNavigate();
  if (data.notFound || data.loadError) {
    return (
      <Page backAction={{ content: 'WhatsApp', onAction: () => navigate('/app/whatsapp') }} title="WhatsApp message">
        <Banner tone={data.loadError ? 'critical' : 'warning'}>{data.loadError || 'There is no such WhatsApp message.'}</Banner>
      </Page>
    );
  }
  // Keyed so switching between messages starts from that message's draft.
  return <Builder key={data.eventKey} {...data} />;
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
