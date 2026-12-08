# Hosting the catalogue

This describes what a production deployment of the catalogue needs, whatever the host. It
ends with one example: the early-development deployment of `test.catalog.findy.fi`.

## What the service needs

- **Node.js 24 or later**, and a checkout of this repository (or the container image, see
  the README).
- **Outbound HTTPS when building.** `npm run build` fetches every registered file and
  checks it against its pin. The running service makes no outbound requests.
- **A reverse proxy that terminates TLS** for the catalogue's hostname and forwards to the
  service's port.
- **A process manager** that restarts the service and starts it at boot: pm2, systemd, a
  container runtime or similar.
- **The signing key as a secret file**, readable only by the user that runs the service.

## Environment

| Variable                 | Production value                                                                              |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `PORT`                   | the port the reverse proxy forwards to (default 2282)                                         |
| `CATALOG_ISSUER`         | the public base URL, e.g. `https://catalog.example.org`; it becomes `iss` and the `x-jku-url` |
| `CATALOG_SIGNING_KEY`    | path to the private signing JWK                                                               |
| `CATALOG_NEXT_KEY`       | path to the next public JWK, only during a key rotation                                       |
| `CATALOG_TRUST_PROXY`    | the number of reverse proxies in front of the service, usually `1`                            |
| `CATALOG_RATE_LIMIT`     | requests a minute per client on `/v1` (default 60)                                            |
| `CATALOG_FEDERATION`     | path to the OpenID Federation config (below); without it, no entity configuration             |
| `CATALOG_FEDERATION_KEY` | path to the private federation JWK; set with `CATALOG_FEDERATION`                             |
| `NODE_ENV`               | `production`                                                                                  |

The service resolves `dist/` against its working directory: start it from the checkout.

## The signing key

Generate the key on the host that uses it, so the private key never travels:

```sh
node scripts/keygen.js /path/outside/the/checkout/signing-key.jwk
```

The script creates the file with mode 600 (and its directory with 700 if it creates it),
refuses to overwrite a file, and prints only the public JWK. Keep the key outside the
checkout, so that a `git clean` or a fresh clone can't remove it. Pass it as a file path.
Don't pass the key itself in an environment variable, because process listings and process
managers can show those. Never commit, print or log it.

To rotate the key:

1. Generate the next key and keep its public half:
   `node scripts/keygen.js next-key.jwk > next-key.pub.jwk`.
2. Set `CATALOG_NEXT_KEY=next-key.pub.jwk` and restart. The JWKS now lists both keys.
3. Wait at least as long as verifiers cache the keys: one hour for the JWKS (its
   `Cache-Control`), and with a federation, one day, as long as the entity configuration
   that carries them is valid.
4. Point `CATALOG_SIGNING_KEY` at `next-key.jwk`, unset `CATALOG_NEXT_KEY` and restart.
   Responses signed with the old key no longer verify; clients fetch them again.

## OpenID Federation

The catalogue can be an OpenID Federation 1.0 entity under one or more superiors,
usually a trust anchor. Its Entity Identifier is `CATALOG_ISSUER`, which must then be an
https URL. It serves its entity configuration at `/.well-known/openid-federation`: valid
for a day, signed again every hour, with the response keys in
`metadata.attestation_catalog.jwks`.

The entity configuration is signed with a **federation key**, separate from the signing
key. The superior pins the federation key in its subordinate statement, so the signing
key can rotate without involving the superior. Generate it like the signing key:

```sh
node scripts/keygen.js /path/outside/the/checkout/federation-key.jwk
```

Write the **config**, a JSON file next to it, naming the superiors and the organisation
information to publish in `federation_entity` (any of OpenID Federation's members, such as
`organization_name`, `display_name`, `description`, `keywords`, `contacts`,
`organization_uri`, `information_uri`, `policy_uri`, `logo_uri`):

```json
{
  "authority_hints": ["https://ta.example.org"],
  "federation_entity": {
    "organization_name": "Example Cooperative",
    "display_name": "Example catalogue of attestations",
    "description": "Signed SchemaMeta records of the attestation types we catalogue.",
    "keywords": ["attestation catalogue", "EC TS11", "SD-JWT VC"],
    "contacts": ["catalogue@example.org"],
    "logo_uri": "https://catalog.example.org/logo.png"
  }
}
```

The catalogue serves its logo at `/logo.png` (512 × 512) and `/logo.svg`; point `logo_uri`
at the PNG, which clients without SVG support can show too, or at a logo of your own.

Set `CATALOG_FEDERATION` to the config and `CATALOG_FEDERATION_KEY` to the key, and
restart. Then ask each superior's operator to register the catalogue as a subordinate:

- **Entity Identifier:** `CATALOG_ISSUER`.
- **Key:** the public federation JWK that `keygen.js` printed, which is also the `jwks` of
  the entity configuration.
- **No `attestation_catalog` metadata in the subordinate statement.** A superior's
  `metadata` overrides the entity's own, so keys copied into it would go stale at the next
  rotation of the signing key. Registration tools that copy an entity's metadata into the
  statement need it removed.

Check with the superior's resolve endpoint that it returns the catalogue's metadata, and
that its `attestation_catalog.jwks` verifies a response from `/v1/schemas`.

To rotate the federation key: generate the next key, have each superior add its public
key to the subordinate statement, point `CATALOG_FEDERATION_KEY` at it and restart, wait
a day, and have the superiors remove the old key.

## The reverse proxy

