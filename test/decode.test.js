import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { decode } from '../scripts/decode.js';

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const run = (input) =>
  spawnSync(process.execPath, ['scripts/decode.js'], { input, encoding: 'utf8' });

test('decodes header and payload, including unpadded base64url and non-ASCII', () => {
  const header = { alg: 'ES256', kid: 'k' };
  const payload = { name: 'Opiskelijakortti ä€', n: [1, 2, 3], x: '??>>' };
  const jws = `${b64(header)}.${b64(payload)}.c2ln`;
  assert.deepEqual(decode(`${jws}\n`), { header, payload });
  const result = run(`${jws}\n`);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), { header, payload });
  assert.match(result.stdout, /\n {2}"header"/);
});

test('rejects bad input with a message and a non-zero exit', () => {
  for (const [input, message] of [
    ['', /expected 3 parts/],
    ['a.b', /expected 3 parts/],
    ['!!.e30.x', /header is not base64url/],
    [`${b64({})}.bm90IGpzb24.x`, /payload is not JSON/],
  ]) {
    const result = run(input);
    assert.notEqual(result.status, 0, input);
    assert.match(result.stderr, message);
    assert.equal(result.stdout, '');
  }
});
