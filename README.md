# Findynet catalogue of attestations

The catalogue of attestations of Findynet Cooperative, following EC TS11 v1.0.1,
_Specification of interfaces and formats for the catalogue of attributes and the
catalogue of attestations_, sections 4 and 5. It will be served at
`https://catalog.digicredential.eu`.

It lists SD-JWT VC types that Findynet maintains. Each type has a human-readable
Attestation Rulebook and a machine-readable `SchemaMeta` record, both kept in the type's
own repository. The catalogue registers those records, checks them, and publishes them:

- as a JWS-signed API (`GET /v1/schemas`, `GET /v1/schemas/{schemaId}`), described in
  [`spec/openapi.yml`](spec/openapi.yml);
- as human-readable pages listing each type with its rulebook, versions and formats.

Trust in the issuers of these types is based on OpenID Federation. The catalogue lists
non-qualified electronic attestations of attributes (EAAs) only.

Status: under construction. [`spec/README.md`](spec/README.md) describes how the
catalogue resolves the places where TS11 is inconsistent or leaves a choice open.
