from __future__ import annotations

import argparse
import json
import os
import re
import tempfile
from pathlib import Path


PLAN_ID_PATTERN = re.compile(r"^[a-f0-9]{20}$")


def atomic_store_plan(source: Path, destination: Path) -> dict[str, object]:
    source = source.expanduser().resolve()
    destination = destination.expanduser().resolve()
    if not source.is_file():
        raise ValueError(f"Source plan does not exist: {source}")

    payload = json.loads(source.read_text(encoding="utf-8"))
    plan_id = payload.get("plan_id") if isinstance(payload, dict) else None
    if not isinstance(plan_id, str) or PLAN_ID_PATTERN.fullmatch(plan_id) is None:
        raise ValueError("Plan ID must be a 20-character lowercase hexadecimal value.")
    if destination.name != f"{plan_id}.json":
        raise ValueError("Destination filename must match the plan ID.")

    destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    destination.parent.chmod(0o700)
    descriptor, temporary_name = tempfile.mkstemp(
        prefix=f".{destination.name}.", suffix=".tmp", dir=destination.parent
    )
    temporary_path = Path(temporary_name)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary_path, destination)
    finally:
        if temporary_path.exists():
            temporary_path.unlink()
        source.unlink(missing_ok=True)

    return {"status": "stored", "plan_id": plan_id, "path": str(destination)}


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Internal JSON bridge for the Cobsidian DSH bundle.")
    subparsers = parser.add_subparsers(dest="command", required=True)
    store_parser = subparsers.add_parser("store-plan")
    store_parser.add_argument("--source", type=Path, required=True)
    store_parser.add_argument("--destination", type=Path, required=True)
    store_parser.add_argument("--json", action="store_true")
    return parser


def main() -> int:
    args = build_parser().parse_args()
    try:
        payload = atomic_store_plan(args.source, args.destination)
    except (OSError, ValueError, json.JSONDecodeError) as error:
        raise SystemExit(str(error)) from error
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
