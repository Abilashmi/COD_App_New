import { authenticate } from "../shopify.server";

// GDPR compliance topics. This app stores no customer personal data;
// shop/redact removal of shop rows is added with the data layer.
export const action = async ({ request }) => {
  const { topic, shop } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);
  return new Response();
};
