// loadCatalogue (src/catalogue.js): reads dist/catalogue.json and validates it again.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';

import { loadCatalogue } from '../src/catalogue.js';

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
