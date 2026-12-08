// src/site: the static pages built from a fixture catalogue (test/fixtures/site/).
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';

import { anchorFor, loadCatalogue } from '../src/catalogue.js';
import { buildSite } from '../src/site/build.js';

const fixture = fileURLPath('./fixtures/site/catalogue.json');
function fileURLPath(p) {
  return new URL(p, import.meta.url).pathname;
}

const V1 = 'diploma-v1';
const V2 = 'diploma-v2';
const CUR = 'diploma';
const OLD_URL = 'https://types.example.org/diploma/0/vct';
const OLD_URL_IN_CURRENT = 'https://types.example.org/diploma/old/vct';

let catalogue;
let dir;
const pages = {};

before(async (t) => {
  dir = await mkdtemp(join(tmpdir(), 'site-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  catalogue = await loadCatalogue(fixture);
  await buildSite(catalogue, dir);
  pages.index = await readFile(join(dir, 'index.html'), 'utf8');
  for (const r of catalogue.records) {
    pages[r.slug] = await readFile(join(dir, 'types', `${r.slug}.html`), 'utf8');
  }
});

const hrefs = (html) => [...html.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1]);
const ids = (html) => [...html.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);
const exists = (p) =>
  access(p).then(
    () => true,
    () => false,
  );

describe('site', () => {
  it('writes the index, a page per record, one stylesheet and the logo', async () => {
    assert.deepEqual((await readdir(dir)).sort(), [
      'catalogue.css',
      'index.html',
      'logo.png',
      'logo.svg',
      'types',
    ]);
    const png = await readFile(join(dir, 'logo.png'));
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.equal(png.readUInt32BE(16), 512); // width, from the IHDR chunk
    assert.match(await readFile(join(dir, 'logo.svg'), 'utf8'), /^<svg [^>]*viewBox="0 0 64 64"/);
    assert.deepEqual(
      (await readdir(join(dir, 'types'))).sort(),
      catalogue.records.map((r) => `${r.slug}.html`).sort(),
    );
  });

  it('lists current records only on the index, with the API links', () => {
    const links = hrefs(pages.index);
    assert.ok(links.includes('types/diploma.html'));
    assert.ok(links.includes('types/tricky.html'));
    assert.ok(!links.some((l) => l.includes(V1) || l.includes(V2)));
    assert.ok(links.includes('/.well-known/jwks.json'));
    assert.ok(links.includes('/openapi.yml'));
  });

  it('has no scripts and no external resources', () => {
    for (const html of Object.values(pages)) {
      assert.ok(!/<script|<iframe|<(link|img)[^>]+(href|src)="https?:/i.test(html));
      assert.ok(/<link rel="stylesheet" href="(\.\.\/)?catalogue\.css">/.test(html));
      assert.ok(/<link rel="icon" href="(\.\.\/)?logo\.svg" type="image\/svg\+xml">/.test(html));
      assert.ok(/<img src="(\.\.\/)?logo\.svg" alt=""/.test(html));
    }
  });

  it('points every link at something that exists', async () => {
    const recordIds = new Set(catalogue.records.map((r) => r.schemaMeta.id));
    const rootPaths = new Set(['/.well-known/jwks.json', '/openapi.yml', '/v1/schemas']);
    for (const [name, html] of Object.entries(pages)) {
      const base = name === 'index' ? dir : join(dir, 'types');
      const all = ids(html);
      assert.equal(new Set(all).size, all.length, `${name}: duplicate ids`);
      for (const href of hrefs(html)) {
        if (/^https?:\/\//.test(href)) continue;
        if (href.startsWith('/v1/schemas/')) {
          assert.ok(recordIds.has(href.slice('/v1/schemas/'.length)), `${name}: ${href}`);
        } else if (href.startsWith('/')) {
          assert.ok(rootPaths.has(href), `${name}: ${href}`);
        } else {
          const [file, fragment] = href.split('#');
          assert.ok(await exists(join(base, file)), `${name}: ${href} does not exist`);
          if (fragment) {
            const target = await readFile(join(base, file), 'utf8');
            assert.ok(ids(target).includes(fragment), `${name}: ${href} has no anchor`);
          }
        }
      }
    }
  });

  it('shows what a type is', () => {
    const html = pages[CUR];
    assert.match(html, /<h1>Diploma<\/h1>/);
    assert.match(html, /A degree certificate\./);
    assert.ok(!html.includes('Tutkinto'), 'English display preferred');
    assert.match(html, /status accepted">Accepted</);
    assert.match(html, /33333333-3333-4333-8333-333333333333/);
    assert.match(html, /rulebook-open-badge\.html/);
    assert.match(html, /iso_18045_basic/);
    assert.match(html, /<dt>Binding type<\/dt>\s*<dd><code>none<\/code>/);
    assert.match(html, /openid_federation<\/code> <a href="https:\/\/findy\.trustregistry\.eu"/);
    assert.match(html, /vct\.json">https:\/\/types\.example\.org\/diploma\/3\/vct\.json<\/a>/);
    assert.match(html, /SHA-256 pin <code>sha256-[^<]+<\/code>/);
    const id = catalogue.records.find((r) => r.slug === CUR).schemaMeta.id;
    assert.ok(hrefs(html).includes(`/v1/schemas/${id}`));
  });

  it('uses the first display entry if none is English, and calls version 0 a draft', () => {
    assert.match(pages.tricky, /status draft">Draft</);
    assert.match(pages.tricky, /Ensimmäinen/);
  });

  it('escapes HTML special characters in names and descriptions', () => {
    for (const html of [pages.tricky, pages.index]) {
      assert.ok(!html.includes('<script'));
      assert.ok(!html.includes('<b>'));
      assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Tricky&quot;'));
    }
    assert.ok(pages.tricky.includes('Ensimmäinen &lt;b&gt;kuvaus&lt;/b&gt; &amp; muuta'));
  });

  it('opens a superseded record with a note linking to successor and latest', () => {
    const v1 = pages[V1];
    const note = v1.slice(v1.indexOf('<aside'), v1.indexOf('</aside>'));
    assert.match(note, /superseded since 2026-03-01/);
    assert.ok(note.includes('href="diploma-v2.html"'));
    assert.ok(note.includes('href="diploma.html"'));
    const v2 = pages[V2];
    assert.ok(
      v2.slice(v2.indexOf('<aside'), v2.indexOf('</aside>')).includes('href="diploma.html"'),
    );
    assert.ok(!pages[CUR].includes('<aside'));
  });

  it('puts the whole chain and the older URLs in a collapsed Version history', () => {
    for (const slug of [V1, V2, CUR]) {
      const html = pages[slug];
      assert.match(html, /<h2>Version history<\/h2>/);
      assert.ok(!/id="history-toggle"[^>]*checked/.test(html), 'collapsed by default');
      assert.ok(!html.includes('<details'));
      for (const r of catalogue.records.filter((x) => x.slug.startsWith('diploma'))) {
        for (const s of r.schemaMeta.schemaURIs) {
          assert.ok(html.includes(`<li id="${anchorFor(s.uri)}"`), `${slug}: ${s.uri}`);
        }
      }
      assert.ok(html.includes(`id="${anchorFor(OLD_URL)}"`));
      assert.ok(html.includes(`id="${anchorFor(OLD_URL_IN_CURRENT)}"`));
    }
    assert.ok(!pages.tricky.includes(anchorFor(OLD_URL)));
  });

  it('lists the history newest first, each record followed by its own older URLs', () => {
    const order = [...pages[V1].matchAll(/<li id="(uri-[0-9a-f]+)"/g)].map((m) => m[1]);
    assert.deepEqual(order, [
      anchorFor('https://types.example.org/diploma/3/vct.json'),
      anchorFor(OLD_URL_IN_CURRENT),
      anchorFor('https://types.example.org/diploma/2/vct.json'),
      anchorFor('https://types.example.org/diploma/1/vct.json'),
      anchorFor(OLD_URL),
    ]);
  });

  it('labels an older URL with its version, or as an older version without one', () => {
    const label = (uri) => {
      const start = pages[CUR].indexOf(`<li id="${anchorFor(uri)}"`);
      return pages[CUR].slice(start).match(/<strong>([^<]*)<\/strong>/)[1];
    };
    assert.equal(label(OLD_URL), 'Version v0');
    assert.equal(label(OLD_URL_IN_CURRENT), 'Older version');
    assert.equal(
      label('https://types.example.org/diploma/2/vct.json'),
      'Version 1.0.0 (dc+sd-jwt)',
    );
  });

  it('notes on an anchored entry that it is superseded and links to the current version', () => {
    const entry = (html, uri) => {
      const start = html.indexOf(`<li id="${anchorFor(uri)}"`);
      return html.slice(start, html.indexOf('</li>', start));
    };
    for (const uri of [
      OLD_URL,
      OLD_URL_IN_CURRENT,
      'https://types.example.org/diploma/1/vct.json',
    ]) {
      const e = entry(pages[CUR], uri);
      assert.match(
        e,
        /Superseded[^<]*; the current version is <a href="diploma\.html">Diploma 1\.1\.0<\/a>/,
      );
    }
    assert.match(
      entry(pages[CUR], 'https://types.example.org/diploma/3/vct.json'),
      /This is the current version/,
    );
  });

  it('shows entries and their notes with CSS only, for an anchor', async () => {
    const css = await readFile(join(dir, 'catalogue.css'), 'utf8');
    assert.match(css, /\.history:has\(:target\) \.entries/);
    assert.match(css, /\.entries li:target \.note/);
  });
});
