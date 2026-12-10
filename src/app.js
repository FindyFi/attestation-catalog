// The catalogue's HTTP API (spec/openapi.yml): signed SchemaMeta records at /v1/schemas,
// the keys that verify them, the entity configuration that publishes those keys through
// OpenID Federation, the specification files, and the static site.
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import express from 'express';
import { rateLimit as limiter } from 'express-rate-limit';

import { anchorFor, findBySchemaUri, historyOf, noticesFor } from './catalogue.js';
import { ENTITY_STATEMENT_TYPE, entityConfiguration } from './federation.js';
import { isUuid, parseQuery, QueryError, select } from './query.js';

export const DEFAULT_ISSUER = 'https://test.catalog.findy.fi';
export const DEFAULT_RATE_LIMIT = 60;
const SIGNATURE_TTL_MS = 300_000;
const CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=3600';
const MAX_CACHED = 1000;
// The entity configuration is valid for a day; it is signed again every hour, so a copy
// cached for its max-age still has most of its day left.
const ENTITY_RESIGN_MS = 3_600_000;
const CORS_EXPOSE = 'x-jku-url, ETag, Link, Retry-After';
const CORS_PATHS = [
  '/v1',
  '/.well-known/jwks.json',
  '/.well-known/openid-federation',
  '/openapi.yml',
  '/schema-meta.schema.json',
];
const SPEC = fileURLToPath(new URL('../spec/', import.meta.url));

function problem(res, status, title, detail) {
  res
    .status(status)
    .type('application/problem+json')
    .send(JSON.stringify({ type: 'about:blank', title, status, ...(detail ? { detail } : {}) }));
}

const etagOf = (value) =>
  `"${createHash('sha256').update(JSON.stringify(value)).digest('base64url')}"`;

