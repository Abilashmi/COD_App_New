<?php
/**
 * Local database setup for the BRIX COD test app (`npm run db:setup`). Safe to re-run.
 *
 * Uses only this app's own database on this PC (MYSQL_* in .env, default
 * brix_cod_test on 127.0.0.1). Never BRIX Convert's or any live database.
 *
 * Creates every table the app uses:
 *   COD          cod_settings, cod_otp, cod_orders, cod_secrets (php/cod_helpers.php),
 *                partial_cod_orders (app/services/partial-cod.server.js)
 *   Analytics    cod_funnel_events (php/cod_analytics_schema.php)
 *   Plans        shops (plan per store), and analytics_daily_rollup as a VIEW over the
 *                COD orders: a plan's monthly order limit counts COD orders
 *                (php/plan_helpers.php and app/services/billing.server.js read it)
 *   Box combos   combo_templates (read when pricing a cart; empty here)
 *   WhatsApp     wa_accounts, wa_templates, wa_messages (app/services/whatsapp.server.js)
 * and a shops row for the dev store (Free plan; an existing row keeps its plan).
 *
 *   php scripts/setup-db.php [shop.myshopify.com]
 */

$root = dirname(__DIR__);
$env = [];
if (is_file("$root/.env")) {
    foreach (file("$root/.env", FILE_IGNORE_NEW_LINES) as $line) {
        if (preg_match('/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/', $line, $m) && $line[0] !== '#') $env[$m[1]] = trim($m[2], "\"'");
    }
}
$get = fn($key, $default) => (getenv($key) !== false && getenv($key) !== '') ? getenv($key) : (($env[$key] ?? '') !== '' ? $env[$key] : $default);

$host = $get('MYSQL_HOST', '127.0.0.1');
$port = $get('MYSQL_PORT', '3306');
$name = $get('MYSQL_DATABASE', 'brix_cod_test');
$user = $get('MYSQL_USER', 'root');
$pass = $get('MYSQL_PASSWORD', '');
$shop = strtolower($argv[1] ?? 'cartstoreviewer.myshopify.com');

if (!in_array(strtolower(trim($host, '[]')), ['127.0.0.1', 'localhost', '::1'], true)) exit("MYSQL_HOST must be this PC (127.0.0.1): this test app only uses a local database.\n");
if (!preg_match('/^brix_cod[a-z0-9_]*$/', $name)) exit("MYSQL_DATABASE must be this app's own database, named brix_cod... (got $name).\n");
if (!preg_match('/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/', $shop)) exit("Give a shop like cartstoreviewer.myshopify.com\n");

