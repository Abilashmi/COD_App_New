import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

// Embedded Shopify apps are served from SHOPIFY_APP_URL; the dev server just
// needs to be reachable on PORT. No production host is hardcoded here.
// This CLI passes the tunnel URL as APP_URL; the app code reads SHOPIFY_APP_URL.
process.env.SHOPIFY_APP_URL = process.env.SHOPIFY_APP_URL || process.env.APP_URL || "";
const host = new URL(process.env.SHOPIFY_APP_URL || "http://localhost").hostname;
const port = Number(process.env.PORT || 3000);

export default defineConfig({
  server: {
    // Dev only: the app's own host plus Cloudflare dev tunnels used by `shopify app dev`.
    allowedHosts: [host, ".trycloudflare.com"],
    port,
    cors: { preflightContinue: true },
    // The dev server serves any file under the project folder, and the tunnel makes
    // it public. Keep Vite's defaults and add what must never leave this PC: the
    // session database (shop access tokens), the PHP backend's source, logs, scripts.
    fs: {
      deny: [
        ".env", ".env.*", "*.{crt,pem}", "**/.git/**",
        "**/*.sqlite", "**/*.sqlite-journal", "**/prisma/**",
        "**/php/**", "**/logs/**", "**/scripts/**", "*.php",
      ],
    },
  },
  plugins: [reactRouter(), tsconfigPaths()],
  build: { assetsInlineLimit: 0 },
  // One React / React Router instance, always.
  resolve: { dedupe: ["react", "react-dom", "react-router"] },
  // Pre-bundle every browser dependency at startup. If Vite discovers one later (e.g. recharts on the
  // analytics page) it re-optimizes mid-session, and an open admin iframe ends up mixing old and new
  // chunks: two React copies -> "Cannot read properties of null (reading 'useContext')".
  optimizeDeps: {
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "react-router",
      "@shopify/polaris",
      "@shopify/polaris-icons",
      "@shopify/app-bridge-react",
      "@shopify/shopify-app-react-router/react",
    ],
  },
});
