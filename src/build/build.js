// Builds the catalogue from the registry: fetches every registered SchemaMeta record, its
// schema files, superseded schema files and rulebook, checks them against the registry's
// pins and the catalogue's policy, and returns the catalogue object. Any failure fails the
// whole build, and nothing is written.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { schemaMetaErrors, validator } from './schema-meta.js';

export const DEFAULT_TIMEOUT_MS = 15_000;

// The format whose schema file is SD-JWT VC Type Metadata (notes G3, spec/README.md).
const SD_JWT_VC = 'dc+sd-jwt';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PIN = { type: 'string', pattern: '^sha256-[A-Za-z0-9+/]{43}=$' };
const HTTPS_URI = { type: 'string', format: 'uri', pattern: '^https://' };
const PINS = { type: 'object', propertyNames: HTTPS_URI, additionalProperties: PIN };

const registryRecordErrors = validator({
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    schemaMeta: {
      type: 'object',
      properties: { uri: HTTPS_URI, integrity: PIN },
      required: ['uri', 'integrity'],
      additionalProperties: false,
    },
    schemas: { ...PINS, minProperties: 1 },
    superseded: PINS,
  },
  required: ['id', 'schemaMeta', 'schemas'],
  additionalProperties: false,
});

const trustAnchorsErrors = validator({ type: 'array', items: HTTPS_URI, minItems: 1 });

export class BuildError extends Error {
  constructor(errors) {
    super(`The catalogue build failed:\n${errors.map((e) => `  ${e}`).join('\n')}`);
    this.name = 'BuildError';
    this.errors = errors;
  }
}

// An SRI-style pin: sha256-<base64 of the SHA-256 of the exact bytes>.
export const pin = (bytes) => `sha256-${createHash('sha256').update(bytes).digest('base64')}`;

export const withoutFragment = (uri) => uri.split('#')[0];

const isHttps = (uri) => {
  try {
    return new URL(uri).protocol === 'https:';
  } catch {
    return false;
  }
};

class Problem extends Error {}

// GETs `url` and returns its bytes, whatever the content type. Throws a Problem with a
// readable message on a network error, a timeout or any status but 200.
async function get(url, { fetch, timeoutMs, warn }) {
  if (!isHttps(url)) throw new Problem('is not an HTTPS URL');
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  } catch (e) {
    const reason = e.name === 'TimeoutError' ? `timed out after ${timeoutMs} ms` : e.message;
    throw new Problem(`could not be fetched: ${reason}`);
  }
  if (res.redirected || (res.url && res.url !== withoutFragment(url))) {
    warn(
      `warning: ${url} redirected to ${res.url}; register the final URL if the move is permanent`,
    );
  }
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new Problem(`returned HTTP ${res.status}, expected 200`);
  }
  return Buffer.from(await res.arrayBuffer());
}

const parseJson = (bytes) => {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (e) {
    throw new Problem(`is not JSON: ${e.message}`);
  }
};

const pick = (object, keys) =>
  Object.fromEntries(keys.filter((k) => object[k] !== undefined).map((k) => [k, object[k]]));

// Reads registry/trust-anchors.json and registry/records/*.json. Returns the trust
// anchors and [slug, registered record] pairs in slug order, plus any errors.
async function readRegistry(registry) {
  const errors = [];
  const anchorsPath = join(registry, 'trust-anchors.json');
  let anchors;
  try {
    anchors = JSON.parse(await readFile(anchorsPath, 'utf8'));
    const problem = trustAnchorsErrors(anchors);
    if (problem) throw new Error(`expected a list of HTTPS URLs: ${problem}`);
  } catch (e) {
    errors.push(`${anchorsPath}: ${e.message}`);
    anchors = [];
  }

  const recordsDir = join(registry, 'records');
  const records = [];
  let files = [];
  try {
    files = (await readdir(recordsDir))
      .filter((f) => f.endsWith('.json'))
      .sort((a, b) => (a.slice(0, -5) < b.slice(0, -5) ? -1 : 1));
  } catch (e) {
    errors.push(`${recordsDir}: ${e.message}`);
  }
  for (const file of files) {
    const slug = file.slice(0, -'.json'.length);
    const path = join(recordsDir, file);
    if (!SLUG.test(slug)) {
      errors.push(`${slug}: ${path}: the file name must be a slug (a-z, 0-9 and single hyphens)`);
      continue;
    }
    try {
      const record = JSON.parse(await readFile(path, 'utf8'));
      const problem = registryRecordErrors(record);
      if (problem) throw new Error(`not a valid registry record: ${problem}`);
      records.push([slug, record]);
    } catch (e) {
      errors.push(`${slug}: ${path}: ${e.message}`);
    }
  }
  if (files.length === 0 && errors.length === 0) errors.push(`${recordsDir}: no records`);
  return { anchors, records, errors };
}

