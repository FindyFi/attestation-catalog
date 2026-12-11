# Registering an attestation type

This guide is for the maintainer of an attestation type: the organisation that defines
the type's schema and the rules for issuing and verifying it. It explains what to publish
and how to register it in this catalogue, and how to update it later.

You publish your files yourself, at HTTPS URLs of your choosing, on any host. The
catalogue doesn't host them. It records where they are, keeps the exact bytes it
registered (a pin and a copy of each file), and publishes your SchemaMeta record in a
signed API and on a page of its own. Changes reach the catalogue through a pull request
to [the catalogue's repository](../), which the catalogue's operators review.

## What the catalogue accepts

- **SD-JWT VC types** (`dc+sd-jwt`). A type may list other formats too.
- **Non-qualified electronic attestations of attributes (EAAs).** QEAAs and Pub-EAAs
  belong in other catalogues.
- **Issuers trusted through OpenID Federation**, under a trust anchor that this catalogue
  accepts. The accepted trust anchors are listed in `registry/trust-anchors.json` in the
  repository. If your issuers are under another trust anchor, propose it in your pull
  request; the operators decide whether to add it.

## What you need

- A place to publish files at HTTPS URLs that stay the same, where a published file
  doesn't change. Any web server or static host will do.
- An account on the host of the catalogue's repository, to open a pull request.
- Node.js 24 or later and git, to run the commands that fetch and pin your files.

## What you publish

You publish three files, and you can link a fourth page:

| File                     | What it is                                       | Pinned |
| ------------------------ | ------------------------------------------------ | ------ |
| The schema (VCT)         | SD-JWT VC Type Metadata, JSON                    | Yes    |
| The Attestation Rulebook | The rules, for people: HTML, PDF or another form | No     |
| `schema-meta.json`       | The SchemaMeta record that points to both        | Yes    |
| Documentation (optional) | Your own pages about the type: examples, guides  | No     |

A **pinned** file is registered by the SHA-256 hash of its bytes. If a pinned file changes
by even one byte, the catalogue can't be built until the change is registered (see
[Updating a type](#updating-a-type)). Files that aren't pinned must still answer, but you
can change them freely.

### The schema (VCT)

The schema is an SD-JWT VC Type Metadata document (IETF SD-JWT VC). The catalogue checks
that:

- it is a JSON object, served with HTTP status 200;
- its `vct` is exactly the URL it is published at, without a fragment. This is the `vct`
  that your issuers put in every credential.

Each `vct` URL is one version of the type. Once credentials carry it, don't change the
file or move it: verifiers look it up by that URL. A new version of the schema, even a
patch release, goes to a new URL, for example with the version in the path:
`https://types.example.org/diploma/1.0.0/vct.json`.

The catalogue's pages show the Type Metadata's `name`, `description` and `display`
entries, choosing the English `display` entry if there is one.

### The Attestation Rulebook

The rulebook states what the schema can't: who may issue and receive the attestation, how
it is bound to its holder, how long it is valid, when it is revoked and how a Relying
Party verifies it. The catalogue offers a
[rulebook template](../templates/attestation-rulebook.md) that works with or without a
governing framework. Using it is optional: the catalogue registers any rulebook.

The rulebook must answer with HTTP status 200. It isn't pinned, so you can correct it or
rebuild the site it is on without registering again. A revision that changes the rules
should get a new `version` in your SchemaMeta record, and be registered as an update.

### The SchemaMeta record

`schema-meta.json` is the record the catalogue publishes, as defined in EC TS11 v1.0.1
section 4.3. It must be valid against
[the catalogue's SchemaMeta schema](../spec/schema-meta.schema.json), which allows no
members other than these:

```json
{
  "id": "0b8e2a8e-3c1f-4d7a-9f62-5a0c4e1d9b73",
  "version": "1.0.0",
  "rulebookURI": "https://types.example.org/diploma/rulebook-1.0.html",
  "trustedAuthorities": [
    { "frameworkType": "openid_federation", "value": "https://ta.example.org" }
  ],
  "attestationLoS": "iso_18045_basic",
  "bindingType": "key",
  "supportedFormats": ["dc+sd-jwt"],
  "schemaURIs": [
    {
      "formatIdentifier": "dc+sd-jwt",
      "uri": "https://types.example.org/diploma/1.0.0/vct.json"
    }
  ]
}
```

| Member               | What the catalogue expects                                                                                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                 | A random UUID that you generate, in lowercase: `node -e "console.log(crypto.randomUUID())"`. One per schema URL. Never reuse an id or point it at another schema; the catalogue refuses an id that is already registered.        |
| `version`            | The record's own version, in SemVer. The catalogue shows a type as Draft while the version is 0.x, and as Accepted from 1.0.0.                                                                                                   |
| `rulebookURI`        | The rulebook's URL.                                                                                                                                                                                                              |
| `trustedAuthorities` | At least one entry with `frameworkType` `openid_federation` whose `value` is an accepted trust anchor (see [What the catalogue accepts](#what-the-catalogue-accepts)). Other entries may follow. `isLOTE` is only for `etsi_tl`. |
| `attestationLoS`     | `iso_18045_basic`, `iso_18045_enhanced-basic`, `iso_18045_moderate` or `iso_18045_high`.                                                                                                                                         |
| `bindingType`        | `key`, `claim`, `biometric` or `none`: how the attestation is bound to its holder.                                                                                                                                               |
| `supportedFormats`   | Each format once.                                                                                                                                                                                                                |
| `schemaURIs`         | Exactly one entry for each format in `supportedFormats`, and none for other formats. The `dc+sd-jwt` entry's `uri` is the schema's `vct` URL. Schemas of other formats are pinned but not checked further.                       |

Publish `schema-meta.json` at a URL that is specific to its version, such as next to the
rulebook of that version. Then an update is a new file at a new URL, and the registered
one never changes.

### Documentation

You can also give the catalogue the URL of your own pages about the type: examples,
guides, a demo. The type's page in the catalogue links to it next to the rulebook. Like
the rulebook, it must answer with HTTP status 200 and isn't pinned. It isn't part of the
SchemaMeta record or the signed API.

### Hosting

- Serve every URL with HTTP status 200 and no redirect. The catalogue follows a redirect,
  but warns that the final URL should be registered instead.
- Keep pinned files byte for byte as registered. A web server that rewrites JSON on the
  fly (reformatting, minifying, changing line endings) changes the hash.
- Keep old schema versions published. The catalogue keeps a copy of every pinned file and
  serves its record from that copy if the file disappears, but wallets and verifiers may
  still fetch the `vct` URL itself.

## Registering a new type

Do these steps in a clone of [the catalogue's repository](../), on a branch of your own.

1. **Publish your files** and check that each URL answers in a browser.

2. **Install the tools**, once:

   ```sh
   npm ci
   ```

3. **Choose a slug** for the type: lowercase letters, digits and single hyphens, such as
   `diploma`. It names the record's file and the type's page in the catalogue.

4. **Fetch and pin your files.** This fetches `schema-meta.json` and every schema it
   lists, and prints the registry record with the hash of each file:

   ```sh
   npm run -s build:catalogue -- --print-pins diploma \
     https://types.example.org/diploma/1.0/schema-meta.json > diploma.json
   mv diploma.json registry/records/diploma.json
   ```

   Write the output to another file first, as here. Redirecting it straight onto
   `registry/records/<slug>.json` empties that file before the command reads it.

   The record looks like this:

   ```json
   {
     "id": "0b8e2a8e-3c1f-4d7a-9f62-5a0c4e1d9b73",
     "registered": "2026-12-11",
     "schemaMeta": {
       "uri": "https://types.example.org/diploma/1.0/schema-meta.json",
       "integrity": "sha256-…"
     },
     "schemas": {
       "https://types.example.org/diploma/1.0.0/vct.json": "sha256-…"
     },
     "superseded": {}
   }
   ```

5. **Optionally, add your documentation** to the record:
   `"documentation": "https://types.example.org/diploma/"`.

6. **Save copies of the pinned files:**

   ```sh
   npm run build:catalogue -- --snapshot diploma
   ```

   This writes each file to `registry/snapshots/`, named by its hash. Don't edit or
   reformat these files.

7. **Build the whole catalogue**, which runs every check described in this guide on every
   registered type:

   ```sh
   npm run build
   ```

   To see your type's page and record before you open the pull request, start the
   catalogue locally:

   ```sh
   npm run keygen      # once; a signing key for local use only
   CATALOG_SIGNING_KEY=keys/dev-signing-key.jwk npm start
   ```

   Then open `http://localhost:2282/types/diploma.html`.

8. **Open a pull request** with `registry/records/<slug>.json` and the new files in
   `registry/snapshots/`. In its description, say which organisation maintains the type
   and who issues it.

The operators review the pull request. Once it is merged, your type appears in the
catalogue when the catalogue is next deployed.

## Updating a type

Which update you make depends on what changed.

### Only the rulebook's text or the documentation

If the rules stay the same (a typo, a clarification, a new layout), publish the new
text at the same URL. There is nothing to register.

### The SchemaMeta record, with the same schema

For a revision of the rulebook that changes the rules, or any other change to the
SchemaMeta record that keeps the same schema URL:

1. Publish a new `schema-meta.json` with the same `id` and a higher `version`, preferably
   at a new URL.
2. Pin it again. Give the new URL if it moved; without a URL, the command uses the
   registered one:

   ```sh
   npm run -s build:catalogue -- --print-pins diploma \
     https://types.example.org/diploma/1.1/schema-meta.json > diploma.json
   mv diploma.json registry/records/diploma.json
   ```

   The command keeps `registered`, `documentation` and the other members you added.

3. Save the snapshots, build and open a pull request, as in steps 6 to 8 above.

### A new version of the schema

A new schema URL, even for a patch release, is a new record with a new `id`. The old
record stays: it keeps answering by its `id` and by its `vct`, with a signed notice that
points to the new record.

1. Publish the new schema and a new `schema-meta.json` that lists it, with a new `id`.
2. Move the current record to a slug of its own, such as `diploma-1-0-0`:

   ```sh
   git mv registry/records/diploma.json registry/records/diploma-1-0-0.json
   ```

   and add to it the new record's `id` and the date it takes over:

   ```json
   "supersededBy": "<the new id>",
   "since": "2027-03-01"
   ```

3. Register the new version under the type's slug, as in steps 4 to 8 of
   [Registering a new type](#registering-a-new-type).

A record has at most one successor and at most one predecessor, so a type's versions
form one line.

### Older schema URLs without a record

If credentials were issued with a `vct` URL from before the type had a rulebook and a
record, list it in the current record under `superseded`, with any value, and pin it
again with `--print-pins`. The type's page then shows it in the version history, and a
lookup by that `vct` finds the record. Each entry can carry your own name for that
version:

```json
"superseded": {
  "https://types.example.org/diploma/v1/vct": { "integrity": "sha256-…", "version": "v1" }
}
```

## Where your type appears

Once deployed, with the catalogue's address in place of `<catalogue>`:

- The type's page: `<catalogue>/types/<slug>.html`, linked from the front page.
- The signed record: `<catalogue>/v1/schemas/<id>`.
- A lookup by the `vct` in a credential: `<catalogue>/v1/schemas?schemaUri=<vct URL>`.
- The type's versions: `<catalogue>/v1/schemas/<id>/history`.

The front page also links to the API description and a page to try the API in a browser.

## When the build fails

The build names the type and the URL of each problem. The most common ones:

| Message                                                    | What to do                                                                                                          |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `content does not match its pin`                           | A pinned file changed since it was registered. Register the change (see Updating a type), or publish the old bytes. |
| `has no snapshot`                                          | Run `npm run build:catalogue -- --snapshot <slug>`.                                                                 |
| `not a valid SchemaMeta`                                   | Fix `schema-meta.json`; the message names the member.                                                               |
| `vct … is not the URL it is published at`                  | Make the schema's `vct` equal its URL, or register the URL that the `vct` names.                                    |
| `id … is not the registered id`                            | `schema-meta.json` and the registry record disagree. A new schema needs a new record.                               |
| `trustedAuthorities needs an openid_federation entry`      | Add an accepted trust anchor (see What the catalogue accepts).                                                      |
| `is in schemaURIs but not pinned`, or the other way around | Run `--print-pins` again.                                                                                           |
| `returned HTTP 404`, `could not be fetched`                | Check that the URL is published and answers over HTTPS.                                                             |
| `redirected to …` (a warning)                              | Register the final URL if the move is permanent.                                                                    |
