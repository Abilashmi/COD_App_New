/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
// Building blocks of the COD settings page (app.cod.jsx, Settings view).
// Styles: codSettingsStyles.js (everything prefixed bcod-).
import { useState } from 'react';
import { BlockStack, Button, Icon, InlineStack, Select, Text, TextField } from '@shopify/polaris';
import { CheckIcon, DeleteIcon, PlusIcon } from '@shopify/polaris-icons';
import { codCharges, codTierFee, sanitizeCodFeeTiers, COD_FEE_PERCENT_MAX, COD_FEE_TIERS_MAX } from '../../utils/cod.shared';
import { codFeeTierProblems } from './codSettingsForm';
import { codButtonColors, codFeeLabel } from './codButtonLook';

/** The shopper's path through COD, on one line. A step that's switched off shows as skipped, not hidden. */
export function CodFlow({ otpOn }) {
  const steps = [
    { label: 'Cart drawer' },
    { label: 'COD', accent: true },
    { label: 'Phone verification', off: !otpOn },
    { label: 'Address' },
    { label: 'Review' },
    { label: 'Order', done: true },
  ];
  return (
    <ol className="bcod-flow" aria-label="Cash on Delivery steps for shoppers">
      {steps.map((s) => (
        <li key={s.label} className={`bcod-flow-s${s.accent ? ' is-accent' : ''}${s.off ? ' is-off' : ''}${s.done ? ' is-done' : ''}`} title={s.off ? 'Skipped right now' : undefined}>
          {s.done ? <Icon source={CheckIcon} /> : null}
          {s.label}
        </li>
      ))}
    </ol>
  );
}

/* ---------- Cart drawer integration ---------- */

export const PLACEMENT_OPTIONS = [
  { id: 'replace', title: 'Replace Checkout', text: 'Only the COD button. Shoppers can still pay online from the COD popup.' },
  { id: 'above', title: 'Above Checkout', text: 'COD first, your Checkout button under it.' },
  { id: 'below', title: 'Below Checkout', text: 'Checkout first, COD under it.' },
];

// The bottom of a cart drawer (subtotal + buttons), stacked as on the storefront.
function MiniFooter({ placement, buttons }) {
  const cod = <b key="cod" className="bcod-mini-cod" style={codButtonColors(buttons)}>Cash on Delivery</b>;
  const checkout = <b key="co" className="bcod-mini-co">Checkout</b>;
  let stack = [cod, checkout];
  if (placement === 'replace') stack = [cod];
  if (placement === 'below') stack = [checkout, cod];
  return (
    <span className="bcod-mini" aria-hidden="true">
      <span className="bcod-mini-sub"><i /><i /></span>
      <span className="bcod-mini-btns">{stack}</span>
    </span>
  );
}

// The same three choices on combo pages, next to the combo's Checkout button.
export const COMBO_PLACEMENT_OPTIONS = [
  { id: 'replace', title: 'Replace Checkout', text: 'Only the COD button. Shoppers can still pay online from the COD popup.' },
  { id: 'above', title: 'Above Checkout', text: 'COD first, Checkout after it (on wide screens: COD on the left).' },
  { id: 'below', title: 'Below Checkout', text: 'Checkout first, COD after it. How combo pages always looked.' },
];

