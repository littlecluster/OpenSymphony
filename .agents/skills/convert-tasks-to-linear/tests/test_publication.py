"""LIN-1. From the repo root, use Python 3.12+ with PyYAML 6.0.2 or newer.

    python3 -I -B .agents/skills/convert-tasks-to-linear/tests/test_publication.py -v

The fake owns all tracker state. A failed safety check is a reason to hold publication.
"""
import contextlib
from copy import deepcopy
from datetime import datetime, timezone
from hashlib import sha256
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))


import convert_tasks_to_linear as converter

PROJECT_SLUG = "example-trial"
TASKS = {"DEMO-1": "List desks", "DEMO-2": "Reserve desk", "DEMO-3": "Show map"}
LABELS = {"area:desks": "area-id", "repo:demo": "repo-id"}


def write_package(root):
    manifest = {"planningWave": "offline", "tasksDir": "tasks", "milestones": ["Pilot"],
                "routingMode": "project_set", "repositoryAliases": ["demo"], "tasks": []}
    (root / "tasks").mkdir()
    for key, title in TASKS.items():
        file = f"tasks/{key}.md"
        manifest["tasks"].append({"id": key, "file": file})
        fields = {"id": key, "title": title, "milestone": "Pilot", "estimate": 1,
                  "priority": 3, "parent": None, "areas": ["desks"], "repository": "demo",
                  "blockedBy": ["DEMO-1"] if key == "DEMO-2" else [],
                  "blocks": ["DEMO-2"] if key == "DEMO-1" else []}
        body = "\n".join(f"## {name}\n{title}." for name in converter.REQUIRED_SECTIONS)
        (root / file).write_text(f"---\n{yaml.safe_dump(fields)}---\n{body}\n")
    (root / "tasks/task-package.yaml").write_text(yaml.safe_dump(manifest))


class FakeLinear:
    def __init__(self, fault):
        self.fault = fault
        self.issues = {}
        self.links = []
        self.milestone_id = "pilot"
        self.reads = 0
        self.writes = []

    def call(self, query, variables, allow_errors=False):
        data = variables.get("input", {})
        if query == "project_planning_state.graphql":
            self.reads += 1
            visible = list(self.issues.values())
            if self.reads == 2 and self.fault in ("stale", "stale-first"):
                if self.fault == "stale-first":
                    visible.reverse()
                visible.pop()  # First read after losing the reply omits the committed issue.
            if self.reads == 2 and self.fault == "duplicate":
                visible.append(dict(visible[-1], id="duplicate", identifier="TEST-99"))
            if self.reads == 2 and self.fault == "two-markers":
                visible[-1] = dict(visible[-1], description=visible[-1]["description"] * 2)
            project = {"id": "project", "slugId": PROJECT_SLUG, "teams": {"nodes": [
                {"key": "TEST", "id": "team"}]}, "projectMilestones": {"pageInfo": {"hasNextPage": False}, "nodes": [
                {"id": self.milestone_id, "name": "Pilot"}]}, "issues": {"pageInfo": {"hasNextPage": self.fault == "partial"}, "nodes": deepcopy(visible)}}
            if self.fault == "partial-milestones":
                project["projectMilestones"]["pageInfo"]["hasNextPage"] = True
            if self.fault == "duplicate-milestones":
                project["projectMilestones"]["nodes"].append({"id": "elsewhere", "name": "Pilot"})
            return {"data": {"projects": {"nodes": [project]}}}
        if query == "project_task_graph_dependencies.graphql":
            assert variables == {"slug": PROJECT_SLUG, "first": 250}
            visible = [] if self.reads == 2 and self.fault == "stale-link" else self.links
            nodes = [{"id": key, "inverseRelations": {"pageInfo": {"hasNextPage": False}, "nodes": [
                {"type": link["type"], "issue": {"id": link["issueId"]}}
                for link in visible if link["relatedIssueId"] == key]}} for key in self.issues]
            return {"data": {"issues": {"pageInfo": {"hasNextPage": False}, "nodes": nodes}}}
        if query == "issue_label_by_name.graphql":
            name = variables["name"]
            return {"data": {"issueLabels": {"nodes": [{"id": LABELS[name], "name": name}]}}}
        self.writes.append(query)
        if query in ("issue_create.graphql", "issue_update.graphql"):
            creating = query == "issue_create.graphql"
            if creating:
                if self.reads == 1 and len(self.issues) == 1 and self.fault == "interrupt":
                    raise KeyboardInterrupt
                n = len(self.issues) + 1
                key = f"id-{n}"
                self.issues[key] = {"id": key, "identifier": f"TEST-{n}",
                                    "url": f"https://demo.invalid/{n}", "team": {"id": "team"}}
            else:
                key = variables["id"]
            issue = self.issues[key]
            issue.update(deepcopy(data))
            if "projectMilestoneId" in data:
                issue["projectMilestone"] = {"id": data["projectMilestoneId"], "name": "Pilot"}
            if "labelIds" in data:
                issue["labels"] = {"nodes": [{"id": v, "name": k} for k, v in LABELS.items()
                                             if v in data["labelIds"]]}
            if self.reads == 1 and creating and len(self.issues) == 2 and self.fault in (
                "issue", "stale", "stale-first", "duplicate", "two-markers", "wrong-project", "wrong-wave"
            ):
                raise converter.LinearError("lost reply")
            return {"data": {"issueCreate" if creating else "issueUpdate":
                             {"success": True, "issue": deepcopy(issue)}}}
        if query == "issue_relation_create.graphql":
            if data in self.links and allow_errors:
                return {"errors": [{"message": "Duplicate relation"}]}
            self.links.append(deepcopy(data))
            if self.reads == 1 and self.fault in ("link", "stale-link"):
                raise converter.LinearError("lost reply")
            return {"data": {"issueRelationCreate": {"success": True}}}
        raise AssertionError(f"Unexpected operation: {query}")


