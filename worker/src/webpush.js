// Web Push with no dependencies, using the Web Crypto API that Workers (and Node) provide.
// Messages are encrypted for one device (RFC 8291) and signed with this server's VAPID key
// (RFC 8292), so push services know who sent them and only that device can read them.

const encoder = new TextEncoder();
const P256_ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const RECORD_SIZE = 4096;

export function b64urlEncode(bytes) {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(text) {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

// Encrypts `payload` (a string) for a subscription's keys, as an aes128gcm message body.
// Tests pass a fixed `serverKeys` and `salt`; normally both are new for every message.
export async function encrypt(payload, { p256dh, auth }, { serverKeys, salt } = {}) {
  const uaPublic = b64urlDecode(p256dh);
  const authSecret = b64urlDecode(auth);
  serverKeys ??= await crypto.subtle.generateKey(P256_ECDH, false, ['deriveBits']);
  salt ??= crypto.getRandomValues(new Uint8Array(16));

  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', serverKeys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, P256_ECDH, false, []);
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, serverKeys.privateKey, 256),
  );

  const keyInfo = concat(encoder.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const cek = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 12);

  // One record: the message, then 0x02 to mark it as the last record.
  const plaintext = concat(encoder.encode(payload), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext));

  // Header: salt, record size, then the server's public key for this message.
  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  return concat(header, asPublic, ciphertext);
}

// Loads the VAPID key from the secret, stored as a JWK (JSON) string.
export async function importVapidKey(jwkText) {
  const { x, y, d } = JSON.parse(jwkText);
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const publicKey = b64urlEncode(concat(new Uint8Array([4]), b64urlDecode(x), b64urlDecode(y)));
  return { privateKey, publicKey };
}

// The Authorization header for one push service. The token is valid for 12 hours.
export async function vapidAuthorization(endpoint, { privateKey, publicKey }, subject, now = Date.now()) {
  const json = (value) => b64urlEncode(encoder.encode(JSON.stringify(value)));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject };
  const unsigned = `${json({ typ: 'JWT', alg: 'ES256' })}.${json(claims)}`;
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    encoder.encode(unsigned),
  );
  return `vapid t=${unsigned}.${b64urlEncode(signature)}, k=${publicKey}`;
}

// Sends one message. Returns the push service's response.
export async function sendPush({ endpoint, p256dh, auth }, payload, vapid, subject, { ttl = 4 * 3600 } = {}) {
  return fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthorization(endpoint, vapid, subject),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttl),
      Urgency: 'normal',
    },
    body: await encrypt(payload, { p256dh, auth }),
  });
}
