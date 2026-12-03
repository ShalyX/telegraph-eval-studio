import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_INTENT, validateMaterial, deriveReadiness, parseOfficialMetrics, parseCsv
} from "../lib/core.mjs";

const fixtureRows = [
  { intent_id: DEFAULT_INTENT, label_kind: "preference_pair", prompt: "current supplier query one", chosen: "A well-supported answer with a dated source.", rejected: "A vague answer without evidence.", provenance: { source_kind: "llm", source_url: "https://example.com/one" } },
  { intent_id: DEFAULT_INTENT, label_kind: "preference_pair", prompt: "current supplier query two", chosen: "A specific answer with an official source.", rejected: "An outdated answer with no link.", provenance: { source_kind: "llm", source_url: "https://example.com/two" } }
];

function ledgerFor(rows = fixtureRows) {
  const headers = ["row_id","coverage_cluster","h2_workflow","prompt","better_answer","worse_answer","primary_source_url","source_kind","provenance_status","retrieved_on","human_review_status","reviewer"];
  const records = rows.map((row, index) => [
    String(index + 1), "Supply-chain context", "Current web search: company supply-chain mentions",
    row.prompt, row.chosen, row.rejected, `https://example.com/${index + 1}`, "llm", "UNVERIFIED",
    "2026-11-12", "USER APPROVED", "User"
  ]);
  return [headers.join(","), ...records.map((record) => record.map((value) => `"${String(value).replaceAll('"','""')}"`).join(","))].join("\n");
}

function jsonlFor(rows = fixtureRows) {
  return rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
}

test("strictly validates a complete JSONL package and aligned evidence ledger", () => {
  const result = validateMaterial({ jsonlText: jsonlFor(), ledgerCsvText: ledgerFor() });
  assert.equal(result.ok, true);
  assert.equal(result.rowCount, 2);
  assert.equal(result.ledgerStatus, "ALIGNED");
  assert.equal(result.ledgerAligned, true);
  assert.equal(result.summary.unverifiedProvenanceRows, 2);
  assert.equal(result.summary.userApprovedRows, 2);
});

test("rejects malformed JSON rather than silently skipping it", () => {
  const result = validateMaterial({
    jsonlText: jsonlFor() + "{ malformed\n",
    ledgerCsvText: ""
  });
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => issue.code === "malformed_json"));
});

test("rejects wrong intent, wrong label kind and missing required fields", () => {
  const bad = [
    { ...fixtureRows[0], intent_id: "OTHER_INTENT" },
    { ...fixtureRows[1], label_kind: "truth_source" },
    { ...fixtureRows[0], prompt: "" }
  ];
  const result = validateMaterial({ jsonlText: jsonlFor(bad) });
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => issue.code === "wrong_intent"));
  assert.ok(result.issues.some((issue) => issue.code === "wrong_label_kind"));
  assert.ok(result.issues.some((issue) => issue.code === "missing_field"));
});

test("rejects duplicate prompts and duplicate pairs", () => {
  const duplicate = [fixtureRows[0], { ...fixtureRows[0] }];
  const result = validateMaterial({ jsonlText: jsonlFor(duplicate) });
  assert.ok(result.issues.some((issue) => issue.code === "duplicate_prompt"));
  assert.ok(result.issues.some((issue) => issue.code === "duplicate_pair"));
});

test("detects row-order mismatch between JSONL and companion ledger", () => {
  const ledger = ledgerFor().replace("current supplier query one", "different query");
  const result = validateMaterial({ jsonlText: jsonlFor(), ledgerCsvText: ledger });
  assert.equal(result.ok, false);
  assert.equal(result.ledgerStatus, "MISMATCH");
  assert.ok(result.issues.some((issue) => issue.code === "row_alignment_mismatch"));
});

test("CSV parser preserves quoted commas and escaped quotes", () => {
  const parsed = parseCsv('id,notes\n1,"source says ""confirmed"", but not attested"\n');
  assert.equal(parsed.records[0].notes, 'source says "confirmed", but not attested');
});

