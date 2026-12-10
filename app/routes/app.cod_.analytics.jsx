/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
// /app/cod/analytics: COD analytics for the standalone BRIX COD app (new; not part of BRIX Convert).
// Data: app/services/cod-analytics.server.js (this app's own database + the store's Shopify orders).
import { useLoaderData, useNavigation, useRouteError, useSearchParams } from 'react-router';
import { boundary } from '@shopify/shopify-app-react-router/server';
import { Page, Card, BlockStack, InlineStack, InlineGrid, Text, Banner, Icon, DataTable, Box } from '@shopify/polaris';
import { OrderIcon, CashRupeeIcon, ReceiptIcon, PhoneIcon } from '@shopify/polaris-icons';
import { authenticate } from '../shopify.server';
import { getCodSettings, getShopTimezone, otpAvailableForShop } from '../services/cod.server';
import { loadCodAnalytics } from '../services/cod-analytics.server';
import { getShopCurrency } from '../utils/currency.server';
import { formatMoney } from '../utils/currency.shared';
import { resolveCodRange } from '../utils/cod-dates.shared';
import CodOrdersChart from '../components/cod/CodOrdersChart';
import CodDateRange from '../components/cod/CodDateRange';
import { COD_ADMIN_CSS } from '../components/cod/codAdminStyles';

export async function loader({ request }) {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const [currency, timeZone] = await Promise.all([getShopCurrency(admin, shop), getShopTimezone(admin, shop)]);
  const params = new URL(request.url).searchParams;
  const range = resolveCodRange({ range: params.get('range'), from: params.get('from'), to: params.get('to') }, { timeZone });
  let data = null;
  let loadError = null;
  try {
    const settings = await getCodSettings(shop).catch(() => null);
    const otpOn = Boolean(settings?.requireOtp) && await otpAvailableForShop(shop).catch(() => false);
    data = await loadCodAnalytics(admin, shop, range, { otpOn });
  } catch (error) {
    console.error('[app.cod.analytics] load failed:', String(error?.message || error).slice(0, 300));
    loadError = 'COD analytics could not be loaded. Check that MySQL (XAMPP) is running, then reload.';
  }
  return { range, timeZone, currencyCode: currency.code, data, loadError };
}

// Thin one-hue meters (reference palette blue on its own lighter step); figures are printed, so the list is its own table.
const ANALYTICS_CSS = `
.an-meters{display:flex;flex-direction:column;gap:12px}
.an-meter-h{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.an-meter-h > :first-child{min-width:0;overflow-wrap:anywhere}
.an-track{height:8px;border-radius:4px;background:#cce3fd;margin-top:6px}
.an-fill{height:8px;border-radius:4px;background:#257de0}
.an-group + .an-group{margin-top:16px}
`;

const roundPct = (v) => (v === null || v === undefined ? null : Math.round(v));

function Change({ value, label }) {
  if (value === null || value === undefined) return <Text as="p" variant="bodySm" tone="subdued">{`No ${label} to compare`}</Text>;
  const r = Math.round(value);
  if (r === 0) return <Text as="p" variant="bodySm" tone="subdued">{`Same as the ${label}`}</Text>;
  return (
    <Text as="p" variant="bodySm" tone={r > 0 ? 'success' : 'critical'}>
      {`${r > 0 ? '↑' : '↓'} ${Math.abs(r)}% vs the ${label}`}
    </Text>
  );
}

function Kpi({ label, value, icon, tint, ink, children }) {
  return (
    <div className="cod-kpi">
      <div className="cod-kpi-h"><span className="cod-kpi-ic" style={{ background: tint, color: ink }}><Icon source={icon} /></span><Text as="span" variant="bodySm" tone="subdued">{label}</Text></div>
      <div className="cod-kpi-v">{value}</div>
      {children}
    </div>
  );
}

/** name + figure, then a bar for `n` out of `whole` (a share or a step of the funnel). */
function Meters({ rows, whole, figure }) {
  return (
    <div className="an-meters" role="list">
      {rows.map((r) => {
        const share = whole > 0 ? Math.min(1, r.n / whole) : 0;
        const text = figure ? figure(r, share) : `${r.n} · ${Math.round(share * 100)}%`;
        return (
          <div key={r.key} role="listitem" aria-label={`${r.label}: ${text}`}>
            <div className="an-meter-h">
              <Text as="span" variant="bodySm">{r.label}</Text>
              <Text as="span" variant="bodySm" fontWeight="semibold" numeric>{text}</Text>
            </div>
            <div className="an-track" aria-hidden="true">{share > 0 && <div className="an-fill" style={{ width: `${share * 100}%` }} />}</div>
          </div>
        );
      })}
    </div>
  );
}

