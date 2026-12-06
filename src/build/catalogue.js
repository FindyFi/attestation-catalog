// npm run build:catalogue: builds dist/catalogue.json from registry/.
//
//   node src/build/catalogue.js
//   node src/build/catalogue.js --print-pins <slug> [<schema-meta.json URL>]
//   node src/build/catalogue.js --snapshot <slug>
//
// --print-pins prints registry/records/<slug>.json with the current hashes of the
// record's files. Give the URL to register a new record or to move an existing one. To
// pin superseded schema files, list their URLs under "superseded" first (any value).
//
// --snapshot fetches the files registry/records/<slug>.json pins, checks them against
// their pins and writes their snapshots to registry/snapshots/. Commit them with the record.
import { buildCatalogue, currentPins, writeSnapshots } from './build.js';

const usage =
  'usage: node src/build/catalogue.js [--print-pins <slug> [<schema-meta.json URL>] | --snapshot <slug>]';

async function main(args) {
  if (args.length === 0) {
    const catalogue = await buildCatalogue();
    const n = catalogue.records.length;
    console.log(`Wrote dist/catalogue.json: ${n} record${n === 1 ? '' : 's'}.`);
    return 0;
  }
  if (args[0] === '--print-pins' && (args.length === 2 || args.length === 3)) {
    const pins = await currentPins(args[1], { uri: args[2] });
    console.log(JSON.stringify(pins, null, 2));
    return 0;
  }
  if (args[0] === '--snapshot' && args.length === 2) {
    for (const { uri, path, written } of await writeSnapshots(args[1])) {
      console.log(`${written ? 'Wrote' : 'Have '} ${path}  ${uri}`);
    }
    return 0;
  }
  console.error(usage);
  return 2;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
