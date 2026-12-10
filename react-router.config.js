// Shopify CLI forwards embedded admin actions through a local proxy. React
// Router can see the proxy's local request URL while the browser Origin is the
// public dev tunnel, so allow the exact tunnel host for UI actions. Keep this
// scoped to recognized development tunnel domains; production stays on the
// default same-origin check.
function getDevTunnelHost() {
  for (const value of [process.env.APP_URL, process.env.SHOPIFY_APP_URL]) {
    if (!value) continue;
    try {
      const { hostname } = new URL(value);
      const isDevTunnel =
        hostname.endsWith('.ngrok-free.dev') ||
        hostname.endsWith('.ngrok-free.app') ||
        hostname.endsWith('.trycloudflare.com');
      // Shopify's --tunnel-url includes the *local forwarding port* (here
      // :5000), but the browser's HTTPS Origin uses the public host on 443
      // and therefore omits that port. allowedActionOrigins matches the
      // Origin host, so only use the hostname here.
      if (isDevTunnel) return hostname;
    } catch {
      // Ignore malformed or unset app URLs and retain the default protection.
    }
  }
  return undefined;
}

const devTunnelHost = getDevTunnelHost();

export default {
  ssr: true,
  ...(devTunnelHost ? { allowedActionOrigins: [devTunnelHost] } : {}),
};
