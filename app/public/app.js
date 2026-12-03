const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

let appState = null;
let materialRows = [];
let materialRowsLoaded = false;
let materialRowsError = false;
let activeView = "overview";
let toastHandle = null;
let lastHandoff = null;
const PUBLIC_REVIEWER_MODE = document.querySelector('meta[name="public-reviewer"]')?.content === "true";

const pageCopy = {
  overview: ["Know what's ready.<br><em>Know what's missing.</em>", "A source-aware workbench for the evidence behind Telegraph evaluation readiness."],
  coverage: ["Coverage, made <em>explicit.</em>", "Map the real H2 search needs to the material prepared for WEB_SEARCH_GENERAL."],
  material: ["Review the <em>material.</em>", PUBLIC_REVIEWER_MODE ? "Inspect the synthetic 60-pair fixture, its workflow mapping and the checks that protect the package." : "Inspect every local pair, its workflow mapping and the checks that protect the package."],
  "source-review": ["Verify the <em>source.</em>", "Capture exact source passages, assess what they establish, and prepare separate review candidates without changing the submitted package."],
  contribution: ["Track every <em>contribution.</em>", PUBLIC_REVIEWER_MODE ? "Historical contribution evidence is documented separately; this hosted view exposes no private account readback or submission controls." : "Prepare exact packages, record Anjoman receipts, and follow protocol row states without overstating local identity."],
  evidence: ["Evidence has <em>layers.</em>", "A declared source, a reviewed answer and an attested provenance record are not the same thing."],
  quality: ["Quality before <em>execution.</em>", PUBLIC_REVIEWER_MODE ? "Inspect the recorded official adapter-kit result and its failure evidence. The hosted reviewer view cannot execute checks." : "Run the official adapter-kit dataset gate only after strict whole-file validation."],
  network: ["The live <em>network state.</em>", PUBLIC_REVIEWER_MODE ? "A dated, read-only Telegraph protocol snapshot. This hosted reviewer view does not refresh or modify network state." : "Read-only protocol evidence, refreshed from Telegraph and kept separate from local material."],
  history: ["Every run leaves a <em>record.</em>", "Inspect readiness runs, source-review changes and verified local recovery snapshots."]
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function shortHash(value) {
  if (!value) return "—";
  return String(value).slice(0, 10) + "…" + String(value).slice(-6);
}

function formatDate(value, withTime = true) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return new Intl.DateTimeFormat(undefined, withTime
    ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
    : { year: "numeric", month: "short", day: "numeric" }).format(date);
}

function statusTone(status) {
  const value = String(status || "").toUpperCase();
  if (["PASS", "ELIGIBLE", "ALIGNED", "PRESENT", "READY", "VALID", "SOURCE_CHECKED", "CANDIDATE_READY"].includes(value)) return "status-pass";
  if (["BLOCKED", "ERROR", "FAIL", "NOT READY", "MISMATCH", "INVALID", "PAIR_REJECTED"].includes(value)) return "status-blocked";
  if (["UNVERIFIED", "UNKNOWN", "NOT VERIFIED", "PARTIAL", "STALE", "REVIEW REQUIRED", "EVIDENCE_CAPTURED", "ON_HOLD", "NOT STARTED"].includes(value)) return "status-warning";
  if (["NOT_CONFIGURED"].includes(value)) return "status-info";
  return "status-neutral";
}

function badge(status, label = status) {
  return `<span class="status-badge ${statusTone(status)}">${escapeHtml(label || "UNKNOWN")}</span>`;
}

function toast(message, kind = "info") {
  const element = $("#toast");
  element.textContent = message;
  element.classList.toggle("toast-error", kind === "error");
  element.classList.toggle("toast-success", kind === "success");
  element.classList.add("show");
  clearTimeout(toastHandle);
  toastHandle = setTimeout(() => element.classList.remove("show"), 3200);
}

async function api(path, options = {}) {
  if (PUBLIC_REVIEWER_MODE && !["GET", "HEAD"].includes(options.method || "GET")) {
    const error = new Error("This public reviewer instance is read-only. Use the repository instructions to run the full local workbench.");
    error.status = 403;
    throw error;
  }
  const response = await fetch(path, {
    method: options.method || "GET",
    headers: options.body !== undefined ? { "Content-Type": "application/json" } : {},
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: "no-store"
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok && !(payload.quality && typeof payload.quality === "object")) {
    const error = new Error(payload.error || `Request failed (${response.status}).`);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

function formatEvidenceTimestamp(value) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown timestamp" : date.toISOString().replace("T", " ").replace("Z", " UTC");
}

function setPageHeader(view) {
  const [title, description] = pageCopy[view] || pageCopy.overview;
  $("#pageTitle").innerHTML = title;
  $("#pageDescription").textContent = description;
}

function updateShell() {
  if (!appState) return;
  const material = appState.material;
  const network = appState.network;
  $("#quickRows").textContent = material ? `${material.rowCount} rows loaded` : "Not loaded";
  $("#quickRefresh").textContent = network?.fetchedAt ? formatDate(network.fetchedAt) : "Not checked";
  const audit = appState.audit;
  $("#footerAudit").textContent = audit?.ok
    ? `AUDIT CHAIN VALID · ${audit.count} EVENTS`
    : "AUDIT INTEGRITY WARNING";
}

function renderNav() {
  $$(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === activeView);
  });
}

function render() {
  if (!appState) return;
  renderNav();
  setPageHeader(activeView);
  updateShell();
  const root = $("#view");
  if (activeView === "overview") root.innerHTML = renderOverview();
  if (activeView === "coverage") root.innerHTML = renderCoverage();
  if (activeView === "material") root.innerHTML = renderMaterial();
  if (activeView === "source-review") root.innerHTML = renderSourceReview();
  if (activeView === "contribution") root.innerHTML = renderContribution();
  if (activeView === "evidence") root.innerHTML = renderEvidence();
  if (activeView === "quality") root.innerHTML = renderQuality();
  if (activeView === "network") root.innerHTML = renderNetwork();
  if (activeView === "history") root.innerHTML = renderHistory();
  if (PUBLIC_REVIEWER_MODE) {
    const safeActions = new Set(["view-network", "load-rows", "open-history-run", "compare-latest-runs"]);
    root.querySelectorAll("button[data-action]").forEach((button) => {
      if (!safeActions.has(button.dataset.action)) {
        button.disabled = true;
        button.title = "Disabled in the read-only public reviewer instance.";
      }
    });
  }
}

function renderEmpty(title, copy, action = "load-current") {
  return `<div class="panel empty-panel">
    <div class="empty-icon">＋</div>
    <h3>${escapeHtml(title)}</h3>
    <p>${escapeHtml(copy)}</p>
    <button class="button button-primary button-small" type="button" data-action="${action}">Load synthetic reviewer fixture</button>
  </div>`;
}

function metricCard(label, value, foot, symbol) {
  return `<div class="panel metric-card">
    <div class="metric-top"><span>${escapeHtml(label)}</span><span class="metric-symbol">${escapeHtml(symbol)}</span></div>
    <div class="metric-value">${escapeHtml(value)}</div>
    <div class="metric-foot">${foot}</div>
  </div>`;
}

function renderLayerRows(layers = []) {
  if (!layers.length) return '<div class="muted small">Run readiness to generate an evidence-linked layer assessment.</div>';
  return `<div class="layer-list">${layers.map((layer) => {
    const tone = statusTone(layer.status);
    const mark = tone === "status-pass" ? "✓" : tone === "status-blocked" ? "!" : "?";
    return `<div class="layer-row">
      <div class="layer-mark ${tone === "status-pass" ? "good" : tone === "status-blocked" ? "bad" : "warn"}">${mark}</div>
      <div class="layer-body"><strong>${escapeHtml(layer.label)}</strong><p>${escapeHtml(layer.reason)}</p></div>
      ${badge(layer.status)}
    </div>`;
  }).join("")}</div>`;
}

function renderOverview() {
  const material = appState.material;
  const network = appState.network;
  const quality = appState.quality;
  const readiness = appState.readiness;
  const storeMaterial = appState.store?.material;
  const contributors = network?.pool?.eligibleSubmitters;
  const minimum = network?.pool?.minSubmitters;
  const resolver = network?.resolver?.servedBy || "Not checked";
  const rows = material?.rowCount ?? 0;

  if (!material) {
    return `<div class="panel empty-panel">
      <div class="empty-icon">◎</div>
      <h3>Start with a safe reviewer fixture</h3>
      <p>Load 60 fictional WEB_SEARCH_GENERAL preference pairs and a companion ledger. These are test data, not the submitted evaluation material.</p>
      <button class="button button-primary" type="button" data-action="load-current">Load synthetic 60-row fixture</button>
      <p class="small muted mt-12">Or use <strong>Import material</strong> to select your own JSONL and optional CSV ledger.</p>
    </div>
    <div class="section-row"><div><h2>The evidence path</h2><p>Each stage is a separate proof obligation.</p></div></div>
    <div class="panel path-panel"><div class="evidence-path">
      ${["Intent","Workflow","Material","Evidence","Protocol","Verdict"].map((x,i)=>`<div class="path-node"><div class="path-dot">${i+1}</div><strong>${x}</strong><small>Awaiting input</small></div>`).join("")}
    </div></div>`;
  }

  const headline = readiness?.headline || "READINESS NOT RUN";
  const status = readiness?.status || "NOT VERIFIED";
  const summaryCopy = readiness?.measurement?.reason || "Run the quality gate and refresh live network evidence before calculating readiness.";
  const layers = readiness?.layers || [];
  const poolCount = contributors == null ? "—" : `${contributors}/${minimum}`;
  const qualityText = quality?.status || "Not run";
  const coverage = material.summary?.workflowCounts || {};
  const companyCount = (coverage["Current web search: company supply-chain mentions"] || 0) +
    (coverage["Current web search: industry-level supply-chain context"] || 0);
  const rankingCount = coverage["Current result ranking: source authority, freshness and relevance"] || 0;
  const pathSteps = [
    ["Intent", "judgment", "done"],
    ["Workflow", "2 needs mapped", "done"],
    ["Material", `${rows} rows`, material.ok ? "done" : "blocked"],
    ["Evidence", material.ledgerStatus || "missing", material.ledgerAligned ? "done" : "warn"],
    ["Protocol", network ? "refreshed" : "not checked", network ? "warn" : ""],
    ["Verdict", readiness ? readiness.status : "not run", readiness?.status === "READY" ? "done" : readiness?.status === "NOT READY" ? "blocked" : ""]
  ];

  return `
    <div class="grid overview-top">
      <section class="panel verdict-panel">
        <div class="verdict-content">
          <div class="verdict-line"><span class="verdict-indicator"></span><span class="panel-kicker">CURRENT READINESS VERDICT</span>${badge(status)}</div>
          <h2 class="verdict-title">${escapeHtml(headline)}</h2>
          <p class="verdict-copy">${escapeHtml(summaryCopy)} The product never treats eligibility as proof of actual use.</p>
          <div class="verdict-footer">
            <button class="button button-primary button-small" type="button" data-action="run-readiness">↗ Run readiness</button>
            <button class="button button-quiet button-small" type="button" data-action="refresh-network">↻ Refresh network</button>
            ${readiness ? '<a class="text-link" href="#" data-action="view-network">Inspect evidence layers →</a>' : ''}
          </div>
        </div>
      </section>
      <section class="panel intent-card">
        <div><div class="panel-kicker">SELECTED INTENT</div><div class="intent-id">WEB_SEARCH_GENERAL</div><span class="intent-kind">JUDGMENT</span></div>
        <div class="intent-stat"><div><strong>${rows}</strong><br><span>local preference pairs</span></div><div class="text-right"><strong>${network?.intent?.minerCount ?? "—"}</strong><br><span>listed miners</span></div></div>
      </section>
    </div>

    <div class="grid grid-4">
      ${metricCard("MATERIAL ROWS", rows, `<strong>${material.ok ? "Strict preflight passed" : "Preflight issues found"}</strong>`, "▤")}
      ${metricCard("H2 COVERAGE", `${companyCount + rankingCount}`, `<strong>${companyCount} search · ${rankingCount} ranking</strong>`, "⌘")}
      ${metricCard("CONTRIBUTORS", poolCount, `<strong>${contributors != null && minimum != null && contributors < minimum ? "Threshold not met" : "Refresh to verify"}</strong>`, "◎")}
      ${metricCard("OFFICIAL QA", qualityText, `<strong>${quality?.metrics?.lengthShortcut != null ? `Length shortcut ${quality.metrics.lengthShortcut}%` : "No official run yet"}</strong>`, "⌁")}
    </div>

    <div class="section-row"><div><h2>The evidence path</h2><p>From the real Intent to the readiness decision.</p></div><span class="small muted">RULESET v1.1.0</span></div>
    <section class="panel path-panel">
      <div class="evidence-path">${pathSteps.map(([title,sub,tone],i)=>`<div class="path-node ${tone}"><div class="path-dot">${tone==="done"?"✓":tone==="blocked"?"!":i+1}</div><strong>${title}</strong><small>${escapeHtml(sub)}</small></div>`).join("")}</div>
    </section>

    <div class="grid lower-grid">
      <section class="panel panel-pad">
        <div class="panel-head"><div><h2 class="panel-title">Readiness breakdown</h2><p class="panel-subtitle">Each state is backed by a local artifact or a live protocol read.</p></div><button class="button button-quiet button-small" type="button" data-view="network">Network detail →</button></div>
        ${renderLayerRows(layers)}
      </section>
      <section class="panel panel-pad">
        <div class="panel-head"><div><h2 class="panel-title">Coverage snapshot</h2><p class="panel-subtitle">Two documented workflow needs across two missions.</p></div><button class="button button-quiet button-small" type="button" data-view="coverage">Explore →</button></div>
        <div class="evidence-stat"><span>Company / supply-chain mentions</span><strong>${companyCount}</strong></div>
        <div class="evidence-stat mt-12"><span>Current result ranking</span><strong>${rankingCount}</strong></div>
        <div class="warning-strip mt-12"><span class="warning-icon">i</span><div><strong>Content review is not recorded.</strong><br>${material.summary?.reviewCounts?.["NOT REVIEWED"] ?? 0} rows are marked NOT REVIEWED; ${material.summary?.unverifiedProvenanceRows ?? 0} rows also remain provenance UNVERIFIED.</div></div>
      </section>
    </div>

    <div class="section-row"><div><h2>Latest run context</h2><p>Bound to exact input and network snapshot hashes.</p></div></div>
    <section class="panel panel-pad">
      <div class="grid grid-3">
        <div><div class="panel-kicker">MATERIAL SHA-256</div><div class="hash">${escapeHtml(material.packSha256 || "Not available")}</div></div>
        <div><div class="panel-kicker">QUALITY RUN</div><div class="small">${escapeHtml(quality?.runId || "Not run")}</div></div>
        <div><div class="panel-kicker">NETWORK REFRESH</div><div class="small">${escapeHtml(formatDate(network?.fetchedAt) || "Not checked")}</div></div>
      </div>
      <div class="flex-between wrap mt-18">
        <span class="small muted">Imported ${escapeHtml(formatDate(storeMaterial?.importedAt))}</span>
        <button class="button button-secondary button-small" type="button" data-action="export-evidence" ${readiness ? "" : "disabled"}>Export evidence manifest ↗</button>
      </div>
    </section>`;
}

