import test from "node:test";
import assert from "node:assert/strict";
import { summarizeOrderSensitivity } from "../lib/quality-sensitivity.mjs";

const base = {
  runId: "stability-1",
  startedAt: "2026-11-14T04:00:00.000Z",
  finishedAt: "2026-11-14T04:01:00.000Z",
  inputSha256: "a".repeat(64),
  inputRows: 60,
  officialGateStatus: "PASS",
  algorithm: "python.random.Random(seed).shuffle",
  seeds: [11, 42],
};

test("order sensitivity reports deterministic failures separately from the official exact-order gate", () => {
  const result = summarizeOrderSensitivity({
    ...base,
    runs: [
      { seed: 11, status: "PASS", metrics: { surfaceProbe: 56.7 } },
      { seed: 42, status: "FAIL", metrics: { surfaceProbe: 74.4 } }
    ]
  });
  assert.equal(result.status, "ORDER_SENSITIVE");
  assert.equal(result.officialGateStatus, "PASS");
  assert.equal(result.passCount, 1);
  assert.equal(result.failCount, 1);
  assert.deepEqual(result.surfaceProbeRange, { min: 56.7, max: 74.4, samples: 2 });
  assert.equal(result.sourceFileModified, false);
  assert.equal(result.thresholdsChanged, false);
});

test("no failures in the sample is not described as proof of order independence", () => {
  const result = summarizeOrderSensitivity({
    ...base,
    runs: [
      { seed: 11, status: "PASS", metrics: { surfaceProbe: 60.1 } },
      { seed: 42, status: "PASS", metrics: { surfaceProbe: 62.2 } }
    ]
  });
  assert.equal(result.status, "NO_FAILURES_IN_SAMPLED_ORDERS");
  assert.match(result.interpretation, /not proof of order independence/i);
});

test("timed out or errored permutations make the diagnostic incomplete", () => {
  const result = summarizeOrderSensitivity({
    ...base,
    runs: [
      { seed: 11, status: "PASS", metrics: { surfaceProbe: 60 } },
      { seed: 42, status: "ERROR", metrics: {}, error: "timeout" }
    ]
  });
  assert.equal(result.status, "INCOMPLETE");
  assert.equal(result.errorCount, 1);
});


test("sample-size and split matrix aggregates failures without replacing the exact-order verdict", async () => {
  const { summarizeSensitivityMatrix } = await import("../lib/quality-sensitivity.mjs");
  const result = summarizeSensitivityMatrix({
    ...base,
    sampleSizes: [30, 45, 60],
    sampleSeeds: [11, 42, 99],
    splitConfigs: [
      { evalSplit: 0.1, splitSeed: 42 },
      { evalSplit: 0.15, splitSeed: 42 }
    ],
    runs: [
      { sampleSize: 30, evalSplit: 0.1, splitSeed: 42, status: "PASS", metrics: { surfaceProbe: 60 } },
      { sampleSize: 30, evalSplit: 0.1, splitSeed: 42, status: "FAIL", metrics: { surfaceProbe: 70 } },
      { sampleSize: 45, evalSplit: 0.15, splitSeed: 42, status: "PASS", metrics: { surfaceProbe: 62 } }
    ]
  });
  assert.equal(result.status, "SENSITIVITY_FOUND");
  assert.equal(result.officialGateStatus, "PASS");
  assert.equal(result.passCount, 2);
  assert.equal(result.failCount, 1);
  assert.equal(result.errorCount, 0);
  assert.equal(result.byConfiguration.length, 2);
  assert.deepEqual(result.byConfiguration[0].surfaceProbeRange, { min: 60, max: 70, samples: 2 });
  assert.match(result.interpretation, /does not change the exact-order official verdict/i);
  assert.equal(result.sourceFileModified, false);
  assert.equal(result.thresholdsChanged, false);
});

test("incomplete matrix runs cannot be reported as a clean sensitivity result", async () => {
  const { summarizeSensitivityMatrix } = await import("../lib/quality-sensitivity.mjs");
  const result = summarizeSensitivityMatrix({
    ...base,
    sampleSizes: [30],
    sampleSeeds: [11],
    splitConfigs: [{ evalSplit: 0.15, splitSeed: 42 }],
    runs: [
      { sampleSize: 30, evalSplit: 0.15, splitSeed: 42, status: "ERROR", metrics: {} }
    ]
  });
  assert.equal(result.status, "INCOMPLETE");
  assert.equal(result.errorCount, 1);
});
