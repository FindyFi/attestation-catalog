// Reads the built catalogue (dist/catalogue.json) for the API and the site, checking it
// again: every record's schemaMeta must still be a valid SchemaMeta.
import { readFile } from 'node:fs/promises';

import { schemaMetaErrors } from './build/schema-meta.js';

export async function loadCatalogue(path = 'dist/catalogue.json') {
  let catalogue;
  try {
    catalogue = JSON.parse(await readFile(path, 'utf8'));
  } catch (e) {
    throw new Error(
      `${path}: cannot read the catalogue (run npm run build:catalogue): ${e.message}`,
      {
        cause: e,
      },
    );
  }
  if (
    catalogue === null ||
    typeof catalogue !== 'object' ||
    typeof catalogue.generatedAt !== 'string' ||
    !Array.isArray(catalogue.records)
  ) {
    throw new Error(`${path}: not a catalogue: expected { generatedAt, records: [...] }`);
  }
  const ids = new Set();
  catalogue.records.forEach((record, i) => {
    const where = `${path}: records[${i}]${record?.slug ? ` (${record.slug})` : ''}`;
    const problem = schemaMetaErrors(record?.schemaMeta);
    if (problem) throw new Error(`${where}: not a valid SchemaMeta: ${problem}`);
    if (ids.has(record.schemaMeta.id)) {
      throw new Error(`${where}: id ${record.schemaMeta.id} appears more than once`);
    }
    ids.add(record.schemaMeta.id);
  });
  return catalogue;
}