function renderCoverage() {
  const material = appState.material;
  if (!material) return renderEmpty("No coverage material loaded", "Load the local package to map its cases to the two documented WEB_SEARCH workflow needs.");
  const workflowCoverage = material.summary?.workflowCoverage || {};
  const companyWorkflow = workflowCoverage.workflows?.find((item) => item.id === "current-company-supply-chain-mentions") || { directCount: 0, partialCount: 0, uncoveredCount: material.rowCount || 0, directCaseIds: [], partialCaseIds: [], status: "UNCOVERED" };
  const rankingWorkflow = workflowCoverage.workflows?.find((item) => item.id === "current-ranked-web-results") || { directCount: 0, partialCount: 0, uncoveredCount: material.rowCount || 0, directCaseIds: [], partialCaseIds: [], status: "UNCOVERED" };
  const company = companyWorkflow.directCount;
  const industry = companyWorkflow.partialCount;
  const ranking = rankingWorkflow.directCount;
  const missionRoutes = workflowCoverage.missionRoutes || [];
  const clusters = material.summary?.clusterCounts || {};
  const total = material.rowCount || 1;
  const clusterRows = Object.entries(clusters).sort((a,b)=>b[1]-a[1]).map(([name,count])=>`
    <div class="cluster-row"><span>${escapeHtml(name)}</span><progress class="cluster-progress" max="${total}" value="${count}"></progress><strong>${count}</strong></div>`).join("");
  return `
    <section class="panel coverage-hero">
      <div class="panel-kicker">OFFICIAL BOUNTY #145 SCOPE</div>
      <h2>Three app ideas. Two missions. Two explicit workflow needs.</h2>
      <p>The original <a href="https://github.com/telegraphprotocol/bounties/issues/145" target="_blank" rel="noopener noreferrer">WEB_SEARCH bounty #145</a> is closed; its scope moved into <a href="https://github.com/telegraphprotocol/bounties/issues/201" target="_blank" rel="noopener noreferrer">Asset Management #201</a> and <a href="https://github.com/telegraphprotocol/bounties/issues/197" target="_blank" rel="noopener noreferrer">Personal Agent #197</a>. It references three unnamed app ideas and specifies exactly two WEB_SEARCH needs: current ranked web results and current company mentions in supply-chain contexts. The two mission issues list six example routes, not six required products. This map shows only the WEB_SEARCH_GENERAL evaluation material's contribution, not mission completion.</p>
    </section>
    <div class="section-row"><div><h2>Commercial missions</h2><p>Both missions depend on the same two WEB_SEARCH capabilities.</p></div>${badge("ALIGNED","SCOPE ALIGNED")}</div>
    <div class="grid grid-2">
      <section class="panel mission-card"><span class="mission-number">MISSION / 01</span><h3>Asset Management</h3><p>Needs current, externally sourced information and ranked web results to support asset research and decision workflows.</p><div class="mission-footer"><span>Shared search needs</span><strong>2</strong></div></section>
      <section class="panel mission-card"><span class="mission-number">MISSION / 02</span><h3>Personal Agent</h3><p>Needs current web discovery, with company and supply-chain mentions available as evidence for agent tasks.</p><div class="mission-footer"><span>Shared search needs</span><strong>2</strong></div></section>
    </div>
    <div class="section-row"><div><h2>Documented workflow needs</h2><p>Material mapped by the companion review ledger.</p></div><span class="small muted">60 ROWS TOTAL</span></div>
    <div class="grid grid-2">
      <section class="panel workflow-card">
        <div class="workflow-top"><div><h3>Current company mentions in supply-chain contexts</h3><p>Direct company cases plus supporting industry context; not a third workflow.</p></div><div class="workflow-count">${company+industry}</div></div>
        <progress class="progress-native" max="${total}" value="${company+industry}"></progress>
        <div class="coverage-status-row mt-12"><span class="coverage-status covered">${company} COVERED</span><span class="coverage-status partial">${industry} PARTIAL</span><span class="coverage-status uncovered">${companyWorkflow.uncoveredCount} UNCOVERED</span></div>
        <div class="small muted mt-12">Direct case IDs: ${escapeHtml(formatCaseIds(companyWorkflow.directCaseIds))}</div>
        <div class="small muted mt-12">Supporting context IDs: ${escapeHtml(formatCaseIds(companyWorkflow.partialCaseIds))}</div>
      </section>
      <section class="panel workflow-card">
        <div class="workflow-top"><div><h3>Current ranked web results</h3><p>Explicit result-ranking tasks for source authority, freshness, relevance and ordering.</p></div><div class="workflow-count">${ranking}</div></div>
        <progress class="progress-native" max="${total}" value="${ranking}"></progress>
        <div class="coverage-status-row mt-12"><span class="coverage-status covered">${ranking} COVERED</span><span class="coverage-status partial">${rankingWorkflow.partialCount} PARTIAL</span><span class="coverage-status uncovered">${rankingWorkflow.uncoveredCount} UNCOVERED</span></div>
        <div class="small muted mt-12">Case IDs: ${escapeHtml(formatCaseIds(rankingWorkflow.directCaseIds))}</div>
      </section>
    </div>
    <div class="small muted mt-12">Unmapped / uncovered material cases: ${workflowCoverage.mappingStatusCounts?.uncovered || 0} · Case IDs: ${escapeHtml(formatCaseIds(workflowCoverage.unmappedCaseIds || []))}. Unknown labels remain visible here rather than being forced into one of the two explicit workflows.</div>
    <div class="section-row"><div><h2>Mission route examples</h2><p>These are example routes in the two mission issues, not six required products. Status shows only what this WEB_SEARCH_GENERAL evaluation package contributes.</p></div><span class="small muted">2 MISSIONS · 6 EXAMPLE ROUTES</span></div>
    <section class="panel table-panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>MISSION</th><th>EXAMPLE ROUTE</th><th>REQUIRED FAMILIES</th><th>WEB_SEARCH CASES</th><th>OTHER FAMILIES</th><th>PACKAGE COVERAGE</th></tr></thead><tbody>${missionRoutes.map((route) => "<tr><td>" + escapeHtml(route.mission) + "</td><td><strong>" + escapeHtml(route.route) + "</strong></td><td>" + escapeHtml(route.requiredFamilies.join(" · ")) + "</td><td>" + (route.webSearchCaseCount ? escapeHtml(formatCaseIds(route.webSearchCaseIds)) : "None") + "</td><td>" + escapeHtml(route.missingFamilies.join(" · ")) + "</td><td>" + badge(route.status, route.status === "PARTIAL" ? "WEB_SEARCH only" : "Not covered here") + "</td></tr>").join("")}</tbody></table></div><div class="table-note">PARTIAL means this package contributes WEB_SEARCH_GENERAL evaluation material only; it does not prove a paid app outcome, receipt, mission completion or coverage of the other required capability families. UNCOVERED means the example route does not use the WEB_SEARCH family covered here.</div></section>
    <div class="warning-strip mt-14"><span class="warning-icon">i</span><div><strong>Three app ideas are not three named workflows.</strong> Bounty #145 says three app ideas need WEB_SEARCH but does not name them individually. Its two explicit needs are ranked current web results and current company mentions in supply-chain contexts. The mission issues provide example routes; they do not require building every route.</div></div>
    <div class="section-row"><div><h2>Coverage clusters</h2><p>Ten prepared pairs per cluster in the current package.</p></div></div>
    <section class="panel panel-pad"><div class="cluster-list">${clusterRows}</div></section>
    <div class="warning-strip mt-14"><span class="warning-icon">!</span><div><strong>Coverage is not usage.</strong> These counts describe the locally prepared and reviewed material. They do not prove that individual rows are in the active snapshot or have been sampled by a miner.</div></div>`;
}

function formatCaseIds(caseIds = []) {
  const values = caseIds.map((caseId) => Number(String(caseId).replace(/^WEB_SEARCH_GENERAL-ROW-/, ""))).filter(Number.isFinite);
  const ids = [...new Set(values)].sort((a, b) => a - b);
  if (!ids.length) return "None";
  const ranges = [];
  let start = ids[0];
  let end = ids[0];
  for (const id of ids.slice(1)) {
    if (id === end + 1) end = id;
    else { ranges.push([start, end]); start = id; end = id; }
  }
  ranges.push([start, end]);
  return ranges.map(([first, last]) => first === last ? "#" + first : "#" + first + "–" + last).join(", " );
}

function sourceHost(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "No source"; }
}

function renderMaterial() {
  const material = appState.material;
  if (!material) return renderEmpty("No material package loaded", "Load the current local JSONL and its companion CSV ledger. The original files remain untouched.");
  const summary = material.summary || {};
  return `
    <div class="grid grid-4">
      ${metricCard("ROWS LOADED", material.rowCount, `<strong>${material.ok ? "Strict preflight passed" : "Review issues"}</strong>`, "▤")}
      ${metricCard("LEDGER ALIGNMENT", material.ledgerStatus, `<strong>${material.ledgerAligned ? "Row-by-row matched" : "Not fully matched"}</strong>`, "◎")}
      ${metricCard("USER REVIEW", summary.userApprovedRows ?? 0, summary.userApprovedRows ? "<strong>Explicit approvals recorded</strong>" : "<strong>No approvals recorded</strong>", "✓")}
      ${metricCard("PROVENANCE", summary.unverifiedProvenanceRows ?? 0, "<strong>Still unverified</strong>", "?")}
    </div>
    <div class="section-row"><div><h2>Material inventory</h2><p>Local pair data is never sent to Telegraph by this app.</p></div><div class="flex-between"><button class="button button-secondary button-small" type="button" data-action="load-current">Load synthetic fixture</button><button class="button button-quiet button-small" type="button" data-action="load-rows">Refresh table</button></div></div>
    <section class="panel table-panel">
      <div class="table-toolbar"><div class="table-toolbar-left"><strong class="panel-title">WEB_SEARCH_GENERAL / preference pairs</strong>${badge(material.ok ? "PASS" : "BLOCKED", material.ok ? "PREFLIGHT PASS" : "PREFLIGHT ISSUES")}</div><input class="search-input" id="materialSearch" type="search" placeholder="Search row, cluster or workflow…"></div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>ROW</th><th>COVERAGE CLUSTER</th><th>WORKFLOW</th><th>SOURCE</th><th>REVIEW</th><th>PROVENANCE</th><th></th></tr></thead><tbody id="materialRowsBody">${renderMaterialRows(materialRows)}</tbody></table></div>
      <div class="table-note">Select a row to inspect its prompt and answer pair locally. The companion ledger is matched by row order and exact content, not by a guessed identifier.</div>
    </section>
    <div class="warning-strip mt-14"><span class="warning-icon">i</span><div><strong>Content review and source attestation are separate.</strong> ${summary.reviewCounts?.["NOT REVIEWED"] ?? 0} synthetic rows are marked NOT REVIEWED. Their declared source kind is LLM and their provenance remains UNVERIFIED.</div></div>
    <div class="section-row"><div><h2>Package fingerprints</h2><p>Every quality run is bound to these exact file bytes.</p></div></div>
    <section class="panel panel-pad"><div class="grid grid-2"><div><div class="panel-kicker">JSONL SHA-256</div><div class="hash">${escapeHtml(material.packSha256)}</div></div><div><div class="panel-kicker">LEDGER CSV SHA-256</div><div class="hash">${escapeHtml(material.ledgerSha256 || "No companion ledger")}</div></div></div></section>`;
}

function renderMaterialRows(rows) {
  if (!rows.length) {
    const message = materialRowsError
      ? "Material rows could not be loaded. Use Refresh table to retry."
      : materialRowsLoaded ? "No rows match this filter." : "Loading material rows…";
    return `<tr><td colspan="7" class="muted">${message}</td></tr>`;
  }
  return rows.map((row) => {
    const ledger = row.ledger || {};
    return `<tr>
      <td><button class="row-open" type="button" data-row-id="${escapeHtml(row.rowId)}">#${escapeHtml(row.rowId)}</button></td>
      <td>${escapeHtml(ledger.coverage_cluster || "Unmapped")}</td>
      <td><span class="workflow-tag" title="${escapeHtml(ledger.h2_workflow || "")}">${escapeHtml(ledger.h2_workflow || "Not mapped")}</span></td>
      <td>${escapeHtml(sourceHost(ledger.primary_source_url))}</td>
      <td>${badge(ledger.human_review_status === "USER APPROVED" ? "PASS" : "UNKNOWN", ledger.human_review_status || "UNKNOWN")}</td>
      <td>${badge(ledger.provenance_status || "NOT VERIFIED")}</td>
      <td><button class="row-open" type="button" data-row-id="${escapeHtml(row.rowId)}">Inspect →</button></td>
    </tr>`;
  }).join("");
}

