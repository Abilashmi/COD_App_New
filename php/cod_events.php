<?php
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/cod_analytics_schema.php';

/**
 * BRIX COD test app: the storefront's COD funnel counter (new; not part of BRIX Convert).
 *
 * The app embed (extensions/brix-cod-theme/blocks/cod_embed.liquid) posts here, through
 * the App Proxy, each step a shopper reaches in the COD popup and each payment choice
 * on a product page. It does so only when the shopper allows analytics.
 *
 *   POST ?shop=<shop>.myshopify.com   (added and signed by Shopify's App Proxy)
 *        { event, value?, currency?, detail? }
 *
 * Stored: shop, event, cart value, currency, time. Nothing about the shopper.
 */

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function ce_reply($status, $body) {
    http_response_code($status);
    echo json_encode($body);
    exit;
}

const CE_EVENTS = [
    // COD popup, in order
    'popup_opened', 'otp_verified', 'address_added', 'payment_step', 'order_placed',
    // product page payment options
    'payment_options_viewed', 'payment_method_selected', 'prepaid_offer_viewed', 'prepaid_offer_clicked',
];

if ($_SERVER['REQUEST_METHOD'] !== 'POST') ce_reply(405, ['success' => false, 'code' => 'method_not_allowed']);

$shop = strtolower(trim((string)($_GET['shop'] ?? '')));
if (!preg_match('/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/', $shop)) ce_reply(400, ['success' => false, 'code' => 'invalid_shop']);

$raw = file_get_contents('php://input');
if (strlen($raw) > 2048) ce_reply(413, ['success' => false, 'code' => 'too_large']);
$body = json_decode($raw ?: '{}', true);
if (!is_array($body)) ce_reply(400, ['success' => false, 'code' => 'invalid_json']);

$event = (string)($body['event'] ?? '');
if (!in_array($event, CE_EVENTS, true)) ce_reply(400, ['success' => false, 'code' => 'invalid_event']);
$detail = (string)($body['detail'] ?? '');
if (!preg_match('/^[a-z_,]{0,32}$/', $detail)) $detail = '';
$value = isset($body['value']) && is_numeric($body['value']) ? max(0, min(99999999, round((float)$body['value'], 2))) : null;
$currency = isset($body['currency']) && preg_match('/^[A-Z]{3}$/', (string)$body['currency']) ? (string)$body['currency'] : null;

try {
    cod_ensure_funnel_table($pdo);
    $pdo->prepare('INSERT INTO cod_funnel_events (shop, event, detail, value, currency) VALUES (?, ?, ?, ?, ?)')
        ->execute([$shop, $event, $detail, $value, $currency]);
} catch (PDOException $e) {
    error_log('[cod_events] ' . $e->getMessage());
    ce_reply(503, ['success' => false, 'code' => 'database_error']);
}

ce_reply(200, ['success' => true]);
