// The catalogue as an OpenID Federation 1.0 entity: its Entity Configuration, served at
// /.well-known/openid-federation. Its Entity Identifier is the catalogue's issuer.
//
// The entity configuration is signed with a federation key of its own, the one key its
// superiors pin in their subordinate statements. The keys that sign API responses go in
// the entity's metadata, under the entity type `attestation_catalog`, so they can rotate
// without a change at the trust anchor. Superiors and organisation details come from a
// JSON file, because they belong to a deployment, not to the code:
//
//   { "authority_hints": ["https://ta.example.org"],
//     "federation_entity": { "organization_name": "…", "contacts": ["…"] } }
import { readFile } from 'node:fs/promises';

import { deepFreeze, loadPrivateKey, signCompact } from './signing.js';

/** The entity type of a catalogue of attestations (EC TS11); no standard one exists. */
export const ENTITY_TYPE = 'attestation_catalog';
/** The media type and JWS `typ` of an entity statement. */
export const ENTITY_STATEMENT_TYPE = 'application/entity-statement+jwt';
/** How long an entity configuration is valid, in seconds. */
export const LIFETIME_S = 86_400;

const CONFIG_MEMBERS = ['authority_hints', 'federation_entity'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Whether `value` is an Entity Identifier: an https URL with a host, no query or fragment. */
export function isEntityId(value) {
  if (typeof value !== 'string') return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.hostname !== '' &&
    url.username === '' &&
    url.password === '' &&
    !value.includes('?') &&
    !value.includes('#')
  );
}

async function readConfig(value) {
  if (isObject(value)) return value;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError('federation config: expected an object or a file path');
  }
  let text;
  try {
    text = await readFile(value.trim(), 'utf8');
  } catch (err) {
    throw new Error(`federation config: cannot read ${value} (${err.code ?? 'error'})`, {
      cause: err,
    });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`federation config: ${value} is not valid JSON`);
  }
}

function checkConfig(config) {
  if (!isObject(config)) throw new Error('federation config: not a JSON object');
  const unknown = Object.keys(config).filter((k) => !CONFIG_MEMBERS.includes(k));
  if (unknown.length > 0) {
    throw new Error(
      `federation config: unknown member ${JSON.stringify(unknown[0])}; ` +
        `expected ${CONFIG_MEMBERS.join(' and ')}`,
    );
  }
  const hints = config.authority_hints;
  if (!Array.isArray(hints) || hints.length === 0) {
    throw new Error('federation config: authority_hints must be a non-empty array');
  }
  for (const hint of hints) {
    if (!isEntityId(hint)) {
      throw new Error(
        `federation config: authority_hints: ${JSON.stringify(hint)} is not an Entity ` +
          'Identifier (an https URL without query or fragment)',
      );
    }
  }
  if (new Set(hints).size !== hints.length) {
    throw new Error('federation config: authority_hints lists an entity twice');
  }
  if (config.federation_entity !== undefined && !isObject(config.federation_entity)) {
    throw new Error('federation config: federation_entity must be an object');
  }
}

/**
 * Loads the federation key and the federation config.
 * @param {{ key: object|string, config: object|string }} options the private federation
 *   JWK (or its JSON or file path) and the config (an object or a JSON file path)
 * @returns {Promise<{ kid: string, jwks: { keys: object[] }, authorityHints: string[],
 *   federationEntity?: object, sign(payload: object): Promise<string> }>}
 */
export async function loadFederation({ key, config } = {}) {
  const { privateKey, jwk } = await loadPrivateKey(key, 'federation key');
  const settings = await readConfig(config);
  checkConfig(settings);
  const { kid } = jwk;
  return Object.freeze({
    kid,
    jwks: deepFreeze({ keys: [jwk] }),
    authorityHints: deepFreeze([...settings.authority_hints]),
    ...(settings.federation_entity
      ? { federationEntity: deepFreeze(structuredClone(settings.federation_entity)) }
      : {}),
    sign: (payload) => signCompact(payload, { privateKey, kid, typ: 'entity-statement+jwt' }),
  });
}

/**
 * The payload of the catalogue's entity configuration (OpenID Federation 1.0 section 3).
 * @param {object} options
 * @param {string} options.base the catalogue's issuer without a trailing slash: its
 *   Entity Identifier
 * @param {{ jwks: object, authorityHints: string[], federationEntity?: object }} options.federation
 * @param {{ keys: object[] }} options.apiJwks the keys that verify API responses
 * @param {number} options.iat seconds since the epoch
 */
export function entityConfiguration({ base, federation, apiJwks, iat }) {
  return {
    iss: base,
    sub: base,
    iat,
    exp: iat + LIFETIME_S,
    jwks: federation.jwks,
    authority_hints: federation.authorityHints,
    metadata: {
      ...(federation.federationEntity ? { federation_entity: federation.federationEntity } : {}),
      [ENTITY_TYPE]: {
        schemas_endpoint: `${base}/v1/schemas`,
        openapi_uri: `${base}/openapi.yml`,
        jwks: apiJwks,
      },
    },
  };
}
