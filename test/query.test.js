// src/query.js: parsing and checking the query of GET /v1/schemas, and selecting records.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

import { matches, parseQuery, QueryError, select } from '../src/query.js';

const catalogue = JSON.parse(
  await readFile(new URL('./fixtures/api/catalogue.json', import.meta.url)),
);
const parse = (qs) => parseQuery(new URLSearchParams(qs));
const ids = (qs) => select(catalogue, parse(qs)).page.map((r) => r.schemaMeta.id.slice(0, 1));

describe('parseQuery', () => {
  it('fills in limit and offset', () => {
    assert.deepEqual(parse(''), { limit: 20, offset: 0 });
  });

  it('matches names without regard to case, and accepts supportedformat', () => {
    assert.deepEqual(parse('ATTESTATIONLOS=iso_18045_high&supportedformat=mso_mdoc&LIMIT=5'), {
      supportedFormats: ['mso_mdoc'],
      attestationLoS: 'iso_18045_high',
      limit: 5,
      offset: 0,
    });
  });

  it('reads dc sd-jwt as dc+sd-jwt, and splits, merges and sorts formats', () => {
    assert.deepEqual(parse('supportedFormats=mso_mdoc,dc+sd-jwt&supportedformats=dc%2Bsd-jwt'), {
      supportedFormats: ['dc+sd-jwt', 'mso_mdoc'],
      limit: 20,
      offset: 0,
    });
  });

  it('gives the same normalised query for equivalent requests', () => {
    assert.equal(
      JSON.stringify(parse('limit=20&bindingtype=key&supportedFormats=ldp_vc,mso_mdoc')),
      JSON.stringify(parse('supportedFormats=mso_mdoc,ldp_vc&bindingType=key')),
    );
  });

  for (const [qs, message] of [
    ['foo=1', /unknown parameter "foo"/],
    ['bindingType=key&bindingtype=key', /bindingType: given more than once/],
    [
      'id=11111111-1111-4111-8111-111111111111&bindingType=key&attestationLoS=iso_18045_high' +
        '&supportedFormats=mso_mdoc&rulebookUri=https://x.example',
      /5 filter parameters; at most 4/,
    ],
    ['id=nope', /id: "nope" is not a UUID/],
    ['supportedFormats=pdf', /supportedFormats: "pdf" is not one of/],
    ['supportedFormats=', /supportedFormats: "" is not one of/],
    ['attestationLoS=high', /attestationLoS/],
    ['bindingType=Key', /bindingType/],
    ['trustedAuthoritiesFrameworkType=x509', /trustedAuthoritiesFrameworkType/],
    ['trustedAuthoritiesValue=', /trustedAuthoritiesValue: must not be empty/],
    ['schemaUri=relative/path', /schemaUri: .* is not an absolute URI/],
    ['rulebookUri=', /rulebookUri/],
    ['limit=0', /limit: "0" is not an integer from 1 to 100/],
    ['limit=101', /limit/],
    ['limit=1.5', /limit/],
    ['offset=-1', /offset: "-1" is not an integer at least 0/],
    ['offset=x', /offset/],
  ]) {
    it(`rejects ${qs}`, () => {
      assert.throws(
        () => parse(qs),
        (e) => e instanceof QueryError && message.test(e.message),
      );
    });
  }

  it('does not count limit and offset as filters', () => {
    const qs =
      'id=11111111-1111-4111-8111-111111111111&bindingType=key&attestationLoS=iso_18045_high' +
      '&supportedFormats=mso_mdoc&limit=1&offset=0';
    assert.doesNotThrow(() => parse(qs));
  });
});

describe('select', () => {
  it('lists current records only, ordered by id', () => {
    assert.deepEqual(ids(''), ['1', '3', '5', '9']);
    assert.equal(select(catalogue, parse('')).total, 4);
  });

  it('finds superseded records by id and by schemaUri', () => {
    assert.deepEqual(ids('id=22222222-2222-4222-8222-222222222222'), ['2']);
    assert.deepEqual(ids('id=22222222-2222-4222-8222-222222222222'.toUpperCase()), ['2']);
    assert.deepEqual(ids('schemaUri=https://types.example.org/membership/v2.json'), ['2']);
    assert.deepEqual(ids('schemaUri=https://types.example.org/membership/v1.json'), ['2']);
  });

  it('compares URIs without fragments', () => {
    assert.deepEqual(ids('schemaUri=https://types.example.org/membership/v3.json%23integrity'), [
      '5',
    ]);
    assert.deepEqual(ids('rulebookUri=https://types.example.org/membership/rulebook.html%23x'), [
      '5',
    ]);
  });

  it('filters by each parameter', () => {
    assert.deepEqual(ids('supportedFormats=dc%2Bsd-jwt'), ['5', '9']);
    assert.deepEqual(ids('supportedFormats=ldp_vc,jwt_vc_json-ld'), ['1', '3']);
    assert.deepEqual(ids('attestationLoS=iso_18045_enhanced-basic'), ['3']);
    assert.deepEqual(ids('bindingType=none'), ['9']);
    assert.deepEqual(ids('trustedAuthoritiesFrameworkType=etsi_tl'), ['5']);
    assert.deepEqual(ids('trustedAuthoritiesValue=https://ta.example.org'), ['1', '3']);
  });

  it('matches both trustedAuthorities filters on the same element', () => {
    const q = 'trustedAuthoritiesFrameworkType=aki&trustedAuthoritiesValue=';
    assert.deepEqual(ids(`${q}https://ta.example.org`), []);
    assert.deepEqual(ids(`${q}s9tIpPmhxdiuNkHMEWNpYim8S8Y`), ['3']);
  });

  it('combines filters with AND', () => {
    assert.deepEqual(ids('supportedFormats=dc%2Bsd-jwt&bindingType=key'), ['5']);
    assert.deepEqual(ids('supportedFormats=dc%2Bsd-jwt&bindingType=claim'), []);
  });

  it('pages with limit and offset', () => {
    assert.deepEqual(ids('limit=2'), ['1', '3']);
    assert.deepEqual(ids('limit=2&offset=2'), ['5', '9']);
    assert.deepEqual(ids('offset=10'), []);
    assert.equal(select(catalogue, parse('offset=10')).total, 4);
  });

  it('matches returns false for a superseded record without id or schemaUri', () => {
    const superseded = catalogue.records.find((r) => r.supersededBy);
    assert.equal(matches(superseded, parse('bindingType=key')), false);
  });
});
