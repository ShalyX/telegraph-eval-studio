import { createHash } from "node:crypto";

export const EVALPOOL_CHAIN_ID = 11155111;

const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;
const SIGNATURE_PATTERN = /^0x[a-fA-F0-9]{130}$/;
const NONCE_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function buildEvalpoolSigningMessage({ intentId, bodySha256, nonce, chainId = EVALPOOL_CHAIN_ID }) {
  return [
    "Telegraph eval-pool submission v1",
    "intent_id: " + intentId,
    "body_sha256: " + bodySha256,
    "nonce: " + nonce,
    "chain_id: " + chainId
  ].join("\n");
}

export function validateEvalpoolSubmissionEnvelope(input, {
  expectedIntentId,
  expectedSubmitter,
  expectedSourcePackSha256,
  expectedCandidatePackSha256
}) {
  const issues = [];
  const add = (field, message) => issues.push({ field, message });
  const jsonl = typeof input.jsonl === "string" ? input.jsonl : "";
  const actualBodySha256 = hash(Buffer.from(jsonl, "utf8"));
  const intentId = String(input.intentId || "");
  const submitter = String(input.submitter || "").toLowerCase();
  const nonce = String(input.nonce || "");
  const signature = String(input.signature || "");
  const chainId = String(input.chainId || "");
  const bodySha256 = String(input.bodySha256 || "");
  const sourcePackSha256 = String(input.sourcePackSha256 || "");
  const candidatePackSha256 = String(input.candidatePackSha256 || "");

  if (!jsonl.trim()) add("jsonl", "The candidate JSONL payload is empty.");
  if (intentId !== expectedIntentId) add("intentId", "Submission Intent does not match the loaded workbench.");
  if (!ADDRESS_PATTERN.test(submitter)) add("submitter", "Connect a valid Ethereum address.");
  if (!expectedSubmitter) add("expectedSubmitter", "Configure the contributor address before signing.");
  else if (submitter !== String(expectedSubmitter).toLowerCase()) {
    add("submitter", "The connected wallet does not match the configured contributor address.");
  }
  if (!NONCE_PATTERN.test(nonce)) add("nonce", "Nonce must be 8–128 safe characters.");
  if (!SIGNATURE_PATTERN.test(signature)) add("signature", "Wallet signature must be a 65-byte EIP-191 hex signature.");
  if (chainId !== String(EVALPOOL_CHAIN_ID)) add("chainId", "Sign on Ethereum Sepolia (chain ID 11155111).");
  if (bodySha256 !== actualBodySha256) add("bodySha256", "Signed body hash does not match the exact JSONL bytes.");
  if (candidatePackSha256 !== expectedCandidatePackSha256 || candidatePackSha256 !== actualBodySha256) {
    add("candidatePackSha256", "Candidate package changed after preparation. Prepare it again before signing.");
  }
  if (sourcePackSha256 !== expectedSourcePackSha256) add("sourcePackSha256", "The source material package changed after preparation.");

  const message = buildEvalpoolSigningMessage({ intentId, bodySha256, nonce, chainId });
  if (input.message !== message) add("message", "The signed message does not match Telegraph's exact five-line submission commitment.");

  return {
    ok: issues.length === 0,
    issues,
    message,
    bodySha256: actualBodySha256,
    messageSha256: hash(message),
    nonceSha256: hash(nonce)
  };
}
