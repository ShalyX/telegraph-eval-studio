import { appendFileSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalEvent(event) {
  return JSON.stringify({
    seq: event.seq,
    timestamp: event.timestamp,
    type: event.type,
    payload: event.payload,
    prevHash: event.prevHash
  });
}

function matchesRawCompactEvent(rawLine, event) {
  // Preserve the original JSON number tokens when verifying cross-language
  // event writers. JSON.parse + JSON.stringify in JavaScript normalizes some
  // representations (for example 1.0 to 1), even though the original bytes
  // are what the writer hashed. The raw fallback is accepted only when the
  // top-level event fields are in the exact append-only order and the hash
  // field is the final property.
  const expectedKeys = ["seq", "timestamp", "type", "payload", "prevHash", "hash"];
  if (JSON.stringify(Object.keys(event)) !== JSON.stringify(expectedKeys)) return false;
  if (typeof event.hash !== "string" || !/^[a-f0-9]{64}$/i.test(event.hash)) return false;
  const hashField = ',"hash":' + JSON.stringify(event.hash);
  if (!rawLine.endsWith(hashField + "}")) return false;
  const canonical = rawLine.slice(0, rawLine.length - hashField.length - 1) + "}";
  return digest(canonical) === event.hash;
}

export function readAuditEvents(filePath) {
  if (!existsSync(filePath)) return [];
  const text = readFileSync(filePath, "utf8");
  return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

export function verifyAuditLog(filePath) {
  let rawLines;
  let events;
  try {
    if (!existsSync(filePath)) return { ok: true, count: 0, lastHash: "GENESIS", error: null };
    rawLines = readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
    events = rawLines.map((line) => JSON.parse(line));
  } catch (error) {
    return { ok: false, count: 0, lastHash: null, error: "Audit log cannot be parsed: " + error.message };
  }

  let previous = "GENESIS";
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event.seq !== index + 1 || event.prevHash !== previous) {
      return { ok: false, count: events.length, lastHash: previous, error: "Chain link mismatch at event " + (index + 1) + "." };
    }
    const expected = digest(canonicalEvent(event));
    if (event.hash !== expected && !matchesRawCompactEvent(rawLines[index], event)) {
      return { ok: false, count: events.length, lastHash: previous, error: "Event hash mismatch at event " + (index + 1) + "." };
    }
    previous = event.hash;
  }
  return { ok: true, count: events.length, lastHash: previous, error: null };
}

export function appendAuditEvent(filePath, type, payload = {}) {
  mkdirSync(dirname(filePath), { recursive: true });
  const verification = verifyAuditLog(filePath);
  if (!verification.ok) throw new Error("Audit chain integrity failed; refusing to append.");
  const seq = verification.count + 1;
  const base = {
    seq,
    timestamp: new Date().toISOString(),
    type,
    payload,
    prevHash: verification.lastHash ?? "GENESIS"
  };
  const event = { ...base, hash: digest(canonicalEvent(base)) };
  appendFileSync(filePath, JSON.stringify(event) + "\n", { encoding: "utf8", flag: "a" });
  return event;
}
