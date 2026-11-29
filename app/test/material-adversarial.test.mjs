import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_INTENT, validateMaterial, parseCsv } from "../lib/core.mjs";

const row = (overrides = {}) => ({
  intent_id: DEFAULT_INTENT,
  label_kind: "preference_pair",
  prompt: "What is the current supplier capacity?",
  chosen: "The dated primary source states the current supplier capacity and its limits.",
  rejected: "A plausible but unsupported answer with no current source.",
  provenance: { source_kind: "llm", source_url: "https://example.org/source" },
  ...overrides
});
const jsonl = (rows) => rows.map((item) => JSON.stringify(item)).join("\n") + "\n";
const csv = (rows = [row()], options = {}) => {
  const headers = options.headers || [
    "row_id","coverage_cluster","h2_workflow","prompt","better_answer","worse_answer",
    "primary_source_url","source_kind","provenance_status","retrieved_on",
    "human_review_status","reviewer","review_notes"
  ];
  const values = rows.map((item, index) => [
    String(index + 1),"Supply chain","Current web search: company supply-chain mentions",
    item.prompt,item.chosen,item.rejected,"https://example.org/source","llm","UNVERIFIED",
    "2026-11-19","NOT REVIEWED","Pending","fixture"
  ]);
  const quote = (value) => '"' + String(value).replaceAll('"','""') + '"';
  return [headers.map(quote).join(","), ...values.map((record) => record.map(quote).join(","))].join("\n");
};

test("rejects non-object provenance and non-number margins", () => {
  const badProvenance = validateMaterial({ jsonlText: jsonl([row({ provenance: [] })]) });
  assert.ok(badProvenance.issues.some((issue) => issue.code === "invalid_provenance"));
  const badField = validateMaterial({ jsonlText: jsonl([row({ provenance: { source_kind: 4 } })]) });
  assert.ok(badField.issues.some((issue) => issue.code === "invalid_provenance_field"));
  const badMargin = validateMaterial({ jsonlText: jsonl([row({ margin: true })]) });
  assert.ok(badMargin.issues.some((issue) => issue.code === "invalid_margin"));
  const stringMargin = validateMaterial({ jsonlText: jsonl([row({ margin: "0.2" })]) });
  assert.ok(stringMargin.issues.some((issue) => issue.code === "invalid_margin"));
  const validMargin = validateMaterial({ jsonlText: jsonl([row({ margin: 0.2 })]) });
  assert.equal(validMargin.ok, true);
  const nestedProvenance = validateMaterial({ jsonlText: jsonl([row({ provenance: { source_kind: "llm", source_url: "https://example.org/source", extra: { nested: true } } })]) });
  assert.equal(nestedProvenance.ok, true);
  assert.equal(nestedProvenance.rows[0].provenance.extra.nested, true);
});

test("requires HTTPS provenance URLs and rejects embedded credentials or non-HTTPS schemes", () => {
  const credentials = validateMaterial({ jsonlText: jsonl([row({ provenance: { source_kind: "llm", source_url: "https://user:pass@example.org/source" } })]) });
  assert.ok(credentials.issues.some((issue) => issue.code === "invalid_provenance_url"));
  const insecure = validateMaterial({ jsonlText: jsonl([row({ provenance: { source_kind: "llm", source_url: "ftp://example.org/source" } })]) });
  assert.ok(insecure.issues.some((issue) => issue.code === "invalid_provenance_url"));
  const httpRejected = validateMaterial({ jsonlText: jsonl([row({ provenance: { source_kind: "human", source_url: "http://example.org/source" } })]) });
  assert.ok(httpRejected.issues.some((issue) => issue.code === "invalid_provenance_url"));
});

test("detects Unicode- and whitespace-normalized duplicate prompts", () => {
  const result = validateMaterial({
    jsonlText: jsonl([
      row({ prompt: "What is the current supplier capacity for Café?" }),
      row({ prompt: "What is the current supplier capacity for Cafe\u0301?", chosen: "A different chosen answer.", rejected: "A different rejected answer." })
    ])
  });
  assert.ok(result.issues.some((issue) => issue.code === "duplicate_prompt"));
});

test("allows repeated rejected answers at intake so the official dataset-quality gate can assess them", () => {
  const result = validateMaterial({
    jsonlText: jsonl([
      row({ prompt: "Question one?", rejected: "No current source supports this claim." }),
      row({ prompt: "Question two?", chosen: "A different chosen answer.", rejected: "No   current source supports this claim." })
    ])
  });
  assert.equal(result.ok, true, "repeated rejected answers are handled by the official dataset-quality gate, not material-integrity intake");
});

