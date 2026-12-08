// npm run build:site: writes the human-readable catalogue to dist/site/ from
// dist/catalogue.json: index.html, types/<slug>.html, the stylesheets (the neutral
// catalogue.css and findynet.css, a theme layered over it) and the logo (logo.svg, and
// logo.png rendered from it for clients without SVG).
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadCatalogue } from '../catalogue.js';
import { renderIndex, renderType } from './render.js';

const ASSETS = ['catalogue.css', 'findynet.css', 'logo.svg', 'logo.png'];

export async function buildSite(catalogue, outDir = 'dist/site') {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(join(outDir, 'types'), { recursive: true });
  await writeFile(join(outDir, 'index.html'), renderIndex(catalogue));
  for (const file of ASSETS) {
    await writeFile(join(outDir, file), await readFile(new URL(`./${file}`, import.meta.url)));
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
    console.log(`Wrote dist/site/: index.html and ${n} type page${n === 1 ? '' : 's'}.`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
}
