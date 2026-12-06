// Reads the built catalogue (dist/catalogue.json) for the API and the site, checking it
// again: every record's schemaMeta must still be a valid SchemaMeta. Also the version
// history helpers the API and the site share (D16, spec/openapi.yml).
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { withoutFragment } from './build/build.js';
import { schemaMetaErrors } from './build/schema-meta.js';

export async function loadCatalogue(path = 'dist/catalogue.json') {
  let catalogue;
  try {
    catalogue = JSON.parse(await readFile(path, 'utf8'));
  } catch (e) {
    throw new Error(
      `${path}: cannot read the catalogue (run npm run build:catalogue): ${e.message}`,
      {
        cause: e,
      },
    );
  }
  if (
    catalogue === null ||
    typeof catalogue !== 'object' ||
    typeof catalogue.generatedAt !== 'string' ||
    !Array.isArray(catalogue.records)
  ) {
    throw new Error(`${path}: not a catalogue: expected { generatedAt, records: [...] }`);
  }
  const ids = new Set();
  catalogue.records.forEach((record, i) => {
    const where = `${path}: records[${i}]${record?.slug ? ` (${record.slug})` : ''}`;
    const problem = schemaMetaErrors(record?.schemaMeta);
    if (problem) throw new Error(`${where}: not a valid SchemaMeta: ${problem}`);
    if (ids.has(record.schemaMeta.id)) {
      throw new Error(`${where}: id ${record.schemaMeta.id} appears more than once`);
    }
    ids.add(record.schemaMeta.id);
  });
  return catalogue;
}

const idOf = (record) => record.schemaMeta.id;
const isSuperseded = (record) => record.supersededBy !== undefined;
const byId = (catalogue, id) => catalogue.records.find((r) => idOf(r) === id);

// The records of the version chain that `id` belongs to, oldest first; [] if no record
// has this id. Each record is superseded by the next.
export function chainOf(catalogue, id) {
  let record = byId(catalogue, id);
  if (!record) return [];
  const seen = new Set([record]);
  for (;;) {
    const previous = catalogue.records.find((r) => r.supersededBy === idOf(record));
    if (!previous || seen.has(previous)) break;
    seen.add(previous);
    record = previous;
  }
  const chain = [record];
  for (;;) {
    const next = byId(catalogue, record.supersededBy);
    if (!next || chain.includes(next)) break;
    chain.push(next);
    record = next;
  }
  return chain;
}

// The last record of the chain that `id` belongs to, or undefined.
export const latestOf = (catalogue, id) => chainOf(catalogue, id).at(-1);

// Finds the record a schema URI belongs to, comparing URIs without fragments. `match` is
// `current` (a current record's schema), `superseded-record` (a superseded record's
// schema), `superseded-uri` (an older URL in a record's `superseded` list, D7) or null.
export function findBySchemaUri(catalogue, uri) {
  const target = withoutFragment(uri);
  for (const record of catalogue.records) {
    if (record.schemaMeta.schemaURIs.some((s) => withoutFragment(s.uri) === target)) {
      return { record, match: isSuperseded(record) ? 'superseded-record' : 'current' };
    }
  }
  for (const record of catalogue.records) {
    if ((record.superseded ?? []).some((s) => withoutFragment(s.uri) === target)) {
      return { record, match: 'superseded-uri' };
    }
  }
  return { record: null, match: null };
}

// The HTML id of a schema URI's version on its type page, and the target of /lookup:
// `uri-` and the first 16 hex digits of the SHA-256 of the URI without its fragment.
export const anchorFor = (uri) =>
  `uri-${createHash('sha256').update(withoutFragment(uri)).digest('hex').slice(0, 16)}`;

// The `notices` of a response about `record`, found by `uri` if given (spec/openapi.yml,
// Notice). Empty for a current record found by one of its own URIs. `issuer` is the
// catalogue's base URL, such as https://catalog.digicredential.eu.
export function noticesFor(catalogue, { record, uri, issuer }) {
  const latest = idOf(latestOf(catalogue, idOf(record)) ?? record);
  const href = `${issuer.replace(/\/+$/, '')}/v1/schemas/${latest}`;
  const target = uri === undefined ? undefined : withoutFragment(uri);
  const notices = [];
  if (target && (record.superseded ?? []).some((s) => withoutFragment(s.uri) === target)) {
    notices.push({ type: 'superseded', schemaId: idOf(record), uri, latest, href });
  }
  if (isSuperseded(record)) {
    const own =
      target && record.schemaMeta.schemaURIs.some((s) => withoutFragment(s.uri) === target);
    notices.push({
      type: 'superseded',
      schemaId: idOf(record),
      ...(own ? { uri } : {}),
      supersededBy: record.supersededBy,
      latest,
      ...(record.since ? { since: record.since } : {}),
      href,
    });
  }
  return notices;
}

// The `data` of GET /schemas/{id}/history: the chain's records, oldest first, and the
// older URLs without records (D7) of each, or null if no record has this id.
export function historyOf(catalogue, id) {
  const chain = chainOf(catalogue, id);
  if (chain.length === 0) return null;
  return {
    schemaId: id,
    records: chain.map((r) => ({
      id: idOf(r),
      version: r.schemaMeta.version,
      registered: r.registered,
      status: isSuperseded(r) ? 'superseded' : 'current',
      ...(isSuperseded(r) ? { supersededBy: r.supersededBy, since: r.since } : {}),
      schemaURIs: r.schemaMeta.schemaURIs,
    })),
    supersededUris: chain.flatMap((r) =>
      (r.superseded ?? []).map((s) => ({ uri: s.uri, schemaId: idOf(r) })),
    ),
  };
}
