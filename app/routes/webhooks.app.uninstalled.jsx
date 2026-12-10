import { authenticate, sessionStorage } from "../shopify.server";

export const action = async ({ request }) => {
  const { shop, session, topic } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);
  // Only the shop's sessions are removed; merchant Bundle/Packs data is kept.
  if (session) await sessionStorage.deleteSessions(await sessionStorage.findSessionsByShop(shop).then((s) => s.map((x) => x.id)));
  return new Response();
};
