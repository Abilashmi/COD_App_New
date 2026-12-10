/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
// Customize BRIX COD (/app/cod/customize), laid out like the Cart Editor: the
// sections on the left, the live preview of the cart drawer, product page and
// COD checkout on the right. The dashboard and orders stay on /app/cod.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFetcher, useLoaderData, useNavigate, useRouteError, useSearchParams } from 'react-router';
import { boundary } from '@shopify/shopify-app-react-router/server';
import {
  Page, Card, FormLayout, BlockStack, InlineStack, Text, TextField, Banner, Badge, Button, Toast, Frame,
  ButtonGroup, Select, Checkbox, ChoiceList, Icon, InlineError,
} from '@shopify/polaris';
import {
  ArrowLeftIcon, ChevronDownIcon, DesktopIcon, MobileIcon, CashRupeeIcon, CartIcon, ProductIcon,
  CollectionIcon, ReceiptIcon, DeliveryIcon, FilterIcon, ShieldCheckMarkIcon, PaintBrushFlatIcon, DiscountIcon,
  ChartVerticalIcon, OrderIcon, DeleteIcon, SendIcon, PaymentIcon, CreditCardPercentIcon, ColorIcon, ChatIcon,
  LocationIcon, ListBulletedIcon, PackageIcon, CalendarIcon, DisabledIcon, CalculatorIcon, CreditCardIcon, FormsIcon,
} from '@shopify/polaris-icons';
import { authenticate } from '../shopify.server';
import { getShopPlan } from '../services/plan-permissions.server';
import { startOtpPurchase, confirmOtpPurchase, reconcileOtpPurchases } from '../services/otp-purchase.server';
import { OTP_PACKS, OTP_USD_PER_CODE } from '../utils/otp-credits.shared';
import { getFeatureState } from '../config/plans';
import { getShopCurrency } from '../utils/currency.server';
import { formatMoney } from '../utils/currency.shared';
import { useScrollOpenSectionToTop } from '../utils/accordion-scroll';
import {
  CodError, getCodSettings, getCodSettingsWithRuntime, saveCodSettings, syncCodRuntime, getCodSecrets, getCodSecretsStatus, saveCodSecrets, msg91Creds,
  getCodShipping, saveCodShipping, loadUnlistedBlocked, getOtpWalletSummary,
} from '../services/cod.server';
import { quoteShipping, shippingErrors, shippingFromSimple } from '../utils/shipping.shared';
import {
  SHIP_ERROR_PREFIXES, SHIP_CSS, DEFAULT_SHIP_TEST, countShipErrors, toShipDraft, shipTestLines, shipTestDestination, shipTestNow,
  ShippingChargesSection, ShippingZonesSection, ShippingRulesSection, ShippingExtraChargesSection, DeliveryDatesSection,
  DontDeliverSection, ShippingTestSection, RefPicker,
} from '../components/cod/ShippingSections';
import { syncPrepaidDiscount, prepaidRuntime } from '../services/prepaid-discount-shopify.server';
import { syncPartialCodPaymentRule } from '../services/partial-cod.server';
import { sendCodTestEvents } from '../services/cod-tracking.server';
import { smsProviderStatus, otpWalletOn, OTP_PRICE_PAISE } from '../services/cod-sms.server';
import { listActiveDiscounts } from '../services/discounts.server';
import { sanitizeCodSettings, DEFAULT_COD_SETTINGS, COD_PRODUCT_BUTTON_LIMITS, COD_FEE_LABEL_DEFAULT, COD_PICK_MAX, codButtonLook, hasPriceTags, codCharges } from '../utils/cod.shared';
import { partialCodSplit } from '../utils/partial-cod.shared.js';
import LogoUploader from '../components/cod/LogoUploader';
import ChipInput from '../components/cod/ChipInput';
import { buildCodScreen, cartSliderMax, suggestedValue } from '../components/cod/CodPreview';
import { CodFlow, PlacementPicker, COMBO_PLACEMENT_OPTIONS, FeeSummary, ExcludedTagsInput, CodFeeTiersEditor } from '../components/cod/CodSettingsCards';
import {
  toForm, toSettings, formErrors, secretsPatch, PB_SIZES, HEX, RADII,
} from '../components/cod/codSettingsForm';
import ButtonDesignEditor from '../components/cod/ButtonDesignEditor';
import AppSaveBar from '../components/shared/AppSaveBar';
import { ContinueShoppingFields } from '../components/shared/ContinueShoppingFields';
import { ColorField } from '../components/sections/ColorField';
import { SliderField } from '../components/shared/SliderField';
import { COD_ADMIN_CSS } from '../components/cod/codAdminStyles';
import { COD_SETTINGS_CSS } from '../components/cod/codSettingsStyles';
import { COD_CUSTOMIZE_CSS } from '../components/cod/codCustomizeStyles';
import { PAY_PREVIEW_CSS } from '../components/cod/PaymentOptionsPreview';
import {
  PaymentOptionsSection, PrepaidSection, PaymentDesignSection, usePaymentSetter,
} from '../components/cod/PaymentOptionsSections';
import { PayOnlineSection, PopupFormSection, PopupColorsCard } from '../components/cod/PopupCheckoutSections';

export async function loader({ request }) {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const [planKey, currency] = await Promise.all([getShopPlan(shop, admin), getShopCurrency(admin, shop)]);
  let settings = null;
  let couponOptions = [];
  let secretsStatus = null;
  let prepaidStatus = null;
  let loadError = null;
  let sms = smsProviderStatus();
  // OTP wallet (BRIX's SMS, 50 paise a code, prepaid; credits bought on Shopify, otp-purchase.server.js):
  // the balance (history: /app/cod/otp-activity); null when the store sends with its own MSG91 keys or isn't on BRIX's SMS.
  let wallet = null;
  let creditedCodes = 0;
  // Dynamic shipping: the saved config, else one that charges what the simple
  // settings charge (the starting point when a store switches).
  let shipping = null;
  let shippingStored = false;
  let shippingLoadError = null;
  try {
    const stored = await getCodSettingsWithRuntime(shop);
    settings = stored.settings;
    prepaidStatus = stored.runtime.prepaid || null;
    try {
      shipping = await getCodShipping(shop);
      shippingStored = Boolean(shipping);
    } catch (error) {
      shippingLoadError = error instanceof CodError && error.code === 'storage_missing'
        ? "Dynamic shipping needs php_backend/cod_shipping.php on the BRIX PHP server. Upload it, then reload this page."
        : 'Your delivery options could not be loaded. Reload the page before changing them.';
      if (!(error instanceof CodError)) console.error('[app.cod.customize] shipping load failed:', String(error?.message || error).slice(0, 300));
    }
    if (!shipping) shipping = shippingFromSimple(settings);
    await syncCodRuntime(shop, { admin });
    // Only "set / last 4" — the GA4 secret and Meta token never reach the browser.
    secretsStatus = await getCodSecretsStatus(shop);
    const ownKeys = msg91Creds(await getCodSecrets(shop));
    if (otpWalletOn(shop) && !(ownKeys.authKey && ownKeys.templateId)) {
      // Back from Shopify's payment page (charge_id), and any purchase still waiting: add the paid codes first.
      const chargeId = new URL(request.url).searchParams.get('charge_id');
      if (chargeId) {
        creditedCodes += (await confirmOtpPurchase(admin, shop, chargeId).catch((error) => {
          console.warn('[app.cod.customize] OTP purchase confirm failed:', String(error?.message || error).slice(0, 200));
          return {};
        })).credited || 0;
      }
      creditedCodes += await reconcileOtpPurchases(admin, shop);
      wallet = await getOtpWalletSummary(shop).catch((error) => {
        console.warn('[app.cod.customize] OTP wallet could not be loaded:', String(error?.message || error).slice(0, 200));
        return { error: true, balancePaise: 0, pricePaise: OTP_PRICE_PAISE, messagesLeft: 0 };
      });
      if (creditedCodes) await syncCodRuntime(shop).catch(() => {});
    }
    sms = smsProviderStatus(ownKeys, wallet?.balancePaise ?? null, shop);
    couponOptions = (await listActiveDiscounts(admin).catch(() => []))
      .filter((d) => !d.isAutomatic && d.code && d.status === 'ACTIVE')
      .map((d) => ({ code: d.code, title: d.title || '', summary: d.summary || '' }));
  } catch (error) {
    if (error instanceof CodError && error.code === 'storage_missing') {
      loadError = "COD Checkout's files aren't on the BRIX PHP server yet (php_backend/cod_*.php). Upload them, then reload this page.";
    } else {
      loadError = error instanceof CodError ? error.message : 'COD settings could not be loaded. Please try again.';
    }
    if (!(error instanceof CodError)) console.error('[app.cod.customize] load failed:', String(error?.message || error).slice(0, 300));
  }
  return {
    settings,
    loadError,
    planState: getFeatureState(planKey, 'cod_checkout'),
    currencyCode: currency.code,
    sms,
    wallet,
    creditedCodes,
    couponOptions,
    secretsStatus,
    prepaidStatus,
    shipping,
    shippingStored,
    shippingLoadError,
  };
}

// Shopify's payment page for OTP credits comes back here (embedded admin URL; Shopify adds charge_id).
// BRIX Convert uses its app handle (cart_app-1); this app is the dev app Customprinter1, and the
// admin also opens an app by its client id.
function otpReturnUrl(shop) {
  return `https://admin.shopify.com/store/${shop.replace('.myshopify.com', '')}/apps/${process.env.SHOPIFY_API_KEY}/app/cod/customize?section=sms`;
}

export async function action({ request }) {
  const { admin, session } = await authenticate.admin(request);
  try {
    const body = await request.json();
    if (body.intent === 'test_tracking') {
      // Uses the saved IDs and keys (the page asks to save first).
      const [settings, secrets] = await Promise.all([getCodSettings(session.shop), getCodSecrets(session.shop)]);
      return { success: true, intent: 'test_tracking', result: await sendCodTestEvents({ settings, secrets }) };
    }
    if (body.intent === 'otp_buy') {
      // Buy a pack of OTP credits: a one-time charge on the merchant's Shopify bill.
      if (!otpWalletOn(session.shop)) return { success: false, intent: 'otp_buy', error: 'OTP SMS by BRIX is not available for this store yet. Message the BRIX team in the chat.' };
      try {
        const result = await startOtpPurchase(admin, session.shop, body.codes, { returnUrl: otpReturnUrl(session.shop) });
        if (result.error) return { success: false, intent: 'otp_buy', error: result.error };
        return { success: true, intent: 'otp_buy', confirmationUrl: result.confirmationUrl };
      } catch (error) {
        console.error('[app.cod.customize] OTP purchase failed:', String(error?.message || error).slice(0, 300));
        return { success: false, intent: 'otp_buy', error: "Shopify's payment page could not be opened. Please try again in a minute." };
      }
    }
    if (body.secrets && typeof body.secrets === 'object') await saveCodSecrets(session.shop, body.secrets);
    // Dynamic shipping is stored on its own, before the settings that switch it on.
    let shipping = null;
    if (body.shipping && typeof body.shipping === 'object') {
      if (Object.keys(shippingErrors(body.shipping)).length) return { success: false, error: 'Fix the highlighted shipping settings first.' };
      shipping = await saveCodShipping(session.shop, body.shipping);
    }
    if (body.settings?.shippingMode === 'advanced' && !shipping && !(await getCodShipping(session.shop))) {
      return { success: false, error: 'Set up your delivery options (Shipping charges), then save.' };
    }
    // The prepaid discount (product page payment options) is brought in line
    // with Shopify on every save; the storefront offers it only when verified.
    let prepaid = null;
    const settings = await saveCodSettings(session.shop, body.settings || {}, {
      syncPrepaid: async (next) => {
        let result;
        try {
          const [planKey, currency] = await Promise.all([getShopPlan(session.shop, admin), getShopCurrency(admin, session.shop)]);
          result = await syncPrepaidDiscount(admin, next, { currencyCode: currency?.code ?? null, planLive: getFeatureState(planKey, 'cod_checkout') === 'enabled' });
        } catch (error) {
          // Never blocks saving COD settings; the storefront just won't offer the discount.
          console.error('[app.cod.customize] prepaid sync failed:', String(error?.message || error).slice(0, 300));
          result = { verified: false, state: 'failed', message: 'Could not set up the prepaid discount in Shopify. Save again to retry.', config: null };
        }
        prepaid = prepaidRuntime(result, result.config);
        prepaid.message = result.message;
        return prepaid;
      },
      // Unlisted products COD may not sell, so their product pages hide the button.
      syncUnlisted: (next) => loadUnlistedBlocked(admin, next),
    });
    // Partial COD: the payment rule that keeps Cash on Delivery off its Shopify checkout.
    const partialCod = await syncPartialCodPaymentRule(admin, Boolean(settings.partialCod?.enabled));
    return { success: true, settings, prepaid, shipping, partialCod };
  } catch (error) {
    const message = error instanceof CodError ? error.message : 'Settings could not be saved. Please try again.';
    if (!(error instanceof CodError)) console.error('[app.cod.customize] save failed:', String(error?.message || error).slice(0, 300));
    return { success: false, error: message };
  }
}

