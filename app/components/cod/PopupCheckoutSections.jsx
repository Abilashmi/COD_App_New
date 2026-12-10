/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
// COD → Customize sections for the checkout popup's extras
// (utils/cod-checkout.shared.js): where "Pay online" goes and the
// "Pay online and save?" prompt, the address form and the merchant's own
// fields, and the popup's colours. Form state comes from codSettingsForm.js
// (form.prompt, form.payOnlineVia, form.popupForm, form.sheetColors).
import {
  BlockStack, Box, Button, Card, Checkbox, FormLayout, InlineError, InlineStack, Select, Text, TextField,
} from '@shopify/polaris';
import { ArrowDownIcon, ArrowUpIcon, DeleteIcon, PlusIcon } from '@shopify/polaris-icons';
import {
  COD_CUSTOM_FIELDS_MAX, COD_FIELD_DEFAULTS, COD_FORM_LIMITS, COD_FORM_OPTIONAL, PREPAID_PROMPT_LIMITS,
} from '../../utils/cod-checkout.shared.js';
import { customFieldProblems } from './codSettingsForm';
import { ColorField } from '../shared/ColorField';

/* ---------- Pay online ---------- */

const VIA_OPTIONS = [
  { label: 'Auto: my theme’s Checkout button', value: 'auto' },
  { label: 'Shopify checkout', value: 'shopify' },
  { label: 'Shiprocket Checkout', value: 'shiprocket' },
  { label: 'Razorpay Magic Checkout', value: 'razorpay' },
  { label: 'GoKwik checkout', value: 'gokwik' },
];

const VIA_HELP = {
  auto: 'BRIX presses your theme’s own Checkout button, so whatever checkout your store uses today opens as usual.',
  shopify: 'Shopify’s checkout, with the address the shopper typed in the popup filled in.',
  shiprocket: 'Opens Shiprocket’s checkout (its app must be on your store). Your prepaid discount goes with it as a one-time code. If Shiprocket doesn’t open, Shopify checkout does.',
  razorpay: 'Magic Checkout opens from your store’s Checkout button, so BRIX presses that button for the shopper. On product pages the item goes in the cart first. If Magic Checkout doesn’t open within 6 seconds, Shopify checkout does.',
  gokwik: 'Opens GoKwik’s checkout for the cart (its app embed must be on). On product pages the item goes in the cart first. Your prepaid discount goes with it as a one-time code. If GoKwik doesn’t open, Shopify checkout does.',
};

