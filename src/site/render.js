// Renders the catalogue's static pages: pure functions from a catalogue to HTML strings.
// No external resources in the output: two stylesheets written next to the pages, the
// neutral catalogue.css and a theme over it (findynet.css). Deleting the theme's file and
// its <link> gives the neutral look back. The type pages and the index have no JavaScript;
// only api.html has, and it loads it from this site (see renderApi).
import { Marked } from 'marked';

import { anchorFor, chainOf, latestOf } from '../catalogue.js';

export const esc = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

// A link to a URL the maintainers published; anything but http(s) is shown as text.
const external = (url, text = url) =>
  /^https?:\/\//i.test(url) ? `<a href="${esc(url)}">${esc(text)}</a>` : esc(text);

const pageName = (record) => `${encodeURIComponent(record.slug)}.html`;
const typeHref = (record, from) => `${from === 'index' ? 'types/' : ''}${pageName(record)}`;
const recordHref = (record) => `/v1/schemas/${encodeURIComponent(record.schemaMeta.id)}`;
const isSuperseded = (record) => record.supersededBy !== undefined;

// The first Type Metadata (display) entry in English, else the first one.
function display(record) {
  for (const schema of record.schemas ?? []) {
    const entries = schema.display ?? [];
    const entry = entries.find((d) => /^en(-|$)/i.test(d.locale ?? '')) ?? entries[0];
    if (entry) return { name: entry.name ?? schema.name, description: entry.description };
  }
  const schema = record.schemas?.[0];
  return { name: schema?.name ?? record.slug, description: schema?.description };
}

export const nameOf = (record) => display(record).name ?? record.slug;
export const statusOf = (record) => (/^0\./.test(record.schemaMeta.version) ? 'Draft' : 'Accepted');

const FOOTER = `Records follow EC TS11 v1.0.1. Each record is also available as a signed
JSON response; see the links on this page.`;

