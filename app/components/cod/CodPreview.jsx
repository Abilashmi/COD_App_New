/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
import { useEffect, useState } from 'react';
import { BlockStack, Box, ButtonGroup, Button, Card, Checkbox, InlineStack, RangeSlider, Text, TextField } from '@shopify/polaris';
import { belowMinMessage, checkCodRules, codButtonLook, codCharges, codFeeOf, codPriceValues, DEFAULT_COD_SETTINGS, fillPriceTags, fullPayFor } from '../../utils/cod.shared';
import { tagMoney } from '../../utils/price-tags.shared.js';
import { codButtonColors, codButtonType, codDrawerLayout, codDrawerSize, codFeeLabel } from './codButtonLook';
import { PaymentOptionsScreen } from './PaymentOptionsPreview';
import { prepaidUsable, productPaymentPricing } from '../../utils/product-payment.shared';
import { sanitizeContinueShopping, continueShoppingStyle } from '../../utils/continue-shopping.shared.js';
import { COD_FIELD_DEFAULTS, COD_FORM_OPTIONAL, DEFAULT_COD_FORM, codFieldLabel, sanitizeFormOrder } from '../../utils/cod-checkout.shared.js';

const SURFACES = [
  { id: 'drawer', label: 'Cart drawer' },
  { id: 'product', label: 'Product page' },
  { id: 'sheet', label: 'COD checkout' },
];

// A COD button's text with its price tags filled in for `price`, as the storefront does.
function codText(settings, text, price, money) {
  return fillPriceTags(text, codPriceValues(price, codFeeOf(settings, price), settings), tagMoney(money));
}

// The drawer's Checkout text, as the storefront fills it (brix_cod.js
// checkoutLabel): the online price = the cart after the prepaid discount
// (Prepaid discount switch on), so {price} and {prepaid_price} both show it,
// {saving} what it takes off; COD never gets it ({cod_price} = cart + fee).
function checkoutText(settings, text, cart, money) {
  const pp = settings.productPayment || {};
  const prepaid = prepaidUsable(pp) && pp.prepaid?.enabled ? pp.prepaid : null;
  const pr = productPaymentPricing({ unitPrice: cart, prepaid });
  const fee = codFeeOf(settings, cart);
  return fillPriceTags(text, {
    ...codPriceValues(cart, fee, settings),
    price: pr.online,
    prepaid_price: pr.online,
    saving: pr.savings > 0 ? pr.savings : null,
  }, tagMoney(money));
}

// The popup's own colours (settings.sheet.colors) as the preview's CSS
// variables; on = at least one is set ('' = as designed).
function sheetColorVars(colors) {
  const c = colors || {};
  return {
    on: Object.values(c).some(Boolean),
    vars: { '--pv-bg': c.background || '#fff', '--pv-tx': c.text || '#111827', '--pv-mu': c.muted || '#6b7280', '--pv-fb': c.fieldBg || '#fff', '--pv-bd': c.border || '#e5e7eb' },
  };
}

// The address step as the merchant set the form up (settings.form): built-in
// fields in their order (PIN code and City side by side when next to each
// other), then the merchant's own fields.
function AddressStep({ settings }) {
  const form = settings.form || DEFAULT_COD_FORM;
  const shown = (k) => !COD_FORM_OPTIONAL.includes(k) || form.fields?.[k]?.show !== false;
  const order = sanitizeFormOrder(form.order).filter(shown);
  const field = (k) => (
    <div key={k} className="cod-pv-f">
      <span>{codFieldLabel(form, k)}</span>
      <i className={k === 'state' ? 'sel' : ''}>{form.fields?.[k]?.placeholder || COD_FIELD_DEFAULTS[k].placeholder}</i>
    </div>
  );
  const rows = [];
  for (let i = 0; i < order.length; i += 1) {
    const k = order[i];
    const next = order[i + 1];
    if ((k === 'pincode' && next === 'city') || (k === 'city' && next === 'pincode')) {
      rows.push(<div key={k} className="cod-pv-two">{field(k)}{field(next)}</div>);
      i += 1;
    } else rows.push(field(k));
  }
  const optional = <em> (optional)</em>;
  return (
    <>
      <b className="cod-pv-title">Delivery address</b>
      <div className="cod-pv-ttl">Deliver to</div>
      <div className="cod-pv-fm">
        <div className="cod-pv-f"><span>Mobile number</span><i>+91</i></div>
        {rows}
        {(form.custom || []).map((c) => (c.type === 'checkbox'
          ? <div key={c.id} className="cod-pv-agr"><span className="cod-pv-box off" aria-hidden="true" />{c.label}{!c.required && optional}</div>
          : (
            <div key={c.id} className="cod-pv-f">
              <span>{c.label}{!c.required && optional}</span>
              <i className={c.type === 'select' ? 'sel' : ''}>{c.placeholder || (c.type === 'select' ? 'Choose…' : '')}</i>
            </div>
          )))}
      </div>
      <div className="cod-pv-place">Continue</div>
    </>
  );
}

