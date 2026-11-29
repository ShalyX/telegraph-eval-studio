import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeEvidenceEndpointUrl, sanitizeQualityForPublicExport } from "../lib/evidence-export.mjs";

test("public evidence endpoint URLs redact configured submitter identifiers", () => {
  const wallet = "0x1111111111111111111111111111111111111111";
  const input = "https://devnode.telegraphprotocol.com/api/evalpool/submissions/mine?submitter=" + wallet;
  const output = sanitizeEvidenceEndpointUrl(input);
  assert.equal(new URL(output).searchParams.get("submitter"), "[redacted]");
  assert.equal(output.includes(wallet), false);
});

test("public evidence export omits local commands and raw process output", () => {
  const safe = sanitizeQualityForPublicExport({
    runId: "qa-1",
    status: "PASS",
    startedAt: "2026-11-23T00:00:00.000Z",
    finishedAt: "2026-11-23T00:00:01.000Z",
    inputSha256: "a".repeat(64),
    adapterKitCommit: "b".repeat(40),
    command: "python C:\\Users\\PRIVATE\\adapter\\train_adapter.py --data C:\\Users\\PRIVATE\\material.jsonl",
    stdout: "C:\\Users\\PRIVATE\\material.jsonl: 60 pairs",
    stderr: "PRIVATE local path",
    exitCode: 0,
    metrics: { checkedPairs: 60 }
  });
  assert.equal(safe.commandLabel, "Official adapter-kit train_adapter --check-data");
  assert.equal(safe.exitCode, 0);
  assert.equal(safe.metrics.checkedPairs, 60);
  assert.equal("command" in safe, false);
  assert.equal("stdout" in safe, false);
  assert.equal("stderr" in safe, false);
  assert.equal(JSON.stringify(safe).includes("C:\\Users\\PRIVATE"), false);
});

test("malformed evidence endpoint URLs are omitted", () => {
  assert.equal(sanitizeEvidenceEndpointUrl("not a url"), null);
  assert.equal(sanitizeEvidenceEndpointUrl(null), null);
});
