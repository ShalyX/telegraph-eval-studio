import { createHash, randomUUID } from "node:crypto";

const SOURCE_ROLES = new Set([
  "ORIGINATING_PRIMARY",
  "OFFICIAL_RECORD",
  "INDEPENDENT_SECONDARY",
  "OTHER"
]);
const ASSESSMENTS = new Set([
  "SUPPORTS",
  "PARTIALLY_SUPPORTS",
  "CONTRADICTS",
  "NOT_ESTABLISHED",
  "CONFLICTS"
]);
const DECISIONS = new Set(["KEEP", "REWRITE", "REJECT", "HOLD"]);

function clean(value, max = 6000) {
  return String(value ?? "").trim().slice(0, max);
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function normalizePrompt(value) {
  return clean(value, 1200).normalize("NFKC").toLocaleLowerCase("en-US").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function validateSourceReviewInput(body, { row, packSha256, now = new Date().toISOString() }) {
  const issues = [];
  const add = (field, message) => issues.push({ field, message });
  const rowId = clean(body.rowId, 80);

  if (!row || rowId !== String(row.rowId)) add("rowId", "The selected row does not belong to the current material package.");
  if (body.packSha256 !== packSha256) add("packSha256", "The material package changed. Reload the row before saving evidence.");

  const sourceUrl = clean(body.sourceUrl, 2048);
  try {
    const parsed = new URL(sourceUrl);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("unsafe");
  } catch {
    add("sourceUrl", "Source URL must be a valid HTTPS URL without embedded credentials.");
  }

  const sourceTitle = clean(body.sourceTitle, 300);
  const publisher = clean(body.publisher, 180);
  const sourceRole = clean(body.sourceRole, 40);
  const publishedAt = clean(body.publishedAt, 40);
  const locator = clean(body.locator, 500);
  const claim = clean(body.claim, 1200);
  const excerpt = clean(body.excerpt, 6000);
  const assessment = clean(body.assessment, 40);
  const decision = clean(body.decision, 20);
  const reviewer = clean(body.reviewer, 160);
  const reviewerConfirmed = body.reviewerConfirmed === true;
  const reviewNotes = clean(body.reviewNotes, 2000);
  const candidatePrompt = clean(body.candidatePrompt, 1200);
  const candidateChosen = clean(body.candidateChosen, 5000);
  const candidateRejected = clean(body.candidateRejected, 5000);

  if (sourceTitle.length < 3) add("sourceTitle", "Enter the source page title.");
  if (publisher.length < 2) add("publisher", "Enter the publisher or issuing organisation.");
  if (!SOURCE_ROLES.has(sourceRole)) add("sourceRole", "Choose the source's role; do not infer independence from a different domain.");
  if (publishedAt && !/^\d{4}-\d{2}-\d{2}$/.test(publishedAt)) add("publishedAt", "Publication date must use YYYY-MM-DD.");
  if (locator.length < 3) add("locator", "Enter a section heading, paragraph, table, page or other precise locator.");
  if (claim.length < 10) add("claim", "Describe one specific factual claim being checked.");
  if (!ASSESSMENTS.has(assessment)) add("assessment", "Choose an evidence assessment.");
  if (!DECISIONS.has(decision)) add("decision", "Choose a review decision.");
  if (assessment !== "NOT_ESTABLISHED" && excerpt.length < 30) {
    add("excerpt", "Capture at least 30 characters of the relevant source passage.");
  }
  if (decision === "REWRITE") {
    if (candidatePrompt && candidatePrompt.length < 10) add("candidatePrompt", "A new prompt must contain at least 10 characters.");
    if (candidatePrompt && normalizePrompt(candidatePrompt) === normalizePrompt(row.prompt)) {
      add("candidatePrompt", "A submission prompt must be genuinely new, not a reworded copy of the original prompt.");
    }
    if (candidateChosen.length < 20) add("candidateChosen", "A rewritten chosen answer is required.");
    if (candidateRejected.length < 20) add("candidateRejected", "A rewritten rejected answer is required.");
    if (candidateChosen && candidateRejected && candidateChosen === candidateRejected) {
      add("candidateRejected", "Chosen and rejected answers must be meaningfully different.");
    }
    if (assessment !== "SUPPORTS") add("assessment", "The captured passage must directly support the proposed rewritten chosen answer before it can become a candidate.");
  }
  if (decision === "KEEP" && assessment !== "SUPPORTS") {
    add("assessment", "Keep is allowed only when the evidence directly supports the checked claim.");
  }
  if (decision === "REJECT" && !["CONTRADICTS", "NOT_ESTABLISHED", "CONFLICTS"].includes(assessment)) {
    add("assessment", "Reject requires contradictory, conflicting or unestablished evidence.");
  }
  if (reviewerConfirmed) {
    if (reviewer.length < 2) add("reviewer", "Name the person who opened and checked the source.");
    if (reviewNotes.length < 10) add("reviewNotes", "Record why the excerpt and locator support the decision.");
    if (decision === "HOLD") add("reviewerConfirmed", "A held item cannot be marked as source-checked.");
  }

  if (issues.length) return { ok: false, issues };

  const status = !reviewerConfirmed
    ? "EVIDENCE_CAPTURED"
    : decision === "KEEP"
      ? "SOURCE_CHECKED"
      : decision === "REWRITE"
        ? "CANDIDATE_READY"
        : decision === "REJECT"
          ? "PAIR_REJECTED"
          : "ON_HOLD";

  const record = {
    schemaVersion: 1,
    reviewId: randomUUID(),
    rowId,
    packSha256,
    createdAt: now,
    source: {
      url: sourceUrl,
      title: sourceTitle,
      publisher,
      role: sourceRole,
      publishedAt: publishedAt || null,
      retrievedAt: now,
      locator,
      evidenceNote: excerpt,
      evidenceNoteSha256: digest(excerpt)
    },
    claim,
    assessment,
    decision,
    reviewer: reviewer || null,
    reviewerConfirmed,
    reviewNotes,
    candidate: decision === "REWRITE"
      ? { prompt: candidatePrompt || null, chosen: candidateChosen, rejected: candidateRejected }
      : decision === "KEEP"
        ? { chosen: row.chosen, rejected: row.rejected }
        : null,
    status,
    protocolProvenance: "UNVERIFIED"
  };

  return { ok: true, record };
}

export function summarizeSourceReviews(rows, events = [], packSha256 = null) {
  const latest = new Map();
  let staleEvents = 0;
  for (const event of events) {
    const record = event?.payload?.record;
    if (!record?.rowId) continue;
    if (record.packSha256 !== packSha256) {
      staleEvents += 1;
      continue;
    }
    const rowId = String(record.rowId);
    const previous = latest.get(rowId);
    const sources = previous
      ? [...(previous.sources || (previous.source ? [previous.source] : []))]
      : [];
    if (record.source) {
      const existingIndex = sources.findIndex((item) => item.url === record.source.url);
      if (existingIndex >= 0) sources[existingIndex] = record.source;
      else sources.push(record.source);
    }
    const merged = {
      ...(previous || {}),
      ...record,
      sources,
      seq: event.seq,
      eventHash: event.hash
    };
    latest.set(rowId, merged);
  }

  const byRow = {};
  for (const row of rows || []) {
    const review = latest.get(String(row.rowId));
    byRow[String(row.rowId)] = review || {
      rowId: String(row.rowId),
      status: "NOT STARTED",
      reviewerConfirmed: false,
      decision: null,
      source: null
    };
  }

  const values = Object.values(byRow);
  const count = (status) => values.filter((item) => item.status === status).length;
  const candidateRows = values.filter((item) =>
    item.status === "CANDIDATE_READY" || item.status === "SOURCE_CHECKED"
  ).length;

  return {
    packSha256,
    byRow,
    summary: {
      totalRows: values.length,
      notStarted: count("NOT STARTED"),
      evidenceCaptured: count("EVIDENCE_CAPTURED"),
      sourceChecked: count("SOURCE_CHECKED"),
      candidateReady: count("CANDIDATE_READY"),
      rewriteDrafts: values.filter((item) => item.decision === "REWRITE" && item.reviewerConfirmed !== true).length,
      sourceEvidenceCount: values.reduce((sum, item) => sum + (item.sources?.length || (item.source ? 1 : 0)), 0),
      rowsWithMultipleSources: values.filter((item) => (item.sources?.length || (item.source ? 1 : 0)) > 1).length,
      pairRejected: count("PAIR_REJECTED"),
      onHold: values.filter((item) => item.decision === "HOLD").length,
      staleEvents,
      exportableCandidates: candidateRows
    }
  };
}

export function buildSourceReviewedCandidates(rows, sourceReviews) {
  const candidates = [];
  for (const row of rows || []) {
    const review = sourceReviews?.byRow?.[String(row.rowId)];
    const sources = review?.sources || (review?.source ? [review.source] : []);
    if (!review || !["SOURCE_CHECKED", "CANDIDATE_READY"].includes(review.status) ||
        review.reviewerConfirmed !== true || review.assessment !== "SUPPORTS" ||
        !sources.length || sources.some((source) => !source.evidenceNoteSha256 || !source.locator)) continue;

    const prompt = review.candidate?.prompt || row.prompt;
    const chosen = review.candidate?.chosen || row.chosen;
    const rejected = review.candidate?.rejected || row.rejected;
    if (!prompt || !chosen || !rejected || chosen === rejected) continue;

    candidates.push({
      intent_id: row.intentId,
      label_kind: row.labelKind || "preference_pair",
      prompt,
      chosen,
      rejected,
      provenance: row.provenance
    });
  }
  return candidates;
}

export function buildNewPromptSubmissionCandidates(rows, sourceReviews) {
  const originalPrompts = new Set((rows || []).map((row) => normalizePrompt(row.prompt)).filter(Boolean));
  const seenPrompts = new Set(originalPrompts);
  const candidates = [];
  for (const row of rows || []) {
    const review = sourceReviews?.byRow?.[String(row.rowId)];
    if (!review || review.decision !== "REWRITE" || review.status !== "CANDIDATE_READY" ||
        review.reviewerConfirmed !== true || review.assessment !== "SUPPORTS" ||
        typeof review.candidate?.prompt !== "string") continue;
    const prompt = review.candidate.prompt.trim();
    const key = normalizePrompt(prompt);
    if (prompt.length < 10 || !key || seenPrompts.has(key)) continue;
    const candidate = buildSourceReviewedCandidates([row], sourceReviews)[0];
    if (!candidate || normalizePrompt(candidate.prompt) !== key) continue;
    candidates.push(candidate);
    seenPrompts.add(key);
  }
  return candidates;
}

export function findSourceRowForCandidate(rows, sourceReviews, candidate) {
  const matches = (rows || []).filter((row) => {
    const review = sourceReviews?.byRow?.[String(row.rowId)];
    if (!review) return false;
    const prompt = review.candidate?.prompt || row.prompt;
    const chosen = review.candidate?.chosen || row.chosen;
    const rejected = review.candidate?.rejected || row.rejected;
    return prompt === candidate?.prompt &&
      chosen === candidate?.chosen &&
      rejected === candidate?.rejected &&
      row.intentId === candidate?.intent_id;
  });
  return matches.length === 1 ? matches[0] : null;
}
