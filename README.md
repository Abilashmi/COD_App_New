# BRIX COD: standalone test app

Runs the COD module from `../BRIX-COD` (copied from BRIX Convert) as its own Shopify app.
It uses the development app **Customprinter1** on the dev store **cartstoreviewer.myshopify.com**.
`brix-bundle-packs` is not touched.

## How it fits together

```
Shopper's browser (brix_cod.js, app embed "BRIX COD (test)")
  -> https://<store>/apps/brix-cod/*            Shopify App Proxy
  -> <tunnel>/cod-proxy/*                       app/routes/cod-proxy.$.jsx (checks Shopify's signature)
  -> php -S 127.0.0.1:8787  php/cod_storefront.php, php/cod_checkout.php
       cod_checkout.php relays OTP / quote / order to the Node app:
  -> http://localhost:<PORT>/api/cod/*          app/routes/api.cod.*.jsx (Shopify Admin API)
  -> php -S 127.0.0.1:8788  db_proxy.php, cod_settings.php, cod_orders.php, ...
  -> MySQL (XAMPP)  database brix_cod_test
```

In BRIX Convert the browser calls the PHP host `int.thebrix.io` directly. Here everything stays on
this PC: no request goes to the live BRIX servers.

## Local only

The app uses its own database, `brix_cod_test` on this PC's MySQL (XAMPP). It never uses BRIX Convert's
database or any live one. This is enforced, not just configured:

- `scripts/dev.mjs` refuses to start unless MySQL, both PHP servers and the app relay are on this PC, and
  the database name starts with `brix_cod`.
- `php/config.php`, which every PHP file loads first, refuses a non-local MySQL host. The copied
  `cod_checkout.php` falls back to BRIX Convert's live app server when `BRIX_APP_URL` is missing;
  `config.php` sends that fallback to a dead local port instead. It also blocks the copied OTP wallet
  (Digifyce, live SMS and payments).
- Plans are never read from Shopify billing (`plan-permissions.server.js`).

## Database

`npm run db:setup` (`scripts/setup-db.php`) creates every table up front. It is safe to re-run.

| Tables | For |
|---|---|
| `cod_settings`, `cod_orders`, `cod_otp`, `cod_secrets`, `cod_shipping`, `partial_cod_orders` | COD (OTP rows are deleted after a day) |
| `cod_funnel_events` | Analytics: COD popup steps and product page payment choices |
| `shops`, `analytics_daily_rollup` (a view over the COD orders), `order_overage_charges`, `ai_brix_*` | Plans and the monthly order limit |
| `combo_templates` | Box combo pricing (empty here) |
| `wa_accounts`, `wa_templates`, `wa_messages` | WhatsApp: the store's number (token encrypted), its message templates, and a log of messages sent (phone numbers masked) |

## Analytics (Admin → Analytics, `/app/cod/analytics`)

New for this app, built on its own data. Pick a date range; numbers are compared with the period of the same
length just before it.