export function PayOnlineSection({ form, setForm }) {
  const p = form.prompt;
  const setPrompt = (key) => (value) => setForm((f) => ({ ...f, prompt: { ...f.prompt, [key]: value } }));
  return (
    <BlockStack gap="400">
      <Text as="p" tone="subdued">Where shoppers go when they choose to pay online instead of Cash on Delivery, and whether the popup asks them first.</Text>
      <Card>
        <FormLayout>
          <Text as="h3" variant="headingMd">Pay online goes to</Text>
          <Select
            label="Checkout"
            labelHidden
            options={VIA_OPTIONS}
            value={form.payOnlineVia}
            onChange={(v) => setForm((f) => ({ ...f, payOnlineVia: v }))}
            helpText={VIA_HELP[form.payOnlineVia] || VIA_HELP.auto}
          />
          <Text as="p" variant="bodySm" tone="subdued">Used by every Pay online button BRIX shows: in the COD popup, in the question below and on product pages.</Text>
        </FormLayout>
      </Card>
      <Card>
        <FormLayout>
          <Text as="h3" variant="headingMd">Ask before placing COD</Text>
          <Checkbox
            label="Ask shoppers to pay online before their COD order is placed"
            helpText="When the shopper taps Place COD order, the popup asks once. Pay online takes them to the checkout above with their cart and address. The other button places the COD order."
            checked={p.enabled}
            onChange={setPrompt('enabled')}
          />
          {p.enabled && (
            <>
              <Checkbox
                label="Only ask when paying online saves them money"
                helpText="The saving is the COD fee, plus your prepaid discount (Product page payments) once it’s active in Shopify."
                checked={p.onlyWithSaving}
                onChange={setPrompt('onlyWithSaving')}
              />
              <TextField
                label="Question"
                value={p.title}
                onChange={setPrompt('title')}
                maxLength={PREPAID_PROMPT_LIMITS.title}
                placeholder="Pay online and save {saving}?"
                helpText="{saving} = what paying online saves. Also {cod_fee} and {total} (the COD total)."
                autoComplete="off"
              />
              {!p.onlyWithSaving && (
                <TextField
                  label="Question when there’s no saving"
                  value={p.titleNoSaving}
                  onChange={setPrompt('titleNoSaving')}
                  maxLength={PREPAID_PROMPT_LIMITS.titleNoSaving}
                  placeholder="Pay online instead?"
                  autoComplete="off"
                />
              )}
              <TextField
                label="Message"
                value={p.text}
                onChange={setPrompt('text')}
                maxLength={PREPAID_PROMPT_LIMITS.text}
                multiline={2}
                placeholder="Optional"
                autoComplete="off"
              />
              <FormLayout.Group condensed>
                <TextField label="Pay online button" value={p.payText} onChange={setPrompt('payText')} maxLength={PREPAID_PROMPT_LIMITS.payText} placeholder="Pay online" autoComplete="off" />
                <TextField label="COD button" value={p.codText} onChange={setPrompt('codText')} maxLength={PREPAID_PROMPT_LIMITS.codText} placeholder="No, place COD order" autoComplete="off" />
              </FormLayout.Group>
            </>
          )}
        </FormLayout>
      </Card>
    </BlockStack>
  );
}

/* ---------- the popup form ---------- */

const FIELD_NAMES = {
  name: 'Full name', address1: 'Address', address2: 'Landmark', pincode: 'PIN code', city: 'City', state: 'State', email: 'Email',
};

const TYPE_OPTIONS = [
  { label: 'Text', value: 'text' },
  { label: 'Number', value: 'number' },
  { label: 'Dropdown', value: 'select' },
  { label: 'Checkbox', value: 'checkbox' },
];

const move = (list, i, by) => {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
};

function newFieldId(custom) {
  for (;;) {
    const id = `f${Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, '')}`;
    if (/^f[a-z0-9]{2,12}$/.test(id) && !custom.some((c) => c.id === id)) return id;
  }
}

