<?php
/**
 * BRIX COD test app: tables for COD analytics (new; not part of BRIX Convert).
 * Used by cod_events.php and scripts/setup-db.php.
 */

/**
 * One row per step a shopper reached in the COD popup, or per payment choice on
 * a product page (cod_events.php). No personal data: shop, event, cart value, time.
 */
function cod_ensure_funnel_table($pdo) {
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS cod_funnel_events (
            id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            shop        VARCHAR(255) NOT NULL,
            event       VARCHAR(32) NOT NULL,
            detail      VARCHAR(32) NOT NULL DEFAULT '',
            value       DECIMAL(12,2) NULL,
            currency    CHAR(3) NULL,
            created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY idx_cod_funnel_shop (shop, created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");
}
