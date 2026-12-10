import { redirect } from "react-router";

// Shopify opens the app at /?shop=...; forward to the embedded admin shell.
export const loader = async ({ request }) => {
  const url = new URL(request.url);
  if (url.searchParams.get("shop")) throw redirect(`/app?${url.searchParams.toString()}`);
  throw redirect("/app");
};
