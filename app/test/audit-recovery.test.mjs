import test from "node:test";
import assert from "node:assert/strict";
import {
  appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createAuditBackup, inspectAuditRecovery, restoreAuditBackup, verifyAuditBackup
} from "../lib/audit-recovery.mjs";
import { appendAuditEvent, verifyAuditLog } from "../lib/audit.mjs";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "telegraph-audit-recovery-"));
  const localDir = join(root, "local");
  const backupRoot = join(localDir, "audit-backups");
  mkdirSync(join(localDir, "material"), { recursive: true });
  mkdirSync(join(localDir, "network"), { recursive: true });
  mkdirSync(join(localDir, "runs"), { recursive: true });
  mkdirSync(join(localDir, "exports"), { recursive: true });
  writeFileSync(join(localDir, "state.json"), JSON.stringify({ runs: [{ runId: "run-1" }] }) + "\n");
  writeFileSync(join(localDir, "config.json"), JSON.stringify({ environment: "test" }) + "\n");
  writeFileSync(join(localDir, "material", "material.jsonl"), '{"rowId":1}\n');
  writeFileSync(join(localDir, "material", "review-ledger.csv"), "row_id,reviewer\n1,User\n");
  writeFileSync(join(localDir, "network", "snapshot-1.json"), '{"snapshotId":"snapshot-1"}\n');
  writeFileSync(join(localDir, "runs", "run-1.json"), '{"runId":"run-1","status":"NOT READY"}\n');
  writeFileSync(join(localDir, "exports", "candidate.jsonl"), '{"rowId":1}\n');
  appendAuditEvent(join(localDir, "events.jsonl"), "MATERIAL_IMPORTED", { rows: 1 });
  appendAuditEvent(join(localDir, "source-review-events.jsonl"), "SOURCE_REVIEW_SAVED", { record: { rowId: "1" } });
  return { root, localDir, backupRoot };
}

test("verified recovery snapshot covers event chains, material, state, network and readiness runs", () => {
  const f = fixture();
  const backup = createAuditBackup(f);
  assert.equal(backup.verified, true);
  assert.equal(backup.localOnly, true);
  assert.ok(backup.fileCount >= 9, 'backup fileCount=' + backup.fileCount);
  const verified = verifyAuditBackup({ backupRoot: f.backupRoot, backupId: backup.backupId });
  assert.equal(verified.ok, true);
  assert.equal(verified.mainAudit.count, 1);
  assert.equal(verified.sourceReviewAudit.count, 1);
  assert.ok(verified.manifest.files.some((item) => item.path === "runs/run-1.json"));
  assert.ok(verified.manifest.files.some((item) => item.path === "network/snapshot-1.json"));
  assert.ok(verified.manifest.files.some((item) => item.path === "config.json"));
  assert.ok(verified.manifest.files.some((item) => item.path === "exports/candidate.jsonl"));
});

test("crash-injected partial JSONL writes fail closed and restore from a verified snapshot", () => {
  const f = fixture();
  const backup = createAuditBackup(f);
  const mainPath = join(f.localDir, "events.jsonl");
  const sourcePath = join(f.localDir, "source-review-events.jsonl");
  const statePath = join(f.localDir, "state.json");
  const configPath = join(f.localDir, "config.json");
  const exportPath = join(f.localDir, "exports", "candidate.jsonl");

  writeFileSync(statePath, '{"runs":[{"runId":"corrupt-newer-state"}]}\n');
  writeFileSync(configPath, '{"environment":"corrupt"}\n');
  writeFileSync(exportPath, '{"rowId":999}\n');
  appendFileSync(mainPath, '{"seq":2,"type":"CRASH_PARTIAL"');
  appendFileSync(sourcePath, '{"seq":2,"type":"CRASH_PARTIAL"');

  assert.equal(verifyAuditLog(mainPath).ok, false);
  assert.equal(verifyAuditLog(sourcePath).ok, false);
  const status = inspectAuditRecovery(f);
  assert.equal(status.current.mainAudit.ok, false);
  assert.equal(status.current.sourceReviewAudit.ok, false);

  const restored = restoreAuditBackup({
    ...f, backupId: backup.backupId, confirmation: "RESTORE VERIFIED BACKUP"
  });
  assert.equal(restored.restored, true);
  assert.equal(verifyAuditLog(mainPath).ok, true);
  assert.equal(verifyAuditLog(sourcePath).ok, true);
  assert.equal(verifyAuditLog(mainPath).count, 2);
  assert.equal(verifyAuditLog(sourcePath).count, 2);
  assert.match(readFileSync(statePath, "utf8"), /run-1/);
  assert.doesNotMatch(readFileSync(statePath, "utf8"), /corrupt-newer-state/);
  assert.match(readFileSync(configPath, "utf8"), /"environment":"test"/);
  assert.match(readFileSync(exportPath, "utf8"), /"rowId":1/);
  assert.ok(existsSync(join(f.localDir, "quarantine", restored.quarantineId, "events.jsonl")));
  assert.match(readFileSync(join(f.localDir, "quarantine", restored.quarantineId, "events.jsonl"), "utf8"), /CRASH_PARTIAL/);
});

test("restore refuses a valid current chain and requires explicit confirmation", () => {
  const f = fixture();
  const backup = createAuditBackup(f);
  assert.throws(
    () => restoreAuditBackup({ ...f, backupId: backup.backupId, confirmation: "yes" }),
    /Explicit restore confirmation/
  );
  assert.throws(
    () => restoreAuditBackup({ ...f, backupId: backup.backupId, confirmation: "RESTORE VERIFIED BACKUP" }),
    /both current audit chains are valid/
  );
});

test("tampered backup files are rejected and cannot be restored", () => {
  const f = fixture();
  const backup = createAuditBackup(f);
  const backupFile = join(f.backupRoot, backup.backupId, "files", "state.json");
  writeFileSync(backupFile, '{"tampered":true}\n');
  const verified = verifyAuditBackup({ backupRoot: f.backupRoot, backupId: backup.backupId });
  assert.equal(verified.ok, false);
  assert.match(verified.error, /hash mismatch/);
  appendFileSync(join(f.localDir, "events.jsonl"), '{"partial"');
  assert.throws(
    () => restoreAuditBackup({ ...f, backupId: backup.backupId, confirmation: "RESTORE VERIFIED BACKUP" }),
    /hash mismatch/
  );
});

test("backup creation is blocked when either live chain is corrupt", () => {
  const f = fixture();
  appendFileSync(join(f.localDir, "source-review-events.jsonl"), '{"partial"');
  assert.throws(() => createAuditBackup(f), /either event chain is invalid/);
});
