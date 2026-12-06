// Checks src/signing.js (signer and JWKS) and scripts/keygen.js.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  calculateJwkThumbprint,
  createLocalJWKSet,
  decodeProtectedHeader,
  exportJWK,
  generateKeyPair,
  jwtVerify,
} from 'jose';

import { loadSigner } from '../src/signing.js';

const run = promisify(execFile);
const keygen = fileURLToPath(new URL('../scripts/keygen.js', import.meta.url));

const newJwk = async (alg = 'ES256', options = {}) => {
  const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true, ...options });
  return { priv: await exportJWK(privateKey), pub: await exportJWK(publicKey) };
};

let dir;
let key;
let next;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'signing-test-'));
  key = await newJwk();
  next = await newJwk();
});
after(() => rm(dir, { recursive: true, force: true }));

describe('loadSigner', () => {
  it('signs a payload that verifies against the JWKS', async () => {
    const signer = await loadSigner({ key: key.priv });
    const payload = { iss: 'https://catalog.digicredential.eu', iat: 1765000000, data: [1] };
    const jws = await signer.sign(payload);
    const { payload: verified } = await jwtVerify(jws, createLocalJWKSet(signer.jwks));
    assert.deepEqual(verified, payload);
  });

  it('sets the JOSE header to alg, typ and kid only', async () => {
    const signer = await loadSigner({ key: key.priv });
    const header = decodeProtectedHeader(await signer.sign({ data: {} }));
    assert.deepEqual(header, { alg: 'ES256', typ: 'JWT', kid: signer.kid });
  });

  it('uses the RFC 7638 thumbprint as kid, ignoring a kid in the input', async () => {
    const thumbprint = await calculateJwkThumbprint(key.pub, 'sha256');
    const a = await loadSigner({ key: key.priv });
    const b = await loadSigner({ key: { ...key.priv, kid: 'something-else' } });
    assert.equal(a.kid, thumbprint);
    assert.equal(b.kid, thumbprint);
  });

  it('publishes public members only, with kid, alg and use', async () => {
    const signer = await loadSigner({ key: key.priv, nextKey: next.pub });
    assert.equal(signer.jwks.keys.length, 2);
    for (const jwk of signer.jwks.keys) {
      assert.deepEqual(Object.keys(jwk).sort(), ['alg', 'crv', 'kid', 'kty', 'use', 'x', 'y']);
      assert.equal(jwk.alg, 'ES256');
      assert.equal(jwk.use, 'sig');
    }
    assert.ok(!JSON.stringify(signer.jwks).includes('"d"'));
    assert.equal(signer.jwks.keys[0].kid, signer.kid);
    assert.equal(signer.jwks.keys[1].kid, await calculateJwkThumbprint(next.pub, 'sha256'));
  });

  it('accepts a JSON string and a file path', async () => {
    const path = join(dir, 'key.jwk');
    await writeFile(path, JSON.stringify(key.priv));
    const fromObject = await loadSigner({ key: key.priv, nextKey: next.pub });
    const fromString = await loadSigner({
      key: JSON.stringify(key.priv),
      nextKey: JSON.stringify(next.pub),
    });
    const fromPath = await loadSigner({ key: path });
    assert.equal(fromString.kid, fromObject.kid);
    assert.equal(fromPath.kid, fromObject.kid);
    assert.deepEqual(fromString.jwks, fromObject.jwks);
  });

  it('rejects anything but an EC P-256 private key', async () => {
    const rsa = await newJwk('RS256');
    const p384 = await newJwk('ES384');
    const ed = await newJwk('EdDSA');
    const cases = [rsa.priv, p384.priv, ed.priv, key.pub, { kty: 'oct', k: 'c2VjcmV0' }];
    for (const bad of cases) {
      await assert.rejects(loadSigner({ key: bad }), /not an EC P-256 private key/);
    }
    await assert.rejects(loadSigner({ key: { ...key.priv, d: next.priv.d } }), /d does not match/);
    await assert.rejects(loadSigner({}), /signing key/);
    await assert.rejects(loadSigner({ key: '{not json' }), /not valid JSON/);
    await assert.rejects(loadSigner({ key: join(dir, 'missing.jwk') }), /cannot read/);
  });

  it('rejects a next key that is private, not P-256 or the current key', async () => {
    const p384 = await newJwk('ES384');
    await assert.rejects(loadSigner({ key: key.priv, nextKey: next.priv }), /private members/);
    await assert.rejects(loadSigner({ key: key.priv, nextKey: p384.pub }), /not an EC P-256/);
    await assert.rejects(loadSigner({ key: key.priv, nextKey: key.pub }), /same as the current/);
  });

  it('never puts private key material in error messages', async () => {
    const mismatched = { ...key.priv, d: next.priv.d };
    const bad = [
      { key: mismatched },
      { key: JSON.stringify({ ...key.priv, crv: 'P-384' }) },
      { key: JSON.stringify(key.priv).slice(0, -1) },
      { key: key.priv, nextKey: next.priv },
    ];
    for (const options of bad) {
      const err = await loadSigner(options).then(
        () => assert.fail('expected a rejection'),
        (e) => e,
      );
      for (const d of [key.priv.d, next.priv.d]) assert.ok(!err.message.includes(d));
    }
  });
});

describe('scripts/keygen.js', () => {
  it('writes a usable private JWK with mode 0600 and prints the public JWK', async () => {
    const path = join(dir, 'nested', 'dev-signing-key.jwk');
    const { stdout } = await run(process.execPath, [keygen, path]);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    const printed = JSON.parse(stdout);
    assert.ok(!('d' in printed));
    const signer = await loadSigner({ key: path });
    assert.deepEqual(printed, signer.jwks.keys[0]);
    assert.ok('d' in JSON.parse(await readFile(path, 'utf8')));
  });

  it('refuses to overwrite an existing file', async () => {
    const path = join(dir, 'existing.jwk');
    await writeFile(path, 'keep me');
    await assert.rejects(run(process.execPath, [keygen, path]), /not overwriting/);
    assert.equal(await readFile(path, 'utf8'), 'keep me');
  });
});
