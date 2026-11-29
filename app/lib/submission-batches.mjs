import { createHash } from "node:crypto";

const HASH_RE = /^[a-f0-9]{64}$/i;
const ADDRESS_RE = /^0x[a-f0-9]{40}$/i;

function digest(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function normalizeHash(value) {
  return typeof value === "string" && HASH_RE.test(value) ? value.toLowerCase() : null;
}

function normalizeAddress(value) {
  return typeof value === "string" && ADDRESS_RE.test(value) ? value.toLowerCase() : null;
}

function endpointSubmitter(url) {
  try {
    return normalizeAddress(new URL(url).searchParams.get("submitter"));
  } catch {
    return null;
  }
}

function safeProtocolRow(row) {
  return {
    rowHash: normalizeHash(row?.row_hash),
    caseId: normalizeHash(row?.case_id),
    status: String(row?.status || "unknown").toLowerCase(),
    provenanceClass: String(row?.provenance_class || "unknown").toLowerCase(),
    createdAt: row?.created_at ?? null,
    updatedAt: row?.updated_at ?? null,
    statusHistory: []
  };
}

function countStatuses(rows) {
  return (rows || []).reduce((counts, row) => {
    const status = String(row.status || "unknown").toLowerCase();
    counts[status] = (counts[status] || 0) + 1;
    return counts;
  }, {});
}

function deriveObservedState(rows, receipt) {
  if (rows.some((row) => row.latestReadbackStatus === "NOT_RETURNED")) return "READBACK_INCONSISTENT";
  if (!rows.length && Number(receipt?.storedCount || 0) === 0) return "NO_NEW_ROWS_EXPECTED";
  const statuses = rows.map((row) => String(row.status || "unknown").toLowerCase());
  if (statuses.length && statuses.every((status) => status === "eligible")) return "ELIGIBLE";
  if (statuses.some((status) => status === "admitted")) return "ADMITTED";
  if (statuses.some((status) => status === "rejected")) return "REJECTED";
  if (statuses.some((status) => status === "eligible")) return "PARTIALLY_ELIGIBLE";
  return "RECEIPT_RECORDED_PENDING_READBACK";
}

export function fingerprintSubmissionRow(row) {
  const canonical = JSON.stringify({
    intent_id: String(row?.intent_id ?? row?.intentId ?? ""),
    label_kind: String(row?.label_kind ?? row?.labelKind ?? "preference_pair"),
    prompt: String(row?.prompt ?? "").trim(),
    chosen: String(row?.chosen ?? "").trim(),
    rejected: String(row?.rejected ?? "").trim()
  });
  return digest(canonical);
}

export function submissionBatchId({ intentId, sourcePackSha256, candidatePackSha256 }) {
  const sourceHash = normalizeHash(sourcePackSha256);
  const candidateHash = normalizeHash(candidatePackSha256);
  if (!intentId || !sourceHash || !candidateHash) {
    throw new Error("A batch requires an Intent and valid source/candidate SHA-256 hashes.");
  }
  return "batch_" + digest([String(intentId), sourceHash, candidateHash].join("\n")).slice(0, 24);
}

export function createSubmissionBatch({
  intentId,
  sourcePackSha256,
  candidatePackSha256,
  candidates,
  sourceRowIds = [],
  submitter = null,
  baselineSnapshot = null,
  preparedAt = new Date().toISOString()
}) {
  if (!Array.isArray(candidates) || candidates.length < 1) {
    throw new Error("A submission batch must contain at least one candidate row.");
  }
  const sourceHash = normalizeHash(sourcePackSha256);
  const candidateHash = normalizeHash(candidatePackSha256);
  if (!intentId || !sourceHash || !candidateHash) {
    throw new Error("A batch requires an Intent and valid source/candidate SHA-256 hashes.");
  }
  const expectedSubmitter = normalizeAddress(submitter);
  const mineEndpoint = baselineSnapshot?.endpoints?.mine;
  const mineData = mineEndpoint?.data;
  const endpointAddress = endpointSubmitter(mineEndpoint?.url);
  const baselineRows = Array.isArray(mineData?.rows) ? mineData.rows : [];
  const baselineHashes = [...new Set(baselineRows.map((row) => normalizeHash(row?.row_hash)).filter(Boolean))];
  const baselineUsable = mineEndpoint?.status === "OK" &&
    expectedSubmitter && endpointAddress === expectedSubmitter &&
    baselineSnapshot?.snapshotId && baselineSnapshot?.fetchedAt &&
    baselineHashes.length === baselineRows.length;

  const batchId = submissionBatchId({
    intentId, sourcePackSha256: sourceHash, candidatePackSha256: candidateHash
  });

  return {
    schemaVersion: 1,
    batchId,
    intentId: String(intentId),
    sourcePackSha256: sourceHash,
    candidatePackSha256: candidateHash,
    candidateCount: candidates.length,
    preparedAt,
    expectedSubmitter,
    localRows: candidates.map((row, index) => ({
      ordinal: index + 1,
      sourceRowId: sourceRowIds[index] == null ? null : String(sourceRowIds[index]),
      fingerprint: fingerprintSubmissionRow(row),
      protocolRowHash: null,
      identityStatus: "UNVERIFIED"
    })),
    baseline: baselineUsable ? {
      snapshotId: baselineSnapshot.snapshotId,
      fetchedAt: baselineSnapshot.fetchedAt,
      submitter: expectedSubmitter,
      rowHashes: baselineHashes
    } : null,
    receipt: null,
    currentState: "PREPARED",
    correlationStatus: "NOT_SUBMITTED",
    identityStatus: "UNVERIFIED",
    correlatedProtocolRows: [],
    unattributedDeltaRows: [],
    observations: [],
    lastObservedAt: null
  };
}

export function validateSubmissionReceipt(batch, input, recordedAt = new Date().toISOString()) {
  const fields = ["storedCount", "duplicateCount", "refusedCount"];
  const counts = {};
  const issues = [];
  for (const field of fields) {
    const value = input?.[field];
    const number = value === "" || value == null ? NaN : Number(value);
    if (!Number.isInteger(number) || number < 0) {
      issues.push({ field, message: "Enter a whole number greater than or equal to zero." });
    } else {
      counts[field] = number;
    }
  }
  const submitter = normalizeAddress(input?.submitter);
  if (!submitter) issues.push({ field: "submitter", message: "Enter the 0x address shown as the Anjoman submission signer." });
  const evidenceNote = String(input?.evidenceNote || "").trim();
  if (evidenceNote.length > 500) issues.push({ field: "evidenceNote", message: "Keep the receipt note under 500 characters." });
  if (issues.length) return { ok: false, issues };

  const reportedCount = counts.storedCount + counts.duplicateCount + counts.refusedCount;
  if (reportedCount > batch.candidateCount) {
    return { ok: false, issues: [{ field: "counts", message: "Stored, duplicate and refused counts cannot exceed the prepared batch size." }] };
  }
  const submittedAt = input?.submittedAt ? new Date(input.submittedAt) : null;
  if (input?.submittedAt && Number.isNaN(submittedAt.getTime())) {
    return { ok: false, issues: [{ field: "submittedAt", message: "Submission time must be a valid date/time." }] };
  }

  const receipt = {
    recordedAt,
    submittedAt: submittedAt ? submittedAt.toISOString() : null,
    submitter,
    expectedSubmitterMatch: batch.expectedSubmitter ? submitter === batch.expectedSubmitter : null,
    storedCount: counts.storedCount,
    duplicateCount: counts.duplicateCount,
    refusedCount: counts.refusedCount,
    reportedCount,
    completeness: reportedCount === batch.candidateCount ? "COMPLETE" : "PARTIAL",
    source: "USER_RECORDED_FROM_ANJOMAN_UI",
    verification: "USER_REPORTED_NOT_CRYPTOGRAPHICALLY_VERIFIED",
    evidenceNote: evidenceNote || null
  };
  return { ok: true, receipt };
}

export function reconcileSubmissionBatch(batch, snapshot, observedAt = snapshot?.fetchedAt || new Date().toISOString()) {
  if (!batch?.receipt) return null;
  const mineEndpoint = snapshot?.endpoints?.mine;
  if (mineEndpoint?.status !== "OK" || !Array.isArray(mineEndpoint?.data?.rows)) {
    return {
      snapshotId: snapshot?.snapshotId ?? null,
      observedAt,
      correlation: "NETWORK_READ_UNAVAILABLE",
      currentState: batch.currentState,
      identityStatus: "UNVERIFIED",
      reason: "A successful own-row readback is required for batch reconciliation."
    };
  }

  const receiptAddress = normalizeAddress(batch.receipt.submitter);
  const endpointAddress = endpointSubmitter(mineEndpoint.url);
  if (!receiptAddress || endpointAddress !== receiptAddress) {
    return {
      snapshotId: snapshot?.snapshotId ?? null,
      observedAt,
      correlation: "SUBMITTER_MISMATCH",
      currentState: batch.currentState,
      identityStatus: "UNVERIFIED",
      reason: "The live own-row endpoint does not query the submitter recorded in this batch receipt."
    };
  }

  const currentRows = mineEndpoint.data.rows;
  const currentByHash = new Map(
    currentRows.map((row) => [normalizeHash(row?.row_hash), row]).filter(([hash]) => hash)
  );

  // Once a delta has been count-correlated, follow only those protocol row hashes.
  // This also supports imported historical batches without a retained pre-upload baseline.
  if (Array.isArray(batch.correlatedProtocolRows) && batch.correlatedProtocolRows.length > 0) {
    const tracked = batch.correlatedProtocolRows.map((previous) => {
      const current = currentByHash.get(previous.rowHash);
      if (!current) return { ...previous, status: "not_returned", lastSeenAt: observedAt, latestReadbackStatus: "NOT_RETURNED" };
      const nextStatus = String(current.status || "unknown").toLowerCase();
      const history = [...(previous.statusHistory || [])];
      const lastStatus = history.at(-1)?.status ?? previous.status;
      if (nextStatus !== lastStatus) {
        history.push({ snapshotId: snapshot.snapshotId, observedAt, status: nextStatus });
      } else if (!history.length) {
        history.push({ snapshotId: snapshot.snapshotId, observedAt, status: nextStatus });
      }
      return {
        ...previous,
        caseId: normalizeHash(current.case_id) || previous.caseId,
        status: nextStatus,
        provenanceClass: String(current.provenance_class || previous.provenanceClass || "unknown").toLowerCase(),
        updatedAt: current.updated_at ?? previous.updatedAt,
        latestReadbackStatus: "PRESENT",
        lastSeenAt: observedAt,
        statusHistory: history
      };
    });
    return {
      snapshotId: snapshot.snapshotId,
      observedAt,
      baselineSnapshotId: batch.baseline?.snapshotId ?? null,
      correlation: "TRACKED_ROWS_REFRESHED",
      currentState: deriveObservedState(tracked, batch.receipt),
      identityStatus: "UNVERIFIED",
      deltaCountFromBaseline: null,
      removedBaselineRows: null,
      rowStateCounts: countStatuses(tracked),
      correlatedProtocolRows: tracked,
      unattributedDeltaRows: []
    };
  }

  if (!batch.baseline || batch.baseline.submitter !== receiptAddress) {
    return {
      snapshotId: snapshot?.snapshotId ?? null,
      observedAt,
      correlation: "BASELINE_UNAVAILABLE",
      currentState: "RECEIPT_RECORDED_UNCORRELATED",
      identityStatus: "UNVERIFIED",
      reason: "No matching pre-submission own-row baseline was captured; row deltas cannot be attributed to this batch."
    };
  }

  const baselineHashes = new Set(batch.baseline.rowHashes);
  const removedBaselineRows = batch.baseline.rowHashes.filter((hash) => !currentByHash.has(hash));
  const newRows = currentRows.filter((row) => {
    const hash = normalizeHash(row?.row_hash);
    return hash && !baselineHashes.has(hash);
  }).map(safeProtocolRow);
  const storedCount = Number(batch.receipt.storedCount || 0);
  const countMatches = newRows.length === storedCount;
  const baselineStable = removedBaselineRows.length === 0;
  let correlation = "COUNT_MISMATCH";
  let currentState = "READBACK_DELTA_MISMATCH";
  let correlatedProtocolRows = [];
  let unattributedDeltaRows = newRows;

  if (!baselineStable) {
    correlation = "BASELINE_ROWS_MISSING";
    currentState = "READBACK_INCONSISTENT";
  } else if (countMatches && storedCount === 0) {
    correlation = "COUNT_MATCHED";
    currentState = "NO_NEW_ROWS_EXPECTED";
    unattributedDeltaRows = [];
  } else if (countMatches) {
    correlation = "COUNT_MATCHED";
    correlatedProtocolRows = newRows.map((row) => ({
      ...row,
      firstSeenAt: observedAt,
      lastSeenAt: observedAt,
      latestReadbackStatus: "PRESENT",
      statusHistory: [{ snapshotId: snapshot.snapshotId, observedAt, status: row.status }]
    }));
    unattributedDeltaRows = [];
    currentState = deriveObservedState(correlatedProtocolRows, batch.receipt);
  } else if (newRows.length === 0 && storedCount > 0) {
    correlation = "PENDING_READBACK";
    currentState = "RECEIPT_RECORDED_PENDING_READBACK";
  }

  return {
    snapshotId: snapshot.snapshotId,
    observedAt,
    baselineSnapshotId: batch.baseline.snapshotId,
    correlation,
    currentState,
    identityStatus: "UNVERIFIED",
    deltaCountFromBaseline: newRows.length,
    storedCount,
    removedBaselineRows: removedBaselineRows.length,
    rowStateCounts: countStatuses(newRows),
    correlatedProtocolRows,
    unattributedDeltaRows
  };
}

export function applySubmissionBatchEvent(batches, event) {
  const next = new Map(batches);
  const payload = event?.payload || {};
  if (["SUBMISSION_BATCH_IMPORTED", "SUBMISSION_BATCH_PREPARED"].includes(event?.type) && payload.batch?.batchId) {
    next.set(payload.batch.batchId, structuredClone(payload.batch));
    return next;
  }
  const batch = next.get(payload.batchId);
  if (!batch) return next;

  if (event.type === "SUBMISSION_RECEIPT_RECORDED") {
    batch.receipt = structuredClone(payload.receipt);
    batch.currentState = payload.receipt.completeness === "COMPLETE"
      ? "RECEIPT_RECORDED_PENDING_READBACK"
      : "RECEIPT_PARTIAL";
    batch.correlationStatus = "AWAITING_READBACK";
  } else if (event.type === "SUBMISSION_BATCH_RECONCILED") {
    const observation = structuredClone(payload.observation);
    if (!batch.observations.some((item) => item.snapshotId === observation.snapshotId)) {
      batch.observations.push(observation);
    }
    if (Array.isArray(observation.correlatedProtocolRows) && observation.correlatedProtocolRows.length) {
      batch.correlatedProtocolRows = observation.correlatedProtocolRows;
    }
    if (Array.isArray(observation.unattributedDeltaRows)) {
      batch.unattributedDeltaRows = observation.unattributedDeltaRows;
    }
    batch.currentState = observation.currentState;
    batch.correlationStatus = observation.correlation;
    batch.identityStatus = observation.identityStatus || "UNVERIFIED";
    batch.lastObservedAt = observation.observedAt;
  } else if (event.type === "SUBMISSION_BATCH_CANCELLED") {
    batch.currentState = "CANCELLED_NOT_SUBMITTED";
    batch.cancelledAt = payload.cancelledAt;
    batch.cancelReason = payload.reason || null;
  }
  return next;
}

export function buildSubmissionBatches(events = []) {
  let batches = new Map();
  for (const event of events) batches = applySubmissionBatchEvent(batches, event);
  return [...batches.values()].sort((a, b) => String(b.preparedAt).localeCompare(String(a.preparedAt)));
}

export function summarizeSubmissionBatches(batches = []) {
  const byState = (batches || []).reduce((counts, batch) => {
    const state = batch.currentState || "UNKNOWN";
    counts[state] = (counts[state] || 0) + 1;
    return counts;
  }, {});
  return {
    count: batches.length,
    pendingReceipts: batches.filter((batch) => batch.currentState === "PREPARED" && !batch.receipt).length,
    awaitingReadback: batches.filter((batch) => [
      "RECEIPT_RECORDED_PENDING_READBACK", "RECEIPT_PARTIAL", "RECEIPT_RECORDED_UNCORRELATED"
    ].includes(batch.currentState)).length,
    byState,
    batches
  };
}
