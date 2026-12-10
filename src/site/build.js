// npm run build:site: writes the human-readable catalogue to dist/site/ from
// dist/catalogue.json: index.html, types/<slug>.html, the stylesheets (the neutral
// catalogue.css and findynet.css, a theme layered over it) and the logo (logo.svg, and
// logo.png rendered from it for clients without SVG). api.html is the API page: Swagger UI
// (the files it needs from swagger-ui-dist, with the package's LICENSE and NOTICE, in
// vendor/swagger-ui/) and its script, api.js.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { loadCatalogue } from '../catalogue.js';
import { renderApi, renderIndex, renderType } from './render.js';

const ASSETS = ['catalogue.css', 'findynet.css', 'logo.svg', 'logo.png', 'api.js'];
const SWAGGER_UI = ['swagger-ui-bundle.js', 'swagger-ui.css', 'LICENSE', 'NOTICE'];

export async function buildSite(catalogue, outDir = 'dist/site') {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(join(outDir, 'types'), { recursive: true });
  await writeFile(join(outDir, 'index.html'), renderIndex(catalogue));
  for (const file of ASSETS) {
    await writeFile(join(outDir, file), await readFile(new URL(`./${file}`, import.meta.url)));
  }
  await writeFile(join(outDir, 'api.html'), renderApi());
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
    console.log(`Wrote dist/site/: index.html, api.html and ${n} type page${n === 1 ? '' : 's'}.`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
}
