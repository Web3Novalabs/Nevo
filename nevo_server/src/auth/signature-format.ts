/** Domain separator SEP-53 prepends to a message before hashing it. */
export const SEP53_PREFIX = 'Stellar Signed Message:\n';

/** A 64-byte Ed25519 signature in padded base64, as wallets return it. */
export const SEP53_BASE64_SIGNATURE = /^[A-Za-z0-9+/]{86}==$/;

/** A 64-byte Ed25519 signature in hex, as scripted clients send it. */
export const RAW_HEX_SIGNATURE = /^[0-9a-fA-F]{128}$/;

/** Either accepted encoding. Their lengths differ, so they cannot overlap. */
export const AUTH_SIGNATURE = new RegExp(
  `${SEP53_BASE64_SIGNATURE.source}|${RAW_HEX_SIGNATURE.source}`,
);
