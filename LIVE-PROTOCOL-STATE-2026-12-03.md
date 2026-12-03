# Live protocol state ? WEB_SEARCH_GENERAL

**Read-only refresh:** 2026-12-03 02:00:57.313 UTC  
**Reviewer app snapshot:** `943a81ef-8d49-433d-ada1-c4b69e49aa01`  
**Network:** Telegraph devnode (`https://devnode.telegraphprotocol.com`)

All five public endpoints used by the reviewer app returned HTTP 200. The app's account-specific `/mine` read is intentionally not configured in the public reviewer edition.

## Intent and scorer

- Intent: `WEB_SEARCH_GENERAL`
- Intent class: `judgment`
- Lifecycle: `active`
- On-chain ready: `true`
- On-chain served-by: `WEB_SEARCH`
- Request/response schema versions: 3 / 3
- Live resolver: `class=judgment`, `served_by=WEB_SEARCH`, `inherited=true`, `scorer=judgment`, `routed=true`
- Family lookup: 8 entries; active canonical registration **645** (`stage=canonical`, `activation_status=active`, `is_champion=true`)
- Child lookup: 0 entries. This does not invalidate the route: the resolver explicitly reports that `WEB_SEARCH_GENERAL` inherits the `WEB_SEARCH` family scorer.
- Registration 645's recorded first-canonical promotion result: 73.33% on 30 pairs. This is the module's recorded promotion result, not a new measurement made by this project, not a current-epoch re-evaluation and not evidence of contribution-attributable ranking improvement.

## Pool snapshot

- Eligible rows: **481**
- Rejected rows: **3**
- Eligible contributors: **6**
- Live minimum contributors: **3**
- Active snapshot rows: **481**
- Qualification / ranking split: **234 / 247** (50/50)
- Submitters in snapshot: **6**
- Activation epoch: **55**
- Current node epoch: **105**
- Snapshot published: `2026-11-25T13:04:58.089887Z`
- Corpus: `7e47d33e298969e2b209d318c7f7f100675dd7b1e0e69bcd82e249354c5cc190`
- API field `authority`: `unbound`; its semantics are not documented here and no stronger claim is made.
- `truth_sources.needed_for_ranking=false` for this live judgment configuration.

## Contributor-specific evidence (separate private readback)

A separate author-side account GET returned 61 records, all `eligible`, all `provenance_class=unverified`, with 61 unique `row_hash` values and 61 unique `case_id` values. The public reviewer application does not perform this account-specific read. These statuses establish current eligibility only, not sampling, scoring, finalized ranking use or ranking impact. Exact local JSONL-to-protocol row identity remains provisional rather than authoritative.

## Evidence boundary

- Pool eligibility and an active scorer route are separate facts.
- The active scorer's registration and its historical promotion result are not evidence that this contribution was sampled or affected a ranking.
- The public API does not return the content for each row or a public per-row finalized ranking-use record.
- This is a dated snapshot; use the app's explicit Network refresh for a new observation.
