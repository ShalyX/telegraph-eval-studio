#!/usr/bin/env python3
"""Run the official adapter-kit data checker on deterministic row-order permutations.

This is an E1 robustness diagnostic only. It never changes the source package and
never replaces the exact-order official dataset-gate result.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import random
import subprocess
import sys
import tempfile
from pathlib import Path

SEEDS = [11, 42, 99, 2026, 8675309, 123, 456, 789, 2024, 31415]


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def main() -> int:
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
    lines = [line for line in raw.decode("utf-8").splitlines() if line.strip()]
    rows = [json.loads(line) for line in lines]
    if len(rows) != args.expected_rows:
        raise SystemExit(
            f"Input row count changed before diagnostic: expected {args.expected_rows}, got {len(rows)}"
        )

    results = []
    with tempfile.TemporaryDirectory(prefix="telegraph-eval-order-") as temporary:
        temp_dir = Path(temporary)
        for seed in SEEDS:
            shuffled = list(rows)
            random.Random(seed).shuffle(shuffled)
            text = "".join(
                json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n"
                for row in shuffled
            )
            payload = text.encode("utf-8")
            temp_path = temp_dir / f"permutation-{seed}.jsonl"
            temp_path.write_bytes(payload)
            result = {
                "seed": seed,
                "inputSha256": sha256(payload),
                "exitCode": None,
                "timedOut": False,
                "stdout": "",
                "stderr": "",
                "error": None,
            }
            command = [
                sys.executable,
                "-u",
                "-m",
                "float_runtime.train_adapter",
                "--intent",
                args.intent,
                "--data",
                str(temp_path),
                "--check-data",
            ]
            try:
                completed = subprocess.run(
                    command,
                    cwd=args.adapter_kit,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=args.timeout,
                    check=False,
                )
                result["exitCode"] = completed.returncode
                result["stdout"] = completed.stdout
                result["stderr"] = completed.stderr
            except subprocess.TimeoutExpired as error:
                result["timedOut"] = True
                result["stdout"] = (
                    error.stdout.decode("utf-8", "replace")
                    if isinstance(error.stdout, bytes)
                    else error.stdout or ""
                )
                result["stderr"] = (
                    error.stderr.decode("utf-8", "replace")
                    if isinstance(error.stderr, bytes)
                    else error.stderr or ""
                )
                result["error"] = f"Official checker timed out after {args.timeout} seconds."
            except Exception as error:
                result["error"] = f"{type(error).__name__}: {error}"
            results.append(result)

    output = {
        "schemaVersion": 1,
        "algorithm": "python.random.Random(seed).shuffle",
        "inputSha256": source_hash,
        "inputRows": len(rows),
        "seeds": SEEDS,
        "results": results,
        "sourceFileModified": False,
    }
    json.dump(output, sys.stdout, ensure_ascii=False, separators=(",", ":"))
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
