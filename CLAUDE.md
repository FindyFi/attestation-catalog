# attestation-catalog

Findynet's catalogue of attestations, following EC TS11 v1.0.1 sections 4–5, served at
`https://catalog.digicredential.eu` (not deployed yet): a JWS-signed read API and a
human-readable view of the same records. The records (SchemaMeta) and their Attestation
Rulebooks live in each type's own repository; this repository registers and pins them.

## Layout

- `spec/`: our copies of TS11 Annex A.2 (`schema-meta.schema.json`) and A.3
  (`openapi.yml`). They define the behaviour. `spec/README.md` lists every place where
  they depart from TS11; keep it current.
- `registry/`: registered records and the hashes they are pinned to.
- `src/build/`: builds `dist/catalogue.json` from the registry. `src/site/`: builds the
  static pages into `dist/site/`. `src/signing.js`: signing key and JWKS. `src/app.js`,
  `src/server.js`: the API.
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

Then open <http://localhost:3000/> and `curl localhost:3000/v1/schemas`. Use another
`PORT` if 3000 is taken.

## Rules

- Work in a worktree `.claude/worktrees/<n>-<slug>` on branch `<n>-<slug>` from `main`;
  merge with `git merge --no-ff`. Never push unless asked.
- Never deploy, and never touch AWS or DNS, without asking.
- Signing keys are secrets. `keys/` is ignored; never commit, print or log a private
  JWK.
- Every change to API behaviour starts in `spec/openapi.yml`, and every departure from
  TS11 is recorded in `spec/README.md`.
