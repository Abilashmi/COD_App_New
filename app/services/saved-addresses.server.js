// Test harness stub. In BRIX Convert this module stores shoppers' addresses
// (encrypted) from order webhooks and offers them in the COD popup after the
// OTP step. It was not part of the COD copy. api.cod.otp.jsx only calls it for
// stores in OTP_WALLET_SHOPS, and the popup works without it: the shopper
// simply types the address.
export async function savedAddressesForShopper() {
  return [];
}
