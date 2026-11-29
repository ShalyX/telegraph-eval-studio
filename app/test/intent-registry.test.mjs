import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_INTENT, assessIntentCompatibility, deriveReadiness } from "../lib/core.mjs";

const NOW = Date.parse("2026-11-19T00:00:00.000Z");
const FETCHED_AT = "2026-11-19T00:00:00.000Z";

function registry(overrides = {}) {
  return {
    intent_id: DEFAULT_INTENT,
    intent_name: "WEB_SEARCH_GENERAL",
    class: "judgment",
    evaluation: { kind: "judgment", via: "generic", bootstrap_evaluator: false },
    lifecycle: { state: "active", since: "2026-11-17T14:17:24.87717Z", reasons: [] },
    miner_count: 27,
    request: {
      schema_version: 3,
      params: [{ name: "query", type: "string", required: true, description: "What to search for" }]
    },
    response: {
      format_version: 3,
      fields: [
        { name: "answer", type: "string", off_chain: true },
        { name: "sources", type: "list", off_chain: true },
        { name: "brief", type: "string", processed: true }
      ]
    },
    onchain: {
      ready: true,
      served_by: "WEB_SEARCH",
      request: [{ name: "query", type: "string", slot: "strings", index: 0, max_bytes: 256 }],
      response: [{ name: "brief", type: "string", slot: "strings", index: 0, max_bytes: 256 }]
    },
    ...overrides
  };
}

function endpoint(data = registry(), overrides = {}) {
  return {
    status: "OK",
    httpStatus: 200,
    fetchedAt: FETCHED_AT,
    sha256: "a".repeat(64),
    error: null,
    data,
    ...overrides
  };
}

function mutate(source, change) {
  const data = structuredClone(source);
  change(data);
  return data;
}

test("fresh HTTP 200 registry exposes compatible active judgment schema and exact evidence time", () => {
  const result = assessIntentCompatibility(endpoint(), { now: NOW });
  assert.equal(result.status, "PASS");
  assert.equal(result.intentId, DEFAULT_INTENT);
  assert.equal(result.kind, "judgment");
  assert.equal(result.lifecycle, "active");
  assert.equal(result.schemaVersion, 3);
  assert.equal(result.responseFormatVersion, 3);
  assert.equal(result.onchainReady, true);
  assert.equal(result.fetchedAt, FETCHED_AT);
  assert.equal(result.httpStatus, 200);
  assert.deepEqual(result.failures, []);
  assert.match(result.reason, new RegExp(FETCHED_AT.replaceAll(":", "\\:")));
});

test("stale, failed, non-200, missing, invalid and future-dated registry evidence fail closed", () => {
  const staleAt = new Date(NOW - 16 * 60 * 1000).toISOString();
  const cases = [
    ["stale", endpoint(registry(), { fetchedAt: staleAt }), "STALE", staleAt],
    ["HTTP error", endpoint(null, { status: "ERROR", httpStatus: 503, error: "HTTP 503" }), "ERROR", "HTTP 503"],
    ["status/HTTP mismatch", endpoint(registry(), { httpStatus: 503 }), "ERROR", "HTTP 503"],
    ["missing timestamp", endpoint(registry(), { fetchedAt: null }), "NOT VERIFIED", "no fetch timestamp"],
    ["invalid timestamp", endpoint(registry(), { fetchedAt: "not-a-date" }), "NOT VERIFIED", "invalid"],
    ["future timestamp", endpoint(registry(), { fetchedAt: new Date(NOW + 2 * 60 * 1000).toISOString() }), "NOT VERIFIED", "future"]
  ];
  for (const [name, value, status, reason] of cases) {
    const result = assessIntentCompatibility(value, { now: NOW });
    assert.equal(result.status, status, name);
    assert.ok(result.reason.toLowerCase().includes(reason.toLowerCase()), name + ": " + result.reason);
  }
});