test("rejects identical chosen and rejected answers after normalization", () => {
  const result = validateMaterial({
    jsonlText: jsonl([row({ chosen: "The same answer.", rejected: "  The   same answer. " })])
  });
  assert.ok(result.issues.some((issue) => issue.code === "identical_pair_answers"));
});

test("CSV parser rejects malformed quotes, duplicate headers and row-width mismatches", () => {
  assert.throws(() => parseCsv('id,notes\n1,unquoted " quote\n'), /quote inside an unquoted field/i);
  assert.throws(() => parseCsv('id,notes\n"closed"tail,value\n'), /characters after a closing quote/i);
  assert.throws(() => parseCsv('id,ID\n1,2\n'), /duplicate headers/i);
  assert.throws(() => parseCsv('id,notes\n1,"two",extra\n'), /columns; expected/i);
  assert.throws(() => parseCsv('id,notes\n1\n'), /columns; expected/i);
});

test("CSV parser accepts quoted commas, escaped quotes, BOM and named extension columns", () => {
  const parsed = parseCsv('\uFEFFid,notes,review_extension\r\n1,"source says ""confirmed"", but not attested",extra\r\n');
  assert.equal(parsed.headers.length, 3);
  assert.equal(parsed.records[0].notes, 'source says "confirmed", but not attested');
  assert.equal(parsed.records[0].review_extension, "extra");
});

test("ledger requires non-empty required values and safe HTTPS source URLs", () => {
  const valid = csv();
  const blankCluster = valid.replace('"Supply chain"', '""');
  const blankResult = validateMaterial({ jsonlText: jsonl([row()]), ledgerCsvText: blankCluster });
  assert.ok(blankResult.issues.some((issue) => issue.code === "missing_ledger_value" && issue.field === "coverage_cluster"));

  const credentialUrl = valid.replace("https://example.org/source", "https://user:pass@example.org/source");
  const unsafeResult = validateMaterial({ jsonlText: jsonl([row()]), ledgerCsvText: credentialUrl });
  assert.ok(unsafeResult.issues.some((issue) => issue.code === "unsafe_source_url"));

  const httpUrl = valid.replace("https://example.org/source", "http://example.org/source");
  const httpResult = validateMaterial({ jsonlText: jsonl([row()]), ledgerCsvText: httpUrl });
  assert.ok(httpResult.issues.some((issue) => issue.code === "unsafe_source_url"));

  const missingReviewerHeader = csv([row()]).split("\n").map((line) => line.split(",").filter((_, index) => index !== 11).join(",")).join("\n");
  const missingHeaderResult = validateMaterial({ jsonlText: jsonl([row()]), ledgerCsvText: missingReviewerHeader });
  assert.ok(missingHeaderResult.issues.some((issue) => issue.code === "missing_columns"));
});


test("enforces the documented 64 KiB row ceiling and rejects disallowed control characters without inventing text minimums", () => {
  const shortButNonempty = validateMaterial({ jsonlText: jsonl([row({ prompt: "Short?", chosen: "Yes.", rejected: "No." })]) });
  assert.equal(shortButNonempty.ok, true);
  const control = validateMaterial({ jsonlText: jsonl([row({ chosen: "A valid answer\u0000with a NUL." })]) });
  assert.ok(control.issues.some((issue) => issue.code === "control_chars"));
  const oversized = validateMaterial({ jsonlText: jsonl([row({ extra_payload: "x".repeat(66 * 1024) })]) });
  assert.ok(oversized.issues.some((issue) => issue.code === "row_too_large"));
});


test("skips blank JSONL lines but rejects an exact duplicate preference triplet", () => {
  const first = row();
  const blankLine = validateMaterial({ jsonlText: "\n" + JSON.stringify(first) + "\n\n" });
  assert.equal(blankLine.ok, true);
  assert.equal(blankLine.rowCount, 1);

  const duplicateTriplet = validateMaterial({ jsonlText: jsonl([first, first]) });
  assert.ok(duplicateTriplet.issues.some((issue) => issue.code === "duplicate_prompt"));
  assert.ok(duplicateTriplet.issues.some((issue) => issue.code === "duplicate_pair"));
});
