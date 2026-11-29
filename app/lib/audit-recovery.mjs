import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync,
  renameSync, rmSync, statSync, writeFileSync
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { appendAuditEvent, verifyAuditLog } from "./audit.mjs";

const BASE_FILES = [
  "events.jsonl",
  "source-review-events.jsonl",
  "state.json",
  "config.json",
  "material/material.jsonl",
  "material/review-ledger.csv"
];
const SNAPSHOT_DIRS = ["network", "runs", "exports"];
const BACKUP_ID = /^backup_[0-9a-f-]{36}$/i;
const ALLOWED_ROOTS = new Set(["events.jsonl", "source-review-events.jsonl", "state.json", "config.json", "material", "network", "runs", "exports"]);

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function safeRelative(value) {
  if (typeof value !== "string" || !value || value.includes("\\") || value.startsWith("/") || value.includes("\0")) return false;
  const parts = value.split("/");
  return parts.every((part) => part && part !== "." && part !== "..") && ALLOWED_ROOTS.has(parts[0]);
}

function walkFiles(root, relativePath, output) {
  const absolute = join(root, ...relativePath.split("/"));
  if (!existsSync(absolute)) return;
  const info = statSync(absolute);
  if (info.isFile()) {
    output.add(relativePath);
    return;
  }
  if (!info.isDirectory()) return;
  for (const entry of readdirSync(absolute, { withFileTypes: true })) {
    if (entry.isFile()) output.add(relativePath + "/" + entry.name);
    else if (entry.isDirectory()) walkFiles(root, relativePath + "/" + entry.name, output);
  }
}

function collectFiles(localDir) {
  const files = new Set();
  for (const relativePath of BASE_FILES) {
    if (existsSync(join(localDir, ...relativePath.split("/")))) files.add(relativePath);
  }
  for (const relativePath of SNAPSHOT_DIRS) walkFiles(localDir, relativePath, files);
  return [...files].sort();
}

function readManifest(backupRoot, backupId) {
  if (!BACKUP_ID.test(String(backupId || ""))) {
    return { ok: false, error: "Backup identifier is invalid." };
  }
  const directory = join(backupRoot, backupId);
  const manifestPath = join(directory, "manifest.json");
  if (!existsSync(manifestPath)) return { ok: false, error: "Backup manifest was not found." };
  try {
    const bytes = readFileSync(manifestPath);
    const manifest = JSON.parse(bytes.toString("utf8"));
    if (manifest.schemaVersion !== 1 || manifest.backupId !== backupId || manifest.localOnly !== true || !Array.isArray(manifest.files)) {
      return { ok: false, error: "Backup manifest schema or identity is invalid." };
    }
    const seen = new Set();
    for (const record of manifest.files) {
      if (!record || !safeRelative(record.path) || seen.has(record.path) ||
          !Number.isInteger(record.bytes) || record.bytes < 0 ||
          !/^[a-f0-9]{64}$/i.test(String(record.sha256 || ""))) {
        return { ok: false, error: "Backup manifest contains an invalid file record." };
      }
      seen.add(record.path);
    }
    return {
      ok: true,
      directory,
      manifest,
      manifestSha256: digest(bytes)
    };
  } catch (error) {
    return { ok: false, error: "Backup manifest cannot be read: " + error.message };
  }
}

