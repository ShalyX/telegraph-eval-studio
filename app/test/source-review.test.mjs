import test from "node:test";
import assert from "node:assert/strict";
import {
  validateSourceReviewInput, summarizeSourceReviews, buildSourceReviewedCandidates, buildNewPromptSubmissionCandidates, findSourceRowForCandidate
} from "../lib/source-review.mjs";

const row = {
  rowId: "1",
  intentId: "WEB_SEARCH_GENERAL",
  labelKind: "preference_pair",
  prompt: "Which supplier is named in the announcement?",
  chosen: "The issuer names Supplier A in the official announcement.",
  rejected: "The issuer names Supplier B in the official announcement.",
  provenance: { source_kind: "llm", source_url: "https://example.com/source" }
};
const packSha256 = "a".repeat(64);
const base = {
  rowId: "1",
  packSha256,
  sourceUrl: "https://example.com/source",
  sourceTitle: "Official supplier announcement",
  publisher: "Example Corp",
  sourceRole: "ORIGINATING_PRIMARY",
  publishedAt: "2026-11-12",
  locator: "Section: Supply chain expansion",
  claim: "The issuer names Supplier A as the substrate partner.",
  excerpt: "The company today announced that Supplier A will provide substrate capacity for the next generation product.",
  assessment: "SUPPORTS",
  decision: "KEEP",
  reviewer: "Human reviewer",
  reviewerConfirmed: true,
  reviewNotes: "I opened the issuer page and checked the named supplier and section against the chosen answer."
};

test("source review requires an exact current package binding and direct evidence", () => {
  const valid = validateSourceReviewInput(base, { row, packSha256 });
  assert.equal(valid.ok, true);
  assert.equal(valid.record.status, "SOURCE_CHECKED");
  assert.equal(valid.record.protocolProvenance, "UNVERIFIED");
  assert.ok(valid.record.source.evidenceNoteSha256);

  const stale = validateSourceReviewInput({ ...base, packSha256: "b".repeat(64) }, { row, packSha256 });
  assert.equal(stale.ok, false);
  assert.ok(stale.issues.some((issue) => issue.field === "packSha256"));
});

test("source review refuses weak evidence and unsafe URLs", () => {
  const weak = validateSourceReviewInput({
    ...base, sourceUrl: "http://example.com", excerpt: "Too short", assessment: "PARTIALLY_SUPPORTS"
  }, { row, packSha256 });
  assert.equal(weak.ok, false);
  assert.ok(weak.issues.some((issue) => issue.field === "sourceUrl"));
  assert.ok(weak.issues.some((issue) => issue.field === "excerpt"));
});

test("a rewrite candidate needs a supported new answer pair", () => {
  const invalid = validateSourceReviewInput({
    ...base, decision: "REWRITE", candidateChosen: "A new answer.", candidateRejected: "A new wrong answer."
  }, { row, packSha256 });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.issues.some((issue) => issue.field === "candidateChosen"));
  assert.ok(invalid.issues.some((issue) => issue.field === "candidateRejected"));

  const valid = validateSourceReviewInput({
    ...base,
    decision: "REWRITE",
    candidateChosen: "The issuer identifies Supplier A as the named substrate partner in its new expansion.",
    candidateRejected: "The issuer identifies Supplier B as the named substrate partner in its new expansion."
  }, { row, packSha256 });
  assert.equal(valid.ok, true);
  assert.equal(valid.record.status, "CANDIDATE_READY");
});

test("evidence capture alone never exports a candidate or upgrades protocol provenance", () => {
  const captured = validateSourceReviewInput({ ...base, reviewerConfirmed: false, reviewer: "", reviewNotes: "" }, { row, packSha256 });
  assert.equal(captured.ok, true);
  assert.equal(captured.record.status, "EVIDENCE_CAPTURED");

  const events = [{ seq: 1, hash: "hash-1", payload: { record: captured.record } }];
  const summary = summarizeSourceReviews([row], events, packSha256);
  assert.equal(summary.summary.evidenceCaptured, 1);
  assert.equal(buildSourceReviewedCandidates([row], summary).length, 0);
});

test("only reviewer-confirmed, directly supported rows enter a separate candidate package", () => {
  const checked = validateSourceReviewInput(base, { row, packSha256 });
  const events = [{ seq: 1, hash: "hash-1", payload: { record: checked.record } }];
  const summary = summarizeSourceReviews([row], events, packSha256);
  const candidates = buildSourceReviewedCandidates([row], summary);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].chosen, row.chosen);
  assert.equal(candidates[0].provenance.source_kind, "llm");
});

test("review evidence bound to a prior package becomes stale after material changes", () => {
  const checked = validateSourceReviewInput(base, { row, packSha256 });
  const events = [{ seq: 1, hash: "hash-1", payload: { record: checked.record } }];
  const summary = summarizeSourceReviews([row], events, "c".repeat(64));
  assert.equal(summary.summary.staleEvents, 1);
  assert.equal(summary.byRow["1"].status, "NOT STARTED");
});

