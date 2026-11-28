// Makes a new VAPID key pair and prints the private key as JWK JSON, for the Worker's secret.
// Pipe it straight into Cloudflare so the key never lands in a file or the repo:
//
//   node scripts/make-vapid-key.mjs | npx wrangler secret put VAPID_PRIVATE_KEY
//
// Replacing the key later turns off reminders on every device until they're turned on again.

const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
  'sign',
  'verify',
]);
const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', privateKey);
process.stdout.write(JSON.stringify({ kty, crv, x, y, d }));