class Publication(unittest.TestCase):
    def setUp(self):
        stop = patch.object(converter.subprocess, "run", side_effect=AssertionError("External call in offline test"))
        stop.start()
        self.addCleanup(stop.stop)

    def test_partial_create_with_estimate_error_is_never_retried(self):
        calls = []

        class PartialReply:
            def call(self, operation, variables, allow_errors=False):
                calls.append(operation)
                return {"errors": [{"message": "Estimate not available"}],
                        "data": {"issueCreate": {"success": True, "issue": {"id": "committed"}}}}

        with self.assertRaises(converter.LinearError):
            converter.create_issue(PartialReply(), {"estimate": 1}, "Sample")
        with self.assertRaises(converter.LinearError):
            converter.update_issue(PartialReply(), "committed", {"estimate": 1})
        self.assertEqual(calls, ["issue_create.graphql", "issue_update.graphql"])

    def rehearse(self, fault, saved_issues):
        tracker = FakeLinear(fault)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            write_package(root)
            mapping = root / "tasks/linear-publish.yaml"
            pending = mapping.with_suffix(".pending.yaml")

            def publish():
                package = converter.load_package(root, root / "tasks/task-package.yaml")
                with patch.object(converter, "LinearClient", return_value=tracker), \
                        contextlib.redirect_stdout(io.StringIO()):
                    if fault == "between" and tracker.reads == 0:
                        with patch.object(converter, "apply_blockers", side_effect=KeyboardInterrupt):
                            converter.apply_to_linear(package, PROJECT_SLUG, "TEST", mapping, False)
                    converter.apply_to_linear(package, PROJECT_SLUG, "TEST", mapping, False)

            def must_hold():
                writes = list(tracker.writes)
                journal = pending.read_bytes() if pending.exists() else None
                with self.assertRaises(converter.LinearError):
                    publish()
                self.assertEqual(writes, tracker.writes, "hold must precede all mutations")
                self.assertEqual(journal, pending.read_bytes() if pending.exists() else None)

            expected = (self.assertRaises(KeyboardInterrupt) if fault in ("interrupt", "between")
                        else self.assertRaisesRegex(converter.LinearError, "lost reply"))
            with expected:
                publish()
            self.assertFalse(mapping.exists())
            self.assertEqual(len(tracker.issues), saved_issues)
            self.assertEqual(len(tracker.links), int(fault in ("link", "stale-link")))
            original = {issue["title"]: key for key, issue in tracker.issues.items()}
            if fault == "interrupt":
                must_hold()
                must_hold()
                self.assertFalse(mapping.exists())
                return
            if fault in ("stale", "stale-first", "duplicate", "two-markers", "stale-link"):
                must_hold()
                self.assertFalse(mapping.exists())
            if fault in ("wrong-project", "wrong-wave"):
                original_checkpoint = pending.read_bytes()
                changed = yaml.safe_load(original_checkpoint)
                changed["linearProject" if fault == "wrong-project" else "planningWave"] = "elsewhere"
                pending.write_text(yaml.safe_dump(changed))
                must_hold()
                pending.write_bytes(original_checkpoint)
            for attempt in ("resume without mapping", "repeat with saved mapping"):
                publish()
                self.assertFalse(pending.exists())
                self.assertEqual(tracker.writes.count("issue_create.graphql"), 3)
                self.assertEqual(tracker.writes.count("issue_relation_create.graphql"), 1)
                saved = yaml.safe_load(mapping.read_text())
                self.assertEqual((saved["planningWave"], saved["linearProject"]), ("offline", PROJECT_SLUG))
                self.assertEqual(saved["milestones"]["Pilot"]["milestoneId"], "pilot")
                self.assertCountEqual([issue["title"] for issue in tracker.issues.values()],
                                      TASKS.values(), attempt)
                self.assertEqual(set(saved["tasks"]), set(TASKS))
                ids = {task: item["issueId"] for task, item in saved["tasks"].items()}
                self.assertEqual(set(ids.values()), set(tracker.issues))
                self.assertEqual(tracker.links, [{"issueId": ids["DEMO-1"], "type": "blocks",
                                                  "relatedIssueId": ids["DEMO-2"]}])
                first = tracker.issues[ids["DEMO-1"]]
                second = tracker.issues[ids["DEMO-2"]]
                self.assertIn(f"- Blocks: [{second['identifier']}]({second['url']})", first["description"])
                self.assertIn(f"- Blocked by: [{first['identifier']}]({first['url']})", second["description"])
                for task, title in TASKS.items():
                    issue = tracker.issues[ids[task]]
                    self.assertEqual(issue["title"], title)
                    self.assertEqual(original.setdefault(title, ids[task]), ids[task])
                    self.assertEqual(issue["projectId"], "project")
                    self.assertEqual(issue["projectMilestoneId"], "pilot")
                    self.assertCountEqual(issue["labelIds"], LABELS.values())
                    self.assertIn(f"<!-- task-source-id: {task} -->", issue["description"])
                    self.assertIn("<!-- task-planning-wave: offline -->", issue["description"])
                    self.assertNotIn("Resolved during publish.", issue["description"])
                    self.assertEqual(saved["tasks"][task]["issue"], issue["identifier"])
                    self.assertEqual(saved["tasks"][task]["url"], issue["url"])
            if fault in ("wrong-project", "wrong-wave"):
                saved["linearProject" if fault == "wrong-project" else "planningWave"] = "elsewhere"
                mapping.write_text(yaml.safe_dump(saved))
                must_hold()

    def test_team_without_estimates_keeps_normal_pr_scope(self):
        tracker = FakeLinear(None)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            write_package(root)
            manifest = root / "tasks/task-package.yaml"
            original = manifest.read_text()
            manifest.write_text(original + 'omitEstimates: "false"\n')
            with self.assertRaises(converter.ValidationError):
                converter.load_package(root, manifest)
            manifest.write_text(original + "omitEstimates: true\n")
            package = converter.load_package(root, manifest)
            mapping = root / "tasks/publish.yaml"
            with patch.object(converter, "LinearClient", return_value=tracker), contextlib.redirect_stdout(io.StringIO()):
                converter.apply_to_linear(package, PROJECT_SLUG, "TEST", mapping, False)
                converter.apply_to_linear(package, PROJECT_SLUG, "TEST", mapping, False)
                self.assertEqual(tracker.writes.count("issue_create.graphql"), 3)
                for issue in tracker.issues.values():
                    self.assertNotIn("estimate", issue)
                    self.assertIn("A PR implementing", issue["description"])

    def test_local_trial_stops_at_review_and_preserves_overview(self):
        tracker = FakeLinear(None)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            write_package(root)
            manifest = root / "tasks/task-package.yaml"
            package = converter.load_package(root, manifest)
            self.assertIn("A PR implementing", converter.issue_body(package, package.tasks["DEMO-1"], None))
            manifest.write_text(manifest.read_text() + "localTrial: true\n")
            package = converter.load_package(root, manifest)
            with patch.object(converter, "LinearClient", return_value=tracker), contextlib.redirect_stdout(io.StringIO()):
                converter.apply_to_linear(package, PROJECT_SLUG, "TEST", root / "tasks/publish.yaml", True)
            for issue in tracker.issues.values():
                self.assertNotIn("estimate", issue)
                self.assertIn("independent verification", issue["description"])
                self.assertNotIn("A PR implementing", issue["description"])

    def test_partial_project_cannot_publish(self):
        tracker = FakeLinear("partial")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            write_package(root)
            package = converter.load_package(root, root / "tasks/task-package.yaml")
            with patch.object(converter, "LinearClient", return_value=tracker), self.assertRaises(converter.LinearError):
                converter.apply_to_linear(package, PROJECT_SLUG, "TEST", root / "tasks/publish.yaml", False)
            self.assertFalse(tracker.writes)

    def test_resume_rejects_changed_task_or_team_before_writing(self):
        tracker = FakeLinear("issue")
        with tempfile.TemporaryDirectory() as directory, patch.object(converter, "LinearClient", return_value=tracker):
            root = Path(directory)
            write_package(root)
            package = converter.load_package(root, root / "tasks/task-package.yaml")

            def publish():
                with self.assertRaises(converter.LinearError), contextlib.redirect_stdout(io.StringIO()):
                    converter.apply_to_linear(package, PROJECT_SLUG, "TEST", root / "tasks/publish.yaml", False)

            publish()
            writes = list(tracker.writes)
            package.omit_estimates = True
            publish()
            package.omit_estimates = False
            task = package.tasks["DEMO-2"]
            original = task.body
            task.body += "Changed scope."
            publish()
            task.body = original
            next(iter(tracker.issues.values()))["team"]["id"] = "elsewhere"
            publish()
            self.assertEqual(tracker.writes, writes)

    def test_recovery_holds_moved_milestones_before_writing(self):
        tracker = FakeLinear("issue")
        with tempfile.TemporaryDirectory() as directory, patch.object(converter, "LinearClient", return_value=tracker), \
                contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            write_package(root)
            package = converter.load_package(root, root / "tasks/task-package.yaml")
            path = root / "tasks/publish.yaml"
            with self.assertRaisesRegex(converter.LinearError, "lost reply"):
                converter.apply_to_linear(package, PROJECT_SLUG, "TEST", path, False)
            writes = tracker.writes.copy()
            journal = path.with_suffix(".pending.yaml").read_bytes()
            for moved in ({"id": "other", "name": "Pilot"}, {"id": "pilot", "name": "Later"}, None):
                tracker.issues["id-2"]["projectMilestone"] = moved
                with self.assertRaisesRegex(converter.LinearError, "milestone"):
                    converter.apply_to_linear(package, PROJECT_SLUG, "TEST", path, False)
                self.assertEqual(tracker.writes, writes)
                self.assertEqual(path.with_suffix(".pending.yaml").read_bytes(), journal)
                self.assertFalse(path.exists())

    def test_recovery_requires_original_milestone_even_when_tracker_agrees_on_replacement(self):
        for fault in ("issue", "link"):
            with self.subTest(fault=fault), tempfile.TemporaryDirectory() as directory, \
                    contextlib.redirect_stdout(io.StringIO()):
                tracker = FakeLinear(fault)
                root = Path(directory)
                write_package(root)
                package = converter.load_package(root, root / "tasks/task-package.yaml")
                path = root / "tasks/publish.yaml"
                pending = path.with_suffix(".pending.yaml")

                def publish():
                    with patch.object(converter, "LinearClient", return_value=tracker):
                        converter.apply_to_linear(package, PROJECT_SLUG, "TEST", path, False)

                with self.assertRaisesRegex(converter.LinearError, "lost reply"):
                    publish()
                writes, journal = tracker.writes.copy(), pending.read_bytes()
                for current in ("replacement", "pilot"):
                    tracker.milestone_id = current
                    for issue in tracker.issues.values():
                        issue["projectMilestoneId"] = current
                        issue["projectMilestone"]["id"] = current
                    if current == "pilot":
                        # A legacy pending record cannot prove which Pilot was approved.
                        state = yaml.safe_load(journal)
                        state.pop("milestones")
                        pending.write_text(yaml.safe_dump(state))
                    before = pending.read_bytes()
                    with self.assertRaisesRegex(converter.LinearError, "milestone"):
                        publish()
                    self.assertEqual(pending.read_bytes(), before)
                    self.assertEqual(tracker.writes, writes)
                    self.assertFalse(path.exists())
                pending.write_bytes(journal)
                publish()
                self.assertEqual(tracker.writes.count("issue_create.graphql"), 3)
                self.assertEqual(tracker.writes.count("issue_relation_create.graphql"), 1)
                self.assertFalse(pending.exists())

    def test_existing_tickets_are_checkpointed_before_first_update(self):
        tracker = FakeLinear(None)
        with tempfile.TemporaryDirectory() as directory, patch.object(converter, "LinearClient", return_value=tracker), \
                contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            write_package(root)
            package = converter.load_package(root, root / "tasks/task-package.yaml")
            path = root / "tasks/publish.yaml"
            converter.apply_to_linear(package, PROJECT_SLUG, "TEST", path, False)
            path.unlink()  # A fresh host found existing tickets but has no mapping yet.
            with patch.object(converter, "update_issue", side_effect=KeyboardInterrupt), self.assertRaises(KeyboardInterrupt):
                converter.apply_to_linear(package, PROJECT_SLUG, "TEST", path, False)
            saved = yaml.safe_load(path.with_suffix(".pending.yaml").read_bytes())
            self.assertEqual(saved["milestones"]["Pilot"]["milestoneId"], "pilot")
            self.assertEqual(set(saved["tasks"]), set(TASKS))

    def test_ambiguous_milestones_cannot_trigger_writes(self):
        tracker = FakeLinear(None)
        with tempfile.TemporaryDirectory() as directory, patch.object(converter, "LinearClient", return_value=tracker), \
                contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            write_package(root)
            package = converter.load_package(root, root / "tasks/task-package.yaml")
            path = root / "tasks/publish.yaml"
            for fault in ("partial-milestones", "duplicate-milestones"):
                tracker.fault = fault
                with self.assertRaisesRegex(converter.LinearError, "milestone"):
                    converter.apply_to_linear(package, PROJECT_SLUG, "TEST", path, False)
                self.assertFalse(tracker.writes)
            tracker.fault = None
            converter.apply_to_linear(package, PROJECT_SLUG, "TEST", path, False)
            old = yaml.safe_load(path.read_text())
            old["milestones"]["Pilot"]["milestoneId"] = "previous"
            path.write_text(yaml.safe_dump(old))
            writes = tracker.writes.copy()
            with self.assertRaisesRegex(converter.LinearError, "milestone"):
                converter.apply_to_linear(package, PROJECT_SLUG, "TEST", path, False)
            self.assertEqual(tracker.writes, writes)

    def test_interruption_inside_unconfirmed_request_stays_held(self):
        self.rehearse("interrupt", 1)

    def test_interruption_between_tickets_and_links(self):
        self.rehearse("between", 3)

    def test_lost_second_create_reply(self):
        self.rehearse("issue", 2)

    def test_lost_link_reply(self):
        self.rehearse("link", 3)

    def test_lost_reply_and_incomplete_project_read(self):
        self.rehearse("stale", 2)

    def test_prior_confirmed_issue_missing_after_interruption(self):
        self.rehearse("stale-first", 2)

    def test_lost_link_reply_and_incomplete_read(self):
        self.rehearse("stale-link", 3)

    def test_two_issues_with_the_same_marker(self):
        self.rehearse("duplicate", 2)

    def test_two_markers_on_one_issue(self):
        self.rehearse("two-markers", 2)

    def test_wrong_project_in_pending_and_saved_mapping(self):
        self.rehearse("wrong-project", 2)

    def test_wrong_wave_in_pending_and_saved_mapping(self):
        self.rehearse("wrong-wave", 2)

    def test_failed_second_checkpoint_preserves_first_and_sends_nothing_more(self):
        tracker = FakeLinear("disk")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            write_package(root)
            package = converter.load_package(root, root / "tasks/task-package.yaml")
            mapping = root / "tasks/linear-publish.yaml"
            pending = mapping.with_suffix(".pending.yaml")
            before = set(mapping.parent.iterdir())
            replace = converter.os.replace

            def reject_second(source, destination):
                if pending.exists():
                    raise OSError("disk full")
                replace(source, destination)

            with patch.object(converter, "LinearClient", return_value=tracker), \
                    contextlib.redirect_stdout(io.StringIO()):
                with patch.object(converter.os, "replace", side_effect=reject_second), \
                        self.assertRaisesRegex(OSError, "disk full"):
                    converter.apply_to_linear(package, PROJECT_SLUG, "TEST", mapping, False)
                self.assertEqual(tracker.writes, ["issue_create.graphql"])
                self.assertEqual(set(mapping.parent.iterdir()), before | {pending})
                self.assertEqual(set(yaml.safe_load(pending.read_text())["tasks"]), {"DEMO-1"})
                converter.apply_to_linear(package, PROJECT_SLUG, "TEST", mapping, False)
                self.assertEqual(tracker.writes.count("issue_create.graphql"), 3)
                self.assertEqual(len(tracker.links), 1)
                self.assertEqual(set(mapping.parent.iterdir()), before | {mapping})


if __name__ == "__main__":
    print(datetime.now(timezone.utc).isoformat(), "Python", sys.version.split()[0], "PyYAML", yaml.__version__)
    print("Offline fake only. Worker launch, model settings and approval remain untested.", flush=True)
    for path in (Path(__file__), Path(converter.__file__)):
        print(path.name, sha256(path.read_bytes()).hexdigest(), flush=True)
    unittest.main()
