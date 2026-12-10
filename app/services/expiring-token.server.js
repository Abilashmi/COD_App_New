/**
 * Swaps a store's old non-expiring offline token for an expiring one.
 *
 * `future.expiringOfflineAccessTokens` only covers new tokens: a session saved
 * before it has no `expires`, so the library treats it as good forever and keeps
 * sending it (Shopify's "Deprecated offline tokens" warning). Every path
 * (admin pages, webhooks, unauthenticated.admin) loads its session through
 * session storage, so the swap happens there, the first time one is loaded.
 * https://shopify.dev/docs/apps/build/authentication-authorization/migrate-to-expiring-offline-access-tokens
 *
 * Shopify ends the old token at the exchange. Until the new pair is saved the
 * old one stays in the database, and asking again with it returns the same pair
 * for 7 days, so a lost reply or a failed save is retried on the next load.
 * Never throws: a failed swap leaves the session as it was.
 */
const OFFLINE_TOKEN_TYPE = 'urn:shopify:params:oauth:token-type:offline-access-token';
const REFUSED_WAIT_MS = 5 * 60 * 1000;
// No clear answer (timeout, network, 429, 5xx): Shopify may already have ended
// the old token, so ask again soon.
const UNKNOWN_WAIT_MS = 15 * 1000;
const TIMEOUT_MS = 3000; // webhooks must be answered quickly

export function needsExpiringToken(session) {
  return Boolean(
    session &&
    !session.isOnline &&
    session.accessToken &&
    !session.expires &&
    !session.refreshToken &&
    /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(session.shop || ''),
  );
}

export function withExpiringOfflineTokens(storage, {
  apiKey,
  apiSecret,
  fetchImpl = (...args) => fetch(...args),
  now = Date.now,
  log = console,
} = {}) {
  const load = storage.loadSession.bind(storage);
  const running = new Map(); // shop -> exchange in progress
  const retryAt = new Map(); // shop -> earliest time to try again after a failure

  async function exchange(session) {
    const { shop } = session;
    const response = await fetchImpl(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        client_id: apiKey,
        client_secret: apiSecret,
        subject_token: session.accessToken,
        subject_token_type: OFFLINE_TOKEN_TYPE,
        requested_token_type: OFFLINE_TOKEN_TYPE,
        expiring: '1',
      }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token || !data.refresh_token || !(data.expires_in > 0)) {
      const error = new Error(`HTTP ${response.status} ${String(data.error || 'unexpected reply').slice(0, 80)}`);
      error.refused = response.status >= 400 && response.status < 500 && response.status !== 429;
      throw error;
    }
    return data;
  }

  async function migrate(session) {
    const { shop } = session;
    if (now() < (retryAt.get(shop) ?? 0)) return null;
    let data;
    try {
      data = await exchange(session);
    } catch (error) {
      retryAt.set(shop, now() + (error?.refused ? REFUSED_WAIT_MS : UNKNOWN_WAIT_MS));
      log.warn(`[expiring-token] ${shop}: not migrated (${String(error?.message || error).slice(0, 120)})`);
      return null;
    }
    retryAt.delete(shop);
    session.accessToken = data.access_token;
    session.refreshToken = data.refresh_token;
    session.expires = new Date(now() + data.expires_in * 1000);
    if (data.refresh_token_expires_in > 0) {
      session.refreshTokenExpires = new Date(now() + data.refresh_token_expires_in * 1000);
    }
    if (data.scope) session.scope = data.scope;
    try {
      await storage.storeSession(session);
      log.info(`[expiring-token] ${shop}: migrated`);
    } catch (error) {
      // The old row is still there: the next load asks again and gets the same pair.
      log.error(`[expiring-token] ${shop}: new token not saved (${String(error?.message || error).slice(0, 120)})`);
    }
    return session;
  }

  storage.loadSession = async (id) => {
    const session = await load(id);
    if (!needsExpiringToken(session)) return session;
    const { shop } = session;
    if (!running.has(shop)) running.set(shop, migrate(session).finally(() => running.delete(shop)));
    return (await running.get(shop)) || session;
  };
  return storage;
}
