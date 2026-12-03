import { createHash } from "node:crypto";

export const RULE_VERSION = "readiness-rules/1.1.0";
export const DEFAULT_INTENT = "WEB_SEARCH_GENERAL";

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function parseCsv(text) {
  text = text.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let state = "field-start";

  const pushCell = () => {
    row.push(cell);
    cell = "";
    state = "field-start";
  };
  const pushRow = () => {
    pushCell();
    if (row.some((part) => part.trim() !== "")) rows.push(row);
    row = [];
  };
  const isNewline = (value) => value === "\n" || value === "\r";

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (state === "quoted") {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          state = "after-quote";
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (state === "after-quote") {
      if (ch === ",") {
        pushCell();
      } else if (isNewline(ch)) {
        if (ch === "\r" && text[i + 1] === "\n") i += 1;
        pushRow();
      } else if (ch !== " " && ch !== "\t") {
        throw new Error("CSV contains characters after a closing quote.");
      }
      continue;
    }

    if (state === "field-start") {
      if (ch === '"') {
        state = "quoted";
      } else if (ch === ",") {
        pushCell();
      } else if (isNewline(ch)) {
        if (ch === "\r" && text[i + 1] === "\n") i += 1;
        pushRow();
      } else {
        cell += ch;
        state = "unquoted";
      }
      continue;
    }

    if (state === "unquoted") {
      if (ch === '"') {
        throw new Error("CSV contains a quote inside an unquoted field.");
      }
      if (ch === ",") {
        pushCell();
      } else if (isNewline(ch)) {
        if (ch === "\r" && text[i + 1] === "\n") i += 1;
        pushRow();
      } else {
        cell += ch;
      }
    }
  }

  if (state === "quoted") throw new Error("CSV contains an unterminated quoted field.");
  if (cell.length || row.length || state !== "field-start") pushRow();
  if (!rows.length) return { headers: [], records: [] };

  const headers = rows[0].map((value) => value.trim().replace(/^\uFEFF/, ""));
  if (headers.some((header) => !header)) throw new Error("CSV contains an empty header.");
  const normalizedHeaders = headers.map((header) => header.toLowerCase());
  if (new Set(normalizedHeaders).size !== headers.length) throw new Error("CSV contains duplicate headers.");

  const records = rows.slice(1).map((values, index) => {
    if (values.length !== headers.length) {
      throw new Error("CSV row " + (index + 2) + " has " + values.length + " columns; expected " + headers.length + ".");
    }
    const record = {};
    headers.forEach((header, i) => {
      record[header] = (values[i] ?? "").trim();
    });
    record.__line = index + 2;
    return record;
  });
  return { headers, records };
}

function parseJsonl(text, intentId) {
  const source = text.replace(/^\uFEFF/, "");
  const lines = source.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();

  const rows = [];
  const issues = [];
  const seenPrompts = new Set();
  const seenPairs = new Set();

  lines.forEach((line, index) => {
    const lineNo = index + 1;
    if (Buffer.byteLength(line, "utf8") > 64 * 1024) {
      issues.push({ code: "row_too_large", row: lineNo, message: "JSONL row exceeds the 64 KiB protocol row limit." });
    }

    if (!line.trim()) return;

    let row;
    try {
      row = JSON.parse(line);
    } catch {
      issues.push({ code: "malformed_json", row: lineNo, message: "Line is not valid JSON." });
      return;
    }

    if (!row || typeof row !== "object" || Array.isArray(row)) {
      issues.push({ code: "not_object", row: lineNo, message: "Each line must be a JSON object." });
      return;
    }

    if (row.intent_id !== intentId) {
      issues.push({ code: "wrong_intent", row: lineNo, message: "Intent ID is missing or does not match the selected Intent." });
    }

    const kind = row.label_kind ?? "preference_pair";
    if (kind !== "preference_pair") {
      issues.push({ code: "wrong_label_kind", row: lineNo, message: "Only preference_pair rows can enter this judgment-pair workflow." });
    }

    for (const field of ["prompt", "chosen", "rejected"]) {
      if (typeof row[field] !== "string" || !row[field].trim()) {
        issues.push({ code: "missing_field", row: lineNo, field, message: "Required field must be a non-empty string." });
      }
    }

    for (const field of ["prompt", "chosen", "rejected"]) {
      if (typeof row[field] === "string" && /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(row[field])) {
        issues.push({ code: "control_chars", row: lineNo, field, message: "Text fields must not contain NUL or disallowed control characters." });
      }
    }

    if (row.margin !== undefined && row.margin !== null && (typeof row.margin !== "number" || !Number.isFinite(row.margin))) {
      issues.push({ code: "invalid_margin", row: lineNo, message: "Optional margin must be a finite JSON number." });
    }

    if (row.provenance !== undefined && row.provenance !== null) {
      if (typeof row.provenance !== "object" || Array.isArray(row.provenance)) {
        issues.push({ code: "invalid_provenance", row: lineNo, message: "Optional provenance must be a JSON object." });
      } else {
        for (const field of ["source_kind", "source_url"]) {
          if (row.provenance[field] !== undefined && row.provenance[field] !== null && typeof row.provenance[field] !== "string") {
            issues.push({ code: "invalid_provenance_field", row: lineNo, field, message: "Provenance " + field + " must be a string." });
          }
        }
        if (typeof row.provenance.source_url === "string" && row.provenance.source_url.trim()) {
          try {
            const sourceUrl = new URL(row.provenance.source_url);
            if (sourceUrl.protocol !== "https:" || sourceUrl.username || sourceUrl.password) throw new Error("unsafe URL");
          } catch {
            issues.push({ code: "invalid_provenance_url", row: lineNo, message: "Provenance source_url must be a valid HTTPS URL without embedded credentials." });
          }
        }
      }
    }

    if (typeof row.prompt === "string" && typeof row.chosen === "string" && typeof row.rejected === "string") {
      const normalize = (value) => value.normalize("NFC").replace(/\s+/gu, " ").trim().toLowerCase();
      const promptKey = normalize(row.prompt);
      const chosenKey = normalize(row.chosen);
      const rejectedKey = normalize(row.rejected);
      const pairKey = sha256(JSON.stringify([promptKey, chosenKey, rejectedKey]));
      if (seenPrompts.has(promptKey)) {
        issues.push({ code: "duplicate_prompt", row: lineNo, message: "Prompt is duplicated after Unicode and whitespace normalization." });
      }
      if (chosenKey && chosenKey === rejectedKey) {
        issues.push({ code: "identical_pair_answers", row: lineNo, message: "Chosen and rejected answers must be meaningfully different." });
      }
      if (seenPairs.has(pairKey)) {
        issues.push({ code: "duplicate_pair", row: lineNo, message: "Preference pair is duplicated after Unicode and whitespace normalization." });
      }
      seenPrompts.add(promptKey);
      seenPairs.add(pairKey);
    }

    rows.push(row);
  });

  return { rows, issues, lineCount: lines.length };
}