// Fetches a pinned file and compares its bytes with the pin.
async function getPinned(url, expected, options) {
  const bytes = await get(url, options);
  const integrity = pin(bytes);
  if (integrity !== expected) {
    throw new Problem(
      `content does not match its pin: registered ${expected}, published ${integrity}`,
    );
  }
  return { bytes, integrity };
}

// Fetches and checks SD-JWT VC Type Metadata: pinned, JSON, and its vct is its URL.
async function getTypeMetadata(url, expected, options) {
  const { bytes, integrity } = await getPinned(url, expected, options);
  const metadata = parseJson(bytes);
  if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Problem('is not a JSON object (SD-JWT VC Type Metadata)');
  }
  if (metadata.vct !== withoutFragment(url)) {
    throw new Problem(
      `vct ${JSON.stringify(metadata.vct)} is not the URL it is published at, ${JSON.stringify(withoutFragment(url))}`,
    );
  }
  return { metadata, integrity };
}

async function checkRecord(slug, registered, anchors, options) {
  const errors = [];
  const fail = (url, message) => errors.push(`${slug}: ${url}: ${message}`);
  const attempt = async (url, fn) => {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      fail(url, e.message);
      return undefined;
    }
  };

  const source = registered.schemaMeta;
  const schemaMeta = await attempt(source.uri, async () => {
    const { bytes } = await getPinned(source.uri, source.integrity, options);
    const record = parseJson(bytes);
    const problem = schemaMetaErrors(record);
    if (problem)
      throw new Problem(`not a valid SchemaMeta (spec/schema-meta.schema.json): ${problem}`);
    return record;
  });
  if (!schemaMeta) return { errors };

  if (schemaMeta.id !== registered.id) {
    fail(source.uri, `id ${schemaMeta.id} is not the registered id ${registered.id}`);
  }

  // Each supported format has exactly one schema, and each schema a supported format.
  const formats = schemaMeta.supportedFormats;
  for (const format of new Set(formats)) {
    const times = formats.filter((f) => f === format).length;
    if (times > 1) fail(source.uri, `supportedFormats lists ${format} ${times} times`);
    const n = schemaMeta.schemaURIs.filter((s) => s.formatIdentifier === format).length;
    if (n !== 1) {
      fail(source.uri, `supportedFormats has ${format} with ${n} schemaURIs entries, expected one`);
    }
  }
  for (const s of schemaMeta.schemaURIs) {
    if (!formats.includes(s.formatIdentifier)) {
      fail(source.uri, `schemaURIs has ${s.uri} as ${s.formatIdentifier}, not in supportedFormats`);
    }
  }

  const federation = (schemaMeta.trustedAuthorities ?? []).filter(
    (a) => a.frameworkType === 'openid_federation',
  );
  if (!federation.some((a) => anchors.includes(a.value))) {
    const found = federation.map((a) => a.value).join(', ') || 'none';
    fail(
      source.uri,
      `trustedAuthorities needs an openid_federation entry whose value is in registry/trust-anchors.json (${anchors.join(', ')}); found: ${found}`,
    );
  }

  await attempt(schemaMeta.rulebookURI, () => get(schemaMeta.rulebookURI, options));

  const pinned = registered.schemas;
  const published = new Set(schemaMeta.schemaURIs.map((s) => s.uri));
  for (const uri of Object.keys(pinned)) {
    if (!published.has(uri)) fail(uri, `is pinned in the registry but not in schemaURIs`);
  }
  const schemas = await Promise.all(
    schemaMeta.schemaURIs.map(({ formatIdentifier, uri }) =>
      attempt(uri, async () => {
        if (!Object.hasOwn(pinned, uri)) {
          throw new Problem(`is in schemaURIs but not pinned in registry/records/${slug}.json`);
        }
        if (formatIdentifier !== SD_JWT_VC) {
          const { integrity } = await getPinned(uri, pinned[uri], options);
          return { formatIdentifier, uri, integrity };
        }
        const { metadata, integrity } = await getTypeMetadata(uri, pinned[uri], options);
        return {
          formatIdentifier,
          uri,
          integrity,
          ...pick(metadata, ['name', 'description', 'display']),
        };
      }),
    ),
  );

  const superseded = await Promise.all(
    Object.entries(registered.superseded ?? {}).map(([uri, expected]) =>
      attempt(uri, async () => {
        const { metadata, integrity } = await getTypeMetadata(uri, expected, options);
        return { uri, integrity, ...pick(metadata, ['name']) };
      }),
    ),
  );

  if (errors.length > 0) return { errors };
  return {
    errors,
    record: {
      slug,
      schemaMeta,
      source: { uri: source.uri, integrity: source.integrity },
      schemas,
      superseded,
    },
  };
}