/** Where COD goes next to Checkout (cart drawer, or `where`): one option per row, picture on the left. */
export function PlacementPicker({ value, onChange, buttons, disabled, options = PLACEMENT_OPTIONS, where = 'the cart drawer' }) {
  return (
    <div className="bcod-place" role="radiogroup" aria-label={`Where COD appears in ${where}`}>
      {options.map((o) => {
        const on = value === o.id;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            className={`bcod-place-o${on ? ' is-on' : ''}`}
            onClick={() => onChange(o.id)}
          >
            <MiniFooter placement={o.id} buttons={buttons} />
            <span className="bcod-place-m">
              <span className="bcod-place-t">{o.title}</span>
              <span className="bcod-place-d">{o.text}</span>
            </span>
            <span className="bcod-place-r" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

/* ---------- COD button ---------- */

export const BUTTON_STYLES = [
  { id: 'filled', label: 'Filled' },
  { id: 'outline', label: 'Outline' },
  { id: 'minimal', label: 'Minimal' },
];

export function ButtonStylePicker({ value, onChange, buttons }) {
  return (
    <div className="bcod-seg" role="radiogroup" aria-label="Button style">
      {BUTTON_STYLES.map((s) => (
        <button key={s.id} type="button" role="radio" aria-checked={value === s.id} className={`bcod-seg-o${value === s.id ? ' is-on' : ''}`} onClick={() => onChange(s.id)}>
          <span className="bcod-seg-art" style={{ ...codButtonColors({ ...buttons, style: s.id }), borderRadius: Math.min(buttons.radius ?? 12, 14) }} />
          {s.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- COD fee ---------- */

const SAMPLE_SUBTOTAL = 1299;

const FEE_TYPE_OPTIONS = [
  { label: 'No fee', value: 'none' },
  { label: 'Fixed amount', value: 'fixed' },
  { label: '% of order value', value: 'percent' },
];

/** Form rows → the ranges the server keeps (sanitizeCodFeeTiers), for the live check. */
function rowsToTiers(rows) {
  return sanitizeCodFeeTiers(rows.map((r, i) => ({ from: i === 0 ? 0 : Number(r.from), type: r.type, value: Number(r.value) || 0 })));
}

/** "Orders from ₹1,200 to below ₹2,000": the order values one row covers. */
function rangeText(rows, i, money) {
  const from = i === 0 ? 0 : Number(rows[i].from) || 0;
  const next = rows[i + 1] ? Number(rows[i + 1].from) : null;
  const hasNext = next != null && Number.isFinite(next) && next > from;
  if (i === 0) return hasNext ? `Orders below ${money(next)}` : 'All orders';
  return hasNext ? `Orders from ${money(from)} to below ${money(next)}` : `Orders from ${money(from)}`;
}

function feeText(row, money) {
  const v = Number(row.value);
  if (row.type === 'fixed') return v > 0 ? `${money(v)} COD fee` : 'enter the fee';
  if (row.type === 'percent') return v > 0 ? `${v}% of the order as COD fee` : 'enter the %';
  return 'no COD fee';
}

/**
 * The COD fee by order value: one row per range, each starting at its
 * "From" value and running to the next row's (the first starts at 0).
 * `rows`: form rows ({ from, type, value } as text, codSettingsForm.js feeTierForm).
 */
export function CodFeeTiersEditor({ rows, onChange, currency, money }) {
  const [tryValue, setTryValue] = useState('');
  const problems = codFeeTierProblems(rows, money);
  const update = (i, patch) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () => {
    const last = Number(rows[rows.length - 1]?.from) || 0;
    onChange([...rows, { from: String(last > 0 ? last * 2 : 1000), type: 'percent', value: '' }]);
  };
  const tryAmount = Number(tryValue);
  const tryFee = tryValue.trim() !== '' && Number.isFinite(tryAmount) && tryAmount >= 0 ? codTierFee(rowsToTiers(rows), tryAmount) : null;

  return (
    <BlockStack gap="300">
      <BlockStack gap="100">
        <Text as="h3" variant="headingSm">Fee by order value</Text>
        <Text as="p" variant="bodySm" tone="subdued">
          Each range starts at its order value and runs up to the next one. Order value is after discounts.
        </Text>
      </BlockStack>
      {rows.map((r, i) => {
        const p = problems[i] || {};
        return (
          // eslint-disable-next-line react/no-array-index-key -- rows have no ids; order is their identity
          <div key={i} style={{ borderTop: i ? '1px solid var(--p-color-border-secondary, #ebebeb)' : 'none', paddingTop: i ? 12 : 0 }}>
            <BlockStack gap="150">
              <InlineStack gap="200" blockAlign="start" wrap={false}>
                <div style={{ flex: '1 1 0', minWidth: 0 }}>
                  <TextField
                    label="From order value"
                    labelHidden={i > 0}
                    type="number"
                    min={0}
                    prefix={currency}
                    value={i === 0 ? '0' : r.from}
                    disabled={i === 0}
                    onChange={(v) => update(i, { from: v })}
                    error={p.from}
                    autoComplete="off"
                  />
                </div>
                <div style={{ flex: '1 1 0', minWidth: 0 }}>
                  <Select
                    label="COD fee"
                    labelHidden={i > 0}
                    options={FEE_TYPE_OPTIONS}
                    value={r.type}
                    onChange={(v) => update(i, { type: v, value: v === 'none' ? '' : r.value })}
                  />
                </div>
                <div style={{ flex: '1 1 0', minWidth: 0 }}>
                  {r.type === 'none' ? (
                    i === 0 ? <TextField label="Fee" value="" disabled placeholder="—" autoComplete="off" /> : <div />
                  ) : (
                    <TextField
                      label="Fee"
                      labelHidden={i > 0}
                      type="number"
                      min={0}
                      max={r.type === 'percent' ? COD_FEE_PERCENT_MAX : undefined}
                      prefix={r.type === 'fixed' ? currency : undefined}
                      suffix={r.type === 'percent' ? '%' : undefined}
                      value={r.value}
                      onChange={(v) => update(i, { value: v })}
                      placeholder={r.type === 'percent' ? '10' : '40'}
                      error={p.value}
                      autoComplete="off"
                    />
                  )}
                </div>
                <div style={{ width: 36, paddingTop: i === 0 ? 24 : 0 }}>
                  {i > 0 && (
                    <Button icon={DeleteIcon} variant="tertiary" accessibilityLabel={`Remove range ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))} />
                  )}
                </div>
              </InlineStack>
              <Text as="p" variant="bodySm" tone="subdued">{`${rangeText(rows, i, money)}: ${feeText(r, money)}.`}</Text>
            </BlockStack>
          </div>
        );
      })}
      <InlineStack align="space-between" blockAlign="center" gap="300">
        <Button icon={PlusIcon} onClick={add} disabled={rows.length >= COD_FEE_TIERS_MAX}>
          {rows.length >= COD_FEE_TIERS_MAX ? `Up to ${COD_FEE_TIERS_MAX} ranges` : 'Add range'}
        </Button>
        <InlineStack gap="200" blockAlign="center" wrap={false}>
          <div style={{ width: 150 }}>
            <TextField label="Try an order value" labelHidden placeholder="Try an order value" type="number" min={0} prefix={currency} value={tryValue} onChange={setTryValue} autoComplete="off" />
          </div>
          <Text as="span" tone={tryFee == null ? 'subdued' : undefined}>
            {tryFee == null ? 'to see its fee' : `COD fee ${money(tryFee)}`}
          </Text>
        </InlineStack>
      </InlineStack>
    </BlockStack>
  );
}

/** The COD review step's totals for a sample cart, as shoppers will see them. */
export function FeeSummary({ settings, money }) {
  const charges = codCharges(settings, SAMPLE_SUBTOTAL);
  const hidden = settings.showCodFee === false && charges.codFee > 0;
  return (
    <div className="bcod-sum" aria-label="Order summary preview">
      <span className="bcod-sum-k">Order summary</span>
      <div className="bcod-sum-r"><span>Subtotal</span><span>{money(SAMPLE_SUBTOTAL)}</span></div>
      {hidden ? (
        <div className="bcod-sum-r"><span>Delivery charges</span><span>{money(charges.total)}</span></div>
      ) : (
        <>
          {charges.shipping > 0 && <div className="bcod-sum-r"><span>Shipping</span><span>{money(charges.shipping)}</span></div>}
          {charges.codFee > 0 && <div className="bcod-sum-r is-fee"><span>{codFeeLabel(settings)}</span><span>{money(charges.codFee)}</span></div>}
        </>
      )}
      <div className="bcod-sum-r is-tot"><span>Total</span><span>{money(SAMPLE_SUBTOTAL + charges.total)}</span></div>
    </div>
  );
}

/* ---------- eligibility ---------- */

const TAG_RE = /^[\w\- .:/]{1,40}$/; // same as parseTags in utils/cod.shared.js

/**
 * Excluded Shopify product tags, edited as removable chips. `value` is the
 * form's comma-separated string. Enter, a comma or the Add button adds; a
 * pasted list adds every tag in it.
 */
export function ExcludedTagsInput({ value, onChange }) {
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState('');
  const tags = value.split(/[,\n]+/).map((t) => t.trim()).filter(Boolean);
  const add = (raw) => {
    const parts = String(raw).split(/[,\n]+/).map((t) => t.trim()).filter(Boolean);
    if (!parts.length) return;
    const bad = parts.filter((t) => !TAG_RE.test(t));
    if (bad.length) { setProblem(`"${bad[0]}" can't be a Shopify tag here. Use letters, numbers, spaces and - _ . : / (up to 40).`); return; }
    const known = new Set(tags.map((t) => t.toLowerCase()));
    const fresh = parts.filter((t) => !known.has(t.toLowerCase()) && known.add(t.toLowerCase()));
    if (!fresh.length) { setProblem(`${parts[0]} is already added.`); return; }
    onChange([...tags, ...fresh].join(', '));
    setDraft('');
    setProblem('');
  };
  const remove = (tag) => onChange(tags.filter((t) => t !== tag).join(', '));
  return (
    <div className="bcod-tagin">
      <form className="bcod-tags" onSubmit={(e) => { e.preventDefault(); add(draft); }}>
        <div>
          <TextField
            label="Excluded product tags"
            value={draft}
            onChange={(v) => { setProblem(''); if (/[,\n]/.test(v)) add(v); else setDraft(v); }}
            placeholder="Enter Shopify product tag"
            helpText="Products with these tags cannot use Cash on Delivery."
            error={problem || undefined}
            autoComplete="off"
            connectedRight={<Button submit variant="primary" disabled={!draft.trim()}>Add</Button>}
          />
        </div>
      </form>
      {tags.length ? (
        <div className="bcod-chips" aria-label="Excluded tags">
          {tags.map((t) => {
            const ok = TAG_RE.test(t);
            return (
              <span key={t} className={`bcod-chip${ok ? '' : ' is-bad'}`} title={ok ? undefined : 'Not a valid tag, will be skipped'}>
                {t}
                <button type="button" aria-label={`Remove ${t}`} onClick={() => remove(t)}>×</button>
              </span>
            );
          })}
        </div>
      ) : (
        <div className="bcod-empty">No excluded tags. Every product can use Cash on Delivery.</div>
      )}
    </div>
  );
}
