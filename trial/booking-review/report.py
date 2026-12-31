"""Verify the host-selected report from a single independent booking run."""
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re
import sys


HERE = Path(__file__).resolve().parent
REQUIRED = """P1/members P1/empty A5/outage/alex A5/outage/sam A4/shell
A4/guest A4/outsider A4/revoke A4/expire A5/interruption A1/Oak A1/Elm
A1/lost-after A1/lost-before A2/race-1 A2/race-2 A4/input A4/origin
A4/schema A4/rollback A4/busy A4/private-receipt""".split()


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def unique_fields(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("duplicate key")
    return obj


def timestamp(value):
    # Match the exact UTC millisecond format written by Date.toISOString().
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z", value):
        raise ValueError("invalid timestamp")
    return datetime.fromisoformat(value)


def text(value):
    return isinstance(value, str) and bool(value.strip())


def verify(path, status, commit, tree, *, suite="booking", plan, script=None, required=REQUIRED):
    """Return parsed evidence or raise ValueError. The caller chooses the path before launch."""
    if type(status) is not int or status != 0:
        raise ValueError("producer failed")
    if not path.is_file() or path.resolve() != path.absolute():
        raise ValueError("missing or unsafe report")
    if path.name != "report.json" or not re.fullmatch("run-[0-9a-f]{32}", path.parent.name):
        raise ValueError("unexpected report path")
    if not all(re.fullmatch("[0-9a-f]{40}", value) for value in (commit, tree)):
        raise ValueError("invalid expected code version")
    try:
        report = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_fields,
                            parse_constant=reject_constant)
        if type(report["schemaVersion"]) is not int or report["schemaVersion"] != 1:
            raise ValueError("unsupported report version")
        if report["suite"] != suite or report["runId"] != path.parent.name:
            raise ValueError("wrong suite or run")
        if report["writerSHA256"] != digest(HERE / "report.cjs"):
            raise ValueError("wrong report writer")
        start, end = timestamp(report["started"]), timestamp(report["finished"])
        if not start < end <= datetime.now(timezone.utc):
            raise ValueError("invalid time range")
        if "setupError" in report or "cleanupError" in report:
            raise ValueError("incomplete run")
        if suite == "receipts":
            check_receipts(report, commit, tree)
            return report
        if report["commit"] != commit or report["tree"] != tree:
            raise ValueError("wrong code version")
        if suite == "booking":
            script = HERE / "acceptance.cjs"
            if report["expectedCommit"] != commit or report["fixtureHelperSHA256"] != digest(HERE / "fixture-check.py"):
                raise ValueError("wrong target or fixture")
            ms = report["durationMs"]
            if type(ms) is not int or timedelta(milliseconds=ms) != end - start:
                raise ValueError("invalid run duration")
            rows, duration = report["outcomes"], "ms"
        elif suite == "journey" and report["mode"] == "all" and report["baseline"] is False:
            rows, duration = report["tests"], "durationMs"
        else:
            raise ValueError("unsupported suite or mode")
        if report["harnessSHA256"] != digest(script) or report["planSHA256"] != digest(plan):
            raise ValueError("wrong plan or test version")
        if report["cleanUnchanged"] is not True or report["cleanedUp"] is not True:
            raise ValueError("incomplete run")
        check_counts(report["counts"], len(required))
        if not isinstance(rows, list) or sorted(row["id"] for row in rows) != sorted(required):
            raise ValueError("missing or duplicate test")
        for row in rows:
            if row["result"] != "pass" or "cleanupError" in row or not text(row["expected"]) or not text(row["observed"]):
                raise ValueError("test failed or lacks evidence")
            case_start, ms = timestamp(row["started"]), row[duration]
            if type(ms) is not int or ms < 0 or not start <= case_start <= end or case_start + timedelta(milliseconds=ms) > end:
                raise ValueError("invalid case time")
        return report
    except (KeyError, TypeError, json.JSONDecodeError, UnicodeError, RecursionError, OverflowError) as error:
        raise ValueError("invalid report") from error


def reject_constant(_):
    raise ValueError("invalid JSON number")


def check_counts(counts, n, key="found"):
    expected = {key: n, "ran": n, "passed": n, "failed": 0, "skipped": 0}
    if counts != expected or any(type(value) is not int for value in counts.values()):
        raise ValueError("invalid totals or skipped tests")


def check_receipts(report, commit, tree):
    if report["testSHA256"] != digest(HERE.parent / "receipt-tests.cjs") or report["cleanCheckouts"] is not True:
        raise ValueError("wrong receipt harness or dirty checkout")
    check_counts(report["counts"], 4, "expected")
    cases = {(phase, fault) for phase in ("save", "recovery") for fault in ("wrong-time", "missing-reference")}
    rows = report["results"]
    if not isinstance(rows, list) or len(rows) != 4 or {(r["phase"], r["fault"]) for r in rows} != cases:
        raise ValueError("missing or duplicate receipt case")
    for row in rows:
        if (row["build"] != "candidate" or row["commit"] != commit or row["tree"] != tree
                or row["passed"] is not True or row["recovered"] is not True or "error" in row
                or type(row["posts"]) is not int or row["posts"] != 1 or not text(row["screen"])):
            raise ValueError("wrong code, failed receipt or missing observation")


if __name__ == "__main__":
    if len(sys.argv) != 6:
        raise SystemExit("Usage: report.py RUN/report.json EXIT_CODE COMMIT TREE APPROVED_PLAN")
    try:
        verify(Path(sys.argv[1]), int(sys.argv[2]), sys.argv[3], sys.argv[4], plan=Path(sys.argv[5]))
    except (ValueError, OSError) as exc:
        raise SystemExit(str(exc))
    print("All 22 required booking checks passed.")