export function PopupFormSection({ form, setForm, errors }) {
  const pf = form.popupForm;
  const setPf = (fn) => setForm((f) => ({ ...f, popupForm: fn(f.popupForm) }));
  const setField = (key, patch) => setPf((x) => ({ ...x, fields: { ...x.fields, [key]: { ...x.fields[key], ...patch } } }));
  const setCustom = (i, patch) => setPf((x) => ({ ...x, custom: x.custom.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  const problems = customFieldProblems(pf.custom);
  const addField = () => setPf((x) => ({
    ...x,
    custom: [...x.custom, { id: newFieldId(x.custom), type: 'text', label: '', placeholder: '', required: false, options: '' }],
  }));

  return (
    <BlockStack gap="400">
      <Text as="p" tone="subdued">The delivery address form in the COD popup, and questions of your own.</Text>
      <Card>
        <BlockStack gap="300">
          <Text as="h3" variant="headingMd">Address fields</Text>
          <Text as="p" variant="bodySm" tone="subdued">Leave a label or placeholder empty to use BRIX’s, shown in the shopper’s language. Name, address, PIN code, city and state are always asked: Shopify needs them for the order. PIN code and City sit side by side when next to each other.</Text>
          {pf.order.map((key, i) => {
            const field = pf.fields[key];
            const optional = COD_FORM_OPTIONAL.includes(key);
            const d = COD_FIELD_DEFAULTS[key];
            return (
              <Box key={key} padding="300" borderWidth="025" borderColor="border" borderRadius="200">
                <BlockStack gap="200">
                  <InlineStack align="space-between" blockAlign="center">
                    <Text as="span" fontWeight="semibold">{FIELD_NAMES[key]}{optional && field.show === false ? ' (hidden)' : ''}</Text>
                    <InlineStack gap="100">
                      <Button icon={ArrowUpIcon} size="slim" variant="tertiary" accessibilityLabel={`Move ${FIELD_NAMES[key]} up`} disabled={i === 0} onClick={() => setPf((x) => ({ ...x, order: move(x.order, i, -1) }))} />
                      <Button icon={ArrowDownIcon} size="slim" variant="tertiary" accessibilityLabel={`Move ${FIELD_NAMES[key]} down`} disabled={i === pf.order.length - 1} onClick={() => setPf((x) => ({ ...x, order: move(x.order, i, 1) }))} />
                    </InlineStack>
                  </InlineStack>
                  {(!optional || field.show !== false) && (
                    <FormLayout.Group condensed>
                      <TextField
                        label="Label"
                        value={field.label}
                        onChange={(v) => setField(key, { label: v })}
                        maxLength={COD_FORM_LIMITS.label}
                        placeholder={(field.required && d.labelRequired) || d.label}
                        autoComplete="off"
                      />
                      <TextField
                        label={key === 'state' ? 'First choice' : 'Placeholder'}
                        value={field.placeholder}
                        onChange={(v) => setField(key, { placeholder: v })}
                        maxLength={COD_FORM_LIMITS.placeholder}
                        placeholder={d.placeholder || 'None'}
                        autoComplete="off"
                      />
                    </FormLayout.Group>
                  )}
                  {optional && (
                    <InlineStack gap="400">
                      <Checkbox label="Show" checked={field.show !== false} onChange={(v) => setField(key, { show: v, required: v ? field.required : false })} />
                      <Checkbox label="Required" disabled={field.show === false} checked={Boolean(field.required)} onChange={(v) => setField(key, { required: v })} />
                    </InlineStack>
                  )}
                </BlockStack>
              </Box>
            );
          })}
        </BlockStack>
      </Card>
      <Card>
        <BlockStack gap="300">
          <InlineStack align="space-between" blockAlign="center">
            <Text as="h3" variant="headingMd">Your own fields</Text>
            <Text as="span" tone="subdued">{pf.custom.length} of {COD_CUSTOM_FIELDS_MAX}</Text>
          </InlineStack>
          <Text as="p" variant="bodySm" tone="subdued">Shown under the address, e.g. a GST number, a delivery note or “Gift wrap this order”. Each answer goes on the order as an attribute named after the question (Shopify admin → the order → Additional details).</Text>
          {pf.custom.map((c, i) => {
            const p = problems[i] || {};
            return (
              <Box key={c.id} padding="300" borderWidth="025" borderColor="border" borderRadius="200">
                <BlockStack gap="200">
                  <InlineStack align="space-between" blockAlign="center">
                    <Text as="span" fontWeight="semibold">Field {i + 1}</Text>
                    <InlineStack gap="100">
                      <Button icon={ArrowUpIcon} size="slim" variant="tertiary" accessibilityLabel={`Move field ${i + 1} up`} disabled={i === 0} onClick={() => setPf((x) => ({ ...x, custom: move(x.custom, i, -1) }))} />
                      <Button icon={ArrowDownIcon} size="slim" variant="tertiary" accessibilityLabel={`Move field ${i + 1} down`} disabled={i === pf.custom.length - 1} onClick={() => setPf((x) => ({ ...x, custom: move(x.custom, i, 1) }))} />
                      <Button icon={DeleteIcon} size="slim" variant="tertiary" tone="critical" accessibilityLabel={`Remove field ${i + 1}`} onClick={() => setPf((x) => ({ ...x, custom: x.custom.filter((_, j) => j !== i) }))} />
                    </InlineStack>
                  </InlineStack>
                  <FormLayout.Group condensed>
                    <Select label="Type" options={TYPE_OPTIONS} value={c.type} onChange={(v) => setCustom(i, { type: v })} />
                    <TextField
                      label={c.type === 'checkbox' ? 'Checkbox text' : 'Question'}
                      value={c.label}
                      onChange={(v) => setCustom(i, { label: v })}
                      maxLength={COD_FORM_LIMITS.label}
                      placeholder={c.type === 'checkbox' ? 'Gift wrap this order' : 'GST number'}
                      error={errors.formCustom ? p.label : undefined}
                      autoComplete="off"
                    />
                  </FormLayout.Group>
                  {c.type !== 'checkbox' && (
                    <TextField
                      label={c.type === 'select' ? 'First choice (shown before one is picked)' : 'Placeholder'}
                      value={c.placeholder}
                      onChange={(v) => setCustom(i, { placeholder: v })}
                      maxLength={COD_FORM_LIMITS.placeholder}
                      placeholder={c.type === 'select' ? 'Choose…' : 'Optional'}
                      autoComplete="off"
                    />
                  )}
                  {c.type === 'select' && (
                    <TextField
                      label="Choices"
                      value={c.options}
                      onChange={(v) => setCustom(i, { options: v })}
                      multiline={3}
                      helpText="One per line."
                      error={errors.formCustom ? p.options : undefined}
                      autoComplete="off"
                    />
                  )}
                  <Checkbox
                    label={c.type === 'checkbox' ? 'Must be ticked to order' : 'Required'}
                    checked={c.required}
                    onChange={(v) => setCustom(i, { required: v })}
                  />
                </BlockStack>
              </Box>
            );
          })}
          {errors.formCustom && <InlineError message={errors.formCustom} fieldID="cod-form-custom" />}
          {pf.custom.length < COD_CUSTOM_FIELDS_MAX && (
            <InlineStack>
              <Button icon={PlusIcon} onClick={addField}>Add a field</Button>
            </InlineStack>
          )}
        </BlockStack>
      </Card>
    </BlockStack>
  );
}

/* ---------- popup colours ---------- */

const COLOR_FIELDS = [
  ['background', 'Background', '#ffffff'],
  ['text', 'Text', '#111827'],
  ['muted', 'Labels and notes', '#6b7280'],
  ['fieldBg', 'Text boxes', '#ffffff'],
  ['border', 'Borders', '#e5e7eb'],
];

export function PopupColorsCard({ form, setForm, errors }) {
  const colors = form.sheetColors || {};
  const set = (key) => (value) => setForm((f) => ({ ...f, sheetColors: { ...f.sheetColors, [key]: value } }));
  const any = Object.values(colors).some(Boolean);
  return (
    <Card>
      <BlockStack gap="300">
        <InlineStack align="space-between" blockAlign="center">
          <Text as="h3" variant="headingMd">Colours</Text>
          {any && <Button variant="plain" onClick={() => setForm((f) => ({ ...f, sheetColors: Object.fromEntries(Object.keys(f.sheetColors).map((k) => [k, ''])) }))}>Use the default colours</Button>}
        </InlineStack>
        <Text as="p" variant="bodySm" tone="subdued">Buttons and highlights use the popup colour above. Leave a colour empty for the default.</Text>
        <FormLayout>
          <FormLayout.Group condensed>
            {COLOR_FIELDS.slice(0, 2).map(([key, label, fallback]) => (
              <ColorField key={key} label={label} value={colors[key] || ''} onChange={set(key)} allowEmpty fallback={fallback} />
            ))}
          </FormLayout.Group>
          <FormLayout.Group condensed>
            {COLOR_FIELDS.slice(2, 4).map(([key, label, fallback]) => (
              <ColorField key={key} label={label} value={colors[key] || ''} onChange={set(key)} allowEmpty fallback={fallback} />
            ))}
          </FormLayout.Group>
          <FormLayout.Group condensed>
            {COLOR_FIELDS.slice(4).map(([key, label, fallback]) => (
              <ColorField key={key} label={label} value={colors[key] || ''} onChange={set(key)} allowEmpty fallback={fallback} />
            ))}
            <div />
          </FormLayout.Group>
        </FormLayout>
        {errors.sheetColors && <InlineError message={errors.sheetColors} fieldID="cod-sheet-colors" />}
      </BlockStack>
    </Card>
  );
}