function renderSourceReviewRows(rows) {
  if (!rows.length) return '<tr><td colspan="6" class="muted">Loading material rows…</td></tr>';
  return rows.map((row) => {
    const review = appState.sourceReviews?.byRow?.[String(row.rowId)];
    const ledger = row.ledger || {};
    const status = review?.status || "NOT STARTED";
    return `<tr>
      <td><button class="row-open" type="button" data-row-id="${escapeHtml(row.rowId)}">#${escapeHtml(row.rowId)}</button></td>
      <td><strong>${escapeHtml(row.prompt)}</strong><div class="small muted mt-12">${escapeHtml(ledger.coverage_cluster || "Unmapped")}</div></td>
      <td>${escapeHtml(sourceHost(ledger.primary_source_url))}</td>
      <td>${badge(status)}</td>
      <td>${escapeHtml(review?.decision || "—")}</td>
      <td><button class="button button-secondary button-small" type="button" data-row-id="${escapeHtml(row.rowId)}">Review source →</button></td>
    </tr>`;
  }).join("");
}

function renderSourceReview() {
  const material = appState.material;
  if (!material) return renderEmpty("No material package loaded", "Load the existing WEB_SEARCH_GENERAL package before source verification.");
  const summary = appState.sourceReviews?.summary || {};
  const sourceCount = new Set(materialRows.map((row) => row.ledger?.primary_source_url).filter(Boolean)).size;
  const ready = summary.exportableCandidates || 0;
  return `
    <div class="grid grid-4">
      ${metricCard("ROWS IN SCOPE", material.rowCount, "<strong>Original package unchanged</strong>", "▤")}
      ${metricCard("SOURCE EVIDENCE", summary.sourceEvidenceCount || 0, "<strong>Notes across " + sourceCount + " declared URLs</strong>", "↗")}
      ${metricCard("SOURCE CHECKED", summary.sourceChecked || 0, "<strong>Original pair supported</strong>", "✓")}
      ${metricCard("REWRITE DRAFTS", summary.rewriteDrafts || 0, "<strong>Awaiting reviewer confirmation</strong>", "✎")}
    </div>
    <section class="panel panel-pad source-review-intro">
      <div class="panel-kicker">SOURCE VERIFICATION PROTOCOL</div>
      <h2 class="panel-title">A URL is not evidence. An unlocated claim is not verified.</h2>
      <p class="panel-subtitle">Open the declared source, capture the exact relevant passage and locator, identify what the publisher can establish, then decide whether the original pair survives or needs rewriting.</p>
      <div class="grid grid-3 mt-18">
        <div><strong>1. Capture</strong><p class="small muted">Exact URL, publisher, publication date, section locator and source passage.</p></div>
        <div><strong>2. Assess</strong><p class="small muted">Does this passage directly support the specific claim, partially support it, contradict it or fail to establish it?</p></div>
        <div><strong>3. Decide</strong><p class="small muted">Keep, rewrite, reject or hold. Only a reviewer-confirmed direct-support decision becomes a local candidate.</p></div>
      </div>
      <div class="warning-strip mt-14"><span class="warning-icon">i</span><div><strong>Protocol boundary:</strong> these records are local human source checks. They do not change the original LLM provenance label, create a Telegraph attestation, or make a candidate submission-ready. Independent status must be judged from authorship and evidence, not a different domain alone.</div></div>
    </section>
    <div class="grid grid-4">
      ${metricCard("NOT STARTED", summary.notStarted ?? material.rowCount, "<strong>Awaiting source passage</strong>", "○")}
      ${metricCard("EVIDENCE CAPTURED", summary.evidenceCaptured || 0, "<strong>Not reviewer-confirmed</strong>", "⌕")}
      ${metricCard("PAIR REJECTED", summary.pairRejected || 0, "<strong>Excluded from candidates</strong>", "×")}
      ${metricCard("ON HOLD", summary.onHold || 0, "<strong>Insufficient or conflicting</strong>", "…")}
    </div>
    <div class="section-row"><div><h2>Verification queue</h2><p>60 rows across ${sourceCount} declared source URLs. Review each factual claim, not just the page in general.</p></div><button class="button button-primary button-small" type="button" data-action="export-source-candidates" ${ready ? "" : "disabled"}>Export ${ready} reviewed candidates ↗</button></div>
    <section class="panel table-panel">
      <div class="table-toolbar"><div class="table-toolbar-left"><strong class="panel-title">Row-by-row source checks</strong><span class="small muted">${ready} candidate(s) currently eligible</span></div><input class="search-input" id="sourceReviewSearch" type="search" placeholder="Search prompt, source or status…"></div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>ROW</th><th>CLAIM / PROMPT</th><th>DECLARED SOURCE</th><th>SOURCE REVIEW</th><th>DECISION</th><th></th></tr></thead><tbody id="sourceReviewRowsBody">${renderSourceReviewRows(materialRows)}</tbody></table></div>
      <div class="table-note">A saved excerpt is bound to the exact material SHA-256. If the source package changes, its previous reviews become stale and cannot be exported.</div>
    </section>`;
}

function renderSubmissionBatchHistory() {
  const ledger = appState.submissionBatches || {};
  const batches = ledger.batches || [];
  if (ledger.ok === false) {
    return "<section class='panel panel-pad'><div class='warning-strip'><span class='warning-icon'>!</span><div><strong>Submission history is blocked.</strong> The local audit chain must verify before batch records can be trusted or changed.</div></div></section>";
  }
  if (!batches.length) {
    return "<section class='panel panel-pad'><div class='section-row'><div><h2>Submission batch ledger</h2><p>Every prepared package, receipt and subsequent protocol observation is recorded here.</p></div></div><div class='empty-panel compact-empty'><h3>No batches recorded yet</h3><p>Prepare a reviewed package to create its first batch record. Nothing is signed or uploaded by Eval Studio.</p></div></section>";
  }

  const cards = batches.map((batch) => {
    const receipt = batch.receipt || null;
    const observation = (batch.observations || []).at(-1) || null;
    const protocolRows = batch.correlatedProtocolRows || [];
    const rowStates = Object.entries(observation?.rowStateCounts || {})
      .map(([state, count]) => String(count) + " " + state)
      .join(" · ") || "No protocol rows correlated";
    const stateLabels = {
      ELIGIBLE: "Eligible · protocol readback",
      ADMITTED: "Admitted · awaiting next freeze",
      PREPARED: "Prepared · awaiting Anjoman receipt",
      RECEIPT_RECORDED_PENDING_READBACK: "Receipt recorded · awaiting readback",
      RECEIPT_PARTIAL: "Partial receipt · reconciliation required",
      RECEIPT_RECORDED_UNCORRELATED: "Receipt recorded · no baseline",
      READBACK_DELTA_MISMATCH: "Readback delta mismatch",
      READBACK_INCONSISTENT: "Readback inconsistent",
      PARTIALLY_ELIGIBLE: "Partially eligible",
      REJECTED: "Rejected",
      NO_NEW_ROWS_EXPECTED: "No new rows expected",
      CANCELLED_NOT_SUBMITTED: "Marked not submitted"
    };
    const receiptText = receipt
      ? String(receipt.storedCount) + " stored · " + String(receipt.duplicateCount) + " duplicates · " + String(receipt.refusedCount) + " refused"
      : "No Anjoman receipt recorded yet";
    const receiptSource = receipt?.verification || "NOT RECORDED";
    const receiptForm = !receipt && batch.currentState === "PREPARED"
      ? "<form class='batch-receipt-form' data-batch-id='" + escapeHtml(batch.batchId) + "'>" +
          "<div class='section-row'><div><h3>Record Anjoman's receipt</h3><p>Enter the counts Anjoman displayed after you sign and upload. This records your report; it does not capture a signature or private key.</p></div></div>" +
          "<div class='form-grid'>" +
            "<label>Stored<input name='storedCount' type='number' min='0' max='" + batch.candidateCount + "' step='1' required></label>" +
            "<label>Already there / duplicates<input name='duplicateCount' type='number' min='0' max='" + batch.candidateCount + "' step='1' required></label>" +
            "<label>Refused<input name='refusedCount' type='number' min='0' max='" + batch.candidateCount + "' step='1' required></label>" +
            "<label>Signer address<input name='submitter' type='text' required value='" + escapeHtml(batch.expectedSubmitter || "") + "' placeholder='0x…'></label>" +
            "<label>Submission time (optional)<input name='submittedAt' type='datetime-local'></label>" +
          "</div>" +
          "<label>Receipt note (optional)<input name='evidenceNote' type='text' maxlength='500' placeholder='Short note copied from the Anjoman confirmation'></label>" +
          "<div class='dialog-actions'><button class='button button-secondary button-small' type='button' data-action='cancel-submission-batch' data-batch-id='" + escapeHtml(batch.batchId) + "'>Mark not submitted</button><button class='button button-primary button-small' type='button' data-action='record-submission-receipt' data-batch-id='" + escapeHtml(batch.batchId) + "'>Record receipt</button></div>" +
        "</form>"
      : "";

    return "<article class='panel panel-pad batch-card'>" +
      "<div class='flex-between wrap'>" +
        "<div><div class='panel-kicker'>BATCH " + escapeHtml(shortHash(batch.batchId)) + "</div><h3 class='panel-title'>" + escapeHtml(batch.candidateCount) + " row" + (batch.candidateCount === 1 ? "" : "s") + " · " + escapeHtml(batch.intentId) + "</h3><p class='panel-subtitle'>Prepared / submitted " + escapeHtml(formatDate(batch.preparedAt)) + "</p></div>" +
        badge(batch.currentState, stateLabels[batch.currentState] || batch.currentState) +
      "</div>" +
      "<div class='grid grid-4 mt-14'>" +
        "<div class='evidence-stat'><span>Stored</span><strong>" + (receipt ? receipt.storedCount : "—") + "</strong></div>" +
        "<div class='evidence-stat'><span>Duplicates</span><strong>" + (receipt ? receipt.duplicateCount : "—") + "</strong></div>" +
        "<div class='evidence-stat'><span>Refused</span><strong>" + (receipt ? receipt.refusedCount : "—") + "</strong></div>" +
        "<div class='evidence-stat'><span>Protocol rows tracked</span><strong>" + protocolRows.length + "</strong></div>" +
      "</div>" +
      "<div class='batch-hashes mt-14'>" +
        "<div><span class='panel-kicker'>CANDIDATE PACKAGE SHA-256</span><div class='hash'>" + escapeHtml(batch.candidatePackSha256) + "</div></div>" +
        "<div><span class='panel-kicker'>SOURCE PACKAGE SHA-256</span><div class='hash'>" + escapeHtml(batch.sourcePackSha256) + "</div></div>" +
      "</div>" +
      "<div class='batch-readback mt-14'>" +
        "<div><strong>Receipt:</strong> " + escapeHtml(receiptText) + "</div>" +
        "<div><strong>Receipt evidence:</strong> " + escapeHtml(receiptSource) + "</div>" +
        "<div><strong>Latest protocol state:</strong> " + escapeHtml(rowStates) + "</div>" +
        "<div><strong>Readback correlation:</strong> " + escapeHtml(batch.correlationStatus || "NOT CHECKED") + " · " + escapeHtml(formatDate(batch.lastObservedAt)) + "</div>" +
        (batch.baseline
          ? "<div><strong>Pre-upload baseline:</strong> " + escapeHtml(shortHash(batch.baseline.snapshotId)) + " · " + escapeHtml(batch.baseline.rowHashes?.length || 0) + " own rows</div>"
          : "<div><strong>Pre-upload baseline:</strong> Not retained for this historical batch</div>") +
      "</div>" +
      "<div class='warning-strip mt-14'><span class='warning-icon'>!</span><div><strong>Local row identity remains UNVERIFIED.</strong> Local fingerprints protect the package history, while protocol row hashes track Telegraph's readback. Count/time correlation is not a canonical row-by-row match.</div></div>" +
      receiptForm +
    "</article>";
  }).join("");

  return "<div class='section-row'><div><h2>Submission batch ledger</h2><p>Append-only history reconstructed from the local audit chain. Receipts and protocol state transitions stay attached to their package.</p></div><span class='small muted'>" + batches.length + " BATCHES</span></div>" +
    "<div class='batch-ledger'>" + cards + "</div>";
}

function renderContribution() {
  return "<section class='panel panel-pad'><div class='panel-kicker'>HISTORICAL CONTRIBUTION — NOT THIS FIXTURE</div><h2>61 eligible protocol records</h2><p>Author-side aggregate readback, refreshed 2 December 2026: the original batch is 60/60 eligible and the separate one-row follow-up is 1/1 eligible. Historical protocol row hashes reconcile across snapshots (61/61; zero missing and zero untracked). All 61 remain provenance-unverified. This is batch-level continuity, not exact local JSONL-to-protocol content identity.</p><p>This public reviewer edition uses synthetic data only and does not query or expose the contributor address or raw private account readback. The synthetic fixture has never been submitted.</p><p>Local candidate v70 is separately checker-tested but not uploaded. Active snapshot authority remains unbound; actual use is unknown and ranking impact is unsupported.</p><p>See CONTRIBUTION-EVIDENCE.md for the aggregate record and limitations.</p></section>";
}

