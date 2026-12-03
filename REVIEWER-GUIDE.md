# Reviewer guide

## 1. Start the application

Requirements: Node.js 24 or newer.

From the repository root:

```powershell
cd app
npm start
```

Open http://127.0.0.1:4188.

If port 4188 is already occupied, set a different local port before starting:

```powershell
$env:PORT = "4190"
npm start
```

Then open http://127.0.0.1:4190.

No package installation, account, API key, wallet, private key or payment is required.

## 2. Load the reviewer fixture

Select **Load synthetic 60-row fixture**. The application identifies the material as synthetic and keeps it separate from the original contribution.

The fixture is a negative-control reviewer dataset. It is designed to exercise the product and its evidence boundaries; it is not expected to pass the original contribution's official quality gate.

## 3. Explore the nine views

- **Overview:** inspect the readiness summary and evidence path.
- **Coverage:** inspect how the material maps to the two documented WEB_SEARCH workflow needs.
- **Material:** inspect the synthetic pair inventory and strict preflight.
- **Source verification:** inspect the synthetic source-evidence and review boundary.
- **Contribution:** inspect the local-only preparation and receipt boundary. The app does not sign or upload.
- **Evidence:** inspect source review, provenance and attribution boundaries.
- **Quality:** run or inspect the official checker and sensitivity diagnostics.
- **Network:** inspect the five public read-only protocol endpoints, Intent compatibility and resolver/module state.
- **History:** inspect local audit events and saved run history.

## 4. Interpret the synthetic result correctly

The public synthetic fixture is expected to produce a negative official-checker result (95.6% surface probe) and a public-fixture readiness status of **NOT VERIFIED**.

This is not the result for the original submitted contribution. The separate original 60-pair material passed its official exact-order checker 60/60; see CONTRIBUTION-EVIDENCE.md for the aggregate author-side evidence and limitations.

## 5. Network and privacy boundary

The public reviewer build checks five public read-only GET endpoints. It does not attempt the public `/mine` endpoint and does not include an account-specific private GET. That private author-side readback is documented only as aggregate evidence in CONTRIBUTION-EVIDENCE.md.

A network refresh is read-only. The application does not sign, upload, register an adapter, bond, spend funds or write to Telegraph.

## 6. Run the public offline tests

From the repository root:

```powershell
cd app
npm test
```

The public repository contains 84 offline tests across 13 test files. The separate author-side private workflow suite is not shipped in this reviewer edition.

## 7. Known limitations

The synthetic fixture is not the original contribution. Its negative checker result is intentional. The public app now distinguishes an inherited family-level judgment route from a child-specific module lookup. A live `routed=true` response and active family canonical can confirm the scoring path even when no child module is listed. The public app still does not establish protocol provenance, authoritative active-snapshot identity, actual evaluator use or ranking impact. Resolver routing is determined from the live resolver response and the family-level canonical listing; an empty child-module lookup does not invalidate an explicitly inherited family route.

For the exact evidence boundary, read CONTRIBUTION-EVIDENCE.md and REVIEWER-ACCEPTANCE.md.

## 8. Latest dated protocol observation

The 3 December 2026 read-only snapshot is documented in [LIVE-PROTOCOL-STATE-2026-12-03.md](LIVE-PROTOCOL-STATE-2026-12-03.md). The app refreshes public endpoints independently; the dated file is a reproducible reference point, not a guarantee that the live state will remain unchanged.
