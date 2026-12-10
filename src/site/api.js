// The script of api.html: Swagger UI for the catalogue's API, "Try it out" against the
// page's own origin, and for each signed response the decoded JWS and a check of its
// signature in the browser (WebCrypto, ES256) against the catalogue's JWKS.
//
// build.js copies this file to dist/site/api.js as it is. It is also imported by node
// --test, so everything but start() works without a DOM.

const ALG = 'ES256';
const JWKS_PATH = '/.well-known/jwks.json';

const bytesOf = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));

function base64url(text, what) {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error(`the ${what} is not base64url`);
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  return bytesOf(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
}

function json(text, what) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(base64url(text, what)));
  } catch (e) {
    if (e.message.endsWith('is not base64url')) throw e;
    throw new Error(`the ${what} is not JSON`, { cause: e });
  }
}

/**
 * Splits a compact JWS and decodes its header and payload. Does not check the signature.
 * @param {string} jws
 * @returns {{ header: object, payload: object, signingInput: string, signature: string }}
 * @throws {Error} with a message naming what is wrong
 */
export function decodeJws(jws) {
  const parts = String(jws).trim().split('.');
  if (parts.length !== 3) {
    throw new Error(`not a compact JWS: expected 3 parts separated by dots, found ${parts.length}`);
  }
  return {
    header: json(parts[0], 'header'),
    payload: json(parts[1], 'payload'),
    signingInput: `${parts[0]}.${parts[1]}`,
    signature: parts[2],
  };
}

/**
 * Decodes a compact JWS and checks its ES256 signature against a JWKS, choosing the key by
 * the header's `kid`. Never throws: the outcome is in the result.
 * @param {string} jws
 * @param {{ keys: object[] } | (() => Promise<{ keys: object[] }>)} jwks the catalogue's
 *   JWKS, or a function that fetches it (called only for a well-formed JWS)
 * @returns {Promise<{ jws: string, header?: object, payload?: object, verified: boolean,
 *   reason?: string }>} `reason` says why `verified` is false
 */
export async function decodeAndVerify(jws, jwks) {
  const result = { jws: String(jws).trim(), verified: false };
  let decoded;
  try {
    decoded = decodeJws(jws);
  } catch (e) {
    return { ...result, reason: e.message };
  }
  const { header, payload, signingInput, signature } = decoded;
  Object.assign(result, { header, payload });
  const fail = (reason) => ({ ...result, reason });

  if (header.alg !== ALG)
    return fail(`the header's alg is ${JSON.stringify(header.alg)}, not ${ALG}`);
  if (typeof header.kid !== 'string' || header.kid === '') return fail('the header has no kid');

  let keySet;
  try {
    keySet = typeof jwks === 'function' ? await jwks() : jwks;
  } catch (e) {
    return fail(`could not get the signing keys (${e.message})`);
  }
  const jwk = Array.isArray(keySet?.keys) ? keySet.keys.find((k) => k?.kid === header.kid) : null;
  if (!jwk) return fail(`the catalogue's signing keys have no key with kid ${header.kid}`);
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256') return fail('the key is not an EC P-256 key');

  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      base64url(signature, 'signature'),
      bytesOf(signingInput),
    );
    return ok ? { ...result, verified: true } : fail('the signature does not match the content');
  } catch (e) {
    return fail(e.message);
  }
}

/**
 * The text shown in place of a signed response's body: the verdict, the JWS as sent, and
 * its decoded header and payload.
 * @param {Awaited<ReturnType<typeof decodeAndVerify>>} result
 * @returns {string}
 */
export function describeResult(result) {
  const verdict = result.verified
    ? `signature verified (${ALG}, kid ${result.header.kid})`
    : `not verified (${result.reason})`;
  const lines = [
    `Signed response, decoded by this page. ${verdict[0].toUpperCase()}${verdict.slice(1)}.`,
    '',
    'JWS as received:',
    result.jws,
  ];
  if (result.header) {
    lines.push('', 'Header:', JSON.stringify(result.header, null, 2));
    lines.push('', 'Payload:', JSON.stringify(result.payload, null, 2));
  }
  return lines.join('\n');
}

/**
 * A copy of an OpenAPI document whose servers are this deployment: `<origin>/v1` for the
 * API, and `<origin>` plus the path of each server a path or operation names itself, so
 * that "Try it out" works on any deployment, not only where the document says.
 * @param {object} spec
 * @param {string} origin e.g. `location.origin`
 * @returns {object}
 */
export function localSpec(spec, origin) {
  const here = (servers) =>
    servers.map((s) => {
      const path = new URL(s.url, origin).pathname.replace(/\/+$/, '');
      return { ...s, url: origin + path };
    });
  const copy = structuredClone(spec);
  copy.servers = [{ url: `${origin}/v1`, description: 'This catalogue' }];
  for (const item of Object.values(copy.paths ?? {})) {
    if (item.servers) item.servers = here(item.servers);
    for (const operation of Object.values(item)) {
      if (operation?.servers) operation.servers = here(operation.servers);
    }
  }
  return copy;
}

const isSigned = (res) =>
  Object.entries(res.headers ?? {}).some(
    ([name, value]) => name.toLowerCase() === 'content-type' && /^application\/jwt\b/i.test(value),
  );

async function fetchJwks() {
  const res = await fetch(JWKS_PATH, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${JWKS_PATH}: HTTP ${res.status}`);
  return res.json();
}

/**
 * A Swagger UI plugin that folds the info section (the description, links and license, a
 * screenful for this API) behind a <details>. Closed, it shows the title and version on
 * one line and a "About this API" toggle; the section opens in place, by mouse or keyboard.
 */
export function collapsedInfo() {
  const wrap = (Original, system) => {
    const h = system.React.createElement;
    return function CollapsedInfo(props) {
      const info = props.specSelectors.info();
      const version = info.get('version');
      return h(
        'details',
        { className: 'api-about' },
        h(
          'summary',
          null,
          h('strong', null, info.get('title') ?? 'API'),
          version ? ` ${version}` : null,
          h('span', { className: 'api-about-toggle' }, 'About this API'),
        ),
        h(Original, props),
      );
    };
  };
  return { wrapComponents: { InfoContainer: wrap } };
}

/** Starts Swagger UI in #swagger-ui. Needs the browser and swagger-ui-bundle.js. */
export function start() {
  const origin = globalThis.location.origin;
  let localised = false;
  const ui = globalThis.SwaggerUIBundle({
    url: `${origin}/openapi.yml`,
    dom_id: '#swagger-ui',
    presets: [globalThis.SwaggerUIBundle.presets.apis],
    plugins: [collapsedInfo],
    layout: 'BaseLayout',
    deepLinking: false,
    validatorUrl: null, // the default would send the spec's address to another site
    // The body of a signed response is shown as the verdict, the JWS and what it decodes to.
    responseInterceptor: async (res) => {
      if (!isSigned(res) || !res.ok || typeof res.text !== 'string') return res;
      const text = describeResult(await decodeAndVerify(res.text, fetchJwks));
      return Object.assign(res, { text, data: text, body: text });
    },
    onComplete: () => {
      if (localised) return;
      localised = true;
      const spec = ui.specSelectors.specJson().toJS();
      ui.specActions.updateJsonSpec(localSpec(spec, origin));
    },
  });
}

if (typeof document !== 'undefined' && globalThis.SwaggerUIBundle) start();