export function verifyAuditBackup({ backupRoot, backupId }) {
  const loaded = readManifest(backupRoot, backupId);
  if (!loaded.ok) return loaded;
  const { directory, manifest, manifestSha256 } = loaded;
  let totalBytes = 0;
  for (const record of manifest.files) {
    const filePath = join(directory, "files", ...record.path.split("/"));
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      return { ok: false, backupId, error: "Backup file is missing: " + record.path };
    }
    const bytes = readFileSync(filePath);
    if (bytes.length !== record.bytes || digest(bytes) !== record.sha256) {
      return { ok: false, backupId, error: "Backup file hash mismatch: " + record.path };
    }
    totalBytes += bytes.length;
  }
  const mainPath = join(directory, "files", "events.jsonl");
  const sourcePath = join(directory, "files", "source-review-events.jsonl");
  const mainAudit = verifyAuditLog(mainPath);
  const sourceReviewAudit = verifyAuditLog(sourcePath);
  if (!mainAudit.ok || !sourceReviewAudit.ok) {
    return {
      ok: false, backupId,
      error: "Backup event-chain verification failed.",
      mainAudit, sourceReviewAudit
    };
  }
  if (manifest.audit?.main?.count !== mainAudit.count ||
      manifest.audit?.sourceReview?.count !== sourceReviewAudit.count) {
    return { ok: false, backupId, error: "Backup audit counts do not match the manifest.", mainAudit, sourceReviewAudit };
  }
  return {
    ok: true, backupId, directory, createdAt: manifest.createdAt,
    fileCount: manifest.files.length, totalBytes, manifestSha256,
    mainAudit, sourceReviewAudit, manifest
  };
}

export function listAuditBackups({ backupRoot, limit = 10 }) {
  if (!existsSync(backupRoot)) return [];
  return readdirSync(backupRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && BACKUP_ID.test(entry.name))
    .map((entry) => {
      const result = verifyAuditBackup({ backupRoot, backupId: entry.name });
      return result.ok
        ? {
            backupId: result.backupId, createdAt: result.createdAt,
            verified: true, fileCount: result.fileCount, totalBytes: result.totalBytes,
            manifestSha256: result.manifestSha256,
            mainAuditCount: result.mainAudit.count,
            sourceReviewAuditCount: result.sourceReviewAudit.count
          }
        : { backupId: entry.name, verified: false, error: result.error || "Backup verification failed." };
    })
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
    .slice(0, limit);
}

export function inspectAuditRecovery({ localDir, backupRoot }) {
  return {
    current: {
      mainAudit: verifyAuditLog(join(localDir, "events.jsonl")),
      sourceReviewAudit: verifyAuditLog(join(localDir, "source-review-events.jsonl"))
    },
    backups: listAuditBackups({ backupRoot })
  };
}