try {
    $pdo = new PDO("mysql:host=$host;port=$port;charset=utf8mb4", $user, $pass, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
} catch (PDOException $e) {
    exit("Could not connect to MySQL at $host:$port as $user: " . $e->getMessage() . "\nStart MySQL in the XAMPP Control Panel first.\n");
}

$pdo->exec("CREATE DATABASE IF NOT EXISTS `$name` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
$pdo->exec("USE `$name`");

// COD tables, exactly as the PHP endpoints create them on first use.
require_once "$root/php/cod_helpers.php";
require_once "$root/php/cod_analytics_schema.php";
cod_ensure_tables($pdo);
cod_ensure_funnel_table($pdo);

// Partial COD (same as ensurePartialCodTable + its added columns in partial-cod.server.js).
$pdo->exec("
    CREATE TABLE IF NOT EXISTS partial_cod_orders (
        code VARCHAR(32) NOT NULL,
        shop VARCHAR(255) NOT NULL,
        expected_total DECIMAL(12,2) NOT NULL,
        advance DECIMAL(12,2) NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        status VARCHAR(16) NOT NULL DEFAULT 'created',
        order_id VARCHAR(64) NULL,
        order_name VARCHAR(64) NULL,
        paid DECIMAL(12,2) NULL,
        balance_added DECIMAL(12,2) NULL,
        error VARCHAR(500) NULL,
        customer_name VARCHAR(120) NULL,
        pincode VARCHAR(10) NULL,
        surface VARCHAR(16) NULL,
        wa_opt_in TINYINT(1) NOT NULL DEFAULT 0,
        track_json TEXT NULL,
        meta_status VARCHAR(16) NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (code),
        KEY idx_partial_cod_shop (shop, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
");
// Columns added after the table first shipped (an older local table gets them here).
foreach ([
    'customer_name VARCHAR(120) NULL',
    'pincode VARCHAR(10) NULL',
    'surface VARCHAR(16) NULL',
    'wa_opt_in TINYINT(1) NOT NULL DEFAULT 0',
    // Meta for Partial COD orders (BRIX Convert, 4 Dec 2026).
    'track_json TEXT NULL',
    'meta_status VARCHAR(16) NULL',
] as $column) {
    try {
        $pdo->exec("ALTER TABLE partial_cod_orders ADD COLUMN $column");
    } catch (PDOException $e) {
        if (stripos($e->getMessage(), 'Duplicate column') === false) throw $e;
    }
}

// Plans: one row per store (app/services/plan-permissions.server.js, php/plan_helpers.php).
$pdo->exec("
    CREATE TABLE IF NOT EXISTS shops (
        id                       INT UNSIGNED NOT NULL AUTO_INCREMENT,
        shop_domain              VARCHAR(255) NOT NULL,
        plan_name                VARCHAR(100) NULL,
        plan_key                 VARCHAR(20) NOT NULL DEFAULT 'free',
        pending_plan_key         VARCHAR(20) NULL DEFAULT NULL,
        subscription_id          VARCHAR(255) NULL,
        subscription_status      VARCHAR(50) NULL,
        billing_interval         VARCHAR(10) NOT NULL DEFAULT 'monthly',
        pending_billing_interval VARCHAR(10) NULL DEFAULT NULL,
        plan_synced_at           DATETIME NULL DEFAULT NULL,
        trial_ends_on            DATE NULL DEFAULT NULL,
        created_at               DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at               DATETIME NULL DEFAULT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_shops_domain (shop_domain)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
");

// Monthly order count per plan = COD orders placed (COD popup + Partial COD), per day.
// A VIEW, so it is always current. An empty table of the same name (an older setup) is replaced.
$type = $pdo->prepare("SELECT TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'analytics_daily_rollup'");
$type->execute([$name]);
if ($type->fetchColumn() === 'BASE TABLE') {
    if ((int)$pdo->query('SELECT COUNT(*) FROM analytics_daily_rollup')->fetchColumn() > 0) {
        exit("analytics_daily_rollup is a table with rows in it; not replacing it. Empty or drop it, then run this again.\n");
    }
    $pdo->exec('DROP TABLE analytics_daily_rollup');
}
$pdo->exec("
    CREATE OR REPLACE VIEW analytics_daily_rollup AS
    SELECT shop_domain, date,
           COUNT(*)     AS billable_order_count,
           COUNT(*)     AS order_count,
           SUM(revenue) AS revenue,
           0            AS fbt_order_count,
           0            AS combo_order_count
      FROM (
            SELECT shop AS shop_domain, DATE(created_at) AS date, COALESCE(total, 0) AS revenue
              FROM cod_orders WHERE status = 'placed'
            UNION ALL
            SELECT shop, DATE(created_at), expected_total
              FROM partial_cod_orders WHERE order_id IS NOT NULL AND status IN ('processing', 'done', 'failed')
           ) AS cod
     GROUP BY shop_domain, date
");

$pdo->exec("
    CREATE TABLE IF NOT EXISTS combo_templates (
        id                 INT UNSIGNED NOT NULL AUTO_INCREMENT,
        shop_domain        VARCHAR(255) NOT NULL,
        is_active          TINYINT(1) NOT NULL DEFAULT 0,
        customization_data LONGTEXT NULL,
        PRIMARY KEY (id),
        KEY idx_combo_templates_shop (shop_domain)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
");

// WhatsApp (same DDL as WA_TABLES in app/services/whatsapp.server.js). Phone numbers
// are stored masked only; tokens are encrypted by the Node app.
$pdo->exec("
    CREATE TABLE IF NOT EXISTS wa_accounts (
        shop            VARCHAR(255) NOT NULL,
        method          VARCHAR(16)  NOT NULL DEFAULT 'manual',
        waba_id         VARCHAR(32)  NOT NULL,
        phone_number_id VARCHAR(32)  NOT NULL,
        display_phone   VARCHAR(32)  NULL,
        verified_name   VARCHAR(255) NULL,
        quality_rating  VARCHAR(16)  NULL,
        token_enc       TEXT         NULL,
        subscribed      TINYINT(1)   NOT NULL DEFAULT 0,
        connected_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (shop),
        KEY idx_wa_accounts_phone (phone_number_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
");
$pdo->exec("
    CREATE TABLE IF NOT EXISTS wa_templates (
        shop             VARCHAR(255) NOT NULL,
        event_key        VARCHAR(32)  NOT NULL,
        enabled          TINYINT(1)   NOT NULL DEFAULT 0,
        draft_json       TEXT         NULL,
        version          INT          NOT NULL DEFAULT 0,
        name             VARCHAR(255) NULL,
        language         VARCHAR(16)  NULL,
        meta_template_id VARCHAR(64)  NULL,
        status           VARCHAR(24)  NOT NULL DEFAULT 'DRAFT',
        rejected_reason  VARCHAR(255) NULL,
        submitted_json   TEXT         NULL,
        live_name        VARCHAR(255) NULL,
        live_language    VARCHAR(16)  NULL,
        live_json        TEXT         NULL,
        submitted_at     DATETIME     NULL,
        updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (shop, event_key),
        KEY idx_wa_templates_meta (meta_template_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
");
$pdo->exec("
    CREATE TABLE IF NOT EXISTS wa_messages (
        id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        shop          VARCHAR(255) NOT NULL,
        event_key     VARCHAR(32)  NOT NULL,
        sender        VARCHAR(8)   NOT NULL,
        order_id      VARCHAR(64)  NULL,
        order_name    VARCHAR(32)  NULL,
        phone_masked  VARCHAR(16)  NOT NULL,
        template_name VARCHAR(255) NULL,
        wamid         VARCHAR(160) NULL,
        status        VARCHAR(16)  NOT NULL,
        error_code    VARCHAR(16)  NULL,
        error_text    VARCHAR(255) NULL,
        reply         VARCHAR(16)  NULL,
        reply_at      DATETIME     NULL,
        billable      TINYINT(1)   NOT NULL DEFAULT 0,
        price_paise   INT          NOT NULL DEFAULT 0,
        created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_wa_messages_shop (shop, created_at),
        KEY idx_wa_messages_wamid (wamid),
        KEY idx_wa_messages_order (shop, order_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
");

// The dev store starts on Free; a store that already has a row keeps its plan (Plans page).
$pdo->prepare("INSERT IGNORE INTO shops (shop_domain, plan_key, plan_name, plan_synced_at, updated_at) VALUES (?, 'free', 'Free', NOW(), NOW())")->execute([$shop]);
$plan = $pdo->prepare('SELECT plan_key FROM shops WHERE shop_domain = ?');
$plan->execute([$shop]);

$tables = $pdo->query('SHOW FULL TABLES')->fetchAll(PDO::FETCH_NUM);
echo "Database `$name` on $host:$port is ready.\n";
foreach ($tables as [$table, $kind]) echo "  $table" . ($kind === 'VIEW' ? ' (view)' : '') . "\n";
echo "$shop is on the " . $plan->fetchColumn() . " plan.\n";
