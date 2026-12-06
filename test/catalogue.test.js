// src/catalogue.js: loadCatalogue reads dist/catalogue.json and validates it again; the
// version history helpers, on a chain of three records.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';

import {
  anchorFor,
  chainOf,
  findBySchemaUri,
  historyOf,
  latestOf,
  loadCatalogue,
  noticesFor,
} from '../src/catalogue.js';

const schemaMeta = JSON.parse(
  await readFile(new URL('./fixtures/build/schema-meta.json', import.meta.url)),
);

const catalogue = () => ({
  generatedAt: '2026-12-06T12:00:00.000Z',
  records: [
    {
      slug: 'open-badge',
      schemaMeta: structuredClone(schemaMeta),
      source: { uri: 'https://types.example.org/schema-meta.json', integrity: 'sha256-x' },
      schemas: [],
      superseded: [],
    },
  ],
});

async function written(t, content) {
  const dir = await mkdtemp(join(tmpdir(), 'catalogue-load-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'catalogue.json');
  if (content !== undefined) {
    await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return path;
}

describe('loadCatalogue', () => {
  it('returns the catalogue', async (t) => {
    assert.deepEqual(await loadCatalogue(await written(t, catalogue())), catalogue());
  });

  it('defaults to dist/catalogue.json in the working directory', async (t) => {
    const dir = dirname(await written(t));
    await mkdir(join(dir, 'dist'));
    await writeFile(join(dir, 'dist', 'catalogue.json'), JSON.stringify(catalogue()));
    const cwd = process.cwd();
    process.chdir(dir);
    try {
      assert.deepEqual(await loadCatalogue(), catalogue());
    } finally {
      process.chdir(cwd);
    }
  });

  it('throws when the file is missing', async (t) => {
    await assert.rejects(loadCatalogue(await written(t)), /cannot read the catalogue/);
  });

  it('throws on a file that is not a catalogue', async (t) => {
    await assert.rejects(loadCatalogue(await written(t, { records: {} })), /not a catalogue/);
    await assert.rejects(loadCatalogue(await written(t, 'not json')), /cannot read/);
  });

  it('throws on a record whose schemaMeta is not valid', async (t) => {
    const c = catalogue();
    delete c.records[0].schemaMeta.rulebookURI;
    await assert.rejects(
      loadCatalogue(await written(t, c)),
      /records\[0\] \(open-badge\): not a valid SchemaMeta: .*rulebookURI/,
    );
  });

  it('throws on a repeated id', async (t) => {
    const c = catalogue();
    c.records.push({ ...c.records[0], slug: 'again' });
    await assert.rejects(loadCatalogue(await written(t, c)), /appears more than once/);
  });
});

// A chain of three records, listed out of order: A (superseded by B, with older URLs v1
// and v2 without records), B (superseded by C, with v3) and C (current).
const T = 'https://types.example.org/badge';
const [A, B, C] = ['cccccccc', 'aaaaaaaa', 'bbbbbbbb'].map(
  (x) => `${x}-0000-4000-8000-000000000000`,
);
const ISSUER = 'https://catalog.example';
const chainRecord = (id, version, vct, extra, superseded = []) => ({
  slug: `badge-${version}`,
  registered: '2026-12-06',
  status: extra.supersededBy ? 'superseded' : 'current',
  ...extra,
  schemaMeta: {
    ...structuredClone(schemaMeta),
    id,
    version,
    schemaURIs: [{ formatIdentifier: 'dc+sd-jwt', uri: vct }],
  },
  source: { uri: `${T}/${version}/schema-meta.json`, integrity: 'sha256-x' },
  schemas: [],
  superseded: superseded.map((uri) => ({ uri, integrity: 'sha256-x', name: 'Badge' })),
});
const chain = {
  generatedAt: '2026-12-06T12:00:00.000Z',
  records: [
    chainRecord(B, '2.0.0', `${T}/v5.json`, { supersededBy: C, since: '2026-11-01' }, [
      `${T}/v3.json`,
    ]),
    chainRecord(C, '3.0.0', `${T}/v6.json`, {}),
    chainRecord(A, '1.0.0', `${T}/v4.json`, { supersededBy: B, since: '2026-10-01' }, [
      `${T}/v1.json`,
      `${T}/v2.json`,
    ]),
  ],
};
const record = (id) => chain.records.find((r) => r.schemaMeta.id === id);
const ids = (records) => records.map((r) => r.schemaMeta.id);

describe('loadCatalogue with version history', () => {
  it('returns registered, status, supersededBy and since as built', async (t) => {
    assert.deepEqual(await loadCatalogue(await written(t, chain)), chain);
  });
});

describe('chainOf', () => {
  it('returns the chain oldest first from any of its records', () => {
    for (const id of [A, B, C]) assert.deepEqual(ids(chainOf(chain, id)), [A, B, C]);
  });

  it('returns a lone record, and [] for an unknown id', () => {
    assert.deepEqual(ids(chainOf(catalogue(), schemaMeta.id)), [schemaMeta.id]);
    assert.deepEqual(chainOf(chain, schemaMeta.id), []);
  });
});

describe('latestOf', () => {
  it('returns the last record of the chain', () => {
    for (const id of [A, B, C]) assert.equal(latestOf(chain, id), record(C));
    assert.equal(latestOf(chain, schemaMeta.id), undefined);
  });
});

describe('findBySchemaUri', () => {
  const cases = {
    [`${T}/v6.json`]: [C, 'current'],
    [`${T}/v5.json#sha256-abc`]: [B, 'superseded-record'],
    [`${T}/v4.json`]: [A, 'superseded-record'],
    [`${T}/v3.json`]: [B, 'superseded-uri'],
    [`${T}/v1.json#x`]: [A, 'superseded-uri'],
  };
  for (const [uri, [id, match]] of Object.entries(cases)) {
    it(`finds ${uri.slice(T.length)} as ${match}`, () => {
      assert.deepEqual(findBySchemaUri(chain, uri), { record: record(id), match });
    });
  }

  it('returns null for an unknown URI', () => {
    assert.deepEqual(findBySchemaUri(chain, `${T}/v7.json`), { record: null, match: null });
  });
});

describe('anchorFor', () => {
  it('is uri- and 16 hex digits of the SHA-256 of the URI without its fragment', () => {
    const uri = `${T}/v1.json`;
    const hex = createHash('sha256').update(uri).digest('hex').slice(0, 16);
    assert.equal(anchorFor(uri), `uri-${hex}`);
    assert.equal(anchorFor(`${uri}#sha256-abc`), `uri-${hex}`);
    assert.match(anchorFor(`${T}/v2.json`), /^uri-[0-9a-f]{16}$/);
    assert.notEqual(anchorFor(`${T}/v2.json`), anchorFor(uri));
  });
});

describe('noticesFor', () => {
  const href = `${ISSUER}/v1/schemas/${C}`;

  it('is empty for a current record, by id or by its own URI', () => {
    assert.deepEqual(noticesFor(chain, { record: record(C), issuer: ISSUER }), []);
    const uri = `${T}/v6.json`;
    assert.deepEqual(noticesFor(chain, { record: record(C), uri, issuer: ISSUER }), []);
  });

  it('points a superseded record to its successor and the latest record', () => {
    assert.deepEqual(noticesFor(chain, { record: record(A), issuer: `${ISSUER}/` }), [
      { type: 'superseded', schemaId: A, supersededBy: B, latest: C, since: '2026-10-01', href },
    ]);
  });

  it("names the URI asked for when it is the superseded record's own", () => {
    const uri = `${T}/v5.json#sha256-abc`;
    assert.deepEqual(noticesFor(chain, { record: record(B), uri, issuer: ISSUER }), [
      {
        type: 'superseded',
        schemaId: B,
        uri,
        supersededBy: C,
        latest: C,
        since: '2026-11-01',
        href,
      },
    ]);
  });

  it('explains a superseded URI inside a record, without supersededBy', () => {
    const uri = `${T}/v3.json`;
    const { record: found } = findBySchemaUri(chain, uri);
    assert.deepEqual(noticesFor(chain, { record: found, uri, issuer: ISSUER }), [
      { type: 'superseded', schemaId: B, uri, latest: C, href },
      { type: 'superseded', schemaId: B, supersededBy: C, latest: C, since: '2026-11-01', href },
    ]);
  });

  it('gives a superseded URI in a current record one notice', () => {
    const current = structuredClone(chain);
    current.records[1].superseded = [{ uri: `${T}/v0.json`, integrity: 'sha256-x' }];
    const uri = `${T}/v0.json`;
    assert.deepEqual(noticesFor(current, { record: current.records[1], uri, issuer: ISSUER }), [
      { type: 'superseded', schemaId: C, uri, latest: C, href },
    ]);
  });
});

describe('historyOf', () => {
  it('returns the chain and its superseded URIs, oldest first', () => {
    const uris = (v) => [{ formatIdentifier: 'dc+sd-jwt', uri: `${T}/${v}.json` }];
    const expected = {
      schemaId: B,
      records: [
        {
          id: A,
          version: '1.0.0',
          registered: '2026-12-06',
          status: 'superseded',
          supersededBy: B,
          since: '2026-10-01',
          schemaURIs: uris('v4'),
        },
        {
          id: B,
          version: '2.0.0',
          registered: '2026-12-06',
          status: 'superseded',
          supersededBy: C,
          since: '2026-11-01',
          schemaURIs: uris('v5'),
        },
        {
          id: C,
          version: '3.0.0',
          registered: '2026-12-06',
          status: 'current',
          schemaURIs: uris('v6'),
        },
      ],
      supersededUris: [
        { uri: `${T}/v1.json`, schemaId: A },
        { uri: `${T}/v2.json`, schemaId: A },
        { uri: `${T}/v3.json`, schemaId: B },
      ],
    };
    assert.deepEqual(historyOf(chain, B), expected);
  });

  it('returns null for an unknown id', () => {
    assert.equal(historyOf(chain, schemaMeta.id), null);
  });
});