- COD orders, order value, average order and verified-phone share
- COD orders per day
- Where COD orders start: cart drawer, product page or combo page
- The COD popup funnel: opened, OTP verified, address entered, order review, order placed
- After the order: payment (to collect, paid, cancelled) and delivery (Shopify's live status)
- Top PIN codes, with cancelled or failed deliveries
- Product page payment choice (COD or Pay online) and the prepaid offer
- Partial COD orders, advance and balance

The funnel and payment-choice numbers are counted by the app embed (`cod_embed.liquid` → `php/cod_events.php`),
only for shoppers who allow analytics. Nothing about the shopper is stored: only the shop, the step, the cart value
and the time. Counting starts once the embed is on, so earlier periods show no funnel.

## Plans (Admin → Plans, `/app/plans`)

These are the tiers the COD module already checks (`app/config/plans.js`): Free 50, Lite 250, Starter 500,
Growth 2,000, Pro 5,000 and Scale 10,000 COD orders a month, and Enterprise with no limit. Every plan has every COD
feature. Usage counts COD orders placed this month, from the COD popup and Partial COD. Past the limit, the COD
button pauses on the storefront until the 1st of next month.

**Test mode:** switching plans only changes `shops.plan_key` in the local database. Nothing is charged, and
Customprinter1's real Shopify billing (used by brix-bundle-packs) is never read or changed. Real billing comes when
COD gets its own Shopify app.

## WhatsApp (Admin → WhatsApp, `/app/whatsapp`)

Two senders, agreed on 4 Dec 2026:

- **OTP codes come from BRIX's own WhatsApp number.** Stores set nothing up. If WhatsApp fails, or the shopper taps
  "Send by SMS instead", the code goes by SMS. BRIX charges `WA_OTP_PRICE_PAISE` (default ₹0.50) per WhatsApp OTP.
- **Order messages come from the store's own number.** The owner connects it, writes each message, submits it to
  Meta, and switches it on once approved. Meta bills the store's WhatsApp account for these.
  BRIX's fee per message is `WA_STORE_FEE_PAISE` (default 0).

Messages in this first version:

| Message | Sent when | Buttons |
|---|---|---|
| COD order placed | Right after a COD order from the popup | Confirm / Cancel: a tap tags the order `cod-confirmed` or `cod-cancel-request` and sends the store's answer |
| Partial COD advance paid | When the advance is paid (needs the orders/create webhook, so not in this test app yet) | None |

Shoppers get order messages only if they leave **"Send order updates on WhatsApp"** ticked in the popup. The tick
shows only when the store has a number connected and at least one message switched on. Stores without a number get
no WhatsApp order messages.

**Test it locally (nothing goes to Meta):** `WA_SEND_MODE=log` is the default off production. On the WhatsApp page,
click **Try a demo number**, open **COD order placed → Edit**, then **Submit**. Demo templates approve at once.
Switch the message on and place a COD order. The message is printed in the `npm run dev` output and listed under
**Recent messages**. Set `WA_OTP_DEV_LOG=1` to see the popup's WhatsApp OTP wording (the code is printed too).

**With a real number:** connect it with the WhatsApp Business account ID, phone number ID and a permanent system user
token. BRIX checks them with Meta and subscribes to the account's webhooks. Set `WA_SEND_MODE=live` to send.
Replies and delivery updates arrive at `POST /webhooks/whatsapp`. Set that URL in the Meta app, with
`WA_VERIFY_TOKEN` and `WA_APP_SECRET`. The dev tunnel's URL changes on every run, so until there is a fixed URL,
use **Check status with Meta** to update template approvals.

Phone numbers are never stored: messages are sent while the number is in memory, and the log keeps `98XXXX3210`.
One-click connect (Meta Embedded Signup) needs Digifyce to be a verified Meta Tech Provider first.

## Run it

1. Start **MySQL** in the XAMPP Control Panel.
2. First time only: `npm install`, then `npm run db:setup`.
3. `npm run dev`. This is `shopify app dev`, which opens a tunnel, starts both PHP servers and
   the app. Press `p` to open the app in cartstoreviewer and approve the new permissions.
4. In the app: **Customize**, turn COD on, then save.
5. In the store: **Online Store → Themes → Customize → App embeds**, turn on **BRIX COD (test)**, then save.
6. Open a product page or the cart drawer in the storefront. The Cash on Delivery button shows there.

OTP codes are not sent by SMS here (`COD_OTP_DEV_LOG=1`). Look for the code in the `npm run dev` output.
PHP request logs are in `logs/php-public.log` and `logs/php-internal.log`.

## Before you place a test COD order

Customprinter1 needs **Protected customer data** access. COD orders carry the shopper's name, phone
and address. In the Partner Dashboard (or Dev Dashboard), open **Customprinter1 → API access → Protected
customer data**. Select Name, Email, Phone and Address, give a reason, and save. Dev stores need no review.
Without this, Shopify refuses to create or read the orders.

## Careful

- Customprinter1 is shared with `brix-bundle-packs`. Run only one project's `npm run dev` at a time.
  Each run replaces the app's dev preview (extensions, permissions, URLs) with its own.
- Never run `shopify app deploy` here. It would release these COD extensions as Customprinter1's live version.

## What differs from the copied code

Everything under `app/` and `php/` is the copied COD module, unchanged, except for these files:

| File | Why |
|---|---|
| `app/routes/app.jsx`, `app/routes/app._index.jsx` | Admin shell with only the COD pages |
| `app/routes/cod-proxy.$.jsx` | App Proxy -> local PHP (new) |
| `app/services/scheduler.server.js` | No-op: analytics and overage billing jobs are not part of COD |
| `app/services/saved-addresses.server.js` | Stub (returns no saved addresses). Not in the copy; used only with the OTP wallet |
| `app/session-db.server.js` | Standard `@prisma/client` session store (from brix-bundle-packs) |
| `php/config.php` | Local MySQL connection (the real one holds production credentials) |
| `extensions/brix-cod-theme/` | App embed that loads `brix_cod.js` with `data-php="/apps/brix-cod"`, and `brix_checkout.js` (copied from BRIX Convert's cart drawer) for the Shiprocket / GoKwik hand-off |
| function `shopify.extension.toml`s | BRIX Convert's `uid`s removed (they belong to the other app) |
| `app/services/plan-permissions.server.js` | No live sync of the plan from Shopify billing (plans are local) |
| `app/routes/app.cod_.analytics.jsx`, `app/services/cod-analytics.server.js`, `php/cod_events.php`, `php/cod_analytics_schema.php` | COD analytics (new) |
| `app/routes/app.plans.jsx`, `app/services/cod-plans.server.js` | Plans, test mode (new) |
| `app/routes/app.whatsapp.jsx`, `app/routes/app.whatsapp_.template.$event.jsx`, `app/routes/webhooks.whatsapp.jsx`, `app/services/whatsapp.server.js`, `app/utils/whatsapp.shared.js` | WhatsApp (new) |
| `app/services/cod.server.js`, `app/services/partial-cod.server.js`, `app/routes/api.cod.*.jsx`, `php/cod_storefront.php`, `brix_cod.js` | WhatsApp OTP with SMS fallback, the order messages and the popup's opt-in tick |
| `app/utils/cod.shared.js`, `app/components/cod/codSettingsForm.js`, `CodSettingsCards.jsx`, `PaymentOptionsSections.jsx`, `app/routes/app.cod_.customize.jsx`, `php/cod_storefront.php`, `brix_cod.js` | COD fee by order value: up to 10 ranges, each with no fee, a fixed fee or a % (`codFeeTiers`). Settings saved before keep charging the same |
| `app/utils/cod-checkout.shared.js` (new), `app/components/cod/PopupCheckoutSections.jsx` (new), `codSettingsForm.js`, `CodPreview.jsx`, `codAdminStyles.js`, `app/routes/app.cod_.customize.jsx`, `app/services/cod.server.js`, `app/routes/api.cod.order.jsx`, `api.cod.partial-cod.jsx`, `php/cod_storefront.php`, `brix_cod.js`, `cod_embed.liquid` | Checkout popup extras (Customize → Checkout popup). **Pay online**: where every Pay online button goes (`payOnlineVia`: auto, Shopify with the address filled in, Shiprocket, Razorpay Magic Checkout, GoKwik), and "Pay online and save ₹X?" asked once when Place COD order is tapped (`prepaidPrompt`; the saving = COD fee + the prepaid discount). **Popup form**: labels, placeholders, order, landmark / email shown or required, and up to 8 own fields (text, number, dropdown, checkbox) that go on the order as attributes (`form`, checked again by the server). **Popup design → Colours** (`sheet.colors`) |
| `vite.config.js` | `server.fs.deny`: the dev server would otherwise serve any project file through the public tunnel, including the session database (shop access tokens) and the PHP source |

Files the COD module imports but `BRIX-COD` didn't include were taken from
`comboForge.io/BRIX-CART-DRAWER` (also copied from BRIX Convert). `packs.server.js` and
`packs.shared.js` came from `brix-bundle-packs`, because COD only needs two constants from them.
`db_proxy.php` and `plan_config.php` came from `BRIX-CART-DRAWER/shared`.

Not covered by this setup: the Shiprocket "Pay online" path, the OTP wallet / Digifyce recharge, and
order webhooks. Those need order webhooks, which need Protected customer data first. Without them,
COD order status (shipped / delivered) and the Partial COD balance are not updated after the order.
# COD_App_New