test("registry field and type changes block Intent compatibility", () => {
  const cases = [
    ["wrong Intent ID", (data) => { data.intent_id = "OTHER_INTENT"; }, "intent_id must be"],
    ["wrong Intent class", (data) => { data.class = "generation"; }, "class must remain judgment"],
    ["conflicting evaluation kind", (data) => { data.evaluation.kind = "truth_source"; }, "evaluation.kind conflicts"],
    ["inactive lifecycle", (data) => { data.lifecycle.state = "paused"; }, "lifecycle must be active"],
    ["renamed request field", (data) => { data.request.params[0].name = "term"; }, "query:string"],
    ["wrong request field type", (data) => { data.request.params[0].type = "integer"; }, "query:string"],
    ["request field no longer required", (data) => { data.request.params[0].required = false; }, "query:string"],
    ["missing answer field", (data) => { data.response.fields = data.response.fields.filter((field) => field.name !== "answer"); }, "answer:string"],
    ["wrong sources field type", (data) => { data.response.fields.find((field) => field.name === "sources").type = "string"; }, "sources:list"],
    ["missing brief field", (data) => { data.response.fields = data.response.fields.filter((field) => field.name !== "brief"); }, "brief:string"],
    ["on-chain schema not ready", (data) => { data.onchain.ready = false; }, "not marked ready"],
    ["wrong on-chain request type", (data) => { data.onchain.request[0].type = "integer"; }, "on-chain request field"],
    ["missing on-chain response", (data) => { data.onchain.response = []; }, "on-chain response field"]
  ];
  for (const [name, change, expected] of cases) {
    const result = assessIntentCompatibility(endpoint(mutate(registry(), change)), { now: NOW });
    assert.equal(result.status, "BLOCKED", name);
    assert.ok(result.failures.length > 0, name);
    assert.ok(result.reason.includes(expected), name + ": " + result.reason);
  }
  const wrongMaterial = assessIntentCompatibility(endpoint(), { now: NOW, materialIntentId: "OTHER_INTENT" });
  assert.equal(wrongMaterial.status, "BLOCKED");
  assert.match(wrongMaterial.reason, /loaded material Intent/);
});

test("readiness distinguishes a stale registry from a fresh but incompatible schema", () => {
  const material = { ok: true, rowCount: 1, intentId: DEFAULT_INTENT, packSha256: "pack", summary: {} };
  const quality = { status: "PASS", checkedPairs: 1, inputSha256: "pack" };
  const freshEndpoint = (data) => endpoint(data);
  const baseNetwork = (intentEndpoint) => ({
    fetchedAt: FETCHED_AT,
    endpoints: Object.fromEntries(["intent", "pool", "mine", "resolver", "family", "child"].map((key) => [
      key,
      key === "intent" ? intentEndpoint : freshEndpoint({})
    ]))
  });

  const stale = deriveReadiness({
    material,
    quality,
    network: baseNetwork(endpoint(registry(), { fetchedAt: new Date(NOW - 16 * 60 * 1000).toISOString() })),
    now: NOW
  });
  assert.equal(stale.layers.find((layer) => layer.id === "intent-compatibility").status, "STALE");
  assert.equal(stale.measurement.status, "NOT VERIFIED");
  assert.match(stale.measurement.reason, /intent=STALE/);
  assert.equal(stale.measurement.endpointEvidence.intent.fetchedAt, new Date(NOW - 16 * 60 * 1000).toISOString());

  const changed = deriveReadiness({
    material,
    quality,
    network: baseNetwork(endpoint(mutate(registry(), (data) => { data.request.params[0].name = "term"; }))),
    now: NOW
  });
  assert.equal(changed.layers.find((layer) => layer.id === "intent-compatibility").status, "BLOCKED");
  assert.equal(changed.measurement.status, "NOT READY");
  assert.match(changed.measurement.reason, /Intent registry\/schema compatibility/);
});