export function createAuditBackup({ localDir, backupRoot }) {
  const mainAudit = verifyAuditLog(join(localDir, "events.jsonl"));
  const sourceReviewAudit = verifyAuditLog(join(localDir, "source-review-events.jsonl"));
  if (!mainAudit.ok || !sourceReviewAudit.ok) {
    throw new Error("Cannot create a recovery snapshot while either event chain is invalid.");
  }

  const backupId = "backup_" + randomUUID();
  const directory = join(backupRoot, backupId);
  mkdirSync(directory, { recursive: true });
  const filesDirectory = join(directory, "files");
  mkdirSync(filesDirectory, { recursive: true });
  const files = [];

  for (const relativePath of collectFiles(localDir)) {
    const sourcePath = join(localDir, ...relativePath.split("/"));
    const backupPath = join(filesDirectory, ...relativePath.split("/"));
    mkdirSync(dirname(backupPath), { recursive: true });
    copyFileSync(sourcePath, backupPath);
    const bytes = readFileSync(backupPath);
    files.push({ path: relativePath, bytes: bytes.length, sha256: digest(bytes) });
  }

  const manifest = {
    schemaVersion: 1,
    backupId,
    createdAt: new Date().toISOString(),
    localOnly: true,
    purpose: "Verified local recovery snapshot for Telegraph Eval Studio audit, source-review, material, network and run history.",
    files,
    audit: {
      main: { count: mainAudit.count, lastHash: mainAudit.lastHash },
      sourceReview: { count: sourceReviewAudit.count, lastHash: sourceReviewAudit.lastHash }
    }
  };
  const manifestPath = join(directory, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  const verification = verifyAuditBackup({ backupRoot, backupId });
  if (!verification.ok) {
    rmSync(directory, { recursive: true, force: true });
    throw new Error("New recovery snapshot failed verification: " + verification.error);
  }
  return {
    backupId, createdAt: verification.createdAt,
    fileCount: verification.fileCount, totalBytes: verification.totalBytes,
    manifestSha256: verification.manifestSha256,
    mainAuditCount: verification.mainAudit.count,
    sourceReviewAuditCount: verification.sourceReviewAudit.count,
    verified: true, localOnly: true
  };
}

export function restoreAuditBackup({ localDir, backupRoot, backupId, confirmation }) {
  if (confirmation !== "RESTORE VERIFIED BACKUP") {
    throw new Error("Explicit restore confirmation is required.");
  }
  const currentMain = verifyAuditLog(join(localDir, "events.jsonl"));
  const currentSource = verifyAuditLog(join(localDir, "source-review-events.jsonl"));
  if (currentMain.ok && currentSource.ok) {
    throw new Error("Restore refused: both current audit chains are valid.");
  }
  const backup = verifyAuditBackup({ backupRoot, backupId });
  if (!backup.ok) throw new Error("Restore refused: " + backup.error);

  const quarantineId = "quarantine_" + new Date().toISOString().replace(/[:.]/g, "-") + "_" + randomUUID();
  const quarantineDir = join(localDir, "quarantine", quarantineId);
  mkdirSync(quarantineDir, { recursive: true });
  const staged = [];

  for (const record of backup.manifest.files) {
    const sourcePath = join(backup.directory, "files", ...record.path.split("/"));
    const targetPath = join(localDir, ...record.path.split("/"));
    if (existsSync(targetPath)) {
      const quarantinePath = join(quarantineDir, ...record.path.split("/"));
      mkdirSync(dirname(quarantinePath), { recursive: true });
      copyFileSync(targetPath, quarantinePath);
    }
    const stagePath = targetPath + "." + randomUUID() + ".restore";
    mkdirSync(dirname(stagePath), { recursive: true });
    copyFileSync(sourcePath, stagePath);
    staged.push({ targetPath, stagePath, record });
  }

  const quarantineManifest = {
    schemaVersion: 1,
    quarantineId,
    createdAt: new Date().toISOString(),
    reason: "Files present before an explicitly requested audit recovery restore.",
    previousIntegrity: { mainAudit: currentMain, sourceReviewAudit: currentSource },
    restoredBackupId: backupId
  };
  writeFileSync(join(quarantineDir, "manifest.json"), JSON.stringify(quarantineManifest, null, 2) + "\n", "utf8");

  try {
    for (const item of staged) renameSync(item.stagePath, item.targetPath);
  } catch (error) {
    for (const item of staged) {
      if (existsSync(item.stagePath)) rmSync(item.stagePath, { force: true });
    }
    throw new Error("Restore could not replace all staged files: " + error.message);
  }

  const restoredMain = verifyAuditLog(join(localDir, "events.jsonl"));
  const restoredSource = verifyAuditLog(join(localDir, "source-review-events.jsonl"));
  if (!restoredMain.ok || !restoredSource.ok) {
    throw new Error("Restored files failed event-chain verification; preserve quarantine for manual recovery.");
  }

  const payload = {
    backupId,
    backupManifestSha256: backup.manifestSha256,
    quarantineId,
    restoredAt: new Date().toISOString(),
    restoredMainCount: restoredMain.count,
    restoredSourceReviewCount: restoredSource.count
  };
  appendAuditEvent(join(localDir, "events.jsonl"), "AUDIT_RECOVERY_RESTORED", payload);
  appendAuditEvent(join(localDir, "source-review-events.jsonl"), "SOURCE_REVIEW_RECOVERY_RESTORED", payload);

  const finalMain = verifyAuditLog(join(localDir, "events.jsonl"));
  const finalSource = verifyAuditLog(join(localDir, "source-review-events.jsonl"));
  if (!finalMain.ok || !finalSource.ok) throw new Error("Recovery event append failed integrity verification.");

  return {
    backupId, quarantineId, restored: true,
    mainAudit: finalMain, sourceReviewAudit: finalSource,
    backupManifestSha256: backup.manifestSha256
  };
}