test("official CLI metrics are parsed without changing their meaning", () => {
  const output = [
    "dataset gate: PASS (60 pairs)",
    "  unique negatives    100.0%",
    "  largest single neg  1.7%",
    "  length shortcut     65.0%",
    "  held-out leak       0.0%",
    "  surface probe       63.3%  (50% = no tell)",
    "  mean length         chosen 335 / rejected 298 characters"
  ].join("\n");
  const metrics = parseOfficialMetrics(output);
  assert.equal(metrics.verdict, "PASS");
  assert.equal(metrics.checkedPairs, 60);
  assert.equal(metrics.lengthShortcut, 65);
  assert.equal(metrics.meanRejectedLength, 298);
});

test("readiness keeps eligibility separate from measurement readiness and impact claims", () => {
  const material = validateMaterial({ jsonlText: jsonlFor(), ledgerCsvText: ledgerFor() });
  material.packSha256 = "pack-test";
  const fetchedAt = new Date().toISOString();
  const endpoint = (data) => ({ status: "OK", httpStatus: 200, fetchedAt, data });
  const network = {
    fetchedAt,
    endpoints: {
      intent: endpoint({ class: "judgment" }),
      pool: endpoint({ eligible_submitters: 4, min_submitters: 5, active_snapshot: { rows: 365, submitters: 4, qualification: 173, ranking: 192, published_at: "2026-11-13T00:45:03.535337Z" } }),
      mine: endpoint({ count: 2, rows: [{ status: "eligible" }, { status: "eligible" }] }),
      resolver: endpoint({ resolve: { served_by: "GENERIC", generic_fallback: true } }),
      family: endpoint({ count: 0, intents: [] }),
      child: endpoint({ count: 0, intents: [] })
    }
  };
  const quality = { runId: "qa-1", status: "PASS", checkedPairs: 2, inputSha256: "pack-test" };
  const result = deriveReadiness({ material, quality, network });
  assert.equal(result.status, "NOT READY");
  assert.equal(result.layers.find((layer) => layer.id === "official-quality").status, "PASS");
  assert.equal(result.layers.find((layer) => layer.id === "own-eligibility").status, "ELIGIBLE");
  assert.equal(result.layers.find((layer) => layer.id === "package-identity").status, "NOT VERIFIED");
  assert.equal(result.layers.find((layer) => layer.id === "human-review").status, "PASS");
  assert.equal(result.layers.find((layer) => layer.id === "semantic-quality").status, "NOT VERIFIED");
  const staleQa = deriveReadiness({ material, quality: { ...quality, inputSha256: "stale-hash" }, network });
  assert.equal(staleQa.layers.find((layer) => layer.id === "official-quality").status, "NOT VERIFIED");
  assert.equal(result.layers.find((layer) => layer.id === "contributors").status, "BLOCKED");
  assert.equal(result.layers.find((layer) => layer.id === "canonical-evaluator").status, "BLOCKED");
  assert.equal(result.layers.find((layer) => layer.id === "actual-use").status, "UNKNOWN");
  assert.equal(result.impactClaim.status, "UNSUPPORTED");
});

test("inherited WEB_SEARCH_GENERAL route recognizes the active family judgment evaluator without a child module", () => {
  const material = validateMaterial({ jsonlText: jsonlFor(), ledgerCsvText: ledgerFor() });
  material.packSha256 = "pack-test";
  const fetchedAt = new Date().toISOString();
  const endpoint = (data) => ({ status: "OK", httpStatus: 200, fetchedAt, data });
  const network = {
    fetchedAt,
    endpoints: {
      intent: endpoint({ class: "judgment" }),
      pool: endpoint({ eligible_submitters: 6, min_submitters: 3, active_snapshot: { rows: 481, submitters: 6, qualification: 234, ranking: 247, published_at: fetchedAt } }),
      mine: endpoint({ count: 61, rows: Array.from({ length: 61 }, () => ({ status: "eligible" })) }),
      resolver: endpoint({ resolve: { intent: "WEB_SEARCH_GENERAL", class: "judgment", served_by: "WEB_SEARCH", inherited: true, scorer: "judgment", routed: true } }),
      family: endpoint({ count: 8, intents: { WEB_SEARCH: { champion: { registration_id: 645, activation_status: "active", stage: "canonical", is_champion: true } } } }),
      child: endpoint({ count: 0, intents: {} })
    }
  };
  const quality = { runId: "qa-1", status: "PASS", checkedPairs: 2, inputSha256: "pack-test" };
  const result = deriveReadiness({ material, quality, network });
  assert.equal(result.layers.find((layer) => layer.id === "canonical-evaluator").status, "PASS");
  assert.match(result.layers.find((layer) => layer.id === "canonical-evaluator").reason, /inherited WEB_SEARCH judgment scorer/);
  assert.equal(result.layers.find((layer) => layer.id === "contributors").status, "PASS");
  assert.equal(result.layers.find((layer) => layer.id === "actual-use").status, "UNKNOWN");
  assert.equal(result.impactClaim.status, "UNSUPPORTED");
});