- **Forward the client's address.** The rate limit counts requests per client address,
  read from `X-Forwarded-For` through `CATALOG_TRUST_PROXY` hops. With one proxy, have it
  _replace_ the header with the address it sees (nginx: `$remote_addr`) and set
  `CATALOG_TRUST_PROXY=1`. Otherwise every client shares the proxy's address and one
  limit, or clients can choose their own address by sending the header themselves.
- **Keep the service's port private.** The service listens on all interfaces. Anyone who
  reaches the port directly can send their own `X-Forwarded-For` and get past the rate
  limit, so a firewall must block the port from outside, leaving only the proxy able to
  reach it.
- **No proxy cache and no extra rate limit needed.** The service sends `Cache-Control`,
  `ETag` and `304 Not Modified` itself and limits `/v1`. A proxy cache would keep serving
  responses signed before a deploy. A CDN in front of the service (TS11 section 5.5) must
  respect `Cache-Control` and pass the client's address on.
- **One canonical hostname.** Every signed payload names `CATALOG_ISSUER`. Redirect other
  names (301) to it rather than serving the catalogue under them.

An nginx server block:

```nginx
server {
    listen 443 ssl;
    server_name catalog.example.org;
    # ssl_certificate and ssl_certificate_key for that name

    location / {
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_pass http://127.0.0.1:2282;
    }
}

server {
    listen 80;
    server_name catalog.example.org;
    return 301 https://catalog.example.org$request_uri;
}
```

## The process manager

A pm2 ecosystem file, kept outside the checkout because it is specific to the host:

```js
module.exports = {
  apps: [
    {
      name: 'attestation-catalog',
      cwd: '/path/to/attestation-catalog',
      script: 'src/server.js',
      env: {
        NODE_ENV: 'production',
        PORT: '2282',
        CATALOG_ISSUER: 'https://catalog.example.org',
        CATALOG_SIGNING_KEY: '/path/outside/the/checkout/signing-key.jwk',
        CATALOG_TRUST_PROXY: '1',
        // with a federation (see OpenID Federation above):
        CATALOG_FEDERATION: '/path/outside/the/checkout/federation.json',
        CATALOG_FEDERATION_KEY: '/path/outside/the/checkout/federation-key.jwk',
      },
    },
  ],
};
```

Start it with `pm2 start <file>`, then `pm2 save` so that pm2's boot service starts it
again after a reboot. Any other process manager needs the same working directory and
environment.

## Installing and updating

Install:

```sh
git clone <this repository> attestation-catalog
cd attestation-catalog
npm ci --omit=dev
npm run build
```

A registry change (a new or updated record merged to `main`) reaches production when the
host pulls, rebuilds and restarts:

```sh
set -e
cd /path/to/attestation-catalog
git pull --ff-only
npm ci --omit=dev
npm run build
pm2 reload attestation-catalog
```

If fetching a registered file fails or doesn't match its pin, the build stops before it
writes `dist/catalogue.json`. The restart doesn't happen and the running service keeps
serving the previous catalogue. The service reads the catalogue at startup, so a build
without a restart changes only the static pages.

## Checks from outside

Run these from a machine that is not the host, with `https://catalog.example.org` replaced
by `CATALOG_ISSUER`:

- `curl -s https://catalog.example.org/v1/schemas | npm run -s decode`: the payload's `iss`
  is `CATALOG_ISSUER` and the header's `kid` is the signing key's.
- Verify that response against the JWKS named by its `x-jku-url` header (README,
  "Reading and verifying a response").
- `curl -sI https://catalog.example.org/v1/schemas`: `Cache-Control`, `ETag`,
  `RateLimit-Policy` and `RateLimit`.
- The same request with `If-None-Match: <that ETag>`: `304`.
- More than `CATALOG_RATE_LIMIT` requests within a minute: `429` with `Retry-After`. A
  request made on the host, directly to the port, still gets `200` during that minute,
  which shows that the limit counts clients, not the proxy.
- The service's port, from outside: no connection.
- With a federation, `curl -s https://catalog.example.org/.well-known/openid-federation |
npm run -s decode`: `iss` and `sub` are `CATALOG_ISSUER`, `authority_hints` names the
  superiors, and `metadata.attestation_catalog.jwks` equals the JWKS. The superior's
  resolve endpoint, asked for `CATALOG_ISSUER`, returns the same keys.
- `https://catalog.example.org/`: the human-readable view.

## Example: test.catalog.findy.fi during early development

While the catalogue is a draft, `test.catalog.findy.fi` runs on a small Debian VM that
also hosts other Node.js services:

- **Process:** the services run under one pm2, which systemd starts at boot. The catalogue
  is the pm2 app `catalog.digicredential.eu` on port 2282, from a checkout in the pm2
  user's home directory. Its ecosystem file, signing key, federation config and federation
  key live in a mode-700 directory outside the checkout.
- **Federation:** the catalogue is a subordinate of the trust anchor
  `https://findy.trustregistry.eu`.
- **Proxy:** nginx terminates TLS with a Let's Encrypt certificate (renewed by certbot's
  nginx plugin) and proxies the hostname to `127.0.0.1:2282`. The certificate also
  covers other names, `catalog.digicredential.eu` among them, which nginx redirects to
  `https://test.catalog.findy.fi`, the catalogue's `CATALOG_ISSUER`.
- **Firewall:** the cloud firewall blocks the services' ports, 2282 among them, from
  outside. Only nginx reaches them.
- **Updates:** someone with SSH access runs the update commands above by hand.

A later move to a managed platform brings a CDN and a WAF in front of the service (TS11
section 5.5) and a managed key service in place of the key file.
