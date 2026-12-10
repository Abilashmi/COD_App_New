/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
// /app/whatsapp: WhatsApp for BRIX COD (new in this app).
// The store's own number (connect, the order messages it sends, a test send),
// the OTP codes BRIX sends from its own number, this month's usage and the
// latest messages. Server side: app/services/whatsapp.server.js.
import { useEffect, useState } from 'react';
import { useFetcher, useLoaderData, useNavigate, useRouteError } from 'react-router';
import { boundary } from '@shopify/shopify-app-react-router/server';
import { useAppBridge } from '@shopify/app-bridge-react';
import {
  Page, Layout, Card, BlockStack, InlineStack, Text, TextField, Select, Button, Badge, Banner, Checkbox, Box, Divider,
} from '@shopify/polaris';
import { authenticate } from '../shopify.server';
import { syncCodRuntime } from '../services/cod.server';
import {
  WaError, connectWaDemo, connectWaManual, disconnectWa, getWaAccount, listWaTemplates, recentWaMessages, refreshWaTemplates,
  sendWaTest, setWaEventEnabled, waConfirmStats, waDemoAllowed, waOtpStatus, waSendMode, waUsageThisMonth,
} from '../services/whatsapp.server';
import { WA_EVENTS, WA_STATUS_LABELS } from '../utils/whatsapp.shared.js';

export async function loader({ request }) {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const base = { otp: waOtpStatus(), mode: waSendMode(), demoAllowed: waDemoAllowed() };
  try {
    const [account, templates, usage, confirms, messages] = await Promise.all([
      getWaAccount(shop), listWaTemplates(shop), waUsageThisMonth(shop), waConfirmStats(shop), recentWaMessages(shop, 30),
    ]);
    return { ...base, account, templates, usage, confirms, messages, loadError: null };
  } catch (error) {
    console.error('[app.whatsapp] load failed:', String(error?.message || error).slice(0, 300));
    return { ...base, account: null, templates: [], usage: null, confirms: null, messages: [], loadError: 'WhatsApp could not be loaded. Check that MySQL (XAMPP) is running, then reload.' };
  }
}

// The storefront popup learns from the stored runtime facts whether to offer the WhatsApp tick.
async function refreshStorefront(shop) {
  await syncCodRuntime(shop).catch((error) => console.warn('[app.whatsapp] storefront facts not refreshed:', error?.message));
}

export async function action({ request }) {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const form = await request.formData();
  const intent = String(form.get('intent') || '');
  try {
    if (intent === 'connect') {
      await connectWaManual(shop, { wabaId: form.get('wabaId'), phoneNumberId: form.get('phoneNumberId'), token: form.get('token') });
      await refreshStorefront(shop);
      return { ok: true, message: 'WhatsApp number connected.' };
    }
    if (intent === 'demo') {
      await connectWaDemo(shop);
      await refreshStorefront(shop);
      return { ok: true, message: 'Demo number connected. Nothing goes to Meta.' };
    }
    if (intent === 'disconnect') {
      await disconnectWa(shop);
      await refreshStorefront(shop);
      return { ok: true, message: 'WhatsApp number disconnected.' };
    }
    if (intent === 'toggle') {
      const eventKey = String(form.get('eventKey') || '');
      const on = form.get('enabled') === '1';
      await setWaEventEnabled(shop, eventKey, on);
      await refreshStorefront(shop);
      return { ok: true, message: `${WA_EVENTS[eventKey]?.label || 'Message'} turned ${on ? 'on' : 'off'}.` };
    }
    if (intent === 'refresh') {
      await refreshWaTemplates(shop);
      await refreshStorefront(shop);
      return { ok: true, message: 'Template status updated from Meta.' };
    }
    if (intent === 'test') {
      const result = await sendWaTest(shop, String(form.get('eventKey') || ''), String(form.get('phone') || ''));
      const text = {
        accepted: 'Test message sent. Check WhatsApp on that phone.',
        logged: 'Test message printed in the server log (test mode, not sent).',
      }[result.status];
      if (text) return { ok: true, message: text };
      const why = {
        not_connected: 'Connect your WhatsApp number first.', not_approved: 'This message needs Meta\'s approval first.',
        paused: 'Meta has paused this template.', no_phone: 'Enter a 10-digit Indian mobile number.',
      }[result.reason] || 'Meta did not accept the test message. See Recent messages below.';
      return { ok: false, error: why };
    }
    return { ok: false, error: 'Unknown action.' };
  } catch (error) {
    if (error instanceof WaError) return { ok: false, error: error.message };
    console.error('[app.whatsapp] action failed:', intent, String(error?.message || error).slice(0, 300));
    return { ok: false, error: 'That did not work. Please try again.' };
  }
}

