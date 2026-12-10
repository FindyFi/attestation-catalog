// src/app.js: the read API on an ephemeral port, with the fixture catalogue in
// test/fixtures/api/ and a key generated for the test.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import {
  createLocalJWKSet,
  decodeProtectedHeader,
  exportJWK,
  generateKeyPair,
  jwtVerify,
} from 'jose';

import { createApp } from '../src/app.js';
import { anchorFor, loadCatalogue } from '../src/catalogue.js';
import { loadSigner } from '../src/signing.js';

const FIXTURE = new URL('./fixtures/api/catalogue.json', import.meta.url);
const id = (d) => `${d.repeat(8)}-${d.repeat(4)}-4${d.repeat(3)}-8${d.repeat(3)}-${d.repeat(12)}`;
const DIPLOMA = id('1');
const MEMBERSHIP_1 = id('2'); // superseded by MEMBERSHIP_2; lists membership/v1.json
const MEMBERSHIP_2 = id('5');
const OPEN_BADGE = '9477d9ac-06ae-43a7-a192-87306b0ebd11'; // lists three older VCT URLs
const T = 'https://types.example.org';

let catalogue;
let signer;
let siteDir;
const servers = [];

// Starts an app on an ephemeral port, its issuer being its own URL so that x-jku-url can
// be followed. Returns the base URL.
async function start(options = {}) {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  server.on('request', createApp({ catalogue, signer, issuer: base, siteDir, ...options }));
  return base;
}

before(async () => {
  catalogue = await loadCatalogue(FIXTURE.pathname);
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  signer = await loadSigner({ key: await exportJWK(privateKey) });
  siteDir = await mkdtemp(join(tmpdir(), 'api-test-site-'));
  await writeFile(join(siteDir, 'index.html'), '<!doctype html><title>Catalogue</title>\n');
});

after(async () => {
  for (const server of servers) server.close();
  await rm(siteDir, { recursive: true, force: true });
});

// GETs `path` and, for a 200 JWS, verifies it against the keys at x-jku-url.
async function get(base, path, init) {
  const res = await fetch(`${base}${path}`, { redirect: 'manual', ...init });
  const body = await res.text();
  let payload;
  if (
    res.status === 200 &&
    body &&
    res.headers.get('content-type')?.startsWith('application/jwt')
  ) {
    const jwks = await (await fetch(res.headers.get('x-jku-url'))).json();
    ({ payload } = await jwtVerify(body, createLocalJWKSet(jwks)));
  }
  return { res, body, payload, json: () => JSON.parse(body) };
}

const listIds = (payload) => payload.data.data.map((r) => r.id);

