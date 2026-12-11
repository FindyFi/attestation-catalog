# attestation-catalog

Findynet's catalogue of attestations, following EC TS11 v1.0.1 sections 4–5, served at
`https://test.catalog.findy.fi` (early development): a JWS-signed read API and a
human-readable view of the same records. Each type's maintainer publishes its SchemaMeta
record, schema (VCT) and Attestation Rulebook at HTTPS URLs of their choosing; this
repository registers those URLs and pins their content.

## Layout

- `spec/`: our copies of TS11 Annex A.2 (`schema-meta.schema.json`) and A.3
  (`openapi.yml`). They define the behaviour. `spec/README.md` lists every place where
  they depart from TS11; keep it current.
- `registry/`: registered records (`records/<slug>.json`) and the hashes they are pinned
  to, and `snapshots/<hex SHA-256>`, a byte-exact copy of every pinned file, written by
  `node src/build/catalogue.js --snapshot <slug>`. A superseded record names its successor
  (`supersededBy`, `since`). Don't reformat snapshots.
- `src/build/`: builds `dist/catalogue.json` from the registry. `src/site/`: builds the
  static pages into `dist/site/`. `src/signing.js`: signing key and JWKS. `src/app.js`,
  `src/server.js`: the API.
- `docs/`: `registering-a-type.md`, the maintainers' guide, which the site renders as
  `register.html` (its relative links must map to the site, see `renderGuide`), and
  `hosting.md`.
- `templates/`: the Attestation Rulebook template a maintainer may use; its README gives
  the principles. It must stay usable with or without a governing framework.
- `test/`: `node --test`. `test/fixtures/` holds byte-exact copies of published files;
  don't reformat them.

## Verify

```sh
npm ci
npm run lint
npm test
```

## Try it

```sh
npm run build
npm run keygen            # once; writes keys/dev-signing-key.jwk
CATALOG_SIGNING_KEY=keys/dev-signing-key.jwk npm start
```

Then open <http://localhost:2282/> and `curl localhost:2282/v1/schemas`. The default port is
2282; use another `PORT` if it is taken. To read a signed response:
`curl -s localhost:2282/v1/schemas | npm run -s decode` prints its header and payload as JSON.

## Show it to the user

Tests aren't the end of a change the user can see or call: a page, an endpoint, a
response, a header. When the work is done and its checks pass:

1. Start the service from your worktree on a free port (as under Try it) and leave it
   running.
2. Give the user the links and commands to try it themselves, with one line each on
   what to look at. For a signed response, include a command that shows the decoded
   payload, not only the raw JWS: `curl -s <url> | npm run -s decode`.
3. Say how to stop it. Stop it yourself once the work is merged or dropped.

## Rules

- Work in a worktree `.claude/worktrees/<n>-<slug>` on branch `<n>-<slug>` from `main`;
  merge with `git merge --no-ff`. Never push unless asked.
- The catalogue must work for any type from any maintainer. Don't assume GitHub, GitHub
  Pages, a particular organisation, a repository layout or a site generator, and don't
  assume anyone has a VCT or rulebook repository checked out. Tests read copies in
  `test/fixtures/` or a local test server, never another checkout.
- Never deploy, and never change servers, cloud resources or DNS, without asking.
- Signing keys are secrets. `keys/` is ignored; never commit, print or log a private
  JWK.
- Every change to API behaviour starts in `spec/openapi.yml`, and every departure from
  TS11 is recorded in `spec/README.md`.