const rupees = (paise) => `₹${((Number(paise) || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function statusTone(status) {
  if (status === 'APPROVED') return 'success';
  if (status === 'PENDING' || status === 'IN_APPEAL') return 'attention';
  if (['REJECTED', 'PAUSED', 'DISABLED', 'FLAGGED'].includes(status)) return 'critical';
  return undefined;
}

const MESSAGE_STATUS = {
  logged: ['Logged, not sent', 'info'], accepted: ['Sent to Meta', undefined], sent: ['Sent', undefined],
  delivered: ['Delivered', 'success'], read: ['Read', 'success'], failed: ['Failed', 'critical'],
};

function eventName(key) {
  if (key === 'otp') return 'OTP code';
  const [base, test] = String(key).split(':');
  return `${WA_EVENTS[base]?.label || base}${test ? ' (test)' : ''}`;
}

// Shows the action's message (or error) once each time this fetcher finishes.
function useResultToast(fetcher) {
  const shopify = useAppBridge();
  const { state, data } = fetcher;
  useEffect(() => {
    if (state !== 'idle' || !data) return;
    if (data.ok && data.message) shopify.toast.show(data.message);
    else if (!data.ok && data.error) shopify.toast.show(data.error, { isError: true });
  }, [state, data, shopify]);
}

function ConnectCard({ account, demoAllowed }) {
  const fetcher = useFetcher();
  useResultToast(fetcher);
  const busy = fetcher.state !== 'idle';
  const [wabaId, setWabaId] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [token, setToken] = useState('');
  const submit = (data) => fetcher.submit(data, { method: 'post' });

  if (account) {
    return (
      <Card>
        <BlockStack gap="300">
          <InlineStack align="space-between" blockAlign="center" gap="200">
            <Text as="h2" variant="headingMd">Your WhatsApp number</Text>
            <Badge tone={account.method === 'demo' ? 'info' : 'success'}>{account.method === 'demo' ? 'Demo, no Meta' : 'Connected'}</Badge>
          </InlineStack>
          <BlockStack gap="100">
            <Text as="p" variant="headingLg">{account.displayPhone || 'Number connected'}</Text>
            <Text as="p" tone="subdued">{`Shown to customers as ${account.verifiedName || 'your business name'}`}</Text>
            {account.qualityRating ? <Text as="p" tone="subdued">{`Meta quality rating: ${account.qualityRating.toLowerCase()}`}</Text> : null}
          </BlockStack>
          {!account.subscribed ? (
            <Banner tone="warning">BRIX could not subscribe to this account&apos;s webhooks, so replies and delivery updates won&apos;t arrive. Check that the token has whatsapp_business_management permission, then connect again.</Banner>
          ) : null}
          <InlineStack>
            <Button tone="critical" variant="plain" loading={busy} onClick={() => submit({ intent: 'disconnect' })}>Disconnect</Button>
          </InlineStack>
        </BlockStack>
      </Card>
    );
  }

  return (
    <Card>
      <BlockStack gap="400">
        <BlockStack gap="100">
          <Text as="h2" variant="headingMd">Connect your WhatsApp Business number</Text>
          <Text as="p" tone="subdued">Order messages go from your own number, under your business name. Copy these from Meta: WhatsApp Manager → API setup, or your Meta app&apos;s WhatsApp → API Setup page.</Text>
        </BlockStack>
        <TextField label="WhatsApp Business account ID" value={wabaId} onChange={setWabaId} autoComplete="off" inputMode="numeric" />
        <TextField label="Phone number ID" value={phoneNumberId} onChange={setPhoneNumberId} autoComplete="off" inputMode="numeric" helpText="The ID Meta gives the number, not the phone number itself." />
        <TextField label="Permanent access token" type="password" value={token} onChange={setToken} autoComplete="off" helpText="A system user token with whatsapp_business_messaging and whatsapp_business_management. Stored encrypted." />
        <InlineStack gap="300" blockAlign="center">
          <Button variant="primary" loading={busy && fetcher.formData?.get('intent') === 'connect'} disabled={!wabaId || !phoneNumberId || !token}
            onClick={() => submit({ intent: 'connect', wabaId, phoneNumberId, token })}>Connect</Button>
          {demoAllowed ? (
            <Button loading={busy && fetcher.formData?.get('intent') === 'demo'} onClick={() => submit({ intent: 'demo' })}>Try a demo number (no Meta)</Button>
          ) : null}
        </InlineStack>
        <Text as="p" variant="bodySm" tone="subdued">One-click connect (Meta Embedded Signup) comes once BRIX finishes Meta business verification.</Text>
      </BlockStack>
    </Card>
  );
}

function TemplateRow({ t, connected }) {
  const fetcher = useFetcher();
  const navigate = useNavigate();
  useResultToast(fetcher);
  const pending = fetcher.state !== 'idle' ? fetcher.formData?.get('enabled') === '1' : null;
  const on = pending ?? t.enabled;
  return (
    <Box paddingBlock="300">
      <InlineStack align="space-between" blockAlign="start" gap="400" wrap={false}>
        <BlockStack gap="100">
          <InlineStack gap="200" blockAlign="center">
            <Text as="h3" variant="headingSm">{t.label}</Text>
            <Badge tone={statusTone(t.status)}>{WA_STATUS_LABELS[t.status] || t.status}</Badge>
            {t.newerPending ? <Badge tone="info">Approved version still sending</Badge> : null}
          </InlineStack>
          <Text as="p" tone="subdued">{t.when}</Text>
          {t.status === 'REJECTED' && t.rejectedReason ? <Text as="p" tone="critical">{`Meta's reason: ${t.rejectedReason}`}</Text> : null}
        </BlockStack>
        <InlineStack gap="300" blockAlign="center" wrap={false}>
          <Checkbox label="On" checked={on} disabled={!connected || !t.live || fetcher.state !== 'idle'}
            onChange={(v) => fetcher.submit({ intent: 'toggle', eventKey: t.eventKey, enabled: v ? '1' : '0' }, { method: 'post' })} />
          <Button onClick={() => navigate(`/app/whatsapp/template/${t.eventKey}`)}>Edit</Button>
        </InlineStack>
      </InlineStack>
    </Box>
  );
}

