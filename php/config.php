<?php
/**
 * Local test config for the standalone BRIX COD app (NOT the live int.thebrix.io one).
 *
 * Every PHP endpoint here loads this file first. It provides $pdo, and it keeps
 * this app away from every live system:
 *   - MySQL must be on this PC (the app's own database, brix_cod_test).
 *   - cod_checkout.php relays to BRIX_APP_URL and, when that isn't set, falls back
 *     to BRIX Convert's live app server. Here it must be this app on localhost.
 *   - otp_wallet.php talks to Digifyce, BRIX Convert's live SMS / payment wallet.
 *     Never from here.
 * scripts/dev.mjs starts `php -S` with the app's .env in its environment.
 */

function brix_is_local_host($host) {
    return in_array(strtolower(trim((string)$host, '[]')), ['127.0.0.1', 'localhost', '::1'], true);
}

function brix_is_local_url($url) {
    $host = parse_url((string)$url, PHP_URL_HOST);
    return is_string($host) && brix_is_local_host($host);
}

if (!brix_is_local_url(getenv('BRIX_APP_URL'))) {
    error_log('[config] BRIX_APP_URL is not a local URL, so COD relays are switched off.');
    putenv('BRIX_APP_URL=http://127.0.0.1:9'); // nothing listens there: the relay fails closed
}
putenv('DIGIFYCE_API_URL=http://127.0.0.1:9');
putenv('DIGIFYCE_API_KEY=');

$host = getenv('MYSQL_HOST') ?: '127.0.0.1';
$port = getenv('MYSQL_PORT') ?: '3306';
$name = getenv('MYSQL_DATABASE') ?: 'brix_cod_test';
$user = getenv('MYSQL_USER') ?: 'root';
$pass = getenv('MYSQL_PASSWORD') ?: '';

function brix_config_fail($message) {
    error_log('[config] ' . $message);
    header('Content-Type: application/json; charset=utf-8');
    http_response_code(503);
    echo json_encode(['success' => false, 'error' => 'DB Connection Failed']);
    exit;
}

if (!brix_is_local_host($host)) brix_config_fail("MYSQL_HOST $host is not this PC; this test app only uses a local database.");

try {
    $pdo = new PDO("mysql:host=$host;port=$port;dbname=$name;charset=utf8mb4", $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
} catch (PDOException $e) {
    brix_config_fail('DB Connection Failed: ' . $e->getMessage());
}