const REQUIRED_LEDGER_COLUMNS = [
  "row_id", "coverage_cluster", "h2_workflow", "prompt", "better_answer", "worse_answer",
  "primary_source_url", "source_kind", "provenance_status", "retrieved_on",
  "human_review_status", "reviewer"
];

function validateLedger(csvText, rows) {
  if (!csvText || !csvText.trim()) {
    return { status: "MISSING", records: [], issues: [], alignment: false };
  }

  let parsed;
  try {
    parsed = parseCsv(csvText);
  } catch (error) {
    return { status: "INVALID", records: [], issues: [{ code: "csv_parse", message: error.message }], alignment: false };
  }

  const issues = [];
  const missingColumns = REQUIRED_LEDGER_COLUMNS.filter((column) => !parsed.headers.includes(column));
  if (missingColumns.length) {
    issues.push({ code: "missing_columns", message: "Ledger is missing required columns: " + missingColumns.join(", ") });
  }
  if (parsed.records.length !== rows.length) {
    issues.push({ code: "row_count_mismatch", message: `Ledger has ${parsed.records.length} rows; JSONL has ${rows.length}.` });
  }

  const seenIds = new Set();
  for (const record of parsed.records) {
    for (const column of REQUIRED_LEDGER_COLUMNS) {
      if (!String(record[column] ?? "").trim()) {
        issues.push({ code: "missing_ledger_value", row: record.__line, field: column, message: "Required ledger value " + column + " is empty." });
      }
    }
    if (!record.row_id) issues.push({ code: "missing_row_id", row: record.__line, message: "Ledger row ID is empty." });
    if (seenIds.has(record.row_id)) issues.push({ code: "duplicate_row_id", row: record.__line, message: "Ledger row ID is duplicated." });
    seenIds.add(record.row_id);
    if (record.primary_source_url) {
      try {
        const url = new URL(record.primary_source_url);
        if (url.protocol !== "https:" || url.username || url.password) throw new Error("not safe https");
      } catch {
        issues.push({ code: "unsafe_source_url", row: record.__line, message: "Declared source URL must be a valid HTTPS URL." });
      }
    } else {
      issues.push({ code: "missing_source_url", row: record.__line, message: "Ledger row has no declared primary source URL." });
    }
  }

  const comparable = Math.min(rows.length, parsed.records.length);
  for (let i = 0; i < comparable; i += 1) {
    const pair = rows[i];
    const record = parsed.records[i];
    if (
      pair.prompt !== record.prompt ||
      pair.chosen !== record.better_answer ||
      pair.rejected !== record.worse_answer
    ) {
      issues.push({ code: "row_alignment_mismatch", row: i + 1, message: "Ledger content does not match the JSONL pair at this row position." });
    }
  }

  const alignment = !issues.some((issue) =>
    ["missing_columns", "row_count_mismatch", "row_alignment_mismatch", "csv_parse"].includes(issue.code)
  );
  const status = issues.length ? "MISMATCH" : "ALIGNED";
  return { status, records: parsed.records, issues, alignment };
}

export const H2_EXPLICIT_WORKFLOWS = Object.freeze([
  { id: "current-ranked-web-results", title: "Return current ranked web results for a query", rawLabels: ["Current result ranking: source authority, freshness and relevance"] },
  { id: "current-company-supply-chain-mentions", title: "Return current web mentions of a company in supply-chain contexts", rawLabels: ["Current web search: company supply-chain mentions", "Current web search: industry-level supply-chain context"] }
]);

export const H2_MISSION_ROUTES = Object.freeze([
  { id: "asset-management-open-research", mission: "Asset Management", route: "Open research with receipts", requiredFamilies: ["WEB_SEARCH", "FACT_CHECK", "REGULATORY_FILING_MONITOR", "MACRO_ECONOMIC_INDICATOR"], workflowIds: ["current-ranked-web-results", "current-company-supply-chain-mentions"] },
  { id: "asset-management-defensible-mark", mission: "Asset Management", route: "Defensible private asset mark", requiredFamilies: ["WEB_SEARCH", "CORPORATE_REGISTRY_LOOKUP", "FACT_CHECK"], workflowIds: ["current-company-supply-chain-mentions"] },
  { id: "asset-management-forecast-scorecard", mission: "Asset Management", route: "Forecast accountability scorecard", requiredFamilies: ["EVENT_OUTCOME_RESOLUTION", "FACT_CHECK", "WEB_SEARCH"], workflowIds: ["current-ranked-web-results"] },
  { id: "personal-agent-heartbeat", mission: "Personal Agent", route: "Heartbeat with wallet and market", requiredFamilies: ["WEB_SEARCH", "QUESTION_ANSWERING", "WEATHER_CHECK", "CRYPTO_PRICE"], workflowIds: ["current-ranked-web-results"] },
  { id: "personal-agent-publish-skill", mission: "Personal Agent", route: "Assistant publishes a skill", requiredFamilies: ["CONTENT_EXTRACTION", "TASK_EXECUTION_QUALITY"], workflowIds: [] },
  { id: "personal-agent-two-agent-settlement", mission: "Personal Agent", route: "Two assistants settle a task", requiredFamilies: ["TASK_EXECUTION_QUALITY", "URL_SAFE"], workflowIds: [] }
]);

