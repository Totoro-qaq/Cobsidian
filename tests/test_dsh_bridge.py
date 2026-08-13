from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from skills.cobsidian.scripts.dsh_bridge import atomic_store_plan


class DshBridgeTests(unittest.TestCase):
    def test_atomic_store_moves_plan_to_matching_id(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source = root / "pending.json"
            plan_id = "a1b2c3d4e5f60718293a"
            destination = root / "plans" / f"{plan_id}.json"
            source.write_text(json.dumps({"plan_id": plan_id, "diff": "preview"}), encoding="utf-8")

            result = atomic_store_plan(source, destination)

            self.assertFalse(source.exists())
            self.assertEqual("stored", result["status"])
            self.assertEqual(plan_id, json.loads(destination.read_text(encoding="utf-8"))["plan_id"])

    def test_atomic_store_rejects_mismatched_destination(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source = root / "pending.json"
            source.write_text(json.dumps({"plan_id": "a1b2c3d4e5f60718293a"}), encoding="utf-8")

            with self.assertRaisesRegex(ValueError, "must match the plan ID"):
                atomic_store_plan(source, root / "wrong.json")

    def test_atomic_store_rejects_noncanonical_plan_id(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source = root / "pending.json"
            source.write_text(json.dumps({"plan_id": "../not-a-plan"}), encoding="utf-8")

            with self.assertRaisesRegex(ValueError, "20-character lowercase hexadecimal"):
                atomic_store_plan(source, root / "not-a-plan.json")


if __name__ == "__main__":
    unittest.main()
