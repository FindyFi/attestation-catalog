// The query of GET /v1/schemas (spec/openapi.yml): parses and checks the parameters, and
// selects the matching records. Parameter names match without regard to case; filters
// combine with AND; records are ordered by id. Without `id` or `schemaUri` only current
// records are listed; with either, superseded records and older URIs match too (D16).
import { withoutFragment } from './build/build.js';

const FORMATS = ['dc+sd-jwt', 'mso_mdoc', 'jwt_vc_json', 'jwt_vc_json-ld', 'ldp_vc'];
const LOS = ['iso_18045_high', 'iso_18045_moderate', 'iso_18045_enhanced-basic', 'iso_18045_basic'];
const BINDING_TYPES = ['claim', 'key', 'biometric', 'none'];
const FRAMEWORK_TYPES = ['aki', 'etsi_tl', 'openid_federation'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAX_FILTERS = 4;
export const MAX_LIMIT = 100;
export const DEFAULT_LIMIT = 20;

export class QueryError extends Error {}

export const isUuid = (value) => UUID.test(value);

const oneOf = (allowed) => (value, name) => {
  if (!allowed.includes(value)) {
    throw new QueryError(`${name}: ${JSON.stringify(value)} is not one of ${allowed.join(', ')}`);
  }
  return value;
};

function uuid(value, name) {
  if (!isUuid(value)) throw new QueryError(`${name}: ${JSON.stringify(value)} is not a UUID`);
  return value.toLowerCase();
}

function uri(value, name) {
  // An absolute URI: a scheme, a colon and something after it.
  if (!/^[a-z][a-z0-9+.-]*:\S+$/i.test(value)) {
    throw new QueryError(`${name}: ${JSON.stringify(value)} is not an absolute URI`);
  }
  return value;
}

function nonEmpty(value, name) {
  if (value === '') throw new QueryError(`${name}: must not be empty`);
  return value;
}

const integer = (min, max) => (value, name) => {
  const n = /^\d{1,9}$/.test(value) ? Number(value) : NaN;
  if (!(n >= min && n <= max)) {
    const range = max === Infinity ? `at least ${min}` : `from ${min} to ${max}`;
    throw new QueryError(`${name}: ${JSON.stringify(value)} is not an integer ${range}`);
  }
  return n;
};

// An unescaped `+` arrives as a space, so `dc sd-jwt` means `dc+sd-jwt` (G5).
function formats(values, name) {
  const list = values
    .flatMap((v) => v.split(','))
    .map((v) => oneOf(FORMATS)(v.trim().replaceAll(' ', '+'), name));
  return [...new Set(list)].sort();
}

// Canonical name -> how to read its values. `list` parameters may be repeated.
const PARAMETERS = {
  id: { check: uuid },
  supportedFormats: { list: formats },
  attestationLoS: { check: oneOf(LOS) },
  bindingType: { check: oneOf(BINDING_TYPES) },
  trustedAuthoritiesFrameworkType: { check: oneOf(FRAMEWORK_TYPES) },
  trustedAuthoritiesValue: { check: nonEmpty },
  schemaUri: { check: uri },
  rulebookUri: { check: uri },
  limit: { check: integer(1, MAX_LIMIT), paging: true },
  offset: { check: integer(0, Infinity), paging: true },
};
const ALIASES = { supportedformat: 'supportedFormats' };
const CANONICAL = new Map([
  ...Object.keys(PARAMETERS).map((name) => [name.toLowerCase(), name]),
  ...Object.entries(ALIASES),
]);

/**
 * Parses the query of GET /v1/schemas.
 * @param {URLSearchParams | Iterable<[string, string]>} params
 * @returns {object} the canonical query: each filter given, and `limit` and `offset`,
 *   with keys in a fixed order (so JSON.stringify gives a normalised form)
 * @throws {QueryError} for an unknown or repeated parameter, too many filters or a bad value
 */
export function parseQuery(params) {
  const given = new Map();
  for (const [rawName, value] of params) {
    const name = CANONICAL.get(rawName.toLowerCase());
    if (!name) throw new QueryError(`unknown parameter ${JSON.stringify(rawName)}`);
    if (given.has(name) && !PARAMETERS[name].list) {
      throw new QueryError(`${name}: given more than once`);
    }
    given.set(name, [...(given.get(name) ?? []), value]);
  }
  const filters = [...given.keys()].filter((name) => !PARAMETERS[name].paging);
  if (filters.length > MAX_FILTERS) {
    throw new QueryError(`${filters.length} filter parameters; at most ${MAX_FILTERS} allowed`);
  }
  const query = {};
  for (const [name, { check, list }] of Object.entries(PARAMETERS)) {
    const values = given.get(name);
    if (values) query[name] = list ? list(values, name) : check(values[0], name);
  }
  query.limit ??= DEFAULT_LIMIT;
  query.offset ??= 0;
  return query;
}

const hasUri = (list, target) => (list ?? []).some((s) => withoutFragment(s.uri) === target);

// Whether `record` matches every filter of `query` (from parseQuery).
export function matches(record, query) {
  const meta = record.schemaMeta;
  if (query.id !== undefined && meta.id.toLowerCase() !== query.id) return false;
  if (query.schemaUri !== undefined) {
    const target = withoutFragment(query.schemaUri);
    if (!hasUri(meta.schemaURIs, target) && !hasUri(record.superseded, target)) return false;
  }
  if (query.id === undefined && query.schemaUri === undefined && record.supersededBy) {
    return false;
  }
  if (
    query.supportedFormats &&
    !query.supportedFormats.some((f) => meta.supportedFormats.includes(f))
  ) {
    return false;
  }
  if (query.attestationLoS !== undefined && meta.attestationLoS !== query.attestationLoS) {
    return false;
  }
  if (query.bindingType !== undefined && meta.bindingType !== query.bindingType) return false;
  const { trustedAuthoritiesFrameworkType: type, trustedAuthoritiesValue: value } = query;
  if (
    (type !== undefined || value !== undefined) &&
    !(meta.trustedAuthorities ?? []).some(
      (ta) =>
        (type === undefined || ta.frameworkType === type) &&
        (value === undefined || ta.value === value),
    )
  ) {
    return false;
  }
  if (
    query.rulebookUri !== undefined &&
    withoutFragment(meta.rulebookURI) !== withoutFragment(query.rulebookUri)
  ) {
    return false;
  }
  return true;
}

const byId = ({ schemaMeta: { id: a } }, { schemaMeta: { id: b } }) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The records of `catalogue` matching `query`, ordered by id, and the page of them that
 * `limit` and `offset` select.
 * @returns {{ total: number, page: object[] }}
 */
export function select(catalogue, query) {
  const all = catalogue.records.filter((r) => matches(r, query)).sort(byId);
  return { total: all.length, page: all.slice(query.offset, query.offset + query.limit) };
}
