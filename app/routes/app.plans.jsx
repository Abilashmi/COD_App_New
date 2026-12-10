/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
// /app/plans: Plans for the standalone BRIX COD app (new; not part of BRIX Convert).
// Test mode: plans live in this app's local database only (app/services/cod-plans.server.js).
import { useEffect } from 'react';
import { useFetcher, useLoaderData, useRouteError } from 'react-router';
import { boundary } from '@shopify/shopify-app-react-router/server';
import { useAppBridge } from '@shopify/app-bridge-react';
import { Page, Card, BlockStack, InlineStack, InlineGrid, Text, Banner, Badge, Button, Icon } from '@shopify/polaris';
import { AlertTriangleIcon } from '@shopify/polaris-icons';
import { authenticate } from '../shopify.server';
import { getLocalPlan, planCards, setLocalPlan } from '../services/cod-plans.server';

export async function loader({ request }) {
  const { session } = await authenticate.admin(request);
  let state = null;
  let loadError = null;
  try {
    state = await getLocalPlan(session.shop);
  } catch (error) {
    console.error('[app.plans] load failed:', String(error?.message || error).slice(0, 300));
    loadError = 'Your plan could not be loaded. Check that MySQL (XAMPP) is running, then reload.';
  }
  return { plans: planCards(), state, loadError };
}

export async function action({ request }) {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const planKey = String(form.get('plan') || '');
  try {
    await setLocalPlan(session.shop, planKey);
    return { ok: true, planKey };
  } catch (error) {
    console.error('[app.plans] switch failed:', String(error?.message || error).slice(0, 300));
    return { ok: false, error: 'The plan could not be changed. Please try again.' };
  }
}

const PLAN_CSS = `
.pl-track{height:8px;border-radius:4px;background:#cce3fd}
.pl-fill{height:8px;border-radius:4px}
.pl-fill.ok{background:#257de0}
.pl-fill.near{background:#fbb315}
.pl-fill.over{background:#dc3c3d}
.pl-card{height:100%}
`;

const usd = (n) => `$${Number(n).toLocaleString('en-US')}`;
const orders = (n) => `${Number(n).toLocaleString('en-IN')} COD ${n === 1 ? 'order' : 'orders'}`;

function Usage({ state, plan }) {
  if (state.cap === null) {
    return <Text as="p" variant="bodyMd">{`No order limit · ${orders(state.used)} this month`}</Text>;
  }
  const share = Math.min(1, state.used / state.cap);
  const level = state.paused ? 'over' : share >= 0.8 ? 'near' : 'ok';
  return (
    <BlockStack gap="200">
      <InlineStack align="space-between" blockAlign="baseline" gap="200">
        <Text as="p" variant="bodyMd">{`${Number(state.used).toLocaleString('en-IN')} of ${orders(state.cap)} this month`}</Text>
        {level === 'over' && <Badge tone="critical" icon={AlertTriangleIcon}>Limit reached</Badge>}
        {level === 'near' && <Badge tone="attention" icon={AlertTriangleIcon}>Almost at the limit</Badge>}
      </InlineStack>
      <div
        className="pl-track"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={state.cap}
        aria-valuenow={Math.min(state.used, state.cap)}
        aria-label={`${state.used} of ${state.cap} COD orders used this month on ${plan.label}`}
      >
        {share > 0 && <div className={`pl-fill ${level}`} style={{ width: `${share * 100}%` }} />}
      </div>
      {state.paused && (
        <InlineStack gap="100" blockAlign="center" wrap={false}>
          <span style={{ color: '#8e1f0b' }}><Icon source={AlertTriangleIcon} /></span>
          <Text as="p" variant="bodySm">The COD button is paused on your store until the 1st of next month, or until you pick a bigger plan.</Text>
        </InlineStack>
      )}
    </BlockStack>
  );
}

export default function Plans() {
  const { plans, state, loadError } = useLoaderData();
  const fetcher = useFetcher();
  const shopify = useAppBridge();
  const switching = fetcher.state !== 'idle' ? fetcher.formData?.get('plan') : null;
  const current = plans.find((p) => p.key === state?.planKey) || plans[0];

  useEffect(() => {
    if (fetcher.state !== 'idle' || !fetcher.data) return;
    if (fetcher.data.ok) {
      const label = plans.find((p) => p.key === fetcher.data.planKey)?.label || 'the new plan';
      shopify.toast.show(`You're on ${label} now (test mode, nothing charged).`);
    } else if (fetcher.data.error) {
      shopify.toast.show(fetcher.data.error, { isError: true });
    }
  }, [fetcher.state, fetcher.data, plans, shopify]);

  const choose = (key) => fetcher.submit({ plan: key }, { method: 'post' });

  return (
    <>
      <style>{PLAN_CSS}</style>
      <Page title="Plans">
        <BlockStack gap="400">
          <Banner tone="info" title="Test mode">
            Picking a plan here only changes it in this app&apos;s own local database. Shopify charges nothing, and
            Customprinter1&apos;s real billing (used by brix-bundle-packs) is never touched.
          </Banner>
          {loadError && <Banner tone="critical">{loadError}</Banner>}

          {state && (
            <Card>
              <BlockStack gap="300">
                <InlineStack gap="200" blockAlign="center">
                  <Text as="h2" variant="headingMd">{`${current.label} plan`}</Text>
                  <Badge tone="success">Current</Badge>
                </InlineStack>
                <Usage state={state} plan={current} />
              </BlockStack>
            </Card>
          )}

          <InlineGrid columns={{ xs: 1, sm: 2, md: 4 }} gap="400">
            {plans.map((p) => {
              const isCurrent = p.key === state?.planKey;
              const bigger = current && p.rank > current.rank;
              return (
                <div key={p.key} className="pl-card">
                  <Card>
                    <BlockStack gap="300">
                      <BlockStack gap="100">
                        <InlineStack gap="200" blockAlign="center">
                          <Text as="h3" variant="headingMd">{p.label}</Text>
                          {isCurrent && <Badge tone="success">Current</Badge>}
                        </InlineStack>
                        <Text as="p" variant="bodySm" tone="subdued">{p.tagline}</Text>
                      </BlockStack>
                      <BlockStack gap="050">
                        <Text as="p" variant="headingLg">{p.monthly ? `${usd(p.monthly)} / month` : 'Free'}</Text>
                        {p.annual ? <Text as="p" variant="bodySm" tone="subdued">{`or ${usd(p.annual)} a year`}</Text> : null}
                      </BlockStack>
                      <Text as="p" variant="bodyMd">{p.orderCap === null ? 'No order limit' : `Up to ${orders(p.orderCap)} a month`}</Text>
                      <Button
                        variant={isCurrent ? 'secondary' : bigger ? 'primary' : 'secondary'}
                        disabled={isCurrent || !state || Boolean(switching)}
                        loading={switching === p.key}
                        onClick={() => choose(p.key)}
                      >
                        {isCurrent ? 'Current plan' : `Switch to ${p.label}`}
                      </Button>
                    </BlockStack>
                  </Card>
                </div>
              );
            })}
          </InlineGrid>

          <Text as="p" variant="bodySm" tone="subdued">
            Every plan has every COD feature. Plans differ only in how many COD orders a month they include (COD popup and
            Partial COD orders). Past the limit, the COD button pauses on the storefront until the 1st of next month. A change
            reaches the storefront within a minute.
          </Text>
        </BlockStack>
      </Page>
    </>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
