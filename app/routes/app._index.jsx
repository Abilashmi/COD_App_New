import { redirect } from "react-router";

// The app opens straight on the COD dashboard (keeps Shopify's query string).
export const loader = async ({ request }) => {
  const url = new URL(request.url);
  throw redirect(`/app/cod${url.search}`);
};
