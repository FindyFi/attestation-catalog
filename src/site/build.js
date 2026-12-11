// npm run build:site: writes the human-readable catalogue to dist/site/ from
// dist/catalogue.json: index.html, types/<slug>.html, the stylesheets (the neutral
// catalogue.css and findynet.css, a theme layered over it) and the logo (logo.svg, and
// logo.png rendered from it for clients without SVG). api.html is the API page: Swagger UI
// (the files it needs from swagger-ui-dist, with the package's LICENSE and NOTICE, in
// vendor/swagger-ui/) and its script, api.js. register.html is the maintainers' guide,
// rendered from docs/registering-a-type.md, with the rulebook template it offers in
// templates/.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { loadCatalogue } from '../catalogue.js';
import {
  GUIDE_PAGE,
  GUIDE_SOURCE,
  renderApi,
  renderGuide,
  renderIndex,
  renderType,
} from './render.js';

const ASSETS = ['catalogue.css', 'findynet.css', 'logo.svg', 'logo.png', 'api.js'];
const SWAGGER_UI = ['swagger-ui-bundle.js', 'swagger-ui.css', 'LICENSE', 'NOTICE'];
const ROOT = new URL('../../', import.meta.url);
const TEMPLATE = 'templates/attestation-rulebook.md';

// The web address of a package.json `repository`: a URL, git@host:path, or npm's
// shorthand (github:, gitlab:, bitbucket: or a bare owner/repo, which is GitHub).
export function repositoryUrl(repository) {
  const spec = typeof repository === 'string' ? repository : repository?.url;
  if (typeof spec !== 'string') throw new Error('package.json has no repository');
  const hosts = { github: 'github.com', gitlab: 'gitlab.com', bitbucket: 'bitbucket.org' };
  const short = spec.match(/^(?:(github|gitlab|bitbucket):)?([\w.-]+\/[\w.-]+)$/);
  if (short) return `https://${hosts[short[1] ?? 'github']}/${short[2]}`;
  const ssh = spec.match(/^git@([^:]+):(.+)$/);
  const url = (ssh ? `https://${ssh[1]}/${ssh[2]}` : spec)
    .replace(/^git\+/, '')
    .replace(/^(ssh|git):\/\/(git@)?/, 'https://')
    .replace(/\.git$/, '');
  if (!/^https:\/\//.test(url)) throw new Error(`package.json repository ${spec}: no web address`);
  return url;
}

export async function buildSite(catalogue, outDir = 'dist/site') {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(join(outDir, 'types'), { recursive: true });
  await writeFile(join(outDir, 'index.html'), renderIndex(catalogue));
  for (const file of ASSETS) {
    await writeFile(join(outDir, file), await readFile(new URL(`./${file}`, import.meta.url)));
  }
  await writeFile(join(outDir, 'api.html'), renderApi());
  const pkg = JSON.parse(await readFile(new URL('package.json', ROOT), 'utf8'));
  const guide = await readFile(new URL(GUIDE_SOURCE, ROOT), 'utf8');
  await writeFile(join(outDir, GUIDE_PAGE), renderGuide(guide, repositoryUrl(pkg.repository)));
  await mkdir(join(outDir, 'templates'), { recursive: true });
  await writeFile(join(outDir, TEMPLATE), await readFile(new URL(TEMPLATE, ROOT)));
  const swagger = dirname(createRequire(import.meta.url).resolve('swagger-ui-dist/package.json'));
  await mkdir(join(outDir, 'vendor', 'swagger-ui'), { recursive: true });
  for (const file of SWAGGER_UI) {
    await writeFile(
      join(outDir, 'vendor', 'swagger-ui', file),
      await readFile(join(swagger, file)),
    );
  }
  for (const record of catalogue.records) {
    await writeFile(
      join(outDir, 'types', `${encodeURIComponent(record.slug)}.html`),
      renderType(catalogue, record),
    );
  }
  return catalogue.records.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const n = await buildSite(await loadCatalogue());
    console.log(
      `Wrote dist/site/: index.html, api.html, ${GUIDE_PAGE} and ${n} type page${n === 1 ? '' : 's'}.`,
    );
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
}