test("stale live evidence cannot produce a ready measurement verdict", () => {
  const now = Date.now();
  const fetchedAt = new Date(now - 16 * 60 * 1000).toISOString();
  const endpoint = (data) => ({ status: "OK", httpStatus: 200, fetchedAt, data });
  const network = { endpoints: Object.fromEntries(["intent","pool","mine","resolver","family","child"].map((key) => [key, endpoint({})])) };
  const result = deriveReadiness({ material: { ok: true, rowCount: 1, intentId: DEFAULT_INTENT, summary: {} }, quality: { status: "PASS", checkedPairs: 1 }, network, now });
  assert.equal(result.status, "NOT VERIFIED");
});


test("readiness evaluates the batch matching the local package instead of total historical own rows", () => {
  const material = validateMaterial({ jsonlText: jsonlFor(), ledgerCsvText: ledgerFor() });
  material.packSha256 = "pack-test";
  const fetchedAt = new Date().toISOString();
  const endpoint = (data) => ({ status: "OK", httpStatus: 200, fetchedAt, data });
  const network = {
    fetchedAt,
    endpoints: {
      intent: endpoint({ class: "judgment" }),
      pool: endpoint({ eligible_submitters: 4, min_submitters: 5, active_snapshot: { rows: 366, submitters: 4, qualification: 174, ranking: 192, published_at: fetchedAt } }),
      mine: endpoint({ count: 3, rows: [{ status: "eligible" }, { status: "eligible" }, { status: "eligible" }] }),
      resolver: endpoint({ resolve: { served_by: "GENERIC", generic_fallback: true } }),
      family: endpoint({ count: 0, intents: [] }),
      child: endpoint({ count: 0, intents: [] })
    }
  };
  const batch = {
    batchId: "batch_matching_package",
    candidatePackSha256: "pack-test",
    candidateCount: 2,
    currentState: "ELIGIBLE",
    correlationStatus: "TRACKED_ROWS_REFRESHED",
    identityStatus: "UNVERIFIED",
    receipt: { storedCount: 2, expectedSubmitterMatch: true },
    correlatedProtocolRows: [{ status: "eligible" }, { status: "eligible" }]
  };
  const quality = { runId: "qa-1", status: "PASS", checkedPairs: 2, inputSha256: "pack-test" };
  const result = deriveReadiness({ material, quality, network, submissionBatches: [batch] });
  const ownEligibility = result.layers.find((layer) => layer.id === "own-eligibility");
  assert.equal(result.evidence.ownRows.count, 3);
  assert.equal(ownEligibility.status, "ELIGIBLE");
  assert.ok(ownEligibility.reason.includes("2/2 tracked protocol rows eligible"));
  assert.ok(ownEligibility.reason.includes("identity remains UNVERIFIED"));
  assert.equal(result.evidence.submissionBatch.batchId, "batch_matching_package");
  const packageIdentity = result.layers.find((layer) => layer.id === "package-identity");
  assert.equal(packageIdentity.status, "NOT VERIFIED");
  assert.ok(packageIdentity.reason.includes("public readback intentionally omits row content"));
  assert.ok(packageIdentity.reason.includes("pre-upload row-level baseline"));
  assert.equal(result.status, "NOT READY");
});

