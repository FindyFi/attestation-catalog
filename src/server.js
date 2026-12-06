// Starts the catalogue's API. Environment:
//   PORT                 port to listen on (default 2282)
//   CATALOG_ISSUER       the catalogue's base URL (default https://catalog.digicredential.eu)
//   CATALOG_SIGNING_KEY  the private signing JWK: a file path or the JSON itself (required)
//   CATALOG_NEXT_KEY     the next public JWK, published in the JWKS before a rotation
//   CATALOG_TRUST_PROXY  number of reverse proxy hops in front of the service (default 0)
//   CATALOG_RATE_LIMIT   requests a minute per IP address on /v1 (default 60)
import { createApp, DEFAULT_ISSUER, DEFAULT_RATE_LIMIT } from './app.js';
import { loadCatalogue } from './catalogue.js';
import { loadSigner } from './signing.js';

function count(name, fallback, min = 0) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  if (!/^\d+$/.test(value) || Number(value) < min) {
    throw new Error(`${name}: expected an integer of at least ${min}`);
  }
  return Number(value);
}

async function main() {
  const port = count('PORT', 2282);
  const trustProxy = count('CATALOG_TRUST_PROXY', 0);
  const rateLimit = count('CATALOG_RATE_LIMIT', DEFAULT_RATE_LIMIT, 1);
  const issuer = process.env.CATALOG_ISSUER || DEFAULT_ISSUER;
  if (!process.env.CATALOG_SIGNING_KEY) {
    throw new Error('CATALOG_SIGNING_KEY: not set (run npm run keygen for a development key)');
  }
  const signer = await loadSigner({
    key: process.env.CATALOG_SIGNING_KEY,
    nextKey: process.env.CATALOG_NEXT_KEY,
  });
  const catalogue = await loadCatalogue();
  const app = createApp({ catalogue, signer, issuer, rateLimit });
  app.set('trust proxy', trustProxy);
  const server = app.listen(port, (err) => {
    if (err) {
      console.error(`Cannot listen on port ${port}: ${err.message}`);
      process.exit(1);
    }
    console.log(
      `Catalogue of attestations: ${catalogue.records.length} records, key ${signer.kid}, ` +
        `http://localhost:${server.address().port}/`,
    );
  });
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
