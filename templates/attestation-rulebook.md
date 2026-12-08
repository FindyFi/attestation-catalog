# Attestation Rulebook for attestations of type [Name]

<!--
HOW TO USE THIS TEMPLATE

- Replace every [placeholder]. Delete these comments before publishing; the rendered page
  doesn't show them, but the source does.
- Answer every section. "None" or "Not applicable" is a valid answer when it gives the reason
  in one sentence. Don't delete a section: a reader must be able to tell "no rule" from
  "forgotten".
- Say each thing once. If a governing framework (section 1.2) or a law already sets a rule,
  cite it; write here only what this Rulebook adds or tightens. Don't copy framework or law
  text.
- Machine-readable values live in the SchemaMeta record and the type metadata. This Rulebook
  states the rules and the reasons, and points to those files; where it repeats a value (the
  vct, the trust anchor), the two must match.
- Write requirements as SHALL, SHOULD and MAY, and only for things an issuer, a wallet or a
  Relying Party can actually do and someone can check. Explain choices in plain sentences
  next to the rule.
- Never use real personal data or production keys in examples.
-->

| Version | Date         | Status                                         | Changes   |
| ------- | ------------ | ---------------------------------------------- | --------- |
| [x.y]   | [YYYY-MM-DD] | [Draft / Approved / Superseded by version x.y] | [Summary] |

**Schema Provider:** [the organisation that maintains this Rulebook and the attestation type]