// Whether If-None-Match names `etag` (weak comparison, RFC 9110 section 13.1.2).
function notModified(req, etag) {
  const header = req.get('If-None-Match');
  if (!header) return false;
  return header
    .split(',')
    .map((tag) => tag.trim().replace(/^W\//, ''))
    .some((tag) => tag === '*' || tag === etag);
}

/**
 * @param {object} options
 * @param {{ records: object[] }} options.catalogue the built catalogue (loadCatalogue)
 * @param {{ jwks: object, sign(payload: object): Promise<string> }} options.signer loadSigner
 * @param {string} [options.issuer] the catalogue's base URL, the `iss` of every payload
 * @param {number} [options.rateLimit] requests per minute per IP address on /v1
 * @param {string} [options.siteDir] the static site, served at /
 * @param {object} [options.federation] loadFederation's result; without it there is no
 *   /.well-known/openid-federation
 * @returns {import('express').Express}
 */
export function createApp({
  catalogue,
  signer,
  issuer = DEFAULT_ISSUER,
  rateLimit = DEFAULT_RATE_LIMIT,
  siteDir = 'dist/site',
  federation,
}) {
  if (federation && signer.jwks.keys.some((k) => k.kid === federation.kid)) {
    throw new Error('federation key: must not be one of the API signing keys');
  }
  const base = issuer.replace(/\/+$/, '');
  const jku = `${base}/.well-known/jwks.json`;
  const schemaUrl = (id) => `${base}/v1/schemas/${id}`;
  const signatures = new Map(); // normalised request -> { etag, jws, signedAt }

  async function signed(key, payload) {
    const etag = etagOf(payload);
    const cached = signatures.get(key);
    if (cached && cached.etag === etag && Date.now() - cached.signedAt < SIGNATURE_TTL_MS) {
      return cached.jws;
    }
    const jws = await signer.sign({ iss: base, iat: Math.floor(Date.now() / 1000), ...payload });
    signatures.delete(key);
    if (signatures.size >= MAX_CACHED) signatures.delete(signatures.keys().next().value);
    signatures.set(key, { etag, jws, signedAt: Date.now() });
    return jws;
  }

  // Sends `{ data, notices? }` signed, with the caching headers and, with notices, `Link`.
  async function send(req, res, key, data, notices = []) {
    const payload = { data, ...(notices.length > 0 ? { notices } : {}) };
    const etag = etagOf(payload);
    res.set({ 'x-jku-url': jku, ETag: etag, 'Cache-Control': CACHE_CONTROL });
    const links = linksFor(notices);
    if (links) res.set('Link', links);
    if (notModified(req, etag)) return res.status(304).end();
    res.type('application/jwt').send(await signed(key, payload));
  }

  function linksFor(notices) {
    const links = new Set();
    for (const n of notices) {
      links.add(`<${schemaUrl(n.latest)}>; rel="latest-version"`);
      if (n.supersededBy) links.add(`<${schemaUrl(n.supersededBy)}>; rel="successor-version"`);
    }
    return [...links].join(', ');
  }

  const recordById = (id) =>
    catalogue.records.find((r) => r.schemaMeta.id.toLowerCase() === id.toLowerCase());

  // Single-record routes take no query parameters.
  function checkPath(req, res) {
    const [name] = new URL(req.originalUrl, 'http://x').searchParams.keys();
    if (name !== undefined) {
      problem(res, 400, 'Bad Request', `unknown parameter ${JSON.stringify(name)}`);
      return false;
    }
    if (!isUuid(req.params.schemaId)) {
      problem(
        res,
        400,
        'Bad Request',
        `schemaId: ${JSON.stringify(req.params.schemaId)} is not a UUID`,
      );
      return false;
    }
    return true;
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);

  // D35: the data is public and takes no credentials, so any origin may read it. This runs
  // before the rate limiter: every answer there, 429 included, carries the headers, and a
  // preflight (OPTIONS, the one exception to D6's 405) is answered without being counted.
  app.use(CORS_PATHS, (req, res, next) => {
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': CORS_EXPOSE,
    });
    if (req.method !== 'OPTIONS') return next();
    res
      .set({
        'Access-Control-Allow-Methods': 'GET, HEAD',
        'Access-Control-Allow-Headers': 'If-None-Match',
        'Access-Control-Max-Age': '86400',
      })
      .status(204)
      .end();
  });

  const v1 = express.Router();
  if (rateLimit) {
    v1.use(
      limiter({
        windowMs: 60_000,
        limit: rateLimit,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        handler: (req, res) =>
          problem(res, 429, 'Too Many Requests', `at most ${rateLimit} requests a minute`),
      }),
    );
  }

  v1.get('/schemas', async (req, res) => {
    let query;
    try {
      query = parseQuery(new URL(req.originalUrl, 'http://x').searchParams);
    } catch (e) {
      if (e instanceof QueryError) return problem(res, 400, 'Bad Request', e.message);
      throw e;
    }
    const { total, page } = select(catalogue, query);
    const lookup = query.id !== undefined || query.schemaUri !== undefined;
    const notices = lookup
      ? page.flatMap((record) =>
          noticesFor(catalogue, { record, uri: query.schemaUri, issuer: base }),
        )
      : [];
    const data = {
      total,
      limit: query.limit,
      offset: query.offset,
      data: page.map((r) => r.schemaMeta),
    };
    await send(req, res, `list ${JSON.stringify(query)}`, data, notices);
  });

  v1.get('/schemas/:schemaId', async (req, res) => {
    if (!checkPath(req, res)) return;
    const record = recordById(req.params.schemaId);
    if (!record) return problem(res, 404, 'Not Found', 'no attestation schema has this id');
    const notices = noticesFor(catalogue, { record, issuer: base });
    await send(req, res, `one ${record.schemaMeta.id}`, record.schemaMeta, notices);
  });

  v1.get('/schemas/:schemaId/history', async (req, res) => {
    if (!checkPath(req, res)) return;
    const record = recordById(req.params.schemaId);
    const history = record && historyOf(catalogue, record.schemaMeta.id);
    if (!history) return problem(res, 404, 'Not Found', 'no attestation schema has this id');
    await send(req, res, `history ${record.schemaMeta.id}`, history);
  });

  // D6: no PUT, DELETE or other methods. GET and HEAD on other paths fall through to 404.
  v1.all(/^\/schemas(\/.*)?$/, (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    res.set('Allow', 'GET, HEAD');
    problem(res, 405, 'Method Not Allowed', 'only GET and HEAD are available');
  });

  v1.use((req, res) => problem(res, 404, 'Not Found'));

  app.use('/v1', v1);

  app.get('/.well-known/jwks.json', (req, res) => {
    res
      .set('Cache-Control', 'public, max-age=3600')
      .type('application/jwk-set+json')
      .send(JSON.stringify(signer.jwks));
  });

  if (federation) {
    let entity; // { jws, signedAt }
    app.get('/.well-known/openid-federation', async (req, res) => {
      const now = Date.now();
      if (!entity || now - entity.signedAt >= ENTITY_RESIGN_MS) {
        const payload = entityConfiguration({
          base,
          federation,
          apiJwks: signer.jwks,
          iat: Math.floor(now / 1000),
        });
        entity = { jws: await federation.sign(payload), signedAt: now };
      }
      res.set('Cache-Control', 'public, max-age=3600').type(ENTITY_STATEMENT_TYPE).send(entity.jws);
    });
  }

  app.get('/openapi.yml', (req, res) =>
    res.type('application/yaml').sendFile('openapi.yml', { root: SPEC }),
  );
  app.get('/schema-meta.schema.json', (req, res) =>
    res.type('application/schema+json').sendFile('schema-meta.schema.json', { root: SPEC }),
  );

  // From a credential's vct to its version on the type page.
  app.get('/lookup', (req, res) => {
    const params = new URL(req.originalUrl, 'http://x').searchParams;
    const vct = params.getAll('vct');
    if ([...params.keys()].some((k) => k !== 'vct') || vct.length !== 1 || vct[0] === '') {
      return problem(res, 400, 'Bad Request', 'expected exactly one parameter, vct');
    }
    const { record } = findBySchemaUri(catalogue, vct[0]);
    if (!record) return problem(res, 404, 'Not Found', 'no attestation schema has this vct');
    res.redirect(303, `/types/${encodeURIComponent(record.slug)}.html#${anchorFor(vct[0])}`);
  });

  app.use(express.static(siteDir));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    problem(res, 500, 'Internal Server Error');
  });

  return app;
}
