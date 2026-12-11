// src/site: the static pages built from a fixture catalogue (test/fixtures/site/).
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';

import { anchorFor, loadCatalogue } from '../src/catalogue.js';
import { buildSite } from '../src/site/build.js';
import { renderGuide, renderType } from '../src/site/render.js';
import { repositoryUrl } from '../src/site/build.js';
import { collapsedInfo, decodeAndVerify, describeResult, localSpec } from '../src/site/api.js';
import { loadSigner } from '../src/signing.js';
import { exportJWK, generateKeyPair } from 'jose';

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
  pages.api = await readFile(join(dir, 'api.html'), 'utf8');
  pages.register = await readFile(join(dir, 'register.html'), 'utf8');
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
  it('writes the index, a page per record, the stylesheets and the logo', async () => {
    assert.deepEqual((await readdir(dir)).sort(), [
      'api.html',
      'api.js',
      'catalogue.css',
      'findynet.css',
      'index.html',
      'logo.png',
      'logo.svg',
      'register.html',
      'templates',
      'types',
      'vendor',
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
    assert.ok(links.includes('api.html'));
    assert.ok(links.includes('register.html'));
  });

  it('has no scripts and no external resources', () => {
    for (const [name, html] of Object.entries(pages)) {
      if (name === 'api') continue; // see 'the API page'
      assert.ok(!/<script|<iframe|<(link|img)[^>]+(href|src)="https?:/i.test(html));
      assert.deepEqual(
        [...html.matchAll(/<link rel="stylesheet" href="([^"]*)">/g)].map((m) => m[1]),
        html === pages.index || html === pages.register
          ? ['catalogue.css', 'findynet.css']
          : ['../catalogue.css', '../findynet.css'],
        'the theme after the neutral stylesheet',
      );
      assert.ok(/<link rel="icon" href="(\.\.\/)?logo\.svg" type="image\/svg\+xml">/.test(html));
      assert.ok(/<img src="(\.\.\/)?logo\.svg" alt=""/.test(html));
    }
  });

  it('points every link at something that exists', async () => {
    const recordIds = new Set(catalogue.records.map((r) => r.schemaMeta.id));
    const rootPaths = new Set([
      '/.well-known/jwks.json',
      '/openapi.yml',
      '/schema-meta.schema.json',
      '/v1/schemas',
    ]);
    for (const [name, html] of Object.entries(pages)) {
      const base = ['index', 'api', 'register'].includes(name) ? dir : join(dir, 'types');
      const all = ids(html);
      assert.equal(new Set(all).size, all.length, `${name}: duplicate ids`);
      for (const href of hrefs(html)) {
        if (/^https?:\/\//.test(href)) continue;
        if (href.startsWith('/v1/schemas/')) {
          assert.ok(recordIds.has(href.slice('/v1/schemas/'.length)), `${name}: ${href}`);
        } else if (href.startsWith('/')) {
          assert.ok(rootPaths.has(href), `${name}: ${href}`);
        } else if (href.startsWith('#')) {
          assert.ok(all.includes(href.slice(1)), `${name}: ${href} has no anchor`);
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

  it("links the maintainer's documentation only when the record has it", () => {
    const record = catalogue.records.find((r) => r.slug === CUR);
    assert.ok(!pages[CUR].includes('<dt>Documentation</dt>'));
    const html = renderType(catalogue, {
      ...record,
      documentation: 'https://types.example.org/#d',
    });
    assert.match(
      html,
      /<dt>Rulebook<\/dt>\s*<dd>.*<\/dd>\s*<dt>Documentation<\/dt>\s*<dd><a href="https:\/\/types\.example\.org\/#d">/,
    );
  });

  it('lists a field only when it has more than one item', () => {
    const dd = (html, term) =>
      html.match(new RegExp(`<dt>${term}</dt>\\s*<dd>([\\s\\S]*?)</dd>`))[1];
    assert.match(dd(pages[CUR], 'Trust framework'), /^<code>openid_federation<\/code> <a /);
    assert.ok(!dd(pages[CUR], 'VCT \\(schema\\)').includes('<ul>'));
    const record = catalogue.records.find((r) => r.slug === CUR);
    const two = {
      ...record,
      schemaMeta: {
        ...record.schemaMeta,
        trustedAuthorities: [
          ...record.schemaMeta.trustedAuthorities,
          { frameworkType: 'etsi_tl', value: 'https://tl.example.org/' },
        ],
      },
    };
    const list = dd(renderType(catalogue, two), 'Trust framework');
    assert.equal([...list.matchAll(/<li>/g)].length, 2);
    assert.match(list, /^<ul>/);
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

  it('ships the theme as one self-contained file that names its source and version', async () => {
    const css = await readFile(join(dir, 'findynet.css'), 'utf8');
    const first = css.match(/\/\*[\s\S]*?\*\//)[0];
    assert.ok(css.startsWith(first), 'starts with its comment');
    assert.match(first, /attestation-catalog src\/site\/findynet\.css/);
    assert.match(first, /\b\d+\.\d+\b/, 'a version x.y');
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/@import|url\(/.test(code), 'no @import or url(): no external resources');
    // Primer pages are light only: no .markdown-body rule follows the colour scheme.
    for (const media of code.matchAll(/@media[^{]*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)) {
      assert.ok(!media[1].includes('.markdown-body'), media[0]);
    }
  });

  it('keeps text and links at 4.5:1 contrast or more, light and dark', async () => {
    const vars = (css, dark) => {
      const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
      const darkBlock = /@media \(prefers-color-scheme: dark\) \{\s*:root \{([^}]*)\}\s*\}/;
      const blocks = [...code.replace(darkBlock, '').matchAll(/:root \{([^}]*)\}/g)].map(
        (m) => m[1],
      );
      if (dark) blocks.push(code.match(darkBlock)[1]);
      return Object.fromEntries(
        blocks.flatMap((b) =>
          [...b.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
        ),
      );
    };
    const neutral = await readFile(join(dir, 'catalogue.css'), 'utf8');
    const theme = await readFile(join(dir, 'findynet.css'), 'utf8');
    const hex = (all, value) => {
      const ref = value.match(/^var\((--[\w-]+)\)$/);
      if (ref) return hex(all, all[ref[1]]);
      assert.match(value, /^#([0-9a-f]{3}){1,2}$/i, value);
      const h = value.length === 4 ? value.replace(/\w/g, (c) => c + c) : value;
      return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    };
    const luminance = (rgb) => {
      const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a, b) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const check = (all, label, pairs) => {
      for (const [fg, bg] of pairs) {
        const r = ratio(hex(all, fg), hex(all, bg));
        assert.ok(r >= 4.5, `${label}: ${fg} on ${bg} is ${r.toFixed(2)}:1`);
      }
    };
    // The catalogue: its text colours on every background they appear on.
    const texts = ['var(--fg)', 'var(--muted)', 'var(--link)', 'var(--heading)'];
    const backgrounds = ['var(--bg)', 'var(--accent)', 'var(--band)', 'var(--warn-bg)'];
    for (const dark of [false, true]) {
      const all = { ...vars(neutral, dark), ...vars(theme, dark) };
      check(
        all,
        dark ? 'dark' : 'light',
        texts.flatMap((t) => backgrounds.map((b) => [t, b])),
      );
    }
    // Primer pages: the constant colours on the theme's white, zebra rows and header cells.
    const all = vars(theme, false);
    check(all, 'primer', [
      ...['var(--fn-blue)', 'var(--fn-indigo)', 'var(--fn-ink)'].flatMap((t) =>
        ['#fff', '#f6f8fa', 'var(--fn-tint)'].map((b) => [t, b]),
      ),
    ]);
  });
});

describe('the API page', () => {
  it('loads scripts and styles only from its own site', async () => {
    const html = pages.api;
    const refs = [
      ...html.matchAll(/<(?:script|link|img|iframe)\b[^>]*?(?:src|href)="([^"]*)"/g),
    ].map((m) => m[1]);
    assert.ok(refs.length >= 6, refs.join(' '));
    for (const ref of refs) {
      assert.ok(!/^([a-z][a-z0-9+.-]*:)?\/\//i.test(ref), `${ref} is not on this site`);
      assert.ok(!ref.startsWith('/'), `${ref} should be relative to the page`);
      assert.ok(await exists(join(dir, ref)), `${ref} was not written`);
    }
    assert.ok(refs.includes('vendor/swagger-ui/swagger-ui-bundle.js'));
    assert.ok(refs.includes('vendor/swagger-ui/swagger-ui.css'));
    assert.ok(refs.includes('api.js'));
    assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'no inline script');
    assert.ok(!/@import|url\(\s*["']?(https?:)?\/\//i.test(html), 'no external CSS');
  });

  it('ships Swagger UI with its licence and notice, and nothing it does not need', async () => {
    const vendor = join(dir, 'vendor', 'swagger-ui');
    assert.deepEqual((await readdir(vendor)).sort(), [
      'LICENSE',
      'NOTICE',
      'swagger-ui-bundle.js',
      'swagger-ui.css',
    ]);
    assert.match(await readFile(join(vendor, 'LICENSE'), 'utf8'), /Apache License/);
  });

  it('never lets Swagger UI call another site', async () => {
    const script = await readFile(new URL('../src/site/api.js', import.meta.url), 'utf8');
    assert.match(script, /validatorUrl: null/);
    assert.ok(!/https?:\/\//.test(script.replace(/\/\/.*$/gm, '')), 'no absolute URL in api.js');
    const css = await readFile(join(dir, 'vendor', 'swagger-ui', 'swagger-ui.css'), 'utf8');
    assert.ok(!/url\(\s*["']?(https?:)?\/\//i.test(css));
  });
});

describe('decodeAndVerify', () => {
  let signer;
  let jws;
  const payload = { iss: 'https://catalog.example', iat: 1765000000, data: [{ id: 'é' }] };
  const swap = (token, index, value) => {
    const parts = token.split('.');
    parts[index] = Buffer.from(JSON.stringify(value)).toString('base64url');
    return parts.join('.');
  };
  before(async () => {
    const { privateKey } = await generateKeyPair('ES256', { extractable: true });
    signer = await loadSigner({ key: await exportJWK(privateKey) });
    jws = await signer.sign(payload);
  });

  it('accepts a JWS signed with the key, from a JWKS or a function returning one', async () => {
    const result = await decodeAndVerify(jws, signer.jwks);
    assert.equal(result.verified, true, result.reason);
    assert.deepEqual(result.payload, payload);
    assert.deepEqual(result.header, { alg: 'ES256', typ: 'JWT', kid: signer.kid });
    assert.equal(result.jws, jws);
    assert.equal((await decodeAndVerify(` ${jws}\n`, async () => signer.jwks)).verified, true);
  });

  it('rejects a tampered payload but still shows it', async () => {
    const forged = swap(jws, 1, { ...payload, data: [] });
    const result = await decodeAndVerify(forged, signer.jwks);
    assert.equal(result.verified, false);
    assert.match(result.reason, /signature does not match/);
    assert.deepEqual(result.payload.data, []);
  });

  it('rejects an unknown kid', async () => {
    const { privateKey } = await generateKeyPair('ES256', { extractable: true });
    const other = await loadSigner({ key: await exportJWK(privateKey) });
    const result = await decodeAndVerify(await other.sign(payload), signer.jwks);
    assert.equal(result.verified, false);
    assert.match(result.reason, /no key with kid/);
    // The same kid but another key: the signature is what fails.
    const spoofed = swap(await other.sign(payload), 0, { alg: 'ES256', kid: signer.kid });
    assert.match((await decodeAndVerify(spoofed, signer.jwks)).reason, /does not match/);
  });

  it('rejects other algorithms, a missing kid, a bad JWS and an unreachable JWKS', async () => {
    const header = (h) => swap(jws, 0, h);
    assert.match(
      (await decodeAndVerify(header({ alg: 'none', kid: signer.kid }), signer.jwks)).reason,
      /alg/,
    );
    assert.match((await decodeAndVerify(header({ alg: 'ES256' }), signer.jwks)).reason, /no kid/);
    for (const bad of ['', 'a.b', 'a.b.c.d', 'a!.b.c', 'e30.e30', 'bm90IGpzb24.e30.c2ln']) {
      const result = await decodeAndVerify(bad, signer.jwks);
      assert.equal(result.verified, false, bad);
      assert.ok(result.reason, bad);
    }
    const down = await decodeAndVerify(jws, async () => {
      throw new Error('HTTP 503');
    });
    assert.match(down.reason, /could not get the signing keys \(HTTP 503\)/);
    assert.equal((await decodeAndVerify(jws, {})).verified, false);
  });

  it('describes the outcome for the response body', async () => {
    const ok = describeResult(await decodeAndVerify(jws, signer.jwks));
    assert.match(ok, /Signature verified \(ES256, kid /);
    assert.ok(ok.includes(jws) && ok.includes('"iss": "https://catalog.example"'));
    const bad = describeResult(await decodeAndVerify(swap(jws, 1, {}), signer.jwks));
    assert.match(bad, /Not verified \(the signature does not match the content\)/);
    assert.match(
      describeResult(await decodeAndVerify('x', signer.jwks)),
      /Not verified \(not a compact JWS/,
    );
  });
});

describe('localSpec', () => {
  it('points the servers at the page origin, keeping the path of path-level servers', () => {
    const spec = {
      openapi: '3.1.0',
      servers: [{ url: 'https://test.catalog.findy.fi/v1' }],
      paths: {
        '/schemas': { get: {} },
        '/jwks': {
          servers: [{ url: 'https://test.catalog.findy.fi' }],
          get: { servers: [{ url: 'https://test.catalog.findy.fi/x/' }] },
        },
      },
    };
    const local = localSpec(spec, 'http://localhost:2291');
    assert.equal(local.servers.length, 1);
    assert.equal(local.servers[0].url, 'http://localhost:2291/v1');
    assert.equal(local.paths['/jwks'].servers[0].url, 'http://localhost:2291');
    assert.equal(local.paths['/jwks'].get.servers[0].url, 'http://localhost:2291/x');
    assert.equal(spec.servers[0].url, 'https://test.catalog.findy.fi/v1', 'input unchanged');
  });
});

describe('the API page, folded', () => {
  it('wraps the info section in a details with the title and version in its summary', () => {
    const calls = [];
    const system = { React: { createElement: (...args) => (calls.push(args), args) } };
    const { wrapComponents } = collapsedInfo();
    const Original = () => null;
    const Wrapped = wrapComponents.InfoContainer(Original, system);
    const info = new Map([
      ['title', 'Catalogue API'],
      ['version', '1.0.0'],
    ]);
    const props = { specSelectors: { info: () => info } };
    const [tag, attrs, summary, original] = Wrapped(props);
    assert.equal(tag, 'details');
    assert.equal(attrs.open, undefined, 'closed by default');
    assert.equal(summary[0], 'summary');
    assert.deepEqual(summary.slice(2, 4)[0], ['strong', null, 'Catalogue API']);
    assert.equal(summary[3], ' 1.0.0');
    assert.deepEqual(summary[4].slice(2), ['About this API']);
    assert.deepEqual(original, [Original, props]);
  });

  it('is installed in the page script', async () => {
    const script = await readFile(new URL('../src/site/api.js', import.meta.url), 'utf8');
    assert.match(script, /plugins: \[collapsedInfo\]/);
  });
});

describe("the maintainers' guide", () => {
  it('renders docs/registering-a-type.md with ids on its headings', () => {
    const html = pages.register;
    assert.match(
      html,
      /<h1 id="registering-an-attestation-type">Registering an attestation type<\/h1>/,
    );
    assert.match(html, /<title>Registering an attestation type - Attestation catalogue<\/title>/);
    assert.match(html, /<main class="guide">/);
    assert.ok(ids(html).includes('updating-a-type'));
    assert.match(
      html,
      /<footer>Records follow EC TS11 v1\.0\.1\.<\/footer>/,
      'no signed records here',
    );
    assert.match(pages.index, /<footer>[^<]*see the links on this page\.<\/footer>/);
  });

  it("links the repository, the SchemaMeta schema and the site's copy of the template", async () => {
    const links = hrefs(pages.register);
    assert.ok(links.includes('https://github.com/FindyFi/attestation-catalog'));
    assert.ok(links.includes('/schema-meta.schema.json'));
    assert.ok(links.includes('templates/attestation-rulebook.md'));
    assert.ok(!links.some((l) => l.startsWith('../')));
    assert.deepEqual(
      await readFile(join(dir, 'templates', 'attestation-rulebook.md')),
      await readFile(new URL('../templates/attestation-rulebook.md', import.meta.url)),
    );
  });

  it("refuses a relative link the site can't serve", () => {
    assert.throws(
      () => renderGuide('# Guide\n\n[a record](../registry/records/x.json)\n', 'https://x.example'),
      /links the site can't serve: \.\.\/registry\/records\/x\.json/,
    );
  });

  it('finds the web address of a package.json repository', () => {
    for (const [repository, url] of [
      ['github:org/repo', 'https://github.com/org/repo'],
      ['org/repo', 'https://github.com/org/repo'],
      ['gitlab:org/repo', 'https://gitlab.com/org/repo'],
      [
        { type: 'git', url: 'git+https://git.example.org/org/repo.git' },
        'https://git.example.org/org/repo',
      ],
      ['git@git.example.org:org/repo.git', 'https://git.example.org/org/repo'],
      ['git+ssh://git@git.example.org/org/repo.git', 'https://git.example.org/org/repo'],
    ]) {
      assert.equal(repositoryUrl(repository), url, JSON.stringify(repository));
    }
    assert.throws(() => repositoryUrl(undefined), /no repository/);
    assert.throws(() => repositoryUrl('file:../repo'), /no web address/);
  });
});