function renderPrivateContributionUnused() {
  const material = appState.material || {};
  const summary = appState.sourceReviews?.summary || {};
  const pool = appState.network?.pool || {};
  const mine = appState.network?.mine || {};
  const candidateCount = Number(summary.submissionCandidates || 0);
  const unverifiedCandidateCount = Number(summary.unverifiedSubmissionCandidates || 0);
  const canPrepare = candidateCount > 0 && material.ok === true && appState.sourceReviews?.audit?.ok === true;
  const resultPanel = lastHandoff
    ? "<section class='panel panel-pad'><div class='panel-kicker'>LAST ANJOMAN HANDOFF</div><pre class='code-output'>" + escapeHtml(JSON.stringify(lastHandoff, null, 2)) + "</pre></section>"
    : "";
  const poolText = pool.eligible == null ? "Not refreshed" : String(pool.eligible);
  const contributorText = pool.eligibleSubmitters == null
    ? "Not refreshed"
    : String(pool.eligibleSubmitters) + " / " + String(pool.minSubmitters ?? "-");
  const ownText = mine.count == null ? "Not refreshed" : String(mine.count);

  return "<section class='panel quality-hero'>" +
      "<div><div class='panel-kicker'>LOCAL ANJOMAN HANDOFF</div><h2 class='panel-title'>Prepare locally. Keep submission gated.</h2>" +
      "<p class='panel-subtitle'>Eval Studio validates reviewer-confirmed candidates, verifies the exact JSONL hash and records a local batch. Current candidate provenance remains UNVERIFIED and submissionReady is false. This action never signs or uploads.</p></div>" +
      "<div class='text-right'><div class='panel-kicker'>HANDOFF CANDIDATES · NOT SUBMISSION-READY</div><div class='quality-score'>" + candidateCount + "</div>" +
      "<button class='button button-primary' type='button' data-action='prepare-anjoman-handoff' " + (canPrepare ? "" : "disabled") + ">Prepare local handoff</button>" +
      "<a class='button button-secondary mt-10' href='https://anjoman.ai/dashboard/eval' target='_blank' rel='noopener noreferrer'>Anjoman Evaluators (after approval)</a></div></section>" +
    "<div class='grid grid-4'>" +
      metricCard("OWN LIVE ROWS", ownText, "<strong>Read-only contributor endpoint</strong>", "?") +
      metricCard("ELIGIBLE POOL", poolText, "<strong>Current pool snapshot</strong>", "?") +
      metricCard("CONTRIBUTORS", contributorText, "<strong>Eligible / minimum</strong>", "?") +
      metricCard("SOURCE-REVIEWED", summary.sourceChecked || 0, "<strong>Direct support, human confirmed</strong>", "?") +
    "</div>" +
    renderSubmissionBatchHistory() +
    "<section class='panel panel-pad'><div class='section-row'><div><h2>Anjoman handoff protocol</h2><p>Eval Studio prepares local evidence only; submission readiness is a separate gate.</p></div>" +
      badge("PROTOCOL BOUNDARY", "No signing in Eval Studio") + "</div>" +
      "<ol class='check-list'><li>Only fresh candidates with a reviewer-confirmed source review and direct supporting evidence enter the local handoff package.</li>" +
      "<li>Eval Studio validates the candidate JSONL and verifies its SHA-256 hash before export.</li>" +
      "<li>A durable local batch record captures the source hash, candidate hash, row fingerprints and the latest own-row baseline when fresh.</li>" +
      "<li>Download the JSONL and manifest for internal review only. Do not submit while protocolProvenance is UNVERIFIED or submissionReady is false.</li>" +
      "<li>Signing or upload requires all provenance/rights gates to pass and separate human authorization; if authorized later, it happens only inside Anjoman.</li></ol>" +
      "<div class='warning-strip mt-14'><span class='warning-icon'>!</span><div><strong>Current candidate provenance is not attested.</strong> " + unverifiedCandidateCount + " of " + candidateCount + " candidate row(s) are marked UNVERIFIED. Preparing this package creates local files and a local batch record only. submissionReady remains false. Do not sign or upload. Eval Studio never requests wallet access or writes to Telegraph.</div></div>" +
      (candidateCount === 0
        ? "<div class='empty-panel compact-empty'><h3>No fresh handoff candidates yet</h3><p>There are no new reviewer-confirmed candidates ready. Continue source review and create a genuinely new prompt where justified. Already-tracked packages are blocked from accidental re-export.</p><button class='button button-secondary' type='button' data-view='source-review'>Open source verification</button></div>"
        : "<div class='warning-strip'> " + candidateCount + " candidate(s) can be packaged locally, but " + unverifiedCandidateCount + "/" + candidateCount + " remain UNVERIFIED. submissionReady=false; no signature or upload is permitted by this workflow.</div>") +
    "</section>" +
    "<div class='section-row'><div><h2>Network verification</h2><p>Refresh the live pool and own-row status after Anjoman has confirmed a contribution.</p></div><button class='button button-secondary button-small' type='button' data-action='refresh-network'>Refresh live network</button></div>" +
    resultPanel;
}

function renderEvidence() {
  const material = appState.material;
  if (!material) return renderEmpty("No evidence ledger loaded", "Import a local JSONL package with its companion CSV ledger.");
  const rows = materialRows;
  const provenanceCounts = material.summary?.provenanceCounts || {};
  const sourceKinds = material.summary?.sourceKindCounts || {};
  const reviewCounts = material.summary?.reviewCounts || {};
  return `
    <div class="warning-strip"><span class="warning-icon">!</span><div><strong>Current evidence boundary:</strong> all ${provenanceCounts.UNVERIFIED || 0} rows in the synthetic fixture remain UNVERIFIED. No independent source attestation is inferred. Separately, author-side historical protocol row hashes reconcile the original 60-row batch plus the separate one-row follow-up across snapshots (61/61). This is batch-level continuity only; exact local JSONL-to-protocol content identity remains UNVERIFIED.</div></div>
    <div class="grid evidence-summary mt-14">
      <div class="evidence-stat"><span>Declared source kind</span><strong>${escapeHtml(Object.keys(sourceKinds)[0] || "—")}</strong></div>
      <div class="evidence-stat"><span>Provenance unverified</span><strong>${provenanceCounts.UNVERIFIED || 0}/${material.rowCount}</strong></div>
      <div class="evidence-stat"><span>Content approved</span><strong>${reviewCounts["USER APPROVED"] || 0}/${material.rowCount}</strong></div>
      <div class="evidence-stat"><span>Independent corroboration URLs</span><strong>${rows.filter((row) => row.ledger?.independent_corroboration_url).length}</strong></div>
    </div>
    <div class="section-row"><div><h2>Source and review ledger</h2><p>Declared metadata, retrieval date and review status for each pair.</p></div><span class="small muted">${rows.length} RECORDS</span></div>
    <section class="panel table-panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>ROW</th><th>DECLARED SOURCE</th><th>RETRIEVED</th><th>SECONDARY REFERENCES</th><th>REVIEWER</th><th>CONTENT REVIEW</th><th>PROVENANCE</th></tr></thead><tbody>${rows.map((row) => {
      const ledger = row.ledger || {};
      const url = ledger.primary_source_url || "";
      return `<tr>
        <td><button class="row-open" type="button" data-row-id="${escapeHtml(row.rowId)}">#${escapeHtml(row.rowId)}</button></td>
        <td>${url ? `<a class="source-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sourceHost(url))} ↗</a>` : "—"}</td>
        <td>${escapeHtml(ledger.retrieved_on || "—")}</td>
        <td>${escapeHtml(ledger.secondary_sources_named_in_answer ? ledger.secondary_sources_named_in_answer.split(";").length + " named" : "None recorded")}</td>
        <td>${escapeHtml(ledger.reviewer || "—")}</td>
        <td>${badge(ledger.human_review_status === "USER APPROVED" ? "PASS" : "UNKNOWN", ledger.human_review_status || "UNKNOWN")}</td>
        <td>${badge(ledger.provenance_status || "NOT VERIFIED")}</td>
      </tr>`;
    }).join("")}</tbody></table></div><div class="table-note">Opening a declared source is a manual reviewer action. Eval Studio does not claim to have fetched or attested every URL.</div></section>`;
}

function renderOrderSensitivityPanel(quality) {
  const diagnostic = quality.orderSensitivity || null;
  const range = diagnostic?.surfaceProbeRange;
  const rangeText = range
    ? String(range.min) + "% - " + String(range.max) + "% (" + range.samples + " measured runs)"
    : "Not available";
  const badgeState = !diagnostic ? "NOT VERIFIED"
    : diagnostic.status === "ORDER_SENSITIVE" ? "PARTIAL"
      : diagnostic.status === "INCOMPLETE" ? "BLOCKED" : "PASS";
  const badgeLabel = !diagnostic ? "NOT RUN" : diagnostic.status.replaceAll("_", " ");
  const rows = diagnostic
    ? (diagnostic.runs || []).map((run) =>
        "<tr><td>" + escapeHtml(run.seed) + "</td><td>" + badge(run.status, run.status) +
        "</td><td>" + escapeHtml(run.metrics?.surfaceProbe ?? "—") +
        "</td><td>" + escapeHtml(run.metrics?.checkedPairs ?? "—") + "</td></tr>"
      ).join("")
    : "";
  return "<section class='panel panel-pad order-sensitivity-panel'>" +
    "<div class='section-row'><div><h2>Row-order / split sensitivity</h2><p>Ten deterministic permutations, each checked by the same official adapter-kit command on a temporary copy.</p></div>" +
    badge(badgeState, badgeLabel) + "</div>" +
    "<div class='order-sensitivity-toolbar'><div><strong>Exact-order official result: " + escapeHtml(quality.status) + "</strong><small>Unchanged by this diagnostic</small></div>" +
    "<button class='button button-secondary button-small' type='button' data-action='run-order-sensitivity'>Run 10 seeded permutations</button></div>" +
    (diagnostic
      ? "<div class='grid grid-4 mt-14'>" +
          "<div class='evidence-stat'><span>Passed</span><strong>" + diagnostic.passCount + "/" + diagnostic.totalRuns + "</strong></div>" +
          "<div class='evidence-stat'><span>Failed</span><strong>" + diagnostic.failCount + "</strong></div>" +
          "<div class='evidence-stat'><span>Errors</span><strong>" + diagnostic.errorCount + "</strong></div>" +
          "<div class='evidence-stat'><span>Surface probe range</span><strong>" + escapeHtml(rangeText) + "</strong></div>" +
        "</div>" +
        "<div class='small muted mt-14'>Algorithm: " + escapeHtml(diagnostic.algorithm) + " · Seeds: " + escapeHtml((diagnostic.seeds || []).join(", ")) + "</div>" +
        "<div class='table-wrap mt-14'><table class='data-table'><thead><tr><th>SEED</th><th>RESULT</th><th>SURFACE PROBE</th><th>CHECKED PAIRS</th></tr></thead><tbody>" + rows + "</tbody></table></div>" +
        "<div class='warning-strip mt-14'><span class='warning-icon'>!</span><div>" + escapeHtml(diagnostic.interpretation) + " The source package was not modified and no threshold was changed.</div></div>"
      : "<div class='empty-panel compact-empty'><h3>No permutation diagnostic yet</h3><p>Run the diagnostic after the official exact-order gate. It will report sensitivity separately and will never reorder or rewrite the submitted package.</p></div>") +
    "</section>";
}

function renderSensitivityMatrixPanel(quality) {
  const matrix = quality.sensitivityMatrix || null;
  const state = !matrix ? "NOT VERIFIED"
    : matrix.status === "SENSITIVITY_FOUND" ? "PARTIAL"
      : matrix.status === "INCOMPLETE" ? "BLOCKED" : "PASS";
  const label = !matrix ? "NOT RUN" : matrix.status.replaceAll("_", " ");
  const rows = matrix
    ? (matrix.byConfiguration || []).map((item) => {
        const range = item.surfaceProbeRange
          ? String(item.surfaceProbeRange.min) + "%–" + String(item.surfaceProbeRange.max) + "%"
          : "n/a";
        const total = item.passCount + item.failCount + item.errorCount;
        return "<tr><td>" + escapeHtml(item.sampleSize) + "</td><td>" +
          escapeHtml(Math.round(item.evalSplit * 100) + "%") + "</td><td>" +
          escapeHtml(item.splitSeed) + "</td><td>" + badge(item.failCount ? "PARTIAL" : item.errorCount ? "BLOCKED" : "PASS",
            item.passCount + "/" + total + " pass · " + item.failCount + " fail · " + item.errorCount + " error") +
          "</td><td>" + escapeHtml(range) + "</td></tr>";
      }).join("")
    : "";
  return "<section class='panel panel-pad order-sensitivity-panel'>" +
    "<div class='section-row'><div><h2>Sample-size / split sensitivity</h2><p>Exploratory 50-, 55- and 60-row samples across four train/evaluation split configurations, using the unchanged official checker.</p></div>" +
    badge(state, label) + "</div>" +
    "<div class='order-sensitivity-toolbar'><div><strong>Exact-order official result: " + escapeHtml(quality.status) + "</strong><small>Matrix runs on temporary subsets; the original package and thresholds remain untouched.</small></div>" +
    "<button class='button button-secondary button-small' type='button' data-action='run-sensitivity-matrix'>Run 28-check matrix</button></div>" +
    (matrix
      ? "<div class='grid grid-4 mt-14'>" +
          "<div class='evidence-stat'><span>Passed</span><strong>" + matrix.passCount + "/" + matrix.totalRuns + "</strong></div>" +
          "<div class='evidence-stat'><span>Failed</span><strong>" + matrix.failCount + "</strong></div>" +
          "<div class='evidence-stat'><span>Errors</span><strong>" + matrix.errorCount + "</strong></div>" +
          "<div class='evidence-stat'><span>Sample sizes</span><strong>" + escapeHtml((matrix.sampleSizes || []).join(" / ")) + "</strong></div>" +
        "</div>" +
        "<div class='table-wrap mt-14'><table class='data-table'><thead><tr><th>ROWS</th><th>EVAL SPLIT</th><th>SPLIT SEED</th><th>RESULT</th><th>SURFACE PROBE RANGE</th></tr></thead><tbody>" + rows + "</tbody></table></div>" +
        "<div class='warning-strip mt-14'><span class='warning-icon'>!</span><div>" + escapeHtml(matrix.interpretation) + " These are exploratory subsets, not alternate submission packages.</div></div>"
      : "<div class='empty-panel compact-empty'><h3>No sample-size/split matrix yet</h3><p>The diagnostic samples rows without replacement, preserves their original relative order, varies only the declared split configurations and runs the official gate without editing its thresholds.</p></div>") +
    "</section>";
}

