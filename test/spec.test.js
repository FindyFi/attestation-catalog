// Checks the vendored TS11 annexes in spec/: the SchemaMeta JSON Schema (A.2) and the
// OpenAPI document (A.3), with the changes spec/README.md describes.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url)));

const schema = await readJson('../spec/schema-meta.schema.json');
const record = await readJson('./fixtures/schema-meta-open-badge.json');
const openapi = parse(await readFile(new URL('../spec/openapi.yml', import.meta.url), 'utf8'));

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const validate = ajv.compile(schema);

const changed = (change) => {
  const copy = structuredClone(record);
  change(copy);
  return copy;
};

describe('spec/schema-meta.schema.json', () => {
  it('is JSON Schema 2020-12', () => {
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  });

  it('accepts the Open Badge 0.1 record', () => {
    assert.ok(validate(record), JSON.stringify(validate.errors));
  });

  const invalid = {
    'a record without id (TS11 §4.3.1: [1..1])': (r) => delete r.id,
    'an id that is not a UUID': (r) => (r.id = 'open-badge'),
    'trustedAuthorities as one object (as Annex A.3 has it)': (r) =>
      (r.trustedAuthorities = r.trustedAuthorities[0]),
    'isLoTE, the spelling of the TS11 text': (r) =>
      (r.trustedAuthorities = [
        { frameworkType: 'etsi_tl', value: 'https://tl.example', isLoTE: true },
      ]),
    'isLOTE with openid_federation (TS11 §4.3.3: SHALL NOT)': (r) =>
      (r.trustedAuthorities[0].isLOTE = false),
    'an unknown property': (r) => (r.name = 'Open Badge'),
    'an unknown attestationLoS': (r) => (r.attestationLoS = 'high'),
    'an unknown bindingType': (r) => (r.bindingType = 'device'),
    'no supported formats': (r) => (r.supportedFormats = []),
    'a schema URI that is not a URI': (r) => (r.schemaURIs[0].uri = 'OpenBadgeVCT.json'),
    'a schema without formatIdentifier': (r) => delete r.schemaURIs[0].formatIdentifier,
    'a rulebookURI integrity suffix with a raw space': (r) =>
      (r.rulebookURI += '#sha256-abc sha384-def'),
  };
  for (const [name, change] of Object.entries(invalid)) {
    it(`rejects ${name}`, () => {
      assert.equal(validate(changed(change)), false);
    });
  }

  it('accepts isLOTE with etsi_tl', () => {
    const r = changed((r) =>
      r.trustedAuthorities.push({
        frameworkType: 'etsi_tl',
        value: 'https://tl.example',
        isLOTE: true,
      }),
    );
    assert.ok(validate(r), JSON.stringify(validate.errors));
  });
});

describe('spec/openapi.yml', () => {
  it('is OpenAPI 3.1', () => {
    assert.match(openapi.openapi, /^3\.1\./);
  });

  it('serves the API under /v1 at catalog.digicredential.eu', () => {
    assert.deepEqual(
      openapi.servers.map((s) => s.url),
      ['https://catalog.digicredential.eu/v1'],
    );
  });

  it("keeps the path's major version equal to info.version's", () => {
    const [major] = openapi.info.version.split('.');
    assert.match(openapi.info.version, /^\d+\.\d+\.\d+$/);
    assert.ok(openapi.servers[0].url.endsWith(`/v${major}`));
  });

  it("has Annex A.3's query parameters on GET /schemas", () => {
    const names = openapi.paths['/schemas'].get.parameters.map(
      (p) => openapi.components.parameters[p.$ref.split('/').pop()].name,
    );
    assert.deepEqual(names, [
      'id',
      'supportedFormats',
      'attestationLoS',
      'bindingType',
      'trustedAuthoritiesFrameworkType',
      'trustedAuthoritiesValue',
      'schemaUri',
      'rulebookUri',
      'limit',
      'offset',
    ]);
  });

  it('defines GET /schemas/{schemaId}, missing from Annex A.3', () => {
    assert.ok(openapi.paths['/schemas/{schemaId}'].get);
  });

  it('answers PUT and DELETE with 405 only', () => {
    for (const method of ['put', 'delete']) {
      assert.deepEqual(Object.keys(openapi.paths['/schemas/{schemaId}'][method].responses), [
        '405',
      ]);
    }
  });

  it('caps limit at 100', () => {
    assert.equal(openapi.components.parameters.limit.schema.maximum, 100);
  });

  it('takes SchemaMeta from spec/schema-meta.schema.json', () => {
    assert.equal(openapi.components.schemas.SchemaMeta.$ref, 'schema-meta.schema.json');
  });

  it('resolves every internal $ref', () => {
    const refs = [];
    const walk = (node) => {
      if (Array.isArray(node)) node.forEach(walk);
      else if (node && typeof node === 'object') {
        if (typeof node.$ref === 'string' && node.$ref.startsWith('#/')) refs.push(node.$ref);
        Object.values(node).forEach(walk);
      }
    };
    walk(openapi);
    assert.ok(refs.length > 0);
    for (const ref of refs) {
      const target = ref
        .slice(2)
        .split('/')
        .reduce((node, key) => node?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], openapi);
      assert.ok(target, `unresolved ${ref}`);
    }
  });
});
