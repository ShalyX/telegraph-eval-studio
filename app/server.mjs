import { createServer } from "node:http";
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname, extname, basename, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID, createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import {
  DEFAULT_INTENT, validateMaterial, deriveReadiness, assessIntentCompatibility, parseOfficialMetrics, sha256
} from "./lib/core.mjs";
import { appendAuditEvent, readAuditEvents, verifyAuditLog } from "./lib/audit.mjs";
import { createAuditBackup, inspectAuditRecovery, restoreAuditBackup } from "./lib/audit-recovery.mjs";
import { validateSourceReviewInput, summarizeSourceReviews, buildSourceReviewedCandidates, buildNewPromptSubmissionCandidates, findSourceRowForCandidate } from "./lib/source-review.mjs";
import { createSubmissionBatch, validateSubmissionReceipt, reconcileSubmissionBatch, buildSubmissionBatches, summarizeSubmissionBatches } from "./lib/submission-batches.mjs";
import { fetchEndpoints } from "./lib/network.mjs";
import { summarizeOrderSensitivity, summarizeSensitivityMatrix } from "./lib/quality-sensitivity.mjs";
import { sanitizeEvidenceEndpointUrl, sanitizeQualityForPublicExport } from "./lib/evidence-export.mjs";

const APP_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = resolve(APP_DIR, "..");
const PUBLIC_DIR = join(APP_DIR, "public");
const LOCAL_DIR = join(APP_DIR, ".local");
const MATERIAL_DIR = join(LOCAL_DIR, "material");
const NETWORK_DIR = join(LOCAL_DIR, "network");
const RUNS_DIR = join(LOCAL_DIR, "runs");
const EXPORTS_DIR = join(LOCAL_DIR, "exports");
const STATE_FILE = join(LOCAL_DIR, "state.json");
const AUDIT_FILE = join(LOCAL_DIR, "events.jsonl");
const AUDIT_BACKUP_DIR = join(LOCAL_DIR, "audit-backups");
const SOURCE_REVIEW_FILE = join(LOCAL_DIR, "source-review-events.jsonl");
const CONFIG_FILE = join(LOCAL_DIR, "config.json");
const PACK_FILE = join(MATERIAL_DIR, "material.jsonl");
const LEDGER_FILE = join(MATERIAL_DIR, "review-ledger.csv");
const SAVED_CONFIG = (() => {
  try { return JSON.parse(readFileSync(CONFIG_FILE, "utf8")); }
  catch { return {}; }
})();
const configuredAdapterKit = String(process.env.TELEGRAPH_ADAPTER_KIT || SAVED_CONFIG.adapterKitDir || "").trim();
const ADAPTER_KIT_DIR = configuredAdapterKit ? resolve(configuredAdapterKit) : "E:\\telegraph-wasm-baseline";
const API_BASE = "https://devnode.telegraphprotocol.com";
const PORT = Number(process.env.PORT || 4188);
const HOST = "127.0.0.1";
const PUBLIC_REVIEWER_MODE = process.env.PUBLIC_REVIEWER_MODE === "1";
const PUBLIC_REVIEWER_HOST = String(process.env.PUBLIC_REVIEWER_HOST || "").trim().toLowerCase();
const MAX_BODY = 10 * 1024 * 1024;
const MAX_EVIDENCE_AGE_MS = 15 * 60 * 1000;

for (const directory of [LOCAL_DIR, MATERIAL_DIR, NETWORK_DIR, RUNS_DIR, EXPORTS_DIR, AUDIT_BACKUP_DIR]) {
  mkdirSync(directory, { recursive: true });
}

function readJson(filePath, fallback) {
  try { return JSON.parse(readFileSync(filePath, "utf8")); }
  catch { return fallback; }
}

function writeAtomic(filePath, contents) {
  mkdirSync(dirname(filePath), { recursive: true });
  const temporary = filePath + "." + process.pid + "." + randomUUID() + ".tmp";
  writeFileSync(temporary, contents);
  renameSync(temporary, filePath);
}

function defaultStore() {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    product: "Telegraph Eval Studio",
    createdAt: now,
    updatedAt: now,
    material: null,
    quality: null,
    network: null,
    readiness: null,
    runs: []
  };
}

function loadStore() {
  return readJson(STATE_FILE, defaultStore());
}

function saveStore(store) {
  store.updatedAt = new Date().toISOString();
  writeAtomic(STATE_FILE, JSON.stringify(store, null, 2) + "\n");
}

function getConfig() {
  const saved = readJson(CONFIG_FILE, {});
  return {
    submitter: "" // Reviewer edition intentionally does not read a contributor address.
  };
}

function getMaterial() {
  if (!existsSync(PACK_FILE)) return null;
  const jsonlBuffer = readFileSync(PACK_FILE);
  const ledgerBuffer = existsSync(LEDGER_FILE) ? readFileSync(LEDGER_FILE) : Buffer.from("");
  const jsonlText = jsonlBuffer.toString("utf8");
  const ledgerCsvText = ledgerBuffer.toString("utf8");
  const validated = validateMaterial({ jsonlText, ledgerCsvText, intentId: DEFAULT_INTENT });
  return {
    ...validated,
    packSha256: sha256(jsonlBuffer),
    ledgerSha256: ledgerBuffer.length ? sha256(ledgerBuffer) : null,
    importedAt: loadStore().material?.importedAt ?? null
  };
}

function materialSummary(material) {
  if (!material) return null;
  return {
    intentId: material.intentId,
    rowCount: material.rowCount,
    packSha256: material.packSha256,
    ledgerSha256: material.ledgerSha256,
    ledgerStatus: material.ledgerStatus,
    ledgerAligned: material.ledgerAligned,
    ok: material.ok,
    issues: material.issues,
    summary: material.summary,
    importedAt: material.importedAt
  };
}

function readLatestNetwork() {
  const store = loadStore();
  const fileName = store.network?.fileName;
  if (!fileName || !/^[a-zA-Z0-9._-]+\.json$/.test(fileName)) return null;
  const filePath = join(NETWORK_DIR, fileName);
  return existsSync(filePath) ? readJson(filePath, null) : null;
}

function networkSummary(snapshot) {
  if (!snapshot) return null;
  const endpoints = {};
  for (const [key, endpoint] of Object.entries(snapshot.endpoints || {})) {
    endpoints[key] = {
      status: endpoint.status,
      httpStatus: endpoint.httpStatus ?? null,
      fetchedAt: endpoint.fetchedAt,
      sha256: endpoint.sha256 ?? null,
      error: endpoint.error ?? null,
      url: endpoint.url
    };
  }
  const intent = snapshot.endpoints?.intent?.data;
  const pool = snapshot.endpoints?.pool?.data;
  const mine = snapshot.endpoints?.mine?.data;
  const resolver = snapshot.endpoints?.resolver?.data?.resolve;
  const family = snapshot.endpoints?.family?.data;
  const child = snapshot.endpoints?.child?.data;
  const mineRows = Array.isArray(mine?.rows) ? mine.rows : [];
  return {
    snapshotId: snapshot.snapshotId,
    fetchedAt: snapshot.fetchedAt,
    endpoints,
    intent: intent ? {
      id: intent.intent_id,
      name: intent.intent_name,
      kind: intent.class,
      minerCount: intent.miner_count,
      requestFields: intent.request?.params ?? [],
      responseFields: intent.response?.fields ?? [],
      servedBy: intent.onchain?.served_by ?? null,
      lifecycle: intent.lifecycle?.state ?? null,
      evaluationKind: intent.evaluation?.kind ?? null,
      requestSchemaVersion: intent.request?.schema_version ?? null,
      responseFormatVersion: intent.response?.format_version ?? null,
      onchainReady: intent.onchain?.ready ?? null,
      onchainServedBy: intent.onchain?.served_by ?? null
    } : null,
    intentCompatibility: assessIntentCompatibility(snapshot.endpoints?.intent, { intentId: DEFAULT_INTENT }),
    pool: pool ? {
      eligible: pool.by_state?.eligible ?? null,
      rejected: pool.by_state?.rejected ?? null,
      eligibleSubmitters: pool.eligible_submitters ?? null,
      minSubmitters: pool.min_submitters ?? null,
      activeSnapshot: pool.active_snapshot ?? pool.snapshot ?? null,
      currentEpoch: pool.current_epoch ?? null
    } : null,
    mine: mine ? {
      count: mine.count ?? mineRows.length,
      eligible: mineRows.filter((row) => String(row.status).toLowerCase() === "eligible").length,
      statuses: mineRows.reduce((acc, row) => {
        const status = String(row.status || "unknown").toLowerCase();
        acc[status] = (acc[status] || 0) + 1;
        return acc;
      }, {})
    } : null,
    resolver: resolver ? {
      intent: resolver.intent,
      class: resolver.class,
      servedBy: resolver.served_by,
      inherited: resolver.inherited === true,
      scorer: resolver.scorer,
      routed: resolver.routed === true,
      genericFallback: resolver.generic_fallback ?? (resolver.routed === true ? false : null)
    } : null,
    modules: {
      family: family?.count ?? null,
      child: child?.count ?? null,
      familyCanonical: family?.intents?.WEB_SEARCH?.champion?.activation_status === "active" &&
        family?.intents?.WEB_SEARCH?.champion?.stage === "canonical" &&
        family?.intents?.WEB_SEARCH?.champion?.is_champion === true,
      familyChampion: family?.intents?.WEB_SEARCH?.champion ? {
        registrationId: family.intents.WEB_SEARCH.champion.registration_id,
        activationStatus: family.intents.WEB_SEARCH.champion.activation_status,
        stage: family.intents.WEB_SEARCH.champion.stage,
        isChampion: family.intents.WEB_SEARCH.champion.is_champion,
        recordedPromotionScore: family.intents.WEB_SEARCH.champion.eval_score,
        recordedPromotionPairs: family.intents.WEB_SEARCH.champion.eval?.candidate_pairs ?? null,
        updatedAt: family.intents.WEB_SEARCH.champion.updated_at
      } : null
    }
  };
}