function TestSend({ templates }) {
  const fetcher = useFetcher();
  useResultToast(fetcher);
  const approved = templates.filter((t) => t.live);
  const [eventKey, setEventKey] = useState(approved[0]?.eventKey || '');
  const [phone, setPhone] = useState('');
  if (!approved.length) return null;
  return (
    <BlockStack gap="200">
      <Text as="h3" variant="headingSm">Send a test to your phone</Text>
      <InlineStack gap="300" blockAlign="end" wrap>
        <div style={{ minWidth: 200 }}>
          <Select label="Message" options={approved.map((t) => ({ label: t.label, value: t.eventKey }))} value={eventKey} onChange={setEventKey} />
        </div>
        <div style={{ minWidth: 180 }}>
          <TextField label="Mobile number" prefix="+91" value={phone} onChange={setPhone} autoComplete="off" inputMode="tel" />
        </div>
        <Button loading={fetcher.state !== 'idle'} disabled={!phone} onClick={() => fetcher.submit({ intent: 'test', eventKey, phone }, { method: 'post' })}>Send test</Button>
      </InlineStack>
      <Text as="p" variant="bodySm" tone="subdued">Uses sample values (Priya, order #1042). Tests are not counted on your bill.</Text>
    </BlockStack>
  );
}

function MessagesCard({ templates, connected }) {
  const fetcher = useFetcher();
  useResultToast(fetcher);
  return (
    <Card>
      <BlockStack gap="200">
        <InlineStack align="space-between" blockAlign="center">
          <Text as="h2" variant="headingMd">Messages to customers</Text>
          {connected ? <Button variant="plain" loading={fetcher.state !== 'idle'} onClick={() => fetcher.submit({ intent: 'refresh' }, { method: 'post' })}>Check status with Meta</Button> : null}
        </InlineStack>
        <Text as="p" tone="subdued">Write each message, submit it to Meta, and switch it on once approved. Customers get them only if they tick &ldquo;Send order updates on WhatsApp&rdquo; in the COD popup.</Text>
        {!connected ? <Banner tone="info">Connect your number first. You can write the messages now and submit them after.</Banner> : null}
        <div>
          {templates.map((t, i) => (
            <div key={t.eventKey}>
              {i > 0 ? <Divider /> : null}
              <TemplateRow t={t} connected={connected} />
            </div>
          ))}
        </div>
        {connected ? <><Divider /><Box paddingBlockStart="200"><TestSend templates={templates} /></Box></> : null}
      </BlockStack>
    </Card>
  );
}

function RecentCard({ messages }) {
  return (
    <Card>
      <BlockStack gap="200">
        <Text as="h2" variant="headingMd">Recent messages</Text>
        {!messages.length ? <Text as="p" tone="subdued">No WhatsApp messages yet.</Text> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: '#616161' }}>
                  {['When', 'Message', 'Order', 'To', 'Status', 'Reply'].map((h) => <th key={h} style={{ padding: '6px 8px', borderBottom: '1px solid #e3e3e3', fontWeight: 600 }}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {messages.map((m) => {
                  const [label, tone] = MESSAGE_STATUS[m.status] || [m.status, undefined];
                  return (
                    <tr key={m.id}>
                      <td style={{ padding: '8px', borderBottom: '1px solid #f1f1f1', whiteSpace: 'nowrap' }}>{String(m.at || '').slice(0, 16)}</td>
                      <td style={{ padding: '8px', borderBottom: '1px solid #f1f1f1' }}>{eventName(m.eventKey)}<br /><span style={{ color: '#8a8a8a' }}>{m.sender === 'brix' ? 'BRIX number' : 'Your number'}</span></td>
                      <td style={{ padding: '8px', borderBottom: '1px solid #f1f1f1', whiteSpace: 'nowrap' }}>{m.orderName || '—'}</td>
                      <td style={{ padding: '8px', borderBottom: '1px solid #f1f1f1', whiteSpace: 'nowrap' }}>{m.phone}</td>
                      <td style={{ padding: '8px', borderBottom: '1px solid #f1f1f1' }}>
                        <Badge tone={tone}>{label}</Badge>
                        {m.errorText ? <div style={{ color: '#8e1f0b', marginTop: 4 }}>{`${m.errorCode ? `${m.errorCode}: ` : ''}${m.errorText}`}</div> : null}
                      </td>
                      <td style={{ padding: '8px', borderBottom: '1px solid #f1f1f1' }}>
                        {m.reply === 'confirmed' ? <Badge tone="success">Confirmed</Badge> : m.reply === 'cancelled' ? <Badge tone="critical">Cancel asked</Badge> : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </BlockStack>
    </Card>
  );
}

function OtpCard({ otp, usage }) {
  return (
    <Card>
      <BlockStack gap="200">
        <InlineStack align="space-between" blockAlign="center">
          <Text as="h2" variant="headingMd">OTP codes</Text>
          <Badge tone={otp.configured ? 'success' : undefined}>{otp.configured ? 'On WhatsApp' : 'SMS only'}</Badge>
        </InlineStack>
        <Text as="p">BRIX sends the COD popup&apos;s OTP from its own WhatsApp number. Nothing to set up. If WhatsApp fails, or the shopper asks, the code goes by SMS.</Text>
        {!otp.fromBrixNumber ? <Text as="p" tone="subdued">{otp.configured ? 'Test mode: codes are printed in the server log.' : 'BRIX\'s WhatsApp number is not set up on this server yet, so codes go by SMS.'}</Text> : null}
        <Text as="p" tone="subdued">{`${rupees(otp.pricePaise)} per WhatsApp OTP, added to your monthly bill.`}</Text>
        {usage ? <Text as="p">{`This month: ${usage.otpSent} sent${usage.otpLogged ? `, ${usage.otpLogged} logged in test mode` : ''}${usage.otpFailed ? `, ${usage.otpFailed} failed` : ''}`}</Text> : null}
      </BlockStack>
    </Card>
  );
}

function MonthCard({ usage, confirms }) {
  if (!usage || !confirms) return null;
  return (
    <Card>
      <BlockStack gap="200">
        <Text as="h2" variant="headingMd">This month</Text>
        <Text as="h3" variant="headingSm">COD order confirmations</Text>
        <InlineStack gap="400">
          <BlockStack gap="050"><Text as="p" variant="headingLg">{confirms.confirmed}</Text><Text as="p" tone="subdued">Confirmed</Text></BlockStack>
          <BlockStack gap="050"><Text as="p" variant="headingLg">{confirms.cancelled}</Text><Text as="p" tone="subdued">Cancel asked</Text></BlockStack>
          <BlockStack gap="050"><Text as="p" variant="headingLg">{confirms.waiting}</Text><Text as="p" tone="subdued">No reply yet</Text></BlockStack>
        </InlineStack>
        <Text as="p" variant="bodySm" tone="subdued">Replies tag the Shopify order cod-confirmed or cod-cancel-request. Call the ones with no reply before shipping.</Text>
        <Divider />
        <Text as="p">{`Messages from your number: ${usage.storeSent} sent${usage.storeLogged ? `, ${usage.storeLogged} logged in test mode` : ''}${usage.storeFailed ? `, ${usage.storeFailed} failed` : ''}`}</Text>
        <Text as="p" tone="subdued">Meta bills your WhatsApp account for messages from your number.</Text>
        <Text as="p">{`BRIX charges this month: ${rupees(usage.billablePaise)}`}</Text>
        <Text as="p" variant="bodySm" tone="subdued">Test mode: shown here, not charged. Real charges come with Shopify billing.</Text>
      </BlockStack>
    </Card>
  );
}

export default function WhatsAppPage() {
  const data = useLoaderData();

  return (
    <Page title="WhatsApp" subtitle="Order messages from your own number, OTP codes from BRIX's">
      <BlockStack gap="400">
        {data.loadError ? <Banner tone="critical">{data.loadError}</Banner> : null}
        {data.mode === 'log' ? (
          <Banner tone="info" title="Test mode">Messages are printed in the <code>npm run dev</code> log, not sent to customers. Set WA_SEND_MODE=live to send through Meta.</Banner>
        ) : null}
        <Layout>
          <Layout.Section>
            <BlockStack gap="400">
              <ConnectCard account={data.account} demoAllowed={data.demoAllowed} />
              <MessagesCard templates={data.templates} connected={Boolean(data.account)} />
              <RecentCard messages={data.messages} />
            </BlockStack>
          </Layout.Section>
          <Layout.Section variant="oneThird">
            <BlockStack gap="400">
              <OtpCard otp={data.otp} usage={data.usage} />
              <MonthCard usage={data.usage} confirms={data.confirms} />
            </BlockStack>
          </Layout.Section>
        </Layout>
      </BlockStack>
    </Page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