test("a batch for a different package cannot satisfy own-package eligibility", () => {
  const material = validateMaterial({ jsonlText: jsonlFor(), ledgerCsvText: ledgerFor() });
  material.packSha256 = "pack-test";
  const fetchedAt = new Date().toISOString();
  const endpoint = (data) => ({ status: "OK", httpStatus: 200, fetchedAt, data });
  const network = {
    endpoints: Object.fromEntries(["intent", "pool", "mine", "resolver", "family", "child"].map((key) => [
      key,
      endpoint(key === "mine" ? { count: 3, rows: [{ status: "eligible" }, { status: "eligible" }, { status: "eligible" }] } :
        key === "pool" ? { eligible_submitters: 4, min_submitters: 5 } :
        key === "resolver" ? { resolve: { served_by: "GENERIC", generic_fallback: true } } : {})
    ]))
  };
  const otherBatch = {
    batchId: "batch_other_package",
    candidatePackSha256: "another-pack",
    candidateCount: 1,
    currentState: "ELIGIBLE",
    receipt: { storedCount: 1 },
    correlatedProtocolRows: [{ status: "eligible" }]
  };
  const result = deriveReadiness({ material, quality: { status: "PASS", checkedPairs: 2, inputSha256: "pack-test" }, network, submissionBatches: [otherBatch] });
  assert.equal(result.layers.find((layer) => layer.id === "own-eligibility").status, "BLOCKED");
  assert.equal(result.evidence.submissionBatch, null);
});


test("readiness keeps exact-order official PASS separate from an order-sensitive sample", () => {
  const material = validateMaterial({ jsonlText: jsonlFor(), ledgerCsvText: ledgerFor() });
  material.packSha256 = "pack-test";
  const fetchedAt = new Date().toISOString();
  const endpoint = (data) => ({ status: "OK", httpStatus: 200, fetchedAt, data });
  const network = {
    endpoints: Object.fromEntries(["intent", "pool", "mine", "resolver", "family", "child"].map((key) => [
      key,
      endpoint(key === "mine" ? { count: 2, rows: [{ status: "eligible" }, { status: "eligible" }] } :
        key === "pool" ? { eligible_submitters: 4, min_submitters: 5, active_snapshot: { rows: 366, submitters: 4 } } :
        key === "resolver" ? { resolve: { served_by: "GENERIC", generic_fallback: true } } : {})
    ]))
  };
  const quality = {
    runId: "official-1",
    status: "PASS",
    checkedPairs: 2,
    inputSha256: "pack-test",
    orderSensitivity: {
      inputSha256: "pack-test",
      status: "ORDER_SENSITIVE",
      passCount: 8,
      failCount: 2,
      errorCount: 0,
      totalRuns: 10,
      surfaceProbeRange: { min: 56.7, max: 74.4, samples: 10 }
    }
  };
  const result = deriveReadiness({ material, quality, network });
  assert.equal(result.layers.find((layer) => layer.id === "official-quality").status, "PASS");
  const stability = result.layers.find((layer) => layer.id === "quality-stability");
  assert.equal(stability.status, "PARTIAL");
  assert.match(stability.reason, /8\/10 deterministic permutations passed; 2 failed/);
  assert.match(result.measurement.reason, /row-order\/split sensitivity diagnostic/);
  assert.equal(result.evidence.orderSensitivity.failCount, 2);
});

test("readiness describes clean permutation samples as sampled evidence, not proof of stability", () => {
  const material = validateMaterial({ jsonlText: jsonlFor(), ledgerCsvText: ledgerFor() });
  material.packSha256 = "pack-test";
  const fetchedAt = new Date().toISOString();
  const endpoint = (data) => ({ status: "OK", httpStatus: 200, fetchedAt, data });
  const network = {
    endpoints: Object.fromEntries(["intent", "pool", "mine", "resolver", "family", "child"].map((key) => [
      key,
      endpoint(key === "mine" ? { count: 2, rows: [{ status: "eligible" }, { status: "eligible" }] } :
        key === "pool" ? { eligible_submitters: 5, min_submitters: 5, active_snapshot: { rows: 366, submitters: 5 } } :
        key === "resolver" ? { resolve: { served_by: "CANONICAL", generic_fallback: false } } :
        key === "family" || key === "child" ? { count: 1 } : {})
    ]))
  };
  const quality = {
    status: "PASS", checkedPairs: 2, inputSha256: "pack-test",
    orderSensitivity: {
      inputSha256: "pack-test", status: "NO_FAILURES_IN_SAMPLED_ORDERS",
      passCount: 10, failCount: 0, errorCount: 0, totalRuns: 10
    }
  };
  const result = deriveReadiness({ material, quality, network });
  const stability = result.layers.find((layer) => layer.id === "quality-stability");
  assert.equal(stability.status, "PASS");
  assert.match(stability.reason, /not proof of order independence/);
});