function renderQuality() {
  const quality = appState.quality;
  const material = appState.material;
  if (!material) return renderEmpty("Load material before quality checks", "Strict preflight must pass before the official adapter-kit checker can run.");
  if (!quality) {
    return `
      <section class="panel quality-hero"><div><div class="panel-kicker">OFFICIAL ADAPTER-KIT CHECK</div><h2 class="panel-title">No official run recorded for this package.</h2><p class="panel-subtitle">Eval Studio will validate every row first, then invoke the adapter kit with <code>--check-data</code> only. No model is loaded and no training occurs.</p></div><button class="button button-primary" type="button" data-action="run-quality">Run official dataset gate ↗</button></section>
      <div class="warning-strip mt-14"><span class="warning-icon">i</span><div><strong>Strict preflight is mandatory.</strong> The upstream reader can skip malformed or unsupported rows. Eval Studio blocks the command if any row would be silently skipped.</div></div>`;
  }
  const metrics = quality.metrics || {};
  return `
    <section class="panel quality-hero"><div><div class="panel-kicker">OFFICIAL DATASET GATE</div><div class="flex-between"><div class="quality-score">${escapeHtml(quality.status)}</div>${badge(quality.status)}</div><p class="panel-subtitle">Run ${escapeHtml(quality.runId)} · ${escapeHtml(formatDate(quality.finishedAt))}</p></div><div class="text-right"><div class="panel-kicker">CHECKED PAIRS</div><div class="quality-score">${quality.checkedPairs ?? "—"} / ${quality.inputRows ?? material.rowCount}</div><div class="small muted">Exit code ${quality.exitCode ?? "—"}</div></div></section>
    <div class="section-row"><div><h2>Official metrics</h2><p>Values are parsed from the real adapter-kit stdout.</p></div><span class="hash">KIT ${escapeHtml(shortHash(quality.adapterKitCommit))}</span></div>
    <div class="metric-grid">
      ${[
        ["Unique negatives",metrics.uniqueNegatives,"%","Variety across rejected answers"],
        ["Largest repeated negative",metrics.largestRepeatedNegative,"%","Maximum share of one negative"],
        ["Length shortcut",metrics.lengthShortcut,"%","Allowed ceiling: 65.0%"],
        ["Held-out leakage",metrics.heldOutLeak,"%","Train/eval negative overlap"],
        ["Surface probe",metrics.surfaceProbe,"%","Bag-of-words tell, prompt hidden"],
        ["Mean answer length",metrics.meanChosenLength && metrics.meanRejectedLength ? `${metrics.meanChosenLength} / ${metrics.meanRejectedLength}` : "—"," chars","Chosen / rejected"]
      ].map(([label,value,suffix,foot])=>`<div class="metric-box"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value ?? "—")}${value == null ? "" : escapeHtml(suffix)}</strong><small>${escapeHtml(foot)}</small></div>`).join("")}
    </div>
    ${metrics.lengthShortcut === 65 ? '<div class="boundary-note"><strong>Boundary pass.</strong> The length shortcut is exactly at the official 65.0% ceiling. The dataset gate passes, but this metric has no safety margin.</div>' : ''}
    <div class="section-row"><div><h2>What this gate proves — and what it doesn't</h2><p>Statistical dataset quality, human review and factual provenance are separate checks.</p></div></div>
    <div class="warning-strip"><span class="warning-icon">i</span><div><strong>Official QA is not a fact-check.</strong> The adapter-kit gate measures dataset structure and statistical shortcuts. It does not establish factual correctness, source support or source independence. All 60 declared provenance records remain UNVERIFIED.</div></div>
    <div class="section-row"><div><h2>Reproducibility record</h2><p>Exact input and official runtime context.</p></div><button class="button button-secondary button-small" type="button" data-action="run-quality">Run again</button></div>
    <section class="panel panel-pad">
      <div class="grid grid-2"><div><div class="panel-kicker">INPUT SHA-256</div><div class="hash">${escapeHtml(quality.inputSha256)}</div></div><div><div class="panel-kicker">ADAPTER-KIT COMMIT</div><div class="hash">${escapeHtml(quality.adapterKitCommit || "Unknown")}</div></div></div>
      <div class="panel-kicker mt-18">EXACT COMMAND</div><div class="code-output">${escapeHtml(quality.command || "")}</div>
      <div class="panel-kicker mt-18">OFFICIAL STDOUT</div><pre class="code-output">${escapeHtml(quality.stdout || "No stdout captured.")}</pre>
      ${quality.stderr ? `<div class="panel-kicker mt-18">STDERR</div><pre class="code-output">${escapeHtml(quality.stderr)}</pre>` : ""}
    </section>` + renderOrderSensitivityPanel(quality) + renderSensitivityMatrixPanel(quality);
}

function renderNetwork() {
  const network = appState.network;
  if (!network) {
    return `<section class="panel empty-panel"><div class="empty-icon">◈</div><h3>No live network snapshot yet</h3><p>Refresh the configured read-only Telegraph endpoints. Each result is timestamped, hashed and stored locally.</p><button class="button button-primary" type="button" data-action="refresh-network">Refresh live network ↻</button></section>`;
  }
  const pool = network.pool || {};
  const snapshot = pool.activeSnapshot || {};
  const endpoints = Object.entries(network.endpoints || {});
  const publicEndpoints = endpoints.filter(([key]) => key !== "mine");
  const resolver = network.resolver || {};
  const intent = network.intent || {};
  const intentEndpoint = network.endpoints?.intent || {};
  const intentCompatibility = network.intentCompatibility || {};
  const requestFields = intent.requestFields || [];
  const responseFields = intent.responseFields || [];
  const requestMarkup = requestFields.length
    ? requestFields.map((field) => "<div class=\"evidence-stat\"><span>" + escapeHtml(field.name) + " · " + escapeHtml(field.type) + "</span><strong>" + (field.required ? "Required" : "Optional") + "</strong></div>").join("")
    : "<p class=\"small muted\">Request schema unavailable.</p>";
  const responseMarkup = responseFields.length
    ? responseFields.map((field) => "<div class=\"evidence-stat\"><span>" + escapeHtml(field.name) + " · " + escapeHtml(field.type) + "</span><strong>" + (field.offChain ? "Off-chain" : field.processed ? "Processed" : "Declared") + "</strong></div>").join("")
    : "<p class=\"small muted\">Response schema unavailable.</p>";
  const cards = [
    ["Eligible pool rows",pool.eligible ?? "—","Latest pool status"],
    ["Eligible contributors",pool.eligibleSubmitters != null ? `${pool.eligibleSubmitters}/${pool.minSubmitters}` : "—","Minimum contributors required"],
    ["Active snapshot",snapshot.rows ?? "—",snapshot.published_at ? `Published ${formatDate(snapshot.published_at)}` : "No publication time"],
    ["Resolver",resolver.routed ? `${resolver.servedBy}${resolver.inherited ? " ? inherited" : ""}` : (resolver.servedBy || "?"),resolver.routed ? `${resolver.scorer || "unknown"} scorer ? routed` : (resolver.genericFallback ? "Generic fallback active" : "Route not yet classified")]
  ];
  return `
    <div class="flex-between wrap mb-12"><div><div class="panel-kicker">READ-ONLY TELEGRAPH EVIDENCE</div><p class="small muted">Fetched ${escapeHtml(formatDate(network.fetchedAt))} · snapshot ${escapeHtml(shortHash(network.snapshotId))}</p></div><button class="button button-primary button-small" type="button" data-action="refresh-network">↻ Refresh network</button></div>
    <div class="network-overview">${cards.map(([label,value,foot])=>`<div class="panel network-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(foot)}</small></div>`).join("")}</div>
    <div class="section-row"><div><h2>Intent registry and compatibility</h2><p>Live type, request/response contract and evidence timestamp.</p></div>${badge(intentCompatibility.status || "NOT VERIFIED", intentCompatibility.status === "PASS" ? "SCHEMA COMPATIBLE" : intentCompatibility.status || "NOT VERIFIED")}</div>
    <section class="panel panel-pad">
      <div class="grid grid-3">
        <div><div class="panel-kicker">INTENT ID</div><strong>${escapeHtml(intent.id || "Unavailable")}</strong></div>
        <div><div class="panel-kicker">INTENT TYPE</div><strong>${escapeHtml(intent.kind || "Unknown")}</strong></div>
        <div><div class="panel-kicker">LIFECYCLE</div><strong>${escapeHtml(intent.lifecycle || "Unknown")}</strong></div>
      </div>
      <div class="grid grid-2 mt-18">
        <div><div class="panel-kicker">REQUEST SCHEMA · v${escapeHtml(intent.requestSchemaVersion ?? "—")}</div>${requestMarkup}</div>
        <div><div class="panel-kicker">RESPONSE SCHEMA · v${escapeHtml(intent.responseFormatVersion ?? "—")}</div>${responseMarkup}</div>
      </div>
      <div class="small muted mt-18">Registry fetch: ${escapeHtml(formatEvidenceTimestamp(intentEndpoint.fetchedAt))} · HTTP ${escapeHtml(intentEndpoint.httpStatus ?? "—")} · SHA-256 ${escapeHtml(shortHash(intentEndpoint.sha256))}</div>
      <p class="small mt-12">${escapeHtml(intentCompatibility.reason || "Compatibility has not been evaluated.")}</p>
    </section>
    <div class="section-row"><div><h2>Endpoint evidence</h2><p>Each endpoint can fail independently. Failed or stale reads are not converted into a pass.</p></div>${badge(publicEndpoints.length === 5 && publicEndpoints.every(([,ep])=>ep.status==="OK")?"PASS":"PARTIAL",`${publicEndpoints.filter(([,ep])=>ep.status==="OK").length}/5 PUBLIC GETS OK`)}</div>
    <section class="panel panel-pad"><div class="endpoint-list">${endpoints.map(([key,ep])=>`
      <div class="endpoint-row"><div class="endpoint-name">${escapeHtml(key.toUpperCase())}<div class="small muted mt-12">${ep.httpStatus ? "HTTP "+ep.httpStatus : "No HTTP response"}</div></div><div class="endpoint-path">${escapeHtml(ep.url || ep.error || "Not configured")}</div><div class="endpoint-meta">${badge(ep.status)}<small>${escapeHtml(formatEvidenceTimestamp(ep.fetchedAt))}</small></div></div>
    `).join("")}</div></section>
    <div class="section-row"><div><h2>Resolver and module registry</h2><p>Canonical scoring is distinct from the generic fallback.</p></div></div>
    <div class="grid grid-2">
      <section class="panel panel-pad"><div class="panel-kicker">RESOLVER</div><h3 class="panel-title">${escapeHtml(resolver.servedBy || "Not verified")}</h3><p class="panel-subtitle">Intent class: ${escapeHtml(resolver.class || "unknown")} ? scorer: ${escapeHtml(resolver.scorer || "unknown")} ? inherited: ${escapeHtml(String(resolver.inherited ?? "unknown"))}</p>${badge(resolver.routed ? "PASS" : (resolver.genericFallback ? "BLOCKED" : "NOT VERIFIED"), resolver.routed ? "JUDGMENT ROUTED" : (resolver.genericFallback ? "GENERIC FALLBACK" : "ROUTE UNKNOWN"))}</section>
      <section class="panel panel-pad"><div class="panel-kicker">WASM MODULE LOOKUPS</div><h3 class="panel-title">${escapeHtml(network.modules?.family ?? "?")} family ? ${escapeHtml(network.modules?.child ?? "?")} child</h3><p class="panel-subtitle">${network.modules?.familyCanonical ? `Active canonical WEB_SEARCH registration ${escapeHtml(network.modules.familyChampion?.registrationId ?? "?")}. The child lookup is empty because WEB_SEARCH_GENERAL inherits the family scorer.` : "No active family canonical is confirmed by the current public lookups."}</p>${badge(network.modules?.familyCanonical ? "PASS" : "NOT VERIFIED", network.modules?.familyCanonical ? "ACTIVE FAMILY CANONICAL" : "MODULE REGISTRY UNKNOWN")}</section>
    </div>
    <div class="warning-strip mt-14"><span class="warning-icon">!</span><div><strong>Eligibility is not actual use.</strong> This public reviewer build does not attempt the /mine endpoint. A separate author-side private GET is documented only as aggregate evidence in CONTRIBUTION-EVIDENCE.md; it confirms eligibility, not per-row usage receipts. Actual use remains UNKNOWN. Historical batch-level row-hash continuity does not establish exact local JSONL-to-protocol content identity.</div></div>
    <div class="section-row"><div><h2>Active snapshot details</h2><p>Snapshot publication is separate from this refresh timestamp.</p></div></div>
    <section class="panel panel-pad"><div class="grid grid-4">
      <div><div class="panel-kicker">ROWS</div><strong>${snapshot.rows ?? "—"}</strong></div>
      <div><div class="panel-kicker">SUBMITTERS</div><strong>${snapshot.submitters ?? "—"}</strong></div>
      <div><div class="panel-kicker">QUALIFICATION</div><strong>${snapshot.qualification ?? "—"}</strong></div>
      <div><div class="panel-kicker">RANKING</div><strong>${snapshot.ranking ?? "—"}</strong></div>
    </div><div class="hash mt-18">Corpus ${escapeHtml(snapshot.corpus_version || "not exposed")}</div></section>`;
}

function renderHistory() {
  const history = appState.history;
  if (!history) return `<section class="panel empty-panel"><div class="empty-icon">↺</div><h3>Loading audit history</h3><p>Checking the local event chains.</p></section>`;
  const events = history.events || [];
  const sourceEvents = history.sourceReviewEvents || [];
  const audit = history.audit || {};
  const sourceAudit = history.sourceReviewAudit || {};
  const recovery = history.recovery || {};
  const backups = recovery.backups || [];
  const latestVerified = backups.find((item) => item.verified);
  const restoreCandidate = (!audit.ok || !sourceAudit.ok) ? latestVerified : null;
  const runs = history.runs || [];
  return `
    <section class="panel panel-pad">
      <div class="flex-between wrap"><div><div class="panel-kicker">LOCAL HASH-CHAINED EVENT LOG</div><h2 class="panel-title">Audit integrity</h2><p class="panel-subtitle">Local SHA-256 chains detect edits and corruption; they are not externally anchored or immutable.</p></div>${badge(audit.ok && sourceAudit.ok ? "PASS" : "BLOCKED", audit.ok && sourceAudit.ok ? "CHAINS VALID" : "CHAIN INVALID")}</div>
      <div class="grid grid-3 mt-18">
        <div class="evidence-stat"><span>Main events</span><strong>${audit.count ?? 0}</strong><small>${audit.ok ? "Valid" : "Invalid"}</small></div>
        <div class="evidence-stat"><span>Source-review events</span><strong>${sourceAudit.count ?? 0}</strong><small>${sourceAudit.ok ? "Valid" : "Invalid"}</small></div>
        <div class="evidence-stat"><span>Verified backups</span><strong>${backups.filter((item) => item.verified).length}</strong><small>Local snapshots</small></div>
      </div>
      ${audit.error ? `<div class="warning-strip mt-14">Main audit: ${escapeHtml(audit.error)}</div>` : ""}
      ${sourceAudit.error ? `<div class="warning-strip mt-14">Source review: ${escapeHtml(sourceAudit.error)}</div>` : ""}
    </section>
    <section class="panel panel-pad recovery-panel">
      <div class="flex-between wrap"><div><div class="panel-kicker">LOCAL RECOVERY</div><h2 class="panel-title">Verified recovery snapshots</h2><p class="panel-subtitle">Snapshots include both event chains, config, material, exported evidence, network snapshots, readiness runs and local state. They never leave this machine.</p></div><button class="button button-secondary" type="button" data-action="create-audit-backup">Create verified backup</button></div>
      ${latestVerified ? `<div class="recovery-latest mt-18"><div><strong>Latest verified snapshot</strong><div class="hash mt-12">${escapeHtml(latestVerified.backupId)}</div><div class="small muted mt-12">${escapeHtml(formatDate(latestVerified.createdAt))} · ${latestVerified.fileCount} files · ${Math.round((latestVerified.totalBytes || 0)/1024)} KB</div></div><span class="status-badge status-badge-success">VERIFIED</span></div>` : `<div class="warning-strip mt-14">No verified recovery snapshot exists yet. Create one while both chains are valid.</div>`}
      ${restoreCandidate ? `<div class="warning-strip mt-14"><strong>Recovery available.</strong> A current chain is invalid. Restore only from a verified snapshot; the damaged files will first be preserved in quarantine.</div><div class="recovery-actions mt-14"><button class="button button-primary" type="button" data-action="restore-audit-backup" data-backup-id="${escapeHtml(restoreCandidate.backupId)}">Restore latest verified backup</button></div>` : ""}
      ${backups.length ? `<div class="recovery-list mt-18">${backups.map((item) => `<div class="recovery-row"><div><strong>${escapeHtml(item.backupId)}</strong><div class="small muted">${escapeHtml(formatDate(item.createdAt))} · ${item.fileCount ?? 0} files</div></div>${badge(item.verified ? "VERIFIED" : "INVALID", item.verified ? "PASS" : "BLOCKED")}</div>`).join("")}</div>` : ""}
      <p class="small muted mt-14">Restore is deliberately unavailable while both current chains are valid. No automatic rollback occurs.</p>
    </section>
    <div class="section-row"><div><h2>Recent events</h2><p>Latest 100 local events, newest first.</p></div><span class="small muted">${events.length} EVENTS</span></div>
    <section class="panel panel-pad"><div class="timeline">${events.length ? events.map((event)=>`
      <div class="timeline-row"><div class="timeline-dot">·</div><div><strong>${escapeHtml(event.type)}</strong><p>${escapeHtml(JSON.stringify(event.payload || {}))}</p><div class="hash mt-12">#${event.seq} · ${escapeHtml(shortHash(event.hash))}</div></div><time>${escapeHtml(formatDate(event.timestamp))}</time></div>
    `).join("") : `<div class="muted small">${audit.ok ? "No events recorded yet." : "Events are hidden because the main audit chain is invalid. Restore from a verified local snapshot before using the history."}</div>`}</div></section>
    <div class="section-row"><div><h2>Source-review changes</h2><p>Latest 100 events from the separate source-review chain, newest first.</p></div><span class="small muted">${sourceEvents.length} EVENTS</span></div>
    <section class="panel panel-pad"><div class="timeline source-review-timeline">${sourceEvents.length ? sourceEvents.map((event)=>`
      <div class="timeline-row"><div class="timeline-dot">·</div><div><strong>${escapeHtml(event.type)}</strong><p>${escapeHtml(JSON.stringify(event.payload || {}))}</p><div class="hash mt-12">#${event.seq} · ${escapeHtml(shortHash(event.hash))}</div></div><time>${escapeHtml(formatDate(event.timestamp))}</time></div>
    `).join("") : `<div class="muted small">${sourceAudit.ok ? "No source-review changes recorded yet." : "Source-review events are hidden because their audit chain is invalid."}</div>`}</div></section>
    <div class="section-row"><div><h2>Readiness runs</h2><p>Open a stored run or compare the two latest records. Inspection never reruns readiness or mutates history.</p></div>${runs.length >= 2 ? `<button class="button button-secondary" type="button" data-action="compare-latest-runs">Compare latest two</button>` : ""}</div>
    <section class="panel table-panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>RUN ID</th><th>GENERATED</th><th>VERDICT</th><th>PACK HASH</th><th>NETWORK SNAPSHOT</th><th></th></tr></thead><tbody>${runs.map((run)=>`<tr><td class="hash">${escapeHtml(shortHash(run.runId))}</td><td>${escapeHtml(formatDate(run.generatedAt))}</td><td>${badge(run.status)}</td><td class="hash">${escapeHtml(shortHash(run.packSha256))}</td><td class="hash">${escapeHtml(shortHash(run.networkSnapshotId))}</td><td><button class="button button-secondary run-open-button" type="button" data-action="open-history-run" data-run-id="${escapeHtml(run.runId)}">Open run</button></td></tr>`).join("") || `<tr><td colspan="6" class="muted">No readiness runs yet.</td></tr>`}</tbody></table></div></section>`;
}

