const PRIVATE_QUERY_KEYS = new Set(["submitter", "wallet", "address", "account", "token", "key", "secret", "api_key", "apikey"]);

export function sanitizeEvidenceEndpointUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    for (const key of url.searchParams.keys()) {
      if (PRIVATE_QUERY_KEYS.has(key.toLowerCase())) {
        url.searchParams.set(key, "[redacted]");
      }
    }
    return url.toString();
  } catch {
    return null;
  }
}

export function sanitizeQualityForPublicExport(quality) {
  if (!quality || typeof quality !== "object") return null;
  return {
    runId: quality.runId ?? null,
    status: quality.status ?? null,
    startedAt: quality.startedAt ?? null,
    finishedAt: quality.finishedAt ?? null,
    inputSha256: quality.inputSha256 ?? null,
    adapterKitCommit: quality.adapterKitCommit ?? null,
    commandLabel: "Official adapter-kit train_adapter --check-data",
    exitCode: Number.isInteger(quality.exitCode) ? quality.exitCode : null,
    metrics: quality.metrics ?? null
  };
}