// Builds the catalogue object, or throws a BuildError listing every failed check.
export async function build({
  registry = 'registry',
  fetch = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  warn = console.warn,
  now = () => new Date(),
} = {}) {
  const { anchors, records, errors } = await readRegistry(registry);

  const bySlug = (key) => {
    const seen = new Map();
    for (const [slug, record] of records) {
      for (const value of key(record)) {
        seen.set(value, [...(seen.get(value) ?? []), slug]);
      }
    }
    return [...seen].filter(([, slugs]) => slugs.length > 1);
  };
  for (const [id, slugs] of bySlug((r) => [r.id])) {
    errors.push(`${slugs.join(', ')}: registry/records: id ${id} is registered more than once`);
  }
  for (const [uri, slugs] of bySlug((r) => Object.keys(r.schemas).map(withoutFragment))) {
    errors.push(`${slugs.join(', ')}: ${uri}: the schema is registered in more than one record`);
  }

  const options = { fetch, timeoutMs, warn };
  const results = await Promise.all(
    records.map(([slug, record]) => checkRecord(slug, record, anchors, options)),
  );
  errors.push(...results.flatMap((r) => r.errors));
  if (errors.length > 0) throw new BuildError(errors);

  const ordered = results
    .map((r) => r.record)
    .sort(({ schemaMeta: { id: a } }, { schemaMeta: { id: b } }) => (a < b ? -1 : a > b ? 1 : 0));
  return { generatedAt: now().toISOString(), records: ordered };
}

// Writes the catalogue through a temporary file and a rename, so a reader never sees a
// partial file and a failure leaves the previous one in place.
export async function writeCatalogue(catalogue, out = 'dist/catalogue.json') {
  await mkdir(dirname(out), { recursive: true });
  const temporary = `${out}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(catalogue, null, 2)}\n`);
    await rename(temporary, out);
  } catch (e) {
    await rm(temporary, { force: true });
    throw e;
  }
}

// Builds and writes the catalogue. Writes nothing if the build fails.
export async function buildCatalogue({ out = 'dist/catalogue.json', ...options } = {}) {
  const catalogue = await build(options);
  await writeCatalogue(catalogue, out);
  return catalogue;
}

// Returns a registry record with the current hashes of a record's files: its
// schema-meta.json (from `uri`, or the registered one), every schema it lists, and every
// superseded URL already in the registry file. For registering or updating a record.
export async function currentPins(
  slug,
  {
    uri,
    registry = 'registry',
    fetch = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    warn = console.warn,
  } = {},
) {
  if (!SLUG.test(slug)) throw new Error(`${slug}: not a slug (a-z, 0-9 and single hyphens)`);
  const path = join(registry, 'records', `${slug}.json`);
  let registered = {};
  try {
    registered = JSON.parse(await readFile(path, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`${slug}: ${path}: ${e.message}`, { cause: e });
    if (!uri) {
      throw new Error(`${slug}: ${path} does not exist; give the schema-meta.json URL`, {
        cause: e,
      });
    }
  }
  const source = uri ?? registered.schemaMeta?.uri;
  const options = { fetch, timeoutMs, warn };
  const at = async (url, fn) => {
    try {
      return await fn();
    } catch (e) {
      throw new Error(`${slug}: ${url}: ${e.message}`, { cause: e });
    }
  };

  const schemaMeta = await at(source, async () => {
    const bytes = await get(source, options);
    return { integrity: pin(bytes), record: parseJson(bytes) };
  });
  const schemaURIs = Array.isArray(schemaMeta.record.schemaURIs)
    ? schemaMeta.record.schemaURIs
    : [];
  const pinsOf = async (uris) =>
    Object.fromEntries(
      await Promise.all(
        uris.map((u) => at(u, async () => [u, pin(await get(withoutFragment(u), options))])),
      ),
    );
  return {
    id: schemaMeta.record.id,
    schemaMeta: { uri: source, integrity: schemaMeta.integrity },
    schemas: await pinsOf(schemaURIs.map((s) => s.uri)),
    superseded: await pinsOf(Object.keys(registered.superseded ?? {})),
  };
}