describe('the read API', () => {
  let base;
  before(async () => {
    base = await start({ rateLimit: 10_000 });
  });

  describe('GET /v1/schemas', () => {
    it('returns a signed page of current records, ordered by id', async () => {
      const { res, body, payload } = await get(base, '/v1/schemas');
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type'), /^application\/jwt/);
      assert.equal(res.headers.get('x-jku-url'), `${base}/.well-known/jwks.json`);
      assert.equal(
        res.headers.get('cache-control'),
        'public, max-age=300, stale-while-revalidate=3600',
      );
      assert.match(res.headers.get('etag'), /^"[\w-]+"$/);
      assert.equal(res.headers.get('link'), null);
      assert.deepEqual(decodeProtectedHeader(body), { alg: 'ES256', typ: 'JWT', kid: signer.kid });
      assert.equal(payload.iss, base);
      assert.equal(typeof payload.iat, 'number');
      assert.deepEqual(Object.keys(payload).sort(), ['data', 'iat', 'iss']);
      assert.deepEqual(
        { ...payload.data, data: undefined },
        {
          total: 4,
          limit: 20,
          offset: 0,
          data: undefined,
        },
      );
      assert.deepEqual(listIds(payload), [DIPLOMA, id('3'), MEMBERSHIP_2, OPEN_BADGE]);
      const openBadge = catalogue.records.find((r) => r.schemaMeta.id === OPEN_BADGE);
      assert.deepEqual(payload.data.data[3], openBadge.schemaMeta);
    });

    for (const [query, expected] of [
      [`id=${DIPLOMA}`, [DIPLOMA]],
      ['supportedFormats=mso_mdoc', [MEMBERSHIP_2]],
      ['supportedFormats=ldp_vc,jwt_vc_json-ld', [DIPLOMA, id('3')]],
      ['attestationLoS=iso_18045_basic', [OPEN_BADGE]],
      ['bindingType=biometric', [id('3')]],
      ['trustedAuthoritiesFrameworkType=openid_federation', [DIPLOMA, id('3'), OPEN_BADGE]],
      ['trustedAuthoritiesValue=https%3A%2F%2Fta.example.org', [DIPLOMA, id('3')]],
      ['trustedAuthoritiesFrameworkType=aki&trustedAuthoritiesValue=https://ta.example.org', []],
      [`schemaUri=${encodeURIComponent(`${T}/diploma/1.0.0/context.jsonld`)}`, [DIPLOMA]],
      [`rulebookUri=${encodeURIComponent(`${T}/health-card/rulebook.html#v`)}`, [id('3')]],
      ['supportedFormats=dc%2Bsd-jwt', [MEMBERSHIP_2, OPEN_BADGE]],
      ['supportedFormats=dc+sd-jwt', [MEMBERSHIP_2, OPEN_BADGE]],
      ['SUPPORTEDFORMAT=dc%2Bsd-jwt&bindingtype=key&attestationlos=iso_18045_high', [MEMBERSHIP_2]],
      ['bindingType=claim&supportedFormats=mso_mdoc', []],
      ['limit=2', [DIPLOMA, id('3')]],
      ['limit=2&offset=3', [OPEN_BADGE]],
      ['offset=4', []],
    ]) {
      it(`?${query}`, async () => {
        const { res, payload } = await get(base, `/v1/schemas?${query}`);
        assert.equal(res.status, 200);
        assert.deepEqual(listIds(payload), expected);
      });
    }

    it('reports total, limit and offset, and 200 with total 0 for no match', async () => {
      let { payload } = await get(base, '/v1/schemas?limit=1&offset=1');
      assert.deepEqual(
        { ...payload.data, data: payload.data.data.length },
        {
          total: 4,
          limit: 1,
          offset: 1,
          data: 1,
        },
      );
      ({ payload } = await get(base, '/v1/schemas?schemaUri=https://nowhere.example/vct'));
      assert.deepEqual(payload.data, { total: 0, limit: 20, offset: 0, data: [] });
    });

    for (const query of [
      'foo=bar',
      'limit=0',
      'limit=101',
      'offset=-1',
      'id=not-a-uuid',
      'supportedFormats=pdf',
      'attestationLoS=low',
      'bindingType=key&bindingType=claim',
      'schemaUri=not%20a%20uri',
      `id=${DIPLOMA}&bindingType=claim&attestationLoS=iso_18045_moderate` +
        '&supportedFormats=ldp_vc&trustedAuthoritiesFrameworkType=openid_federation',
    ]) {
      it(`answers 400 to ?${query}`, async () => {
        const { res, json } = await get(base, `/v1/schemas?${query}`);
        assert.equal(res.status, 400);
        assert.match(res.headers.get('content-type'), /^application\/problem\+json/);
        assert.equal(json().status, 400);
        assert.equal(typeof json().detail, 'string');
      });
    }
  });

  describe('GET /v1/schemas/{schemaId}', () => {
    it('returns the record, signed, without notices', async () => {
      const { res, payload } = await get(base, `/v1/schemas/${OPEN_BADGE}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-jku-url'), `${base}/.well-known/jwks.json`);
      assert.equal(res.headers.get('link'), null);
      assert.deepEqual(Object.keys(payload).sort(), ['data', 'iat', 'iss']);
      assert.equal(payload.data.id, OPEN_BADGE);
      assert.equal(payload.data.version, '0.1.0');
    });

    it('answers 404 for an unknown id and 400 for one that is not a UUID', async () => {
      let { res, json } = await get(base, `/v1/schemas/${id('7')}`);
      assert.equal(res.status, 404);
      assert.equal(json().status, 404);
      ({ res } = await get(base, '/v1/schemas/open-badge'));
      assert.equal(res.status, 400);
      ({ res } = await get(base, `/v1/schemas/${DIPLOMA}?limit=1`));
      assert.equal(res.status, 400);
    });

    it('supports HEAD', async () => {
      const { res, body } = await get(base, `/v1/schemas/${DIPLOMA}`, { method: 'HEAD' });
      assert.equal(res.status, 200);
      assert.equal(body, '');
      assert.ok(res.headers.get('etag'));
    });
  });

  describe('version history', () => {
    const successor = {
      type: 'superseded',
      schemaId: MEMBERSHIP_1,
      supersededBy: MEMBERSHIP_2,
      latest: MEMBERSHIP_2,
      since: '2026-11-15',
    };
    const bothLinks = () =>
      `<${base}/v1/schemas/${MEMBERSHIP_2}>; rel="latest-version", ` +
      `<${base}/v1/schemas/${MEMBERSHIP_2}>; rel="successor-version"`;

    it('answers a superseded record by id, with a notice and Link', async () => {
      const { res, payload } = await get(base, `/v1/schemas/${MEMBERSHIP_1}`);
      assert.equal(res.status, 200);
      assert.equal(payload.data.id, MEMBERSHIP_1);
      assert.deepEqual(payload.notices, [
        { ...successor, href: `${base}/v1/schemas/${MEMBERSHIP_2}` },
      ]);
      assert.equal(res.headers.get('link'), bothLinks());
    });

    it('finds a superseded record by ?id', async () => {
      const { res, payload } = await get(base, `/v1/schemas?id=${MEMBERSHIP_1}`);
      assert.deepEqual(listIds(payload), [MEMBERSHIP_1]);
      assert.equal(payload.notices.length, 1);
      assert.equal(res.headers.get('link'), bothLinks());
    });

    it('finds a superseded record by its schemaUri', async () => {
      const uri = `${T}/membership/v2.json`;
      const { res, payload } = await get(base, `/v1/schemas?schemaUri=${encodeURIComponent(uri)}`);
      assert.deepEqual(listIds(payload), [MEMBERSHIP_1]);
      assert.deepEqual(payload.notices, [
        { ...successor, uri, href: `${base}/v1/schemas/${MEMBERSHIP_2}` },
      ]);
      assert.equal(res.headers.get('link'), bothLinks());
    });

    it('finds an older URL inside a superseded record, with two notices', async () => {
      const uri = `${T}/membership/v1.json`;
      const { payload } = await get(base, `/v1/schemas?schemaUri=${encodeURIComponent(uri)}`);
      assert.deepEqual(listIds(payload), [MEMBERSHIP_1]);
      assert.deepEqual(
        payload.notices.map((n) => [n.schemaId, n.uri, n.supersededBy]),
        [
          [MEMBERSHIP_1, uri, undefined],
          [MEMBERSHIP_1, undefined, MEMBERSHIP_2],
        ],
      );
    });

    it('finds an older URL inside a current record', async () => {
      const uri = 'https://openbadge.digicredential.eu/credentials/v2/OpenBadgeVCT';
      const { res, payload } = await get(base, `/v1/schemas?schemaUri=${encodeURIComponent(uri)}`);
      assert.deepEqual(listIds(payload), [OPEN_BADGE]);
      assert.deepEqual(payload.notices, [
        {
          type: 'superseded',
          schemaId: OPEN_BADGE,
          uri,
          latest: OPEN_BADGE,
          href: `${base}/v1/schemas/${OPEN_BADGE}`,
        },
      ]);
      assert.equal(
        res.headers.get('link'),
        `<${base}/v1/schemas/${OPEN_BADGE}>; rel="latest-version"`,
      );
    });

    it('leaves superseded records out of listings', async () => {
      for (const query of ['', '?bindingType=key', '?supportedFormats=dc%2Bsd-jwt']) {
        const { res, payload } = await get(base, `/v1/schemas${query}`);
        assert.ok(!listIds(payload).includes(MEMBERSHIP_1), query);
        assert.equal(payload.notices, undefined);
        assert.equal(res.headers.get('link'), null);
      }
    });

    it('returns the chain from GET /v1/schemas/{schemaId}/history', async () => {
      for (const schemaId of [MEMBERSHIP_1, MEMBERSHIP_2]) {
        const { res, payload } = await get(base, `/v1/schemas/${schemaId}/history`);
        assert.equal(res.status, 200);
        assert.ok(res.headers.get('etag'));
        assert.deepEqual(payload.data, {
          schemaId,
          records: [
            {
              id: MEMBERSHIP_1,
              version: '1.0.0',
              registered: '2026-10-01',
              status: 'superseded',
              supersededBy: MEMBERSHIP_2,
              since: '2026-11-15',
              schemaURIs: [{ formatIdentifier: 'dc+sd-jwt', uri: `${T}/membership/v2.json` }],
            },
            {
              id: MEMBERSHIP_2,
              version: '2.0.0',
              registered: '2026-11-15',
              status: 'current',
              schemaURIs: [
                { formatIdentifier: 'dc+sd-jwt', uri: `${T}/membership/v3.json` },
                { formatIdentifier: 'mso_mdoc', uri: 'urn:example:membership:mdoc:2' },
              ],
            },
          ],
          supersededUris: [{ uri: `${T}/membership/v1.json`, schemaId: MEMBERSHIP_1 }],
        });
      }
      const { res } = await get(base, `/v1/schemas/${id('7')}/history`);
      assert.equal(res.status, 404);
    });

    it('redirects /lookup?vct= to the version on the type page', async () => {
      const vct = `${T}/membership/v1.json`;
      let { res } = await get(base, `/lookup?vct=${encodeURIComponent(vct)}`);
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('location'), `/types/membership-1.html#${anchorFor(vct)}`);
      const current = 'https://openbadge.digicredential.eu/credentials/4.0.0/OpenBadgeVCT.json';
      ({ res } = await get(base, `/lookup?vct=${encodeURIComponent(current)}`));
      assert.equal(res.headers.get('location'), `/types/open-badge.html#${anchorFor(current)}`);
      ({ res } = await get(base, '/lookup?vct=https://nowhere.example/vct'));
      assert.equal(res.status, 404);
      ({ res } = await get(base, '/lookup'));
      assert.equal(res.status, 400);
    });
  });

  describe('methods', () => {
    for (const method of ['PUT', 'DELETE', 'POST', 'PATCH']) {
      for (const path of [
        '/v1/schemas',
        `/v1/schemas/${DIPLOMA}`,
        `/v1/schemas/${DIPLOMA}/history`,
      ]) {
        it(`answers 405 to ${method} ${path}`, async () => {
          const { res } = await get(base, path, { method });
          assert.equal(res.status, 405);
          assert.equal(res.headers.get('allow'), 'GET, HEAD');
        });
      }
    }
  });

  describe('caching', () => {
    it('answers 304 to If-None-Match with the ETag, which survives re-signing', async () => {
      const path = `/v1/schemas?id=${MEMBERSHIP_1}`;
      const first = await get(base, path);
      const etag = first.res.headers.get('etag');
      const again = await get(base, path, { headers: { 'If-None-Match': etag } });
      assert.equal(again.res.status, 304);
      assert.equal(again.body, '');
      assert.equal(again.res.headers.get('etag'), etag);
      const other = await get(base, path, { headers: { 'If-None-Match': '"other"' } });
      assert.equal(other.res.status, 200);
      assert.equal(other.res.headers.get('etag'), etag);
    });

    it('gives the same ETag for the same data, and another for other data', async () => {
      const a = await get(base, '/v1/schemas?bindingType=key&limit=20');
      const b = await get(base, '/v1/schemas?BINDINGTYPE=key');
      const c = await get(base, '/v1/schemas?bindingType=claim');
      assert.equal(a.res.headers.get('etag'), b.res.headers.get('etag'));
      assert.notEqual(a.res.headers.get('etag'), c.res.headers.get('etag'));
    });

    it('serves the cached signature, and signs again once it is older than 300 s', async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 10 * 60_000 });
      const fresh = await start({ rateLimit: 0 });
      const path = `/v1/schemas/${DIPLOMA}`;
      const first = await get(fresh, path);
      t.mock.timers.tick(299_000);
      assert.equal((await get(fresh, path)).body, first.body);
      t.mock.timers.tick(2_000);
      const later = await get(fresh, path);
      assert.notEqual(later.body, first.body);
      assert.equal(later.payload.iat, first.payload.iat + 301);
      assert.equal(later.res.headers.get('etag'), first.res.headers.get('etag'));
    });
  });

  describe('other resources', () => {
    it('serves the JWKS', async () => {
      const { res, json } = await get(base, '/.well-known/jwks.json');
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type'), /^application\/jwk-set\+json/);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=3600');
      assert.deepEqual(json(), signer.jwks);
      assert.ok(json().keys.every((k) => !('d' in k)));
    });

    it('serves the OpenAPI document and the SchemaMeta schema it refers to', async () => {
      let { res, body } = await get(base, '/openapi.yml');
      assert.equal(res.status, 200);
      assert.equal(body, await readFile(new URL('../spec/openapi.yml', import.meta.url), 'utf8'));
      assert.match(body, /\$ref: 'schema-meta.schema.json'/);
      ({ res, body } = await get(base, '/schema-meta.schema.json'));
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type'), /json/);
      assert.equal(JSON.parse(body).title, 'SchemaMeta');
    });

    it('serves the site from siteDir', async () => {
      const { res, body } = await get(base, '/');
      assert.equal(res.status, 200);
      assert.match(body, /<title>Catalogue<\/title>/);
    });

    it('answers 404 to unknown API paths', async () => {
      const { res } = await get(base, '/v1/other');
      assert.equal(res.status, 404);
      assert.match(res.headers.get('content-type'), /^application\/problem\+json/);
    });
  });
});

