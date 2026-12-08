// The catalogue's signing key (D5): signs payloads as compact JWS with ES256 and publishes
// the public keys as a JWKS. The key comes from CATALOG_SIGNING_KEY, the optional next key
// from CATALOG_NEXT_KEY. Private key material never appears in output or error messages.
import { readFile } from 'node:fs/promises';

import { CompactSign, calculateJwkThumbprint, importJWK } from 'jose';

const ALG = 'ES256';
const PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'];

// Accepts what the environment variable holds: a JWK object, a JSON string, or a path to
// a file containing the JWK. Errors name the problem, never the value.
async function readJwk(value, name) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${name}: expected a JWK, a JSON string or a file path`);
  }
  let text = value.trim();
  if (!text.startsWith('{')) {
    try {
      text = await readFile(text, 'utf8');
    } catch (err) {
      throw new Error(`${name}: cannot read the key file (${err.code ?? 'error'})`, { cause: err });
    }
  }
  let jwk;
  try {
    jwk = JSON.parse(text);
  } catch {
    throw new Error(`${name}: not valid JSON`);
  }
  if (!jwk || typeof jwk !== 'object' || Array.isArray(jwk)) {
    throw new Error(`${name}: not a JWK object`);
  }
  return jwk;
}

const isP256 = (jwk) =>
  jwk.kty === 'EC' && jwk.crv === 'P-256' && typeof jwk.x === 'string' && typeof jwk.y === 'string';

const publicMembers = ({ kty, crv, x, y }) => ({ kty, crv, x, y });

async function publish(jwk) {
  const pub = publicMembers(jwk);
  const kid = await calculateJwkThumbprint(pub, 'sha256');
  return { ...pub, kid, alg: ALG, use: 'sig' };
}

async function importOrThrow(jwk, message) {
  try {
    return await importJWK(jwk, ALG);
  } catch {
    throw new Error(message);
  }
}

/**
 * Reads and checks an EC P-256 private key, as loadSigner and the federation key need it.
 * @param {object|string} value a JWK, its JSON, or a path to a file holding it
 * @param {string} name names the key in error messages
 * @returns {Promise<{ privateKey: CryptoKey, jwk: object }>} jwk: the public JWK as published
 */
export async function loadPrivateKey(value, name) {
  const jwk = await readJwk(value, name);
  if (!isP256(jwk) || typeof jwk.d !== 'string') {
    throw new Error(`${name}: not an EC P-256 private key`);
  }
  // Importing also checks that d belongs to the point (x, y).
  const privateKey = await importOrThrow(
    { ...publicMembers(jwk), d: jwk.d },
    `${name}: not a valid EC P-256 private key, or d does not match x and y`,
  );
  return { privateKey, jwk: await publish(jwk) };
}

/**
 * Signs `payload` as a compact JWS with ES256 and the header `{alg, typ, kid}`.
 * @param {object} payload a JSON object
 * @param {{ privateKey: CryptoKey, kid: string, typ: string }} key
 * @returns {Promise<string>}
 */
export async function signCompact(payload, { privateKey, kid, typ }) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('sign: the payload must be a JSON object');
  }
  return new CompactSign(new TextEncoder().encode(JSON.stringify(payload)))
    .setProtectedHeader({ alg: ALG, typ, kid })
    .sign(privateKey);
}

/**
 * Loads the signing key and, optionally, the published next key.
 * @param {{ key: object|string, nextKey?: object|string }} options
 * @returns {Promise<{ kid: string, jwks: { keys: object[] }, sign(payload: object): Promise<string> }>}
 */
export async function loadSigner({ key, nextKey } = {}) {
  const { privateKey, jwk: current } = await loadPrivateKey(key, 'signing key');
  const kid = current.kid;

  const keys = [current];
  if (nextKey !== undefined && nextKey !== null && nextKey !== '') {
    const next = await readJwk(nextKey, 'next key');
    if (PRIVATE_MEMBERS.some((m) => m in next)) {
      throw new Error('next key: must be a public key; it has private members');
    }
    if (!isP256(next)) throw new Error('next key: not an EC P-256 public key');
    await importOrThrow(publicMembers(next), 'next key: not a valid EC P-256 public key');
    const published = await publish(next);
    if (published.kid === kid) throw new Error('next key: same as the current key');
    keys.push(published);
  }
  const jwks = deepFreeze({ keys });

  return Object.freeze({
    kid,
    jwks,
    sign: (payload) => signCompact(payload, { privateKey, kid, typ: 'JWT' }),
  });
}

export function deepFreeze(value) {
  for (const v of Object.values(value)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(value);
}
