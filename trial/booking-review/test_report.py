"""Contract tests for the handoff. No browser, application or credentials required."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import report


class ReportTest(unittest.TestCase):
    def setUp(self):
        private = tempfile.TemporaryDirectory()
        self.addCleanup(private.cleanup)
        folder = Path(private.name).resolve() / ("run-" + "0" * 32)
        folder.mkdir()
        self.path = folder / "report.json"
        self.plan = folder / "plan.md"
        self.plan.write_text("Test booking")
        start = "2025-01-01T10:00:00.000Z"
        self.good = dict(
            suite="booking", schemaVersion=1, runId=folder.name, commit="1"*40, expectedCommit="1"*40,
            tree="2"*40, started=start, finished="2025-01-01T10:00:01.000Z", durationMs=1000,
            cleanUnchanged=True, cleanedUp=True, planSHA256=report.digest(self.plan),
            harnessSHA256=report.digest(report.HERE / "acceptance.cjs"),
            fixtureHelperSHA256=report.digest(report.HERE / "fixture-check.py"),
            writerSHA256=report.digest(report.HERE / "report.cjs"),
            counts=dict(found=22, ran=22, passed=22, failed=0, skipped=0),
            outcomes=[dict(id=case, result="pass", expected="One save", observed="One row", started=start, ms=1)
                      for case in report.REQUIRED])

    def check(self, status=0):
        return report.verify(self.path, status, "1"*40, "2"*40, plan=self.plan)

    def test_control_and_wrong_versions(self):
        self.path.write_text(json.dumps(self.good))
        self.assertEqual(self.check(), self.good)
        with self.assertRaises(ValueError):
            self.check(1)
        for key, value in (("schemaVersion", True), ("schemaVersion", 2), ("runId", "run-" + "a"*32),
                           ("suite", "receipts"), ("tree", "3"*40), ("commit", "3"*40),
                           ("expectedCommit", "3"*40), ("writerSHA256", "old"), ("planSHA256", "old"),
                           ("harnessSHA256", "old"), ("fixtureHelperSHA256", "old"),
                           ("finished", "false"), ("finished", "2024-01-01T00:00:00.000Z"),
                           ("durationMs", 999), ("cleanedUp", 1), ("setupError", "failed")):
            self.path.write_text(json.dumps({**self.good, key: value}))
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                self.check()

    def test_required_cases(self):
        rows = self.good["outcomes"]
        for key, value in (("id", rows[1]["id"]), ("observed", " \t "), ("observed", True),
                           ("observed", {"error": "none"}), ("expected", []), ("result", "skipped"),
                           ("started", "bad date"), ("ms", -1), ("cleanupError", "failed")):
            changed = [{**rows[0], key: value}, *rows[1:]]
            self.path.write_text(json.dumps({**self.good, "outcomes": changed}))
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                self.check()

    def test_untrusted_files(self):
        with self.assertRaises(ValueError):
            self.check()
        data = json.dumps(self.good)
        for payload in ("{", '{"runId": "old", ' + data[1:], '{"value": NaN, ' + data[1:]):
            self.path.write_text(payload)
            with self.assertRaises(ValueError):
                self.check()
        moved = self.path.rename(self.path.with_name("copy.json"))
        moved.write_text(data)
        self.path.symlink_to(moved)
        with self.assertRaises(ValueError):
            self.check()


if __name__ == "__main__":
    unittest.main()