function getQuality() {
  return loadStore().quality;
}

function auditStatus() {
  return verifyAuditLog(AUDIT_FILE);
}

function audit(type, payload) {
  return appendAuditEvent(AUDIT_FILE, type, payload);
}

function submissionBatchLedger() {
  const integrity = auditStatus();
  if (!integrity.ok) {
    return { ok: false, audit: integrity, count: 0, pendingReceipts: 0, awaitingReadback: 0, byState: {}, batches: [] };
  }
  const batches = buildSubmissionBatches(readAuditEvents(AUDIT_FILE));
  return { ok: true, audit: { ok: true, count: integrity.count }, ...summarizeSubmissionBatches(batches) };
}

function reconcileSubmissionBatches(snapshot) {
  const ledger = submissionBatchLedger();
  if (!ledger.ok) return ledger;
  for (const batch of ledger.batches) {
    if (!batch.receipt || batch.observations?.some((item) => item.snapshotId === snapshot.snapshotId)) continue;
    const observation = reconcileSubmissionBatch(batch, snapshot);
    if (observation) audit("SUBMISSION_BATCH_RECONCILED", { batchId: batch.batchId, observation });
  }
  return submissionBatchLedger();
}

function readSourceReviewLog() {
  if (!existsSync(SOURCE_REVIEW_FILE)) return { ok: true, count: 0, lastHash: "GENESIS", events: [], error: null };
  let events;
  try {
    events = readFileSync(SOURCE_REVIEW_FILE, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  } catch (error) {
    return { ok: false, count: 0, lastHash: null, events: [], error: "Source review log cannot be parsed: " + error.message };
  }
  let previous = "GENESIS";
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    const base = { seq: event.seq, timestamp: event.timestamp, type: event.type, payload: event.payload, prevHash: event.prevHash };
    if (event.seq !== index + 1 || event.prevHash !== previous || event.hash !== sha256(JSON.stringify(base))) {
      return { ok: false, count: events.length, lastHash: previous, events, error: "Source review hash chain failed at event " + (index + 1) + "." };
    }
    previous = event.hash;
  }
  return { ok: true, count: events.length, lastHash: previous, events, error: null };
}

function appendSourceReview(record) {
  const check = readSourceReviewLog();
  if (!check.ok) throw new Error("Source review log integrity failed; refusing to append.");
  const base = {
    seq: check.count + 1,
    timestamp: new Date().toISOString(),
    type: "SOURCE_REVIEW_SAVED",
    payload: { record },
    prevHash: check.lastHash
  };
  const event = { ...base, hash: sha256(JSON.stringify(base)) };
  appendFileSync(SOURCE_REVIEW_FILE, JSON.stringify(event) + "\n", { encoding: "utf8", flag: "a" });
  return event;
}


function getSourceReviews(material = getMaterial()) {
  const log = readSourceReviewLog();
  if (!material) return { packSha256: null, byRow: {}, summary: { totalRows: 0, notStarted: 0, evidenceCaptured: 0, sourceChecked: 0, candidateReady: 0, pairRejected: 0, onHold: 0, staleEvents: log.count, exportableCandidates: 0, submissionCandidates: 0, unverifiedSubmissionCandidates: 0 }, audit: { ok: log.ok, count: log.count, error: log.error } };
  const snapshot = summarizeSourceReviews(material.rows, log.ok ? log.events : [], material.packSha256);
  const submissionCandidates = buildNewPromptSubmissionCandidates(material.rows, snapshot);
  const unverifiedSubmissionCandidates = submissionCandidates.filter((row) =>
    ["llm", "synthetic", "generated", "model"].includes(String(row.provenance?.source_kind || "").toLowerCase()) ||
    !String(row.provenance?.source_url || "").toLowerCase().startsWith("https://")
  ).length;
  return {
    ...snapshot,
    summary: {
      ...snapshot.summary,
      submissionCandidates: submissionCandidates.length,
      unverifiedSubmissionCandidates
    },
    audit: { ok: log.ok, count: log.count, error: log.error }
  };
}

function parseRequestBody(req) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    let rejected = false;
    const chunks = [];
    req.on("data", (chunk) => {
      if (rejected) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        rejected = true;
        chunks.length = 0;
        reject(Object.assign(new Error("Request body exceeds the 10 MB local limit."), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (rejected) return;
      try {
        const bytes = Buffer.concat(chunks);
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        const body = text ? JSON.parse(text) : {};
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          throw new Error("Request body must be a JSON object.");
        }
        resolveBody(body);
      } catch {
        reject(Object.assign(new Error("Request body must be a valid UTF-8 JSON object."), { statusCode: 400 }));
      }
    });
    req.on("error", (error) => {
      if (!rejected) reject(error);
    });
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function sendText(res, statusCode, text, contentType = "text/plain; charset=utf-8") {
  res.writeHead(statusCode, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store"
  });
  res.end(text);
}

function checkLocalRequest(req) {
  const remote = String(req.socket.remoteAddress || "").toLowerCase();
  const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote);
  if (!loopback) return "Local-only server rejected a non-loopback connection.";
  const allowedHosts = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
  const host = String(req.headers.host || "").toLowerCase();
  if (PUBLIC_REVIEWER_MODE) {
    if (!PUBLIC_REVIEWER_HOST || host !== PUBLIC_REVIEWER_HOST) return "Unexpected public reviewer Host header.";
    const origin = req.headers.origin;
    if (origin && origin !== `https://${PUBLIC_REVIEWER_HOST}`) return "Cross-origin request rejected.";
    if (!["GET", "HEAD"].includes(req.method || "GET")) return "This hosted reviewer instance is read-only.";
    return null;
  }
  if (req.headers.host && !allowedHosts.has(host)) return "Unexpected Host header.";
  const origin = req.headers.origin;
  if (origin && ![`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`].includes(origin)) {
    return "Cross-origin request rejected.";
  }
  return null;
}

function runChild(command, args, options = {}) {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      shell: false,
      windowsHide: true,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, options.timeoutMs ?? 60000);
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolveRun({ exitCode: null, stdout, stderr, error: error.message, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolveRun({ exitCode: code, stdout, stderr, error: null, timedOut });
    });
  });
}

function adapterKitCommit() {
  const result = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: ADAPTER_KIT_DIR,
    shell: false,
    windowsHide: true,
    encoding: "utf8",
    timeout: 5000
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

async function fetchEndpoint(key, path) {
  const fetchedAt = new Date().toISOString();
  const url = new URL(path, API_BASE).toString();
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json", "user-agent": "Telegraph-Eval-Studio-local/0.1" },
      signal: AbortSignal.timeout(8000)
    });
    const raw = await response.text();
    const bodyHash = sha256(raw);
    if (!response.ok) {
      return { key, path, url, status: "ERROR", httpStatus: response.status, fetchedAt, sha256: bodyHash, error: `HTTP ${response.status}`, data: null };
    }
    let data;
    try { data = JSON.parse(raw); }
    catch {
      return { key, path, url, status: "ERROR", httpStatus: response.status, fetchedAt, sha256: bodyHash, error: "Response was not valid JSON.", data: null };
    }
    return { key, path, url, status: "OK", httpStatus: response.status, fetchedAt, sha256: bodyHash, error: null, data };
  } catch (error) {
    return { key, path, url, status: "ERROR", httpStatus: null, fetchedAt, sha256: null, error: error.name === "TimeoutError" ? "Request timed out after 8 seconds." : (error.cause?.code ? error.message + " (" + error.cause.code + ")" : error.message), data: null };
  }
}