export function summarizeH2Coverage(ledgerRows = []) {
  const definitions = H2_EXPLICIT_WORKFLOWS.map((workflow) => ({ ...workflow, directCaseIds: [], partialCaseIds: [], uncoveredCaseIds: [] }));
  const byId = new Map(definitions.map((workflow) => [workflow.id, workflow]));
  const labelMap = new Map();
  for (const workflow of definitions) for (const label of workflow.rawLabels) labelMap.set(label, workflow.id);
  const rowMappings = ledgerRows.map((row, index) => {
    const rowId = String(row?.row_id ?? "MISSING-" + String(index + 1));
    const caseId = "WEB_SEARCH_GENERAL-ROW-" + rowId.padStart(2, "0");
    const rawWorkflow = String(row?.h2_workflow ?? "");
    const workflowId = labelMap.get(rawWorkflow) ?? null;
    const workflow = workflowId ? byId.get(workflowId) : null;
    let status = "UNCOVERED";
    let classification = "UNMAPPED";
    let reason = "No explicit Bounty #145 workflow mapping was found for this case.";
    const researchContextRows = new Set(["21", "22", "23", "24"]);
    const industryContextRows = new Set(["28", "29", "47", "48"]);
    if (workflowId === "current-company-supply-chain-mentions" && !researchContextRows.has(rowId) && !industryContextRows.has(rowId) && rawWorkflow === "Current web search: company supply-chain mentions") {
      status = "COVERED"; classification = "DIRECT_COMPANY_CONTEXT";
      reason = "Company-specific question about a named organization, supplier, manufacturer, materials, sourcing, logistics or company supply-chain disclosure.";
    } else if (workflowId === "current-company-supply-chain-mentions") {
      status = "PARTIAL"; classification = researchContextRows.has(rowId) ? "COMPANY_R_AND_D_CONTEXT" : "SUPPORTING_INDUSTRY_CONTEXT";
      reason = researchContextRows.has(rowId)
        ? "Named company appears in a semiconductor R&D award/program context, but the prompt/source does not establish a supplier, procurement or production-chain relationship; supporting context only."
        : "Industry-wide semiconductor equipment/material origins or critical-material funding context supports the company-mention workflow but is not itself a current company mention.";
    } else if (workflowId === "current-ranked-web-results") {
      status = "COVERED"; classification = "DIRECT_RESULT_RANKING";
      reason = "Prompt explicitly asks to rank current web results by source authority, freshness, relevance or evidentiary role.";
    }
    if (workflow) {
      if (status === "COVERED") workflow.directCaseIds.push(caseId);
      else if (status === "PARTIAL") workflow.partialCaseIds.push(caseId);
      else workflow.uncoveredCaseIds.push(caseId);
    }
    return { caseId, rowId, rawWorkflow: rawWorkflow || null, workflowId, status, classification, reason };
  });
  const workflows = definitions.map((workflow) => {
    const directCount = workflow.directCaseIds.length;
    const partialCount = workflow.partialCaseIds.length;
    const uncoveredCount = workflow.uncoveredCaseIds.length;
    const status = directCount ? "COVERED" : partialCount ? "PARTIAL" : "UNCOVERED";
    return { id: workflow.id, title: workflow.title, status, directCount, partialCount, uncoveredCount, directCaseIds: workflow.directCaseIds, partialCaseIds: workflow.partialCaseIds, uncoveredCaseIds: workflow.uncoveredCaseIds };
  });
  const workflowById = new Map(workflows.map((workflow) => [workflow.id, workflow]));
  const missionRoutes = H2_MISSION_ROUTES.map((route) => {
    const relevantWorkflows = route.workflowIds.map((id) => workflowById.get(id)).filter(Boolean);
    const webSearchCaseIds = [...new Set(relevantWorkflows.flatMap((workflow) => workflow.directCaseIds.concat(workflow.partialCaseIds)))];
    const webSearchRequired = route.requiredFamilies.includes("WEB_SEARCH");
    const webSearchAvailable = webSearchRequired && relevantWorkflows.some((workflow) => workflow.directCount > 0 || workflow.partialCount > 0);
    const missingFamilies = route.requiredFamilies.filter((family) => family !== "WEB_SEARCH");
    const status = webSearchAvailable ? "PARTIAL" : "UNCOVERED";
    return { id: route.id, mission: route.mission, route: route.route, requiredFamilies: route.requiredFamilies, mappedWorkflowIds: route.workflowIds, webSearchCaseCount: webSearchCaseIds.length, webSearchCaseIds, missingFamilies, status, reason: webSearchAvailable ? "WEB_SEARCH_GENERAL evaluation material contributes to this example route, but the other required capability families and a working paid app outcome are not established by this package." : "This example route does not use the WEB_SEARCH family covered by this package; its required capability families are not covered here." };
  });
  const counts = rowMappings.reduce((acc, row) => { acc[row.status.toLowerCase()] += 1; return acc; }, { covered: 0, partial: 0, uncovered: 0 });
  return {
    source: { bountyIssue: "https://github.com/telegraphprotocol/bounties/issues/145", assetManagementIssue: "https://github.com/telegraphprotocol/bounties/issues/201", personalAgentIssue: "https://github.com/telegraphprotocol/bounties/issues/197" },
    missionCount: 2, appIdeaCount: 3, appIdeasIndividuallyNamed: false, explicitWorkflowCount: H2_EXPLICIT_WORKFLOWS.length,
    missionRouteExampleCount: H2_MISSION_ROUTES.length, caseCount: rowMappings.length, mappingStatusCounts: counts, workflows, missionRoutes, rowMappings,
    unmappedCaseIds: rowMappings.filter((row) => row.status === "UNCOVERED").map((row) => row.caseId)
  };
}
export function validateMaterial({ jsonlText, ledgerCsvText = "", intentId = DEFAULT_INTENT }) {
  const parsed = parseJsonl(jsonlText, intentId);
  const ledger = validateLedger(ledgerCsvText, parsed.rows);
  const issues = [...parsed.issues, ...ledger.issues];
  const rows = parsed.rows.map((row, index) => {
    const record = ledger.records[index] ?? null;
    return {
      rowId: record?.row_id ?? String(index + 1),
      intentId: row.intent_id,
      labelKind: row.label_kind ?? "preference_pair",
      prompt: row.prompt,
      chosen: row.chosen,
      rejected: row.rejected,
      provenance: row.provenance ?? null,
      ledger: record ? Object.fromEntries(Object.entries(record).filter(([key]) => key !== "__line")) : null
    };
  });

  const countBy = (values) => values.reduce((acc, value) => {
    const key = value || "UNKNOWN";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});

  const ledgerRows = ledger.records;
  const workflowCounts = countBy(ledgerRows.map((row) => row.h2_workflow));
  const clusterCounts = countBy(ledgerRows.map((row) => row.coverage_cluster));
  const provenanceCounts = countBy(ledgerRows.map((row) => row.provenance_status));
  const sourceKindCounts = countBy(ledgerRows.map((row) => row.source_kind));
  const reviewCounts = countBy(ledgerRows.map((row) => row.human_review_status));

  return {
    intentId,
    ok: issues.length === 0,
    rowCount: rows.length,
    lineCount: parsed.lineCount,
    issues,
    ledgerStatus: ledger.status,
    ledgerAligned: ledger.alignment && ledger.status === "ALIGNED",
    summary: {
      workflowCounts,
      workflowCoverage: summarizeH2Coverage(ledgerRows),
      clusterCounts,
      provenanceCounts,
      sourceKindCounts,
      reviewCounts,
      userApprovedRows: ledgerRows.filter((row) => row.human_review_status === "USER APPROVED").length,
      unverifiedProvenanceRows: ledgerRows.filter((row) => row.provenance_status === "UNVERIFIED").length,
      sourceHosts: [...new Set(ledgerRows.map((row) => {
        try { return new URL(row.primary_source_url).hostname; } catch { return "invalid"; }
      }))].sort()
    },
    rows
  };
}

