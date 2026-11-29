import test from "node:test";
import assert from "node:assert/strict";
import {
  createSubmissionBatch,
  fingerprintSubmissionRow,
  validateSubmissionReceipt,
  reconcileSubmissionBatch,
  applySubmissionBatchEvent,
  buildSubmissionBatches,
  summarizeSubmissionBatches
} from "../lib/submission-batches.mjs";

const submitter = "0x1111111111111111111111111111111111111111";
const sourceHash = "a".repeat(64);
const candidateHash = "b".repeat(64);
const baselineRows = [
  { row_hash: "1".repeat(64), case_id: "2".repeat(64), status: "eligible", provenance_class: "unverified" },
  { row_hash: "3".repeat(64), case_id: "4".repeat(64), status: "eligible", provenance_class: "unverified" }
];
const baseline = {
  snapshotId: "baseline-1",
  fetchedAt: "2026-11-14T01:00:00.000Z",
  endpoints: {
    mine: {
      status: "OK",
      url: "https://devnode.telegraphprotocol.com/api/evalpool/submissions/mine?submitter=" + submitter,
      data: { count: 2, rows: baselineRows }
    }
  }
};
const candidate = {
  intent_id: "WEB_SEARCH_GENERAL",
  label_kind: "preference_pair",
  prompt: "A new source-grounded question?",
  chosen: "A supported answer from the primary source.",
  rejected: "An unsupported alternative answer.",
  provenance: { source_kind: "llm", source_url: "https://example.com/source" }
};

function makeBatch(overrides = {}) {
  return createSubmissionBatch({
    intentId: "WEB_SEARCH_GENERAL",
    sourcePackSha256: sourceHash,
    candidatePackSha256: candidateHash,
    candidates: [candidate],
    sourceRowIds: ["11"],
    submitter,
    baselineSnapshot: baseline,
    preparedAt: "2026-11-14T02:00:00.000Z",
    ...overrides
  });
}

function receipt(batch, overrides = {}) {
  return validateSubmissionReceipt(batch, {
    submitter,
    storedCount: 1,
    duplicateCount: 0,
    refusedCount: 0,
    evidenceNote: "Anjoman UI showed 1 stored, 0 duplicates, 0 refused.",
    ...overrides
  }, "2026-11-14T02:05:00.000Z");
}

function currentSnapshot(status = "admitted", snapshotId = "current-1") {
  return {
    snapshotId,
    fetchedAt: "2026-11-14T02:10:00.000Z",
    endpoints: {
      mine: {
        status: "OK",
        url: "https://devnode.telegraphprotocol.com/api/evalpool/submissions/mine?submitter=" + submitter,
        data: {
          count: 3,
          rows: [
            ...baselineRows,
            { row_hash: "5".repeat(64), case_id: "6".repeat(64), status, provenance_class: "unverified",
              created_at: "2026-11-14T02:04:00.000Z", updated_at: "2026-11-14T02:04:00.000Z" }
          ]
        }
      }
    }
  };
}

test("batch identity is deterministic and local fingerprints do not expose row content", () => {
  const first = makeBatch();
  const second = makeBatch();
  assert.equal(first.batchId, second.batchId);
  assert.match(first.localRows[0].fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(first.localRows[0].sourceRowId, "11");
  assert.equal(first.localRows[0].protocolRowHash, null);
  assert.equal(first.identityStatus, "UNVERIFIED");
  assert.equal(JSON.stringify(first).includes(candidate.prompt), false);
  assert.equal(fingerprintSubmissionRow(candidate), first.localRows[0].fingerprint);
});

test("batch captures a matching pre-submission baseline without claiming row identity", () => {
  const batch = makeBatch();
  assert.equal(batch.baseline.snapshotId, "baseline-1");
  assert.deepEqual(batch.baseline.rowHashes, ["1".repeat(64), "3".repeat(64)]);
  assert.equal(batch.localRows[0].identityStatus, "UNVERIFIED");
});

test("batch refuses malformed hashes and empty candidate sets", () => {
  assert.throws(() => makeBatch({ sourcePackSha256: "bad" }), /valid source\/candidate/);
  assert.throws(() => makeBatch({ candidates: [] }), /at least one candidate/);
});

test("receipt validation requires integer counts and a valid signer address", () => {
  const batch = makeBatch();
  const invalid = receipt(batch, { storedCount: "1.5", submitter: "0x1234" });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.issues.some((issue) => issue.field === "storedCount"));
  assert.ok(invalid.issues.some((issue) => issue.field === "submitter"));
});

test("receipt rejects counts larger than the prepared batch", () => {
  const result = receipt(makeBatch(), { storedCount: 2 });
  assert.equal(result.ok, false);
  assert.match(result.issues[0].message, /exceed the prepared batch/);
});

test("valid receipt is explicitly user-reported and bound to the expected signer", () => {
  const result = receipt(makeBatch());
  assert.equal(result.ok, true);
  assert.equal(result.receipt.completeness, "COMPLETE");
  assert.equal(result.receipt.expectedSubmitterMatch, true);
  assert.equal(result.receipt.verification, "USER_REPORTED_NOT_CRYPTOGRAPHICALLY_VERIFIED");
});

