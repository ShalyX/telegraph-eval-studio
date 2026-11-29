import test from "node:test";
import assert from "node:assert/strict";
import { summarizeH2Coverage, H2_EXPLICIT_WORKFLOWS, H2_MISSION_ROUTES } from "../lib/core.mjs";

const company = "Current web search: company supply-chain mentions";
const industry = "Current web search: industry-level supply-chain context";
const ranking = "Current result ranking: source authority, freshness and relevance";

const row = (row_id, h2_workflow) => ({ row_id: String(row_id), h2_workflow });

test("H2 coverage preserves two explicit WEB_SEARCH workflows, three unnamed app ideas and two missions", () => {
  const result = summarizeH2Coverage([]);
  assert.equal(H2_EXPLICIT_WORKFLOWS.length, 2);
  assert.equal(H2_MISSION_ROUTES.length, 6);
  assert.equal(result.explicitWorkflowCount, 2);
  assert.equal(result.appIdeaCount, 3);
  assert.equal(result.appIdeasIndividuallyNamed, false);
  assert.equal(result.missionCount, 2);
  assert.equal(result.missionRouteExampleCount, 6);
  assert.deepEqual(result.workflows.map((workflow) => workflow.id), [
    "current-ranked-web-results",
    "current-company-supply-chain-mentions"
  ]);
});

test("direct, partial and unmapped cases are distinguished with stable case IDs", () => {
  const result = summarizeH2Coverage([
    row(1, company),
    row(21, company),
    row(28, industry),
    row(51, ranking),
    row(99, "Unrecognized workflow")
  ]);
  assert.deepEqual(result.mappingStatusCounts, { covered: 2, partial: 2, uncovered: 1 });
  assert.equal(result.rowMappings[0].caseId, "WEB_SEARCH_GENERAL-ROW-01");
  assert.equal(result.rowMappings[0].status, "COVERED");
  assert.equal(result.rowMappings[1].status, "PARTIAL");
  assert.equal(result.rowMappings[1].classification, "COMPANY_R_AND_D_CONTEXT");
  assert.equal(result.rowMappings[2].classification, "SUPPORTING_INDUSTRY_CONTEXT");
  assert.equal(result.rowMappings[3].classification, "DIRECT_RESULT_RANKING");
  assert.equal(result.rowMappings[4].workflowId, null);
  assert.equal(result.rowMappings[4].status, "UNCOVERED");
  assert.deepEqual(result.unmappedCaseIds, ["WEB_SEARCH_GENERAL-ROW-99"]);
});

test("company R&D and industry-context rows are not overstated as direct company mentions", () => {
  const rows = [
    ...[21, 22, 23, 24].map((id) => row(id, company)),
    ...[28, 29, 47, 48].map((id) => row(id, industry)),
    row(25, company),
    row(26, company),
    row(27, company)
  ];
  const result = summarizeH2Coverage(rows);
  const workflow = result.workflows.find((item) => item.id === "current-company-supply-chain-mentions");
  assert.equal(workflow.directCount, 3);
  assert.equal(workflow.partialCount, 8);
  assert.equal(workflow.uncoveredCount, 0);
  assert.equal(workflow.status, "COVERED");
  assert.deepEqual(workflow.partialCaseIds, [
    "WEB_SEARCH_GENERAL-ROW-21",
    "WEB_SEARCH_GENERAL-ROW-22",
    "WEB_SEARCH_GENERAL-ROW-23",
    "WEB_SEARCH_GENERAL-ROW-24",
    "WEB_SEARCH_GENERAL-ROW-28",
    "WEB_SEARCH_GENERAL-ROW-29",
    "WEB_SEARCH_GENERAL-ROW-47",
    "WEB_SEARCH_GENERAL-ROW-48"
  ]);
});

test("workflow status distinguishes partial-only and uncovered needs", () => {
  const result = summarizeH2Coverage([
    row(21, company),
    row(28, industry)
  ]);
  const rankingWorkflow = result.workflows.find((item) => item.id === "current-ranked-web-results");
  const companyWorkflow = result.workflows.find((item) => item.id === "current-company-supply-chain-mentions");
  assert.equal(companyWorkflow.status, "PARTIAL");
  assert.equal(companyWorkflow.directCount, 0);
  assert.equal(companyWorkflow.partialCount, 2);
  assert.equal(rankingWorkflow.status, "UNCOVERED");
  assert.equal(rankingWorkflow.uncoveredCount, 0);
});

test("mission route coverage is partial only where WEB_SEARCH is a required family", () => {
  const result = summarizeH2Coverage([
    row(1, company),
    row(51, ranking)
  ]);
  assert.deepEqual(result.missionRoutes.map((route) => route.status), [
    "PARTIAL", "PARTIAL", "PARTIAL", "PARTIAL", "UNCOVERED", "UNCOVERED"
  ]);
  const research = result.missionRoutes[0];
  assert.equal(research.webSearchCaseCount, 2);
  assert.deepEqual(research.missingFamilies, ["FACT_CHECK", "REGULATORY_FILING_MONITOR", "MACRO_ECONOMIC_INDICATOR"]);
  const skill = result.missionRoutes[4];
  assert.equal(skill.webSearchCaseCount, 0);
  assert.deepEqual(skill.missingFamilies, ["CONTENT_EXTRACTION", "TASK_EXECUTION_QUALITY"]);
  assert.match(skill.reason, /does not use the WEB_SEARCH family/);
});

test("an empty package reports both explicit workflow needs as uncovered", () => {
  const result = summarizeH2Coverage([]);
  assert.deepEqual(result.workflows.map((workflow) => workflow.status), ["UNCOVERED", "UNCOVERED"]);
  assert.deepEqual(result.mappingStatusCounts, { covered: 0, partial: 0, uncovered: 0 });
  assert.equal(result.unmappedCaseIds.length, 0);
});