const layout = ({ title, root, body, head = '', scripts = '', footer = FOOTER }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="stylesheet" href="${root}catalogue.css">
<link rel="stylesheet" href="${root}findynet.css">
<link rel="icon" href="${root}logo.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="${root}logo.png">${head}
</head>
<body>
<header class="site"><a href="${root}index.html"><img src="${root}logo.svg" alt="" width="28" height="28">Attestation catalogue</a></header>
<main>
${body}
</main>
<footer>${footer}</footer>${scripts}
</body>
</html>
`;

export function renderIndex(catalogue) {
  const current = catalogue.records.filter((r) => !isSuperseded(r));
  const items = current
    .map((record) => {
      const { description } = display(record);
      return `<li>
<h2><a href="${typeHref(record, 'index')}">${esc(nameOf(record))}</a></h2>
<p class="meta"><span class="status ${statusOf(record).toLowerCase()}">${statusOf(record)}</span> version ${esc(record.schemaMeta.version)}</p>
${description ? `<p>${esc(description)}</p>` : ''}
</li>`;
    })
    .join('\n');
  const body = `<h1>Attestation catalogue</h1>
<p>The attestation types registered in this catalogue, with the schema and rulebook each
type's maintainer publishes. Superseded versions are listed on the page of their type.</p>
<p>For software: <a href="/v1/schemas">the signed API</a>,
<a href="/.well-known/jwks.json">the signing keys (JWKS)</a> and
<a href="/openapi.yml">the API description (OpenAPI)</a>;
<a href="api.html">try the API in your browser</a>.</p>
<p>Maintain an attestation type? <a href="${GUIDE_PAGE}">Register it in this catalogue</a>.</p>
${current.length ? `<ul class="types">\n${items}\n</ul>` : '<p>No attestation types are registered yet.</p>'}
<p class="meta">Built ${esc(catalogue.generatedAt)}.</p>`;
  return layout({ title: 'Attestation catalogue', root: '', body });
}

// The API page: Swagger UI over /openapi.yml, from this site's own copy of the library
// (build.js writes it to vendor/swagger-ui/). The page's script, api.js, points "Try it
// out" at this site's origin and checks the signature of every signed response.
export function renderApi() {
  const head = `
<link rel="stylesheet" href="vendor/swagger-ui/swagger-ui.css">
<style>
main.api { max-width: 72rem; }
main.api h1 { font-size: 1.25rem; margin: 0; }
main.api p { margin: 0.25rem 0 0.5rem; }
/* Swagger UI draws its own colours: keep it light, also when the site is dark. */
#swagger-ui { background: #fff; color: #3b4151; color-scheme: light; border-radius: 0.5rem; }
/* Title and version on one line; the description opens in place (see api.js). */
#swagger-ui details.api-about { padding: 0.5rem 1rem 0; }
#swagger-ui details.api-about > summary { cursor: pointer; }
#swagger-ui details.api-about .api-about-toggle { margin-left: 0.75rem; text-decoration: underline; }
#swagger-ui details.api-about[open] > summary { margin-bottom: 0.5rem; }
/* The servers block, without the band around it. */
#swagger-ui .scheme-container { margin: 0; padding: 0.5rem 1rem; box-shadow: none; }
#swagger-ui .swagger-ui .wrapper { padding: 0 1rem; }
</style>`;
  const body = `<h1>API</h1>
<p class="meta">Try it out sends requests to this site and shows each signed response decoded,
checked against <a href="/.well-known/jwks.json">the signing keys</a>. Description:
<a href="/openapi.yml">OpenAPI document</a>.</p>
<noscript><p>This page needs JavaScript. Without it, see
<a href="/openapi.yml">the OpenAPI document</a>.</p></noscript>
<div id="swagger-ui"></div>`;
  const scripts = `
<script src="vendor/swagger-ui/swagger-ui-bundle.js"></script>
<script type="module" src="api.js"></script>`;
  return layout({ title: 'API - Attestation catalogue', root: '', body, head, scripts }).replace(
    '<main>',
    '<main class="api">',
  );
}

// The maintainers' guide, docs/registering-a-type.md, as a page of the site. Its relative
// links point into the repository, where the Markdown also reads well; on the site they
// point at the repository (`repository`, its web URL) or at what the site serves itself.
export const GUIDE_PAGE = 'register.html';
export const GUIDE_SOURCE = 'docs/registering-a-type.md';
const GUIDE_LINKS = {
  '../spec/schema-meta.schema.json': '/schema-meta.schema.json',
  '../templates/attestation-rulebook.md': 'templates/attestation-rulebook.md',
};

// GitHub's heading ids: lowercase, punctuation dropped, spaces as hyphens.
const headingId = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s/g, '-');

export function renderGuide(markdown, repository) {
  const unknown = [];
  const marked = new Marked({
    walkTokens(token) {
      if (token.type !== 'link' || /^(https?:|#)/i.test(token.href)) return;
      if (token.href === '../') token.href = repository;
      else if (Object.hasOwn(GUIDE_LINKS, token.href)) token.href = GUIDE_LINKS[token.href];
      else unknown.push(token.href);
    },
    renderer: {
      heading({ tokens, depth, text }) {
        return `<h${depth} id="${esc(headingId(text))}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
      },
    },
  });
  const body = marked.parse(markdown);
  if (unknown.length > 0) {
    throw new Error(`${GUIDE_SOURCE}: links the site can't serve: ${unknown.join(', ')}`);
  }
  const title = markdown.match(/^# (.+)$/m)?.[1] ?? 'Registering an attestation type';
  return layout({
    title: `${title} - Attestation catalogue`,
    root: '',
    body: `<p class="crumb"><a href="index.html">All types</a></p>\n${body}`,
    footer: 'Records follow EC TS11 v1.0.1.',
  }).replace('<main>', '<main class="guide">');
}

// The entries of the "Version history": one per schema URI of each record in the chain,
// and one per older URL listed in a record. Each has the HTML id anchorFor(uri).
function historyEntries(catalogue, record, latest) {
  const seen = new Set();
  const entries = [];
  const add = (uri, entry) => {
    const id = anchorFor(uri);
    if (seen.has(id)) return;
    seen.add(id);
    entries.push({ id, uri, ...entry });
  };
  // Newest first: each record, then its own older URLs, newest (last listed) first.
  for (const r of chainOf(catalogue, record.schemaMeta.id).reverse()) {
    for (const s of r.schemaMeta.schemaURIs) {
      add(s.uri, {
        label: `Version ${r.schemaMeta.version} (${s.formatIdentifier})`,
        record: r,
        superseded: isSuperseded(r),
        since: r.since,
        integrity: r.schemas?.find((x) => x.uri === s.uri)?.integrity,
        own: r === record,
      });
    }
    for (const s of [...(r.superseded ?? [])].reverse()) {
      add(s.uri, {
        label: s.version ? `Version ${s.version}` : 'Older version',
        older: true,
        record: r,
        superseded: true,
        integrity: s.integrity,
      });
    }
  }
  return entries.map((e) => ({ ...e, latest }));
}

