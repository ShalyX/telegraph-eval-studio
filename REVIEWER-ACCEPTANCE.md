# Reviewer acceptance record

Checked 2026-11-28T23:01:27Z against a freshly extracted copy of the reviewer ZIP, not the development directory.

**Fresh browser/API acceptance: 38/38 passed. Offline unit/adversarial suite: 83/83 passed across 13 files.**

## API and runtime
- Application starts on loopback only.
- 60 fictional WEB_SEARCH_GENERAL rows and the aligned synthetic CSV ledger load successfully.
- Duplicate-pair import is rejected; the previously accepted material hash remains unchanged.
- The official adapter-kit checker processes all 60 synthetic pairs and returns the real negative result: FAIL, surface probe 95.6%. This is intentionally retained; the fixture is not presented as contribution-ready.
- Five public read-only Telegraph endpoints return HTTP 200. Own-row readback is deliberately not configured in this reviewer edition.
- Readiness correctly returns READINESS NOT VERIFIED for synthetic material.
- Sanitized evidence export hash verifies.
- Four contribution/handoff and candidate-export routes are blocked server-side with HTTP 403.

## Browser QA
- All nine desktop views navigate and render at 1440 px without horizontal overflow.
- All nine mobile views navigate and render at 390 px without horizontal overflow. The four workspace-state fields wrap into a visible two-column layout.
- Browser file import accepts the synthetic JSONL and CSV; duplicate import shows duplicate_prompt and duplicate_pair with the affected row.
- The quality UI handles the checker's HTTP 422 FAIL response as a domain result and displays the 60/60 report and 95.6% surface probe.
- Readiness and live network refresh actions work from the interface.
- Zero uncaught JavaScript errors, zero failed browser requests and zero third-party browser requests.
- The only HTTP 422 responses are expected domain outcomes: invalid duplicate import and the official checker FAIL.

## Reproducible local tests
- npm test: 83 passed, 0 failed, across 13 included test files.
- The private project-only integrated acceptance test and live contribution-handoff test are intentionally excluded.
- Synthetic wallet placeholders are used in redaction tests; no personal wallet address, original evaluation pairs, private audit history, local paths, credentials or adapter weights are included.

## Evidence boundaries
- The synthetic fixture and example.invalid source identifiers are fictional. Never submit the fixture to Telegraph.
- Historical contribution totals and official checks are separately documented in CONTRIBUTION-EVIDENCE.md. The v70 candidate remains NOT SUBMITTED.
- No signature, upload, protocol write, per-row usage claim, ranking-improvement claim or organizer attestation is asserted.
- This is an author-run acceptance record, not independent organizer verification.

## Follow-on route and network verification ? 3 December 2026

- Public offline suite after the inherited-family-route correction: **84/84 PASS** across 13 test files.
- JavaScript syntax checks are run separately on the changed server, core and browser files.
- A fresh reviewer-app network refresh at `2026-12-03T02:00:57.313Z` returned HTTP 200 for all five configured public GET endpoints.
- The app now identifies `WEB_SEARCH_GENERAL` as an inherited judgment route through `WEB_SEARCH`, and confirms active family canonical registration 645. The child lookup returns zero entries; this is not treated as a failure because the resolver explicitly reports inheritance.
- This follow-on is an offline regression plus live HTTP/API check, **not** a new 38-view browser acceptance run. The 38/38 desktop/mobile browser sweep above remains dated 28 November 2026.
