# Specifications

This catalogue follows EC TS11 v1.0.1, _Specification of interfaces and formats for the
catalogue of attributes and the catalogue of attestations_, sections 4 and 5 (the
catalogue of attestations only). The files here are our copies of its two normative
annexes, read at commit
[`bf3b682`](https://github.com/eu-digital-identity-wallet/eudi-doc-standards-and-technical-specifications/tree/bf3b6820c46aa4bffce48d7bb6493cdbb7cd4c34/docs/technical-specifications)
of eudi-doc-standards-and-technical-specifications.

| File                                                 | From                                                    | Used by                                                      |
| ---------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------ |
| [`schema-meta.schema.json`](schema-meta.schema.json) | Annex A.2, `ts11-json-cat-attestations-data-model.json` | the build, to validate every record; the API's OpenAPI       |
| [`openapi.yml`](openapi.yml)                         | Annex A.3, `ts11-cat-of-attestations-jwt-openapi31.yml` | the API, which implements it and serves it at `/openapi.yml` |

These two files define the behaviour. Change them first, and record here every place
where they depart from TS11.

## Where TS11 disagrees with itself

| TS11              | The conflict                                                                                                                     | What we do                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| §5.1, §5.3.1, A.3 | §5.3.1 defines `GET /schemas/{schemaId}`; A.3 and §5.1 don't have it.                                                            | Implemented. Payload `{iss, iat, data: SchemaMeta}`, the list's envelope with one record. |
| §4.3.1, A.2, A.3  | `trustedAuthorities` is an array in §4.3.1 and A.2, a single object in A.3.                                                      | Array.                                                                                    |
| §4.3.3, A.2, A.3  | `isLoTE` in the text, `isLOTE` in both schemas.                                                                                  | `isLOTE`, as the schemas. We don't use it: it applies only to `etsi_tl`.                  |
| §5.3.1, A.3       | Query parameters are lowercase in the text (`supportedformat`, `schemauri`), camelCase in A.3 (`supportedFormats`, `schemaUri`). | A.3's names, matched without regard to case; `supportedformat` accepted as an alias.      |
| §5.3.2, A.3       | The PUT response is signed in the text, plain JSON in A.3.                                                                       | No PUT.                                                                                   |
| §4.3.1, A.2, A.3  | `id` is [1..1] in the text but not required in the schemas.                                                                      | Required: every published record has one.                                                 |
| A.2               | Declares JSON Schema draft-04 but uses `$defs` and `format: uuid` from 2019-09.                                                  | Our copy is JSON Schema 2020-12 with `$id`.                                               |

## What TS11 leaves open

| TS11                   | Open question                                                                                                | What we do                                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §4.3.1, §4.3.2         | The syntax of the `#integrity` suffix on `rulebookURI` and `uri`.                                            | Not used. The registry pins SHA-256 hashes of each record and schema file instead, and filters compare URIs without fragments.                                             |
| §4.3.2, §4.3.4, §5.2.3 | The catalogue provider assigns the schema URI, but an SD-JWT VC's `vct` is already in issued credentials.    | The schema URI is the existing `vct` URL, which is the Type Metadata URL. Published VCT versions never move or change.                                                     |
| §4.3.3                 | `TrustAuthority.isLOTE` "SHALL NOT be used" with `aki` or `openid_federation`; A.2 doesn't enforce it.       | Our schema rejects `isLOTE` unless `frameworkType` is `etsi_tl`.                                                                                                           |
| §4.3.4                 | "VCT as specified in OpenID4VCI": VCT and Type Metadata are specified in IETF SD-JWT VC.                     | `uri` is the URL of SD-JWT VC Type Metadata whose `vct` equals that URL.                                                                                                   |
| A.3                    | How filters match: any or all formats; whether the two `trustedAuthorities*` filters match the same element. | AND across parameters; any of the listed formats; both `trustedAuthorities*` filters on the same element.                                                                  |
| A.3                    | `dc+sd-jwt` in a query string: an unescaped `+` decodes as a space.                                          | `dc sd-jwt` accepted as `dc+sd-jwt`; clients are told to send `%2B`.                                                                                                       |
| §5.3.1, §5.6, A.3      | No-match response, maximum page size, order, 404 and 429, error format, unknown parameters.                  | 200 with `total` 0; `limit` 1–100; ordered by `id`; 404; 429 with `Retry-After`; RFC 9457 problem details; unknown or repeated parameters and more than 4 filters are 400. |
| A.3                    | Signature algorithm, header, and how consumers trust the key.                                                | ES256, header `{alg, typ: "JWT", kid}` with the RFC 7638 thumbprint as `kid`, no `jku` in the header. The keys are also published through OpenID Federation (see below).   |
| §4.5.1, §5.3.2         | Whether a new version of a schema keeps its `id`.                                                            | One record per schema URI (VCT version). Rulebook revisions update `version` in place; a new VCT URL, even a patch release, gets a new record. See the extensions below.   |
| §5.2.2                 | Authorisation for PUT and DELETE isn't defined yet.                                                          | Both answer 405. Records change through pull requests: the record in its type's repository, its registration here.                                                         |

## What we add

A.3 leaves the payload envelope open. These additions keep SchemaMeta exactly as TS11
defines it and don't change a current record's response.

| Where                              | Addition                                                                                                                                                                                              | Why                                                                                                                            |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Payloads of `/schemas` and `/{id}` | Optional `notices` beside `data`: `{type: "superseded", schemaId, uri?, supersededBy?, latest, since?, href}`.                                                                                        | A credential of an older version still gets a signed answer, explained: which record covers it and where the latest record is. |
| `GET /schemas`                     | Without `id` or `schemaUri`, only current records. With either, superseded records and older URIs listed inside a record match too.                                                                   | Listings show what to use now; lookups by a credential's `vct` must not fail because a newer version exists.                   |
| `GET /schemas/{schemaId}`          | A superseded record answers 200 with a notice.                                                                                                                                                        | Superseded means a newer record exists, not withdrawn. Ids are never reused or retargeted.                                     |
| Response headers                   | With notices, `Link` with `rel="latest-version"` and, for a superseded record, `rel="successor-version"` (RFC 5829).                                                                                  | Standard relations a client can follow without reading the payload.                                                            |
| `GET /schemas/{schemaId}/history`  | Signed `{iss, iat, data: {schemaId, records: [{id, version, registered, status, supersededBy?, since?, schemaURIs}], supersededUris}}`, oldest first.                                                 | The whole chain of a type in one signed answer.                                                                                |
| `/.well-known/openid-federation`   | An OpenID Federation 1.0 entity configuration. Custom entity type `attestation_catalog` with `jwks` (the response keys), `schemas_endpoint` and `openapi_uri`; signed with a separate federation key. | TS11 doesn't say how consumers trust the key. Through the catalogue's trust anchor they get a trust chain to it.               |
| Registry                           | Every pinned file has a byte-exact snapshot in `registry/snapshots/`; superseded files that changed or disappeared are served from it.                                                                | Older versions stay verifiable after their publisher moves or removes them.                                                    |
