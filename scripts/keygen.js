// Generates a development signing key (EC P-256) and writes the private JWK with mode 0600.
// Usage: node scripts/keygen.js [output path]   (default: keys/dev-signing-key.jwk)
// Refuses to overwrite an existing file. Prints the public JWK only.
import { randomBytes } from 'node:crypto';
import { link, mkdir, open, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { calculateJwkThumbprint, exportJWK, generateKeyPair } from 'jose';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(process.argv[2] ?? join(root, 'keys', 'dev-signing-key.jwk'));

const { privateKey } = await generateKeyPair('ES256', { extractable: true });
const { kty, crv, x, y, d } = await exportJWK(privateKey);
const kid = await calculateJwkThumbprint({ kty, crv, x, y }, 'sha256');
const publicJwk = { kty, crv, x, y, kid, alg: 'ES256', use: 'sig' };

await mkdir(dirname(target), { recursive: true, mode: 0o700 });

// Write a temporary file created with mode 0600, then link it into place: the link fails
// if the target exists, and the target never exists half-written or with wider access.
const temp = join(dirname(target), `.${basename(target)}.${randomBytes(6).toString('hex')}.tmp`);
const handle = await open(temp, 'wx', 0o600);
try {
  await handle.writeFile(`${JSON.stringify({ ...publicJwk, d }, null, 2)}\n`);
  await handle.sync();
} finally {
  await handle.close();
}
try {
  await link(temp, target);
} catch (err) {
  if (err.code === 'EEXIST') {
    console.error(`keygen: ${target} exists; not overwriting it`);
    process.exitCode = 1;
  } else {
    throw err;
  }
} finally {
  await unlink(temp);
}

if (!process.exitCode) {
  console.error(`keygen: wrote ${target}`);
  console.log(JSON.stringify(publicJwk, null, 2));
}
