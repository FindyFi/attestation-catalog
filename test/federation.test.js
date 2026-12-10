// src/federation.js and /.well-known/openid-federation: the catalogue as an OpenID
// Federation entity, with keys generated for the test and a trust anchor simulated here.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {
  CompactSign,
  createLocalJWKSet,
  decodeProtectedHeader,
  exportJWK,
  generateKeyPair,
  jwtVerify,
} from 'jose';
import { parse } from 'yaml';

import { createApp } from '../src/app.js';
import { loadCatalogue } from '../src/catalogue.js';
import {
  ENTITY_TYPE,
  entityConfiguration,
  isEntityId,
  LIFETIME_S,
  loadFederation,
} from '../src/federation.js';
import { loadSigner } from '../src/signing.js';

const FIXTURE = new URL('./fixtures/api/catalogue.json', import.meta.url);
const TA = 'https://ta.example.org';
const CONFIG = {
  authority_hints: [TA],
  federation_entity: { organization_name: 'Example Cooperative', contacts: ['ops@example.org'] },
};
const PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'];

const newKey = async () => {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
  return { privateKey, priv: await exportJWK(privateKey), pub: await exportJWK(publicKey) };
};

let dir;
let catalogue;
let signer;
let federationKey;
let federation;
const servers = [];

async function start(options = {}) {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  server.on(
    'request',
    createApp({ catalogue, signer, federation, issuer: base, siteDir: dir, ...options }),
  );
  return base;
}

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'federation-test-'));
  catalogue = await loadCatalogue(FIXTURE.pathname);
  signer = await loadSigner({ key: (await newKey()).priv, nextKey: (await newKey()).pub });
  federationKey = await newKey();
  federation = await loadFederation({ key: federationKey.priv, config: CONFIG });
});

after(async () => {
  for (const server of servers) server.close();
  await rm(dir, { recursive: true, force: true });
});

describe('isEntityId', () => {
  for (const id of ['https://ta.example.org', 'https://ta.example.org:8443/fed/x']) {
    it(`accepts ${id}`, () => assert.equal(isEntityId(id), true));
  }
  for (const id of [
    'http://ta.example.org',
    'https://ta.example.org?x=1',
    'https://ta.example.org/?',
    'https://ta.example.org#a',
    'https://user@ta.example.org',
    'ta.example.org',
    '',
    42,
  ]) {
    it(`rejects ${JSON.stringify(id)}`, () => assert.equal(isEntityId(id), false));
  }
});

describe('loadFederation', () => {
  it('publishes only the public federation key, with its thumbprint as kid', () => {
    assert.equal(federation.jwks.keys.length, 1);
    const [key] = federation.jwks.keys;
    assert.equal(key.kid, federation.kid);
    assert.deepEqual(Object.keys(key).sort(), ['alg', 'crv', 'kid', 'kty', 'use', 'x', 'y']);
    assert.deepEqual(federation.authorityHints, [TA]);
    assert.deepEqual(federation.federationEntity, CONFIG.federation_entity);
  });

  it('reads the key and the config from files', async () => {
    const keyFile = join(dir, 'federation.jwk');
    const configFile = join(dir, 'federation.json');
    await writeFile(keyFile, JSON.stringify(federationKey.priv));
    await writeFile(configFile, JSON.stringify({ authority_hints: [TA] }));
    const loaded = await loadFederation({ key: keyFile, config: configFile });
    assert.equal(loaded.kid, federation.kid);
    assert.equal(loaded.federationEntity, undefined);
  });

  const invalid = {
    'no authority_hints': [{}, /authority_hints must be a non-empty array/],
    'empty authority_hints': [{ authority_hints: [] }, /non-empty array/],
    'an http authority hint': [{ authority_hints: ['http://ta.example.org'] }, /not an Entity/],
    'an authority hint twice': [{ authority_hints: [TA, TA] }, /twice/],
    'an unknown member': [{ authority_hints: [TA], jwks: {} }, /unknown member "jwks"/],
    'federation_entity that is not an object': [
      { authority_hints: [TA], federation_entity: [] },
      /federation_entity must be an object/,
    ],
    'a config that is an array': [[], /expected an object or a file path/],
  };
  for (const [name, [config, message]] of Object.entries(invalid)) {
    it(`rejects ${name}`, async () => {
      await assert.rejects(loadFederation({ key: federationKey.priv, config }), message);
    });
  }

  it('rejects a config file that is missing or not JSON, naming the file', async () => {
    const missing = join(dir, 'missing.json');
    await assert.rejects(loadFederation({ key: federationKey.priv, config: missing }), /ENOENT/);
    const broken = join(dir, 'broken.json');
    await writeFile(broken, '{');
    await assert.rejects(
      loadFederation({ key: federationKey.priv, config: broken }),
      /broken\.json is not valid JSON/,
    );
  });

  it('rejects a public key, without printing it', async () => {
    await assert.rejects(loadFederation({ key: federationKey.pub, config: CONFIG }), (err) => {
      assert.match(err.message, /^federation key: not an EC P-256 private key$/);
      return true;
    });
  });
});