async function loadState() {
  const state = await api("/api/state");
  appState = state;
  render();
  if ((activeView === "material" || activeView === "source-review") && appState.material) await loadMaterialRows();
  if (activeView === "history") await loadHistory();
}

async function loadMaterialRows() {
  materialRowsLoaded = false;
  materialRowsError = false;
  const initialBody = $("#materialRowsBody");
  if (initialBody) initialBody.innerHTML = renderMaterialRows([]);
  try {
    const result = await api("/api/material/rows");
    materialRows = result.rows || [];
    materialRowsLoaded = true;
    if (activeView === "source-review") render();
    const body = $("#materialRowsBody");
    if (body) body.innerHTML = renderMaterialRows(materialRows);
    const reviewBody = $("#sourceReviewRowsBody");
    if (reviewBody) reviewBody.innerHTML = renderSourceReviewRows(materialRows);
  } catch {
    materialRows = [];
    materialRowsLoaded = true;
    materialRowsError = true;
    const body = $("#materialRowsBody");
    if (body) body.innerHTML = renderMaterialRows([]);
    toast("Material rows could not be loaded. Refresh table to retry.", "error");
  }
}

async function loadHistory() {
  try {
    appState.history = await api("/api/history");
    render();
  } catch (error) {
    toast(error.message, "error");
  }
}

async function openHistoryRun(runId, button) {
  if (!/^[a-f0-9-]{36}$/i.test(String(runId || ""))) return;
  if (button) { button.disabled = true; button.textContent = "Opening…"; }
  try {
    const result = await api("/api/history/runs/" + encodeURIComponent(runId));
    const run = result.run || {};
    const evidence = run.evidence || {};
    const layers = Array.isArray(run.layers) ? run.layers : [];
    const layerHtml = layers.map((layer) => `<div class="run-layer"><div><strong>${escapeHtml(layer.label || layer.id || "Evidence layer")}</strong><p>${escapeHtml(layer.reason || "")}</p></div>${badge(layer.status || "UNKNOWN")}</div>`).join("");
    const endpoints = result.network?.endpoints || {};
    const endpointHtml = Object.entries(endpoints).map(([key, endpoint]) => `<div class="run-endpoint"><strong>${escapeHtml(key.toUpperCase())}</strong><span>${escapeHtml(endpoint.status || "UNKNOWN")} · HTTP ${escapeHtml(endpoint.httpStatus ?? "—")}</span><small>${escapeHtml(formatDate(endpoint.fetchedAt))}</small></div>`).join("");
    $("#dialogTitle").textContent = "Recorded readiness run";
    $("#dialogContent").innerHTML = `
      <section class="run-detail">
        <div class="flex-between wrap"><div><div class="panel-kicker">IMMUTABLE RECORDED RESULT</div><h3>${escapeHtml(run.headline || run.status || "Readiness result")}</h3><p class="small muted">${escapeHtml(formatDate(run.generatedAt))} · ${escapeHtml(run.ruleVersion || "Rule version not recorded")}</p></div>${badge(run.status || "UNKNOWN")}</div>
        <div class="run-meta-grid mt-18">
          <div><span>Run ID</span><strong class="hash">${escapeHtml(run.runId || runId)}</strong></div>
          <div><span>Intent</span><strong>${escapeHtml(run.intentId || "—")}</strong></div>
          <div><span>Material rows</span><strong>${escapeHtml(evidence.materialRows ?? "—")}</strong></div>
          <div><span>Package SHA-256</span><strong class="hash">${escapeHtml(evidence.packSha256 || "—")}</strong></div>
          <div><span>Network snapshot</span><strong class="hash">${escapeHtml(evidence.networkSnapshotId || "—")}</strong></div>
          <div><span>Quality run</span><strong class="hash">${escapeHtml(evidence.qualityRunId || "—")}</strong></div>
        </div>
        <div class="section-row mt-18"><div><h3>Recorded evidence layers</h3><p>These are the statuses stored when this run was created.</p></div></div>
        <div class="run-layer-list">${layerHtml || '<p class="small muted">This run does not contain layer details.</p>'}</div>
        <div class="section-row mt-18"><div><h3>Linked network snapshot</h3><p>${result.networkSnapshotAvailable ? "Stored snapshot reopened; no new network request was made." : "The referenced network snapshot file is unavailable."}</p></div></div>
        <div class="run-endpoint-list">${endpointHtml || '<p class="small muted">No stored network endpoint detail is available.</p>'}</div>
        <div class="warning-strip mt-18">Reopening this run is a historical inspection only. It does not recompute readiness, refresh network data or change the audit history.</div>
      </section>`;
    $("#rowDialog").showModal();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    if (button) { button.disabled = false; button.textContent = "Open run"; }
  }
}

