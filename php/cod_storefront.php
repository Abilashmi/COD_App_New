<?php
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/plan_helpers.php';

/**
 * BRIX COD Checkout — public storefront reads, called by
 * extensions/cart-drawer/assets/brix_cod.js straight from the shopper's
 * browser (like save_cart_drawer.php). Read-only; no secret.
 *
 *   GET ?action=config&shop=<shop>.myshopify.com
 *       → { success, enabled: false }  or  { success, enabled: true, surfaces, otpRequired, minOrder, ... }
 *   GET ?action=pincode&shop=<shop>&pin=560001
 *       → { success, pincode, found, city, state, blocked }
 *
 * Settings are written by the Node app through cod_settings.php. Only display
 * hints are returned here; every rule is enforced again by the Node app when
 * the order is priced and placed.
 */

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');

function cods_fail($status, $code, $error) {
    http_response_code($status);
    header('Cache-Control: no-store');
    echo json_encode(['success' => false, 'code' => $code, 'error' => $error]);
    exit;
}

function cods_ok($body, $maxAge) {
    header('Cache-Control: public, max-age=' . (int)$maxAge);
    echo json_encode(array_merge(['success' => true], $body));
    exit;
}

/** Stored settings for the shop (as saved by Node), or null. Never throws. */
function cods_settings($pdo, $shop) {
    try {
        $stmt = $pdo->prepare('SELECT settings_json FROM cod_settings WHERE shop = ? LIMIT 1');
        $stmt->execute([$shop]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        $settings = $row ? json_decode($row['settings_json'], true) : null;
        return is_array($settings) ? $settings : null;
    } catch (Throwable $e) {
        error_log('[cod_storefront] ' . $e->getMessage());  // table not created yet, DB hiccup → COD off
        return null;
    }
}

function cods_num($value) {
    return is_numeric($value) && $value > 0 ? round((float)$value, 2) : 0;
}

function cods_str_list($value) {
    return array_values(array_filter(array_map('strval', is_array($value) ? $value : []), 'strlen'));
}

// Look of the shopper's COD popup. Mirrors sanitizeCodSettings' "sheet" rules
// (app/utils/cod.shared.js): the logo must be an https URL or a small raster
// data URL, since brix_cod.js puts it straight into an <img src>.
function cods_sheet($sheet) {
    $q = is_array($sheet) ? $sheet : [];
    $logo = (string)($q['logo'] ?? '');
    $logoOk = (strlen($logo) <= 40000 && preg_match('#^data:image/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$#', $logo))
        || preg_match('#^https://[^\s"\'<>()\\\\]{1,500}$#', $logo);
    $accent = (string)($q['accent'] ?? '');
    return [
        'logo' => $logoOk ? $logo : '',
        'logoSize' => in_array($q['logoSize'] ?? '', ['sm', 'md', 'lg'], true) ? $q['logoSize'] : 'md',
        'accent' => preg_match('/^#[0-9a-f]{3}([0-9a-f]{3})?$/i', $accent) ? $accent : '',
        'radius' => in_array($q['radius'] ?? '', ['rounded', 'soft', 'sharp'], true) ? $q['radius'] : 'rounded',
        'showSummary' => ($q['showSummary'] ?? true) !== false,
        'showTrust' => ($q['showTrust'] ?? true) !== false,
        'thankYouText' => mb_substr((string)($q['thankYouText'] ?? ''), 0, 120),
        // '' = the store's own /policies/terms-of-service (brix_cod.js).
        'termsUrl' => preg_match('#^(https://[^\s"\'<>\\\\]{1,300}|/[^\s"\'<>\\\\]{0,300})$#', trim((string)($q['termsUrl'] ?? ''))) ? trim((string)$q['termsUrl']) : '',
        'showCoupon' => ($q['showCoupon'] ?? true) !== false,
        'couponLabel' => mb_substr(trim((string)($q['couponLabel'] ?? '')), 0, 40) ?: 'Have a coupon code?',
        'couponOpen' => !empty($q['couponOpen']),
        'offers' => cods_offers($q['offers'] ?? []),
        // The popup's own colours ('' = as designed). cod-checkout.shared.js sanitizeSheetColors.
        'colors' => cods_sheet_colors($q['colors'] ?? null),
    ];
}

function cods_sheet_colors($value) {
    $q = is_array($value) ? $value : [];
    $out = [];
    foreach (['background', 'text', 'muted', 'fieldBg', 'border'] as $key) {
        $v = trim((string)($q[$key] ?? ''));
        $out[$key] = preg_match('/^#[0-9a-f]{3}([0-9a-f]{3})?$/i', $v) ? strtolower($v) : '';
    }
    return $out;
}

// "Pay online and save {saving}?" before a COD order (cod-checkout.shared.js
// sanitizePrepaidPrompt). null = off.
function cods_prepaid_prompt($value) {
    $q = is_array($value) ? $value : [];
    if (empty($q['enabled'])) return null;
    return [
        'onlyWithSaving' => !empty($q['onlyWithSaving']),
        'title' => cods_text($q['title'] ?? '', 'Pay online and save {saving}?', 80),
        'titleNoSaving' => cods_text($q['titleNoSaving'] ?? '', 'Pay online instead?', 80),
        'text' => array_key_exists('text', $q) ? cods_text($q['text'], '', 160) : 'Skip the cash at your door. Paying online is quick and safe.',
        'payText' => cods_text($q['payText'] ?? '', 'Pay online', 40),
        'codText' => cods_text($q['codText'] ?? '', 'No, place COD order', 40),
    ];
}

// The popup's address form (cod-checkout.shared.js sanitizeCodForm): labels
// and placeholders ('' = brix_cod.js's own, in the shopper's language), the
// optional fields shown / required, the built-in fields' order, and the
// merchant's own fields. brix_cod.js escapes every text it shows.
function cods_form($value) {
    $q = is_array($value) ? $value : [];
    $all = ['name', 'address1', 'address2', 'pincode', 'city', 'state', 'email'];
    $optional = ['address2', 'email'];
    $fields = [];
    foreach ($all as $key) {
        $f = is_array($q['fields'][$key] ?? null) ? $q['fields'][$key] : [];
        $field = ['label' => cods_text($f['label'] ?? '', '', 60), 'placeholder' => cods_text($f['placeholder'] ?? '', '', 80)];
        if (in_array($key, $optional, true)) {
            $field['show'] = ($f['show'] ?? true) !== false;
            $field['required'] = $field['show'] && !empty($f['required']);
        }
        $fields[$key] = $field;
    }
    $order = [];
    foreach (is_array($q['order'] ?? null) ? $q['order'] : [] as $key) {
        if (in_array($key, $all, true) && !in_array($key, $order, true)) $order[] = $key;
    }
    foreach ($all as $i => $key) {
        if (in_array($key, $order, true)) continue;
        $at = 0;
        for ($j = $i - 1; $j >= 0; $j--) {
            $p = array_search($all[$j], $order, true);
            if ($p !== false) { $at = $p + 1; break; }
        }
        array_splice($order, $at, 0, [$key]);
    }
    $custom = [];
    foreach (is_array($q['custom'] ?? null) ? $q['custom'] : [] as $c) {
        if (!is_array($c)) continue;
        $id = (string)($c['id'] ?? '');
        $type = (string)($c['type'] ?? '');
        $label = cods_text($c['label'] ?? '', '', 60);
        if (!preg_match('/^f[a-z0-9]{2,12}$/', $id) || !in_array($type, ['text', 'number', 'select', 'checkbox'], true) || $label === '') continue;
        $options = [];
        if ($type === 'select') {
            foreach (is_array($c['options'] ?? null) ? $c['options'] : [] as $o) {
                $t = cods_text($o, '', 40);
                if ($t === '') continue;
                $dupe = false;
                foreach ($options as $x) if (mb_strtolower($x) === mb_strtolower($t)) $dupe = true;
                if (!$dupe) $options[] = $t;
                if (count($options) >= 12) break;
            }
            if (!$options) continue;
        }
        $seen = false;
        foreach ($custom as $x) if ($x['id'] === $id) $seen = true;
        if ($seen) continue;
        $custom[] = [
            'id' => $id,
            'type' => $type,
            'label' => $label,
            'placeholder' => $type === 'checkbox' ? '' : cods_text($c['placeholder'] ?? '', '', 80),
            'required' => !empty($c['required']),
            'options' => $options,
        ];
        if (count($custom) >= 8) break;
    }
    return ['fields' => $fields, 'order' => $order, 'custom' => $custom];
}

// Picked products / collections ([{ id: gid, title }] in the settings) as the
// storefront compares them: { products: [numeric ids], collections: [...] }.
function cods_picks($picks) {
    $q = is_array($picks) ? $picks : [];
    $ids = function ($list, $type, $max) {
        $out = [];
        foreach (is_array($list) ? $list : [] as $item) {
            $id = is_array($item) ? (string)($item['id'] ?? '') : (string)$item;
            if (preg_match('#^(?:gid://shopify/' . $type . '/)?(\d{1,20})$#', $id, $m) && !in_array($m[1], $out, true)) $out[] = $m[1];
            if (count($out) >= $max) break;
        }
        return $out;
    };
    return ['products' => $ids($q['products'] ?? [], 'Product', 50), 'collections' => $ids($q['collections'] ?? [], 'Collection', 25)];
}

// The product page button: replace "Buy it now" + spacing in px. Mirrors
// sanitizeCodSettings' "productButton" rules (COD_PRODUCT_BUTTON_LIMITS).
function cods_product_button($pb) {
    $q = is_array($pb) ? $pb : [];
    $size = function ($key, $default, $min, $max) use ($q) {
        return is_numeric($q[$key] ?? null) ? max($min, min($max, (int)$q[$key])) : $default;
    };
    $showOn = is_array($q['showOn'] ?? null) ? $q['showOn'] : [];
    return [
        'replaceBuyNow' => ($q['replaceBuyNow'] ?? true) !== false,
        // replace | above | below Shopify's Buy it now, or "some" = replace on
        // the replaceOn products, restPlacement on the rest; saved before it
        // existed: from replaceBuyNow.
        'buyNowPlacement' => cods_enum($q['buyNowPlacement'] ?? '', ['replace', 'above', 'below', 'some'], ($q['replaceBuyNow'] ?? true) !== false ? 'replace' : 'above'),
        'replaceOn' => cods_picks($q['replaceOn'] ?? null),
        'restPlacement' => cods_enum($q['restPlacement'] ?? '', ['above', 'below'], 'above'),
        // Which product pages show the COD button: all | except | only the picks.
        'showOn' => array_merge(['mode' => cods_enum($showOn['mode'] ?? '', ['all', 'except', 'only'], 'all')], cods_picks($showOn)),
        // Text for Shopify's Buy it now while it shows; may hold price tags. '' = Shopify's own.
        'buyNowText' => cods_text($q['buyNowText'] ?? '', '', 60),
        // The theme's Buy it now, when BRIX can't find it by itself. '' = automatic.
        'buyNowSelector' => cods_selector($q['buyNowSelector'] ?? ''),
        'marginTop' => $size('marginTop', 10, 0, 60),
        'marginBottom' => $size('marginBottom', 0, 0, 60),
        'paddingY' => $size('paddingY', 14, 4, 32),
        'paddingX' => $size('paddingX', 16, 4, 48),
        'radius' => $size('radius', 12, 0, 40),
    ];
}

/**
 * One COD button look, re-checked: style, colours, font size, bold, capitals,
 * icon (+ radius). Anything invalid falls back to $base.
 */
function cods_button_look($raw, $base) {
    $l = is_array($raw) ? $raw : [];
    $hex = '/^#[0-9a-f]{3}([0-9a-f]{3})?$/i';
    $out = [
        'style' => cods_enum($l['style'] ?? '', ['filled', 'outline', 'minimal'], $base['style']),
        'bg' => preg_match($hex, $l['bg'] ?? '') ? $l['bg'] : $base['bg'],
        'color' => preg_match($hex, $l['color'] ?? '') ? $l['color'] : $base['color'],
        'fontSize' => is_numeric($l['fontSize'] ?? null) ? max(12, min(22, (int)$l['fontSize'])) : $base['fontSize'],
        'bold' => array_key_exists('bold', $l) ? (bool)$l['bold'] : $base['bold'],
        'uppercase' => array_key_exists('uppercase', $l) ? (bool)$l['uppercase'] : $base['uppercase'],
        'icon' => array_key_exists('icon', $l) ? (bool)$l['icon'] : $base['icon'],
    ];
    if (array_key_exists('radius', $base)) {
        $out['radius'] = is_numeric($l['radius'] ?? null) ? max(0, min(40, (int)$l['radius'])) : $base['radius'];
    }
    // Cart drawer button padding (COD_BUTTON_PADDING in app/utils/cod.shared.js).
    if (array_key_exists('paddingY', $base)) {
        $out['paddingY'] = is_numeric($l['paddingY'] ?? null) ? max(4, min(32, (int)$l['paddingY'])) : $base['paddingY'];
        $out['paddingX'] = is_numeric($l['paddingX'] ?? null) ? max(4, min(48, (int)$l['paddingX'])) : $base['paddingX'];
    }
    return $out;
}

/**
 * The COD button look for each place, resolved like codButtonLook() in
 * app/utils/cod.shared.js: product and combo use the cart drawer look while
 * their "same" is on. The product page's corners come from productButton.
 */
function cods_button_looks($buttons, $productRadius) {
    $drawer = cods_button_look($buttons, [
        'style' => 'filled', 'bg' => '#111827', 'color' => '#ffffff', 'fontSize' => 15,
        'bold' => true, 'uppercase' => false, 'icon' => true, 'radius' => 12, 'paddingY' => 14, 'paddingX' => 16,
    ]);
    $p = is_array($buttons['product'] ?? null) ? $buttons['product'] : [];
    $c = is_array($buttons['combo'] ?? null) ? $buttons['combo'] : null;
    $product = ($p['same'] ?? true) === false ? cods_button_look($p, $drawer) : $drawer;
    $product['radius'] = $productRadius;
    // Settings saved before combo had its own look kept the old combo look:
    // white with a dark outline, no icon.
    $comboOld = ['style' => 'outline', 'bg' => '#111827', 'color' => '#ffffff', 'fontSize' => 15, 'bold' => true, 'uppercase' => false, 'icon' => false, 'radius' => 8];
    $combo = $c === null ? $comboOld : (($c['same'] ?? false) === true ? $drawer : cods_button_look($c, $comboOld));
    return ['drawer' => $drawer, 'product' => $product, 'combo' => $combo];
}

// One of the allowed values, else the default. Mirrors sanitizeCodSettings' pick().
function cods_enum($value, $allowed, $default) {
    return in_array($value, $allowed, true) ? $value : $default;
}

// Theme drawer Checkout button selector (advanced). Same character set as
// isValidDrawerSelector in app/utils/cod.shared.js; brix_cod.js only ever
// passes it to querySelectorAll.
function cods_selector($value) {
    $v = trim((string)$value);
    return preg_match('#^[\w\s\-.:\[\]="\'>~+*(),^$|/\#]{1,200}$#', $v) ? $v : '';
}

function cods_offers($offers) {
    $out = [];
    $seen = [];
    foreach (is_array($offers) ? $offers : [] as $o) {
        if (!is_array($o)) continue;
        $code = trim((string)($o['code'] ?? ''));
        if (!preg_match('/^[\w-]{1,60}$/', $code) || isset($seen[strtolower($code)])) continue;
        $seen[strtolower($code)] = true;
        $out[] = ['code' => $code, 'text' => mb_substr(trim((string)($o['text'] ?? '')), 0, 80)];
        if (count($out) >= 5) break;
    }
    return $out;
}

// GA4 / Meta Pixel IDs for the popup's browser events. Public IDs only — the
// GA4 API secret and Meta Conversions API token live in cod_secrets and are
// never read by this file. Mirrors sanitizeCodSettings' "tracking" rules.
function cods_tracking($tracking) {
    $t = is_array($tracking) ? $tracking : [];
    $ga4 = strtoupper(trim((string)($t['ga4Id'] ?? '')));
    $pixel = trim((string)($t['metaPixelId'] ?? ''));
    return [
        'ga4Id' => preg_match('/^G-[A-Z0-9]{4,12}$/', $ga4) ? $ga4 : '',
        'metaPixelId' => preg_match('/^\d{10,20}$/', $pixel) ? $pixel : '',
        'metaContentId' => in_array($t['metaContentId'] ?? '', ['shopify', 'variant', 'sku'], true) ? $t['metaContentId'] : 'shopify',
        'dataLayer' => ($t['dataLayer'] ?? true) !== false,
    ];
}

// Partial COD for the popup (mirrors sanitizePartialCod in
// app/utils/partial-cod.shared.js); null = off. The popup shows the split, the
// app server (api/cod/partial-cod) works out and checks the real amounts.
function cods_partial_cod($value) {
    $p = is_array($value) ? $value : [];
    if (empty($p['enabled'])) return null;
    $amount = is_numeric($p['amount'] ?? null) ? max(1, min(100000, round((float)$p['amount'], 2))) : 50;
    $percent = is_numeric($p['percent'] ?? null) ? max(1, min(90, round((float)$p['percent'], 2))) : 10;
    return [
        // charges = the order's shipping + COD fee is the advance.
        'mode' => in_array($p['mode'] ?? '', ['percent', 'charges'], true) ? $p['mode'] : 'fixed',
        'amount' => $amount,
        'percent' => $percent,
        'minOrder' => cods_num($p['minOrder'] ?? 0),
        'maxOrder' => cods_num($p['maxOrder'] ?? 0),
        // Only part payment: no full Cash on Delivery where Partial COD is offered.
        'only' => !empty($p['only']),
    ];
}

function cods_collection_ids($list) {
    return cods_id_list($list, 50);
}

// { fee, products: [numeric id] } from the saved [{ id: gid, title }], or null.
// COD fee ranges by order value (cod.shared.js sanitizeCodFeeTiers): sorted,
// one per starting value, at most 10, the first from 0. null = settings saved
// before the ranges: brix_cod.js then uses codFee / codFeePercent.
function cods_fee_tiers($value) {
    if (!is_array($value) || !$value) return null;
    $rows = [];
    foreach ($value as $t) {
        $type = is_array($t) ? ($t['type'] ?? '') : '';
        if (!in_array($type, ['none', 'fixed', 'percent'], true)) continue;
        if (!is_numeric($t['from'] ?? null) || $t['from'] < 0) continue;
        $v = 0;
        if ($type === 'fixed') $v = min(100000, cods_num($t['value'] ?? 0));
        if ($type === 'percent') {
            $v = cods_num($t['value'] ?? 0);
            if ($v > 50) $v = 0; // out of range = no fee (cod.shared.js feePercent)
        }
        $rows[] = ['from' => round((float)$t['from'], 2), 'type' => $type, 'value' => $v];
    }
    usort($rows, function ($a, $b) { return $a['from'] <=> $b['from']; });
    $out = [];
    foreach ($rows as $r) {
        if ($out && $out[count($out) - 1]['from'] == $r['from']) continue;
        $out[] = $r;
    }
    if (!$out || $out[0]['from'] > 0) array_unshift($out, ['from' => 0, 'type' => 'none', 'value' => 0]);
    return array_slice($out, 0, 10);
}

function cods_fee_products($value) {
    if (!is_array($value)) return null;
    $ids = [];
    foreach (($value['products'] ?? []) as $p) {
        $raw = is_array($p) ? ($p['id'] ?? '') : $p;
        if (preg_match('/(\d{1,20})$/', (string)$raw, $m)) $ids[] = $m[1];
    }
    $ids = cods_id_list($ids, 50);
    return $ids ? ['fee' => cods_num($value['fee'] ?? 0), 'products' => $ids] : null;
}

// Numeric ids, unique, at most $max.
function cods_id_list($list, $max) {
    $out = [];
    $seen = [];
    if (!is_array($list)) return $out;
    foreach ($list as $id) {
        $id = (string)$id;
        if (preg_match('/^\d{1,20}$/', $id) && !isset($seen[$id])) { $seen[$id] = true; $out[] = $id; }
        if (count($out) >= $max) break;
    }
    return $out;
}

// Merchant text: no control characters, trimmed, at most $max characters.

function cods_text($value, $default, $max) {
    if (!is_string($value)) return $default;
    $t = trim(preg_replace('/\s+/u', ' ', preg_replace('/[\x00-\x1F\x7F]/u', ' ', $value)));
    $t = mb_substr($t, 0, $max);
    return $t !== '' ? $t : $default;
}

function cods_hex($value, $default) {
    return is_string($value) && preg_match('/^#[0-9a-f]{3}([0-9a-f]{3})?$/i', $value) ? $value : $default;
}

function cods_bool($value, $default) {
    return is_bool($value) ? $value : $default;
}

// "Continue shopping" next to the drawer's Pay now + COD buttons (COD →
// Customize → Cart drawer). Mirrors sanitizeContinueShopping in
// app/utils/continue-shopping.shared.js. null = off.
function cods_continue($raw) {
    $c = is_array($raw) ? $raw : [];
    if (($c['enabled'] ?? false) !== true) return null;
    $int = function ($v, $def, $min, $max) { return is_numeric($v) ? max($min, min($max, (int)round((float)$v))) : $def; };
    $url = trim((string)($c['url'] ?? ''));
    $urlOk = strlen($url) <= 300 && (preg_match('#^/(?!/)[^\s<>"\'\\\\]*$#', $url) || preg_match('#^https://[^\s<>"\'\\\\]+$#i', $url));
    return [
        'enabled' => true,
        'text' => cods_text($c['text'] ?? '', 'Continue shopping', 40),
        'placement' => cods_enum($c['placement'] ?? '', ['above', 'below'], 'below'),
        'style' => cods_enum($c['style'] ?? '', ['outline', 'filled', 'link'], 'outline'),
        'bg' => cods_hex($c['bg'] ?? '', '#111827'),
        'color' => cods_hex($c['color'] ?? '', '#ffffff'),
        'fontSize' => $int($c['fontSize'] ?? null, 14, 11, 20),
        'radius' => $int($c['radius'] ?? null, 8, 0, 40),
        'paddingY' => $int($c['paddingY'] ?? null, 12, 4, 24),
        'action' => cods_enum($c['action'] ?? '', ['close', 'link'], 'close'),
        'url' => $url !== '' && $urlOk ? $url : '',
    ];
}

/**
 * Product page payment selector (Pay Online / Cash on Delivery). Mirrors
 * sanitizeProductPayment in app/utils/product-payment.shared.js. null = off.
 *
 * The prepaid offer is passed on only when the Node app VERIFIED the BRIX
 * prepaid discount is active in Shopify (`_runtime.prepaid`, written after it
 * synced the Function's config), and with the percentage / minimum Shopify
 * really has, so shoppers are never promised a discount checkout won't give.
 * The browser never decides the discount: the Discount Function does.
 */
function cods_product_payment($s, $codLive) {
    $p = is_array($s['productPayment'] ?? null) ? $s['productPayment'] : null;
    if (!$p) return null;
    // The payment option cards. Off: product pages stay as they are, but the
    // prepaid discount (its own switch) still applies to online checkouts, so
    // its details are still sent (cards => false) for the cart drawers and the
    // Shiprocket code (prepaidUsable in product-payment.shared.js).
    $cardsOn = ($p['enabled'] ?? false) === true;
    $on = is_array($p['online'] ?? null) ? $p['online'] : [];
    $cd = is_array($p['cod'] ?? null) ? $p['cod'] : [];
    $pre = is_array($p['prepaid'] ?? null) ? $p['prepaid'] : [];
    $ly = is_array($p['layout'] ?? null) ? $p['layout'] : [];
    $ap = is_array($p['appearance'] ?? null) ? $p['appearance'] : [];
    $surfaces = is_array($s['surfaces'] ?? null) ? $s['surfaces'] : [];

    $onlineOn = cods_bool($on['enabled'] ?? null, true);
    // Both off: still sent (as both disabled), so brix_cod.js shows nothing at
    // all instead of falling back to the plain product page COD button.
    $codOn = $codLive && cods_bool($cd['enabled'] ?? null, true) && ($surfaces['product'] ?? true) !== false;

    $prepaid = null;
    $rt = is_array($s['_runtime']['prepaid'] ?? null) ? $s['_runtime']['prepaid'] : [];
    $percent = is_numeric($rt['percent'] ?? null) ? round((float)$rt['percent'], 2) : 0;
    // A fixed amount off (shop currency) instead of a percentage, as Shopify verified on save.
    $fixed = ($rt['type'] ?? '') === 'fixed';
    $fixedAmount = $fixed && is_numeric($rt['amount'] ?? null) ? round((float)$rt['amount'], 2) : 0;
    // verified = BRIX's discount is active in Shopify; showOnly = "Create the
    // discount" is off: only the price is shown, the store's checkout gives it.
    $showOnly = ($rt['showOnly'] ?? false) === true;
    if ((!$cardsOn || $onlineOn) && cods_bool($pre['enabled'] ?? null, false) && (($rt['verified'] ?? false) === true || $showOnly) && ($fixed ? ($fixedAmount > 0 && $fixedAmount <= 1000000) : ($percent >= 1 && $percent <= 50))) {
        $prepaid = [
            'percent' => $fixed ? 0 : $percent,
            // Only on a fixed offer, so a percentage offer is sent exactly as before.
            ] + ($fixed ? ['type' => 'fixed', 'amount' => $fixedAmount] : []) + [
            'showOnly' => $showOnly,
            // The discount's name in the cart (the Function's message), so the
            // drawer can tell it apart and leave it out of the COD price.
            'title' => cods_text($pre['title'] ?? null, 'Prepaid discount', 40),
            // Collections left out of it (numeric ids, as Shopify verified on
            // save): product pages in them show no prepaid offer.
            'excludedCollections' => cods_collection_ids($rt['excludedCollections'] ?? []),
            // Products left out one by one (numeric ids): no offer on their pages.
            'excludedProducts' => cods_id_list($rt['excludedProducts'] ?? [], 50),
            'minSubtotal' => cods_num($rt['minSubtotal'] ?? 0),
            // The most it takes off (0 = no cap), as Shopify verified on save.
            'maxDiscount' => cods_num($rt['maxDiscount'] ?? 0),
            'currency' => is_string($rt['currency'] ?? null) && preg_match('/^[A-Z]{3}$/', $rt['currency']) ? $rt['currency'] : '',
            'showBadge' => cods_bool($pre['showBadge'] ?? null, true),
            'showSavingsAmount' => cods_bool($pre['showSavingsAmount'] ?? null, true),
            'offerTitle' => cods_text($pre['offerTitle'] ?? null, '{percent}% off when you pay online', 80),
            'offerDescription' => cods_text($pre['offerDescription'] ?? null, '', 120),
            'minNotMetText' => cods_text($pre['minNotMetText'] ?? null, '', 100),
        ];
    }

    if (!$cardsOn) return $prepaid ? ['cards' => false, 'prepaid' => $prepaid] : null;

    $placements = ['below_price', 'below_variants', 'below_quantity', 'before_purchase_buttons', 'above_buy_now', 'below_add_to_cart', 'app_block'];
    $radius = is_numeric($ly['radius'] ?? null) ? max(0, min(24, (int)round((float)$ly['radius']))) : 8;
    return [
        'heading' => array_key_exists('heading', $p) ? cods_text($p['heading'], '', 60) : 'Choose payment method',
        'defaultMethod' => cods_enum($p['defaultMethod'] ?? '', ['online', 'cod'], 'online'),
        'relabelBuyNow' => cods_bool($p['relabelBuyNow'] ?? null, true),
        'online' => [
            'enabled' => $onlineOn,
            'label' => cods_text($on['label'] ?? null, 'Pay Online', 40),
            'description' => cods_text($on['description'] ?? null, '', 80),
            'buttonText' => cods_text($on['buttonText'] ?? null, 'Buy it now', 60),
            'showIcon' => cods_bool($on['showIcon'] ?? null, true),
        ],
        'cod' => [
            'enabled' => $codOn,
            'label' => cods_text($cd['label'] ?? null, 'Cash on Delivery', 40),
            'description' => cods_text($cd['description'] ?? null, '', 80),
            'showIcon' => cods_bool($cd['showIcon'] ?? null, true),
        ],
        'prepaid' => $prepaid,
        'layout' => [
            'placement' => cods_enum($ly['placement'] ?? '', $placements, 'before_purchase_buttons'),
            'cardLayout' => cods_enum($ly['cardLayout'] ?? '', ['horizontal', 'vertical'], 'horizontal'),
            'cardStyle' => cods_enum($ly['cardStyle'] ?? '', ['border', 'filled', 'minimal'], 'border'),
            'selectedStyle' => cods_enum($ly['selectedStyle'] ?? '', ['border', 'background', 'radio_border'], 'radio_border'),
            'radius' => $radius,
            'spacing' => cods_enum($ly['spacing'] ?? '', ['small', 'medium', 'large'], 'medium'),
            'showRadio' => cods_bool($ly['showRadio'] ?? null, true),
            'showIcons' => cods_bool($ly['showIcons'] ?? null, true),
            'showBanner' => cods_bool($ly['showBanner'] ?? null, true),
            'bannerPlacement' => cods_enum($ly['bannerPlacement'] ?? '', ['above_selector', 'in_online_card', 'below_price'], 'above_selector'),
        ],
        'appearance' => [
            'onlineColor' => cods_hex($ap['onlineColor'] ?? null, '#008060'),
            'codColor' => cods_hex($ap['codColor'] ?? null, '#111827'),
            'cardBackground' => cods_hex($ap['cardBackground'] ?? null, '#ffffff'),
            'borderColor' => cods_hex($ap['borderColor'] ?? null, '#d1d5db'),
            'selectedBackground' => cods_hex($ap['selectedBackground'] ?? null, '#f0fdf4'),
            'badgeBackground' => cods_hex($ap['badgeBackground'] ?? null, '#008060'),
            'badgeText' => cods_hex($ap['badgeText'] ?? null, '#ffffff'),
        ],
    ];
}

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }
if ($_SERVER['REQUEST_METHOD'] !== 'GET') cods_fail(405, 'method_not_allowed', 'GET only');

