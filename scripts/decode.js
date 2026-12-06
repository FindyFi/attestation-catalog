// Prints the header and payload of a compact JWS read from stdin as indented JSON.
// Usage: curl -s localhost:2282/v1/schemas | npm run -s decode
// Does not verify the signature; see README.md for verifying a response.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function part(text, name) {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error(`The ${name} is not base64url`);
  const bytes = Buffer.from(text, 'base64url');
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error(`The ${name} is not JSON`);
  }
}

export function decode(input) {
  const parts = input.trim().split('.');
  if (parts.length !== 3) {
    throw new Error(`Not a compact JWS: expected 3 parts separated by dots, found ${parts.length}`);
  }
  return { header: part(parts[0], 'header'), payload: part(parts[1], 'payload') };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(decode(readFileSync(0, 'utf8')), null, 2));
  } catch (e) {
    console.error(`decode: ${e.message}`);
    process.exitCode = 1;
  }
}