function inspectEndpointFreshness(endpoint, now, maxAgeMs) {
  const fetchedAt = endpoint?.fetchedAt ?? null;
  const parsedAt = fetchedAt ? Date.parse(fetchedAt) : NaN;
  const ageMs = Number.isFinite(parsedAt) ? now - parsedAt : null;
  const base = { fetchedAt, httpStatus: endpoint?.httpStatus ?? null, ageMs };
  if (!endpoint) return { ...base, status: "MISSING", fresh: false, reason: "No endpoint evidence was recorded." };
  if (endpoint.status !== "OK" || endpoint.httpStatus !== 200) {
    const isError = endpoint.status === "ERROR" || (endpoint.httpStatus != null && endpoint.httpStatus !== 200);
    const status = isError ? "ERROR" : "NOT VERIFIED";
    const detail = endpoint.error || (endpoint.httpStatus == null ? "No HTTP response was recorded." : "HTTP " + endpoint.httpStatus + "; endpoint status " + endpoint.status + ".");
    return { ...base, status, fresh: false, reason: detail + (fetchedAt ? " Attempt timestamp: " + fetchedAt + "." : "") };
  }
  if (!fetchedAt) return { ...base, status: "NOT VERIFIED", fresh: false, reason: "HTTP 200 response has no fetch timestamp." };
  if (!Number.isFinite(parsedAt)) return { ...base, status: "NOT VERIFIED", fresh: false, reason: "Fetch timestamp is invalid: " + fetchedAt + "." };
  if (ageMs < -60_000) return { ...base, status: "NOT VERIFIED", fresh: false, reason: "Fetch timestamp is more than one minute in the future: " + fetchedAt + "." };
  if (ageMs > maxAgeMs) return { ...base, status: "STALE", fresh: false, reason: "Evidence is stale (age " + Math.round(ageMs / 60_000) + " minutes; maximum " + Math.round(maxAgeMs / 60_000) + " minutes). Fetched at " + fetchedAt + "." };
  return { ...base, status: "FRESH", fresh: true, reason: "HTTP 200; fetched at " + fetchedAt + "." };
}

function endpointOk(network, key, now, maxAgeMs) {
  return inspectEndpointFreshness(network?.endpoints?.[key], now, maxAgeMs).fresh;
}

