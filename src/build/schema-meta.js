// Validates SchemaMeta records against spec/schema-meta.schema.json (TS11 Annex A.2 as
// changed in spec/README.md). Used by the build and by loadCatalogue().
import { readFileSync } from 'node:fs';

import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const schema = JSON.parse(
  readFileSync(new URL('../../spec/schema-meta.schema.json', import.meta.url), 'utf8'),
);

export const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const validate = ajv.compile(schema);

const describe = (errors) =>
  errors.map((e) => `${e.instancePath || '/'} ${e.message}`.trim()).join('; ');

// Returns null if `record` is a valid SchemaMeta, otherwise a readable list of problems.
export function schemaMetaErrors(record) {
  return validate(record) ? null : describe(validate.errors);
}

// Compiles another schema with the same strict settings; returns a function that gives
// null or a readable list of problems.
export function validator(otherSchema) {
  const check = ajv.compile(otherSchema);
  return (value) => (check(value) ? null : describe(check.errors));
}
