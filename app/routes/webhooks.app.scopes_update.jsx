import { authenticate, sessionStorage } from "../shopify.server";

export const action = async ({ request }) => {
  const { payload, session, topic, shop } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);
  if (session) {
    session.scope = Array.isArray(payload.current) ? payload.current.join(",") : payload.current;
    await sessionStorage.storeSession(session);
  }
  return new Response();
};