**Governing framework:** [name and version of the framework this Rulebook is part of, with a
link; or "None"] ([section 1.2](#12-governing-framework))

**Contact and feedback:** [URL or address for questions and change proposals]

**Security contact:** [address for reporting a suspected mis-issuance, key compromise or
vulnerability concerning this type; or the framework's channel]

**Machine-readable schema:** [`schema-meta.json`](schema-meta.json) (the `SchemaMeta` record of
[EC TS11], section 4.3)

## 1 Introduction

### 1.1 Document scope and purpose

<!--
In a few sentences:
- what an attestation of this type proves, and about whom (the subject);
- what it deliberately does not say (for example the amount, the reason, the history);
- the main uses;
- its legal category (QEAA, PuB-EAA, non-qualified EAA, or outside the EUDI Regulation);
- what decision stays with the Relying Party. An attestation proves facts; whether they
  entitle anyone to anything is usually the Relying Party's decision, and saying so avoids
  disputes.
- what the type metadata carries (display, labels, languages) and what this Rulebook adds.
-->

[An attestation of this type shows that … It doesn't say …]

### 1.2 Governing framework

<!--
This section tells the reader which rules come from somewhere else, so the rest of the
Rulebook can be short.

A governing framework is a contractual or legal framework that the issuers of this type are
bound by, for example a trust network, an ecosystem agreement or sector legislation. It binds
an issuer when admission to the trust anchor of chapter 5 requires accepting it. There may be
none, or more than one.

For each row, give the framework and clause that settles the topic, or the section of this
Rulebook that does. With no framework, every row points into this Rulebook, except "Disputes",
where "Not covered by this Rulebook" is an acceptable answer.

Relying Parties are often bound by no framework at all. Their SHALL requirements in this
Rulebook then describe what a correct verification is, not a contractual obligation. If a
framework does bind them, say so here.
-->

Issuers of this type are bound by [framework, version] through [admission to the trust anchor
of chapter 5 / an agreement with the Schema Provider / law]. [Relying Parties are / are not]
bound by it.

| Topic                                                            | Where the rule is                        |
| ---------------------------------------------------------------- | ---------------------------------------- |
| Who may become an issuer of this type, and how one is removed    | [Framework, clause] / [section 5.2]      |
| Identification of the subject at issuance                        | [Framework, clause] / [section 4.2]      |
| Revocation after a mis-issuance or a compromise of a signing key | [Framework, clause] / [section 6.3]      |
| Reporting security incidents                                     | [Framework, clause] / [Security contact] |
| Issuance and presentation protocols, interoperability profile    | [Framework, clause] / [section 3.2]      |
| Trust infrastructure, registration and key rotation              | [Framework, clause] / [chapter 5]        |
| Complaints and disputes between participants                     | [Framework, clause] / [Not covered]      |
| Changes to this Rulebook                                         | [Framework, clause] / [section 7.3]      |

### 1.3 Key words

This document uses the capitalised key words 'SHALL', 'SHOULD' and 'MAY' as specified in RFC
2119, i.e., to indicate requirements, recommendations and options specified in this document.
In addition, 'must' (non-capitalised) is used to indicate an external constraint, i.e., a
requirement that is not mandated by this document, but, for instance, by an external document.
The word 'can' indicates a capability, whereas other words, such as 'will', and 'is' or 'are'
are intended as statements of fact.

### 1.4 Terminology

<!-- Only terms a reader of the [ARF] wouldn't know: the authoritative source, the
underlying decision or register, national identifiers. -->

This document uses the terminology of the [ARF]. In addition:

- **[Term]:** [definition].

## 2 Attestation attributes and metadata

### 2.1 Introduction

<!--
- Why these attributes and no others: what a Relying Party needs to decide, and nothing more.
  For every attribute that identifies the subject, why it is needed.
- Naming: reuse the names of the [PID Rulebook] or registered claim names where the meaning is
  the same, so that a Relying Party can compare values.
- Dates, times and time zones; languages of text values; controlled vocabularies.
- Derived values (for example age_over_18 or "in force"): how they are computed, at what
  moment, and from which source data.
- Whether the `category` claim is present (ARB_12 of [Topic 12]; ETSI TS 119 472-1 reserves it
  for QEAA and PuB-EAA).
-->

[Text.]

### 2.2 Mandatory attributes

<!-- "Source" is the authoritative source or evidence the issuer takes the value from. -->

| Data Identifier | Definition   | Data type | Source   | Example value |
| --------------- | ------------ | --------- | -------- | ------------- |
| `[identifier]`  | [Definition] | [type]    | [Source] | `[example]`   |

### 2.3 Optional attributes

<!-- Say in the definition when an issuer includes it, and why a Relying Party might ask. -->

| Data Identifier | Definition   | Data type | Source   | Example value |
| --------------- | ------------ | --------- | -------- | ------------- |
| `[identifier]`  | [Definition] | [type]    | [Source] | `[example]`   |

### 2.4 Conditional attributes

<!-- A condition the issuer can evaluate, for example "present if the decision ends on a
date". Or "None." -->

| Data Identifier | Definition   | Data type | Presence condition | Example value |
| --------------- | ------------ | --------- | ------------------ | ------------- |
| `[identifier]`  | [Definition] | [type]    | [Condition]        | `[example]`   |

### 2.5 Mandatory metadata

<!-- Typically vct, iss and iat for SD-JWT VC. Say what iss identifies: the issuing service's
identifier in the trust model of chapter 5, not a website. -->

| Data Identifier | Definition   | Data type | Example value |
| --------------- | ------------ | --------- | ------------- |
| `[identifier]`  | [Definition] | [type]    | `[example]`   |

### 2.6 Optional metadata

| Data Identifier | Definition   | Data type | Example value |
| --------------- | ------------ | --------- | ------------- |
| `[identifier]`  | [Definition] | [type]    | `[example]`   |

### 2.7 Conditional metadata

| Data Identifier | Definition   | Data type | Presence condition | Example value |
| --------------- | ------------ | --------- | ------------------ | ------------- |
| `[identifier]`  | [Definition] | [type]    | [Condition]        | `[example]`   |

## 3 Attestation encoding

<!-- Define only the encodings issuers actually use. Each one listed in supportedFormats of
the SchemaMeta record needs a section here. -->

### 3.1 ISO/IEC 18013-5-compliant encoding

[This version of the Rulebook doesn't define an ISO/IEC 18013-5 (mdoc) encoding. / The
document type, namespaces and data elements.]

### 3.2 SD-JWT VC-based encoding

<!--
- The `typ` and the profile, if any (for example the SD-JWT VC profile of HAIP), and why.
- The vct, and that the type metadata at that URL doesn't change: a change gets a new URL
  (section 7.3). Earlier vct versions and what happened to them.
- How each attribute of chapter 2 maps to a claim, if not by the same name.
-->

An attestation of this type SHALL be an SD-JWT VC as specified in [SD-JWT VC], with the JWT
header `typ` `dc+sd-jwt`.

The Verifiable Credential Type is:

```text
[vct URL]
```

#### Selective disclosure

<!-- State a rule for every claim: MUST, MAY or MUST NOT be selectively disclosable, with the
reason for the identifying ones. Nested claims and array elements need their own rule. -->

[Rules.]

#### Claims

<!-- One row per claim. "Reference" is the registration (IANA, RFC) for registered names, or
"Private name (ARB_06b)" for names specific to this type. -->

| Data Identifier | Claim name | Encoding | Reference   | Disclosable             |
| --------------- | ---------- | -------- | ----------- | ----------------------- |
| `[identifier]`  | `[claim]`  | [type]   | [Reference] | [MUST / MAY / MUST NOT] |

Issuers SHALL NOT add claims about the subject other than those of chapter 2. Relying Parties
SHALL ignore claims they don't understand.

#### Example

<!-- The claims before signing. Link to a complete issued example if one is published. -->

```json
{
  "vct": "[vct URL]",
  "iss": "https://issuer.example",
  "iat": 1767225600
}
```

### 3.3 W3C Verifiable Credentials Data Model-based encoding

[This version of the Rulebook doesn't define a W3C VCDM encoding.]

## 4 Attestation issuance and usage

### 4.1 Eligibility

<!--
Who may receive an attestation of this type, and what has to be true at the moment of
issuance. Who decides eligibility (usually the authoritative source, not the issuer's
judgement). Natural persons, legal persons, or both.
-->

[Text.]

### 4.2 Identification of the subject

<!--
How the issuer establishes that the person receiving the attestation is the subject, or is
entitled to receive it for the subject (a guardian, a representative of a legal person).
Give a level of assurance (for example eIDAS substantial or high) or cite the framework rule
of section 1.2 and add only what differs. Which identifiers the issuer matches against the
authoritative source.
-->

[Text.]

### 4.3 Holder binding

<!--
- bindingType in the SchemaMeta record (none, claim, key, biometric) and what it means here.
- If key binding: required or optional, proof of possession at issuance, whether the key must
  be in a certified secure element.
- If no cryptographic binding: how a Relying Party links the attestation to the person in
  front of it (attributes compared with a PID or an identity document), and that without it
  the attestation is a bearer credential.
- Whether the attestation is bound to another attestation, such as a PID, and how a Relying
  Party checks that.
- Whether the holder can move the attestation to another wallet or present it for someone
  else, and whether that is intended.
-->

[Text.]

### 4.4 Several attestations and re-issuance

<!--
- May a subject hold several valid attestations of this type at once (several wallets,
  batch issuance)?
- What happens when the subject asks again: a new attestation, the same data, the old one
  revoked or not?
- A lost or replaced device.
-->

[Text.]

### 4.5 Verification by a Relying Party

<!--
The checks that are specific to this type, in addition to the protocol and the trust model of
chapter 5: which claims to require, what a valid attestation lets the Relying Party conclude,
and what it doesn't. Whether a PID or another attestation must, may or must not be requested
alongside, and how values are matched. What to do when a check can't be made (status
unavailable, unknown issuer): reject, or accept with a documented limit.
-->

[Text.]

### 4.6 Data minimisation

<!--
Which claims a Relying Party should request for which purpose. Identifiers whose processing
law restricts (national identity numbers) and when a Relying Party may request them. Predicates
to request instead of raw values. Leave general data protection law out: it applies anyway.
-->

[Text.]

## 5 Trust anchors

### 5.1 Trust model

<!--
How a Relying Party recognises a legitimate issuer of this type: OpenID Federation, an ETSI
trusted list, or X.509 authority key identifiers. The trust anchor(s), exactly as in
trustedAuthorities of the SchemaMeta record. How the issuer's signing key is found from its
identifier (`iss`), and which metadata carries it.
-->

Trust in issuers of this attestation type is established with [trust framework]. The trust
anchor is `[identifier]`.

### 5.2 Who may issue

<!--
The criteria specific to this type, on top of the framework's general admission rules: for
example "only the authority that keeps the register" or "any accredited university". How a
Relying Party can tell from the trust data that an issuer may issue this type (a trust mark,
a metadata constraint), or the fact that it can't yet. What happens to attestations already
issued when an issuer loses the right to issue (section 6.3).
-->

[Text.]

### 5.3 Verifying the issuer

<!-- The steps a Relying Party takes, or a reference to the framework's procedure. -->

A Relying Party SHALL verify the attestation's signature with a key it has obtained through
[the trust model of section 5.1], and SHALL reject an attestation whose issuer it can't
establish that way.

## 6 Validity and revocation

### 6.1 Validity period

<!--
When an attestation becomes valid and expires; the maximum validity and why it matches how
fast the underlying facts change. Whether exp is required. Whether a Relying Party may set its
own limit on the age of an attestation (based on iat) and how it tells the holder.
-->

[Text.]

### 6.2 Revocation model

<!--
Revocable (which mechanism, for example IETF Token Status List, and whether every attestation
carries a status) or not revocable (why the validity period is enough). Suspension, if
supported, and who may lift it.
-->

[Text.]

### 6.3 When an attestation is revoked

<!-- Prefilled with the usual events. For each, the action and the latest time it takes
effect. Rows a framework already settles cite it. Delete none; mark inapplicable rows. -->

| Event                                                             | Action                             | Decided by | Takes effect within |
| ----------------------------------------------------------------- | ---------------------------------- | ---------- | ------------------- |
| The fact the attestation proves ends or changes                   | [Revoke / …]                       | [Who]      | [Duration]          |
| The attestation was issued with wrong data or to the wrong person | [Revoke]                           | [Who]      | [Duration]          |
| The issuer's signing key is compromised                           | [Revoke; re-issue?]                | [Who]      | [Duration]          |
| The holder asks for revocation                                    | [Revoke / …]                       | [Who]      | [Duration]          |
| The holder's key or device is lost or compromised                 | [Revoke / …]                       | [Who]      | [Duration]          |
| The issuer loses the right to issue this type                     | [Revoke / keep valid until expiry] | [Who]      | [Duration]          |

### 6.4 Revocation at the holder's request

<!--
Whether the holder can ask for revocation, through which channel, and how the holder
authenticates when the device is lost. Can someone act for the holder? Say that deleting the
attestation from a wallet does not revoke it.
-->

[Text.]

### 6.5 Status publication

<!-- Numbers, not "without undue delay". Delete the table if the attestation isn't
revocable. -->

| Measure                                                  | Value      |
| -------------------------------------------------------- | ---------- |
| From a revocation decision to the published status       | [Duration] |
| Maximum age of a status list an issuer publishes         | [Duration] |
| Maximum age of a status list a Relying Party may rely on | [Duration] |

[What a Relying Party does when the status can't be fetched.]

## 7 Compliance and change

### 7.1 Legal category and applicable law

<!-- The legal category, and sector or national law that constrains issuing or using this type
(for example rules on national identity numbers). Only law that changes what someone does. -->

- **Legal category:** [QEAA / PuB-EAA / non-qualified EAA / not an attestation under the
  [European Digital Identity Regulation]]
- **Applicable law:** [Act and section, and what it constrains; or "No sector-specific law"]

### 7.2 Catalogue record

<!-- Each value must match schema-meta.json. -->

| `SchemaMeta` field   | Value                              | Defined in             |
| -------------------- | ---------------------------------- | ---------------------- |
| `version`            | `[x.y.z]`                          | This table of versions |
| `attestationLoS`     | `[iso_18045_basic / …]`            | [Section 4.3]          |
| `bindingType`        | `[none / claim / key / biometric]` | [Section 4.3]          |
| `supportedFormats`   | `[dc+sd-jwt / mso_mdoc / …]`       | [Chapter 3]            |
| `schemaURIs`         | `[vct URL]`                        | [Section 3.2]          |
| `trustedAuthorities` | `[frameworkType]`, `[value]`       | [Section 5.1]          |

### 7.3 Versions and changes

<!--
- The version scheme of this Rulebook.
- Which changes need a new attestation type version (a new vct URL), because existing
  verifiers would misread attestations: removing or renaming a claim, changing its meaning,
  making a claim mandatory. Which changes are only a new Rulebook version.
- Who decides on changes and how much notice issuers and Relying Parties get: cite the
  framework's change process, or state it here.
- How long attestations of a superseded version stay valid and verifiable, and that earlier
  Rulebook versions stay published.
-->

[Text.]

### 7.4 Deviations

<!-- Where this Rulebook departs from the ARF requirements for rulebooks ([Topic 12]), from
the governing framework, or from a standard it otherwise follows, and why. Or "None." -->

[None.]

## 8 References

<!-- Only documents the text cites. Pin versions where a later version could change the
meaning. -->

| Reference                              | Description                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ARF]                                  | [EUDI Wallet Architecture and Reference Framework](https://eudi.dev/latest/)                                                                                                                                                                                                                                                                    |
| [Topic 12]                             | [ARF Annex 2, Topic 12: Attestation Rulebooks](https://eudi.dev/latest/annexes/annex-2/annex-2.02-high-level-requirements-by-topic/)                                                                                                                                                                                                            |
| [European Digital Identity Regulation] | [Regulation (EU) No 910/2014, as amended by Regulation (EU) 2024/1183](https://eur-lex.europa.eu/eli/reg/2014/910/oj/eng)                                                                                                                                                                                                                       |
| [EC TS11]                              | [EC TS11, Specification of interfaces and formats for the catalogue of attributes and the catalogue of attestations](https://github.com/eu-digital-identity-wallet/eudi-doc-standards-and-technical-specifications/blob/main/docs/technical-specifications/ts11-interfaces-and-formats-for-catalogue-of-attributes-and-catalogue-of-schemes.md) |
| [PID Rulebook]                         | [EUDI Wallet, PID Rulebook](https://github.com/eu-digital-identity-wallet/eudi-doc-attestation-rulebooks-catalog/blob/main/rulebooks/pid/pid-rulebook.md)                                                                                                                                                                                       |
| [SD-JWT VC]                            | [IETF, SD-JWT-based Verifiable Credentials](https://datatracker.ietf.org/doc/draft-ietf-oauth-sd-jwt-vc/)                                                                                                                                                                                                                                       |

## Annex A: Open issues

<!-- Questions to resolve before the next version, each with what depends on it. Or "None." -->

1. **[Issue].** [What is undecided and what it blocks.]

[ARF]: https://eudi.dev/latest/
[Topic 12]: https://eudi.dev/latest/annexes/annex-2/annex-2.02-high-level-requirements-by-topic/
[European Digital Identity Regulation]: https://eur-lex.europa.eu/eli/reg/2014/910/oj/eng
[EC TS11]: https://github.com/eu-digital-identity-wallet/eudi-doc-standards-and-technical-specifications/blob/main/docs/technical-specifications/ts11-interfaces-and-formats-for-catalogue-of-attributes-and-catalogue-of-schemes.md
[PID Rulebook]: https://github.com/eu-digital-identity-wallet/eudi-doc-attestation-rulebooks-catalog/blob/main/rulebooks/pid/pid-rulebook.md
[SD-JWT VC]: https://datatracker.ietf.org/doc/draft-ietf-oauth-sd-jwt-vc/