// Margins, padding and corners of the product page COD button.
function ProductButtonSizes({ form, set, setForm }) {
  return (
    <Card>
      <FormLayout>
        <InlineStack align="space-between" blockAlign="center">
          <Text as="h3" variant="headingMd">Size and spacing</Text>
          {!PB_SIZES.every(({ key, field }) => form[field] === DEFAULT_COD_SETTINGS.productButton[key]) && (
            <Button variant="plain" onClick={() => setForm((f) => ({ ...f, ...Object.fromEntries(PB_SIZES.map(({ key, field }) => [field, DEFAULT_COD_SETTINGS.productButton[key]])) }))}>Reset</Button>
          )}
        </InlineStack>
        {PB_SIZES.map(({ key, field, label }) => {
          const [min, max] = COD_PRODUCT_BUTTON_LIMITS[key];
          return <SliderField key={key} label={label} value={form[field]} min={min} max={max} suffix="px" onChange={set(field)} />;
        })}
      </FormLayout>
    </Card>
  );
}

// Products and collections picked for a COD rule: { products: [{ id, title }], collections: [...] }.
function PicksField({ value, onChange, error, help }) {
  const v = value || { products: [], collections: [] };
  return (
    <BlockStack gap="200">
      <RefPicker type="product" value={v.products} max={COD_PICK_MAX.products} onChange={(products) => onChange({ ...v, products })} />
      <RefPicker type="collection" value={v.collections} max={COD_PICK_MAX.collections} onChange={(collections) => onChange({ ...v, collections })} />
      {help ? <Text as="p" variant="bodySm" tone="subdued">{help}</Text> : null}
      {error ? <Text as="p" variant="bodySm" tone="critical">{error}</Text> : null}
    </BlockStack>
  );
}

// Help under a COD button's text field: the price tags it can use.
function priceTagHelp(text, priceIs, prepaid = false) {
  const more = prepaid ? ' {prepaid_price} = the price after the prepaid discount, {saving} = what it saves (a combo with an offer or its own discount gets none, so there it shows the price).' : '';
  return hasPriceTags(text)
    ? `Prices fill in for each shopper. {price} = ${priceIs}, {cod_fee} = COD fee, {cod_price} = both, {partial_cod_amount} = what Partial COD takes now.${more}`
    : `Add a price with {price}, {cod_fee}, {cod_price}${prepaid ? ', {prepaid_price}, {saving}' : ''} or {partial_cod_amount}, e.g. "Buy it for {cod_price} COD" or "Pay {partial_cod_amount} now".`;
}

function RadiusCard({ option, active, accent, onPick }) {
  return (
    <button type="button" className={`cod-preset${active ? ' on' : ''}`} aria-pressed={active} onClick={onPick}>
      <span className="cod-rad-art" style={{ borderRadius: `${option.r + 4}px ${option.r + 4}px 0 0` }}>
        <i style={{ borderRadius: option.r }} />
        <i style={{ borderRadius: option.r, width: '70%' }} />
        <b style={{ borderRadius: option.r, background: accent }} />
      </span>
      <span className="cod-preset-n">{option.label}{active ? ' ✓' : ''}</span>
    </button>
  );
}

// A key the browser never gets back: shows "Saved ••••1234" with Replace / Remove.
function SecretField({ label, value, status, onChange, helpText, error, placeholder }) {
  const [editing, setEditing] = useState(false);
  const saved = Boolean(status?.set);
  if (value === null) {
    return (
      <div className="cod-secret">
        <BlockStack gap="050">
          <Text as="span" variant="bodyMd">{label}</Text>
          <Text as="span" variant="bodySm" tone="critical">Will be removed when you save.</Text>
        </BlockStack>
        <Button variant="plain" onClick={() => onChange('')}>Undo</Button>
      </div>
    );
  }
  if (saved && !editing && !value) {
    return (
      <div className="cod-secret">
        <BlockStack gap="050">
          <Text as="span" variant="bodyMd">{label}</Text>
          <InlineStack gap="150" blockAlign="center">
            <Badge tone="success" size="small">Saved</Badge>
            <Text as="span" variant="bodySm" tone="subdued">{`•••• ${status.last4}`}</Text>
          </InlineStack>
        </BlockStack>
        <ButtonGroup>
          <Button size="slim" onClick={() => setEditing(true)}>Replace</Button>
          <Button size="slim" tone="critical" variant="plain" onClick={() => onChange(null)}>Remove</Button>
        </ButtonGroup>
      </div>
    );
  }
  return (
    <TextField
      label={label}
      type="password"
      value={value || ''}
      onChange={onChange}
      helpText={helpText}
      error={error}
      placeholder={placeholder}
      autoComplete="off"
      connectedRight={saved ? <Button onClick={() => { onChange(''); setEditing(false); }}>Cancel</Button> : undefined}
    />
  );
}


// Continue shopping (Cart drawer section): around the Pay now + COD pair.
const CONTINUE_PLACEMENTS = [
  { label: 'Below Pay now and COD', value: 'below' },
  { label: 'Above Pay now and COD', value: 'above' },
];

// Sidebar sections, grouped like the Cart Editor's. `preview` = screen the live
// preview switches to when the section opens; `fields` = form fields whose
// errors belong to it; `toggle` = form flag shown as an On/Off badge on the row.
const GROUPS = [
  {
    title: 'Get started',
    items: [{ id: 'status', label: 'How COD works', icon: CashRupeeIcon, preview: 'drawer', fields: [] }],
  },
  {
    // Everything for each place the COD button shows: on/off, position,
    // texts, the other button's text and class, and the design.
    title: 'COD button',
    items: [
      { id: 'position', label: 'Cart drawer', icon: CartIcon, preview: 'drawer', fields: ['drawerText', 'bg', 'color', 'drawerSelector', 'drawerContinueUrl'], toggle: 'drawer' },
      { id: 'product', label: 'Product page', icon: ProductIcon, preview: 'product', fields: ['productText', 'ppOnlineButton', 'pbBuyNowSelector', 'productBg', 'productColor', 'pbShowOn', 'pbReplaceOn'], toggle: 'product' },
      { id: 'combo', label: 'Combo page', icon: CollectionIcon, preview: 'combo', fields: ['comboText', 'comboBg', 'comboColor'], toggle: 'combo' },
    ],
  },
  {
    title: 'Product page payments',
    items: [
      { id: 'payoptions', label: 'Payment options', icon: PaymentIcon, preview: 'product', fields: ['ppOnlineLabel', 'ppCodLabel', 'ppOnlineButton'], toggle: (f) => f.pp.enabled },
      { id: 'prepaid', label: 'Prepaid discount', icon: CreditCardPercentIcon, preview: 'product', fields: ['ppPercent', 'ppAmount', 'ppMinSubtotal', 'ppMaxDiscount', 'ppTitle'], toggle: (f) => f.pp.prepaid.enabled && (!f.pp.enabled || f.pp.online.enabled) },
      {
        id: 'paydesign', label: 'Payment options design', icon: ColorIcon, preview: 'product',
        fields: ['pp_onlineColor', 'pp_codColor', 'pp_cardBackground', 'pp_borderColor', 'pp_selectedBackground', 'pp_badgeBackground', 'pp_badgeText'],
      },
    ],
  },
  {
    title: 'Charges & rules',
    items: [
      { id: 'fee', label: 'COD fee', icon: ReceiptIcon, preview: 'sheet', fields: ['codFeeTiers', 'codFeeLabel', 'codFeeOwnAmount'], toggle: 'codFeeEnabled' },
      // OTP SMS: shown only to stores on BRIX's SMS (prepaid OTP credits) or with their own MSG91 keys saved (smsShown).
      { id: 'sms', label: 'OTP SMS', icon: ChatIcon, preview: 'sheet', fields: ['msg91AuthKey', 'msg91TemplateId'] },
      { id: 'partial', label: 'Partial COD', icon: CashRupeeIcon, preview: 'sheet', fields: ['partialAmount', 'partialPercent', 'partialMinOrder', 'partialMaxOrder'], toggle: 'partialEnabled' },
      { id: 'fullpay', label: 'Full payment online', icon: CashRupeeIcon, preview: 'sheet', fields: ['fullMinOrder', 'fullMaxOrder', 'fullPicks'], toggle: 'fullEnabled' },
      { id: 'eligibility', label: 'Eligibility', icon: FilterIcon, preview: 'drawer', fields: ['minOrder', 'maxOrder', 'unlistedPicks'] },
      { id: 'fraud', label: 'Fraud protection', icon: ShieldCheckMarkIcon, preview: 'sheet', fields: ['dailyLimitPerPhone', 'blockedPincodes'] },
    ],
  },
  {
    // `ship` = the shipping config keys whose errors belong to the section;
    // `advanced` = shown only with dynamic shipping on.
    title: 'Shipping',
    items: [
      { id: 'shipping', label: 'Shipping charges', icon: DeliveryIcon, preview: 'sheet', fields: ['shippingFee', 'freeShippingAbove'], ship: SHIP_ERROR_PREFIXES.shipping },
      { id: 'shipzones', label: 'Zones', icon: LocationIcon, preview: 'sheet', fields: [], ship: SHIP_ERROR_PREFIXES.shipzones, advanced: true },
      { id: 'shiprules', label: 'Rules', icon: ListBulletedIcon, preview: 'sheet', fields: [], ship: SHIP_ERROR_PREFIXES.shiprules, advanced: true },
      { id: 'shipcharges', label: 'Extra charges', icon: PackageIcon, preview: 'sheet', fields: [], ship: SHIP_ERROR_PREFIXES.shipcharges, advanced: true },
      { id: 'shipdates', label: 'Delivery dates', icon: CalendarIcon, preview: 'sheet', fields: [], ship: SHIP_ERROR_PREFIXES.shipdates, advanced: true },
      { id: 'shipblock', label: 'Don’t deliver to', icon: DisabledIcon, preview: 'sheet', fields: [], ship: SHIP_ERROR_PREFIXES.shipblock, advanced: true },
      { id: 'shiptest', label: 'Test calculator', icon: CalculatorIcon, preview: 'sheet', fields: [], advanced: true },
    ],
  },
  {
    title: 'Checkout popup',
    items: [
      { id: 'popup', label: 'Popup design', icon: PaintBrushFlatIcon, preview: 'sheet', fields: ['sheetLogo', 'sheetAccent', 'sheetColors'] },
      { id: 'form', label: 'Popup form', icon: FormsIcon, preview: 'sheet', fields: ['formCustom'] },
      { id: 'payonline', label: 'Pay online', icon: CreditCardIcon, preview: 'sheet', fields: [] },
      { id: 'discounts', label: 'Cart discounts', icon: DiscountIcon, preview: 'sheet', fields: [], toggle: 'cartDiscounts' },
      { id: 'coupons', label: 'Coupons', icon: DiscountIcon, preview: 'sheet', fields: ['couponMaxDiscount'], toggle: 'allowCoupons' },
    ],
  },
  {
    title: 'Advanced',
    items: [
      { id: 'tracking', label: 'Ads & analytics', icon: ChartVerticalIcon, preview: null, fields: ['ga4Id', 'metaPixelId', 'ga4ApiSecret', 'metaCapiToken', 'metaTestCode'] },
      { id: 'orders', label: 'Order settings', icon: OrderIcon, preview: null, fields: [] },
    ],
  },
];
const SECTIONS = GROUPS.flatMap((g) => g.items);
// Errors shown only once Save was pressed (empty product / collection picks).
const PICK_ERRORS = ['pbShowOn', 'pbReplaceOn', 'unlistedPicks'];
// Sections that were folded into their place's section.
const MOVED_SECTIONS = { button: 'position', theme: 'position', productbtn: 'product', combobtn: 'combo' };
const SURFACES = [['drawer', 'Cart drawer'], ['product', 'Product page'], ['combo', 'Combo page'], ['sheet', 'COD checkout']];