function renderEntry(e) {
  const latestLink = `<a href="${typeHref(e.latest, 'type')}">${esc(nameOf(e.latest))} ${esc(e.latest.schemaMeta.version)}</a>`;
  const note = e.superseded
    ? `<p class="note">Superseded${e.since ? ` on ${esc(e.since)}` : ''}; the current version is ${latestLink}.</p>`
    : `<p class="note">This is the current version.</p>`;
  const page = e.own ? ' (this page)' : '';
  const record =
    e.own || e.older ? '' : ` <a href="${typeHref(e.record, 'type')}">Page of this version</a>.`;
  return `<li id="${e.id}" class="${e.superseded ? 'old' : 'cur'}">
<strong>${esc(e.label)}</strong>${page}
<div class="uri">${external(e.uri)}</div>
${e.integrity ? `<div class="meta">SHA-256 pin <code>${esc(e.integrity)}</code></div>` : ''}${record}
${note}
</li>`;
}

export function renderType(catalogue, record) {
  const meta = record.schemaMeta;
  const { name, description } = display(record);
  const latest = latestOf(catalogue, meta.id) ?? record;
  const superseded = isSuperseded(record);
  const successor = superseded
    ? catalogue.records.find((r) => r.schemaMeta.id === record.supersededBy)
    : undefined;
  const link = (r) =>
    `<a href="${typeHref(r, 'type')}">${esc(nameOf(r))} ${esc(r.schemaMeta.version)}</a>`;
  const notice = superseded
    ? `<aside class="superseded" role="note"><strong>This version is superseded${record.since ? ` since ${esc(record.since)}` : ''}.</strong>
${successor ? `Its successor is ${link(successor)}. ` : ''}${
        !successor || successor !== latest ? `The latest version is ${link(latest)}.` : ''
      }</aside>`
    : '';
  const schemas = meta.schemaURIs.map((s) => {
    const pin = record.schemas?.find((x) => x.uri === s.uri)?.integrity;
    return `<code>${esc(s.formatIdentifier)}</code> ${external(s.uri)}${
      pin ? `<br><span class="meta">SHA-256 pin <code>${esc(pin)}</code></span>` : ''
    }`;
  });
  const authorities = meta.trustedAuthorities.map(
    (a) => `<code>${esc(a.frameworkType)}</code> ${external(a.value)}`,
  );
  const row = (term, def) => `<dt>${term}</dt>\n<dd>${def}</dd>`;
  // A list only when there is more than one item.
  const items = (list) =>
    list.length === 1 ? list[0] : `<ul>\n${list.map((i) => `<li>${i}</li>`).join('\n')}\n</ul>`;
  const entries = historyEntries(catalogue, record, latest);
  const body = `<p class="crumb"><a href="../index.html">All types</a></p>
${notice}
<h1>${esc(name)}</h1>
<p class="meta"><span class="status ${statusOf(record).toLowerCase()}">${statusOf(record)}</span> version ${esc(meta.version)}</p>
${description ? `<p>${esc(description)}</p>` : ''}
<dl>
${row('SchemaMeta version', esc(meta.version))}
${row('SchemaMeta id', `<code>${esc(meta.id)}</code>`)}
${row('Rulebook', meta.rulebookURI ? external(meta.rulebookURI) : 'None')}
${record.documentation ? row('Documentation', external(record.documentation)) : ''}
${row('Formats', meta.supportedFormats.map((f) => `<code>${esc(f)}</code>`).join(', '))}
${row('Level of security', `<code>${esc(meta.attestationLoS)}</code>`)}
${row('Binding type', `<code>${esc(meta.bindingType)}</code>`)}
${row('Trust framework', items(authorities))}
${row('VCT (schema)', items(schemas))}
${row('Signed record', `<a href="${recordHref(record)}">${esc(recordHref(record))}</a>`)}
</dl>
<section class="history">
<input type="checkbox" id="history-toggle" class="toggle">
<label for="history-toggle"><h2>Version history</h2></label>
<ol class="entries">
${entries.map(renderEntry).join('\n')}
</ol>
</section>`;
  return layout({
    title: `${name} ${meta.version} - Attestation catalogue`,
    root: '../',
    body,
  });
}