async function refreshNetwork() {
  const config = getConfig();
  const paths = [
    ["intent", "/engine/v1/intents/WEB_SEARCH_GENERAL"],
    ["pool", "/api/evalpool/status?intent_id=WEB_SEARCH_GENERAL"],
    ["resolver", "/api/wasm?resolve=WEB_SEARCH_GENERAL"],
    ["family", "/api/wasm?intent=WEB_SEARCH"],
    ["child", "/api/wasm?intent=WEB_SEARCH_GENERAL"]
  ];
  if (config.submitter) {
    paths.splice(2, 0, ["mine", "/api/evalpool/submissions/mine?submitter=" + encodeURIComponent(config.submitter)]);
  }

  const endpointResults = await fetchEndpoints(paths, fetchEndpoint);
  const endpoints = Object.fromEntries(endpointResults.map((endpoint) => [endpoint.key, endpoint]));
  if (!endpoints.mine) {
    endpoints.mine = {
      key: "mine", path: null, url: null, status: "NOT_CONFIGURED",
      httpStatus: null, fetchedAt: new Date().toISOString(), sha256: null,
      error: "Set TELEGRAPH_SUBMITTER in local config to enable own-row readback.", data: null
    };
  }

  const snapshot = {
    snapshotId: randomUUID(),
    fetchedAt: new Date().toISOString(),
    apiBase: API_BASE,
    intentId: DEFAULT_INTENT,
    endpoints
  };
  const fileName = snapshot.snapshotId + ".json";
  writeAtomic(join(NETWORK_DIR, fileName), JSON.stringify(snapshot, null, 2) + "\n");
  const summary = networkSummary(snapshot);
  const store = loadStore();
  store.network = { snapshotId: snapshot.snapshotId, fetchedAt: snapshot.fetchedAt, fileName, summary };
  store.readiness = null;
  saveStore(store);
  audit("NETWORK_REFRESHED", {
    snapshotId: snapshot.snapshotId,
    fetchedAt: snapshot.fetchedAt,
    endpoints: Object.fromEntries(Object.entries(endpoints).map(([key, value]) => [key, {
      status: value.status, httpStatus: value.httpStatus, sha256: value.sha256
    }]))
  });
  const submissionBatches = reconcileSubmissionBatches(snapshot);
  return { snapshot, summary, submissionBatches };
}

function sanitizeReadiness(readiness) {
  return readiness;
}

function buildExportManifest({ readiness, material, quality, network, auditCheck }) {
  const networkView = networkSummary(network);
  const endpointEvidence = Object.fromEntries(Object.entries(network?.endpoints || {}).map(([key, endpoint]) => [
    key, {
      url: sanitizeEvidenceEndpointUrl(endpoint.url),
      status: endpoint.status,
      httpStatus: endpoint.httpStatus,
      fetchedAt: endpoint.fetchedAt,
      responseSha256: endpoint.sha256
    }
  ]));
  return {
    schemaVersion: 1,
    product: "Telegraph Eval Studio",
    descriptor: "Intent readiness & evidence assurance",
    exportScope: "PUBLIC_SAFE_EVIDENCE_SUMMARY",
    privacy: {
      rawPromptsAndAnswersIncluded: false,
      localFilesystemPathsIncluded: false,
      submitterAddressesIncluded: false,
      internalSourceReviewNotesIncluded: false,
      walletSecretsIncluded: false
    },
    intentId: DEFAULT_INTENT,
    generatedAt: new Date().toISOString(),
    ruleVersion: readiness.ruleVersion,
    runId: readiness.runId,
    verdict: {
      status: readiness.status,
      headline: readiness.headline,
      measurement: readiness.measurement,
      impactClaim: readiness.impactClaim,
      layers: readiness.layers
    },
    material: {
      rowCount: material?.rowCount ?? 0,
      packSha256: material?.packSha256 ?? null,
      ledgerSha256: material?.ledgerSha256 ?? null,
      ledgerStatus: material?.ledgerStatus ?? "MISSING",
      ledgerAligned: material?.ledgerAligned ?? false,
      workflowCounts: material?.summary?.workflowCounts ?? {},
      clusterCounts: material?.summary?.clusterCounts ?? {},
      sourceKindCounts: material?.summary?.sourceKindCounts ?? {},
      provenanceCounts: material?.summary?.provenanceCounts ?? {},
      reviewCounts: material?.summary?.reviewCounts ?? {}
    },
    quality: sanitizeQualityForPublicExport(quality),
    network: {
      snapshotId: network?.snapshotId ?? null,
      fetchedAt: network?.fetchedAt ?? null,
      endpoints: endpointEvidence,
      summary: networkView ? {
        intent: networkView.intent,
        pool: networkView.pool,
        mine: networkView.mine,
        resolver: networkView.resolver,
        modules: networkView.modules
      } : null
    },
    audit: {
      integrity: auditCheck.ok ? "VALID" : "INVALID",
      eventCountBeforeExport: auditCheck.count,
      headBeforeExport: auditCheck.lastHash
    },
    limitations: [
      "Eligibility does not prove active-snapshot membership of individual rows.",
      "The public reads inspected do not expose per-row actual-use receipts.",
      "Source URLs are declared references; the current pack's provenance remains UNVERIFIED.",
      "User content approval is not source attestation or proof of human authorship.",
      "A passing dataset gate is necessary but not sufficient for a canonical evaluator or ranking improvement.",
      "This export excludes raw prompts and answers, redacts submitter identifiers and omits local command output and filesystem paths.",
      "This public-safe evidence summary is not a source-rights attestation, protocol-use receipt or authorization to submit."
    ]
  };
}


async function runQualityOrderSensitivity(material, officialQuality) {
  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const sourceBefore = sha256(readFileSync(PACK_FILE));
  if (sourceBefore !== material.packSha256) {
    throw new Error("The local source package changed before the order-sensitivity diagnostic.");
  }
  const scriptPath = join(APP_DIR, "scripts", "quality_order_sensitivity.py");
  if (!existsSync(scriptPath)) throw new Error("The deterministic order-sensitivity script is missing.");
  const args = [
    "-u", scriptPath,
    "--data", PACK_FILE,
    "--intent", DEFAULT_INTENT,
    "--adapter-kit", ADAPTER_KIT_DIR,
    "--expected-rows", String(material.rowCount)
  ];
  const childResult = await runChild("python", args, { cwd: APP_DIR, timeoutMs: 180000 });
  const finishedAt = new Date().toISOString();
  if (childResult.error || childResult.timedOut || childResult.exitCode !== 0) {
    throw new Error(childResult.error || childResult.stderr || "The deterministic permutation runner did not complete.");
  }
  let payload;
  try {
    payload = JSON.parse(childResult.stdout);
  } catch {
    throw new Error("The deterministic permutation runner returned invalid JSON.");
  }
  const sourceAfter = sha256(readFileSync(PACK_FILE));
  if (sourceAfter !== sourceBefore || payload.inputSha256 !== sourceBefore || payload.sourceFileModified !== false) {
    throw new Error("The source package changed or its hash did not match during the diagnostic.");
  }
  const runs = (payload.results || []).map((result) => {
    const metrics = parseOfficialMetrics(result.stdout || "");
    const countMatches = metrics.checkedPairs === material.rowCount;
    const status = result.error || result.timedOut || result.exitCode === null
      ? "ERROR"
      : (result.exitCode === 1 || metrics.verdict === "FAIL")
        ? "FAIL"
        : result.exitCode === 0 && countMatches && metrics.verdict === "PASS"
          ? "PASS"
          : "ERROR";
    return {
      seed: result.seed, status, exitCode: result.exitCode, timedOut: result.timedOut,
      inputSha256: result.inputSha256, countMatches, metrics,
      error: result.error || null, stderr: result.stderr || ""
    };
  });
  const diagnostic = summarizeOrderSensitivity({
    runId, startedAt, finishedAt, inputSha256: sourceBefore,
    inputRows: material.rowCount, officialGateStatus: officialQuality.status,
    algorithm: payload.algorithm, seeds: payload.seeds, runs
  });
  diagnostic.adapterKitCommit = adapterKitCommit();
  diagnostic.exactOrderOfficialResult = {
    status: officialQuality.status,
    inputSha256: officialQuality.inputSha256,
    checkedPairs: officialQuality.checkedPairs,
    surfaceProbe: officialQuality.metrics?.surfaceProbe ?? null
  };
  diagnostic.sourceFileModified = false;
  diagnostic.thresholdsChanged = false;
  return diagnostic;
}


