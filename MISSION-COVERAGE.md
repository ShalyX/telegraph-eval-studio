# Mission coverage and reference quality

Telegraph Season II Evaluators entry: WEB_SEARCH_GENERAL. The original evaluation contribution targets two workflows described in [the original WEB_SEARCH bounty](https://github.com/telegraphprotocol/bounties/issues/145): ranking current web results and finding company mentions in supply-chain contexts. The bounty has moved into the Asset Management and Personal Agent mission issues ([201](https://github.com/telegraphprotocol/bounties/issues/201), [197](https://github.com/telegraphprotocol/bounties/issues/197)). Neither app integration nor completed mission delivery is claimed.

| Workflow | Quality distinction tested | Why it matters |
|---|---|---|
| Search result ordering | Prefer the most relevant source for the precise question; distinguish final notices from preliminary notices, dates and duplicates | Reduces stale or misleading research results |
| Company supply-chain mentions | Match entity, location, product, amount, timing and commitment status to evidence | Avoids confusing planned projects with delivered output or misattributing suppliers |

The original 60-pair contribution and separate additional record are documented in CONTRIBUTION-EVIDENCE.md. Coverage is author-mapped, not independently verified use. We do not assert that this coverage is absent from every other contributor's material.

## Repeatable, public reference exercise

PUBLIC-REFERENCE-CASES.json contains four new, date-bounded educational cases with government-source URLs, a reference answer, a three-criterion rubric and a deliberate failure example. They are not original submitted rows or protected cases. Read the cited records, answer each question without reading the reference answer first, and independently mark each criterion pass/fail/not verified. Repeat on another answer, using identical question, date cutoff and rubric. Record source availability, which claims are supported and which errors change the decision. Do not equate these small illustrative checks with a qualified network evaluator.

## Measurement evidence boundary

The official adapter-kit data gate checks data quality, including shortcut and leakage probes. It does not measure the correctness of a miner or establish reference truth. The historical submitted pack passes on its exact order; the revised local pack is not submitted. An assistant-led source review and subsequent human content decisions exist locally, not independent third-party adjudication or protocol attestation. The public exercise is an inspectable reference-quality example, not an unseen benchmark or a before/after miner comparison. No adapter trained, no ranking improvement established.

An independent reviewer should use new inputs and defensible reference checks. Original material stays restricted; only authorized confidential review subject to applicable rights may access it.