test("readback count match correlates protocol rows but never claims canonical local identity", () => {
  const batch = makeBatch();
  batch.receipt = receipt(batch).receipt;
  const observation = reconcileSubmissionBatch(batch, currentSnapshot("admitted"));
  assert.equal(observation.correlation, "COUNT_MATCHED");
  assert.equal(observation.currentState, "ADMITTED");
  assert.equal(observation.correlatedProtocolRows.length, 1);
  assert.equal(observation.correlatedProtocolRows[0].rowHash, "5".repeat(64));
  assert.equal(observation.identityStatus, "UNVERIFIED");
});

test("later readback records admitted-to-eligible state transitions", () => {
  const batch = makeBatch();
  batch.receipt = receipt(batch).receipt;
  const first = reconcileSubmissionBatch(batch, currentSnapshot("admitted"));
  let events = new Map();
  events = applySubmissionBatchEvent(events, { type: "SUBMISSION_BATCH_PREPARED", payload: { batch } });
  events = applySubmissionBatchEvent(events, { type: "SUBMISSION_RECEIPT_RECORDED", payload: { batchId: batch.batchId, receipt: batch.receipt } });
  events = applySubmissionBatchEvent(events, { type: "SUBMISSION_BATCH_RECONCILED", payload: { batchId: batch.batchId, observation: first } });
  const tracked = events.get(batch.batchId);
  const secondSnapshot = currentSnapshot("eligible", "current-2");
  secondSnapshot.fetchedAt = "2026-11-15T01:00:00.000Z";
  const second = reconcileSubmissionBatch(tracked, secondSnapshot);
  assert.equal(second.currentState, "ELIGIBLE");
  assert.equal(second.correlation, "TRACKED_ROWS_REFRESHED");
  assert.deepEqual(second.rowStateCounts, { eligible: 1 });
  assert.equal(second.correlatedProtocolRows[0].statusHistory.length, 2);
  assert.equal(second.correlatedProtocolRows[0].statusHistory[1].status, "eligible");
});

test("a tracked row missing from a later readback cannot retain stale eligibility", () => {
  const batch = makeBatch();
  batch.receipt = receipt(batch).receipt;
  const first = reconcileSubmissionBatch(batch, currentSnapshot("eligible"));
  let events = new Map();
  events = applySubmissionBatchEvent(events, { type: "SUBMISSION_BATCH_PREPARED", payload: { batch } });
  events = applySubmissionBatchEvent(events, { type: "SUBMISSION_RECEIPT_RECORDED", payload: { batchId: batch.batchId, receipt: batch.receipt } });
  events = applySubmissionBatchEvent(events, { type: "SUBMISSION_BATCH_RECONCILED", payload: { batchId: batch.batchId, observation: first } });
  const later = currentSnapshot("eligible", "current-missing");
  later.endpoints.mine.data.rows = baselineRows;
  const observation = reconcileSubmissionBatch(events.get(batch.batchId), later);
  assert.equal(observation.currentState, "READBACK_INCONSISTENT");
  assert.equal(observation.correlatedProtocolRows[0].status, "not_returned");
  assert.equal(observation.correlatedProtocolRows[0].latestReadbackStatus, "NOT_RETURNED");
});

test("baseline absence and submitter mismatch remain uncorrelated", () => {
  const noBaseline = makeBatch({ baselineSnapshot: null });
  noBaseline.receipt = receipt(noBaseline).receipt;
  assert.equal(reconcileSubmissionBatch(noBaseline, currentSnapshot()).correlation, "BASELINE_UNAVAILABLE");

  const mismatch = makeBatch();
  mismatch.receipt = receipt(mismatch).receipt;
  const wrong = currentSnapshot();
  wrong.endpoints.mine.url = "https://devnode.telegraphprotocol.com/api/evalpool/submissions/mine?submitter=0x0000000000000000000000000000000000000001";
  assert.equal(reconcileSubmissionBatch(mismatch, wrong).correlation, "SUBMITTER_MISMATCH");
});

test("delta mismatch is retained as unattributed rather than assigned to a batch", () => {
  const batch = makeBatch();
  batch.receipt = receipt(batch).receipt;
  const snapshot = currentSnapshot();
  snapshot.endpoints.mine.data.rows.push({
    row_hash: "7".repeat(64), case_id: "8".repeat(64), status: "admitted", provenance_class: "unverified"
  });
  const observation = reconcileSubmissionBatch(batch, snapshot);
  assert.equal(observation.correlation, "COUNT_MISMATCH");
  assert.equal(observation.currentState, "READBACK_DELTA_MISMATCH");
  assert.equal(observation.correlatedProtocolRows.length, 0);
  assert.equal(observation.unattributedDeltaRows.length, 2);
});

test("audit events reconstruct persistent batches and their receipt/readback state", () => {
  const batch = makeBatch();
  const recorded = receipt(batch).receipt;
  const observation = reconcileSubmissionBatch({ ...batch, receipt: recorded }, currentSnapshot());
  const events = [
    { type: "SUBMISSION_BATCH_PREPARED", payload: { batch } },
    { type: "SUBMISSION_RECEIPT_RECORDED", payload: { batchId: batch.batchId, receipt: recorded } },
    { type: "SUBMISSION_BATCH_RECONCILED", payload: { batchId: batch.batchId, observation } }
  ];
  const batches = buildSubmissionBatches(events);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].currentState, "ADMITTED");
  assert.equal(batches[0].receipt.storedCount, 1);
  assert.equal(summarizeSubmissionBatches(batches).byState.ADMITTED, 1);
});