async function runQualitySensitivityMatrix(material, officialQuality) {
  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const sourceBefore = sha256(readFileSync(PACK_FILE));
  if (sourceBefore !== material.packSha256) {
    throw new Error("The local source package changed before the sample-size/split matrix.");
  }
  const scriptPath = join(APP_DIR, "scripts", "quality_sensitivity_matrix.py");
  if (!existsSync(scriptPath)) throw new Error("The sample-size/split sensitivity script is missing.");
  const args = [
    "-u", scriptPath,
    "--data", PACK_FILE,
    "--intent", DEFAULT_INTENT,
    "--adapter-kit", ADAPTER_KIT_DIR,
    "--expected-rows", String(material.rowCount)
  ];
  const childResult = await runChild("python", args, { cwd: APP_DIR, timeoutMs: 360000 });
  const finishedAt = new Date().toISOString();
  if (childResult.error || childResult.timedOut || childResult.exitCode !== 0) {
    throw new Error(childResult.error || childResult.stderr || "The sample-size/split matrix did not complete.");
  }

  let payload;
  try {
    payload = JSON.parse(childResult.stdout);
  } catch {
    throw new Error("The sample-size/split matrix returned invalid JSON.");
  }
  const sourceAfter = sha256(readFileSync(PACK_FILE));
  if (sourceAfter !== sourceBefore || payload.sourceInputSha256 !== sourceBefore ||
      payload.sourceFileModified !== false || payload.thresholdsChanged !== false) {
    throw new Error("The source package changed or the matrix did not preserve the original input and thresholds.");
  }
  if (!Array.isArray(payload.results) || payload.results.length !== payload.totalRuns || payload.totalRuns !== 28) {
    throw new Error("The matrix returned an unexpected run count; expected exactly 28 deterministic checks.");
  }

  const runs = payload.results.map((result) => {
    const metrics = parseOfficialMetrics(result.stdout || "");
    const countMatches = metrics.checkedPairs === result.checkedPairsExpected;
    const status = result.error || result.timedOut || result.exitCode === null
      ? "ERROR"
      : result.exitCode === 1 && metrics.verdict === "FAIL" && countMatches
        ? "FAIL"
        : result.exitCode === 0 && metrics.verdict === "PASS" && countMatches
          ? "PASS"
          : "ERROR";
    return {
      caseId: result.caseId,
      sampleSize: result.sampleSize,
      sampleSeed: result.sampleSeed,
      sampleSha256: result.sampleSha256,
      evalSplit: result.evalSplit,
      splitSeed: result.splitSeed,
      status,
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      countMatches,
      metrics,
      error: result.error || null,
      stderr: result.stderr || "",
      stdout: result.stdout || ""
    };
  });

  const diagnostic = summarizeSensitivityMatrix({
    runId,
    startedAt,
    finishedAt,
    inputSha256: sourceBefore,
    inputRows: material.rowCount,
    officialGateStatus: officialQuality.status,
    algorithm: payload.algorithm,
    sampleSizes: payload.sampleSizes,
    sampleSeeds: payload.sampleSeeds,
    splitConfigs: payload.splitConfigs,
    runs
  });
  diagnostic.adapterKitCommit = adapterKitCommit();
  diagnostic.exactOrderOfficialResult = {
    status: officialQuality.status,
    inputSha256: officialQuality.inputSha256,
    checkedPairs: officialQuality.checkedPairs,
    surfaceProbe: officialQuality.metrics?.surfaceProbe ?? null
  };
  diagnostic.sourceFileModified = false;
  diagnostic.thresholdsChanged = false;
  return diagnostic;
}