test("multiple source records for one row are preserved as a single evidence trail", () => {
  const primary = validateSourceReviewInput({ ...base, reviewerConfirmed: false, reviewer: "", reviewNotes: "" }, { row, packSha256 });
  const secondary = validateSourceReviewInput({
    ...base,
    sourceUrl: "https://independent.example/report",
    sourceTitle: "Independent industry report",
    publisher: "Independent Industry Desk",
    sourceRole: "INDEPENDENT_SECONDARY",
    locator: "Supplier expansion section",
    excerpt: "Independent reporting describes the same supplier expansion and repeats the announced target.",
    decision: "HOLD",
    reviewerConfirmed: false,
    reviewer: "",
    reviewNotes: ""
  }, { row, packSha256 });
  const events = [
    { seq: 1, hash: "primary-hash", payload: { record: primary.record } },
    { seq: 2, hash: "secondary-hash", payload: { record: secondary.record } }
  ];
  const summary = summarizeSourceReviews([row], events, packSha256);
  assert.equal(summary.byRow["1"].sources.length, 2);
  assert.equal(summary.byRow["1"].sources[0].url, "https://example.com/source");
  assert.equal(summary.byRow["1"].sources[1].url, "https://independent.example/report");
  assert.equal(summary.summary.sourceEvidenceCount, 2);
  assert.equal(summary.summary.rowsWithMultipleSources, 1);
});
test("a confirmed rewrite persists a genuinely new prompt and creates a separate submission candidate", () => {
  const reviewed = validateSourceReviewInput({
    ...base,
    decision: "REWRITE",
    candidatePrompt: "Which company announced the new supplier capacity partnership?",
    candidateChosen: "The issuer announced a new supplier capacity partnership in its official statement.",
    candidateRejected: "The issuer announced a different supplier capacity partnership in its official statement."
  }, { row, packSha256 });
  assert.equal(reviewed.ok, true);
  assert.equal(reviewed.record.candidate.prompt, "Which company announced the new supplier capacity partnership?");
  const events = [{ seq: 1, hash: "rewrite-hash", payload: { record: reviewed.record } }];
  const summary = summarizeSourceReviews([row], events, packSha256);
  const candidates = buildNewPromptSubmissionCandidates([row], summary);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].prompt, reviewed.record.candidate.prompt);
  assert.equal(candidates[0].provenance.source_kind, "llm");
});

test("new-prompt submission blocks normalized copies of existing prompts", () => {
  const duplicate = validateSourceReviewInput({
    ...base,
    decision: "REWRITE",
    candidatePrompt: "WHICH SUPPLIER IS NAMED IN THE ANNOUNCEMENT!!!",
    candidateChosen: "The issuer identifies Supplier A as the named substrate partner.",
    candidateRejected: "The issuer identifies Supplier B as the named substrate partner."
  }, { row, packSha256 });
  assert.equal(duplicate.ok, false);
  assert.ok(duplicate.issues.some((issue) => issue.field === "candidatePrompt"));
});

test("a rewrite without a new prompt may be retained for local review but is not submission-ready", () => {
  const reviewed = validateSourceReviewInput({
    ...base,
    decision: "REWRITE",
    candidatePrompt: "",
    candidateChosen: "The issuer identifies Supplier A as the named substrate partner.",
    candidateRejected: "The issuer identifies Supplier B as the named substrate partner."
  }, { row, packSha256 });
  assert.equal(reviewed.ok, true);
  assert.equal(reviewed.record.candidate.prompt, null);
  const events = [{ seq: 1, hash: "local-only-hash", payload: { record: reviewed.record } }];
  const summary = summarizeSourceReviews([row], events, packSha256);
  assert.equal(buildNewPromptSubmissionCandidates([row], summary).length, 0);
});

test("new prompt is also blocked when it duplicates another row original prompt", () => {
  const otherRow = { ...row, rowId: "2", prompt: "Which agency issued the press release?" };
  const reviewed = validateSourceReviewInput({
    ...base,
    decision: "REWRITE",
    candidatePrompt: otherRow.prompt,
    candidateChosen: "The issuer identifies Supplier A as the named substrate partner.",
    candidateRejected: "The issuer identifies Supplier B as the named substrate partner."
  }, { row, packSha256 });
  assert.equal(reviewed.ok, true);
  const events = [{ seq: 1, hash: "cross-row-hash", payload: { record: reviewed.record } }];
  const summary = summarizeSourceReviews([row, otherRow], events, packSha256);
  assert.equal(buildNewPromptSubmissionCandidates([row, otherRow], summary).length, 0);
});


test("candidate export maps a rewritten prompt back to its original source row", () => {
  const reviewed = validateSourceReviewInput({
    ...base,
    decision: "REWRITE",
    candidatePrompt: "Which company announced the new supplier capacity partnership?",
    candidateChosen: "The issuer announced a new supplier capacity partnership in its official statement.",
    candidateRejected: "The issuer announced a different supplier capacity partnership in its official statement."
  }, { row, packSha256 });
  assert.equal(reviewed.ok, true);
  const events = [{ seq: 1, hash: "new-prompt-export-hash", payload: { record: reviewed.record } }];
  const summary = summarizeSourceReviews([row], events, packSha256);
  const candidates = buildSourceReviewedCandidates([row], summary);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].prompt, reviewed.record.candidate.prompt);
  assert.equal(findSourceRowForCandidate([row], summary, candidates[0])?.rowId, "1");
});
