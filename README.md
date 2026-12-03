# Telegraph Evaluation Studio

A local-first evidence and readiness workbench for Telegraph's WEB_SEARCH_GENERAL evaluation flow.

The public repository is a **synthetic reviewer edition**. It contains a 60-pair synthetic fixture and four public reference cases. It does not contain the original contribution, raw private account readback, personal contributor address, private source material or credentials.

## Public judging

**Hosted reviewer app:** https://caraxes-api.tail5a7dd1.ts.net/

The hosted instance is read-only and uses only the synthetic fixture. Its dated public protocol snapshot was captured at `2026-12-03T02:26:48Z`. It does not expose the original contribution, private account readback, credentials or submission controls. Use the local instructions below to run the full interactive workbench.

Eval Studio prepares evidence locally. It does not sign or upload protocol submissions, register an adapter, bond, spend funds or write to Telegraph.

## Run the reviewer edition

Requirements: Node.js 24 or newer.

```powershell
cd app
npm start
```

Open http://127.0.0.1:4188 and select **Load synthetic 60-row fixture**.

No account, wallet, private key, API key or spending is required.

## What reviewers can inspect

The nine views cover:

1. **Overview** — current evaluation status and evidence path.
2. **Coverage** — mapping to the two documented WEB_SEARCH workflow needs.
3. **Material** — synthetic preference-pair inventory and strict preflight.
4. **Source verification** — synthetic source-evidence and review boundary.
5. **Contribution** — local batch and receipt boundaries; no upload action.
6. **Evidence** — provenance, source-review and evidence limitations.
7. **Quality** — official checker result and sensitivity diagnostics.
8. **Network** — five public read-only protocol GETs and resolver/module state.
9. **History** — local audit and historical run inspection.

The public reviewer build does not attempt the public `/mine` endpoint. The separate account-specific private GET is author-side evidence and is not included in this reviewer application.

## Run the official dataset checker (optional)

The reviewer application itself needs only Node.js 24+. To run the official checker from the Quality view, install the pinned Telegraph adapter kit separately:

```powershell
git clone https://github.com/telegraphprotocol/telegraph-wasm-baseline.git
cd telegraph-wasm-baseline
git checkout 1ed063e2f0066cfaf0e124d66ec6a17b7a6121fd
python -m pip install -r requirements.txt
$kit = (Get-Location).Path

# In this same PowerShell window, point the reviewer app at the pinned kit:
Set-Location 'C:\path\to\telegraph-eval-studio-public-sync\app'
$env:TELEGRAPH_ADAPTER_KIT = $kit
npm start
```

The checker runs locally; it does not submit material or write to Telegraph. The pinned kit and command are disclosed so reviewers can reproduce the recorded checker result. A CPU-only environment may be slow; no GPU is required merely to run `--check-data`.

## Expected synthetic-fixture result

The fixture is a deliberate negative control, not the original contribution. The official checker returns its expected negative result (95.6% surface probe), and the public fixture's readiness remains **NOT VERIFIED**. Do not interpret this as the result for the original submitted material.

The original contribution's separate official exact-order checker result was **60/60 PASS**. Aggregate private account evidence and its limitations are documented in [CONTRIBUTION-EVIDENCE.md](CONTRIBUTION-EVIDENCE.md).

## Validation

- Public offline tests: **84/84 PASS** across 13 test files.
- Public reviewer browser acceptance: see [REVIEWER-ACCEPTANCE.md](REVIEWER-ACCEPTANCE.md).
- The private author-side workflow has a separate local regression suite; those private-only tests and raw evidence are not shipped in this repository.
- The public reviewer app makes no external requests during ordinary page navigation. Network refresh is an explicit read-only action.

## Live protocol observations

The latest author-side read-only check (3 December 2026) confirms that `WEB_SEARCH_GENERAL` resolves to the inherited `WEB_SEARCH` judgment scorer (`routed=true`) and that the family lookup reports an active canonical registration. The contribution's 61 own records remain eligible but provenance-unverified. See [Contribution evidence and limitations](CONTRIBUTION-EVIDENCE.md) for the exact pool counts, snapshot fields and evidence boundaries. Refresh the Network view for a new timestamp; do not treat this dated summary as a live guarantee.

## Reviewer and evidence documents

- [Reviewer guide](REVIEWER-GUIDE.md)
- [Contribution evidence and limitations](CONTRIBUTION-EVIDENCE.md)
- [Dated live protocol snapshot](LIVE-PROTOCOL-STATE-2026-12-03.md)
- [Reviewer acceptance](REVIEWER-ACCEPTANCE.md)
- [Mission coverage](MISSION-COVERAGE.md)
- [Synthetic source register](SYNTHETIC-SOURCES.md)
- [Public file manifest](REVIEWER-MANIFEST.json)

## Privacy and safety

The repository excludes the original 60-row contribution, raw prompts and answers, private row identifiers, account-specific readback, source-review notes, local audit logs, private keys and machine-specific paths. The root and app-level ignore rules exclude local runtime state and credentials.

The public reviewer fixture is not protocol evidence and is not represented as the original contribution.