async function compareLatestRuns(button) {
  const runs = appState.history?.runs || [];
  if (runs.length < 2) {
    toast("At least two recorded readiness runs are required.", "error");
    return;
  }
  if (button) { button.disabled = true; button.textContent = "Comparing…"; }
  try {
    const [latestResult, previousResult] = await Promise.all([
      api("/api/history/runs/" + encodeURIComponent(runs[0].runId)),
      api("/api/history/runs/" + encodeURIComponent(runs[1].runId))
    ]);
    const latest = latestResult.run || {};
    const previous = previousResult.run || {};
    const latestEvidence = latest.evidence || {};
    const previousEvidence = previous.evidence || {};
    const fields = [
      ["Verdict", previous.status, latest.status],
      ["Intent", previous.intentId, latest.intentId],
      ["Rule version", previous.ruleVersion, latest.ruleVersion],
      ["Generated", formatDate(previous.generatedAt), formatDate(latest.generatedAt)],
      ["Material rows", previousEvidence.materialRows, latestEvidence.materialRows],
      ["Package SHA-256", previousEvidence.packSha256, latestEvidence.packSha256],
      ["Network snapshot", previousEvidence.networkSnapshotId, latestEvidence.networkSnapshotId],
      ["Quality run", previousEvidence.qualityRunId, latestEvidence.qualityRunId],
      ["Linked snapshot available", previousResult.networkSnapshotAvailable, latestResult.networkSnapshotAvailable]
    ];
    const fieldRows = fields.map(([label, before, after]) => {
      const left = before == null ? "—" : String(before);
      const right = after == null ? "—" : String(after);
      const changed = left !== right;
      const display = (label.includes("SHA-256") || label.includes("snapshot") || label.includes("run")) ? shortHash : (value) => value;
      return `<tr><td>${escapeHtml(label)}</td><td class="hash">${escapeHtml(display(left))}</td><td class="hash">${escapeHtml(display(right))}</td><td>${badge(changed ? "CHANGED" : "SAME")}</td></tr>`;
    }).join("");
    const previousLayers = new Map((previous.layers || []).map((layer) => [layer.id, layer]));
    const latestLayers = new Map((latest.layers || []).map((layer) => [layer.id, layer]));
    const layerIds = [...new Set([...previousLayers.keys(), ...latestLayers.keys()])];
    const layerRows = layerIds.map((id) => {
      const before = previousLayers.get(id);
      const after = latestLayers.get(id);
      const beforeStatus = before?.status || "NOT RECORDED";
      const afterStatus = after?.status || "NOT RECORDED";
      const changed = beforeStatus !== afterStatus;
      return `<tr><td>${escapeHtml(after?.label || before?.label || id)}</td><td>${badge(beforeStatus)}</td><td>${badge(afterStatus)}</td><td>${badge(changed ? "CHANGED" : "SAME")}</td></tr>`;
    }).join("");
    $("#dialogTitle").textContent = "Readiness run comparison";
    $("#dialogContent").innerHTML = `
      <section class="run-detail">
        <div class="flex-between wrap"><div><div class="panel-kicker">HISTORICAL COMPARISON</div><h3>${escapeHtml(previous.headline || previous.status || "Previous run")} → ${escapeHtml(latest.headline || latest.status || "Latest run")}</h3><p class="small muted">Read-only comparison of the two most recent recorded runs.</p></div>${badge(latest.status || "UNKNOWN")}</div>
        <div class="run-compare-identities mt-18">
          <div><span>Previous run</span><strong class="hash">${escapeHtml(shortHash(previous.runId))}</strong><small>${escapeHtml(formatDate(previous.generatedAt))}</small></div>
          <div><span>Latest run</span><strong class="hash">${escapeHtml(shortHash(latest.runId))}</strong><small>${escapeHtml(formatDate(latest.generatedAt))}</small></div>
        </div>
        <div class="section-row mt-18"><div><h3>Package and evidence comparison</h3><p>Changed fields are highlighted; identical hashes mean the recorded input package is unchanged.</p></div></div>
        <div class="table-wrap"><table class="data-table run-compare-table"><thead><tr><th>FIELD</th><th>PREVIOUS</th><th>LATEST</th><th>CHANGE</th></tr></thead><tbody>${fieldRows}</tbody></table></div>
        <div class="section-row mt-18"><div><h3>Evidence-layer changes</h3><p>Recorded layer statuses, not recomputed results.</p></div></div>
        <div class="table-wrap"><table class="data-table run-compare-table"><thead><tr><th>LAYER</th><th>PREVIOUS</th><th>LATEST</th><th>CHANGE</th></tr></thead><tbody>${layerRows}</tbody></table></div>
        <div class="warning-strip mt-18">This comparison uses saved run files and saved network snapshots only. It does not refresh Telegraph, rerun the official checker or change either record.</div>
      </section>`;
    $("#rowDialog").showModal();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    if (button) { button.disabled = false; button.textContent = "Compare latest two"; }
  }
}

async function createAuditBackup(button) {
  if (button) { button.disabled = true; button.textContent = "Creating…"; }
  try {
    const result = await api("/api/audit/backup", { method: "POST", body: {} });
    toast("Verified local recovery snapshot created · " + result.backup.fileCount + " files.", "success");
    await loadHistory();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    if (button) { button.disabled = false; button.textContent = "Create verified backup"; }
  }
}

async function restoreAuditBackup(button) {
  const backupId = button?.dataset.backupId;
  if (!backupId) return;
  const accepted = window.confirm("Restore this verified local snapshot? Current damaged files will be preserved in quarantine. This does not contact Telegraph or submit anything.");
  if (!accepted) return;
  if (button) { button.disabled = true; button.textContent = "Restoring…"; }
  try {
    const result = await api("/api/audit/restore", {
      method: "POST",
      body: { backupId, confirmation: "RESTORE VERIFIED BACKUP" }
    });
    toast("Recovery restored and both event chains re-verified. Quarantine: " + result.restored.quarantineId, "success");
    await loadState();
    if (activeView === "history") await loadHistory();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    if (button) { button.disabled = false; button.textContent = "Restore latest verified backup"; }
  }
}

async function perform(action, button) {
  if (button) {
    button.disabled = true;
    button.dataset.originalText = button.textContent;
    button.textContent = "Working…";
  }
  try {
    if (action === "load-current") {
      const result = await api("/api/material/load-current", { method: "POST", body: {} });
      toast(`Loaded ${result.material.rowCount} local rows. Original files were not modified.`, "success");
      activeView = "overview";
    }
    if (action === "run-quality") {
      const result = await api("/api/quality/run", { method: "POST", body: {} });
      toast(`Official dataset gate: ${result.quality.status} (${result.quality.checkedPairs} pairs).`, result.quality.status === "PASS" ? "success" : "error");
      activeView = "quality";
    }
    if (action === "run-order-sensitivity") {
      if (button) {
        button.disabled = true;
        button.textContent = "Running 10 permutations…";
      }
      try {
        const result = await api("/api/quality/order-sensitivity", { method: "POST", body: {} });
        await loadState();
        const diagnostic = result.orderSensitivity;
        toast("Order sensitivity: " + diagnostic.passCount + "/" + diagnostic.totalRuns +
          " passed; " + diagnostic.failCount + " failed. Official exact-order result remains unchanged.",
          diagnostic.status === "ORDER_SENSITIVE" ? "warning" : "success");
      } catch (error) {
        toast(error.message, "error");
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = "Run 10 seeded permutations";
        }
      }
      return;
    }
    if (action === "run-sensitivity-matrix") {
      if (button) {
        button.disabled = true;
        button.textContent = "Running 28 checks…";
      }
      try {
        const result = await api("/api/quality/sensitivity-matrix", { method: "POST", body: {} });
        await loadState();
        const matrix = result.sensitivityMatrix;
        toast("Sensitivity matrix: " + matrix.passCount + "/" + matrix.totalRuns +
          " passed; " + matrix.failCount + " failed; " + matrix.errorCount +
          " errors. Exact-order official result remains unchanged.",
          matrix.status === "SENSITIVITY_FOUND" ? "warning" :
            matrix.status === "INCOMPLETE" ? "error" : "success");
      } catch (error) {
        toast(error.message, "error");
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = "Run 28-check matrix";
        }
      }
      return;
    }
    if (action === "refresh-network") {
      const result = await api("/api/network/refresh", { method: "POST", body: {} });
      const configured = Object.values(result.network.endpoints)
        .filter((endpoint) => endpoint.status !== "NOT_CONFIGURED");
      const okCount = configured.filter((endpoint) => endpoint.status === "OK").length;
      const complete = okCount === configured.length;
      const summary = `Telegraph refresh: ${okCount}/${configured.length} endpoints succeeded`;
      toast(complete ? summary : `${summary}. See Network state.`, complete ? "success" : "error");
      if (activeView === "overview") activeView = "network";
    }
    if (action === "run-readiness") {
      const result = await api("/api/readiness/run", { method: "POST", body: {} });
      toast(result.readiness.headline, result.readiness.status === "READY" ? "success" : "info");
      activeView = "overview";
    }
    if (action === "export-source-candidates") {
      const result = await api("/api/source-reviews/export-candidates", { method: "POST", body: {} });
      for (const url of [result.downloadUrl, result.manifestUrl]) {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = "";
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
      }
      toast(`Exported ${result.candidateRowCount} local review candidate(s). Not submission-ready.`, "success");
      activeView = "source-review";
    }
    if (action === "export-evidence") {
      const result = await api("/api/evidence/export", { method: "POST", body: {} });
      const anchor = document.createElement("a");
      anchor.href = result.downloadUrl;
      anchor.download = result.fileName;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      toast(`Evidence manifest exported · SHA-256 ${shortHash(result.sha256)}`, "success");
      activeView = "history";
    }
    if (action === "load-rows") {
      await loadMaterialRows();
      toast("Material table refreshed.", "success");
    }
    if (action === "view-network") activeView = "network";
    await loadState();
  } catch (error) {
    const details = error.payload?.issues?.length ? ` ${error.payload.issues.length} issue(s) need attention.` : "";
    toast(error.message + details, "error");
    if (error.payload?.material) {
      await loadState();
      activeView = "material";
      render();
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = button.dataset.originalText || button.textContent;
      delete button.dataset.originalText;
    }
  }
}