$shop = strtolower(trim((string)($_GET['shop'] ?? '')));
if (!preg_match('/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/', $shop)) cods_fail(400, 'invalid_shop', 'A valid shop is required.');
$action = $_GET['action'] ?? 'config';

if ($action === 'config') {
    $s = cods_settings($pdo, $shop);
    // The plan publishes COD and the product page payment options (with the
    // prepaid offer) together: feature `cod_checkout`, paused with the other
    // widgets once the month's orders reach the plan's cap.
    $planLive = false;
    $wanted = $s && (!empty($s['enabled']) || (($s['productPayment']['enabled'] ?? false) === true));
    if ($wanted) {
        try {
            $planKey = resolve_plan_key($pdo, $shop);
            $planLive = plan_get_feature_state($planKey, 'cod_checkout') === 'enabled' && !plan_order_cap_exceeded($pdo, $shop, $planKey);
        } catch (Throwable $e) {
            error_log('[cod_storefront] plan lookup: ' . $e->getMessage());
        }
    }
    $live = $planLive && !empty($s['enabled']);
    $payment = $planLive ? cods_product_payment($s, $live) : null;
    if (!$live) cods_ok(array_merge(['enabled' => false], $payment ? ['productPayment' => $payment] : []), 30);

    $surfaces = is_array($s['surfaces'] ?? null) ? $s['surfaces'] : [];
    $buttons = is_array($s['buttons'] ?? null) ? $s['buttons'] : [];
    $productButton = cods_product_button($s['productButton'] ?? null);
    $looks = cods_button_looks($buttons, $productButton['radius']);
    // Settings saved before the fee switch existed charged codFee whenever it was set.
    $feeOn = array_key_exists('codFeeEnabled', $s) ? !empty($s['codFeeEnabled']) : true;
    $feeLabel = mb_substr(trim((string)($s['codFeeLabel'] ?? '')), 0, 40);
    cods_ok([
        'enabled' => true,
        'surfaces' => [
            'drawer' => ($surfaces['drawer'] ?? true) !== false,
            'product' => ($surfaces['product'] ?? true) !== false,
            'combo' => ($surfaces['combo'] ?? true) !== false,
        ],
        // OTP is asked only when the merchant wants it AND the Node app has an
        // SMS provider (Node records that in _runtime whenever it saves).
        'otpRequired' => !empty($s['requireOtp']) && !empty($s['_runtime']['otpAvailable']),
        // WhatsApp (app/services/whatsapp.server.js): the code comes on WhatsApp from
        // BRIX's number, and the store sends order updates from its own number
        // (the popup then shows "Send order updates on WhatsApp").
        'otpChannel' => (($s['_runtime']['otpChannel'] ?? '') === 'whatsapp') ? 'whatsapp' : 'sms',
        'whatsappUpdates' => !empty($s['_runtime']['whatsapp']['orderUpdates']),
        'minOrder' => cods_num($s['minOrder'] ?? 0),
        'maxOrder' => cods_num($s['maxOrder'] ?? 0),
        // false = no online payment below the minimum: the drawer hides its Checkout.
        'rangePayOnline' => ($s['rangePayOnline'] ?? true) !== false,
        // The merchant's words below the minimum ({amount}, {remaining}); '' = the default.
        'belowMinText' => cods_text($s['belowMinText'] ?? '', '', 80),
        'drawerPlacement' => cods_enum($s['drawerPlacement'] ?? '', ['replace', 'above', 'below'], 'above'),
        'comboPlacement' => cods_enum($s['comboPlacement'] ?? '', ['replace', 'above', 'below'], 'below'),
        'drawerSelector' => cods_selector($s['drawerSelector'] ?? ''),
        // Text for the theme drawer's Checkout button; may hold price tags. '' = the theme's.
        'drawerCheckoutText' => cods_text($s['drawerCheckoutText'] ?? '', '', 60),
        // Continue shopping next to Pay now + COD in the drawer; null = off.
        'drawerContinue' => cods_continue($s['drawerContinue'] ?? null),
        // The COD fee by order value (cod.shared.js codFeeOf); null while the
        // fee switch is off or for settings saved before the ranges.
        'codFeeTiers' => $feeOn ? cods_fee_tiers($s['codFeeTiers'] ?? null) : null,
        // Settings saved before the ranges: the fixed fee (0 while the fee switch is off).
        'codFee' => $feeOn ? cods_num($s['codFee'] ?? 0) : 0,
        // From codFeePercentFrom on, the fee is codFeePercent % of the order
        // instead (cod.shared.js codFeeOf). 0 = always codFee.
        'codFeePercent' => $feeOn ? min(50, cods_num($s['codFeePercent'] ?? 0)) : 0,
        'codFeePercentFrom' => cods_num($s['codFeePercentFrom'] ?? 0),
        // Products with their own COD fee (cod.shared.js codProductFee): only
        // them = that fee; mixed with other products = the higher one.
        'codFeeProducts' => $feeOn ? cods_fee_products($s['codFeeProducts'] ?? null) : null,
        'showCodFee' => ($s['showCodFee'] ?? true) !== false,
        'codFeeLabel' => $feeLabel !== '' ? $feeLabel : 'Cash on Delivery Fee',
        // Shipping from the store's Shopify rates: known only at review (the app server prices it).
        'shippingFee' => ($s['shippingMode'] ?? '') === 'shopify' ? 0 : cods_num($s['shippingFee'] ?? 0),
        'freeShippingAbove' => ($s['shippingMode'] ?? '') === 'shopify' ? 0 : cods_num($s['freeShippingAbove'] ?? 0),
        'blockedPincodes' => cods_str_list($s['blockedPincodes'] ?? []),
        'excludedProductTags' => cods_str_list($s['excludedProductTags'] ?? []),
        'excludedBehavior' => cods_enum($s['excludedBehavior'] ?? '', ['unavailable', 'hide'], 'unavailable'),
        // Unlisted products COD may not sell (numeric ids, listed by the Node
        // app on save): their product pages hide the button. Orders are
        // checked on Shopify's live status either way.
        'unlistedBlocked' => cods_id_list($s['_runtime']['unlisted']['blocked'] ?? [], 1000),
        'allowCoupons' => ($s['allowCoupons'] ?? true) !== false,
        'prepaidNudgeText' => (string)($s['prepaidNudgeText'] ?? ''),
        // "Pay online and save?" when Place COD order is tapped; null = off.
        'prepaidPrompt' => cods_prepaid_prompt($s['prepaidPrompt'] ?? null),
        // The checkout "Pay online" hands the cart to (brix_cod.js payVia).
        'payOnlineVia' => cods_enum($s['payOnlineVia'] ?? '', ['auto', 'shopify', 'shiprocket', 'razorpay', 'gokwik'], 'auto'),
        // The address form's fields and the merchant's own fields.
        'form' => cods_form($s['form'] ?? null),
        'buttons' => [
            'drawerText' => (string)($buttons['drawerText'] ?? 'Cash on Delivery'),
            'productText' => (string)($buttons['productText'] ?? 'Buy with Cash on Delivery'),
            'bg' => preg_match('/^#[0-9a-f]{3}([0-9a-f]{3})?$/i', $buttons['bg'] ?? '') ? $buttons['bg'] : '#111827',
            'color' => preg_match('/^#[0-9a-f]{3}([0-9a-f]{3})?$/i', $buttons['color'] ?? '') ? $buttons['color'] : '#ffffff',
            'style' => cods_enum($buttons['style'] ?? '', ['filled', 'outline', 'minimal'], 'filled'),
            'radius' => is_numeric($buttons['radius'] ?? null) ? max(0, min(40, (int)$buttons['radius'])) : 12,
            'comboText' => cods_text($buttons['comboText'] ?? '', 'Cash on Delivery', 60),
            // Each place's own button look (cart drawer, product page, combo page).
            'looks' => $looks,
        ],
        'productButton' => $productButton,
        'sheet' => cods_sheet($s['sheet'] ?? null),
        'tracking' => cods_tracking($s['tracking'] ?? null),
        'productPayment' => $payment,
        // Partial COD (app/utils/partial-cod.shared.js): null = off. The popup
        // only shows the split; the app server works out the real amounts.
        'partialCod' => cods_partial_cod($s['partialCod'] ?? null),
    ], 30);
}

