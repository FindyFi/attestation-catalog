// The catalogue build (src/build/), against byte-exact copies of the Open Badge files in
// test/fixtures/build/ served through an injected fetch. Never uses the network.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import {
  BuildError,
  build,
  buildCatalogue,
  currentPins,
  pin,
  snapshotName,
  writeSnapshots,
} from '../src/build/build.js';

const fixture = (name) => readFile(new URL(`./fixtures/build/${name}`, import.meta.url));

const OB = 'https://openbadge.digicredential.eu';
const URLS = {
  meta: `${OB}/rulebooks/open-badge/0.3/schema-meta.json`,
  rulebook: `${OB}/rulebooks/open-badge/0.3/rulebook-open-badge.html`,
  documentation: `${OB}/`,
  vct: `${OB}/credentials/4.0.0/OpenBadgeVCT.json`,
  v1: `${OB}/credentials/v1/OpenBadgeVCT`,
  v2: `${OB}/credentials/v2/OpenBadgeVCT`,
  v3: `${OB}/credentials/v3/OpenBadgeVCT.json`,
};
const ANCHOR = 'https://findy.trustregistry.eu';
const ID = '9477d9ac-06ae-43a7-a192-87306b0ebd11';

const FILES = {
  [URLS.meta]: await fixture('schema-meta.json'),
  [URLS.rulebook]: Buffer.from('<!doctype html><title>Open Badge</title>'),
  [URLS.documentation]: Buffer.from('<!doctype html><title>Open Badges</title>'),
  [URLS.vct]: await fixture('OpenBadgeVCT-4.0.0.json'),
  // Served as application/octet-stream, as they are live.
  [URLS.v1]: await fixture('OpenBadgeVCT-v1'),
  [URLS.v2]: await fixture('OpenBadgeVCT-v2'),
  [URLS.v3]: await fixture('OpenBadgeVCT-v3.json'),
};

const json = (value) => Buffer.from(JSON.stringify(value, null, 2));
const parsed = (url) => JSON.parse(FILES[url]);

// A fetch that serves `files` (URL → bytes, or a function returning a Response) and
// answers 404 to anything else. Records every URL it is asked for.
function server(files) {
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    const file = files[url];
    if (typeof file === 'function') return file(url);
    if (!file) return new Response('not found', { status: 404 });
    return new Response(file, { headers: { 'content-type': 'application/octet-stream' } });
  };
  return { fetch, asked };
}

// The registry record that pins `files`. Files that aren't bytes (a deleted file, or a
// function standing in for the server) are pinned as the fixture is.
const registryRecord = (files, meta = URLS.meta) => {
  const bytes = (url) => (Buffer.isBuffer(files[url]) ? files[url] : FILES[url]);
  let schemaMeta;
  try {
    schemaMeta = JSON.parse(bytes(meta));
  } catch {
    schemaMeta = parsed(URLS.meta);
  }
  return {
    id: schemaMeta.id,
    registered: '2026-12-06',
    documentation: URLS.documentation,
    schemaMeta: { uri: meta, integrity: pin(bytes(meta)) },
    schemas: Object.fromEntries(schemaMeta.schemaURIs.map((s) => [s.uri, pin(bytes(s.uri))])),
    superseded: {
      [URLS.v1]: { integrity: pin(bytes(URLS.v1)), version: 'v1' },
      [URLS.v2]: { integrity: pin(bytes(URLS.v2)), version: 'v2' },
      [URLS.v3]: { integrity: pin(bytes(URLS.v3)), version: 'v3' },
    },
  };
};

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'catalogue-build-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// Writes a registry with `records` and a snapshot of every buffer in `snapshots`.
async function writeRegistry(t, { anchors = [ANCHOR], records, snapshots = [] }) {
  const dir = await tempDir(t);
  await mkdir(join(dir, 'records'));
  await mkdir(join(dir, 'snapshots'));
  await writeFile(join(dir, 'trust-anchors.json'), JSON.stringify(anchors));
  for (const [slug, record] of Object.entries(records)) {
    await writeFile(join(dir, 'records', `${slug}.json`), JSON.stringify(record));
  }
  for (const bytes of snapshots) {
    await writeFile(join(dir, 'snapshots', snapshotName(pin(bytes))), bytes);
  }
  return dir;
}

const OLD = Buffer.from('old');