describe('entityConfiguration', () => {
  it('has the claims of an entity configuration and the API keys in its metadata', () => {
    const base = 'https://catalog.example.org';
    const payload = entityConfiguration({ base, federation, apiJwks: signer.jwks, iat: 1000 });
    assert.deepEqual(payload, {
      iss: base,
      sub: base,
      iat: 1000,
      exp: 1000 + LIFETIME_S,
      jwks: federation.jwks,
      authority_hints: [TA],
      metadata: {
        federation_entity: CONFIG.federation_entity,
        [ENTITY_TYPE]: {
          schemas_endpoint: `${base}/v1/schemas`,
          openapi_uri: `${base}/openapi.yml`,
          jwks: signer.jwks,
        },
      },
    });
  });

  it('leaves federation_entity out when the config has none', () => {
    const bare = { ...federation, federationEntity: undefined };
    const payload = entityConfiguration({
      base: 'https://c',
      federation: bare,
      apiJwks: {},
      iat: 0,
    });
    assert.deepEqual(Object.keys(payload.metadata), [ENTITY_TYPE]);
  });
});

describe('GET /.well-known/openid-federation', () => {
  let base;
  before(async () => {
    base = await start({ rateLimit: 0 });
  });

  it('serves the entity configuration, self-signed with the federation key', async () => {
    const res = await fetch(`${base}/.well-known/openid-federation`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^application\/entity-statement\+jwt/);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=3600');
    const jws = await res.text();
    assert.deepEqual(decodeProtectedHeader(jws), {
      alg: 'ES256',
      typ: 'entity-statement+jwt',
      kid: federation.kid,
    });
    const { payload } = await jwtVerify(jws, createLocalJWKSet(federation.jwks), {
      typ: 'entity-statement+jwt',
      issuer: base,
      subject: base,
    });
    assert.equal(payload.exp - payload.iat, LIFETIME_S);
    assert.deepEqual(payload.authority_hints, [TA]);
    assert.deepEqual(payload.metadata[ENTITY_TYPE].jwks, signer.jwks);
    assert.equal(payload.metadata[ENTITY_TYPE].schemas_endpoint, `${base}/v1/schemas`);
    for (const key of [...payload.jwks.keys, ...payload.metadata[ENTITY_TYPE].jwks.keys]) {
      assert.ok(PRIVATE_MEMBERS.every((m) => !(m in key)));
    }
  });

  it('answers HEAD', async () => {
    const res = await fetch(`${base}/.well-known/openid-federation`, { method: 'HEAD' });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^application\/entity-statement\+jwt/);
  });

  it('allows any origin to read it, and answers a preflight', async () => {
    const url = `${base}/.well-known/openid-federation`;
    for (const method of ['GET', 'HEAD']) {
      const res = await fetch(url, { method });
      assert.equal(res.headers.get('access-control-allow-origin'), '*');
      assert.equal(
        res.headers.get('access-control-expose-headers'),
        'x-jku-url, ETag, Link, Retry-After',
      );
    }
    const res = await fetch(url, {
      method: 'OPTIONS',
      headers: { Origin: 'https://example.org', 'Access-Control-Request-Method': 'GET' },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(res.headers.get('access-control-allow-methods'), 'GET, HEAD');
  });

  it('serves the cached signature, and signs again after an hour', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 10 * 60_000 });
    const fresh = await start({ rateLimit: 0 });
    const url = `${fresh}/.well-known/openid-federation`;
    const first = await (await fetch(url)).text();
    t.mock.timers.tick(3_599_000);
    assert.equal(await (await fetch(url)).text(), first);
    t.mock.timers.tick(2_000);
    const later = await (await fetch(url)).text();
    assert.notEqual(later, first);
    const iat = (jws) => JSON.parse(Buffer.from(jws.split('.')[1], 'base64url')).iat;
    assert.equal(iat(later), iat(first) + 3601);
  });

  it('is 404 without a federation, and the rest of the API is unchanged', async () => {
    const plain = await start({ federation: undefined });
    assert.equal((await fetch(`${plain}/.well-known/openid-federation`)).status, 404);
    assert.equal((await fetch(`${plain}/v1/schemas`)).status, 200);
  });

  it('refuses an API signing key as the federation key', async () => {
    const shared = await newKey();
    const apiSigner = await loadSigner({ key: shared.priv });
    const same = await loadFederation({ key: shared.priv, config: CONFIG });
    assert.throws(
      () => createApp({ catalogue, signer: apiSigner, federation: same }),
      /federation key: must not be one of the API signing keys/,
    );
  });
});

