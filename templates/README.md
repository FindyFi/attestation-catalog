# Templates

[`attestation-rulebook.md`](attestation-rulebook.md) is a template for the Attestation
Rulebook of an attestation type registered in this catalogue. A maintainer copies it next to
the type's `schema-meta.json`, fills it in and publishes it at the record's `rulebookURI`.
Using it is optional: the catalogue registers any rulebook.

## What it is for

A rulebook states the rules that the schema and the type metadata can't express: who may
receive and issue the attestation, how it is bound to its holder, how long it is valid, when
it is revoked, and how a Relying Party verifies it. The template asks those questions and
leaves out everything else.

## Principles

- **Every section is answered.** "None" or "Not applicable", with a one-sentence reason, is
  an answer. A deleted section can't be told apart from a forgotten one.
- **Each rule is stated once.** Many rules come from a governing framework that the issuers
  are bound by: a trust network, an ecosystem agreement, sector law. Section 1.2 lists the
  topics such a framework usually settles and, for each, where the rule is. The rest of the
  Rulebook only adds to it. With no framework, the same table points into the Rulebook
  itself, so the template works with or without one.
- **Rules bind those who agreed to them.** Issuers are bound through admission to the trust
  anchor. Relying Parties often aren't bound at all, so their requirements describe a correct
  verification rather than an obligation, unless a framework binds them.
- **Measurable rules.** Durations are numbers, conditions are things an issuer can evaluate,
  and every SHALL names who does what.
- **Machine-readable values have one source.** The SchemaMeta record and the type metadata
  hold them; the Rulebook states the rules and the reasons and points to them
  (section 7.2).

## Relation to the EU template

Chapters 1 to 3 and 8 and Annex A follow the chapters of the EU Attestation Rulebook template
([ARF Annex 2, Topic 12](https://eudi.dev/latest/annexes/annex-2/annex-2.02-high-level-requirements-by-topic/)),
so a rulebook written to that template moves over section by section. The other chapters
extend it:

| This template                    | EU template         | Added                                                                   |
| -------------------------------- | ------------------- | ----------------------------------------------------------------------- |
| 1.2 Governing framework          | None                | Where each common rule comes from                                       |
| 4 Attestation issuance and usage | 4 Attestation usage | Eligibility, identification, several attestations, Relying Party checks |
| 5 Trust anchors                  | 5 Trust anchors     | Who may issue, verifying the issuer                                     |
| 6 Validity and revocation        | 6 Revocation        | Validity period, revocation events, holder requests, status numbers     |
| 7 Compliance and change          | 7 Compliance        | Catalogue record, versions and changes, deviations                      |

The EU template's "Document structure" section is left out: the headings say it.