// Builds the Open Badge fixtures after the given changes. `meta` and `vct` change the
// served schema-meta.json and Type Metadata, and the registry is pinned to the changed
// bytes unless `record` changes it afterwards. Every fixture, every served file and OLD
// have snapshots, unless `snapshots` changes that map (snapshot name → bytes).
async function scenario(
  t,
  { meta, vct, files: changeFiles, record, records, anchors, snapshots: changeSnapshots } = {},
) {
  const files = { ...FILES };
  if (meta) {
    const m = parsed(URLS.meta);
    meta(m);
    files[URLS.meta] = json(m);
  }
  if (vct) {
    const v = parsed(URLS.vct);
    vct(v);
    files[URLS.vct] = json(v);
  }
  changeFiles?.(files);
  const r = registryRecord(files);
  record?.(r);
  const snapshots = new Map(
    [...Object.values(FILES), ...Object.values(files), OLD]
      .filter(Buffer.isBuffer)
      .map((b) => [snapshotName(pin(b)), b]),
  );
  changeSnapshots?.(snapshots);
  const registry = await writeRegistry(t, {
    anchors,
    records: { 'open-badge': r, ...records },
    snapshots: [],
  });
  for (const [name, bytes] of snapshots) {
    await writeFile(join(registry, 'snapshots', name), bytes);
  }
  const warnings = [];
  const { fetch, asked } = server(files);
  return {
    registry,
    fetch,
    asked,
    warnings,
    run: () =>
      build({
        registry,
        fetch,
        warn: (w) => warnings.push(w),
        now: () => new Date('2026-12-06T12:00:00Z'),
      }),
  };
}

// Runs the build, expects it to fail, and returns its errors.
async function failures(s) {
  const error = await s.run().then(
    () => assert.fail('the build succeeded'),
    (e) => e,
  );
  assert.ok(error instanceof BuildError, error.stack);
  return error.errors;
}

const assertOneFailure = (errors, ...patterns) => {
  assert.equal(errors.length, 1, errors.join('\n'));
  for (const p of patterns) assert.match(errors[0], p);
};