function openRow(rowId) {
  const row = materialRows.find((item) => String(item.rowId) === String(rowId));
  if (!row) return;
  const ledger = row.ledger || {};
  const review = appState.sourceReviews?.byRow?.[String(rowId)] || {};
  const source = review.source || {};
  const sources = review.sources || (source.url ? [source] : []);
  const candidate = review.candidate || {};
  const evidenceTrail = sources.map((item, index) =>
    '<div class="source-evidence-item"><div><strong>' + escapeHtml(item.publisher || "Publisher not recorded") + '</strong> · ' + escapeHtml(item.role || "ROLE NOT SET") + '</div>' +
    '<a href="' + escapeHtml(item.url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(item.title || item.url) + ' ↗</a>' +
    '<div class="small muted">' + escapeHtml(item.locator || "") + '</div><p class="small">' + escapeHtml(item.evidenceNote || "") + '</p></div>'
  ).join("");
  $("#dialogTitle").textContent = `Row #${row.rowId} · source verification`;
  $("#dialogContent").innerHTML = `
    <div class="grid grid-2 mb-12">
      <div><div class="panel-kicker">WORKFLOW</div><div class="small">${escapeHtml(ledger.h2_workflow || "Not mapped")}</div></div>
      <div><div class="panel-kicker">COVERAGE CLUSTER</div><div class="small">${escapeHtml(ledger.coverage_cluster || "Not mapped")}</div></div>
    </div>
    <div class="dialog-field"><label>PROMPT</label><p>${escapeHtml(row.prompt)}</p></div>
    <div class="grid grid-2">
      <div class="dialog-field"><label>ORIGINAL CHOSEN ANSWER</label><p class="answer-card">${escapeHtml(row.chosen)}</p></div>
      <div class="dialog-field"><label>ORIGINAL REJECTED ANSWER</label><p class="answer-card rejected">${escapeHtml(row.rejected)}</p></div>
    </div>
    <div class="dialog-field"><label>DECLARED SOURCE</label><p>${ledger.primary_source_url ? `<a class="source-link" href="${escapeHtml(ledger.primary_source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ledger.primary_source_url)} ↗</a>` : "Not recorded"}</p></div>
    <section class="source-evidence-trail"><div class="section-row"><div><h3>Captured source evidence</h3><p>Saving a different source URL appends it here; existing source records are preserved.</p></div></div>${evidenceTrail}</section>
    <div class="warning-strip"><span class="warning-icon">i</span><div><strong>Existing internal note is not source evidence.</strong> The ledger contains an earlier assistant summary, but no verbatim source passage or precise locator. It cannot be used to promote provenance.</div></div>
    <details class="review-notes-existing"><summary>Show existing review note</summary><p class="small muted">${escapeHtml(ledger.review_notes || "No existing note.")}</p></details>
    <form id="sourceReviewForm" class="source-review-form">
      <input type="hidden" name="rowId" value="${escapeHtml(row.rowId)}">
      <input type="hidden" name="packSha256" value="${escapeHtml(appState.material.packSha256)}">
      <div class="section-row"><div><h3>1. Capture source evidence</h3><p>Record what you actually opened and where the passage appears.</p></div>${badge(review.status || "NOT STARTED")}</div>
      <div class="form-grid">
        <label>Source URL<input name="sourceUrl" type="url" required value="${escapeHtml(source.url || ledger.primary_source_url || "")}" placeholder="https://…"></label>
        <label>Page / document title<input name="sourceTitle" required value="${escapeHtml(source.title || "")}" placeholder="Exact page title"></label>
        <label>Publisher / issuing organisation<input name="publisher" required value="${escapeHtml(source.publisher || "")}" placeholder="Publisher name"></label>
        <label>Source role<select name="sourceRole" required>
          <option value="">Choose carefully…</option>
          ${["ORIGINATING_PRIMARY","OFFICIAL_RECORD","INDEPENDENT_SECONDARY","OTHER"].map((value)=>`<option value="${value}" ${source.role===value?"selected":""}>${value.replaceAll("_"," ")}</option>`).join("")}
        </select></label>
        <label>Publication date<input name="publishedAt" type="date" value="${escapeHtml(source.publishedAt || "")}"></label>
        <label>Exact locator<input name="locator" required value="${escapeHtml(source.locator || "")}" placeholder="Section heading, paragraph, table or page"></label>
      </div>
      <label>Specific factual claim being checked<textarea name="claim" required rows="2" placeholder="One checkable claim from the chosen answer (or proposed rewrite)">${escapeHtml(review.claim || "")}</textarea></label>
      <label>Evidence note (short excerpt or faithful paraphrase)<textarea name="excerpt" rows="5" placeholder="Capture a short excerpt or concise, faithful paraphrase. Keep the exact source locator above.">${escapeHtml(source.evidenceNote || "")}</textarea></label>
      <div class="form-grid">
        <label>Evidence assessment<select name="assessment" required>
          <option value="">Choose assessment…</option>
          ${["SUPPORTS","PARTIALLY_SUPPORTS","CONTRADICTS","NOT_ESTABLISHED","CONFLICTS"].map((value)=>`<option value="${value}" ${review.assessment===value?"selected":""}>${value.replaceAll("_"," ")}</option>`).join("")}
        </select></label>
        <label>Pair decision<select name="decision" required>
          ${["HOLD","KEEP","REWRITE","REJECT"].map((value)=>`<option value="${value}" ${(review.decision||"HOLD")===value?"selected":""}>${value}</option>`).join("")}
        </select></label>
      </div>
      <div class="section-row"><div><h3>2. Re-author, if necessary</h3><p>For REWRITE, both answers must be replaced and the new chosen answer must be directly supported by the captured passage.</p></div></div>
      <label>New prompt<textarea name="candidatePrompt" rows="2" placeholder="For a fresh submission, write a genuinely new question not already in this package. Leave blank for local review only.">${escapeHtml(candidate.prompt || "")}</textarea></label>
      <label>Rewritten chosen answer<textarea name="candidateChosen" rows="4" placeholder="Required only when decision is REWRITE">${escapeHtml(candidate.chosen || "")}</textarea></label>
      <label>Rewritten rejected answer<textarea name="candidateRejected" rows="4" placeholder="Required only when decision is REWRITE">${escapeHtml(candidate.rejected || "")}</textarea></label>
      <div class="section-row"><div><h3>3. Reviewer confirmation</h3><p>This is a local human review record, separate from protocol attestation.</p></div></div>
      <label>Reviewer name<input name="reviewer" value="${escapeHtml(review.reviewer || "")}" placeholder="Person who opened and checked the source"></label>
      <label>Review notes<textarea name="reviewNotes" rows="3" placeholder="Explain exactly why the passage supports the claim and the chosen decision.">${escapeHtml(review.reviewNotes || "")}</textarea></label>
      <label class="review-confirm"><input type="checkbox" name="reviewerConfirmed" value="true" ${review.reviewerConfirmed===true?"checked":""}> I personally opened every source listed for this row, checked each passage and locator, and compared them with the claim and pair decision.</label>
      <div class="warning-strip"><span class="warning-icon">!</span><div><strong>This does not change the original package.</strong> A confirmed KEEP or REWRITE becomes a separate local candidate. The exported JSONL retains its original LLM provenance and is explicitly not submission-ready.</div></div>
      <div class="dialog-actions"><button class="button button-secondary" type="button" id="closeSourceReview">Cancel</button><button class="button button-primary" type="button" data-action="save-source-review" data-row-id="${escapeHtml(row.rowId)}">Save source review ↗</button></div>
    </form>`;
  $("#rowDialog").showModal();
  $("#closeSourceReview").addEventListener("click", () => $("#rowDialog").close());
}

async function saveSourceReview(rowId, button) {
  const form = $("#sourceReviewForm");
  if (!form) return;
  const formData = new FormData(form);
  const body = Object.fromEntries(formData.entries());
  body.rowId = String(rowId);
  body.packSha256 = appState.material.packSha256;
  body.reviewerConfirmed = formData.has("reviewerConfirmed");
  if (button) {
    button.disabled = true;
    button.textContent = "Saving…";
  }
  try {
    const result = await api("/api/source-reviews/save", { method: "POST", body });
    appState.sourceReviews = result.sourceReviews;
    toast(`Row #${rowId}: ${result.review.status.replaceAll("_"," ")}. Original package unchanged.`, "success");
    await loadState();
    if (activeView === "source-review") await loadMaterialRows();
    openRow(rowId);
  } catch (error) {
    const issues = error.payload?.issues || [];
    const detail = issues.slice(0, 2).map((issue) => issue.field + ": " + issue.message).join(" ");
    toast(error.message + (detail ? " " + detail : ""), "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Save source review ↗";
    }
  }
}

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function downloadTextFile(filename, content, contentType) {
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function prepareAnjomanHandoff(button) {
  if (button) {
    button.disabled = true;
    button.dataset.originalText = button.textContent;
    button.textContent = "Validating handoff package…";
  }
  try {
    const prepared = await api("/api/anjoman/handoff/prepare");
    if (prepared.preflight?.ok !== true || !prepared.candidateCount || typeof prepared.jsonl !== "string") {
      throw new Error("No strict-preflight-passing, reviewer-confirmed candidates are ready for local handoff.");
    }
    if (prepared.submissionReady !== false || prepared.localOnly !== true) {
      throw new Error("The handoff response did not preserve the local-only, not-submission-ready boundary.");
    }
    const verifiedHash = await sha256Hex(prepared.jsonl);
    if (verifiedHash !== prepared.candidatePackSha256) {
      throw new Error("The handoff JSONL hash does not match the server manifest. No files were exported.");
    }
    const tracking = await api("/api/submission-batches/prepare", {
      method: "POST",
      body: { candidatePackSha256: verifiedHash }
    });
    if (tracking.alreadyTracked && !tracking.downloadAllowed) {
      throw new Error("This exact candidate package is already in the submission ledger. Duplicate handoff is blocked.");
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const intentSlug = String(prepared.intentId || "intent").toLowerCase().replace(/[^a-z0-9_-]/g, "-");
    const stem = "telegraph-" + intentSlug + "-handoff-" + timestamp;
    const jsonlFilename = stem + ".jsonl";
    const manifestFilename = stem + ".manifest.json";
    const manifest = {
      schemaVersion: "telegraph-anjoman-handoff/v1",
      generatedAt: new Date().toISOString(),
      destination: "Anjoman > Dashboard > Evaluators > Contribute evaluation material",
      destinationUrl: "https://anjoman.ai/dashboard/eval",
      intentId: prepared.intentId,
      candidateCount: prepared.candidateCount,
      sourcePackSha256: prepared.sourcePackSha256,
      candidatePackSha256: prepared.candidatePackSha256,
      batchId: tracking.batch.batchId,
      baselineSnapshotId: tracking.batch.baseline?.snapshotId || null,
      protocolProvenance: prepared.protocolProvenance,
      submissionReady: prepared.submissionReady,
      localOnly: prepared.localOnly,
      unverifiedRows: prepared.unverifiedRows,
      warnings: prepared.warnings || [],
      files: { jsonl: jsonlFilename, manifest: manifestFilename },
      signingAndUpload: "NOT AUTHORIZED while submissionReady=false. Do not sign or upload. If readiness gates later pass and the user explicitly authorizes submission, Anjoman authenticated Evaluators UI only; Eval Studio remains export-only.",
      originalSourcePackageChanged: false
    };

    downloadTextFile(jsonlFilename, prepared.jsonl, "application/x-ndjson;charset=utf-8");
    downloadTextFile(manifestFilename, JSON.stringify(manifest, null, 2) + "\n", "application/json;charset=utf-8");
    lastHandoff = manifest;
    activeView = "contribution";
    await loadState();
    toast("Prepared local batch " + shortHash(tracking.batch.batchId) + " with " + prepared.candidateCount + " candidate row(s). Provenance remains " + prepared.protocolProvenance + "; submissionReady=false. No signature or upload.", "warning");
  } catch (error) {
    const message = error.payload?.issues?.map((item) => item.field + ": " + item.message).join(" ") || error.payload?.error || error.message;
    toast(message, "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = button.dataset.originalText || "Prepare local handoff";
      delete button.dataset.originalText;
    }
  }
}

async function recordSubmissionReceipt(batchId, button) {
  const form = [...document.querySelectorAll(".batch-receipt-form")]
    .find((item) => item.dataset.batchId === batchId);
  if (!form || !form.reportValidity()) return;
  const values = Object.fromEntries(new FormData(form).entries());
  values.storedCount = Number(values.storedCount);
  values.duplicateCount = Number(values.duplicateCount);
  values.refusedCount = Number(values.refusedCount);
  values.submittedAt = values.submittedAt ? new Date(values.submittedAt).toISOString() : null;
  if (button) {
    button.disabled = true;
    button.textContent = "Recording…";
  }
  try {
    await api("/api/submission-batches/" + encodeURIComponent(batchId) + "/receipt", {
      method: "POST",
      body: values
    });
    await loadState();
    toast("Receipt recorded as user-reported. Refresh the live network to corroborate its row delta.", "success");
  } catch (error) {
    const detail = error.payload?.issues?.map((issue) => issue.field + ": " + issue.message).join(" ") || "";
    toast(error.message + (detail ? " " + detail : ""), "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Record receipt";
    }
  }
}

async function cancelSubmissionBatch(batchId, button) {
  if (!window.confirm("Mark this batch as NOT SUBMITTED? This cannot be reversed.")) return;
  if (button) {
    button.disabled = true;
    button.textContent = "Updating…";
  }
  try {
    await api("/api/submission-batches/" + encodeURIComponent(batchId) + "/cancel", {
      method: "POST",
      body: { reason: "User confirmed the batch was not submitted in Anjoman." }
    });
    await loadState();
    toast("Batch marked not submitted. No protocol state was changed.", "success");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Mark not submitted";
    }
  }
}

async function importSelectedFiles(files) {
  const selected = [...files];
  const jsonFile = selected.find((file) => /\.(jsonl|ndjson|txt)$/i.test(file.name));
  const csvFile = selected.find((file) => /\.csv$/i.test(file.name));
  if (!jsonFile) {
    toast("Select a JSONL material file. A companion CSV ledger is optional.", "error");
    return;
  }
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const jsonl = decoder.decode(await jsonFile.arrayBuffer());
    const ledgerCsv = csvFile ? decoder.decode(await csvFile.arrayBuffer()) : "";
    const result = await api("/api/material/import", { method: "POST", body: { jsonl, ledgerCsv } });
    toast(`Imported ${result.material.rowCount} local rows.`, "success");
    activeView = "material";
    await loadState();
  } catch (error) {
    const issues = error.payload?.issues || [];
    const issueSummary = issues.slice(0, 3).map((issue) =>
      issue.code + (issue.row ? " (row " + issue.row + ")" : "")
    ).join(", ");
    const issueSuffix = issues.length > 3 ? " (+" + (issues.length - 3) + " more)" : "";
    toast(issueSummary ? error.message + " — " + issueSummary + issueSuffix : error.message, "error");
    if (error.payload?.material) {
      activeView = "material";
      await loadState();
    }
  }
}

document.addEventListener("click", async (event) => {
  const nav = event.target.closest("[data-view]");
  if (nav) {
    activeView = nav.dataset.view;
    render();
    if (activeView === "material" || activeView === "source-review") await loadMaterialRows();
    if (activeView === "history") await loadHistory();
    return;
  }

  const rowButton = event.target.closest("[data-row-id]");
  if (rowButton) {
    openRow(rowButton.dataset.rowId);
    return;
  }

  const actionButton = event.target.closest("[data-action]");
  if (actionButton) {
    event.preventDefault();
    const action = actionButton.dataset.action;
    if (action === "prepare-anjoman-handoff") {
      await prepareAnjomanHandoff(actionButton);
      return;
    }
    if (action === "open-history-run") {
      await openHistoryRun(actionButton.dataset.runId, actionButton);
      return;
    }
    if (action === "compare-latest-runs") {
      await compareLatestRuns(actionButton);
      return;
    }
    if (action === "create-audit-backup") {
      await createAuditBackup(actionButton);
      return;
    }
    if (action === "restore-audit-backup") {
      await restoreAuditBackup(actionButton);
      return;
    }
    if (action === "save-source-review") {
      await saveSourceReview(actionButton.dataset.rowId, actionButton);
      return;
    }
    if (action === "record-submission-receipt") {
      await recordSubmissionReceipt(actionButton.dataset.batchId, actionButton);
      return;
    }
    if (action === "cancel-submission-batch") {
      await cancelSubmissionBatch(actionButton.dataset.batchId, actionButton);
      return;
    }
    if (action === "view-network") {
      activeView = "network";
      render();
      return;
    }
    await perform(action, actionButton);
  }
});

$("#importButton").addEventListener("click", () => $("#packFile").click());
$("#packFile").addEventListener("change", async (event) => {
  if (event.target.files?.length) await importSelectedFiles(event.target.files);
  event.target.value = "";
});
$("#topRefresh").addEventListener("click", () => perform("refresh-network", $("#topRefresh")));
$("#runReadinessButton").addEventListener("click", () => perform("run-readiness", $("#runReadinessButton")));
$("#closeDialog").addEventListener("click", () => $("#rowDialog").close());
$("#rowDialog").addEventListener("click", (event) => {
  if (event.target === $("#rowDialog")) $("#rowDialog").close();
});
document.addEventListener("input", (event) => {
  if (event.target.id === "sourceReviewSearch") {
    const query = event.target.value.toLowerCase().trim();
    const filtered = materialRows.filter((row) => {
      const review = appState.sourceReviews?.byRow?.[String(row.rowId)];
      const ledger = row.ledger || {};
      return [row.rowId, row.prompt, ledger.primary_source_url, review?.status, review?.decision]
        .some((value) => String(value || "").toLowerCase().includes(query));
    });
    const body = $("#sourceReviewRowsBody");
    if (body) body.innerHTML = renderSourceReviewRows(filtered);
  }
  if (event.target.id === "materialSearch") {
    const query = event.target.value.toLowerCase().trim();
    const filtered = materialRows.filter((row) => {
      const ledger = row.ledger || {};
      return [row.rowId, row.prompt, ledger.coverage_cluster, ledger.h2_workflow, ledger.primary_source_url]
        .some((value) => String(value || "").toLowerCase().includes(query));
    });
    const body = $("#materialRowsBody");
    if (body) body.innerHTML = renderMaterialRows(filtered);
  }
});

loadState().catch((error) => {
  $("#view").innerHTML = `<div class="panel empty-panel"><div class="empty-icon">!</div><h3>Local workspace unavailable</h3><p>${escapeHtml(error.message)}</p></div>`;
  toast(error.message, "error");
});