// useLayoutEffect warns during server rendering; it only matters in the browser.
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Fits the product page / COD checkout preview inside the device frame, like
 * the Cart Editor's preview: the whole screen is always visible, never
 * scrolled. When it's taller than the frame it's scaled down to fit.
 */
function useFitToFrame(outerRef, innerRef, pad, centre, deps) {
  const [fit, setFit] = useState({ scale: 1, top: pad });
  useIsoLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return undefined;
    const measure = () => {
      const needH = inner.offsetHeight; // unaffected by the transform
      const availH = outer.clientHeight - pad * 2;
      const scale = needH > 0 && availH > 0 ? Math.min(1, availH / needH) : 1;
      const top = centre ? Math.max(pad, (outer.clientHeight - needH * scale) / 2) : pad;
      setFit((f) => (Math.abs(f.scale - scale) < 0.002 && Math.abs(f.top - top) < 0.5 ? f : { scale, top }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(outer);
    ro.observe(inner);
    return () => ro.disconnect();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return fit;
}

export default function CodCustomizePage() {
  const data = useLoaderData();
  const navigate = useNavigate();
  const fetcher = useFetcher();
  const testFetcher = useFetcher();
  const otpFetcher = useFetcher();
  const [otpPackCodes, setOtpPackCodes] = useState(String(OTP_PACKS[0].codes));
  // Shopify's payment page opens in the top window (the admin is an iframe).
  const openedPayment = useRef('');
  useEffect(() => {
    const url = otpFetcher.data?.intent === 'otp_buy' ? otpFetcher.data.confirmationUrl : '';
    if (url && openedPayment.current !== url) {
      openedPayment.current = url;
      try { window.top.location.href = url; } catch { window.open(url, '_top'); }
    }
  }, [otpFetcher.data]);
  const [searchParams] = useSearchParams();
  // OTP SMS section: BRIX's SMS stores (OTP charges) and stores that saved their own MSG91 keys.
  const smsShown = Boolean(data.wallet || (data.secretsStatus?.msg91AuthKey?.set && data.secretsStatus?.msg91TemplateId?.set));
  const [form, setForm] = useState(() => (data.settings ? toForm(data.settings) : null));
  const [saved, setSaved] = useState(() => (data.settings ? toForm(data.settings) : null));
  const [toast, setToast] = useState(null);
  // Every section starts closed, unless a link names one (?section=status).
  const [open, setOpen] = useState(() => {
    const asked = MOVED_SECTIONS[searchParams.get('section')] || searchParams.get('section');
    return SECTIONS.some((s) => s.id === asked) ? asked : null;
  });
  const listRef = useRef(null);
  useScrollOpenSectionToTop(listRef, open);
  const [surface, setSurface] = useState(() => SECTIONS.find((s) => s.id === open)?.preview || 'drawer');
  const [device, setDevice] = useState('desktop');
  const [loader, setLoader] = useState(false);
  const [excludedOn, setExcludedOn] = useState(false);
  // Product page preview: is the sample product one of the picked ones?
  const [picked, setPicked] = useState({ show: false, replace: false });
  const [cart, setCart] = useState(() => (data.settings ? suggestedValue(data.settings) : 1299));
  const [offerDraft, setOfferDraft] = useState('');
  const [offerProblem, setOfferProblem] = useState('');
  // Dynamic shipping: the draft config, the saved one, and the Test calculator's sample address and cart.
  const [ship, setShip] = useState(() => toShipDraft(data.shipping));
  const [shipSaved, setShipSaved] = useState(() => toShipDraft(data.shipping));
  const [shipStored, setShipStored] = useState(data.shippingStored);
  const [shipTest, setShipTest] = useState(() => ({ ...DEFAULT_SHIP_TEST }));
  const money = (n) => formatMoney(n, { currencyCode: data.currencyCode });
  const screenRef = useRef(null);
  const fitRef = useRef(null);
  const fitPad = device === 'desktop' ? 14 : 0;
  // Centred in the desktop frame; from the top of the screen on a phone.
  const fit = useFitToFrame(screenRef, fitRef, fitPad, device === 'desktop', [surface, device, Boolean(form)]);

  const saving = fetcher.state !== 'idle';
  const allErrors = useMemo(() => (form ? formErrors(form) : {}), [form]);
  // "Choose at least one product or collection" waits for Save: picking
  // "Only these" before choosing anything isn't a mistake yet.
  const [saveTried, setSaveTried] = useState(false);
  const errors = useMemo(
    () => (saveTried ? allErrors : Object.fromEntries(Object.entries(allErrors).filter(([key]) => !PICK_ERRORS.includes(key)))),
    [allErrors, saveTried],
  );
  // Once every list has something chosen, the next empty one waits for Save again.
  useEffect(() => {
    if (saveTried && !PICK_ERRORS.some((key) => allErrors[key])) setSaveTried(false);
  }, [saveTried, allErrors]);
  const advanced = form?.shippingMode === 'advanced';
  const shipDirty = JSON.stringify(ship) !== JSON.stringify(shipSaved);
  // Shipping problems count only while dynamic shipping is on (its sections are hidden otherwise).
  const shipErrs = useMemo(() => (advanced ? shippingErrors(ship) : {}), [advanced, ship]);
  const dirty = Boolean(form && saved && JSON.stringify(form) !== JSON.stringify(saved)) || shipDirty;
  // What shoppers would get with the settings on screen (same sanitising as the server).
  const preview = useMemo(() => (form ? sanitizeCodSettings(toSettings(form)) : null), [form]);
  // The delivery options for the Test calculator's address and cart (also drawn in the preview).
  const shipResult = useMemo(() => {
    if (!advanced) return null;
    try {
      return quoteShipping(ship, {
        destination: shipTestDestination(shipTest), subtotal: cart, lines: shipTestLines(shipTest, cart), now: shipTestNow(shipTest),
        choice: shipTest.choice, fmt: (n) => formatMoney(n, { currencyCode: data.currencyCode }),
      });
    } catch (error) {
      console.error('[app.cod.customize] shipping preview failed:', error);
      return null;
    }
  }, [advanced, ship, shipTest, cart, data.currencyCode]);

  useEffect(() => {
    if (fetcher.state !== 'idle' || !fetcher.data) return;
    if (fetcher.data.success) {
      const next = toForm(fetcher.data.settings);
      setForm(next);
      setSaved(next);
      setSaveTried(false);
      if (fetcher.data.shipping) {
        const draft = toShipDraft(fetcher.data.shipping);
        setShip(draft);
        setShipSaved(draft);
        setShipStored(true);
      }
      setToast({ content: 'Saved' });
    } else {
      setToast({ content: fetcher.data.error || 'Save failed', error: true });
    }
  }, [fetcher.state, fetcher.data]);

  // Opening the COD checkout replays the BRIX loader, as shoppers see it.
  useEffect(() => {
    if (!loader) return undefined;
    const t = setTimeout(() => setLoader(false), 1100);
    return () => clearTimeout(t);
  }, [loader]);
  const showSurface = (id) => { setSurface(id); if (id === 'sheet') setLoader(true); };

  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  const setPP = usePaymentSetter(setForm);
  // Latest known state of the prepaid discount in Shopify: from this page's last save, else from the loader.
  const prepaidStatus = (fetcher.data?.success && fetcher.data.prepaid) || data.prepaidStatus;
  const toggleSection = (id) => {
    const next = open === id ? null : id;
    setOpen(next);
    const sec = SECTIONS.find((s) => s.id === next);
    if (sec?.preview && sec.preview !== surface) showSurface(sec.preview);
  };
  const save = () => {
    const bad = Object.keys(allErrors);
    if (bad.length || Object.keys(shipErrs).length) {
      setSaveTried(true);
      const first = SECTIONS.find((s) => s.fields.some((f) => bad.includes(f)) || (s.ship && countShipErrors(shipErrs, s.ship)));
      if (first) setOpen(first.id);
      setToast({ content: 'Fix the highlighted fields first', error: true });
      return;
    }
    // The shipping config goes along when it changed, or when dynamic shipping
    // is switched on before one was ever saved. Edits left behind after
    // switching back to one price are kept only if they're valid.
    const sendShip = advanced ? shipDirty || !shipStored : shipDirty && !Object.keys(shippingErrors(ship)).length;
    fetcher.submit(JSON.stringify({ settings: toSettings(form), secrets: secretsPatch(form), ...(sendShip ? { shipping: ship } : {}) }), { method: 'post', encType: 'application/json' });
  };
  const discard = () => { setForm(saved); setShip(shipSaved); setSaveTried(false); };
  const onShipMode = (mode) => {
    // First switch to dynamic shipping: start from what the one price charges now.
    if (mode === 'advanced' && ((!shipStored && !shipDirty) || !ship)) {
      const seeded = toShipDraft(shippingFromSimple(toSettings(form)));
      setShip(seeded);
      setShipSaved(seeded);
    }
    set('shippingMode')(mode);
  };
  const goBack = () => {
    // eslint-disable-next-line no-alert
    if (dirty && !window.confirm('You have unsaved changes. Leave without saving?')) return;
    navigate('/app/cod');
  };
  const testing = testFetcher.state !== 'idle';
  const testResult = testFetcher.data?.intent === 'test_tracking' ? testFetcher.data.result : null;
  const sendTest = () => testFetcher.submit(JSON.stringify({ intent: 'test_tracking' }), { method: 'post', encType: 'application/json' });

  if (!form) {
    return (
      <Page backAction={{ content: 'COD Checkout', onAction: () => navigate('/app/cod') }} title="Customize COD">
        <Banner tone="critical" title="COD couldn't load">{data.loadError}</Banner>
      </Page>
    );
  }

  // The cart drawer button's look, edited with ButtonDesignEditor (its form
  // fields are flat: bg, color, btnStyle, ...).
  const drawerLook = {
    style: form.btnStyle, bg: form.bg, color: form.color, radius: form.btnRadius,
    fontSize: form.btnFontSize, bold: form.btnBold, uppercase: form.btnUppercase, icon: form.btnIcon,
    paddingY: form.btnPaddingY, paddingX: form.btnPaddingX,
  };
  const DRAWER_FIELDS = { style: 'btnStyle', bg: 'bg', color: 'color', radius: 'btnRadius', fontSize: 'btnFontSize', bold: 'btnBold', uppercase: 'btnUppercase', icon: 'btnIcon', paddingY: 'btnPaddingY', paddingX: 'btnPaddingX' };
  const setDrawerLook = (patch) => setForm((f) => {
    const next = { ...f };
    for (const [k, v] of Object.entries(patch)) if (DRAWER_FIELDS[k]) next[DRAWER_FIELDS[k]] = v;
    return next;
  });
  const otpOn = form.requireOtp && data.sms.configured;

  // A product or combo page COD button's design: the cart drawer's, or its own.
  function placeDesign(isProduct) {
    const key = isProduct ? 'productLook' : 'comboLook';
    const lookNow = form[key];
    const setLook = (patch) => setForm((f) => ({ ...f, [key]: { ...f[key], ...patch } }));
    return (
      <>
        <Text as="h3" variant="headingMd">COD button design</Text>
        <Card>
          <Checkbox
            label="Same design as the cart drawer button"
            helpText={lookNow.same !== false ? 'Changes to the cart drawer button show here too.' : `${isProduct ? 'Product' : 'Combo'} pages use their own design below.`}
            checked={lookNow.same !== false}
            onChange={(v) => setLook(v ? { same: true } : { ...drawerLook, ...(isProduct ? {} : { radius: lookNow.radius ?? drawerLook.radius }), same: false })}
          />
        </Card>
        {lookNow.same === false && (
          <ButtonDesignEditor
            look={lookNow}
            onChange={setLook}
            showRadius={!isProduct}
            errors={{ bg: errors[isProduct ? 'productBg' : 'comboBg'], color: errors[isProduct ? 'productColor' : 'comboColor'] }}
          />
        )}
        {isProduct && <ProductButtonSizes form={form} set={set} setForm={setForm} />}
      </>
    );
  }

  /* --- section contents (only the open one is built) --- */
  function sectionBody(id) {
    if (id === 'status') {
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">Shoppers pay in cash when the order arrives. Prepaid orders always keep using your normal Shopify checkout.</Text>
          <Card>
            <FormLayout>
              <Checkbox label="Offer Cash on Delivery" helpText="Same as the Active / Inactive switch at the top." checked={form.enabled} onChange={set('enabled')} />
              <BlockStack gap="200">
                <Text as="h3" variant="headingSm">What shoppers go through</Text>
                <CodFlow otpOn={otpOn} />
                {!otpOn && (
                  <Text as="p" variant="bodySm" tone="subdued">
                    {form.requireOtp
                      ? (data.sms.source === 'wallet' ? 'Phone verification is paused: your OTP credits are used up. Buy more in Charges & rules → OTP SMS.' : 'Phone verification starts once SMS is set up. Message the BRIX team in the chat.')
                      : 'Phone verification is off (Fraud protection).'}
                  </Text>
                )}
              </BlockStack>
            </FormLayout>
          </Card>
          <Banner tone="info" action={{ content: 'Open theme editor', url: 'shopify://admin/themes/current/editor?context=apps', target: '_top' }}>
            COD works in your theme&apos;s own cart drawer or the BRIX Cart Drawer. Keep the &quot;BRIX Cart & Combo&quot; app embed on in your theme.
          </Banner>
        </BlockStack>
      );
    }
    if (id === 'position') {
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">The COD button in your store&apos;s cart drawer: where it goes, what it says, your Checkout button&apos;s text, and its look.</Text>
          <Card>
            <FormLayout>
              <Text as="h3" variant="headingMd">Position</Text>
              <Checkbox label="Show COD in the cart drawer" checked={form.drawer} onChange={set('drawer')} />
              {form.drawer && <PlacementPicker value={form.drawerPlacement} onChange={set('drawerPlacement')} buttons={preview.buttons} />}
              {form.drawer && form.drawerPlacement === 'replace' && (
                <Text as="p" variant="bodySm" tone="subdued">Checkout is only hidden while COD can be used. For a cart that can&apos;t use COD, your Checkout button stays.</Text>
              )}
            </FormLayout>
          </Card>
          {form.drawer && (
            <>
              <Card>
                <FormLayout>
                  <Text as="h3" variant="headingMd">COD button text</Text>
                  <TextField label="Button text" value={form.drawerText} onChange={set('drawerText')} error={errors.drawerText} maxLength={60} autoComplete="off" helpText={priceTagHelp(form.drawerText, 'cart total')} />
                </FormLayout>
              </Card>
              <Card>
                <FormLayout>
                  <Text as="h3" variant="headingMd">Checkout button</Text>
                  {form.drawerPlacement !== 'replace' && (
                    <TextField
                      label="Checkout button text"
                      value={form.drawerCheckoutText}
                      onChange={set('drawerCheckoutText')}
                      maxLength={60}
                      placeholder="Check out"
                      autoComplete="off"
                      helpText={'The Checkout button next to COD, in the BRIX Cart Drawer or your theme\'s drawer (it still opens your normal checkout). Empty = that drawer\'s own text (BRIX: Cart Editor → Checkout Button). Prices: {prepaid_price} = cart total after the prepaid discount, {saving} = what it saves, {price} = cart total (also after it).'}
                    />
                  )}
                  <TextField
                    label="Checkout button class (optional)"
                    value={form.drawerSelector}
                    onChange={set('drawerSelector')}
                    placeholder="#CartDrawer-Checkout"
                    error={errors.drawerSelector}
                    helpText="Only if COD doesn't show in your drawer, or the text doesn't change: your Checkout button's class or CSS selector. Empty = found automatically."
                    autoComplete="off"
                    monospaced
                  />
                </FormLayout>
              </Card>
              <ContinueShoppingFields
                value={form.drawerContinue}
                onChange={set('drawerContinue')}
                placementOptions={CONTINUE_PLACEMENTS}
                intro="A button that closes the cart so shoppers can keep browsing, next to Pay now and COD. In the BRIX Cart Drawer it takes the place of the Cart Editor's own Continue shopping."
              />
              <Text as="h3" variant="headingMd">COD button design</Text>
              <ButtonDesignEditor look={drawerLook} onChange={setDrawerLook} showPadding errors={{ bg: errors.bg, color: errors.color }} />
            </>
          )}
        </BlockStack>
      );
    }
    if (id === 'product') {
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">The COD button on product pages (it buys just that product): where it goes, what it says, Shopify&apos;s Buy it now text, and its look.</Text>
          {form.pp.enabled && (
            <Banner tone="info">Payment options are on (Product page payments), so they decide where the COD button goes. Its text, look and size still apply; the Buy it now position below doesn&apos;t.</Banner>
          )}
          <Card>
            <FormLayout>
              <Text as="h3" variant="headingMd">Position</Text>
              <Checkbox label="Show COD on product pages" checked={form.product} onChange={set('product')} />
              {form.product && (
                <ChoiceList
                  title="Which product pages"
                  choices={[
                    { label: 'All products', value: 'all' },
                    { label: 'All except these', value: 'except', helpText: 'No COD on the products and collections you choose; Buy it now stays as your theme has it.' },
                    { label: 'Only these', value: 'only', helpText: 'COD only on the products and collections you choose.' },
                  ]}
                  selected={[form.pbShowMode]}
                  onChange={(v) => set('pbShowMode')(v[0])}
                />
              )}
              {form.product && form.pbShowMode !== 'all' && (
                <PicksField
                  value={form.pbShowOn}
                  onChange={set('pbShowOn')}
                  error={errors.pbShowOn}
                  help="Collections count as your Online Store shows them on the product page. COD orders from other product pages are refused too. Cart drawers aren't affected (use Eligibility for that)."
                />
              )}
              {form.product && !form.pp.enabled && (
                <ChoiceList
                  title="Next to Shopify's Buy it now button"
                  choices={[
                    { label: 'Replace Buy it now', value: 'replace', helpText: "Buy it now is hidden and COD takes its place." },
                    { label: 'Above Buy it now', value: 'above', helpText: 'Add to cart, then COD, then Buy it now.' },
                    { label: 'Below Buy it now', value: 'below', helpText: 'Add to cart, then Buy it now, then COD.' },
                    { label: 'Replace it on some products', value: 'some', helpText: 'COD replaces Buy it now on the products you choose, and goes above or below it on the rest.' },
                  ]}
                  selected={[form.pbBuyNowPlacement]}
                  onChange={(v) => set('pbBuyNowPlacement')(v[0])}
                />
              )}
              {form.product && !form.pp.enabled && form.pbBuyNowPlacement === 'some' && (
                <>
                  <Text as="p" fontWeight="semibold">Replace Buy it now on</Text>
                  <PicksField value={form.pbReplaceOn} onChange={set('pbReplaceOn')} error={errors.pbReplaceOn} />
                  <Select
                    label="On every other product"
                    options={[{ label: 'Above Buy it now', value: 'above' }, { label: 'Below Buy it now', value: 'below' }]}
                    value={form.pbRestPlacement}
                    onChange={set('pbRestPlacement')}
                  />
                </>
              )}
            </FormLayout>
          </Card>
          {form.product && (
            <>
              <Card>
                <FormLayout>
                  <Text as="h3" variant="headingMd">COD button text</Text>
                  <TextField
                    label="COD button text"
                    value={form.productText}
                    onChange={set('productText')}
                    error={errors.productText}
                    maxLength={60}
                    autoComplete="off"
                    helpText={priceTagHelp(form.productText, 'product price × quantity')}
                  />
                </FormLayout>
              </Card>
              <Card>
                <FormLayout>
                  <Text as="h3" variant="headingMd">Buy it now button</Text>
                  {form.pp.enabled ? (
                    <>
                      <TextField
                        label="Buy it now text"
                        value={form.pp.online.buttonText}
                        onChange={setPP(['online', 'buttonText'])}
                        error={errors.ppOnlineButton}
                        maxLength={60}
                        autoComplete="off"
                        helpText='Payment options are on, so this is the Pay Online button text. Prices: {prepaid_price} (after the prepaid discount), {price}, {saving}. E.g. "Buy it now {prepaid_price} Prepaid".'
                      />
                      <Checkbox label="Use this text on Shopify's Buy it now button" checked={form.pp.relabelBuyNow} onChange={setPP(['relabelBuyNow'])} />
                    </>
                  ) : form.pbBuyNowPlacement === 'replace' ? (
                    <Text as="p" tone="subdued">Buy it now is hidden while COD replaces it. Choose Above or Below Buy it now to keep it and change its text here.</Text>
                  ) : (
                    <TextField
                      label="Buy it now text"
                      value={form.pbBuyNowText}
                      onChange={set('pbBuyNowText')}
                      maxLength={60}
                      placeholder="Buy it now"
                      autoComplete="off"
                      helpText={'Shopify\'s Buy it now (still opens Shopify checkout). Empty = Shopify\'s text. Prices: {price} = product price × quantity, {cod_price}, {cod_fee}, {partial_cod_amount}. For {prepaid_price}, turn on Payment options with a prepaid discount.'}
                    />
                  )}
                  <TextField
                    label="Buy it now class (optional)"
                    value={form.pbBuyNowSelector}
                    onChange={set('pbBuyNowSelector')}
                    error={errors.pbBuyNowSelector}
                    placeholder=".product-form__buy-now"
                    monospaced
                    autoComplete="off"
                    helpText="Only if the text doesn't change, or Buy it now isn't hidden by Replace: your theme's Buy it now class or CSS selector. Empty = found automatically."
                  />
                </FormLayout>
              </Card>
              {placeDesign(true)}
            </>
          )}
        </BlockStack>
      );
    }
    if (id === 'payoptions') {
      return <PaymentOptionsSection form={form} set={set} setPP={setPP} errors={errors} money={money} />;
    }
    if (id === 'prepaid') {
      return <PrepaidSection form={form} setPP={setPP} errors={errors} currencyCode={data.currencyCode} status={prepaidStatus} dirty={dirty} />;
    }
    if (id === 'paydesign') {
      return <PaymentDesignSection form={form} setPP={setPP} errors={errors} />;
    }
    if (id === 'combo') {
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">The COD button on Build a Combo pages: where it goes next to the combo&apos;s Checkout, what it says, and its look.</Text>
          <Card>
            <FormLayout>
              <Text as="h3" variant="headingMd">Position</Text>
              <Checkbox label="Show COD on combo pages" helpText="A combo template can still hide it (combo builder → Behaviour)." checked={form.combo} onChange={set('combo')} />
              {form.combo && (
                <PlacementPicker
                  value={form.comboPlacement}
                  onChange={set('comboPlacement')}
                  buttons={codButtonLook(preview, 'combo')}
                  options={COMBO_PLACEMENT_OPTIONS}
                  where="combo pages"
                />
              )}
              {form.combo && form.comboPlacement === 'replace' && (
                <Text as="p" variant="bodySm" tone="subdued">Shoppers who want to pay online still can: the COD popup has a Pay online option.</Text>
              )}
            </FormLayout>
          </Card>
          {form.combo && (
            <>
              <Card>
                <FormLayout>
                  <Text as="h3" variant="headingMd">COD button text</Text>
                  <TextField label="Button text" value={form.comboText} onChange={set('comboText')} error={errors.comboText} maxLength={60} autoComplete="off" helpText={priceTagHelp(form.comboText, 'combo total', true)} />
                </FormLayout>
              </Card>
              {placeDesign(false)}
            </>
          )}
        </BlockStack>
      );
    }
    if (id === 'fee') {
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">An extra charge for paying in cash, added to COD orders only. Set a different fee for each order value range, e.g. no fee below ₹1,200 and 20% from ₹2,000.</Text>
          <Card>
            <FormLayout>
              <Checkbox label="Charge a COD fee" checked={form.codFeeEnabled} onChange={set('codFeeEnabled')} />
              {form.codFeeEnabled && (
                <>
                  <CodFeeTiersEditor rows={form.codFeeTiers} onChange={set('codFeeTiers')} currency={data.currencyCode} money={money} />
                  {errors.codFeeTiers && <InlineError message={errors.codFeeTiers} fieldID="codFeeTiers" />}
                  <TextField label="Fee title" value={form.codFeeLabel} onChange={set('codFeeLabel')} placeholder={COD_FEE_LABEL_DEFAULT} maxLength={40} error={errors.codFeeLabel} helpText="What shoppers see on the order summary line." autoComplete="off" />
                  <BlockStack gap="200">
                    <Text as="h3" variant="headingSm">Products with their own fee</Text>
                    <RefPicker type="product" value={form.codFeeOwnProducts} max={COD_PICK_MAX.products} onChange={set('codFeeOwnProducts')} />
                    {form.codFeeOwnProducts.length > 0 && (
                      <TextField
                        label="Their COD fee"
                        type="number"
                        min={0}
                        prefix={data.currencyCode}
                        value={form.codFeeOwnAmount}
                        onChange={set('codFeeOwnAmount')}
                        placeholder="0"
                        error={errors.codFeeOwnAmount}
                        helpText={`An order of only these products pays ${money(Number(form.codFeeOwnAmount) || 0)} instead of the order value fee. Mixed with other products, the order pays the higher of the two fees.`}
                        autoComplete="off"
                      />
                    )}
                  </BlockStack>
                  <Checkbox
                    label="Show fee to customers"
                    helpText={form.showCodFee ? 'Its own line in the COD popup\'s order summary. To show it on a COD button, put {cod_fee} or {cod_price} in the button text.' : 'Still charged, but shown inside one "Delivery charges" line in the COD popup.'}
                    checked={form.showCodFee}
                    onChange={set('showCodFee')}
                  />
                </>
              )}
            </FormLayout>
          </Card>
          {form.codFeeEnabled && <FeeSummary settings={preview} money={money} />}
        </BlockStack>
      );
    }
    if (id.startsWith('ship')) {
      const shipProps = { ship, setShip, shipErrors: shipErrs, cur: data.currencyCode, fmt: money };
      const body = id === 'shipping'
        ? <ShippingChargesSection form={form} set={set} errors={errors} {...shipProps} onModeChange={onShipMode} />
        : id === 'shipzones' ? <ShippingZonesSection {...shipProps} />
          : id === 'shiprules' ? <ShippingRulesSection {...shipProps} />
            : id === 'shipcharges' ? <ShippingExtraChargesSection {...shipProps} />
              : id === 'shipdates' ? <DeliveryDatesSection {...shipProps} />
                : id === 'shipblock' ? <DontDeliverSection {...shipProps} />
                  : <ShippingTestSection test={shipTest} setTest={setShipTest} cart={cart} setCart={setCart} result={shipResult} money={money} cur={data.currencyCode} />;
      return (
        <BlockStack gap="400">
          {data.shippingLoadError && <Banner tone="warning">{data.shippingLoadError}</Banner>}
          {body}
        </BlockStack>
      );
    }
    if (id === 'partial') {
      // The advance for a sample order, so the merchant sees what shoppers get.
      const sample = 1599;
      const sampleSettings = sanitizeCodSettings(toSettings(form));
      // Shipping + COD fee mode: the sample's charges under the one-price
      // shipping (dynamic shipping prices each order by its delivery option).
      const sampleCharges = codCharges(sampleSettings, sample);
      const advancedShipping = sampleSettings.shippingMode === 'advanced';
      const sampleSplit = partialCodSplit(sampleSettings.partialCod, sample, sampleCharges.total);
      const ruleMessage = fetcher.data?.success ? fetcher.data.partialCod?.message : null;
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">
            Shoppers pay a small advance online in your Shopify checkout and the rest when the order arrives. It shows as a second choice on the COD popup&apos;s review step, next to Cash on Delivery.
          </Text>
          {ruleMessage && <Banner tone="warning" title="The checkout payment rule isn't set up">{ruleMessage}</Banner>}
          <Card>
            <FormLayout>
              <Checkbox
                label="Offer Partial COD"
                checked={form.partialEnabled}
                onChange={set('partialEnabled')}
                helpText="The advance is paid with your online payment methods only: BRIX hides Cash on Delivery in that checkout."
              />
              {form.partialEnabled && (
                <>
                  <ChoiceList
                    title="Advance"
                    choices={[
                      { label: 'A fixed amount', value: 'fixed' },
                      { label: 'A percentage of the order', value: 'percent', helpText: 'Rounded up to the next rupee.' },
                      { label: 'Shipping + COD fee', value: 'charges', helpText: 'The shopper pays the order’s shipping and COD fee online, the items on delivery. An order with free shipping and no COD fee gets normal COD.' },
                    ]}
                    selected={[form.partialMode]}
                    onChange={([v]) => set('partialMode')(v)}
                  />
                  {form.partialMode === 'fixed' && <TextField label="Advance amount" type="number" min={1} value={form.partialAmount} onChange={set('partialAmount')} prefix={data.currencyCode} error={errors.partialAmount} autoComplete="off" />}
                  {form.partialMode === 'percent' && <TextField label="Advance percentage" type="number" min={1} max={90} value={form.partialPercent} onChange={set('partialPercent')} suffix="%" error={errors.partialPercent} autoComplete="off" />}
                  <Checkbox
                    label="Only offer part payment"
                    checked={form.partialOnly}
                    onChange={set('partialOnly')}
                    helpText={form.partialOnly
                      ? 'Shoppers must pay the advance online: full Cash on Delivery isn’t offered where Partial COD is. Orders outside the order values below still get normal COD.'
                      : 'Off: shoppers choose Cash on Delivery or Part payment.'}
                  />
                  <FormLayout.Group>
                    <TextField label="Offer from order value" type="number" min={0} value={form.partialMinOrder} onChange={set('partialMinOrder')} placeholder="No minimum" prefix={data.currencyCode} error={errors.partialMinOrder} autoComplete="off" />
                    <TextField label="Up to order value" type="number" min={0} value={form.partialMaxOrder} onChange={set('partialMaxOrder')} placeholder="No maximum" prefix={data.currencyCode} error={errors.partialMaxOrder} autoComplete="off" />
                  </FormLayout.Group>
                  <Text as="p" tone="subdued">
                    {form.partialMode === 'charges' && advancedShipping
                      ? 'Example: the advance is the shipping of the delivery option the shopper picks plus your COD fee.'
                      : sampleSplit
                        ? `Example: on a ₹${sample.toLocaleString('en-IN')} order${form.partialMode === 'charges' ? ` (₹${sampleCharges.shipping.toLocaleString('en-IN')} shipping + ₹${sampleCharges.codFee.toLocaleString('en-IN')} COD fee)` : ''}, the shopper pays ₹${sampleSplit.advance.toLocaleString('en-IN')} now and ₹${sampleSplit.balance.toLocaleString('en-IN')} on delivery.`
                        : form.partialMode === 'charges'
                          ? `Not offered on a ₹${sample.toLocaleString('en-IN')} order: it has no shipping charge or COD fee with your current settings, so it gets normal COD.`
                          : `Not offered on a ₹${sample.toLocaleString('en-IN')} order with these settings.`}
                  </Text>
                </>
              )}
            </FormLayout>
          </Card>
          <Card>
            <BlockStack gap="200">
              <Text as="h3" variant="headingMd">Show the amount on your COD buttons</Text>
              <Text as="p" tone="subdued">
                Put {'{partial_cod_amount}'} in a COD button&apos;s text (Cart drawer button, Product page button), e.g. &quot;Pay {'{partial_cod_amount}'} now, rest on delivery&quot;. It fills in what the shopper pays now for that cart or product, with your COD fee and flat shipping. Where part payment isn&apos;t offered, it shows the full amount.
              </Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="200">
              <Text as="h3" variant="headingMd">How the order looks in Shopify</Text>
              <Text as="p" tone="subdued">
                The checkout shows a one-time BRIX code that takes off everything except the advance. When the order comes in, BRIX adds a &quot;Balance payable on delivery&quot; line, so the order total is the full amount again and Shopify marks it Partially paid. It is tagged partial-cod. If that ever fails, the order is tagged partial-cod-check so you can look at it.
              </Text>
              <Text as="p" tone="subdued">
                Check with your shipping app that it collects the outstanding balance on delivery, and with your accountant how the code and balance line read on your invoices.
              </Text>
            </BlockStack>
          </Card>
        </BlockStack>
      );
    }
    if (id === 'fullpay') {
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">
            A choice on the COD popup&apos;s review step to pay the whole amount online. It opens your normal online checkout (Shopify, or Shiprocket where that&apos;s on), where your prepaid discount and shipping apply and there&apos;s no COD fee.
          </Text>
          <Card>
            <FormLayout>
              <Checkbox label="Offer “Pay full amount online”" checked={form.fullEnabled} onChange={set('fullEnabled')} />
              {form.fullEnabled && (
                <>
                  <FormLayout.Group>
                    <TextField label="Offer from order value" type="number" min={0} value={form.fullMinOrder} onChange={set('fullMinOrder')} placeholder="No minimum" prefix={data.currencyCode} error={errors.fullMinOrder} autoComplete="off" />
                    <TextField label="Up to order value" type="number" min={0} value={form.fullMaxOrder} onChange={set('fullMaxOrder')} placeholder="No maximum" prefix={data.currencyCode} error={errors.fullMaxOrder} autoComplete="off" />
                  </FormLayout.Group>
                  <Text as="p" variant="bodySm" tone="subdued">The order value is the COD order&apos;s total, with its shipping and COD fee (as for Partial COD).</Text>
                  <ChoiceList
                    title="Which products"
                    choices={[
                      { label: 'All products', value: 'all' },
                      { label: 'All except the ones I choose', value: 'except' },
                      { label: 'Only the ones I choose', value: 'only' },
                    ]}
                    selected={[form.fullMode]}
                    onChange={([v]) => set('fullMode')(v)}
                  />
                  {form.fullMode !== 'all' && (
                    <PicksField value={form.fullPicks} onChange={set('fullPicks')} error={errors.fullPicks} help="One product the rule leaves out hides the choice for the whole cart." />
                  )}
                  <Checkbox
                    label="Full payment only"
                    checked={form.fullOnly}
                    onChange={set('fullOnly')}
                    helpText={form.fullOnly
                      ? 'Where these rules match, shoppers can’t use Cash on Delivery or Part payment. Your COD buttons still show, so they learn this after entering their phone and address.'
                      : 'Off: it’s offered next to Cash on Delivery (and Part payment).'}
                  />
                </>
              )}
            </FormLayout>
          </Card>
        </BlockStack>
      );
    }
    if (id === 'eligibility') {
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">Which carts can use Cash on Delivery. Checked again on our server for every order.</Text>
          <Card>
            <FormLayout>
              <ExcludedTagsInput value={form.excludedProductTags} onChange={set('excludedProductTags')} />
              <ChoiceList
                title="When a cart contains an excluded product"
                choices={[
                  { label: 'Show COD as unavailable', value: 'unavailable', helpText: 'Greyed out, with "Not available for some items in your cart".' },
                  { label: 'Hide COD completely', value: 'hide', helpText: 'No COD button for that cart or product page.' },
                ]}
                selected={[form.excludedBehavior]}
                onChange={([v]) => set('excludedBehavior')(v)}
              />
            </FormLayout>
          </Card>
          <Card>
            <FormLayout>
              <Text as="h3" variant="headingMd">Unlisted products</Text>
              <Checkbox
                label="Allow COD on unlisted products"
                checked={form.unlistedAllow}
                onChange={set('unlistedAllow')}
                helpText={form.unlistedAllow
                  ? 'Shoppers who open an unlisted product can pay for it with COD.'
                  : "Unlisted is a Shopify product status: the product opens only from a direct link, not from search or collections. Off: COD isn't offered on its page, and COD orders with it are refused."}
              />
              {form.unlistedAllow && (
                <ChoiceList
                  title="Which unlisted products"
                  choices={[
                    { label: 'All unlisted products', value: 'all' },
                    { label: 'Only these', value: 'only', helpText: 'Other unlisted products stay without COD.' },
                  ]}
                  selected={[form.unlistedMode]}
                  onChange={([v]) => set('unlistedMode')(v)}
                />
              )}
              {form.unlistedAllow && form.unlistedMode === 'only' && (
                <PicksField value={form.unlistedPicks} onChange={set('unlistedPicks')} error={errors.unlistedPicks} help="Pick the unlisted products themselves, or collections they are in." />
              )}
            </FormLayout>
          </Card>
          <Card>
            <FormLayout>
              <Text as="h3" variant="headingMd">Order value</Text>
              <FormLayout.Group>
                <TextField label="Minimum order" type="number" min={0} value={form.minOrder} onChange={set('minOrder')} placeholder="No minimum" prefix={data.currencyCode} error={errors.minOrder} autoComplete="off" />
                <TextField label="Maximum order" type="number" min={0} value={form.maxOrder} onChange={set('maxOrder')} placeholder="No maximum" prefix={data.currencyCode} error={errors.maxOrder} autoComplete="off" />
              </FormLayout.Group>
              <TextField
                label="Message below the minimum"
                value={form.belowMinText}
                onChange={set('belowMinText')}
                placeholder="Available on orders from {amount}"
                maxLength={80}
                autoComplete="off"
                helpText="Shown on the greyed COD button. {amount} = the minimum, {remaining} = how much more to add, e.g. “Add {remaining} more to order”. Empty = “Available on orders from …” in the shopper’s language; your own words show as written."
              />
              <Checkbox
                label="Show “Pay online” when the order is outside these amounts"
                checked={form.rangePayOnline}
                onChange={set('rangePayOnline')}
                helpText={form.rangePayOnline ? 'The COD popup says why COD isn’t available and offers “Pay online”.' : 'Off: the COD popup shows only the reason and Close. Below the minimum, the cart drawer also hides its Checkout button, so shoppers can’t check out from it until they add more.'}
              />
            </FormLayout>
          </Card>
        </BlockStack>
      );
    }
    if (id === 'fraud') {
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">Stop fake and risky COD orders. Checked on our server for every order.</Text>
          <Card>
            <FormLayout>
              <Checkbox
                label="Verify phone with an SMS code (OTP)"
                helpText={data.sms.source === 'wallet'
                  ? (data.sms.configured ? 'Each code is one SMS sent by BRIX, paid from your OTP credits (Charges & rules → OTP SMS).' : 'Your OTP credits are used up, so no code is asked for. Buy more in Charges & rules → OTP SMS.')
                  : (data.sms.configured ? 'Each code is one SMS from your MSG91 account.' : 'Starts once SMS is set up. Message the BRIX team in the chat.')}
                checked={form.requireOtp}
                onChange={set('requireOtp')}
              />
              <SliderField label="COD orders per phone, per day" value={Number(form.dailyLimitPerPhone) || 1} min={1} max={50} onChange={(v) => set('dailyLimitPerPhone')(String(v))} helpText={errors.dailyLimitPerPhone} />
              <ChipInput
                label="Blocked PIN codes"
                value={form.blockedPincodes}
                onChange={set('blockedPincodes')}
                placeholder="Type or paste PIN codes, e.g. 744101"
                helpText="No COD for these areas. Paste a whole list at once."
                error={errors.blockedPincodes}
                isValid={(pin) => /^[1-9]\d{5}$/.test(pin)}
                splitOnSpace
              />
            </FormLayout>
          </Card>
        </BlockStack>
      );
    }
    if (id === 'popup') {
      const accent = form.sheetUseButton ? form.bg : form.sheetAccent;
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">How the Cash on Delivery checkout popup looks to shoppers.</Text>
          <Card>
            <FormLayout>
              <Text as="h3" variant="headingMd">Store logo</Text>
              <LogoUploader value={form.sheetLogo} onChange={set('sheetLogo')} error={errors.sheetLogo} />
              {form.sheetLogo && (
                <ButtonGroup variant="segmented">
                  {[['sm', 'Small'], ['md', 'Medium'], ['lg', 'Large']].map(([s, label]) => (
                    <Button key={s} size="slim" pressed={form.sheetLogoSize === s} onClick={() => set('sheetLogoSize')(s)}>{label}</Button>
                  ))}
                </ButtonGroup>
              )}
            </FormLayout>
          </Card>
          <Card>
            <FormLayout>
              <Text as="h3" variant="headingMd">Style</Text>
              <Checkbox label="Use my COD button colour" checked={form.sheetUseButton} onChange={set('sheetUseButton')} />
              {!form.sheetUseButton && <ColorField label="Popup colour" value={form.sheetAccent} onChange={set('sheetAccent')} />}
              {errors.sheetAccent && <Text as="p" tone="critical" variant="bodySm">{errors.sheetAccent}</Text>}
              <div className="cod-radius">
                {RADII.map((o) => (
                  <RadiusCard key={o.id} option={o} accent={HEX.test(accent) ? accent : '#111827'} active={form.sheetRadius === o.id} onPick={() => set('sheetRadius')(o.id)} />
                ))}
              </div>
              <Checkbox label="Show an order summary" checked={form.sheetSummary} onChange={set('sheetSummary')} />
              <Checkbox label="Show trust badges" checked={form.sheetTrust} onChange={set('sheetTrust')} />
              <TextField label="Thank-you message" value={form.sheetThanks} onChange={set('sheetThanks')} maxLength={120} placeholder="Thank you for shopping with us!" helpText="Shown when the order is placed." autoComplete="off" />
              <TextField
                label="Terms and conditions link"
                value={form.sheetTermsUrl}
                onChange={set('sheetTermsUrl')}
                error={errors.sheetTermsUrl}
                placeholder="/policies/terms-of-service"
                helpText={'Shoppers tick "I agree to the Terms and conditions" before placing a COD order. Leave empty for your store\'s Terms of service page, or use https://… or a page like /pages/terms.'}
                autoComplete="off"
              />
            </FormLayout>
          </Card>
          <PopupColorsCard form={form} setForm={setForm} errors={errors} />
        </BlockStack>
      );
    }
    if (id === 'form') return <PopupFormSection form={form} setForm={setForm} errors={errors} />;
    if (id === 'payonline') return <PayOnlineSection form={form} setForm={setForm} />;
    if (id === 'discounts') {
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">Whether a COD order gets the discounts the shopper&apos;s cart already has, the same way Shopify checkout gives them.</Text>
          <Card>
            <BlockStack gap="300">
              <Checkbox
                label="Apply the cart's discounts to COD orders"
                checked={form.cartDiscounts}
                onChange={set('cartDiscounts')}
                helpText={form.cartDiscounts
                  ? 'On: automatic discounts (including ones from discount apps) and discount codes already on the cart are applied. Shopify decides each one, as in checkout.'
                  : 'Off: COD orders get no automatic discounts and no codes from the cart. Shoppers pay the full price for Cash on Delivery.'}
              />
              <Text as="p" variant="bodySm" tone="subdued">
                Codes shoppers type in the popup follow the Coupons section. The online-payment (prepaid) discount never applies to COD, and combo box prices always do.
              </Text>
            </BlockStack>
          </Card>
        </BlockStack>
      );
    }
    if (id === 'coupons') {
      const offers = form.sheetOffers;
      const added = new Set(offers.map((o) => o.code.toLowerCase()));
      const known = new Map(data.couponOptions.map((o) => [o.code.toLowerCase(), o]));
      const choices = data.couponOptions.filter((o) => !added.has(o.code.toLowerCase()));
      const addOffer = (rawCode) => {
        const code = String(rawCode || '').trim();
        if (!/^[\w-]{1,60}$/.test(code)) { setOfferProblem('Codes use letters, numbers, - and _ only.'); return; }
        if (added.has(code.toLowerCase())) { setOfferProblem(`${code} is already in the list.`); return; }
        const match = known.get(code.toLowerCase());
        set('sheetOffers')([...offers, { code: match ? match.code : code, text: (match?.summary || match?.title || '').slice(0, 80) }]);
        setOfferDraft('');
        setOfferProblem('');
      };
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">Discount codes on COD orders. Shopify checks every code before the order is placed.</Text>
          <Card>
            <FormLayout>
              <Checkbox label="Allow discount codes on COD orders" checked={form.allowCoupons} onChange={set('allowCoupons')} />
              {form.allowCoupons && (
                <TextField
                  label="Most a code can take off" type="number" min={0} value={form.couponMaxDiscount} onChange={set('couponMaxDiscount')}
                  placeholder="No limit" prefix={data.currencyCode} error={errors.couponMaxDiscount} autoComplete="off"
                  helpText="A code worth more takes off exactly this much (shown as a fixed discount named after the code). Codes with a usage limit or once-per-customer rule are refused instead, so they can't be reused through COD."
                />
              )}
              {form.allowCoupons && <Checkbox label="Show a coupon field in the popup" checked={form.sheetCoupon} onChange={set('sheetCoupon')} />}
              {form.allowCoupons && form.sheetCoupon && (
                <>
                  <TextField label="Field text" value={form.sheetCouponLabel} onChange={set('sheetCouponLabel')} maxLength={40} placeholder="Have a coupon code?" autoComplete="off" />
                  <Checkbox label="Show the code box open" checked={form.sheetCouponOpen} onChange={set('sheetCouponOpen')} />
                </>
              )}
            </FormLayout>
          </Card>
          {form.allowCoupons && form.sheetCoupon && (
            <Card>
              <BlockStack gap="300">
                <InlineStack align="space-between"><Text as="h3" variant="headingMd">Suggested offers</Text><Text as="span" tone="subdued">{offers.length} of 5</Text></InlineStack>
                {offers.map((o, i) => (
                  <div key={o.code} className="cod-offer">
                    <span className="cod-offer-code">{o.code}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <TextField label={`Offer text for ${o.code}`} labelHidden value={o.text} onChange={(v) => set('sheetOffers')(offers.map((x, j) => (j === i ? { ...x, text: v } : x)))} maxLength={80} placeholder="What the shopper gets" autoComplete="off" />
                    </div>
                    <Button icon={DeleteIcon} variant="plain" tone="critical" accessibilityLabel={`Remove ${o.code}`} onClick={() => set('sheetOffers')(offers.filter((_, j) => j !== i))} />
                  </div>
                ))}
                {offers.length < 5 && (
                  <>
                    {choices.length > 0 && (
                      <Select
                        label="Add one of your Shopify codes"
                        options={[{ label: 'Choose a code…', value: '' }, ...choices.map((o) => ({ label: `${o.code} · ${o.title}`, value: o.code }))]}
                        value=""
                        onChange={(code) => code && addOffer(code)}
                      />
                    )}
                    <TextField
                      label="Or type a code"
                      value={offerDraft}
                      onChange={(v) => { setOfferDraft(v); setOfferProblem(''); }}
                      placeholder="e.g. WELCOME10"
                      error={offerProblem || undefined}
                      autoComplete="off"
                      connectedRight={<Button onClick={() => addOffer(offerDraft)} disabled={!offerDraft.trim()}>Add</Button>}
                    />
                  </>
                )}
              </BlockStack>
            </Card>
          )}
        </BlockStack>
      );
    }
    if (id === 'sms') {
      const st = data.secretsStatus || {};
      const own = st.msg91AuthKey?.set && st.msg91TemplateId?.set;
      const wallet = data.wallet;
      const rupees = (paise) => `₹${((Number(paise) || 0) / 100).toFixed(2)}`;
      let status;
      if (own) status = <Banner tone="success">Connected: OTP codes are sent from your MSG91 account.</Banner>;
      else if (wallet && wallet.balancePaise >= wallet.pricePaise) status = <Banner tone="success">OTP codes are sent by BRIX. About {Number(wallet.messagesLeft).toLocaleString('en-IN')} codes left.</Banner>;
      else if (wallet) status = <Banner tone="warning">Your OTP credits are used up, so shoppers are not asked for a code and phone numbers are not verified. Buy credits below to turn OTP back on.</Banner>;
      else if (data.sms.source === 'server') status = <Banner tone="info">OTP codes are sent from the BRIX server&apos;s MSG91 account.</Banner>;
      else status = <Banner tone="warning">No SMS provider yet, so shoppers aren&apos;t asked for an OTP.</Banner>;
      const packOptions = OTP_PACKS.map((p) => ({ label: `${p.codes.toLocaleString('en-IN')} codes · $${p.usd}`, value: String(p.codes) }));
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">The SMS that sends the 4-digit code shoppers enter to verify their phone (Fraud protection → Verify phone with an SMS code).</Text>
          <Card>
            <InlineStack align="space-between" blockAlign="center" gap="400" wrap={false}>
              <BlockStack gap="100">
                <InlineStack gap="200" blockAlign="center">
                  <Text as="h3" variant="headingMd">Phone verification (OTP)</Text>
                  <Badge tone={form.requireOtp ? 'success' : undefined}>{form.requireOtp ? 'On' : 'Off'}</Badge>
                </InlineStack>
                <Text as="p" variant="bodySm" tone="subdued">
                  {form.requireOtp ? 'Shoppers enter an SMS code before placing a COD order.' : 'Off: no code is asked and no SMS is sent, so no credits are used.'}
                </Text>
              </BlockStack>
              <Button
                role="switch"
                ariaChecked={form.requireOtp ? 'true' : 'false'}
                variant={form.requireOtp ? 'secondary' : 'primary'}
                tone={form.requireOtp ? 'critical' : undefined}
                onClick={() => set('requireOtp')(!form.requireOtp)}
              >
                {form.requireOtp ? 'Turn off' : 'Turn on'}
              </Button>
            </InlineStack>
          </Card>
          {status}
          {data.creditedCodes > 0 && (
            <Banner tone="success">{Number(data.creditedCodes).toLocaleString('en-IN')} OTP codes added to your credits.</Banner>
          )}
          {wallet && !own && (
            <Card>
              <BlockStack gap="300">
                <InlineStack align="space-between" blockAlign="start" gap="400" wrap={false}>
                  <Text as="h3" variant="headingMd">OTP credits</Text>
                  <div style={{ textAlign: 'right' }}>
                    <Text as="p" variant="headingLg">{Number(wallet.messagesLeft).toLocaleString('en-IN')} codes</Text>
                    <Text as="p" variant="bodySm" tone="subdued">{rupees(wallet.balancePaise)} balance</Text>
                  </div>
                </InlineStack>
                <Text as="p" tone="subdued">Prepaid: each code BRIX sends uses one credit (${OTP_USD_PER_CODE}, about ₹0.50). Codes are sent only while you have credits left.</Text>
                {wallet.error && <Banner tone="critical">Your credits could not be loaded. Reload the page.</Banner>}
                <InlineStack gap="200" blockAlign="end" wrap={false}>
                  <div style={{ flex: 1 }}>
                    <Select label="Buy credits" options={packOptions} value={otpPackCodes} onChange={setOtpPackCodes} />
                  </div>
                  <Button
                    variant="primary"
                    loading={otpFetcher.state !== 'idle'}
                    onClick={() => otpFetcher.submit(JSON.stringify({ intent: 'otp_buy', codes: Number(otpPackCodes) }), { method: 'post', encType: 'application/json' })}
                  >
                    Buy
                  </Button>
                </InlineStack>
                <Text as="p" variant="bodySm" tone="subdued">A one-time charge on your Shopify bill. You approve it on Shopify&apos;s page; the codes are added as soon as it&apos;s approved.</Text>
                {otpFetcher.data?.intent === 'otp_buy' && otpFetcher.data.success === false && (
                  <Banner tone="critical">{otpFetcher.data.error || 'Shopify’s payment page could not be opened. Please try again.'}</Banner>
                )}
                {otpFetcher.data?.intent === 'otp_buy' && otpFetcher.data.confirmationUrl && (
                  <Banner tone="info">
                    <InlineStack gap="200" blockAlign="center">
                      <Text as="p">Opening Shopify’s payment page…</Text>
                      <Button url={otpFetcher.data.confirmationUrl} target="_top">Open it</Button>
                    </InlineStack>
                  </Banner>
                )}
                <InlineStack>
                  <Button variant="plain" onClick={() => navigate('/app/cod/otp-activity')}>View OTP activity</Button>
                </InlineStack>
              </BlockStack>
            </Card>
          )}
          {/* Support: a demo call with the BRIX team (opens Calendly in a new tab). */}
          <Card>
            <BlockStack gap="200">
              <Text as="p">For any support queries</Text>
              <InlineStack>
                <Button url="https://calendly.com/d/d3rx-t58-th3/brix-product-demo" target="_blank" external>Book a demo now</Button>
              </InlineStack>
            </BlockStack>
          </Card>
          {/* MSG91 keys: only for a store that already saved its own (so they can be changed or removed). */}
          {own && (<>
          <Card>
            <FormLayout>
              <SecretField
                label="MSG91 auth key"
                value={form.msg91AuthKey}
                status={st.msg91AuthKey}
                onChange={set('msg91AuthKey')}
                error={errors.msg91AuthKey}
                helpText="MSG91 → Settings → API keys (Authkey)."
              />
              <SecretField
                label="OTP template ID"
                value={form.msg91TemplateId}
                status={st.msg91TemplateId}
                onChange={set('msg91TemplateId')}
                error={errors.msg91TemplateId}
                helpText="A DLT-approved MSG91 OTP template containing ##OTP##."
              />
              {!form.requireOtp && (
                <Text as="p" variant="bodySm" tone="subdued">Phone verification is off, so no codes are sent. Turn it on in Fraud protection.</Text>
              )}
            </FormLayout>
          </Card>
          <Text as="p" variant="bodySm" tone="subdued">Both keys are kept on the BRIX server and never shown again; you only see the last 4 characters.</Text>
          </>)}
        </BlockStack>
      );
    }
    if (id === 'tracking') {
      const st = data.secretsStatus || {};
      const savedTracking = data.settings?.tracking || {};
      const canTest = (savedTracking.ga4Id && st.ga4ApiSecret?.set) || (savedTracking.metaPixelId && st.metaCapiToken?.set);
      return (
        <BlockStack gap="400">
          <Text as="p" tone="subdued">COD orders skip Shopify checkout, so your Google and Meta apps don&apos;t see them. BRIX sends each step and every purchase.</Text>
          <Card>
            <FormLayout>
              <Text as="h3" variant="headingMd">Google Analytics 4</Text>
              <TextField label="Measurement ID" value={form.ga4Id} onChange={set('ga4Id')} error={errors.ga4Id} placeholder="G-XXXXXXXXXX" autoComplete="off" />
              <SecretField label="Measurement Protocol API secret" value={form.ga4ApiSecret} status={st.ga4ApiSecret} onChange={set('ga4ApiSecret')} error={errors.ga4ApiSecret} helpText="Recommended: sends purchases from the server, so ad blockers can't hide them." />
            </FormLayout>
          </Card>
          <Card>
            <FormLayout>
              <Text as="h3" variant="headingMd">Meta Pixel</Text>
              <TextField label="Pixel ID" value={form.metaPixelId} onChange={set('metaPixelId')} error={errors.metaPixelId} placeholder="123456789012345" autoComplete="off" inputMode="numeric" />
              <SecretField label="Conversions API access token" value={form.metaCapiToken} status={st.metaCapiToken} onChange={set('metaCapiToken')} error={errors.metaCapiToken} helpText="Recommended: sends purchases from the server." />
              <SecretField label="Test event code" value={form.metaTestCode} status={st.metaTestCode} onChange={set('metaTestCode')} error={errors.metaTestCode} placeholder="TEST12345" helpText="Only while testing. Remove it when you're done." />
              {form.partialEnabled && (
                <Checkbox
                  label="Send Partial COD orders to Meta as Purchase"
                  checked={form.partialCodPurchase}
                  onChange={set('partialCodPurchase')}
                  helpText={form.partialCodPurchase
                    ? 'BRIX sends each Partial COD order as a Purchase with its full value. Only for stores where no other app (like Shopify\'s Facebook & Instagram app) sends Meta the Shopify checkout purchase, or Meta counts the order twice.'
                    : 'Shopify checkout only sees the advance, so your Facebook & Instagram app tells Meta the order was worth the advance. BRIX adds the full value as the event "PartialCodOrder" (never a second Purchase). Tick this only if no other app sends Meta your Shopify checkout purchases.'}
                />
              )}
            </FormLayout>
          </Card>
          <Card>
            <FormLayout>
              <Select
                label="Product IDs sent with events"
                options={[{ label: 'Shopify catalog IDs', value: 'shopify' }, { label: 'Variant ID', value: 'variant' }, { label: 'SKU', value: 'sku' }]}
                value={form.metaContentId}
                onChange={set('metaContentId')}
              />
              <Checkbox label="Also send events to Google Tag Manager" checked={form.dataLayer} onChange={set('dataLayer')} />
              <InlineStack gap="200" blockAlign="center">
                <Button icon={SendIcon} onClick={sendTest} loading={testing} disabled={!canTest || dirty}>Send test events</Button>
                <Text as="span" variant="bodySm" tone="subdued">{dirty ? 'Save first, then test.' : canTest ? '' : 'Save an ID and its key to test.'}</Text>
              </InlineStack>
              {testResult && [['Google Analytics', testResult.ga4], ['Meta', testResult.meta]].map(([name, r]) => (
                <Banner key={name} tone={r.status === 'sent' ? 'success' : r.status === 'off' ? 'info' : 'critical'} title={name}>{r.message}</Banner>
              ))}
            </FormLayout>
          </Card>
        </BlockStack>
      );
    }
    // orders
    return (
      <BlockStack gap="400">
        <Text as="p" tone="subdued">Every COD order is tagged COD and BRIX-COD in Shopify, with its payment marked as pending.</Text>
        <Card>
          <FormLayout>
            <ChipInput label="Extra order tags" value={form.orderTags} onChange={set('orderTags')} placeholder="e.g. cod-verify" helpText="Press Enter or type a comma to add." isValid={(t) => /^[\w\- .:/]{1,40}$/.test(t)} />
            <TextField label="Message encouraging online payment" value={form.prepaidNudgeText} onChange={set('prepaidNudgeText')} maxLength={140} placeholder="Pay online for faster dispatch." helpText="Shown on the COD review step with a Pay online button." autoComplete="off" />
          </FormLayout>
        </Card>
      </BlockStack>
    );
  }

  const isActive = form.enabled;
  // The popup step the open section is about: its address form, or the prompt over the review.
  const step = open === 'form' ? 'address' : open === 'payonline' && form.prompt.enabled ? 'prompt' : 'review';
  const built = buildCodScreen({
    settings: preview, money, surface, cart, excludedOn, loader, device, picked, step,
    ship: shipResult, onPickDelivery: (option) => setShipTest((t) => ({ ...t, choice: { option } })),
  });
  const isDesktop = device === 'desktop';
  // Preview toggles for the product page picks, only while a rule uses them.
  const pickToggles = surface === 'product' && preview ? [
    preview.productButton.showOn.mode !== 'all' && ['show', 'Sample is a chosen product'],
    // The Buy it now position doesn't apply while payment options are on.
    !preview.productPayment?.enabled && preview.productButton.buyNowPlacement === 'some' && ['replace', 'Sample is in "Replace Buy it now on"'],
  ].filter(Boolean) : [];
  const sliderMax = cartSliderMax(preview);

  return (
    <Frame>
      <AppSaveBar id="cod-customize-save-bar" open={dirty} onSave={save} onDiscard={discard} saving={saving} />
      <style>{COD_ADMIN_CSS + COD_SETTINGS_CSS + COD_CUSTOMIZE_CSS + PAY_PREVIEW_CSS + SHIP_CSS}</style>
      {toast && <Toast content={toast.content} error={toast.error} onDismiss={() => setToast(null)} />}
      <div className="bcz">
        {/* ── Sidebar ── */}
        <div className="bcz-side">
          <div className="bcz-head">
            <div className="bcz-head-row">
              <button type="button" className="bcz-back" onClick={goBack} aria-label="Back to COD Checkout"><Icon source={ArrowLeftIcon} /></button>
              <span className="bcz-title">Customize COD</span>
              <button type="button" className={`bcz-pill${isActive ? ' is-on' : ''}`} onClick={() => set('enabled')(!isActive)} aria-pressed={isActive} title={isActive ? 'Click to turn COD off' : 'Click to turn COD on'} data-tour="cod-active">
                <span />{isActive ? 'Active' : 'Inactive'}
              </button>
            </div>
            {data.wallet && !data.wallet.error && (() => {
              const w = data.wallet;
              const low = Number(w.messagesLeft) <= 20;
              const amount = (Number(w.balancePaise) || 0) / 100;
              return (
                <button type="button" className={`bcz-credits${low ? ' is-low' : ''}`} onClick={() => { if (open !== 'sms') toggleSection('sms'); }} title="Open OTP SMS to recharge">
                  <span className="bcz-credits-l"><b>OTP credits ₹{Number.isInteger(amount) ? amount : amount.toFixed(2)}</b> <span>{Number(w.messagesLeft) > 0 ? `· ${w.messagesLeft} codes` : '· empty, recharge'}</span></span>
                  <span className="bcz-credits-add">+ Recharge</span>
                </button>
              );
            })()}
            {data.planState !== 'enabled' && <p className="bcz-note">Shoppers see COD on the Starter or Pro plan.</p>}
          </div>
          <div ref={listRef} className="bcz-list">
            {GROUPS.map((g) => (
              <div key={g.title}>
                <div className="bcz-group">{g.title}</div>
                {g.items.filter((item) => (!item.advanced || advanced) && (item.id !== 'sms' || smsShown)).map((item) => {
                  const isOpen = open === item.id;
                  const n = item.fields.filter((f) => errors[f]).length + (item.ship ? countShipErrors(shipErrs, item.ship) : 0);
                  const toggled = typeof item.toggle === 'function' ? item.toggle(form) : form[item.toggle];
                  return (
                    <div key={item.id} className="bcz-item" data-section={item.id} data-tour={`cod-section-${item.id}`}>
                      <button type="button" className={`bcz-row${isOpen ? ' is-open' : ''}`} aria-expanded={isOpen} onClick={() => toggleSection(item.id)} data-tour={`cod-section-${item.id}-toggle`}>
                        <span className="bcz-row-ic"><Icon source={item.icon} /></span>
                        <span className="bcz-row-l">{item.label}</span>
                        {n ? <span className="bcz-badge is-err">{n === 1 ? '1 error' : `${n} errors`}</span>
                          : item.toggle ? <span className={`bcz-badge${toggled ? ' is-on' : ''}`}>{toggled ? 'On' : 'Off'}</span> : null}
                        <span className="bcz-row-chev"><Icon source={ChevronDownIcon} /></span>
                      </button>
                      {isOpen && <div className="bcz-body">{sectionBody(item.id)}</div>}
                    </div>
                  );
                })}
              </div>
            ))}
            <div style={{ height: 32 }} />
          </div>
        </div>

        {/* ── Live preview ── */}
        <div className="bcz-main">
          <div className="bcz-bar">
            <span className="bcz-bar-l">Live preview</span>
            <div className="bcz-seg" role="tablist" aria-label="Preview screen">
              {SURFACES.map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={surface === id} className={surface === id ? 'is-on' : ''} onClick={() => showSurface(id)}>{label}</button>
              ))}
            </div>
            <div className="bcz-seg" aria-label="Device">
              {[['desktop', DesktopIcon, 'Desktop'], ['mobile', MobileIcon, 'Mobile']].map(([id, icon, label]) => (
                <button key={id} type="button" aria-pressed={device === id} aria-label={label} title={label} className={device === id ? 'is-on' : ''} onClick={() => setDevice(id)}><Icon source={icon} /></button>
              ))}
            </div>
            <div className="bcz-actions">
              <Button size="slim" onClick={discard} disabled={!dirty || saving}>Discard</Button>
              <span data-tour="cod-save" style={{ display: 'inline-flex' }}><Button size="slim" variant="primary" onClick={save} loading={saving} disabled={!dirty}>Save</Button></span>
            </div>
          </div>
          <div className="bcz-stage">
            <div className={`bcz-frame ${isDesktop ? 'is-desktop' : 'is-mobile'}`}>
              {isDesktop ? <div className="bcz-chrome"><i /><i /><i /><span /></div> : <div className="bcz-notch" />}
              <div ref={screenRef} className={`bcz-screen is-${surface}`}>
                {surface === 'drawer' ? built.screen : (
                  <div
                    ref={fitRef}
                    className="bcz-fit"
                    style={{ top: fit.top, left: fitPad, right: fitPad, transform: `scale(${fit.scale})` }}
                  >
                    {built.screen}
                  </div>
                )}
              </div>
            </div>
          </div>
          <div className="bcz-foot">
            {(() => {
              const note = built.caption || (built.rule ? built.rule.message : `Shopper pays ${money(built.total)} on delivery.`);
              return <span className="bcz-caption" title={note}>{note}</span>;
            })()}
            <div className="bcz-foot-c">
              {built.hasTags && surface !== 'sheet' && (
                <Checkbox label="Excluded product in cart" checked={excludedOn} onChange={setExcludedOn} />
              )}
              {pickToggles.map(([key, label]) => (
                <Checkbox key={key} label={label} checked={picked[key]} onChange={(on) => setPicked((p) => ({ ...p, [key]: on }))} />
              ))}
              <div className="bcz-cart">
                <span>Cart value</span>
                <input type="range" min={0} max={sliderMax} step={50} value={Math.min(cart, sliderMax)} onChange={(e) => setCart(Number(e.target.value))} aria-label="Cart value" />
                <b>{money(cart)}</b>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Frame>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