export function assessIntentCompatibility(endpoint, options = {}) {
  const intentId = options.intentId ?? DEFAULT_INTENT;
  const materialIntentId = options.materialIntentId ?? intentId;
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? 15 * 60 * 1000;
  const freshness = inspectEndpointFreshness(endpoint, now, maxAgeMs);
  const data = endpoint?.data && typeof endpoint.data === "object" ? endpoint.data : null;
  const requestParams = Array.isArray(data?.request?.params) ? data.request.params : [];
  const responseFields = Array.isArray(data?.response?.fields) ? data.response.fields : [];
  const onchainRequest = Array.isArray(data?.onchain?.request) ? data.onchain.request : [];
  const onchainResponse = Array.isArray(data?.onchain?.response) ? data.onchain.response : [];
  const evidence = {
    intentId: data?.intent_id ?? null,
    intentName: data?.intent_name ?? null,
    kind: data?.class ?? data?.evaluation?.kind ?? null,
    lifecycle: data?.lifecycle?.state ?? null,
    schemaVersion: data?.request?.schema_version ?? null,
    responseFormatVersion: data?.response?.format_version ?? null,
    onchainReady: data?.onchain?.ready ?? null,
    onchainServedBy: data?.onchain?.served_by ?? null,
    fetchedAt: freshness.fetchedAt,
    httpStatus: freshness.httpStatus,
    endpointStatus: endpoint?.status ?? "MISSING",
    ageMs: freshness.ageMs,
    requestFields: requestParams.map((field) => ({ name: field?.name ?? null, type: field?.type ?? null, required: field?.required ?? false })),
    responseFields: responseFields.map((field) => ({ name: field?.name ?? null, type: field?.type ?? null, offChain: field?.off_chain ?? false, processed: field?.processed ?? false }))
  };
  if (!freshness.fresh) {
    return { status: freshness.status, reason: "Intent registry evidence is " + freshness.status.toLowerCase() + ". " + freshness.reason, failures: [], ...evidence };
  }

  const failures = [];
  const requestField = (name) => requestParams.find((field) => field?.name === name);
  const responseField = (name) => responseFields.find((field) => field?.name === name);
  const onchainRequestField = (name) => onchainRequest.find((field) => field?.name === name);
  const onchainResponseField = (name) => onchainResponse.find((field) => field?.name === name);
  if (!data) failures.push("registry response body is missing or not an object");
  if (data?.intent_id !== intentId) failures.push("intent_id must be " + intentId);
  if (materialIntentId !== intentId) failures.push("loaded material Intent " + materialIntentId + " does not match " + intentId);
  if (typeof data?.intent_name !== "string" || !data.intent_name.trim()) failures.push("intent_name is missing");
  if (data?.class !== "judgment") failures.push("Intent class must remain judgment");
  if (data?.evaluation?.kind != null && data.evaluation.kind !== "judgment") failures.push("evaluation.kind conflicts with the judgment Intent class");
  if (data?.lifecycle?.state !== "active") failures.push("Intent lifecycle must be active");
  const query = requestField("query");
  if (!query || query.type !== "string" || query.required !== true) failures.push("required request field query:string is missing or incompatible");
  if (!responseField("answer") || responseField("answer").type !== "string") failures.push("response field answer:string is missing or incompatible");
  if (!responseField("sources") || responseField("sources").type !== "list") failures.push("response field sources:list is missing or incompatible");
  if (!responseField("brief") || responseField("brief").type !== "string") failures.push("response field brief:string is missing or incompatible");
  if (data?.onchain?.ready !== true) failures.push("on-chain schema is not marked ready");
  const onchainQuery = onchainRequestField("query");
  if (!onchainQuery || onchainQuery.type !== "string") failures.push("on-chain request field query:string is missing or incompatible");
  const onchainBrief = onchainResponseField("brief");
  if (!onchainBrief || onchainBrief.type !== "string") failures.push("on-chain response field brief:string is missing or incompatible");

  const status = failures.length ? "BLOCKED" : "PASS";
  const suffix = " Registry evidence fetched at " + freshness.fetchedAt + " (HTTP 200).";
  const reason = failures.length
    ? "Intent schema incompatible: " + failures.join("; ") + "." + suffix
    : "Active judgment Intent schema is compatible with " + intentId + "." + suffix;
  return { status, reason, failures, ...evidence };
}