if ($action === 'pincode') {
    $pin = trim((string)($_GET['pin'] ?? ''));
    if (!preg_match('/^[1-9]\d{5}$/', $pin)) cods_fail(400, 'invalid_pincode', 'Enter a valid 6-digit PIN code.');
    $s = cods_settings($pdo, $shop);
    $blocked = in_array($pin, cods_str_list($s['blockedPincodes'] ?? []), true);

    // City/state from India Post. If that lookup fails the shopper types them in.
    $city = '';
    $state = '';
    $ch = curl_init('https://api.postalpincode.in/pincode/' . $pin);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 4, CURLOPT_CONNECTTIMEOUT => 3]);
    $raw = curl_exec($ch);
    curl_close($ch);
    $data = $raw ? json_decode($raw, true) : null;
    if (is_array($data) && ($data[0]['Status'] ?? '') === 'Success' && !empty($data[0]['PostOffice'][0])) {
        $office = $data[0]['PostOffice'][0];
        $city = (string)($office['District'] ?? ($office['Block'] ?? ''));
        $state = (string)($office['State'] ?? '');
    }
    cods_ok(['pincode' => $pin, 'found' => $state !== '', 'city' => $city, 'state' => $state, 'blocked' => $blocked], 300);
}

cods_fail(400, 'invalid_action', 'Unknown action');
