#!/usr/bin/env python3
"""Exploratory sample-size and split-configuration matrix for Telegraph Eval Studio.

Runs the unchanged official adapter-kit --check-data gate against deterministic
temporary subsets of the exact local package. Never edits source data or thresholds.
These results are sensitivity evidence, not official submission verdicts.
"""
from __future__ import annotations

import hashlib
import json
import random
import subprocess
import sys
import tempfile
from pathlib import Path

SAMPLE_SIZES = (50, 55, 60)
SAMPLE_SEEDS = (11, 42, 99)
SPLIT_CONFIGS = (
    {"evalSplit": 0.10, "splitSeed": 42},
    {"evalSplit": 0.15, "splitSeed": 42},
    {"evalSplit": 0.20, "splitSeed": 42},
    {"evalSplit": 0.15, "splitSeed": 123},
)


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def run_checker(path: Path, adapter_kit: str, intent: str, split: dict, timeout: int) -> dict:
    command = [
        sys.executable, "-u", "-m", "float_runtime.train_adapter",
        "--intent", intent, "--data", str(path), "--check-data",
        "--eval-split", str(split["evalSplit"]), "--seed", str(split["splitSeed"]),
    ]
    result = {
        "exitCode": None, "timedOut": False, "stdout": "", "stderr": "",
        "error": None, "command": command,
    }
    try:
        completed = subprocess.run(
            command, cwd=adapter_kit, capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=timeout, check=False,
        )
        result["exitCode"] = completed.returncode
        result["stdout"] = completed.stdout
        result["stderr"] = completed.stderr
    except subprocess.TimeoutExpired as error:
        result["timedOut"] = True
        result["stdout"] = error.stdout.decode("utf-8", "replace") if isinstance(error.stdout, bytes) else (error.stdout or "")
        result["stderr"] = error.stderr.decode("utf-8", "replace") if isinstance(error.stderr, bytes) else (error.stderr or "")
        result["error"] = f"Official checker timed out after {timeout} seconds."
    except Exception as error:
        result["error"] = f"{type(error).__name__}: {error}"
    return result


def main() -> int:
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", required=True)
    parser.add_argument("--intent", required=True)
    parser.add_argument("--adapter-kit", required=True)
    parser.add_argument("--expected-rows", type=int, required=True)
    parser.add_argument("--timeout", type=int, default=60)
    args = parser.parse_args()

    source_path = Path(args.data)
    raw = source_path.read_bytes()
    source_hash = sha256(raw)
    rows = [json.loads(line) for line in raw.decode("utf-8").splitlines() if line.strip()]
    if len(rows) != args.expected_rows:
        raise SystemExit(f"Input row count changed: expected {args.expected_rows}, got {len(rows)}")

    results = []
    with tempfile.TemporaryDirectory(prefix="telegraph-eval-matrix-") as temporary:
        temp_dir = Path(temporary)
        for size in SAMPLE_SIZES:
            if size > len(rows):
                continue
            sample_seeds = (None,) if size == len(rows) else SAMPLE_SEEDS
            for sample_seed in sample_seeds:
                if sample_seed is None:
                    selected = list(range(len(rows)))
                else:
                    selected = sorted(random.Random(sample_seed).sample(range(len(rows)), size))
                sample_rows = [rows[index] for index in selected]
                sample_text = "".join(
                    json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n"
                    for row in sample_rows
                )
                sample_bytes = sample_text.encode("utf-8")
                sample_hash = sha256(sample_bytes)
                for split in SPLIT_CONFIGS:
                    label = f"n{size}-sample{sample_seed if sample_seed is not None else 'full'}-eval{split['evalSplit']}-seed{split['splitSeed']}"
                    sample_path = temp_dir / f"{label}.jsonl"
                    sample_path.write_bytes(sample_bytes)
                    run = run_checker(sample_path, args.adapter_kit, args.intent, split, args.timeout)
                    results.append({
                        "caseId": label,
                        "sampleSize": size,
                        "sampleSeed": sample_seed,
                        "sampleSha256": sample_hash,
                        "evalSplit": split["evalSplit"],
                        "splitSeed": split["splitSeed"],
                        "checkedPairsExpected": size,
                        **run,
                    })

    source_after = sha256(source_path.read_bytes())
    output = {
        "schemaVersion": 1,
        "diagnostic": "SAMPLE_SIZE_AND_SPLIT_SENSITIVITY",
        "algorithm": "deterministic random sample without replacement; selected source order preserved",
        "sourceInputSha256": source_hash,
        "sourceInputRows": len(rows),
        "sourceFileModified": source_after != source_hash,
        "thresholdsChanged": False,
        "sampleSizes": list(SAMPLE_SIZES),
        "sampleSeeds": list(SAMPLE_SEEDS),
        "splitConfigs": list(SPLIT_CONFIGS),
        "totalRuns": len(results),
        "results": results,
    }
    json.dump(output, sys.stdout, ensure_ascii=False, separators=(",", ":"))
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