export function deriveReadiness({ material, quality, network, submissionBatches = [], now = Date.now() }) {
  const maxAgeMs = 15 * 60 * 1000;
  const requiredEndpoints = ["intent", "pool", "mine", "resolver", "family", "child"];
  const endpointEvidence = Object.fromEntries(requiredEndpoints.map((key) => [
    key,
    inspectEndpointFreshness(network?.endpoints?.[key], now, maxAgeMs)
  ]));
  const endpointFreshness = Object.fromEntries(requiredEndpoints.map((key) => [key, endpointEvidence[key].fresh]));
  const networkVerified = requiredEndpoints.every((key) => endpointFreshness[key]);
  const intentCompatibility = assessIntentCompatibility(network?.endpoints?.intent, {
    intentId: DEFAULT_INTENT,
    materialIntentId: material?.intentId ?? DEFAULT_INTENT,
    now,
    maxAgeMs
  });

  const integrityStatus = material?.ok ? "PASS" : material ? "BLOCKED" : "NOT VERIFIED";
  const qualityStatus = quality?.status === "PASS" &&
      quality.checkedPairs === material?.rowCount &&
      Boolean(quality.inputSha256 && material?.packSha256) &&
      quality.inputSha256 === material.packSha256
    ? "PASS"
    : quality?.status === "FAIL" ? "FAIL" : "NOT VERIFIED";

  const orderSensitivity = quality?.orderSensitivity?.inputSha256 === material?.packSha256
    ? quality.orderSensitivity
    : null;
  let qualityStabilityStatus = "NOT VERIFIED";
  let qualityStabilityReason = "No deterministic row-order/split sensitivity diagnostic is recorded for the current package.";
  if (orderSensitivity?.status === "ORDER_SENSITIVE") {
    qualityStabilityStatus = "PARTIAL";
    qualityStabilityReason = orderSensitivity.passCount + "/" + orderSensitivity.totalRuns +
      " deterministic permutations passed; " + orderSensitivity.failCount +
      " failed. The exact-order official result remains " + qualityStatus + ".";
  } else if (orderSensitivity?.status === "NO_FAILURES_IN_SAMPLED_ORDERS") {
    qualityStabilityStatus = "PASS";
    qualityStabilityReason = "No failures in " + orderSensitivity.totalRuns +
      " deterministic permutations; this sampled result is not proof of order independence.";
  } else if (orderSensitivity?.status === "INCOMPLETE") {
    qualityStabilityStatus = "NOT VERIFIED";
    qualityStabilityReason = "The deterministic row-order diagnostic did not complete all required runs.";
  }

  const sensitivityMatrix = quality?.sensitivityMatrix?.inputSha256 === material?.packSha256
    ? quality.sensitivityMatrix
    : null;
  if (sensitivityMatrix?.status === "SENSITIVITY_FOUND") {
    qualityStabilityStatus = "PARTIAL";
    qualityStabilityReason += " Sample-size/split matrix: " + sensitivityMatrix.passCount +
      "/" + sensitivityMatrix.totalRuns + " passed; " + sensitivityMatrix.failCount +
      " failed across 50/55/60-row samples and four split configurations.";
  } else if (sensitivityMatrix?.status === "INCOMPLETE") {
    qualityStabilityStatus = "NOT VERIFIED";
    qualityStabilityReason += " The sample-size/split matrix was incomplete.";
  } else if (sensitivityMatrix?.status === "NO_FAILURES_IN_MATRIX") {
    qualityStabilityReason += " No failures in the exploratory sample-size/split matrix; this is not proof of robustness.";
  }

  const mine = network?.endpoints?.mine?.data;
  const mineRows = Array.isArray(mine?.rows) ? mine.rows : [];
  const mineCount = Number(mine?.count ?? mineRows.length ?? 0);
  const eligibleOwnRows = mineRows.filter((row) => String(row.status).toLowerCase() === "eligible").length;
  const matchingBatch = material?.packSha256
    ? (submissionBatches || []).find((batch) =>
        batch.candidatePackSha256 === material.packSha256 &&
        Number(batch.candidateCount) === Number(material.rowCount)
      ) || null
    : null;
  const matchingBatchRows = matchingBatch?.correlatedProtocolRows || [];
  const matchingBatchEligibleRows = matchingBatchRows.filter(
    (row) => String(row.status || "").toLowerCase() === "eligible"
  ).length;
  const matchingBatchStored = Number(matchingBatch?.receipt?.storedCount ?? 0);
  let ownMaterialStatus = "NOT VERIFIED";
  let ownMaterialReason = "Fresh own-row evidence is unavailable.";
  if (endpointFreshness.mine && material) {
    if (matchingBatch && matchingBatchStored === material.rowCount &&
        matchingBatchRows.length === material.rowCount &&
        matchingBatchEligibleRows === material.rowCount) {
      ownMaterialStatus = "ELIGIBLE";
      ownMaterialReason = "Matching batch " + matchingBatch.batchId + " has " +
        matchingBatchEligibleRows + "/" + material.rowCount +
        " tracked protocol rows eligible. This is batch-level correlation; local-to-protocol row identity remains UNVERIFIED.";
    } else if (matchingBatch && matchingBatchRows.some((row) => String(row.status || "").toLowerCase() === "admitted")) {
      ownMaterialStatus = "ADMITTED";
      ownMaterialReason = "Matching batch " + matchingBatch.batchId + " has " +
        matchingBatchRows.length + "/" + material.rowCount +
        " correlated protocol rows; at least one remains admitted.";
    } else if (mineCount === material.rowCount && eligibleOwnRows === material.rowCount) {
      ownMaterialStatus = "ELIGIBLE";
      ownMaterialReason = eligibleOwnRows + "/" + material.rowCount + " own rows are eligible; no batch-specific receipt is available.";
    } else {
      ownMaterialStatus = "BLOCKED";
      ownMaterialReason = matchingBatch
        ? "Matching batch reports " + matchingBatchStored + " stored and " +
          matchingBatchEligibleRows + "/" + material.rowCount +
          " tracked rows eligible; total own endpoint returns " + mineCount + " rows."
        : "Protocol reports " + eligibleOwnRows + " eligible own rows out of " + mineCount +
          "; local package contains " + material.rowCount + " and no matching batch receipt exists.";
    }
  }

  const pool = network?.endpoints?.pool?.data;
  const eligibleSubmitters = Number(pool?.eligible_submitters ?? 0);
  const minSubmitters = Number(pool?.min_submitters ?? 0);
  let contributorStatus = "NOT VERIFIED";
  let contributorReason = "Fresh evaluation-pool status is unavailable.";
  if (endpointFreshness.pool && Number.isFinite(eligibleSubmitters) &&
      Number.isFinite(minSubmitters) && eligibleSubmitters >= 0 && minSubmitters > 0) {
    contributorStatus = eligibleSubmitters >= minSubmitters ? "PASS" : "BLOCKED";
    contributorReason = `${eligibleSubmitters} eligible contributors; ${minSubmitters} required.`;
  }

  const activeSnapshot = pool?.active_snapshot ?? pool?.snapshot ?? null;
  const snapshotStatus = endpointFreshness.pool
    ? (activeSnapshot?.rows > 0 ? "PRESENT" : "MISSING")
    : "NOT VERIFIED";

  const resolver = network?.endpoints?.resolver?.data?.resolve ?? null;
  const familyCount = Number(network?.endpoints?.family?.data?.count ?? 0);
  const childCount = Number(network?.endpoints?.child?.data?.count ?? 0);
  const familyChampion = network?.endpoints?.family?.data?.intents?.WEB_SEARCH?.champion ?? null;
  const familyCanonical = familyChampion?.activation_status === "active" &&
    familyChampion?.stage === "canonical" && familyChampion?.is_champion === true;
  let evaluatorStatus = "NOT VERIFIED";
  let evaluatorReason = "Fresh resolver/module evidence is unavailable.";
  if (endpointFreshness.resolver && endpointFreshness.family && endpointFreshness.child) {
    const routedJudgment = Boolean(resolver) && resolver.routed === true &&
      resolver.class === "judgment" && resolver.scorer === "judgment" &&
      String(resolver.served_by || "").toUpperCase() !== "GENERIC" && familyCanonical;
    evaluatorStatus = routedJudgment ? "PASS" : "BLOCKED";
    evaluatorReason = routedJudgment
      ? `WEB_SEARCH_GENERAL is routed through the inherited WEB_SEARCH judgment scorer; active canonical registration ${familyChampion.registration_id}. A child-specific module is not required for this inherited route.`
      : `Resolver route is not confirmed as an active judgment path; served_by=${resolver?.served_by ?? "unknown"}, routed=${String(resolver?.routed ?? "unknown")}, scorer=${resolver?.scorer ?? "unknown"}, active family canonical=${String(familyCanonical)}.`;
  }

  const ledgerStatuses = material?.summary?.provenanceCounts ?? {};
  const unverifiedCount = Number(ledgerStatuses.UNVERIFIED ?? 0);
  const provenanceStatus = material?.ledgerStatus === "ALIGNED"
    ? (unverifiedCount > 0 ? "UNVERIFIED" : "REVIEW REQUIRED")
    : "NOT VERIFIED";
  const provenanceReason = material?.ledgerStatus === "ALIGNED"
    ? `${unverifiedCount} rows are explicitly marked UNVERIFIED. User content approval is recorded separately.`
    : "A fully aligned evidence ledger is not available.";

  const actualUseStatus = "UNKNOWN";
  const actualUseReason = "The inspected public endpoints expose eligibility and row hashes, but no per-row active-snapshot or usage receipt.";
  const packageIdentityStatus = "NOT VERIFIED";
  const semanticStatus = "NOT VERIFIED";
  const humanReviewStatus = material && material.summary?.userApprovedRows === material.rowCount
    ? "PASS" : "REVIEW REQUIRED";
  const humanReviewReason = material
    ? String(material.summary?.userApprovedRows ?? 0) + "/" + String(material.rowCount) + " rows are marked USER APPROVED; this is not source attestation."
    : "No reviewed material package is loaded.";

  let measurementStatus = "NOT VERIFIED";
  const unavailableEndpoints = requiredEndpoints.filter((key) => !endpointFreshness[key]).map((key) => key + "=" + endpointEvidence[key].status);
  let measurementReason = unavailableEndpoints.length
    ? "Not verified: live evidence is not fresh HTTP 200 for " + unavailableEndpoints.join(", ") + "."
    : "Live protocol evidence is fresh, but readiness has not been evaluated.";
  if (networkVerified) {
    if (integrityStatus !== "PASS" || qualityStatus !== "PASS" || qualityStabilityStatus !== "PASS" || intentCompatibility.status !== "PASS" ||
        ownMaterialStatus !== "ELIGIBLE" || packageIdentityStatus !== "PASS" || semanticStatus !== "PASS" ||
        humanReviewStatus !== "PASS" || contributorStatus !== "PASS" || evaluatorStatus !== "PASS") {
      measurementStatus = "NOT READY";
      const blockers = [];
      if (integrityStatus !== "PASS") blockers.push("material integrity");
      if (qualityStatus !== "PASS") blockers.push("official quality gate");
      if (qualityStabilityStatus !== "PASS") blockers.push("row-order/split sensitivity diagnostic");
      if (intentCompatibility.status !== "PASS") blockers.push("Intent registry/schema compatibility");
      if (ownMaterialStatus !== "ELIGIBLE") blockers.push("own submission eligibility");
      if (packageIdentityStatus !== "PASS") blockers.push("local-to-submission row identity");
      if (semanticStatus !== "PASS") blockers.push("independent semantic verification");
      if (humanReviewStatus !== "PASS") blockers.push("human content review");
      if (contributorStatus !== "PASS") blockers.push("contributor threshold");
      if (evaluatorStatus !== "PASS") blockers.push("canonical evaluator routing");
      measurementReason = "Blocked by " + blockers.join(", ") + ".";
    } else {
      measurementStatus = "READY";
      measurementReason = "Material, official QA, contributor threshold and canonical evaluator checks all pass.";
    }
  }

  const impactStatus = "UNSUPPORTED";
  const impactReason = "No per-row usage receipt and no before/after measurement evidence are available.";

  return {
    ruleVersion: RULE_VERSION,
    generatedAt: new Date(now).toISOString(),
    intentId: material?.intentId ?? DEFAULT_INTENT,
    status: measurementStatus,
    headline: measurementStatus === "READY"
      ? "READY TO MEASURE — IMPACT NOT YET PROVEN"
      : measurementStatus === "NOT READY"
        ? "NOT READY TO MEASURE"
        : "READINESS NOT VERIFIED",
    layers: [
      { id: "material-integrity", label: "Material integrity", status: integrityStatus, reason: material?.ok ? `${material.rowCount} rows passed strict whole-file validation.` : (material ? `${material.issues.length} validation issue(s) detected.` : "No material package is loaded.") },
      { id: "official-quality", label: "Official dataset gate", status: qualityStatus, reason: qualityStatus === "PASS" ? "Official checker passed on " + quality.checkedPairs + " pairs in the exact source order." : "The official gate has not passed against the current package hash." },
      { id: "intent-compatibility", label: "Intent registry and schema compatibility", status: intentCompatibility.status, reason: intentCompatibility.reason },
      { id: "quality-stability", label: "Dataset row-order/split sensitivity", status: qualityStabilityStatus, reason: qualityStabilityReason },
      { id: "own-eligibility", label: "Matching submission batch eligibility", status: ownMaterialStatus, reason: ownMaterialReason },
      { id: "package-identity", label: "Local-to-submission identity", status: packageIdentityStatus, reason: "The public readback intentionally omits row content and returns row_hash/case_id identities plus state only. Without a protocol-provided content mapping or a pre-upload row-level baseline, exact local JSONL-to-protocol identity cannot be verified." },
      { id: "human-review", label: "Human content review", status: humanReviewStatus, reason: humanReviewReason },
      { id: "semantic-quality", label: "Semantic accuracy", status: semanticStatus, reason: "No independent source-grounded factual-accuracy result is recorded. Statistical dataset QA is not a fact-check." },
      { id: "snapshot", label: "Active snapshot", status: snapshotStatus, reason: snapshotStatus === "PRESENT" ? `${activeSnapshot.rows} rows / ${activeSnapshot.submitters} submitters; individual row membership is not exposed.` : "No current active snapshot is verified." },
      { id: "contributors", label: "Contributor diversity", status: contributorStatus, reason: contributorReason },
      { id: "canonical-evaluator", label: "Canonical evaluator", status: evaluatorStatus, reason: evaluatorReason },
      { id: "provenance", label: "Source provenance", status: provenanceStatus, reason: provenanceReason },
      { id: "actual-use", label: "Per-row actual use", status: actualUseStatus, reason: actualUseReason }
    ],
    measurement: { status: measurementStatus, reason: measurementReason, endpointFreshness, endpointEvidence, intentCompatibility },
    impactClaim: { status: impactStatus, reason: impactReason },
    evidence: {
      materialRows: material?.rowCount ?? 0,
      packSha256: material?.packSha256 ?? null,
      ledgerSha256: material?.ledgerSha256 ?? null,
      qualityRunId: quality?.runId ?? null,
      orderSensitivity: orderSensitivity ? {
        runId: orderSensitivity.runId,
        status: orderSensitivity.status,
        passCount: orderSensitivity.passCount,
        failCount: orderSensitivity.failCount,
        errorCount: orderSensitivity.errorCount,
        totalRuns: orderSensitivity.totalRuns,
        surfaceProbeRange: orderSensitivity.surfaceProbeRange,
        inputSha256: orderSensitivity.inputSha256
      } : null,
      sensitivityMatrix: sensitivityMatrix ? {
        runId: sensitivityMatrix.runId,
        status: sensitivityMatrix.status,
        passCount: sensitivityMatrix.passCount,
        failCount: sensitivityMatrix.failCount,
        errorCount: sensitivityMatrix.errorCount,
        totalRuns: sensitivityMatrix.totalRuns,
        byConfiguration: sensitivityMatrix.byConfiguration,
        inputSha256: sensitivityMatrix.inputSha256
      } : null,
      networkSnapshotId: network?.snapshotId ?? null,
      intentRegistry: intentCompatibility,
      activeSnapshot: activeSnapshot ? {
        rows: activeSnapshot.rows,
        submitters: activeSnapshot.submitters,
        qualification: activeSnapshot.qualification,
        ranking: activeSnapshot.ranking,
        publishedAt: activeSnapshot.published_at,
        activationEpoch: activeSnapshot.activation_epoch
      } : null,
      eligibleSubmitters,
      minSubmitters,
      ownRows: { count: mineCount, eligible: eligibleOwnRows },
      submissionBatch: matchingBatch ? {
        batchId: matchingBatch.batchId,
        candidatePackSha256: matchingBatch.candidatePackSha256,
        candidateCount: matchingBatch.candidateCount,
        storedCount: matchingBatchStored,
        trackedProtocolRows: matchingBatchRows.length,
        eligibleTrackedRows: matchingBatchEligibleRows,
        currentState: matchingBatch.currentState,
        correlationStatus: matchingBatch.correlationStatus,
        identityStatus: matchingBatch.identityStatus || "UNVERIFIED"
      } : null,
      resolver: resolver ? {
        servedBy: resolver.served_by,
        genericFallback: resolver.generic_fallback
      } : null,
      moduleEntries: { family: familyCount, child: childCount }
    }
  };
}

export function parseOfficialMetrics(stdout = "") {
  const metric = (pattern) => {
    const match = stdout.match(pattern);
    return match ? Number(match[1]) : null;
  };
  const pairMatch = stdout.match(/dataset gate: (PASS|FAIL) \((\d+) pairs\)/i);
  return {
    verdict: pairMatch?.[1]?.toUpperCase() ?? null,
    checkedPairs: pairMatch ? Number(pairMatch[2]) : null,
    uniqueNegatives: metric(/unique negatives\s+([\d.]+)%/i),
    largestRepeatedNegative: metric(/largest single neg\s+([\d.]+)%/i),
    lengthShortcut: metric(/length shortcut\s+([\d.]+)%/i),
    heldOutLeak: metric(/held-out leak\s+([\d.]+)%/i),
    surfaceProbe: metric(/surface probe\s+([\d.]+)%/i),
    meanChosenLength: metric(/mean length\s+chosen\s+([\d.]+)/i),
    meanRejectedLength: metric(/mean length\s+chosen\s+[\d.]+\s+\/\s+rejected\s+([\d.]+)/i)
  };
}
