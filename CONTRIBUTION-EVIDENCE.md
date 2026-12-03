# Contribution evidence and limitations

**Track:** Evaluators ? **Intent:** `WEB_SEARCH_GENERAL` ? **Route:** evaluation material only

This summary distinguishes the submitted material, current protocol state, the live scoring route and what remains unproven. The public reviewer repository contains synthetic examples only; it does not contain the original evaluation pairs or private account records.

## Original contribution

- Signed upload receipt dated 13 November 2026: **60 stored, 0 already present, 0 refused**.
- Exact submitted JSONL package SHA-256: `0efcf580daebbb145cc877b5180397a042a43a821a8852f1c4441e5c9a41e930`.
- Official adapter-kit checker on the exact original 60-pair package: **60/60 PASS**.
- Separate one-row follow-up was contributed on 14 November; it is not part of the original 60-row package.
- Sensitivity diagnostics on the original pack: **8/10** row-order permutations passed; **21/28** sample-size/split configurations passed. The exact-order checker PASS is not proof of order independence or factual correctness.
- The revised local candidate is separate and **not submitted**.

## Current live protocol state ? read-only check, 3 December 2026 (02:00:57.313 UTC)

- Fresh account-specific readback: **61/61 own records currently `eligible`**; all 61 are `provenance_class=unverified`.
- The 61 records have 61 unique `row_hash` values and 61 unique `case_id` values. The public endpoint returns identifiers and states, not the submitted row content.
- Live `WEB_SEARCH_GENERAL` resolver: `class=judgment`, `served_by=WEB_SEARCH`, `inherited=true`, `scorer=judgment`, `routed=true`.
- The live `WEB_SEARCH` family lookup reports 8 family entries and active canonical registration **645**; the child lookup returns 0 entries because the intent is explicitly inherited from the family. Its recorded first-canonical promotion result was 73.33% on a 30-pair sample. That is the module's recorded promotion result, not a current-epoch re-evaluation or evidence that this contribution caused a ranking change.
- The `WEB_SEARCH_GENERAL` pool reports **481 eligible rows**, **3 rejected near-duplicates**, **6 eligible contributors**, and a live minimum of **3 contributors**.
- Active snapshot: **481 rows** ? 234 qualification / 247 ranking ? across 6 submitters; activation epoch 55; current node epoch 105. Snapshot corpus: `7e47d33e298969e2b209d318c7f7f100675dd7b1e0e69bcd82e249354c5cc190`; published 25 November 2026. The API's `authority=unbound` field is recorded without assuming it means an authoritative signed snapshot.
- The live pool reports `truth_sources.needed_for_ranking=false`; a truth-source contribution is not a requirement for this judgment route.

Eligibility is not proof that a row was selected for qualification or ranking, actually scored, or affected a miner's ranking. No public per-row finalized-use endpoint is available.

## Identity and provenance limits

- The signed receipt and exact request-body hash establish package-level identity for the 60-row upload.
- Exact local JSONL content-to-protocol `row_hash`/`case_id` mapping remains **not authoritatively verified**. A 60/60 ordinal correlation is retained as provisional inference only; the public API does not return row content or a documented row-hash construction specification.
- All 60 original rows carry LLM-origin metadata. No human authorship attestation exists. The protocol classifies LLM-origin records as provenance **unverified**, even when source URLs are present.
- The official checker assesses dataset-format/shortcut/leakage characteristics; it does not independently adjudicate every factual claim, establish human authorship, or prove miner-ranking impact.

## Rights and reuse limits

The private row-level rights register currently classifies **24 rows as restricted/on hold** and **36 as facts-only/no source-expression reuse**. Formal rights clearances: **0**. The row-to-rights evidence binding verifies that the review records are attached to the correct rows; it does not create a licence or permission. No blanket reuse permission is claimed. Original evaluation content, source expression and third-party assets remain excluded from the public reviewer repository. Do not republish held material or source expression without a supported permission basis.

The original row 30 remains stale in the immutable original package. A separate current-source candidate exists locally and has not been submitted.

## Public reviewer edition

The public repository at https://github.com/ShalyX/telegraph-eval-studio contains a fictional 60-pair fixture and four public reference exercises. The fixture intentionally returns an official-checker **FAIL** (95.6% surface probe) and `NOT VERIFIED` readiness so reviewers can inspect genuine failure handling. This is not the original contribution's result. The public application does not expose private own-row readback, original pairs or restricted evidence; it performs only explicit read-only public network requests.

## Claims we do not make

- No claim that the original rows were used in a finalized epoch ranking.
- No claim of measured miner-ranking improvement or canonical evaluator activation by this project.
- No claim of authoritative row-by-row content identity.
- No claim that `eligible` means sampled, scored or used.
- No human-authorship claim or blanket source licence.
- No paid request, on-chain transaction, fee, bond, adapter registration or production usage is claimed for this material-only contribution.

The original contribution remains unchanged. The separate revised candidate remains unsubmitted.
