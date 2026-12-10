import { authenticate } from "../shopify.server";

// Storefront -> Shopify App Proxy (/apps/brix-cod/*) -> here -> local PHP backend.
//
// In BRIX Convert, brix_cod.js calls the public PHP host (int.thebrix.io)
// directly. In this test app the PHP backend runs on localhost (scripts/dev.mjs),
// so the app embed sets data-php="/apps/brix-cod" and Shopify forwards those
// calls here, through the same tunnel `shopify app dev` opens for the app.
// The storefront-facing PHP server (scripts/dev.mjs), not the internal one.
const PHP = (process.env.PHP_PUBLIC_URL || "http://127.0.0.1:8787").replace(/\/$/, "");

// Only what the storefront calls: brix_cod.js (settings, checkout) and the app
// embed's COD funnel counter. Everything else in php/ (db_proxy.php,
// cod_settings.php, ...) is server-to-server only.
const PUBLIC_FILES = new Set(["cod_storefront.php", "cod_checkout.php", "cod_events.php"]);

function clientIp(request) {
  const forwarded = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  return forwarded || request.headers.get("cf-connecting-ip") || "";
}

async function forward(request, params) {
  const file = params["*"] || "";
  if (!PUBLIC_FILES.has(file)) return new Response("Not found", { status: 404 });
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });

  // Shopify signs every App Proxy request; anything unsigned is refused here.
  await authenticate.public.appProxy(request);

  // Only these headers are passed on. Never the caller's own
  // X-Brix-Internal-Secret / X-Forge-Secret.
  const headers = { Accept: "application/json" };
  const type = request.headers.get("content-type");
  if (type) headers["Content-Type"] = type;
  const ua = request.headers.get("user-agent");
  if (ua) headers["User-Agent"] = ua;
  const ip = clientIp(request);
  if (ip) headers["CF-Connecting-IP"] = ip; // cod_checkout.php reads the shopper's IP from here

  const url = new URL(request.url);
  const init = { method: request.method, headers, signal: AbortSignal.timeout(60_000) };
  if (request.method === "POST") init.body = await request.text();

  try {
    const res = await fetch(`${PHP}/${file}${url.search}`, init);
    return new Response(await res.text(), {
      status: res.status,
      headers: { "Content-Type": res.headers.get("content-type") || "application/json", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error(`[php proxy] ${file} failed:`, error?.message || error);
    return Response.json(
      { success: false, code: "app_unavailable", error: "Cash on Delivery is temporarily unavailable. Please try again, or pay online." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export const loader = ({ request, params }) => forward(request, params);
export const action = ({ request, params }) => forward(request, params);
