import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const client = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/styles.css", import.meta.url), "utf8");
const server = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");

test("reviewer edition keeps synthetic material separate from the original contribution", () => {
  assert.match(server, /reviewer-synthetic\.jsonl/);
  assert.match(server, /reviewer-synthetic\.csv/);
  assert.match(html, /REVIEWER EDITION/);
  assert.match(client, /HISTORICAL CONTRIBUTION/);
});

test("reviewer edition disables signing, submission and candidate export server-side", () => {
  assert.match(server, /Reviewer edition: external contribution handoff and candidate export disabled/);
  assert.match(server, /submitter: ""/);
  assert.match(client, /submissionReady=false/);
  assert.doesNotMatch(client, /window\.ethereum|eth_requestAccounts|personal_sign|signAndSubmit/);
});

test("import failures expose concise row-level validation codes", () => {
  assert.match(client, /issueSummary/);
  assert.match(client, /issue\.code/);
  assert.match(client, /issue\.row/);
  assert.match(client, /if \(!response\.ok && !\(payload\.quality && typeof payload\.quality === "object"\)\)/);
});

test("narrow phone quick-state wraps into two visible columns", () => {
  assert.match(css, /\.quick-state \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.quick-state-divider \{ display: none; \}/);
});

test("public reviewer reports the synthetic fixture's actual unreviewed state", () => {
  assert.match(client, /No approvals recorded/);
  assert.match(client, /Content review is not recorded/);
  assert.match(client, /NOT REVIEWED/);
  assert.doesNotMatch(client, /current 60 rows are marked USER APPROVED/i);
});

test("material inventory distinguishes loading, empty filters and failed row fetches", () => {
  assert.match(client, /Loading material rows/);
  assert.match(client, /No rows match this filter/);
  assert.match(client, /Material rows could not be loaded/);
  assert.match(client, /materialRowsLoaded = true/);
});
