# Telegraph Eval Studio — reviewer edition

Local-first evaluation material QA and readiness workbench for WEB_SEARCH_GENERAL. This isolated edition includes only fictional sample data and application code. It is not a submission uploader. Live public protocol reads are real; historical contribution numbers are documented separately in CONTRIBUTION-EVIDENCE.md. Do not submit the fixture.

## Run (no account or spending required)
1. Install Node.js 24+ and Python (a version supported by the official adapter kit). No npm dependencies are required. Run npm test to execute the 83 included offline unit and adversarial tests across 13 test files. The private project-only integrated test and the live contribution-handoff test are intentionally not included.
2. Clone the official adapter kit from https://github.com/telegraphprotocol/telegraph-wasm-baseline and check out commit 1ed063e2f0066cfaf0e124d66ec6a17b7a6121fd. Follow its README and install its dependencies in the Python environment available as python. Set TELEGRAPH_ADAPTER_KIT to its absolute path before starting the app.
3. From this directory, run: cd app; npm start. Open http://127.0.0.1:4188. The app binds to loopback only. To use another port set PORT before starting.
4. Click Load synthetic 60-row fixture. Inspect Material review and the companion ledger. Run the official quality checker under Quality gates. In the verified run the official checker processed all 60 rows and returned FAIL (surface probe 95.6%). This deliberately retained failure illustrates why preflight alone is insufficient; the real historical contribution checker results are documented separately.
5. Refresh live network evidence. Five public GET endpoints are queried; own-row readback is intentionally not configured. Run readiness, then inspect the evidence layers and export the sanitized manifest. The verified reviewer result is READINESS NOT VERIFIED: the fixture is not a protocol contribution and contributor readback is intentionally absent. No ranking-improvement claim is made.
6. Negative case: import invalid-duplicate.jsonl with no CSV. Preflight must refuse it and preserve the previously imported 60 rows. Reopen Material review and confirm the unchanged pack hash.

## Privacy and boundaries
No original evaluation pairs, contributor address, private state, source assets, credentials or private audit history are included. The fictional source register explains the fixture; example.invalid links intentionally do not resolve. The reviewer build disables contribution handoff and candidate export server-side. It does not attest synthetic content. See CONTRIBUTION-EVIDENCE.md for historical aggregate evidence, and SYNTHETIC-SOURCES.md for the fixture.

To use PowerShell: $env:TELEGRAPH_ADAPTER_KIT = 'C:\path\to\telegraph-wasm-baseline'; cd app; npm start
On macOS/Linux: TELEGRAPH_ADAPTER_KIT=/absolute/path/to/telegraph-wasm-baseline npm start (from app/).

## Verified reviewer acceptance
38/38 fresh browser/API checks and 83/83 offline tests passed on November 28, 2026. See REVIEWER-ACCEPTANCE.md. This tests application behavior, including a real checker failure, not the fitness of the synthetic dataset for contribution.

## Network, costs and troubleshooting

The reviewer uses read-only HTTPS GETs to the public Telegraph devnode (https://devnode.telegraphprotocol.com), not a production payment path or an on-chain transaction. Local import, tests and the official checker need no wallet, API key, paid request or adapter training. Internet access is needed for kit setup, documentation and live reads. If a public endpoint is unavailable, the readiness verdict must not assert fresh verified evidence. If the checker fails to start, confirm the pinned kit, Python dependencies and TELEGRAPH_ADAPTER_KIT path; do not substitute a simulated result. If port 4188 is occupied, set PORT to an available local port and use the printed loopback address. The checker FAIL on the synthetic fixture is expected and must not be hidden.

## Technical evidence

- [Contribution evidence](CONTRIBUTION-EVIDENCE.md): the real historical submission and fresh private acceptance, distinct from this fictional demonstration.
- [Mission coverage](MISSION-COVERAGE.md): the two official workflow needs and a public-source reference exercise.
- [Reference cases](PUBLIC-REFERENCE-CASES.json): four separate educational questions, criteria and primary-source links; never submit them as this project's original material.
- [Official documentation](https://anjoman.ai/docs/scoring/contribute-evaluation-data) and [Intent catalogue](https://github.com/telegraphprotocol/bounties/blob/main/docs/INTENTS.md).

This is an independent Season II hackathon project, not an official Telegraph product. Source is made available for review; third-party components remain under their original terms. No additional reuse license is asserted.