async function handleApi(req, res, url) {
  const route = url.pathname;
  const store = loadStore();
  if (route.startsWith("/api/anjoman/") || route.startsWith("/api/submission/") || (route.startsWith("/api/submission-batches/") && req.method !== "GET") || route.startsWith("/api/source-review-exports/") || route === "/api/source-reviews/export-candidates") {
    return sendJson(res, 403, {error: "Reviewer edition: external contribution handoff and candidate export disabled. Synthetic material must not be submitted."});
  }

  if (req.method === "GET" && route === "/api/health") {
    const auditCheck = auditStatus();
    return sendJson(res, 200, {
      ok: true,
      localOnly: !PUBLIC_REVIEWER_MODE,
      host: HOST,
      port: PORT,
      node: process.version,
      audit: auditCheck
    });
  }

  if (req.method === "GET" && route === "/api/state") {
    const material = getMaterial();
    const network = readLatestNetwork();
    return sendJson(res, 200, {
      product: "Telegraph Eval Studio",
      intentId: DEFAULT_INTENT,
      store: {
        createdAt: store.createdAt,
        updatedAt: store.updatedAt,
        material: store.material,
        quality: store.quality,
        network: store.network,
        readiness: store.readiness,
        runs: store.runs.slice(-12)
      },
      material: materialSummary(material),
      sourceReviews: getSourceReviews(material),
      quality: store.quality,
      network: networkSummary(network),
      readiness: store.readiness,
      submissionBatches: submissionBatchLedger(),
      audit: auditStatus()
    });
  }

  if (req.method === "GET" && route === "/api/material/rows") {
    const material = getMaterial();
    if (!material) return sendJson(res, 404, { error: "No local material package is loaded." });
    return sendJson(res, 200, { summary: materialSummary(material), rows: material.rows });
  }

  if (req.method === "GET" && route === "/api/source-reviews") {
    const material = getMaterial();
    return sendJson(res, 200, { sourceReviews: getSourceReviews(material) });
  }

  if (req.method === "GET" && route === "/api/anjoman/handoff/prepare") {
    const material = getMaterial();
    if (!material) return sendJson(res, 409, { error: "Load a local material package before preparing an Anjoman handoff." });
    if (!material.ok) return sendJson(res, 422, { error: "Strict material preflight must pass before preparing a handoff." });
    const sourceReviews = getSourceReviews(material);
    if (!sourceReviews.audit.ok) return sendJson(res, 409, { error: "Source-review integrity failed; handoff is blocked." });
    const candidates = buildNewPromptSubmissionCandidates(material.rows, sourceReviews);
    if (!candidates.length) {
      return sendJson(res, 409, {
        error: "No reviewer-confirmed new-prompt candidates are ready for Anjoman. Rewrite a prompt and both answers, then confirm the source.",
        candidateCount: 0,
        sourceReviewSummary: sourceReviews.summary
      });
    }
    const jsonl = candidates.map((row) => JSON.stringify(row)).join("\n") + "\n";
    const candidateMaterial = validateMaterial({ jsonlText: jsonl, ledgerCsvText: "", intentId: DEFAULT_INTENT });
    if (!candidateMaterial.ok) {
      return sendJson(res, 422, { error: "The prepared Anjoman handoff failed strict preflight.", issues: candidateMaterial.issues });
    }
    const unverifiedRows = candidates.filter((row) =>
      ["llm", "synthetic", "generated", "model"].includes(String(row.provenance?.source_kind || "").toLowerCase()) ||
      !/^https:\/\//i.test(String(row.provenance?.source_url || ""))
    ).length;
    const candidatePackSha256 = sha256(Buffer.from(jsonl, "utf8"));
    return sendJson(res, 200, {
      schemaVersion: "telegraph-anjoman-handoff/v1",
      destination: "https://anjoman.ai/dashboard/eval",
      intentId: DEFAULT_INTENT,
      sourcePackSha256: material.packSha256,
      candidatePackSha256,
      candidateCount: candidates.length,
      jsonl,
      preflight: { ok: true, rowCount: candidateMaterial.rowCount, ledgerStatus: candidateMaterial.ledgerStatus },
      protocolProvenance: unverifiedRows ? "UNVERIFIED" : "ATTESTED",
      submissionReady: false,
      localOnly: true,
      unverifiedRows,
      warnings: unverifiedRows
        ? [unverifiedRows + " candidate row(s) retain LLM/generated provenance and will remain unverified at the protocol."]
        : [],
      signingAndUpload: "NOT AUTHORIZED while submissionReady=false. Do not sign or upload. If readiness gates later pass and the user explicitly authorizes submission, Anjoman authenticated Evaluators UI only; Eval Studio remains export-only."
    });
  }

  if (req.method === "POST" && route === "/api/submission/submit") {
    return sendJson(res, 410, {
      error: "Direct wallet signing and uploads are disabled by product design. Prepare the handoff package in Eval Studio, then sign and upload through Anjoman's authenticated Evaluators UI."
    });
  }

  if (req.method === "GET" && route === "/api/submission-batches") {
    return sendJson(res, 200, { submissionBatches: submissionBatchLedger() });
  }

  if (req.method === "POST" && route === "/api/submission-batches/prepare") {
    const body = await parseRequestBody(req);
    const material = getMaterial();
    if (!material) return sendJson(res, 409, { error: "Load a local material package before preparing a tracked batch." });
    if (!material.ok) return sendJson(res, 422, { error: "Strict material preflight must pass before preparing a tracked batch." });
    const sourceReviews = getSourceReviews(material);
    if (!sourceReviews.audit.ok) return sendJson(res, 409, { error: "Source-review integrity failed; batch preparation is blocked." });
    const candidates = buildNewPromptSubmissionCandidates(material.rows, sourceReviews);
    if (!candidates.length) return sendJson(res, 409, { error: "No reviewer-confirmed new-prompt candidates are ready." });
    const jsonl = candidates.map((row) => JSON.stringify(row)).join("\n") + "\n";
    const candidatePackSha256 = sha256(Buffer.from(jsonl, "utf8"));
    if (body.candidatePackSha256 !== candidatePackSha256) {
      return sendJson(res, 409, { error: "The prepared candidate hash changed. Rebuild the handoff before tracking it." });
    }
    const ledger = submissionBatchLedger();
    if (!ledger.ok) return sendJson(res, 409, { error: "Audit integrity failed; submission batch history cannot be changed." });
    const existing = ledger.batches.find((batch) => batch.candidatePackSha256 === candidatePackSha256);
    if (existing) {
      return sendJson(res, 200, {
        alreadyTracked: true,
        downloadAllowed: existing.currentState === "PREPARED" && !existing.receipt,
        batch: existing
      });
    }
    const config = getConfig();
    const openBatch = ledger.batches.find((batch) =>
      batch.expectedSubmitter === (config.submitter || null) &&
      ((batch.currentState === "PREPARED" && !batch.receipt) ||
       ["RECEIPT_RECORDED_PENDING_READBACK", "RECEIPT_PARTIAL", "RECEIPT_RECORDED_UNCORRELATED",
        "READBACK_DELTA_MISMATCH", "READBACK_INCONSISTENT"].includes(batch.currentState))
    );
    if (openBatch) {
      return sendJson(res, 409, {
        error: "Another batch for this signer is still awaiting a receipt or an unambiguous readback. Reconcile or mark that batch before preparing another.",
        pendingBatchId: openBatch.batchId
      });
    }
    const sourceRowIds = candidates.map((candidate) => {
      const match = material.rows.find((row) => {
        const review = sourceReviews.byRow?.[String(row.rowId)];
        return review?.candidate?.prompt === candidate.prompt &&
          review?.candidate?.chosen === candidate.chosen &&
          review?.candidate?.rejected === candidate.rejected;
      });
      return match?.rowId ?? null;
    });
    const latest = readLatestNetwork();
    const latestAge = latest?.fetchedAt ? Date.now() - Date.parse(latest.fetchedAt) : Infinity;
    const baselineSnapshot = Number.isFinite(latestAge) && latestAge >= 0 && latestAge <= MAX_EVIDENCE_AGE_MS
      ? latest : null;
    const batch = createSubmissionBatch({
      intentId: DEFAULT_INTENT,
      sourcePackSha256: material.packSha256,
      candidatePackSha256,
      candidates,
      sourceRowIds,
      submitter: config.submitter,
      baselineSnapshot
    });
    audit("SUBMISSION_BATCH_PREPARED", { batch });
    return sendJson(res, 201, { alreadyTracked: false, downloadAllowed: true, batch });
  }

  const receiptParts = route.split("/");
  const receiptBatchId = receiptParts[3];
  if (req.method === "POST" && receiptParts.length === 5 && receiptParts[1] === "api" && receiptParts[2] === "submission-batches" && /^batch_[a-f0-9]{24}$/.test(receiptBatchId) && receiptParts[4] === "receipt") {
    const batchId = receiptBatchId;
    const ledger = submissionBatchLedger();
    if (!ledger.ok) return sendJson(res, 409, { error: "Audit integrity failed; submission receipt history is unavailable." });
    const batch = ledger.batches.find((item) => item.batchId === batchId);
    if (!batch) return sendJson(res, 404, { error: "Submission batch was not found." });
    if (batch.receipt) return sendJson(res, 409, { error: "This batch already has a recorded receipt; receipts are append-only." });
    const body = await parseRequestBody(req);
    const result = validateSubmissionReceipt(batch, body);
    if (!result.ok) return sendJson(res, 422, { error: "Receipt details need correction.", issues: result.issues });
    audit("SUBMISSION_RECEIPT_RECORDED", { batchId, receipt: result.receipt });
    return sendJson(res, 201, { receipt: result.receipt, submissionBatches: submissionBatchLedger() });
  }

  const cancelParts = route.split("/");
  const cancelBatchId = cancelParts[3];
  if (req.method === "POST" && cancelParts.length === 5 && cancelParts[1] === "api" && cancelParts[2] === "submission-batches" && /^batch_[a-f0-9]{24}$/.test(cancelBatchId) && cancelParts[4] === "cancel") {
    const batchId = cancelBatchId;
    const ledger = submissionBatchLedger();
    if (!ledger.ok) return sendJson(res, 409, { error: "Audit integrity failed; submission batch history is unavailable." });
    const batch = ledger.batches.find((item) => item.batchId === batchId);
    if (!batch) return sendJson(res, 404, { error: "Submission batch was not found." });
    if (batch.receipt || batch.currentState !== "PREPARED") {
      return sendJson(res, 409, { error: "Only a prepared batch with no receipt can be marked not submitted." });
    }
    const body = await parseRequestBody(req);
    const reason = String(body.reason || "").trim().slice(0, 300);
    audit("SUBMISSION_BATCH_CANCELLED", { batchId, cancelledAt: new Date().toISOString(), reason: reason || "User marked the batch as not submitted." });
    return sendJson(res, 200, { submissionBatches: submissionBatchLedger() });
  }

  if (req.method === "GET" && route === "/api/network/latest") {
    const network = readLatestNetwork();
    return sendJson(res, 200, { network: networkSummary(network) });
  }

  if (req.method === "GET" && route === "/api/audit/recovery") {
    return sendJson(res, 200, inspectAuditRecovery({ localDir: LOCAL_DIR, backupRoot: AUDIT_BACKUP_DIR }));
  }

  if (req.method === "POST" && route === "/api/audit/backup") {
    const current = inspectAuditRecovery({ localDir: LOCAL_DIR, backupRoot: AUDIT_BACKUP_DIR });
    if (!current.current.mainAudit.ok || !current.current.sourceReviewAudit.ok) {
      return sendJson(res, 409, { error: "A verified backup cannot be created while either current event chain is invalid.", current });
    }
    try {
      const backup = createAuditBackup({ localDir: LOCAL_DIR, backupRoot: AUDIT_BACKUP_DIR });
      return sendJson(res, 201, { backup, recovery: inspectAuditRecovery({ localDir: LOCAL_DIR, backupRoot: AUDIT_BACKUP_DIR }) });
    } catch (error) {
      return sendJson(res, 409, { error: "Recovery snapshot creation failed.", detail: error.message });
    }
  }

  if (req.method === "POST" && route === "/api/audit/restore") {
    const body = await parseRequestBody(req);
    try {
      const restored = restoreAuditBackup({
        localDir: LOCAL_DIR,
        backupRoot: AUDIT_BACKUP_DIR,
        backupId: body.backupId,
        confirmation: body.confirmation
      });
      return sendJson(res, 200, {
        restored,
        recovery: inspectAuditRecovery({ localDir: LOCAL_DIR, backupRoot: AUDIT_BACKUP_DIR })
      });
    } catch (error) {
      return sendJson(res, 409, { error: "Verified recovery restore was refused or failed.", detail: error.message });
    }
  }

  const historyRunMatch = route.match(/^\/api\/history\/runs\/([a-f0-9-]{36})$/i);
  if (req.method === "GET" && historyRunMatch) {
    const runId = historyRunMatch[1];
    const runPath = join(RUNS_DIR, runId + ".json");
    if (!existsSync(runPath)) return sendJson(res, 404, { error: "The recorded readiness run was not found." });
    const run = readJson(runPath, null);
    if (!run || run.runId !== runId) return sendJson(res, 409, { error: "The stored run does not match the requested identity." });
    const summary = loadStore().runs.find((item) => item.runId === runId) || null;
    const networkSnapshotId = summary?.networkSnapshotId || run.evidence?.networkSnapshotId || null;
    const networkSnapshot = networkSnapshotId && /^[a-f0-9-]{36}$/i.test(networkSnapshotId)
      ? readJson(join(NETWORK_DIR, networkSnapshotId + ".json"), null)
      : null;
    return sendJson(res, 200, {
      run,
      summary,
      network: networkSnapshot ? networkSummary(networkSnapshot) : null,
      networkSnapshotAvailable: Boolean(networkSnapshot)
    });
  }

  if (req.method === "GET" && route === "/api/history") {
    const recovery = inspectAuditRecovery({ localDir: LOCAL_DIR, backupRoot: AUDIT_BACKUP_DIR });
    const integrity = recovery.current.mainAudit;
    let events = [];
    let sourceReviewEvents = [];
    if (integrity.ok) {
      try { events = readAuditEvents(AUDIT_FILE).slice(-100).reverse(); }
      catch { events = []; }
    }
    if (recovery.current.sourceReviewAudit.ok) {
      try { sourceReviewEvents = readAuditEvents(SOURCE_REVIEW_FILE).slice(-100).reverse(); }
      catch { sourceReviewEvents = []; }
    }
    return sendJson(res, 200, {
      audit: integrity,
      sourceReviewAudit: recovery.current.sourceReviewAudit,
      recovery,
      events,
      sourceReviewEvents,
      runs: loadStore().runs.slice().reverse()
    });
  }

  if (req.method === "GET" && route === "/api/quality/latest") {
    return sendJson(res, 200, { quality: store.quality });
  }

  if (req.method === "GET" && route === "/api/readiness/latest") {
    return sendJson(res, 200, { readiness: store.readiness });
  }

  if (req.method === "POST" && route === "/api/material/load-current") {
    const sourcePack = join(PROJECT_DIR, "reviewer-synthetic.jsonl");
    const sourceLedger = join(PROJECT_DIR, "reviewer-synthetic.csv");
    if (!existsSync(sourcePack)) return sendJson(res, 404, { error: "The known local JSONL package was not found in the project folder." });
    const packBuffer = readFileSync(sourcePack);
    const ledgerBuffer = existsSync(sourceLedger) ? readFileSync(sourceLedger) : Buffer.from("");
    const material = validateMaterial({
      jsonlText: packBuffer.toString("utf8"),
      ledgerCsvText: ledgerBuffer.toString("utf8"),
      intentId: DEFAULT_INTENT
    });
    if (!material.ok) return sendJson(res, 422, {
      error: "Strict preflight rejected the known package. Existing local material was preserved.",
      issues: material.issues,
      material: materialSummary(material)
    });
    writeAtomic(PACK_FILE, packBuffer);
    if (ledgerBuffer.length) writeAtomic(LEDGER_FILE, ledgerBuffer);
    else if (existsSync(LEDGER_FILE)) writeAtomic(LEDGER_FILE, "");
    const importedAt = new Date().toISOString();
    const packHash = sha256(packBuffer);
    const ledgerHash = ledgerBuffer.length ? sha256(ledgerBuffer) : null;
    const next = loadStore();
    next.material = {
      intentId: DEFAULT_INTENT, fileName: basename(sourcePack), rowCount: material.rowCount,
      packSha256: packHash, ledgerSha256: ledgerHash, ledgerStatus: material.ledgerStatus,
      preflightOk: material.ok, importedAt
    };
    next.quality = null;
    next.readiness = null;
    saveStore(next);
    audit("MATERIAL_IMPORTED", { intentId: DEFAULT_INTENT, rowCount: material.rowCount, packSha256: packHash, ledgerSha256: ledgerHash, ledgerStatus: material.ledgerStatus, preflightOk: material.ok });
    const current = getMaterial();
    return sendJson(res, material.ok ? 200 : 422, { material: materialSummary(current) });
  }

  if (req.method === "POST" && route === "/api/material/import") {
    const body = await parseRequestBody(req);
    if (typeof body.jsonl !== "string" || !body.jsonl.trim()) return sendJson(res, 400, { error: "Provide a JSONL string." });
    if (typeof body.ledgerCsv !== "undefined" && typeof body.ledgerCsv !== "string") return sendJson(res, 400, { error: "ledgerCsv must be a string." });
    const packBuffer = Buffer.from(body.jsonl, "utf8");
    const ledgerBuffer = Buffer.from(body.ledgerCsv || "", "utf8");
    const material = validateMaterial({ jsonlText: body.jsonl, ledgerCsvText: body.ledgerCsv || "", intentId: DEFAULT_INTENT });
    if (!material.ok) return sendJson(res, 422, {
      error: "Strict preflight rejected this import. Existing local material was preserved.",
      issues: material.issues,
      material: materialSummary(material)
    });
    writeAtomic(PACK_FILE, packBuffer);
    if (ledgerBuffer.length) writeAtomic(LEDGER_FILE, ledgerBuffer);
    else if (existsSync(LEDGER_FILE)) writeAtomic(LEDGER_FILE, "");
    const importedAt = new Date().toISOString();
    const packHash = sha256(packBuffer);
    const ledgerHash = ledgerBuffer.length ? sha256(ledgerBuffer) : null;
    const next = loadStore();
    next.material = {
      intentId: DEFAULT_INTENT, fileName: "browser-local-import.jsonl", rowCount: material.rowCount,
      packSha256: packHash, ledgerSha256: ledgerHash, ledgerStatus: material.ledgerStatus,
      preflightOk: material.ok, importedAt
    };
    next.quality = null;
    next.readiness = null;
    saveStore(next);
    audit("MATERIAL_IMPORTED", { intentId: DEFAULT_INTENT, rowCount: material.rowCount, packSha256: packHash, ledgerSha256: ledgerHash, ledgerStatus: material.ledgerStatus, preflightOk: material.ok });
    const current = getMaterial();
    return sendJson(res, material.ok ? 200 : 422, { material: materialSummary(current) });
  }

  if (req.method === "POST" && route === "/api/source-reviews/save") {
    const body = await parseRequestBody(req);
    const material = getMaterial();
    if (!material) return sendJson(res, 409, { error: "Load a local material package before reviewing a source." });
    if (!material.ok) return sendJson(res, 422, { error: "Strict material validation must pass before source review.", issues: material.issues });
    const row = material.rows.find((item) => String(item.rowId) === String(body.rowId));
    if (!row) return sendJson(res, 404, { error: "The selected row was not found in the current material package." });
    const validated = validateSourceReviewInput(body, { row, packSha256: material.packSha256 });
    if (!validated.ok) return sendJson(res, 422, { error: "Source review validation failed.", issues: validated.issues });
    const event = appendSourceReview(validated.record);
    audit("SOURCE_REVIEW_SAVED", {
      rowId: validated.record.rowId,
      packSha256: material.packSha256,
      reviewId: validated.record.reviewId,
      reviewStatus: validated.record.status,
      sourceRole: validated.record.source.role,
      assessment: validated.record.assessment,
      decision: validated.record.decision,
      sourceReviewHash: event.hash
    });
    return sendJson(res, 200, {
      review: validated.record,
      sourceReviews: getSourceReviews(material),
      audit: { ok: true, eventHash: event.hash }
    });
  }

  if (req.method === "POST" && route === "/api/source-reviews/export-candidates") {
    const material = getMaterial();
    if (!material) return sendJson(res, 409, { error: "Load a local material package before exporting candidates." });
    const sourceReviews = getSourceReviews(material);
    if (!sourceReviews.audit.ok) return sendJson(res, 409, { error: "Source review integrity check failed; candidate export is blocked." });
    const candidates = buildSourceReviewedCandidates(material.rows, sourceReviews);
    if (!candidates.length) return sendJson(res, 409, { error: "No reviewer-confirmed, directly supported candidates are ready to export." });
    const jsonl = candidates.map((row) => JSON.stringify(row)).join("\n") + "\n";
    const id = randomUUID();
    const stem = "telegraph-source-reviewed-candidates-" + id;
    const jsonlName = stem + ".jsonl";
    const manifestName = stem + ".manifest.json";
    const reviewDetails = candidates.map((candidate) => {
      const sourceRow = findSourceRowForCandidate(material.rows, sourceReviews, candidate);
      if (!sourceRow) throw new Error("Candidate export could not be mapped uniquely to its original row.");
      const review = sourceReviews.byRow[String(sourceRow.rowId)];
      return {
        rowId: sourceRow.rowId,
        reviewId: review.reviewId,
        decision: review.decision,
        reviewer: review.reviewer,
        reviewedAt: review.createdAt,
        source: review.source,
        sources: review.sources || (review.source ? [review.source] : []),
        claim: review.claim,
        assessment: review.assessment,
        reviewNotes: review.reviewNotes
      };
    });
    const manifest = {
      schemaVersion: 1,
      product: "Telegraph Eval Studio",
      exportType: "LOCAL_SOURCE_REVIEW_CANDIDATES",
      visibility: "LOCAL_ONLY_INTERNAL_REVIEW",
      generatedAt: new Date().toISOString(),
      intentId: DEFAULT_INTENT,
      sourcePackSha256: material.packSha256,
      candidatePackSha256: sha256(jsonl),
      originalRowCount: material.rowCount,
      candidateRowCount: candidates.length,
      protocolProvenance: "UNVERIFIED",
      submissionReady: false,
      reviews: reviewDetails,
      limitations: [
        "This is a local review candidate export, not a Telegraph submission package or protocol attestation.",
        "The original provenance object is preserved; LLM-generated rows remain labelled as LLM-generated.",
        "Human source review does not itself establish cryptographic provenance or protocol attestation.",
        "Only reviewer-confirmed rows with direct supporting evidence are included.",
        "Independent source status is recorded as a reviewer classification and is not inferred from a different domain."
      ]
    };
    writeAtomic(join(EXPORTS_DIR, jsonlName), jsonl);
    writeAtomic(join(EXPORTS_DIR, manifestName), JSON.stringify(manifest, null, 2) + "\n");
    audit("SOURCE_REVIEW_CANDIDATES_EXPORTED", {
      sourcePackSha256: material.packSha256,
      candidatePackSha256: manifest.candidatePackSha256,
      candidateRowCount: candidates.length,
      manifestName
    });
    return sendJson(res, 200, {
      fileName: jsonlName,
      manifestName,
      downloadUrl: "/api/source-review-exports/" + jsonlName,
      manifestUrl: "/api/source-review-exports/" + manifestName,
      candidateRowCount: candidates.length,
      candidatePackSha256: manifest.candidatePackSha256,
      submissionReady: false
    });
  }

  if (req.method === "POST" && route === "/api/quality/run") {
    const material = getMaterial();
    if (!material) return sendJson(res, 409, { error: "Load a local package before running quality checks." });
    if (!material.ok) return sendJson(res, 422, {
      error: "Strict preflight blocked the official checker. The adapter kit skips invalid rows; Eval Studio refuses partial evaluation.",
      issues: material.issues,
      material: materialSummary(material)
    });
    if (!existsSync(join(ADAPTER_KIT_DIR, "float_runtime", "train_adapter.py"))) {
      return sendJson(res, 503, { error: "Official adapter kit not found at the configured local path." });
    }

    const runId = randomUUID();
    const startedAt = new Date().toISOString();
    const adapterCommit = adapterKitCommit();
    const args = [
      "-u", "-m", "float_runtime.train_adapter",
      "--intent", DEFAULT_INTENT,
      "--data", PACK_FILE,
      "--check-data"
    ];
    const commandLabel = "python " + args.map((arg) => JSON.stringify(arg)).join(" ");
    const childResult = await runChild("python", args, { cwd: ADAPTER_KIT_DIR, timeoutMs: 60000 });
    const finishedAt = new Date().toISOString();
    const metrics = parseOfficialMetrics(childResult.stdout);
    const countMatches = metrics.checkedPairs === material.rowCount;
    const status = childResult.timedOut || childResult.exitCode === null
      ? "ERROR"
      : (childResult.exitCode === 1 || metrics.verdict === "FAIL")
        ? "FAIL"
        : childResult.exitCode === 0 && countMatches && metrics.verdict === "PASS"
          ? "PASS"
          : "ERROR";
    const quality = {
      runId, status, startedAt, finishedAt,
      inputSha256: material.packSha256,
      inputRows: material.rowCount,
      checkedPairs: metrics.checkedPairs,
      countMatches,
      adapterKitCommit: adapterCommit,
      command: commandLabel,
      exitCode: childResult.exitCode,
      timedOut: childResult.timedOut,
      metrics,
      stdout: childResult.stdout,
      stderr: childResult.stderr,
      error: childResult.error
    };
    const next = loadStore();
    next.quality = quality;
    next.readiness = null;
    saveStore(next);
    audit("OFFICIAL_QUALITY_RUN", {
      runId, status, inputSha256: material.packSha256, checkedPairs: metrics.checkedPairs,
      exitCode: childResult.exitCode, adapterKitCommit: adapterCommit, metrics
    });
    return sendJson(res, status === "PASS" ? 200 : 422, { quality });
  }

  if (req.method === "POST" && route === "/api/quality/order-sensitivity") {
    const material = getMaterial();
    if (!material) return sendJson(res, 409, { error: "Load a local package before running the order-sensitivity diagnostic." });
    if (!material.ok) return sendJson(res, 422, { error: "Strict material preflight must pass before running the diagnostic." });
    const officialQuality = getQuality();
    if (!officialQuality || officialQuality.inputSha256 !== material.packSha256) {
      return sendJson(res, 409, { error: "Run the official exact-order quality gate for this exact package before the sensitivity diagnostic." });
    }
    if (!existsSync(join(ADAPTER_KIT_DIR, "float_runtime", "train_adapter.py"))) {
      return sendJson(res, 503, { error: "Official adapter kit not found at the configured local path." });
    }
    try {
      const diagnostic = await runQualityOrderSensitivity(material, officialQuality);
      writeAtomic(
        join(RUNS_DIR, "quality-order-sensitivity-" + diagnostic.runId + ".json"),
        JSON.stringify(diagnostic, null, 2) + "\n"
      );
      const next = loadStore();
      if (!next.quality || next.quality.inputSha256 !== material.packSha256) {
        return sendJson(res, 409, { error: "The official quality result changed during the diagnostic; result was not attached to current state." });
      }
      next.quality.orderSensitivity = diagnostic;
      next.readiness = null;
      saveStore(next);
      audit("QUALITY_ORDER_SENSITIVITY_RUN", {
        runId: diagnostic.runId, inputSha256: diagnostic.inputSha256,
        inputRows: diagnostic.inputRows, officialGateStatus: diagnostic.officialGateStatus,
        status: diagnostic.status, passCount: diagnostic.passCount,
        failCount: diagnostic.failCount, errorCount: diagnostic.errorCount,
        surfaceProbeRange: diagnostic.surfaceProbeRange, seeds: diagnostic.seeds,
        sourceFileModified: diagnostic.sourceFileModified,
        thresholdsChanged: diagnostic.thresholdsChanged
      });
      return sendJson(res, 200, { orderSensitivity: diagnostic });
    } catch (error) {
      return sendJson(res, 502, { error: "Order-sensitivity diagnostic failed.", detail: error.message });
    }
  }

  if (req.method === "POST" && route === "/api/quality/sensitivity-matrix") {
    const material = getMaterial();
    if (!material) return sendJson(res, 409, { error: "Load a local package before running the sensitivity matrix." });
    if (!material.ok) return sendJson(res, 422, { error: "Strict material preflight must pass before running the sensitivity matrix." });
    const officialQuality = getQuality();
    if (!officialQuality || officialQuality.inputSha256 !== material.packSha256) {
      return sendJson(res, 409, { error: "Run the official exact-order quality gate for this exact package before the sensitivity matrix." });
    }
    if (!existsSync(join(ADAPTER_KIT_DIR, "float_runtime", "train_adapter.py"))) {
      return sendJson(res, 503, { error: "Official adapter kit not found at the configured local path." });
    }
    try {
      const diagnostic = await runQualitySensitivityMatrix(material, officialQuality);
      writeAtomic(
        join(RUNS_DIR, "quality-sensitivity-matrix-" + diagnostic.runId + ".json"),
        JSON.stringify(diagnostic, null, 2) + "\n"
      );
      const next = loadStore();
      if (!next.quality || next.quality.inputSha256 !== material.packSha256) {
        return sendJson(res, 409, { error: "The official quality result changed during the matrix; result was not attached to current state." });
      }
      next.quality.sensitivityMatrix = diagnostic;
      next.readiness = null;
      saveStore(next);
      audit("QUALITY_SENSITIVITY_MATRIX_RUN", {
        runId: diagnostic.runId,
        inputSha256: diagnostic.inputSha256,
        inputRows: diagnostic.inputRows,
        officialGateStatus: diagnostic.officialGateStatus,
        status: diagnostic.status,
        totalRuns: diagnostic.totalRuns,
        passCount: diagnostic.passCount,
        failCount: diagnostic.failCount,
        errorCount: diagnostic.errorCount,
        byConfiguration: diagnostic.byConfiguration,
        sourceFileModified: diagnostic.sourceFileModified,
        thresholdsChanged: diagnostic.thresholdsChanged
      });
      return sendJson(res, 200, { sensitivityMatrix: diagnostic });
    } catch (error) {
      return sendJson(res, 502, { error: "Sample-size/split sensitivity matrix failed.", detail: error.message });
    }
  }

  if (req.method === "POST" && route === "/api/network/refresh") {
    const result = await refreshNetwork();
    return sendJson(res, 200, { network: result.summary });
  }

  if (req.method === "POST" && route === "/api/readiness/run") {
    const material = getMaterial();
    const quality = getQuality();
    const network = readLatestNetwork();
    const batchLedger = submissionBatchLedger();
    const readiness = deriveReadiness({
      material, quality, network,
      submissionBatches: batchLedger.ok ? batchLedger.batches : []
    });
    readiness.runId = randomUUID();
    const runFile = readiness.runId + ".json";
    writeAtomic(join(RUNS_DIR, runFile), JSON.stringify(readiness, null, 2) + "\n");
    const next = loadStore();
    next.readiness = readiness;
    next.runs.push({
      runId: readiness.runId,
      generatedAt: readiness.generatedAt,
      status: readiness.status,
      headline: readiness.headline,
      packSha256: material?.packSha256 ?? null,
      networkSnapshotId: network?.snapshotId ?? null,
      qualityRunId: quality?.runId ?? null
    });
    next.runs = next.runs.slice(-100);
    saveStore(next);
    audit("READINESS_RUN", {
      runId: readiness.runId, status: readiness.status,
      packSha256: material?.packSha256 ?? null,
      networkSnapshotId: network?.snapshotId ?? null,
      qualityRunId: quality?.runId ?? null,
      ruleVersion: readiness.ruleVersion
    });
    return sendJson(res, 200, { readiness: sanitizeReadiness(readiness) });
  }

  if (req.method === "POST" && route === "/api/evidence/export") {
    const readiness = loadStore().readiness;
    if (!readiness) return sendJson(res, 409, { error: "Run readiness before exporting evidence." });
    const before = auditStatus();
    if (!before.ok) return sendJson(res, 409, { error: "Audit integrity check failed; export is blocked.", audit: before });
    const material = getMaterial();
    const quality = getQuality();
    const network = readLatestNetwork();
    const manifest = buildExportManifest({ readiness, material, quality, network, auditCheck: before });
    const manifestText = JSON.stringify(manifest, null, 2) + "\n";
    const manifestHash = sha256(manifestText);
    const fileName = `telegraph-eval-studio-${readiness.runId}.json`;
    writeAtomic(join(EXPORTS_DIR, fileName), manifestText);
    audit("EVIDENCE_EXPORTED", { runId: readiness.runId, fileName, manifestSha256: manifestHash });
    return sendJson(res, 200, { fileName, sha256: manifestHash, downloadUrl: "/api/exports/" + fileName });
  }

  if (req.method === "GET" && route.startsWith("/api/source-review-exports/")) {
    const fileName = basename(route.slice("/api/source-review-exports/".length));
    if (!/^telegraph-source-reviewed-candidates-[a-f0-9-]+\.(?:jsonl|manifest\.json)$/.test(fileName)) {
      return sendJson(res, 400, { error: "Invalid source-review export name." });
    }
    const filePath = join(EXPORTS_DIR, fileName);
    if (!existsSync(filePath)) return sendJson(res, 404, { error: "Source-review export not found." });
    const data = readFileSync(filePath);
    const isJsonl = fileName.endsWith(".jsonl");
    res.writeHead(200, {
      "Content-Type": isJsonl ? "application/x-ndjson; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Length": data.length,
      "Content-Disposition": "attachment; filename=\"" + fileName + "\"",
      "Cache-Control": "no-store"
    });
    return res.end(data);
  }

  if (req.method === "GET" && route.startsWith("/api/exports/")) {
    const fileName = basename(route.slice("/api/exports/".length));
    if (!/^[a-zA-Z0-9._-]+\.json$/.test(fileName)) return sendJson(res, 400, { error: "Invalid export name." });
    const filePath = join(EXPORTS_DIR, fileName);
    if (!existsSync(filePath)) return sendJson(res, 404, { error: "Export not found." });
    const data = readFileSync(filePath);
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": data.length,
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store"
    });
    return res.end(data);
  }

  return sendJson(res, 404, { error: "API route not found." });
}

