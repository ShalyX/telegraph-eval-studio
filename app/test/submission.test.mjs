import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildEvalpoolSigningMessage, validateEvalpoolSubmissionEnvelope, EVALPOOL_CHAIN_ID } from "../lib/submission.mjs";

const jsonl = JSON.stringify({
  intent_id: "WEB_SEARCH_GENERAL",
  label_kind: "preference_pair",
  prompt: "Which company issued the announcement?",
  chosen: "The company issued the announcement.",
  rejected: "A different company issued the announcement.",
  provenance: { source_kind: "llm", source_url: "https://example.com/source" }
}) + "\n";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const bodySha256 = sha256(Buffer.from(jsonl, "utf8"));
const nonce = "0123456789abcdef0123456789abcdef";
const submitter = "0x1111111111111111111111111111111111111111";
const sourcePackSha256 = "a".repeat(64);
const message = buildEvalpoolSigningMessage({
  intentId: "WEB_SEARCH_GENERAL", bodySha256, nonce, chainId: EVALPOOL_CHAIN_ID
});
const base = {
  intentId: "WEB_SEARCH_GENERAL",
  submitter,
  chainId: EVALPOOL_CHAIN_ID,
  nonce,
  signature: "0x" + "1".repeat(130),
  message,
  bodySha256,
  sourcePackSha256,
  candidatePackSha256: bodySha256,
  jsonl
};
const context = {
  expectedIntentId: "WEB_SEARCH_GENERAL",
  expectedSubmitter: submitter,
  expectedSourcePackSha256: sourcePackSha256,
  expectedCandidatePackSha256: bodySha256
};

test("EIP-191 commitment is exactly five lines with no trailing newline", () => {
  assert.equal(message.split("\n").length, 5);
  assert.equal(message.endsWith("\n"), false);
  assert.match(message, /chain_id: 11155111$/);
});

test("valid signed submission envelope binds exact JSONL bytes and configured contributor", () => {
  const result = validateEvalpoolSubmissionEnvelope(base, context);
  assert.equal(result.ok, true);
  assert.deepEqual(result.issues, []);
  assert.equal(result.bodySha256, bodySha256);
  assert.equal(result.message, message);
  assert.equal(result.nonceSha256, sha256(nonce));
});

test("changing one JSONL byte invalidates the signed body hash", () => {
  const result = validateEvalpoolSubmissionEnvelope({ ...base, jsonl: jsonl.replace("issued", "announced") }, context);
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => issue.field === "bodySha256"));
  assert.ok(result.issues.some((issue) => issue.field === "candidatePackSha256"));
});

test("wrong wallet, network, nonce, signature and source package are blocked", () => {
  const result = validateEvalpoolSubmissionEnvelope({
    ...base,
    submitter: "0x0000000000000000000000000000000000000001",
    chainId: 1,
    nonce: "short",
    signature: "0x1234",
    sourcePackSha256: "b".repeat(64)
  }, context);
  const fields = new Set(result.issues.map((issue) => issue.field));
  for (const field of ["submitter", "chainId", "nonce", "signature", "sourcePackSha256"]) assert.ok(fields.has(field));
});

test("wrong Intent and altered five-line message are rejected", () => {
  const result = validateEvalpoolSubmissionEnvelope({
    ...base,
    intentId: "OTHER_INTENT",
    message: message + "\n"
  }, context);
  const fields = new Set(result.issues.map((issue) => issue.field));
  assert.ok(fields.has("intentId"));
  assert.ok(fields.has("message"));
});
