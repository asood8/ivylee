import test from 'node:test';
import assert from 'node:assert/strict';
import { b64urlDecode, b64urlEncode, encrypt, importVapidKey, vapidAuthorization } from '../src/webpush.js';

// The worked example from RFC 8291, Appendix A and Section 5.
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };

// Imports a P-256 key pair from a base64url private key and uncompressed public key.
async function importPair(privateKey, publicKey, algorithm, privateUses, publicUses) {
  const raw = b64urlDecode(publicKey);
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: b64urlEncode(raw.slice(1, 33)),
    y: b64urlEncode(raw.slice(33)),
    d: privateKey,
  };
  return {
    privateKey: await crypto.subtle.importKey('jwk', jwk, algorithm, false, privateUses),
    publicKey: await crypto.subtle.importKey('raw', raw, algorithm, true, publicUses),
  };
}

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// Decrypts a message the way the receiving browser does, written separately from encrypt().
async function decrypt(body, uaKeys, uaPublic, auth) {
  const salt = body.slice(0, 16);
  const idLength = body[20];
  const asPublic = body.slice(21, 21 + idLength);
  const ciphertext = body.slice(21 + idLength);
  const asKey = await crypto.subtle.importKey('raw', asPublic, ECDH, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, uaKeys.privateKey, 256));
  const text = new TextEncoder();
  const keyInfo = new Uint8Array([...text.encode('WebPush: info\0'), ...b64urlDecode(uaPublic), ...asPublic]);
  const ikm = await hkdf(b64urlDecode(auth), ecdh, keyInfo, 32);
  const cek = await hkdf(salt, ikm, text.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, text.encode('Content-Encoding: nonce\0'), 12);
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const padded = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aesKey, ciphertext));
  assert.equal(padded[padded.length - 1], 2, 'last record ends with 0x02');
  return new TextDecoder().decode(padded.slice(0, -1));
}

test('base64url round-trips without padding', () => {
  const bytes = new Uint8Array([0, 251, 255, 62, 63, 1]);
  const text = b64urlEncode(bytes);
  assert.doesNotMatch(text, /[+/=]/);
  assert.deepEqual(b64urlDecode(text), bytes);
});

test('encryption matches the RFC 8291 example exactly', async () => {
  const serverKeys = await importPair(RFC.asPrivate, RFC.asPublic, ECDH, ['deriveBits'], []);
  const body = await encrypt(
    RFC.plaintext,
    { p256dh: RFC.uaPublic, auth: RFC.auth },
    { serverKeys, salt: b64urlDecode(RFC.salt) },
  );
  assert.equal(b64urlEncode(body), RFC.body);
});

test('the decryption used in these tests reads the RFC example', async () => {
  const uaKeys = await importPair(RFC.uaPrivate, RFC.uaPublic, ECDH, ['deriveBits'], []);
  assert.equal(await decrypt(b64urlDecode(RFC.body), uaKeys, RFC.uaPublic, RFC.auth), RFC.plaintext);
});

test('a message with fresh keys can be read only by its device', async () => {
  const device = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const p256dh = b64urlEncode(await crypto.subtle.exportKey('raw', device.publicKey));
  const auth = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
  const message = JSON.stringify({ title: 'Plan tomorrow', body: 'Write down tomorrow’s six.' });

  const first = await encrypt(message, { p256dh, auth });
  const second = await encrypt(message, { p256dh, auth });
  assert.notDeepEqual(first, second, 'each message gets a new salt and key');
  assert.equal(await decrypt(first, device, p256dh, auth), message);

  const otherAuth = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
  await assert.rejects(decrypt(first, device, p256dh, otherAuth));
});

test('VAPID header is a valid ES256 token for the push service', async () => {
  const pair = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']);
  const jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));
  const vapid = await importVapidKey(jwk);
  const now = Date.UTC(2026, 10, 27, 21);

  const header = await vapidAuthorization(
    'https://web.push.apple.com/QGuQyavXuu/abc',
    vapid,
    'https://github.com/asood8/ivylee',
    now,
  );
  const [, token, key] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(key, vapid.publicKey);
  assert.equal(b64urlDecode(key).length, 65);

  const [head, claims, signature] = token.split('.');
  assert.deepEqual(JSON.parse(new TextDecoder().decode(b64urlDecode(head))), { typ: 'JWT', alg: 'ES256' });
  assert.deepEqual(JSON.parse(new TextDecoder().decode(b64urlDecode(claims))), {
    aud: 'https://web.push.apple.com',
    exp: now / 1000 + 12 * 3600,
    sub: 'https://github.com/asood8/ivylee',
  });

  const publicKey = await crypto.subtle.importKey('raw', b64urlDecode(key), ECDSA, false, ['verify']);
  const valid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    publicKey,
    b64urlDecode(signature),
    new TextEncoder().encode(`${head}.${claims}`),
  );
  assert.ok(valid, 'signature verifies with the public key in the header');
});