// "Pay online and save ₹X?" over the review step (settings.prepaidPrompt),
// with the saving brix_cod.js works out: the COD fee, plus the prepaid
// discount where the store's checkout gives it (not Razorpay Magic Checkout).
export function prepaidPromptPreview(settings, cart, charges, total, money) {
  const p = settings.prepaidPrompt;
  if (!p?.enabled) return null;
  const pp = settings.productPayment || {};
  const prepaid = settings.payOnlineVia !== 'razorpay' && prepaidUsable(pp) && pp.prepaid?.enabled ? pp.prepaid : null;
  const discount = prepaid ? productPaymentPricing({ unitPrice: cart, prepaid }).savings || 0 : 0;
  const saving = Math.round(((charges.codFee || 0) + discount) * 100) / 100;
  if (p.onlyWithSaving && !(saving > 0)) return { saving, skipped: true };
  const vars = { saving: money(saving), cod_fee: money(charges.codFee || 0), total: money(total) };
  const fill = (s) => String(s || '').replace(/\{(saving|cod_fee|total)\}/g, (m, k) => vars[k]);
  return { saving, title: fill(saving > 0 ? p.title : p.titleNoSaving), text: fill(p.text), payText: fill(p.payText), codText: fill(p.codText) };
}

// The combo page's COD text (brix_cod.js comboButton label): {prepaid_price}
// / {saving} = the sample combo after the prepaid discount (a combo with no
// offer or discount of its own, which is when the storefront shows them).
function comboCodText(settings, text, price, money) {
  const pp = settings.productPayment || {};
  const prepaid = prepaidUsable(pp) && pp.prepaid?.enabled ? pp.prepaid : null;
  const pr = productPaymentPricing({ unitPrice: price, prepaid });
  return fillPriceTags(text, {
    ...codPriceValues(price, codFeeOf(settings, price), settings),
    prepaid_price: pr.online,
    saving: pr.savings > 0 ? pr.savings : null,
  }, tagMoney(money));
}

const COMBO_PLACEMENT_NOTE = {
  replace: 'Checkout is hidden and COD takes its place. Shoppers can still pay online from the COD popup.',
  above: 'Cash on Delivery comes before the combo\'s Checkout button.',
  below: 'Cash on Delivery comes after the combo\'s Checkout button.',
};

const PLACEMENT_NOTE = {
  replace: 'Checkout is hidden while Cash on Delivery can be used. Shoppers can still pay online from the COD popup, and Checkout comes back for carts that can\'t use COD.',
  above: 'Cash on Delivery sits above your drawer\'s Checkout button.',
  below: 'Cash on Delivery sits below your drawer\'s Checkout button.',
};

function CashIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 12h.01M18 12h.01" />
    </svg>
  );
}

// The product page mock is a ~360px phone shown at 80%, so storefront px
// sizes (brix_cod.js buttonHtml) are drawn at this scale. The cart drawer
// preview is drawn at real size.
const PHONE_SCALE = 0.8;

// The storefront COD button, drawn the way brix_cod.js draws it, in the look
// of its place (`look`, from codButtonLook; default the cart drawer's). With
// `size` it uses the storefront's exact sizes, at `scale`.
export function CodButton({ settings, look: placeLook, label, sub, disabled, size, scale = PHONE_SCALE }) {
  const look = placeLook || codButtonLook(settings, 'drawer');
  const px = (n) => `${Math.round(n * scale * 10) / 10}px`;
  const sized = size ? {
    margin: `${px(size.marginTop)} 0 ${px(size.marginBottom)}`,
    padding: `${px(size.paddingY)} ${px(size.paddingX)}`,
    borderRadius: px(size.radius),
  } : null;
  return (
    <div className="cod-pv-btn" style={{ ...codButtonColors(look), ...codButtonType(look, size ? scale : 1), opacity: disabled ? 0.5 : 1, ...sized }}>
      <span className="cod-pv-btn-l">{look.icon !== false && <CashIcon size={size ? 18 * scale : 16} />}{label}</span>
      {sub ? <span className="cod-pv-btn-s" style={{ textTransform: 'none', letterSpacing: 'normal', ...(size ? { fontSize: px(11.5) } : null) }}>{sub}</span> : null}
    </div>
  );
}