function contentType(path) {
  const extension = extname(path).toLowerCase();
  return ({
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".json": "application/json; charset=utf-8",
    ".mp4": "video/mp4"
  })[extension] || "application/octet-stream";
}

const server = createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");

  const localError = checkLocalRequest(req);
  if (localError) return sendJson(res, 403, { error: localError });

  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  try {
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    if (req.method !== "GET" && req.method !== "HEAD") return sendText(res, 405, "Method not allowed.");

    const requested = url.pathname === "/" ? (PUBLIC_REVIEWER_MODE ? "index.public.html" : "index.html") : decodeURIComponent(url.pathname.slice(1));
    const filePath = resolve(PUBLIC_DIR, requested);
    if (!filePath.startsWith(PUBLIC_DIR + sep) && filePath !== join(PUBLIC_DIR, "index.html")) {
      return sendText(res, 403, "Forbidden.");
    }
    if (!existsSync(filePath) || !statSync(filePath).isFile()) return sendText(res, 404, "Not found.");
    const data = readFileSync(filePath);
    const isVideo = extname(filePath).toLowerCase() === ".mp4";
    if (isVideo && req.headers.range) {
      const match = /^bytes=(\\d*)-(\\d*)$/.exec(String(req.headers.range));
      if (!match || (!match[1] && !match[2])) {
        res.writeHead(416, { "Content-Range": `bytes */${data.length}`, "Accept-Ranges": "bytes", "Cache-Control": "no-store" });
        return res.end();
      }
      let start;
      let end;
      if (!match[1]) {
        const suffixLength = Number(match[2]);
        start = Math.max(0, data.length - suffixLength);
        end = data.length - 1;
      } else {
        start = Number(match[1]);
        end = match[2] ? Number(match[2]) : data.length - 1;
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= data.length || end < start) {
        res.writeHead(416, { "Content-Range": `bytes */${data.length}`, "Accept-Ranges": "bytes", "Cache-Control": "no-store" });
        return res.end();
      }
      end = Math.min(end, data.length - 1);
      const chunk = data.subarray(start, end + 1);
      res.writeHead(206, {
        "Content-Type": "video/mp4",
        "Content-Length": chunk.length,
        "Content-Range": `bytes ${start}-${end}/${data.length}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store"
      });
      if (req.method === "HEAD") return res.end();
      return res.end(chunk);
    }
    res.writeHead(200, {
      "Content-Type": contentType(filePath),
      "Content-Length": data.length,
      ...(isVideo ? { "Accept-Ranges": "bytes" } : {}),
      "Cache-Control": "no-store"
    });
    if (req.method === "HEAD") return res.end();
    return res.end(data);
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return sendJson(res, statusCode, { error: statusCode === 500 ? "Local service error." : error.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log("Telegraph Eval Studio local server ready.");
  console.log(`Open http://${HOST}:${PORT}`);
  console.log("Loopback only. Raw material stays under app/.local/.");
});

process.on("SIGINT", () => server.close(() => process.exit(0)));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
