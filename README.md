# Findynet catalogue of attestations

The catalogue of attestations of Findynet Cooperative, following EC TS11 v1.0.1,
_Specification of interfaces and formats for the catalogue of attributes and the
catalogue of attestations_, sections 4 and 5. It is served at
`https://test.catalog.findy.fi` during early development.

It lists SD-JWT VC types. Each type has a human-readable Attestation Rulebook and a
machine-readable `SchemaMeta` record, which the type's maintainer publishes at HTTPS
URLs of their choosing. The catalogue registers those URLs, pins and checks their
content, and publishes the records:

- as a JWS-signed API (`GET /v1/schemas`, `GET /v1/schemas/{schemaId}`), described in
  [`spec/openapi.yml`](spec/openapi.yml);
- as human-readable pages listing each type with its rulebook, versions and formats.

Trust in the issuers of these types is based on OpenID Federation. The catalogue lists
non-qualified electronic attestations of attributes (EAAs) only.

Status: under construction. [`spec/README.md`](spec/README.md) describes how the
catalogue resolves the places where TS11 is inconsistent or leaves a choice open.

## The API

The full description is [`spec/openapi.yml`](spec/openapi.yml). Every response is a
compact JWS (`application/jwt`) signed with ES256.

```sh
curl localhost:2282/v1/schemas                                  # all records
curl 'localhost:2282/v1/schemas?limit=5&offset=5'               # a page
curl 'localhost:2282/v1/schemas?supportedFormats=dc%2Bsd-jwt'   # filter; send + as %2B
curl localhost:2282/v1/schemas/<schemaId>                       # one record
curl localhost:2282/v1/schemas/<schemaId>/history               # a record's versions
curl localhost:2282/.well-known/jwks.json                       # the signing keys
curl localhost:2282/.well-known/openid-federation               # entity configuration
```

Replace `localhost:2282` with the catalogue's address. The `/v1/schemas` list shows each
record's `id`.

### Reading and verifying a response

`curl -s <url> | npm run -s decode` prints the header and payload of a response as
indented JSON (it does not verify anything). To verify a response:

1. Take the `kid` from the JWS header. The `x-jku-url` response header names the JWKS,
   `/.well-known/jwks.json`.
2. Fetch the JWKS and pick the key with that `kid`. The `kid` is the key's RFC 7638
   thumbprint.
3. Verify the JWS with that key using any JOSE library (ES256).

### Getting the keys through OpenID Federation

The catalogue is an OpenID Federation entity. Its Entity Identifier is its base URL, the
`iss` of every response, and `https://test.catalog.findy.fi` is a subordinate of the
trust anchor `https://findy.trustregistry.eu`. A verifier that trusts that anchor can get
the keys through a trust chain instead of trusting `x-jku-url`:

1. Ask the trust anchor's resolve endpoint for the catalogue:

   ```sh
   curl -s 'https://findy.trustregistry.eu/resolve?sub=https%3A%2F%2Ftest.catalog.findy.fi&trust_anchor=https%3A%2F%2Ffindy.trustregistry.eu' \
     | npm run -s decode
   ```

2. Verify the answer with the trust anchor's key, which you already trust. Its `sub` is
   the catalogue.
3. Its `metadata.attestation_catalog.jwks` are the keys that verify the catalogue's
   responses. Pick one by `kid` as above.

To build the chain yourself, fetch the catalogue's entity configuration
(`/.well-known/openid-federation`) and the trust anchor's subordinate statement about it
(`federation_fetch_endpoint` in the anchor's own entity configuration, with
`?sub=<the catalogue>`). Verify the subordinate statement with the anchor's key and the
entity configuration with the key in the statement's `jwks`. The entity configuration
is signed with a federation key of its own; the response keys are in its
`metadata.attestation_catalog.jwks`. `attestation_catalog` is this catalogue's own entity
type: OpenID Federation has none for a catalogue of attestations.

### Limits (TS11 section 5.6)

- 60 requests a minute per IP address on `/v1/schemas`, `/v1/schemas/{schemaId}` and
  `/v1/schemas/{schemaId}/history` together; beyond that the answer is 429 with
  `Retry-After`.
- At most 4 filter parameters per query; `limit` at most 100 (default 20).
- Responses may be cached for 5 minutes and carry an `ETag`.

## Registering or updating a type

You maintain a type; you do not need to use any particular host or tool.

1. Publish your files at HTTPS URLs of your choosing: the SchemaMeta record
   (`schema-meta.json`), the schema (VCT) and the Attestation Rulebook it points to.
2. In a clone of this repository run `npm ci`, then
   `npm run build:catalogue -- --print-pins <slug> <schema-meta.json URL>`. It fetches
   the files and prints `registry/records/<slug>.json`, with the content hash (pin) of
   each file. Save the output there. To update a type, publish the new files, then run
   the same command (the URL is optional if the record exists) to get new pins.
3. When you replace a schema URL, keep the old one under `superseded` so the history
   stays. Each entry is a pin string or `{ "integrity": "<pin>", "version": "v1" }`; the
   optional `version` labels that older URL in the history. List the URLs first (any
   value), then run `--print-pins` to fill in the pins.
4. Optionally, add `"documentation": "<HTTPS URL>"`: your own pages about the type, such
   as examples and guides. The type's page links to it next to the rulebook. Like the
   rulebook, it must resolve but isn't pinned: the pages may change without a new pull
   request. `--print-pins` keeps it.
5. Run `npm run build:catalogue -- --snapshot <slug>` to save the pinned files to
   `registry/snapshots/`, and `npm run build` to check the whole catalogue.
6. Open a pull request here with the record and its snapshots.

The catalogue shows only content that matches its pins, so a change to a published file
reaches the catalogue only through a new pull request.

## Running locally

```sh
npm ci
npm run build              # fetches the registered files; writes dist/
npm run keygen             # once; writes keys/dev-signing-key.jwk (ignored by git)
CATALOG_SIGNING_KEY=keys/dev-signing-key.jwk npm start
```

Open <http://localhost:2282/>. Checks: `npm run lint` and `npm test`.

Environment: `PORT` (default 2282), `CATALOG_ISSUER` (the catalogue's base URL),
`CATALOG_SIGNING_KEY` (private signing JWK, a file path or the JSON; required),
`CATALOG_NEXT_KEY` (next public JWK, published before a rotation), `CATALOG_TRUST_PROXY`
(reverse proxy hops, default 0; set it behind a proxy so rate limits see client
addresses), `CATALOG_RATE_LIMIT` (requests a minute per IP, default 60), and
`CATALOG_FEDERATION` with `CATALOG_FEDERATION_KEY` (the OpenID Federation config file and
the federation key; without them there is no `/.well-known/openid-federation`, see
[docs/hosting.md](docs/hosting.md)).

### Container

```sh
docker build -t attestation-catalog .
docker run -d --user "$(id -u):$(id -g)" -p 2282:2282 -v "$PWD/keys:/keys:ro" \
  -e CATALOG_SIGNING_KEY=/keys/dev-signing-key.jwk attestation-catalog
```

The build runs `npm run build`, so the image holds the registered files as fetched at
build time; a registry change means a new image. The service runs as a non-root user on
port 2282. The signing key is never in the image: mount it when the container starts.
`--user` makes the container run as the owner of the key file, which keeps the key at
mode 600; pass the key as a file, not through an environment variable, which
`docker inspect` shows.

## Running in production

[docs/hosting.md](docs/hosting.md) describes what a production deployment needs: TLS,
the proxy, the signing key, closing the service port, and how a registry change reaches
production.