const escape = (s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

describe('build', () => {
  it('builds the Open Badge record with superseded v1, v2 and v3', async (t) => {
    const s = await scenario(t);
    const catalogue = await s.run();
    assert.equal(catalogue.generatedAt, '2026-12-06T12:00:00.000Z');
    assert.equal(catalogue.records.length, 1);
    const [record] = catalogue.records;
    assert.equal(record.slug, 'open-badge');
    assert.deepEqual(record.schemaMeta, parsed(URLS.meta));
    assert.deepEqual(record.source, { uri: URLS.meta, integrity: pin(FILES[URLS.meta]) });

    const vct = parsed(URLS.vct);
    assert.deepEqual(record.schemas, [
      {
        formatIdentifier: 'dc+sd-jwt',
        uri: URLS.vct,
        integrity: pin(FILES[URLS.vct]),
        name: vct.name,
        description: vct.description,
        display: vct.display,
      },
    ]);
    assert.deepEqual(record.superseded, [
      { uri: URLS.v1, integrity: pin(FILES[URLS.v1]), version: 'v1', name: 'Open Badge' },
      { uri: URLS.v2, integrity: pin(FILES[URLS.v2]), version: 'v2', name: 'Open Badge' },
      { uri: URLS.v3, integrity: pin(FILES[URLS.v3]), version: 'v3', name: 'Open Badge' },
    ]);
    assert.ok(s.asked.includes(URLS.rulebook));
    assert.equal(record.documentation, URLS.documentation);
    assert.ok(s.asked.includes(URLS.documentation));
    assert.deepEqual(s.warnings, []);
  });

  it('builds a record without documentation, and asks for none', async (t) => {
    const s = await scenario(t, { record: (r) => delete r.documentation });
    const [record] = (await s.run()).records;
    assert.ok(!Object.hasOwn(record, 'documentation'));
    assert.ok(!s.asked.includes(URLS.documentation));
  });

  it('checks the documentation without its fragment', async (t) => {
    const s = await scenario(t, {
      record: (r) => (r.documentation = `${URLS.documentation}#open-badge`),
    });
    const [record] = (await s.run()).records;
    assert.equal(record.documentation, `${URLS.documentation}#open-badge`);
    assert.ok(s.asked.includes(URLS.documentation));
  });

  it('pins the fixtures as registry/records/open-badge.json does', async () => {
    const registered = JSON.parse(
      await readFile(new URL('../registry/records/open-badge.json', import.meta.url)),
    );
    assert.deepEqual(registered, registryRecord(FILES));
  });

  it('keeps only the name, description and display present in the Type Metadata', async (t) => {
    const s = await scenario(t, {
      vct: (v) => {
        delete v.name;
        delete v.description;
      },
    });
    const [schema] = (await s.run()).records[0].schemas;
    assert.deepEqual(Object.keys(schema), ['formatIdentifier', 'uri', 'integrity', 'display']);
  });

  it('orders records by schemaMeta.id and only pins and fetches non-SD-JWT schemas', async (t) => {
    const meta = 'https://types.example.org/mdl/schema-meta.json';
    const schema = 'https://types.example.org/mdl/schema.cddl';
    const other = {
      ...parsed(URLS.meta),
      id: '00000000-0000-4000-8000-000000000000',
      rulebookURI: URLS.rulebook,
      supportedFormats: ['mso_mdoc'],
      schemaURIs: [{ formatIdentifier: 'mso_mdoc', uri: schema }],
    };
    const s = await scenario(t, {
      files: (f) => {
        f[meta] = json(other);
        f[schema] = Buffer.from('not JSON at all');
      },
    });
    const files = { ...FILES, [meta]: json(other), [schema]: Buffer.from('not JSON at all') };
    const r = { ...registryRecord(files, meta), superseded: {} };
    await writeFile(join(s.registry, 'records', 'zz-mdl.json'), JSON.stringify(r));
    const catalogue = await s.run();
    assert.deepEqual(
      catalogue.records.map((x) => [x.slug, x.schemaMeta.id]),
      [
        ['zz-mdl', other.id],
        ['open-badge', ID],
      ],
    );
    assert.deepEqual(catalogue.records[0].schemas, [
      { formatIdentifier: 'mso_mdoc', uri: schema, integrity: pin(files[schema]) },
    ]);
  });

  it('warns on a redirect', async (t) => {
    const s = await scenario(t, {
      files: (f) => {
        const bytes = f[URLS.rulebook];
        f[URLS.rulebook] = () => ({
          status: 200,
          redirected: true,
          url: `${OB}/moved.html`,
          arrayBuffer: async () => bytes,
        });
      },
    });
    await s.run();
    assert.equal(s.warnings.length, 1);
    assert.match(s.warnings[0], escape(URLS.rulebook));
    assert.match(s.warnings[0], /moved\.html/);
  });

  describe('fails', () => {
    it('on a SchemaMeta that spec/schema-meta.schema.json rejects', async (t) => {
      const errors = await failures(await scenario(t, { meta: (m) => (m.bindingType = 'x') }));
      assertOneFailure(errors, /^open-badge: /, escape(URLS.meta), /SchemaMeta/, /bindingType/);
    });

    it('on a schema-meta.json that is not JSON', async (t) => {
      const errors = await failures(
        await scenario(t, { files: (f) => (f[URLS.meta] = Buffer.from('{')) }),
      );
      assertOneFailure(errors, escape(URLS.meta), /not JSON/);
    });

    it('when the SchemaMeta id is not the registered id', async (t) => {
      const other = '11111111-1111-4111-8111-111111111111';
      const errors = await failures(await scenario(t, { record: (r) => (r.id = other) }));
      assertOneFailure(errors, /^open-badge: /, escape(URLS.meta), escape(ID), escape(other));
    });

    it('when two records have the same id', async (t) => {
      const copy = registryRecord(FILES);
      copy.schemas = { 'https://types.example.org/x.json': copy.schemaMeta.integrity };
      const errors = await failures(await scenario(t, { records: { 'open-badge-copy': copy } }));
      assert.ok(
        errors.some((e) => e.includes('open-badge, open-badge-copy') && e.includes(ID)),
        errors.join('\n'),
      );
    });

    it('when two records register the same schema', async (t) => {
      const copy = { ...registryRecord(FILES), id: '22222222-2222-4222-8222-222222222222' };
      const errors = await failures(await scenario(t, { records: { 'open-badge-copy': copy } }));
      assert.ok(
        errors.some((e) => e.includes('open-badge, open-badge-copy') && e.includes(URLS.vct)),
        errors.join('\n'),
      );
    });

    const pinned = {
      'schema-meta.json': (r) => (r.schemaMeta.integrity = pin(OLD)),
      schema: (r) => (r.schemas[URLS.vct] = pin(OLD)),
    };
    const pinnedUrl = { 'schema-meta.json': URLS.meta, schema: URLS.vct };
    for (const [name, change] of Object.entries(pinned)) {
      it(`when a ${name} does not match its pin`, async (t) => {
        const errors = await failures(await scenario(t, { record: change }));
        assertOneFailure(
          errors,
          /^open-badge: /,
          escape(pinnedUrl[name]),
          /does not match its pin/,
          escape(pin(OLD)),
        );
      });
    }

    it("when a current record's published file changed", async (t) => {
      const errors = await failures(
        await scenario(t, {
          files: (f) => (f[URLS.vct] = json({ ...parsed(URLS.vct), name: 'Changed' })),
          record: (r) => (r.schemas[URLS.vct] = pin(FILES[URLS.vct])),
        }),
      );
      assertOneFailure(errors, /^open-badge: /, escape(URLS.vct), /does not match its pin/);
    });

    it('when a pinned file has no snapshot, naming --snapshot', async (t) => {
      const errors = await failures(
        await scenario(t, {
          snapshots: (m) => m.delete(snapshotName(pin(FILES[URLS.v2]))),
        }),
      );
      assertOneFailure(
        errors,
        /^open-badge: /,
        escape(URLS.v2),
        /no snapshot/,
        /--snapshot open-badge/,
      );
    });

    it('when a snapshot does not match its name', async (t) => {
      const errors = await failures(
        await scenario(t, {
          snapshots: (m) => m.set(snapshotName(pin(FILES[URLS.vct])), FILES[URLS.v3]),
        }),
      );
      assertOneFailure(
        errors,
        escape(URLS.vct),
        /does not match its name/,
        escape(pin(FILES[URLS.v3])),
        /--snapshot open-badge/,
      );
    });

    it('when a schema in schemaURIs is not pinned', async (t) => {
      const mdoc = 'https://types.example.org/mdl.cddl';
      const errors = await failures(
        await scenario(t, {
          meta: (m) => {
            m.supportedFormats.push('mso_mdoc');
            m.schemaURIs.push({ formatIdentifier: 'mso_mdoc', uri: mdoc });
          },
          files: (f) => (f[mdoc] = Buffer.from('cddl')),
          record: (r) => delete r.schemas[mdoc],
        }),
      );
      assertOneFailure(errors, escape(mdoc), /not pinned in registry\/records\/open-badge\.json/);
    });

    it('on a registry record without schema pins', async (t) => {
      const errors = await failures(await scenario(t, { record: (r) => (r.schemas = {}) }));
      assertOneFailure(errors, /^open-badge: /, /not a valid registry record/, /schemas/);
    });

    it('when a pinned schema is not in schemaURIs', async (t) => {
      const extra = 'https://types.example.org/extra.json';
      const errors = await failures(
        await scenario(t, { record: (r) => (r.schemas[extra] = r.schemaMeta.integrity) }),
      );
      assertOneFailure(errors, escape(extra), /not in schemaURIs/);
    });

    it('when a supported format has no schemaURIs entry', async (t) => {
      const errors = await failures(
        await scenario(t, { meta: (m) => m.supportedFormats.push('mso_mdoc') }),
      );
      assertOneFailure(errors, escape(URLS.meta), /mso_mdoc with 0 schemaURIs entries/);
    });

    it('when a supported format has two schemaURIs entries', async (t) => {
      const second = 'https://types.example.org/second.json';
      const errors = await failures(
        await scenario(t, {
          meta: (m) => m.schemaURIs.push({ formatIdentifier: 'dc+sd-jwt', uri: second }),
          record: (r) => (r.schemas[second] = pin(FILES[URLS.vct])),
          files: (f) => (f[second] = FILES[URLS.vct]),
        }),
      );
      // The second copy also fails its vct check.
      assert.ok(
        errors.some((e) => e.includes(URLS.meta) && e.includes('dc+sd-jwt with 2 schemaURIs')),
        errors.join('\n'),
      );
    });

    it('when a schemaURIs entry has a format not in supportedFormats', async (t) => {
      const mdoc = 'https://types.example.org/mdl.cddl';
      const errors = await failures(
        await scenario(t, {
          meta: (m) => m.schemaURIs.push({ formatIdentifier: 'mso_mdoc', uri: mdoc }),
          record: (r) => (r.schemas[mdoc] = pin(Buffer.from('cddl'))),
          files: (f) => (f[mdoc] = Buffer.from('cddl')),
        }),
      );
      assertOneFailure(errors, escape(URLS.meta), escape(mdoc), /not in supportedFormats/);
    });

    it("when a VCT's vct is not its URL", async (t) => {
      const errors = await failures(
        await scenario(t, { vct: (v) => (v.vct = `${OB}/credentials/v3/OpenBadgeVCT.json`) }),
      );
      assertOneFailure(errors, /^open-badge: /, escape(URLS.vct), /vct .*v3.* is not the URL/);
    });

    it("when a superseded VCT's vct is not its URL", async (t) => {
      const moved = `${OB}/credentials/old/OpenBadgeVCT`;
      const errors = await failures(
        await scenario(t, {
          files: (f) => (f[moved] = f[URLS.v1]),
          record: (r) => (r.superseded = { [moved]: pin(FILES[URLS.v1]) }),
        }),
      );
      assertOneFailure(errors, escape(moved), /is not the URL it is published at/);
    });

    it('compares vct with the schema URI without its fragment', async (t) => {
      const uri = `${URLS.vct}#sha256-abc`;
      const s = await scenario(t, {
        meta: (m) => (m.schemaURIs[0].uri = uri),
        files: (f) => (f[uri] = f[URLS.vct]),
      });
      assert.equal((await s.run()).records[0].schemas[0].uri, uri);
    });

    it('when no openid_federation authority is a listed trust anchor', async (t) => {
      const errors = await failures(await scenario(t, { anchors: ['https://other.example'] }));
      assertOneFailure(errors, escape(URLS.meta), /openid_federation/, /other\.example/);
    });

    it('when the trusted authorities have no openid_federation entry', async (t) => {
      const errors = await failures(
        await scenario(t, {
          meta: (m) =>
            (m.trustedAuthorities = [{ frameworkType: 'etsi_tl', value: ANCHOR, isLOTE: true }]),
        }),
      );
      assertOneFailure(errors, escape(URLS.meta), /openid_federation/, /found: none/);
    });

    it('when the rulebook does not return 200', async (t) => {
      const errors = await failures(await scenario(t, { files: (f) => delete f[URLS.rulebook] }));
      assertOneFailure(errors, /^open-badge: /, escape(URLS.rulebook), /HTTP 404/);
    });

    it('when the documentation does not return 200', async (t) => {
      const errors = await failures(
        await scenario(t, { files: (f) => delete f[URLS.documentation] }),
      );
      assertOneFailure(errors, /^open-badge: /, escape(URLS.documentation), /HTTP 404/);
    });

    it('when the documentation is not HTTPS', async (t) => {
      const http = URLS.documentation.replace('https:', 'http:');
      const errors = await failures(await scenario(t, { record: (r) => (r.documentation = http) }));
      assertOneFailure(errors, /open-badge\.json/, /documentation/);
    });

    it('when the rulebook is not HTTPS', async (t) => {
      const http = URLS.rulebook.replace('https:', 'http:');
      const errors = await failures(await scenario(t, { meta: (m) => (m.rulebookURI = http) }));
      assertOneFailure(errors, escape(http), /HTTPS/);
    });

    it('when a fetch fails or times out', async (t) => {
      const s = await scenario(t, {
        files: (f) => {
          f[URLS.vct] = () =>
            Promise.reject(Object.assign(new Error('x'), { name: 'TimeoutError' }));
          f[URLS.rulebook] = () => Promise.reject(new TypeError('fetch failed'));
        },
      });
      const errors = await failures(s);
      assert.equal(errors.length, 2, errors.join('\n'));
      assert.ok(errors.some((e) => e.includes(URLS.vct) && /timed out/.test(e)));
      assert.ok(errors.some((e) => e.includes(URLS.rulebook) && /fetch failed/.test(e)));
    });

    it('on a registry record that is not valid', async (t) => {
      const errors = await failures(
        await scenario(t, { record: (r) => (r.schemaMeta.integrity = 'sha384-abc') }),
      );
      assertOneFailure(errors, /^open-badge: /, /open-badge\.json/, /integrity/);
    });

    it('on an empty trust-anchors.json', async (t) => {
      const errors = await failures(await scenario(t, { anchors: [] }));
      assert.ok(errors.some((e) => e.includes('trust-anchors.json')));
    });

    it('reporting every failure at once', async (t) => {
      const errors = await failures(
        await scenario(t, {
          anchors: ['https://other.example'],
          files: (f) => delete f[URLS.rulebook],
          record: (r) => (r.schemas[URLS.vct] = pin(OLD)),
        }),
      );
      assert.equal(errors.length, 3, errors.join('\n'));
    });
  });
});

// Another type, in mso_mdoc so it needs no Type Metadata: its files and registry record.
const IDS = ['aaaaaaaa-0000-4000-8000-000000000000', 'bbbbbbbb-0000-4000-8000-000000000000'];
function otherType(n, change) {
  const meta = `https://types.example.org/t${n}/schema-meta.json`;
  const schema = `https://types.example.org/t${n}/schema.cddl`;
  const rulebook = `https://types.example.org/t${n}/rulebook.html`;
  const schemaMeta = {
    ...parsed(URLS.meta),
    id: IDS[n],
    rulebookURI: rulebook,
    supportedFormats: ['mso_mdoc'],
    schemaURIs: [{ formatIdentifier: 'mso_mdoc', uri: schema }],
  };
  const files = {
    [meta]: json(schemaMeta),
    [schema]: Buffer.from(`cddl ${n}`),
    [rulebook]: Buffer.from('<!doctype html>'),
  };
  const record = {
    id: IDS[n],
    registered: '2026-12-06',
    schemaMeta: { uri: meta, integrity: pin(files[meta]) },
    schemas: { [schema]: pin(files[schema]) },
  };
  change?.(record);
  return { files, record, schema, meta };
}

const succeeded = (s, ...records) =>
  scenario(s.t, {
    ...s,
    files: (f) => {
      for (const r of records) Object.assign(f, r.files);
      s.files?.(f);
    },
    records: Object.fromEntries(records.map((r, i) => [`type-${i}`, r.record])),
  });

const supersede =
  (id, since = '2026-12-03') =>
  (r) =>
    Object.assign(r, { supersededBy: id, since });

describe('versions', () => {
  it('builds a chain with status, supersededBy and since', async (t) => {
    const next = otherType(0);
    const s = await succeeded({ t, record: supersede(IDS[0]) }, next);
    const catalogue = await s.run();
    const [ob, a] = catalogue.records;
    assert.deepEqual(
      [a.registered, a.status, a.supersededBy, a.since],
      ['2026-12-06', 'current', undefined, undefined],
    );
    assert.deepEqual(
      [ob.registered, ob.status, ob.supersededBy, ob.since],
      ['2026-12-06', 'superseded', IDS[0], '2026-12-03'],
    );
    assert.deepEqual(s.warnings, []);
  });

  it("warns and uses the snapshot when a superseded record's files changed or are gone", async (t) => {
    const next = otherType(0);
    const s = await succeeded(
      {
        t,
        record: supersede(IDS[0]),
        files: (f) => {
          delete f[URLS.meta];
          delete f[URLS.rulebook];
          delete f[URLS.documentation];
          f[URLS.vct] = json({ ...parsed(URLS.vct), name: 'Changed' });
        },
      },
      next,
    );
    // The registry still pins the fixtures.
    const r = registryRecord(FILES);
    supersede(IDS[0])(r);
    await writeFile(join(s.registry, 'records', 'open-badge.json'), JSON.stringify(r));
    const catalogue = await s.run();
    const ob = catalogue.records.find((x) => x.slug === 'open-badge');
    assert.deepEqual(ob.schemaMeta, parsed(URLS.meta));
    assert.equal(ob.schemas[0].name, parsed(URLS.vct).name);
    assert.equal(ob.schemas[0].integrity, pin(FILES[URLS.vct]));
    assert.equal(s.warnings.length, 4, s.warnings.join('\n'));
    assert.equal(ob.documentation, URLS.documentation);
    assert.ok(s.warnings.some((w) => w.includes(URLS.documentation) && /HTTP 404/.test(w)));
    for (const url of [URLS.meta, URLS.vct]) {
      assert.ok(
        s.warnings.some((w) => w.includes(url) && w.includes('using the snapshot')),
        s.warnings.join('\n'),
      );
    }
    assert.ok(s.warnings.some((w) => w.includes(URLS.rulebook) && /HTTP 404/.test(w)));
  });

  it('copies the optional version of a superseded URL, and takes a plain pin without one', async (t) => {
    const s = await scenario(t, {
      record: (r) => (r.superseded[URLS.v2] = pin(FILES[URLS.v2])),
    });
    const [record] = (await s.run()).records;
    assert.deepEqual(
      record.superseded.map((x) => x.version),
      ['v1', undefined, 'v3'],
    );
    assert.ok(!('version' in record.superseded[1]));
  });

  it('warns and uses the snapshot when a superseded URL changed or is gone', async (t) => {
    const s = await scenario(t, {
      files: (f) => {
        f[URLS.v1] = json({ ...JSON.parse(FILES[URLS.v1]), name: 'Changed' });
        delete f[URLS.v2];
      },
      record: (r) => Object.assign(r, registryRecord(FILES)),
    });
    const [record] = (await s.run()).records;
    assert.deepEqual(record.superseded, [
      { uri: URLS.v1, integrity: pin(FILES[URLS.v1]), version: 'v1', name: 'Open Badge' },
      { uri: URLS.v2, integrity: pin(FILES[URLS.v2]), version: 'v2', name: 'Open Badge' },
      { uri: URLS.v3, integrity: pin(FILES[URLS.v3]), version: 'v3', name: 'Open Badge' },
    ]);
    assert.equal(s.warnings.length, 2, s.warnings.join('\n'));
    assert.ok(s.warnings.some((w) => w.includes(URLS.v1) && /does not match its pin/.test(w)));
    assert.ok(s.warnings.some((w) => w.includes(URLS.v2) && /HTTP 404/.test(w)));
  });

  describe('fails', () => {
    for (const [name, version] of [
      ['empty', ''],
      ['not a string', 3],
    ]) {
      it(`when the version of a superseded URL is ${name}`, async (t) => {
        const s = await scenario(t, {
          record: (r) => (r.superseded[URLS.v1] = { integrity: pin(FILES[URLS.v1]), version }),
        });
        const errors = await failures(s);
        assertOneFailure(errors, /^open-badge: /, /not a valid registry record/, /version/);
      });
    }

    it('when supersededBy is not a registered record', async (t) => {
      const unknown = 'cccccccc-0000-4000-8000-000000000000';
      const errors = await failures(await scenario(t, { record: supersede(unknown) }));
      assertOneFailure(errors, /^open-badge: /, escape(unknown), /not a registered record/);
    });

    it('when supersededBy is the record itself', async (t) => {
      const errors = await failures(await scenario(t, { record: supersede(ID) }));
      assertOneFailure(errors, /^open-badge: /, escape(ID), /the record itself/);
    });

    it('when supersededBy forms a cycle', async (t) => {
      const errors = await failures(
        await succeeded({ t }, otherType(0, supersede(IDS[1])), otherType(1, supersede(IDS[0]))),
      );
      assertOneFailure(errors, /^type-0, type-1: /, /cycle/);
    });

    it('when a record has two predecessors', async (t) => {
      const errors = await failures(
        await succeeded({ t }, otherType(0, supersede(ID)), otherType(1, supersede(ID))),
      );
      assertOneFailure(errors, /^type-0, type-1: /, /open-badge/, /at most one predecessor/);
    });

    const invalid = {
      'since without supersededBy': (r) => (r.since = '2026-12-03'),
      'supersededBy without since': (r) => (r.supersededBy = IDS[0]),
      'no registered date': (r) => delete r.registered,
      'a registered date that is not a date': (r) => (r.registered = '2026-02-30'),
      'a since that is not a date': (r) => supersede(IDS[0], '3.12.2026')(r),
    };
    for (const [name, change] of Object.entries(invalid)) {
      it(`on ${name}`, async (t) => {
        const errors = await failures(await succeeded({ t, record: change }, otherType(0)));
        assertOneFailure(errors, /^open-badge: /, /not a valid registry record/);
      });
    }

    it("when a superseded URL is another record's schema", async (t) => {
      const next = otherType(0);
      const errors = await failures(
        await succeeded({ t, record: (r) => (r.superseded[next.schema] = pin(OLD)) }, next),
      );
      assert.ok(
        errors.some((e) => e.includes(next.schema) && /more than one record/.test(e)),
        errors.join('\n'),
      );
    });
  });
});

describe('writeSnapshots', () => {
  const snapshotsOf = async (registry) => readdir(join(registry, 'snapshots')).catch(() => []);

  it("writes a snapshot of each of a record's pinned files, and again is a no-op", async (t) => {
    const s = await scenario(t, { snapshots: (m) => m.clear() });
    const written = await writeSnapshots('open-badge', { registry: s.registry, fetch: s.fetch });
    const record = registryRecord(FILES);
    const pins = [record.schemaMeta.integrity, ...Object.values(record.schemas)];
    pins.push(...Object.values(record.superseded).map((v) => v.integrity));
    assert.deepEqual(
      written.map((w) => w.written),
      [true, true, true, true, true],
    );
    assert.deepEqual((await snapshotsOf(s.registry)).sort(), pins.map(snapshotName).sort());
    for (const { uri, path } of written) {
      assert.deepEqual(await readFile(path), FILES[uri]);
    }
    const again = await writeSnapshots('open-badge', { registry: s.registry, fetch: s.fetch });
    assert.deepEqual(
      again.map((w) => w.written),
      [false, false, false, false, false],
    );
    await s.run();
  });

  it('writes nothing if a file does not match its pin', async (t) => {
    const s = await scenario(t, {
      snapshots: (m) => m.clear(),
      record: (r) => (r.superseded[URLS.v3] = pin(OLD)),
    });
    await assert.rejects(
      writeSnapshots('open-badge', { registry: s.registry, fetch: s.fetch }),
      /No snapshots written:[^]*v3[^]*does not match its pin/,
    );
    assert.deepEqual(await snapshotsOf(s.registry), []);
  });

  it('never replaces a snapshot with other content', async (t) => {
    const name = snapshotName(pin(FILES[URLS.vct]));
    const s = await scenario(t, {
      snapshots: (m) => {
        m.clear();
        m.set(name, OLD);
      },
    });
    await assert.rejects(
      writeSnapshots('open-badge', { registry: s.registry, fetch: s.fetch }),
      /exists with other content/,
    );
    assert.deepEqual(await snapshotsOf(s.registry), [name]);
    assert.deepEqual(await readFile(join(s.registry, 'snapshots', name)), OLD);
  });
});

describe('buildCatalogue', () => {
  it('writes the catalogue', async (t) => {
    const s = await scenario(t);
    const out = join(await tempDir(t), 'dist', 'catalogue.json');
    const catalogue = await buildCatalogue({ registry: s.registry, fetch: s.fetch, out });
    assert.deepEqual(JSON.parse(await readFile(out, 'utf8')), catalogue);
  });

  it('writes nothing when the build fails', async (t) => {
    const s = await scenario(t, { files: (f) => delete f[URLS.rulebook] });
    const dir = await tempDir(t);
    const out = join(dir, 'catalogue.json');
    await writeFile(out, 'previous');
    await assert.rejects(buildCatalogue({ registry: s.registry, fetch: s.fetch, out }), BuildError);
    assert.equal(await readFile(out, 'utf8'), 'previous');
    assert.deepEqual(await readdir(dir), ['catalogue.json']);
  });
});

describe('currentPins', () => {
  it("prints a registered record's current hashes", async (t) => {
    const s = await scenario(t, {
      record: (r) => (r.schemaMeta.integrity = pin(Buffer.from('x'))),
    });
    const pins = await currentPins('open-badge', { registry: s.registry, fetch: s.fetch });
    assert.deepEqual(pins, registryRecord(FILES));
  });

  it('keeps registered, supersededBy, since and documentation', async (t) => {
    const s = await scenario(t, {
      record: (r) => Object.assign(r, { registered: '2026-01-02' }, supersede(IDS[0])(r)),
    });
    const pins = await currentPins('open-badge', { registry: s.registry, fetch: s.fetch });
    assert.deepEqual(
      [pins.registered, pins.supersededBy, pins.since, pins.documentation],
      ['2026-01-02', IDS[0], '2026-12-03', URLS.documentation],
    );
  });

  it('pins a new record from its schema-meta.json URL', async (t) => {
    const s = await scenario(t);
    const pins = await currentPins('new-type', {
      uri: URLS.meta,
      registry: s.registry,
      fetch: s.fetch,
      now: () => new Date('2026-12-06T12:00:00Z'),
    });
    const { documentation, ...expected } = registryRecord(FILES);
    assert.ok(documentation);
    assert.deepEqual(pins, { ...expected, superseded: {} });
    assert.equal(pins.registered, '2026-12-06');
  });

  it('names the URL that cannot be fetched', async (t) => {
    const s = await scenario(t, { files: (f) => delete f[URLS.vct] });
    await assert.rejects(
      currentPins('open-badge', { registry: s.registry, fetch: s.fetch }),
      escape(URLS.vct),
    );
  });
});