describe('rate limit', () => {
  it('answers 429 with Retry-After after the limit, counting all /v1/schemas routes', async () => {
    const base = await start({ rateLimit: 3 });
    for (const path of [
      '/v1/schemas',
      `/v1/schemas/${DIPLOMA}`,
      `/v1/schemas/${DIPLOMA}/history`,
    ]) {
      assert.equal((await get(base, path)).res.status, 200);
    }
    const { res, json } = await get(base, '/v1/schemas');
    assert.equal(res.status, 429);
    assert.match(res.headers.get('retry-after'), /^\d+$/);
    assert.equal(json().status, 429);
    assert.equal((await get(base, '/.well-known/jwks.json')).res.status, 200);
  });
});

describe('CORS', () => {
  const EXPOSE = 'x-jku-url, ETag, Link, Retry-After';
  const PATHS = [
    '/v1/schemas',
    `/v1/schemas/${DIPLOMA}`,
    `/v1/schemas/${DIPLOMA}/history`,
    '/v1/nothing',
    '/.well-known/jwks.json',
    '/openapi.yml',
    '/schema-meta.schema.json',
  ];
  const exposes = (res) => {
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(res.headers.get('access-control-expose-headers'), EXPOSE);
  };
  let base;
  before(async () => {
    base = await start({ rateLimit: 0 });
  });

  for (const path of PATHS) {
    it(`allows any origin to read GET and HEAD ${path}`, async () => {
      for (const method of ['GET', 'HEAD']) {
        exposes(
          (await get(base, path, { method, headers: { Origin: 'https://example.org' } })).res,
        );
      }
    });
  }

  it('also on 304 and on 405', async () => {
    const path = `/v1/schemas/${DIPLOMA}`;
    const etag = (await get(base, path)).res.headers.get('etag');
    const { res } = await get(base, path, { headers: { 'If-None-Match': etag } });
    assert.equal(res.status, 304);
    exposes(res);
    const put = (await get(base, path, { method: 'PUT' })).res;
    assert.equal(put.status, 405);
    assert.equal(put.headers.get('allow'), 'GET, HEAD');
  });

  it('also on 429, which is not a preflight', async () => {
    const limited = await start({ rateLimit: 1 });
    await get(limited, '/v1/schemas');
    const { res } = await get(limited, '/v1/schemas');
    assert.equal(res.status, 429);
    exposes(res);
    assert.match(res.headers.get('retry-after'), /^\d+$/);
  });

  for (const path of PATHS) {
    it(`answers a preflight for ${path} with 204`, async () => {
      const { res, body } = await get(base, path, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://example.org',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'if-none-match',
        },
      });
      assert.equal(res.status, 204);
      assert.equal(body, '');
      exposes(res);
      assert.equal(res.headers.get('access-control-allow-methods'), 'GET, HEAD');
      assert.equal(res.headers.get('access-control-allow-headers'), 'If-None-Match');
      assert.match(res.headers.get('access-control-max-age'), /^\d+$/);
    });
  }

  it('does not count preflights against the rate limit', async () => {
    const limited = await start({ rateLimit: 1 });
    for (let i = 0; i < 3; i++) {
      assert.equal((await get(limited, '/v1/schemas', { method: 'OPTIONS' })).res.status, 204);
    }
    assert.equal((await get(limited, '/v1/schemas')).res.status, 200);
  });
});