// What a verifier does: trust the trust anchor's key, take the anchor's subordinate
// statement about the catalogue, verify the catalogue's entity configuration with the key
// that statement pins, and verify an API response with the keys in its metadata.
describe('the trust chain from a trust anchor to an API response', () => {
  it('verifies a /v1/schemas response with keys reached from the trust anchor', async () => {
    const base = await start({ rateLimit: 0 });
    const ta = await newKey();
    const taJwks = { keys: [{ ...ta.pub, kid: 'ta-1', alg: 'ES256' }] };
    const now = Math.floor(Date.now() / 1000);
    const subordinate = await new CompactSign(
      new TextEncoder().encode(
        JSON.stringify({ iss: TA, sub: base, iat: now, exp: now + 3600, jwks: federation.jwks }),
      ),
    )
      .setProtectedHeader({ alg: 'ES256', typ: 'entity-statement+jwt', kid: 'ta-1' })
      .sign(ta.privateKey);

    const statement = await jwtVerify(subordinate, createLocalJWKSet(taJwks), { issuer: TA });
    assert.equal(statement.payload.sub, base);

    const ec = await (await fetch(`${base}/.well-known/openid-federation`)).text();
    const { payload: entity } = await jwtVerify(ec, createLocalJWKSet(statement.payload.jwks), {
      issuer: base,
      subject: base,
    });
    assert.ok(entity.authority_hints.includes(TA));

    const response = await (await fetch(`${base}/v1/schemas`)).text();
    const { payload } = await jwtVerify(
      response,
      createLocalJWKSet(entity.metadata[ENTITY_TYPE].jwks),
      { issuer: entity.sub },
    );
    assert.equal(payload.data.total, 4);
  });
});

describe('spec/openapi.yml', () => {
  it('describes the entity configuration that src/federation.js builds', async () => {
    const openapi = parse(await readFile(new URL('../spec/openapi.yml', import.meta.url), 'utf8'));
    const get = openapi.paths['/.well-known/openid-federation'].get;
    assert.deepEqual(Object.keys(get.responses), ['200', '404']);
    assert.ok(get.responses['200'].content['application/entity-statement+jwt']);
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    const schemas = JSON.parse(
      JSON.stringify(openapi.components.schemas).replaceAll('#/components/schemas/', '#/$defs/'),
    );
    const validate = ajv.compile({ $defs: schemas, $ref: '#/$defs/EntityConfigurationPayload' });
    const payload = entityConfiguration({
      base: 'https://catalog.example.org',
      federation,
      apiJwks: signer.jwks,
      iat: 1000,
    });
    assert.ok(validate(payload), JSON.stringify(validate.errors));
    assert.equal(validate({ ...payload, authority_hints: [] }), false);
  });
});
