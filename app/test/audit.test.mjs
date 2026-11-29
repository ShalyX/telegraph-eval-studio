import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendAuditEvent, verifyAuditLog } from "../lib/audit.mjs";

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

test("audit log verifies a valid SHA-256 event chain", () => {
  const dir = mkdtempSync(join(tmpdir(), "evalstudio-audit-"));
  const file = join(dir, "events.jsonl");
  try {
    appendAuditEvent(file, "MATERIAL_IMPORTED", { rows: 60, packHash: "abc" });
    appendAuditEvent(file, "QUALITY_RUN", { status: "PASS", checkedPairs: 60 });
    const result = verifyAuditLog(file);
    assert.equal(result.ok, true);
    assert.equal(result.count, 2);
    assert.equal(typeof result.lastHash, "string");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("audit log detects a tampered event", () => {
  const dir = mkdtempSync(join(tmpdir(), "evalstudio-audit-"));
  const file = join(dir, "events.jsonl");
  try {
    appendAuditEvent(file, "MATERIAL_IMPORTED", { rows: 60 });
    const event = JSON.parse(readFileSync(file, "utf8"));
    event.payload.rows = 59;
    writeFileSync(file, JSON.stringify(event) + "\n");
    const result = verifyAuditLog(file);
    assert.equal(result.ok, false);
    assert.match(result.error, /hash mismatch/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("audit log verifies the historical Python compact-JSON event without rewriting its bytes", () => {
  const dir = mkdtempSync(join(tmpdir(), "evalstudio-audit-legacy-"));
  const file = join(dir, "events.jsonl");
  try {
    const lines = [];
    let previous = "GENESIS";
    for (let seq = 1; seq <= 648; seq += 1) {
      const base = {
        seq,
        timestamp: "2026-11-26T00:00:00.000Z",
        type: "FIXTURE_EVENT",
        payload: { index: seq },
        prevHash: previous
      };
      const hash = sha256(JSON.stringify(base));
      lines.push(JSON.stringify({ ...base, hash }));
      previous = hash;
    }

    const legacyBase = '{"seq":649,"timestamp":"2026-11-26T01:48:56Z","type":"P0_05_V19_VALIDATION_COMPLETE","payload":{"metrics":{"unique_rejected_frac":1.0,"eval_negative_leak":0.0}},"prevHash":"' + previous + '"}';
    const legacyHash = sha256(legacyBase);
    const legacyLine = legacyBase.slice(0, -1) + ',"hash":"' + legacyHash + '"}';
    writeFileSync(file, lines.concat(legacyLine).join("\n") + "\n");

    const result = verifyAuditLog(file);
    assert.equal(result.ok, true);
    assert.equal(result.count, 649);
    assert.equal(result.lastHash, legacyHash);

    const tampered = lines.concat(legacyLine.replace('"unique_rejected_frac":1.0', '"unique_rejected_frac":1'));
    writeFileSync(file, tampered.join("\n") + "\n");
    const rejected = verifyAuditLog(file);
    assert.equal(rejected.ok, false);
    assert.match(rejected.error, /hash mismatch/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
