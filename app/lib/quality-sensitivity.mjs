function finiteMetric(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function summarizeOrderSensitivity({
  runId,
  startedAt,
  finishedAt,
  inputSha256,
  inputRows,
  officialGateStatus,
  algorithm,
  seeds,
  runs
}) {
  const safeRuns = Array.isArray(runs) ? runs : [];
  const passCount = safeRuns.filter((run) => run.status === "PASS").length;
  const failCount = safeRuns.filter((run) => run.status === "FAIL").length;
  const errorCount = safeRuns.filter((run) => run.status === "ERROR").length;
  const surfaceValues = safeRuns
    .map((run) => finiteMetric(run.metrics?.surfaceProbe))
    .filter((value) => value !== null);
  const surfaceProbeRange = surfaceValues.length
    ? {
        min: Math.min(...surfaceValues),
        max: Math.max(...surfaceValues),
        samples: surfaceValues.length
      }
    : null;
  const status = errorCount > 0
    ? "INCOMPLETE"
    : failCount > 0
      ? "ORDER_SENSITIVE"
      : "NO_FAILURES_IN_SAMPLED_ORDERS";
  const interpretation = status === "ORDER_SENSITIVE"
    ? "At least one deterministic row-order permutation failed the official checker. The exact-order official result remains unchanged; investigate split sensitivity rather than reordering the submitted source to obtain a pass."
    : status === "INCOMPLETE"
      ? "One or more permutation runs could not be completed. The diagnostic is incomplete and cannot support a stability conclusion."
      : "No failures were observed in this deterministic sample. This is not proof of order independence or a replacement for the exact-order official result.";

  return {
    schemaVersion: 1,
    runId,
    status,
    startedAt,
    finishedAt,
    inputSha256,
    inputRows,
    officialGateStatus,
    algorithm,
    seeds,
    totalRuns: safeRuns.length,
    passCount,
    failCount,
    errorCount,
    passRate: safeRuns.length ? Number((passCount / safeRuns.length * 100).toFixed(1)) : null,
    surfaceProbeRange,
    sourceFileModified: false,
    thresholdsChanged: false,
    interpretation,
    runs: safeRuns
  };
}


export function summarizeSensitivityMatrix({
  runId,
  startedAt,
  finishedAt,
  inputSha256,
  inputRows,
  officialGateStatus,
  algorithm,
  sampleSizes,
  sampleSeeds,
  splitConfigs,
  runs
}) {
  const safeRuns = Array.isArray(runs) ? runs : [];
  const passCount = safeRuns.filter((run) => run.status === "PASS").length;
  const failCount = safeRuns.filter((run) => run.status === "FAIL").length;
  const errorCount = safeRuns.filter((run) => run.status === "ERROR").length;
  const groups = new Map();

  for (const run of safeRuns) {
    const key = [run.sampleSize, run.evalSplit, run.splitSeed].join("|");
    if (!groups.has(key)) {
      groups.set(key, {
        sampleSize: run.sampleSize,
        evalSplit: run.evalSplit,
        splitSeed: run.splitSeed,
        passCount: 0,
        failCount: 0,
        errorCount: 0,
        surfaceValues: []
      });
    }
    const group = groups.get(key);
    if (run.status === "PASS") group.passCount += 1;
    else if (run.status === "FAIL") group.failCount += 1;
    else group.errorCount += 1;
    const value = finiteMetric(run.metrics?.surfaceProbe);
    if (value !== null) group.surfaceValues.push(value);
  }

  const byConfiguration = [...groups.values()]
    .sort((a, b) => a.sampleSize - b.sampleSize || a.evalSplit - b.evalSplit || a.splitSeed - b.splitSeed)
    .map((group) => ({
      sampleSize: group.sampleSize,
      evalSplit: group.evalSplit,
      splitSeed: group.splitSeed,
      passCount: group.passCount,
      failCount: group.failCount,
      errorCount: group.errorCount,
      surfaceProbeRange: group.surfaceValues.length ? {
        min: Math.min(...group.surfaceValues),
        max: Math.max(...group.surfaceValues),
        samples: group.surfaceValues.length
      } : null
    }));

  const status = errorCount > 0
    ? "INCOMPLETE"
    : failCount > 0
      ? "SENSITIVITY_FOUND"
      : "NO_FAILURES_IN_MATRIX";
  const interpretation = status === "SENSITIVITY_FOUND"
    ? "At least one exploratory sample-size/split configuration failed the unchanged official dataset gate. This identifies sensitivity in diagnostic subsets; it does not change the exact-order official verdict or prove that the full source package is invalid."
    : status === "INCOMPLETE"
      ? "One or more matrix runs did not complete or returned an unclassifiable result. No complete matrix conclusion is available."
      : "No failures were observed in this exploratory sample-size/split matrix. This is not proof of robustness and does not replace the exact-order official gate.";

  return {
    schemaVersion: 1,
    runId,
    diagnostic: "SAMPLE_SIZE_AND_SPLIT_SENSITIVITY",
    status,
    startedAt,
    finishedAt,
    inputSha256,
    inputRows,
    officialGateStatus,
    algorithm,
    sampleSizes,
    sampleSeeds,
    splitConfigs,
    totalRuns: safeRuns.length,
    passCount,
    failCount,
    errorCount,
    passRate: safeRuns.length ? Number((passCount / safeRuns.length * 100).toFixed(1)) : null,
    byConfiguration,
    sourceFileModified: false,
    thresholdsChanged: false,
    interpretation,
    runs: safeRuns
  };
}