function Hidden({ children }) {
  return <div className="cod-pv-hidden">{children}</div>;
}

// Black or white text, whichever reads better on the colour (same rule as brix_cod.js).
function readableOn(hex) {
  const h = hex.length === 4 ? hex.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3') : hex;
  const c = [1, 3, 5].map((i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 0.4 ? '#111827' : '#ffffff';
}

// Same deal label as the storefront ticket strip (brix_cod.js offerBadge).
function offerBadge(text) {
  const t = String(text || '');
  let m = /(\d{1,3}(?:\.\d+)?)\s?%/.exec(t);
  if (m) return `${m[1]}% OFF`;
  m = /(₹|rs\.?|inr|\$|€|£)\s?([\d,]+(?:\.\d+)?)/i.exec(t);
  if (m) return `${/^(rs|inr)/i.test(m[1]) ? '₹' : m[1]}${m[2].replace(/\.0+$/, '')} OFF`;
  if (/free\s*ship/i.test(t)) return 'FREE SHIP';
  return 'OFFER';
}

// Dynamic shipping's delivery options in the popup (brix_cod.js deliveryBlock),
// for the Test calculator's address and cart. `onPick` previews another option.
function DeliveryPicker({ ship, money, onPick }) {
  const sel = ship.selected;
  const many = ship.options.length > 1;
  return (
    <div className="cod-pv-dlv">
      <span className="cod-pv-ttl">Delivery</span>
      {ship.options.map((o) => {
        const when = o.dates ? (o.description ? '' : 'Pick a delivery day') : o.eta ? `Arrives ${/^(Today|Tomorrow)$/.test(o.eta.label) ? o.eta.label.toLowerCase() : o.eta.label}` : '';
        return (
          <button type="button" key={o.id} className={`cod-pv-dlo${many && o.id === sel?.id ? ' on' : ''}`} onClick={() => onPick?.(o.id)} disabled={!many}>
            {many ? <i className="cod-pv-rd" aria-hidden="true" /> : null}
            <span className="cod-pv-dlo-t"><b>{o.name}</b>{[o.description, when].filter(Boolean).join(' · ')}</span>
            <b className={o.price > 0 ? undefined : 'cod-pv-free'}>{o.price > 0 ? money(o.price) : 'Free'}</b>
          </button>
        );
      })}
      {sel?.dates && <div className="cod-pv-dts">{sel.dates.slice(0, 5).map((x) => <span key={x.date} className={x.date === ship.date ? 'on' : undefined}>{x.label}</span>)}</div>}
      {sel?.slots && <div className="cod-pv-dts">{sel.slots.map((s) => <span key={s.id} className={s.id === ship.slot ? 'on' : undefined}>{s.label}</span>)}</div>}
      {sel?.freeIn > 0 && <div className="cod-pv-fsh">Add {money(sel.freeIn)} more for free shipping</div>}
    </div>
  );
}

function BrixMark({ height }) {
  return <img src="/brix-logo.png" alt="BRIX" style={{ height, width: 'auto', display: 'block' }} />;
}

// Example cart value: ₹1,299 (the order summary's example), unless that's outside the merchant's limits.
export function suggestedValue(s) {
  let v = 1299;
  if (s.minOrder > 0 && v < s.minOrder) v = Math.ceil(s.minOrder * 1.6 / 50) * 50;
  if (s.maxOrder > 0 && v > s.maxOrder) v = Math.floor(s.maxOrder / 50) * 50;
  return v;
}

// Two sample items that always add up to the cart value being tried.
function sampleItems(cart) {
  const second = cart >= 600 ? 300 : Math.round(cart * 0.4);
  return [
    { name: 'Classic Cotton Tee', variant: 'Black / M', tint: 'linear-gradient(135deg,#c7d2fe,#eef2ff)', price: cart - second },
    { name: 'Canvas Tote Bag', variant: 'Natural', tint: 'linear-gradient(135deg,#fde68a,#fffbeb)', price: second },
  ];
}

// A theme cart drawer (Dawn-like) sliding over the storefront, with the COD
// button where the merchant put it.
function DrawerScreen({ settings, money, cart, codState, hiddenWhy }) {
  const placement = settings.drawerPlacement || 'above';
  const { where, showCheckout, codFirst } = codDrawerLayout(placement, codState);
  const cod = codState ? (
    <CodButton
      key="cod"
      settings={settings}
      label={codText(settings, settings.buttons.drawerText, cart, money)}
      sub={codState.reason || ''}
      disabled={Boolean(codState.reason)}
      size={codDrawerSize(settings, where)}
      scale={1}
    />
  ) : null;
  const checkoutLabel = settings.drawerCheckoutText ? checkoutText(settings, settings.drawerCheckoutText, cart, money) : 'Check out';
  const checkout = showCheckout ? <div key="co" className="bcod-dr-checkout">{checkoutLabel}</div> : null;
  // Continue shopping around the Pay now + COD pair (brix_cod.js paintContinue).
  const cont = sanitizeContinueShopping(settings.drawerContinue);
  const contOn = cont.enabled && settings.enabled && settings.surfaces?.drawer !== false;
  const contBtn = contOn ? (
    <div key="cs" className="bcod-dr-continue" style={{ ...continueShoppingStyle(cont), [cont.placement === 'above' ? 'marginBottom' : 'marginTop']: 10 }}>{cont.text}</div>
  ) : null;
  const items = sampleItems(cart);
  return (
    <div className="bcod-dr-stage" data-placement={placement}>
      <div className="bcod-dr-store" aria-hidden="true">
        <i className="bcod-dr-store-h" />
        <i className="bcod-dr-store-hero" />
        <span className="bcod-dr-store-grid"><i /><i /></span>
      </div>
      <div className="bcod-dr" role="img" aria-label={`Cart drawer preview, Cash on Delivery ${codState ? (placement === 'replace' && showCheckout ? 'above Checkout' : `${placement} Checkout`) : 'hidden'}`}>
        <div className="bcod-dr-h">
          <b>Your cart</b>
          <span className="bcod-dr-count">2</span>
          <span className="bcod-dr-x" aria-hidden="true">✕</span>
        </div>
        <div className="bcod-dr-items">
          {items.map((it) => (
            <div key={it.name} className="bcod-dr-item">
              <span className="bcod-dr-thumb" style={{ background: it.tint }} />
              <span className="bcod-dr-meta">
                <b>{it.name}</b>
                <span>{it.variant}</span>
                <span className="bcod-dr-qty" aria-hidden="true"><i>−</i>1<i>+</i></span>
              </span>
              <b className="bcod-dr-num">{money(it.price)}</b>
            </div>
          ))}
        </div>
        <div className="bcod-dr-foot">
          <div className="bcod-dr-sub"><span>Subtotal</span><b>{money(cart)}</b></div>
          <p className="bcod-dr-note">Taxes and shipping calculated at checkout</p>
          <div className="bcod-dr-btns">
            {cont.placement === 'above' && contBtn}
            {codFirst ? [cod, checkout] : [checkout, cod]}
            {cont.placement !== 'above' && contBtn}
          </div>
          {!codState && hiddenWhy ? <span className="bcod-dr-hidden">COD hidden · {hiddenWhy}</span> : null}
        </div>
      </div>
    </div>
  );
}

// The sample product stands for a chosen product or another one: does
// Product page → Which product pages leave it without COD?
function sampleLeftOut(settings, picked) {
  const mode = settings.productButton?.showOn?.mode || 'all';
  return mode === 'only' ? !picked.show : mode === 'except' && Boolean(picked.show);
}

/**
 * The preview screen for one surface (drawer | product | sheet), plus what the
 * simulator needs. Plain function so the COD customizer can frame it its own way.
 * `ship` = dynamic shipping's quoteShipping() result for the sample address and
 * cart (null under one-price shipping); `onPickDelivery(optionId)` picks another option.
 * `picked` = whether the sample product is among the merchant's product page
 * picks: { show } (Which product pages), { replace } (Replace it on some products).
 */
// step (the popup): review (default) | address (the address form) | prompt
// (review with "Pay online and save?" over it).
export function buildCodScreen({ settings, money, surface, cart, excludedOn = false, loader = false, device = 'desktop', ship = null, onPickDelivery, picked = {}, step = 'review' }) {
  const hasTags = settings.excludedProductTags.length > 0;
  const excluded = hasTags && excludedOn;
  // The popup opens from every place, so its preview isn't tied to one
  // place's on/off switch (turning the cart drawer off must not make the
  // popup, or the charges and rules shown in it, look off).
  const ruleSurface = surface === 'sheet' ? undefined : surface;
  const anywhere = Object.values(settings.surfaces || {}).some((on) => on !== false);
  // Dynamic shipping refuses COD at review when it doesn't deliver to the address (cod.server.js quoteCod).
  const shipRule = surface !== 'sheet' || !ship ? null
    : ship.blocked ? { code: 'not_deliverable', message: ship.blocked.message }
      : !ship.noShipping && !ship.options.length ? { code: 'no_delivery_option', message: 'No delivery option is available for this address and cart right now. Please try another address, or pay online.' }
        : null;
  const rule = surface === 'sheet' && settings.enabled && !anywhere
    ? { code: 'cod_disabled', message: 'COD is turned off on the cart drawer, product pages and combo pages, so shoppers can’t open this.' }
    : excluded
    ? checkCodRules({ settings, subtotal: cart, surface: ruleSurface, format: money, productTags: [settings.excludedProductTags[0]] })
    : checkCodRules({ settings, subtotal: cart, surface: ruleSurface, format: money }) || shipRule;
  const charges = codCharges(settings, cart, ship && !ship.blocked ? (ship.selected?.price ?? 0) : null);
  const total = cart + charges.total;
  const surfaceOff = settings.surfaces[ruleSurface] === false;
  const minMaxReason = rule && (rule.code === 'below_min' || rule.code === 'above_max')
    ? (rule.code === 'below_min' ? belowMinMessage(settings, cart, money) : `Available on orders up to ${money(settings.maxOrder)}`)
    : '';
  const feeShown = settings.showCodFee !== false;
  const toFreeShipping = settings.shippingFee > 0 && settings.freeShippingAbove > 0 && cart < settings.freeShippingAbove
    ? settings.freeShippingAbove - cart : 0;

  const look = settings.sheet || {};
  const accent = look.accent || settings.buttons.bg;
  const accentFg = look.accent ? readableOn(look.accent) : settings.buttons.color;

  let screen;
  let caption = null;
  if (surface === 'drawer') {
    let codState = null;
    let hiddenWhy = '';
    if (!settings.enabled) hiddenWhy = 'COD is off';
    else if (surfaceOff) hiddenWhy = 'cart drawer is turned off';
    else if (excluded && settings.excludedBehavior === 'hide') hiddenWhy = 'cart has an excluded product';
    else if (excluded) codState = { reason: 'Not available for some items in your cart' };
    else if (minMaxReason) codState = { reason: minMaxReason, hideCheckout: rule.code === 'below_min' && settings.rangePayOnline === false };
    else codState = { sub: '' }; // no fee line under the button: {cod_fee} / {cod_price} in its text show the fee
    screen = <DrawerScreen settings={settings} money={money} cart={cart} codState={codState} hiddenWhy={hiddenWhy} />;
    caption = codState ? PLACEMENT_NOTE[settings.drawerPlacement || 'above'] : null;
    if (codState?.hideCheckout) caption = 'Below the minimum: Checkout is hidden too, so shoppers add more to order.';
    else if (codState?.reason && settings.drawerPlacement === 'replace') caption = 'COD can\'t be used for this cart, so Checkout stays and COD shows as unavailable above it.';
  } else if (surface === 'product' && settings.productPayment?.enabled) {
    // Payment options on: they replace the plain product page COD button.
    screen = <PaymentOptionsScreen settings={settings} money={money} phone={device === 'mobile'} codHere={!sampleLeftOut(settings, picked)} />;
    caption = 'Sample product. Click a card, size or quantity to try it. Shoppers see the prepaid offer only once the discount is active in Shopify.';
  } else if (surface === 'product') {
    const pb = { ...DEFAULT_COD_SETTINGS.productButton, ...(settings.productButton || {}) };
    const hideForTag = excluded && settings.excludedBehavior === 'hide';
    const showMode = pb.showOn?.mode || 'all';
    const leftOut = sampleLeftOut(settings, picked);
    const codHidden = !settings.enabled || surfaceOff || hideForTag || leftOut;
    let why = settings.enabled ? 'product pages are turned off' : 'COD is off';
    if (settings.enabled && !surfaceOff && hideForTag) why = 'excluded product';
    else if (settings.enabled && !surfaceOff && leftOut) why = showMode === 'only' ? 'not one of the products you chose' : 'one of the products you left out';
    screen = (
      <div className="cod-scr">
        <div className="cod-scr-img"><span /></div>
        <div className="cod-scr-body">
          <b className="cod-scr-title">Classic Cotton Tee</b>
          <b className="cod-scr-price">{money(cart)}</b>
          <div className="cod-scr-sizes" aria-hidden="true"><span>S</span><span className="on">M</span><span>L</span><span>XL</span></div>
          <div className="cod-scr-buys">
            <div className="cod-scr-atc">Add to cart</div>
            {(() => {
              // Where COD sits next to Buy it now (Customize COD → Product page), as on the storefront.
              const place = pb.buyNowPlacement === 'some'
                ? (picked.replace ? 'replace' : pb.restPlacement === 'below' ? 'below' : 'above')
                : pb.buyNowPlacement || (pb.replaceBuyNow === false ? 'above' : 'replace');
              const cod = codHidden ? <Hidden key="cod">COD button hidden: {why}</Hidden>
                : <CodButton key="cod" settings={settings} look={codButtonLook(settings, 'product')} label={codText(settings, settings.buttons.productText, cart, money)} sub={excluded ? 'Not available for this product' : ''} disabled={excluded} size={pb} />;
              // Buy it now is only hidden while a usable COD button replaces it, as on the storefront.
              const bin = (codHidden || excluded || place !== 'replace') && (
                <div key="bin" className="cod-scr-bin">
                  {pb.buyNowText ? fillPriceTags(pb.buyNowText, { ...codPriceValues(cart, codFeeOf(settings, cart), settings), prepaid_price: cart }, tagMoney(money)) : 'Buy it now'}
                </div>
              );
              return place === 'below' ? [bin, cod] : [cod, bin];
            })()}
          </div>
        </div>
      </div>
    );
  } else if (surface === 'combo') {
    // A combo page's bottom bar: Checkout plus the COD button in its own look
    // (combo-page.js draws it the same way, from BrixCod.comboButton()).
    const comboLook = codButtonLook(settings, 'combo');
    const codHidden = !settings.enabled || surfaceOff;
    // Where COD sits next to the combo's Checkout (COD → Customize → Combo page).
    const comboPlace = settings.comboPlacement || 'below';
    const comboCheckout = codHidden || comboPlace !== 'replace' ? <div key="co" className="cod-scr-combo-co">Checkout</div> : null;
    const comboCod = codHidden
      ? <Hidden key="cod">COD button hidden: {settings.enabled ? 'combo pages are turned off' : 'COD is off'}</Hidden>
      : <CodButton key="cod" settings={settings} look={comboLook} label={comboCodText(settings, settings.buttons.comboText || 'Cash on Delivery', cart, money)} size={{ marginTop: 0, marginBottom: 0, paddingY: 12, paddingX: 18, radius: comboLook.radius }} />;
    screen = (
      <div className="cod-scr cod-scr-combo">
        <div className="cod-scr-combo-h"><b>Build your combo</b><span>Pick 3 and save</span></div>
        <div className="cod-scr-combo-grid" aria-hidden="true">
          {['#c7d2fe', '#fde68a', '#bbf7d0'].map((c) => <span key={c} style={{ background: `linear-gradient(135deg, ${c}, #fff)` }}><i /></span>)}
        </div>
        <div className="cod-scr-combo-bar">
          <div className="cod-scr-combo-total"><span>Final</span><b>{money(cart)}</b></div>
          <div className="cod-scr-combo-btns">
            {comboPlace === 'below' ? [comboCheckout, comboCod] : [comboCod, comboCheckout]}
          </div>
        </div>
      </div>
    );
    caption = codHidden ? null : COMBO_PLACEMENT_NOTE[comboPlace];
  } else {
    const head = (
      <div className="cod-pv-top">
        {look.logo ? <img className={`cod-pv-logo ${look.logoSize || 'md'}`} src={look.logo} alt="Store logo" /> : <b>Review your order</b>}
        <span className="cod-pv-tag"><CashIcon size={11} />COD</span>
      </div>
    );
    const colors = sheetColorVars(look.colors);
    const prompt = step === 'prompt' && !rule && !loader ? prepaidPromptPreview(settings, cart, charges, total, money) : null;
    if (step === 'address' && !loader) caption = 'The address step. Shoppers with a saved address see it as a card; your own fields stay shown under it.';
    else if (prompt?.skipped) caption = 'Paying online saves nothing on this order, so shoppers aren’t asked.';
    else if (prompt) caption = 'Asked once, when the shopper taps Place COD order. The saving counts the COD fee, and the prepaid discount once it’s active in Shopify.';
    screen = (
      <div className={`cod-scr cod-scr-sheet rad-${look.radius || 'rounded'}${colors.on ? ' pv-colored' : ''}`} style={{ '--acc': accent, '--acc-fg': accentFg, ...colors.vars }}>
        <div className="cod-scr-dim" />
        <div className="cod-pv-panel">
          <div className="cod-pv-grab" />
          {head}
          {loader ? (
            <div className="cod-pv-loader">
              <div className="cod-pv-loader-m"><BrixMark height={30} /></div>
              <div className="cod-pv-loader-bar"><i /></div>
              <span>Checking Cash on Delivery…</span>
            </div>
          ) : step === 'address' ? (
            <AddressStep settings={settings} />
          ) : (
            <>
              {look.logo && <b className="cod-pv-title">Review your order</b>}
              {rule ? (
                <>
                  <div className="cod-pv-err">{rule.message}</div>
                  <div className="cod-pv-sec">Pay online</div>
                </>
              ) : (
                <>
                  {settings.allowCoupons && look.showCoupon !== false && (
                    look.couponOpen
                      ? <div className="cod-pv-cpn open"><span>Enter coupon code</span><b className="cod-pv-go">APPLY</b></div>
                      : <div className="cod-pv-cpn"><span>{look.couponLabel || 'Have a coupon code?'}</span><b>Add</b></div>
                  )}
                  {settings.allowCoupons && look.showCoupon !== false && (look.offers || []).slice(0, 2).map((o) => (
                    <div key={o.code} className="cod-pv-ofr">
                      <span className="cod-pv-ofr-l"><span>{offerBadge(o.text)}</span></span>
                      <span className="cod-pv-ofr-r"><span className="cod-pv-ofr-h"><b>{o.code}</b><b className="cod-pv-go">APPLY</b></span>{o.text ? <span className="cod-pv-ofr-t">{o.text}</span> : null}</span>
                    </div>
                  ))}
                  <div className="cod-pv-rows">
                    <div><span>Items</span><span>{money(cart)}</span></div>
                    {!feeShown && charges.codFee > 0 ? (
                      <div><span>Delivery charges</span><span>{money(charges.total)}</span></div>
                    ) : (
                      <>
                        <div><span>Shipping</span><span>{charges.shipping > 0 ? money(charges.shipping) : <b className="cod-pv-free">Free</b>}</span></div>
                        {charges.codFee > 0 && <div><span>{codFeeLabel(settings)}</span><span>{money(charges.codFee)}</span></div>}
                      </>
                    )}
                    <div className="cod-pv-tot"><span>Pay on delivery</span><span>{money(total)}</span></div>
                  </div>
                  {ship && ship.options.length > 0 && <DeliveryPicker ship={ship} money={money} onPick={onPickDelivery} />}
                  {/* The popup drops the nudge when "Pay full amount online" is a choice. */}
                  {settings.prepaidNudgeText && !fullPayFor({ fullPay: { ...settings.fullPay, mode: 'all' } }, { total }).offered ? <div className="cod-pv-nudge">{settings.prepaidNudgeText} <u>Pay online</u></div> : null}
                  <div className="cod-pv-agr"><span className="cod-pv-box" aria-hidden="true">✓</span>I agree to the {/^https:\/\//.test(look.termsUrl || '') ? <a href={look.termsUrl} target="_blank" rel="noopener noreferrer">Terms and conditions</a> : <u>Terms and conditions</u>}</div>
                  {(() => {
                    // "Pay full amount online", for the sample total (product picks can't be sampled).
                    const full = fullPayFor({ fullPay: { ...settings.fullPay, mode: 'all' } }, { total });
                    if (!full.offered) return <div className="cod-pv-place">Place COD order · {money(total)}</div>;
                    const card = (title, desc, on) => (
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', border: `1px solid ${on ? '#111827' : '#e4e7ec'}`, borderRadius: 10, padding: '8px 10px', marginTop: 6, fontSize: 11 }}>
                        <span aria-hidden="true">{on ? '◉' : '○'}</span>
                        <span><b style={{ display: 'block' }}>{title}</b>{desc}</span>
                      </div>
                    );
                    return (
                      <>
                        {!full.only && card('Cash on Delivery', `Pay ${money(total)} when your order arrives`, true)}
                        {card('Pay full amount online', 'No COD fee. Pay securely at checkout.', full.only)}
                        <div className="cod-pv-place">{full.only ? 'Pay online' : `Place COD order · ${money(total)}`}</div>
                      </>
                    );
                  })()}
                </>
              )}
            </>
          )}
          <div className="cod-pv-pw">Secured &amp; powered by <BrixMark height={11} /></div>
        </div>
        {prompt && !prompt.skipped && (
          <div className="cod-pv-pp">
            <div className="cod-pv-pp-c" role="presentation">
              <span className="cod-pv-pp-i" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" /></svg>
              </span>
              <b>{prompt.title}</b>
              {prompt.text && <p>{prompt.text}</p>}
              <div className="cod-pv-place">{prompt.payText}</div>
              <div className="cod-pv-sec">{prompt.codText}</div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return { screen, caption, rule, charges, total, toFreeShipping, hasTags };
}

export function cartSliderMax(settings) {
  return Math.max(5000, Math.ceil(Math.max(settings.maxOrder * 1.3, settings.minOrder * 2, settings.freeShippingAbove * 1.5) / 500) * 500);
}

// Live preview + "try a cart value" simulator. Uses the same rule and
// charge functions the server applies to real orders (utils/cod.shared.js).
export default function CodPreview({ settings, money, focus }) {
  const [surface, setSurface] = useState('drawer');
  const [loader, setLoader] = useState(false);
  const [excludedOn, setExcludedOn] = useState(false);
  // Opening the COD checkout replays the BRIX loader first, as shoppers see it.
  const playLoader = () => setLoader(true);
  useEffect(() => {
    if (!loader) return undefined;
    const t = setTimeout(() => setLoader(false), 1100);
    return () => clearTimeout(t);
  }, [loader]);
  const pick = (id) => { setSurface(id); if (id === 'sheet') playLoader(); };
  // focus: { surface, n } from the settings page; a new n switches the screen again.
  useEffect(() => { if (focus?.surface) pick(focus.surface); }, [focus?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const [cart, setCart] = useState(() => suggestedValue(settings));
  const [touched, setTouched] = useState(false);

  // Until the merchant moves the slider, keep the example inside their rules.
  useEffect(() => { if (!touched) setCart(suggestedValue(settings)); }, [settings.minOrder, touched]); // eslint-disable-line react-hooks/exhaustive-deps

  const { screen, caption, rule, charges, total, toFreeShipping, hasTags } = buildCodScreen({ settings, money, surface, cart, excludedOn, loader });
  const sliderMax = cartSliderMax(settings);

  return (
    <Card>
      <BlockStack gap="300">
        <InlineStack align="space-between" blockAlign="center">
          <Text as="h2" variant="headingMd">Live preview</Text>
          <span className="cod-live-dot">Updates as you type</span>
        </InlineStack>
        <ButtonGroup variant="segmented" fullWidth>
          {SURFACES.map((s) => (
            <Button key={s.id} pressed={surface === s.id} onClick={() => pick(s.id)} size="slim">{s.label}</Button>
          ))}
        </ButtonGroup>
        <div className={surface === 'drawer' ? 'bcod-pv-stage' : 'cod-stage'}>{screen}</div>
        {caption ? <Text as="p" variant="bodySm" tone="subdued">{caption}</Text> : null}
        {surface === 'sheet' && !loader && (
          <InlineStack align="center"><Button variant="plain" onClick={playLoader}>Replay BRIX loader</Button></InlineStack>
        )}
        {surface !== 'sheet' && hasTags && (
          <Checkbox
            label="Cart has an excluded product"
            helpText={`Preview a cart with a product tagged ${settings.excludedProductTags[0]}.`}
            checked={excludedOn}
            onChange={setExcludedOn}
          />
        )}

        <Box padding="300" background="bg-surface-secondary" borderRadius="300">
          <BlockStack gap="300">
            <Text as="h3" variant="headingSm">Try a cart value</Text>
            <InlineStack gap="300" blockAlign="center" wrap={false}>
              <div style={{ flex: 1 }}>
                <RangeSlider label="Cart value" labelHidden min={0} max={sliderMax} step={50} value={Math.min(cart, sliderMax)} onChange={(v) => { setTouched(true); setCart(v); }} />
              </div>
              <div style={{ width: 110 }}>
                <TextField label="Cart value" labelHidden type="number" min={0} value={String(cart)} onChange={(v) => { setTouched(true); setCart(Math.max(0, Number(v) || 0)); }} autoComplete="off" />
              </div>
            </InlineStack>
            {rule ? (
              <div className="cod-sim bad"><b>Shopper can&apos;t use COD</b><span>{rule.message}</span></div>
            ) : (
              <div className="cod-sim ok">
                <b>Shopper pays {money(total)} on delivery</b>
                <span>
                  {money(cart)} items
                  {charges.shipping > 0 ? ` + ${money(charges.shipping)} shipping` : ' + free shipping'}
                  {charges.codFee > 0 ? ` + ${money(charges.codFee)} ${codFeeLabel(settings)}` : ''}
                </span>
                {toFreeShipping > 0 && <span>{money(toFreeShipping)} more for free shipping.</span>}
              </div>
            )}
            <Text as="p" variant="bodySm" tone="subdued">Before discounts and taxes. Real orders are priced by Shopify.</Text>
          </BlockStack>
        </Box>
      </BlockStack>
    </Card>
  );
}