function CardTitle({ title, sub }) {
  return (
    <BlockStack gap="050">
      <Text as="h3" variant="headingSm">{title}</Text>
      {sub ? <Text as="p" variant="bodySm" tone="subdued">{sub}</Text> : null}
    </BlockStack>
  );
}

export default function CodAnalytics() {
  const { range, timeZone, currencyCode, data, loadError } = useLoaderData();
  const navigation = useNavigation();
  const [, setSearchParams] = useSearchParams();
  const money = (n) => formatMoney(n, { currencyCode });
  const applyRange = ({ preset, from, to }) => setSearchParams((prev) => {
    const next = new URLSearchParams(prev);
    ['range', 'from', 'to'].forEach((k) => next.delete(k));
    if (preset) next.set('range', preset);
    else { next.set('from', from); next.set('to', to); }
    return next;
  }, { preventScrollReset: true });
  const previous = range.days === 1 ? 'previous day' : `previous ${range.days} days`;

  return (
    <>
      <style>{COD_ADMIN_CSS}{ANALYTICS_CSS}</style>
      <Page title="COD analytics" subtitle={`${range.label}, compared with the ${previous}`}>
        <BlockStack gap="400">
          <InlineStack align="end">
            <CodDateRange range={range} onApply={applyRange} loading={navigation.state !== 'idle'} />
          </InlineStack>

          {loadError && <Banner tone="critical">{loadError}</Banner>}
          {data?.cut && (
            <Banner tone="info">This period has more COD orders than one view loads, so amounts and breakdowns count the newest {data.orders.length}. Pick fewer days to include every order.</Banner>
          )}

          {data && (
            <BlockStack gap="400">
              <InlineGrid columns={{ xs: 2, md: 4 }} gap="300">
                <Kpi label="COD orders" value={data.kpis.orders.value} icon={OrderIcon} tint="#eaf4ff" ink="#00527c">
                  <Change value={data.kpis.orders.change} label={previous} />
                </Kpi>
                <Kpi label="COD order value" value={money(data.kpis.value.value)} icon={CashRupeeIcon} tint="#cdfee1" ink="#0c5132">
                  <Change value={data.kpis.value.change} label={previous} />
                </Kpi>
                <Kpi label="Average order" value={data.kpis.orders.value ? money(data.kpis.aov.value) : '—'} icon={ReceiptIcon} tint="#fff1e3" ink="#8f4700">
                  <Change value={data.kpis.aov.change} label={previous} />
                </Kpi>
                <Kpi label="Verified phone" value={data.kpis.verified.value === null ? '—' : `${roundPct(data.kpis.verified.value)}%`} icon={PhoneIcon} tint="#efe9ff" ink="#4a2fa8">
                  <Text as="p" variant="bodySm" tone="subdued">
                    {data.kpis.verified.of ? `${data.kpis.verified.count} of ${data.kpis.verified.of} COD orders had an OTP-checked phone` : 'No COD orders in this period'}
                  </Text>
                </Kpi>
              </InlineGrid>

              <InlineGrid columns={{ xs: 1, md: ['twoThirds', 'oneThird'] }} gap="400" alignItems="start">
                <Card>
                  <CodOrdersChart orders={data.orders} money={money} range={range} timeZone={timeZone} cut={data.cut} />
                </Card>
                <Card>
                  <BlockStack gap="300">
                    <CardTitle title="Where COD orders start" sub={range.label} />
                    {data.orders.length
                      ? <Meters rows={data.bySource} whole={data.orders.length} figure={(r, s) => `${r.n} · ${Math.round(s * 100)}%`} />
                      : <Text as="p" variant="bodySm" tone="subdued">No COD orders in this period.</Text>}
                  </BlockStack>
                </Card>
              </InlineGrid>

              <InlineGrid columns={{ xs: 1, md: 2 }} gap="400" alignItems="start">
                <Card>
                  <BlockStack gap="300">
                    <CardTitle
                      title="COD popup funnel"
                      sub={data.funnel.tracked && data.funnel.conversion !== null
                        ? `${roundPct(data.funnel.conversion)}% of shoppers who opened the popup placed the order`
                        : 'Each step as a share of shoppers who opened the popup'}
                    />
                    {data.funnel.tracked
                      ? <Meters rows={data.funnel.steps} whole={data.funnel.steps[0]?.n || 0} figure={(r, s) => `${r.n} · ${Math.round(s * 100)}%`} />
                      : <Text as="p" variant="bodySm" tone="subdued">No popup activity in this period yet. Steps are counted while the BRIX COD (test) app embed is on, for shoppers who allow analytics.</Text>}
                    {data.funnel.tracked && data.funnel.openedValue > 0 && (
                      <Text as="p" variant="bodySm" tone="subdued">{`Carts opened in the popup were worth ${money(data.funnel.openedValue)}.`}</Text>
                    )}
                  </BlockStack>
                </Card>
                <Card>
                  <BlockStack gap="300">
                    <CardTitle title="After the order" sub={data.outcome.total ? `${money(data.outcome.toCollect)} cash still to collect` : 'Payment and delivery, as Shopify reports them now'} />
                    {data.outcome.total ? (
                      <div>
                        <div className="an-group">
                          <Text as="h4" variant="headingXs">Payment</Text>
                          <Box paddingBlockStart="200"><Meters rows={data.outcome.payment} whole={data.outcome.total} /></Box>
                        </div>
                        <div className="an-group">
                          <Text as="h4" variant="headingXs">Delivery</Text>
                          <Box paddingBlockStart="200"><Meters rows={data.outcome.delivery} whole={data.outcome.total} /></Box>
                        </div>
                      </div>
                    ) : <Text as="p" variant="bodySm" tone="subdued">No COD orders in this period.</Text>}
                  </BlockStack>
                </Card>
              </InlineGrid>

              <InlineGrid columns={{ xs: 1, md: 2 }} gap="400" alignItems="start">
                <Card>
                  <BlockStack gap="300">
                    <CardTitle title="Top PIN codes" sub="Most COD orders first" />
                    {data.topPincodes.length ? (
                      <DataTable
                        columnContentTypes={['text', 'numeric', 'numeric', 'numeric']}
                        headings={['PIN code', 'Orders', 'Value', 'Cancelled or failed']}
                        rows={data.topPincodes.map((p) => [p.pincode, p.n, money(p.value), p.lost ? `${p.lost} (${Math.round((p.lost / p.n) * 100)}%)` : '0'])}
                        hoverable={false}
                      />
                    ) : <Text as="p" variant="bodySm" tone="subdued">No COD orders with a PIN code in this period.</Text>}
                  </BlockStack>
                </Card>
                <Card>
                  <BlockStack gap="300">
                    <CardTitle
                      title="Product page payment choice"
                      sub={data.payment.viewed ? `Payment options shown ${data.payment.viewed} ${data.payment.viewed === 1 ? 'time' : 'times'}` : 'Cash on Delivery or Pay online, when the product page shows both'}
                    />
                    {data.payment.chose.some((c) => c.n > 0) ? (
                      <Meters rows={data.payment.chose} whole={data.payment.chose.reduce((s, c) => s + c.n, 0)} />
                    ) : <Text as="p" variant="bodySm" tone="subdued">No payment choices recorded in this period.</Text>}
                    {data.payment.offerViewed > 0 && (
                      <Text as="p" variant="bodySm">
                        {`Prepaid offer: shown ${data.payment.offerViewed} ${data.payment.offerViewed === 1 ? 'time' : 'times'}, tapped ${data.payment.offerClicked} (${Math.round((data.payment.offerClicked / data.payment.offerViewed) * 100)}%)`}
                      </Text>
                    )}
                  </BlockStack>
                </Card>
              </InlineGrid>

              {data.partial.n > 0 && (
                <Card>
                  <BlockStack gap="300">
                    <CardTitle title="Partial COD" sub="Advance paid online in Shopify checkout, balance in cash on delivery" />
                    <InlineGrid columns={{ xs: 1, sm: 3 }} gap="300">
                      <BlockStack gap="050"><Text as="p" variant="bodySm" tone="subdued">Orders</Text><Text as="p" variant="headingMd">{data.partial.n}</Text></BlockStack>
                      <BlockStack gap="050"><Text as="p" variant="bodySm" tone="subdued">Advance collected</Text><Text as="p" variant="headingMd">{money(data.partial.advance)}</Text></BlockStack>
                      <BlockStack gap="050"><Text as="p" variant="bodySm" tone="subdued">Balance on delivery</Text><Text as="p" variant="headingMd">{money(data.partial.balance)}</Text></BlockStack>
                    </InlineGrid>
                  </BlockStack>
                </Card>
              )}

              <Text as="p" variant="bodySm" tone="subdued">
                Orders come from this app&apos;s COD records with Shopify&apos;s live payment and fulfilment status. Popup steps and payment
                choices are counted by the app embed only for shoppers who allow analytics, so they can be lower than the orders.
              </Text>
            </BlockStack>
          )}
        </BlockStack>
      </Page>
    </>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
