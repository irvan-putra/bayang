#!/usr/bin/env python3
"""Tests for ci/check-coverage.py.

The gate decides whether every other check is enough, so it is tested before the
tests run in CI: a gate that silently passes is worse than no gate.
"""

import json
import os
import subprocess
import sys
import tempfile
import unittest

GATE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "check-coverage.py")

MEASURES = ("statements", "branches", "functions", "lines")


def block(covered, total):
    return {
        "total": total,
        "covered": covered,
        "skipped": 0,
        "pct": 100.0 * covered / total if total else 100.0,
    }


def report(files, total):
    document = {"total": {name: block(*total[name]) for name in MEASURES}}
    for name, values in files.items():
        document[name] = {m: block(*values[m]) for m in MEASURES}
    return json.dumps(document)


def all_at(value):
    return {name: (value, value) for name in MEASURES}


def run(tmp, text, limits=None, detail=None, browser=None):
    path = os.path.join(tmp, "coverage-summary.json")
    if text is not None:
        with open(path, "w", encoding="utf-8") as handle:
            handle.write(text)
    environment = dict(os.environ, COVERAGE_ROOT=tmp)
    if browser is not None:
        with open(os.path.join(tmp, "coverage-browser.json"), "w", encoding="utf-8") as handle:
            handle.write(json.dumps(browser))
    if limits is not None:
        directory = os.path.join(tmp, "ci")
        os.makedirs(directory, exist_ok=True)
        with open(os.path.join(directory, "coverage-limits.json"), "w", encoding="utf-8") as handle:
            handle.write(json.dumps({"limits": limits}))
        environment["COVERAGE_LIMITS"] = os.path.join(directory, "coverage-limits.json")
    if detail is not None:
        detail_path = os.path.join(tmp, "coverage-final.json")
        with open(detail_path, "w", encoding="utf-8") as handle:
            handle.write(json.dumps(detail))
        environment["COVERAGE_DETAIL"] = detail_path
    return subprocess.run(
        [sys.executable, GATE, "--report", path],
        capture_output=True,
        text=True,
        env=environment,
    )


class UnreadBrowserReportTest(unittest.TestCase):
    """A per-tool browser report nothing folded in is a figure the gate cannot see."""

    def test_an_unread_browser_report_fails_the_gate(self):
        files = {"tools/export.mjs": all_at(10)}
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "coverage-browser-review.json"), "w", encoding="utf-8") as handle:
                handle.write("{}")
            result = run(tmp, report(files, all_at(10)))
            self.assertEqual(1, result.returncode, result.stdout + result.stderr)
            self.assertIn("coverage-browser-review.json", result.stdout)
            self.assertIn("nothing folded it in", result.stdout)
            self.assertNotIn("PASSED", result.stdout)

    def test_no_stray_report_leaves_the_gate_alone(self):
        files = {"tools/export.mjs": all_at(10)}
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "coverage-browser.json"), "w", encoding="utf-8") as handle:
                handle.write("{}")
            result = run(tmp, report(files, all_at(10)))
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)


class BrowserReportShapeTest(unittest.TestCase):
    """The browser report carries a list of unmatched scripts beside its files."""

    def test_an_unmatched_files_list_is_read_and_named_not_crashed_on(self):
        files = {"tools/export.mjs": all_at(10)}
        browser = {
            "files": ["/piece/pieces/grow/src/unreached.js"],
            "tools/page/refs.js": {m: block(10, 10) for m in MEASURES},
        }
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, all_at(10)), browser=browser)
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)
            self.assertIn("measured by the browser outside the roots it was given", result.stdout)
            self.assertIn("unreached.js", result.stdout)

    def test_a_browser_entry_that_is_not_a_measured_file_fails_the_gate(self):
        files = {"tools/export.mjs": all_at(10)}
        browser = {"tools/page/refs.js": ["not", "a", "summary"]}
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, all_at(10)), browser=browser)
            self.assertEqual(2, result.returncode, result.stdout + result.stderr)
            self.assertIn("not a measured file", result.stderr)


class LimitsTest(unittest.TestCase):
    """An accepted gap is a named exclusion with a why and a proof, printed every run."""

    entry = {
        "file": "tools/compare.mjs",
        "measure": "functions",
        "why": "the callback runs in the browser, so node sees the expression and never the call",
        "proof": "page/compare.js reads 82/82 statements and 6/6 functions in the browser report",
    }

    def test_an_accepted_gap_passes_and_is_printed_with_its_why_and_proof(self):
        files = {"tools/compare.mjs": {**all_at(10), "functions": (3, 4)}}
        total = {**all_at(10), "functions": (3, 4)}
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, total), [self.entry])
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)
            self.assertIn("accepted gap", result.stdout)
            self.assertIn("functions   3 of 4", result.stdout)
            self.assertIn(self.entry["why"], result.stdout)
            self.assertIn(self.entry["proof"], result.stdout)
            self.assertIn("PASSED", result.stdout)

    def test_a_gap_that_is_not_listed_still_fails(self):
        files = {"tools/tile.mjs": {**all_at(10), "functions": (1, 2)}}
        total = {**all_at(10), "functions": (1, 2)}
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, total), [])
            self.assertEqual(1, result.returncode, result.stdout + result.stderr)
            self.assertIn("tools/tile.mjs", result.stdout)
            self.assertNotIn("accepted gap", result.stdout)

    def test_a_limit_that_is_no_longer_needed_fails_and_names_itself(self):
        files = {"tools/compare.mjs": all_at(10)}
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, all_at(10)), [self.entry])
            self.assertEqual(1, result.returncode, result.stdout + result.stderr)
            self.assertIn("is at 100 now", result.stdout)
            self.assertIn("stale limit", result.stdout)
            self.assertNotIn("PASSED", result.stdout)

    def test_an_entry_without_a_why_is_a_failed_gate(self):
        files = {"tools/compare.mjs": {**all_at(10), "functions": (3, 4)}}
        total = {**all_at(10), "functions": (3, 4)}
        broken = {key: value for key, value in self.entry.items() if key != "why"}
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, total), [broken])
            self.assertEqual(2, result.returncode, result.stdout + result.stderr)
            self.assertIn("missing why", result.stderr)


class LocatedLimitTest(unittest.TestCase):
    """An entry names a line, so it excuses that arm and nothing else in the file."""

    def entry(self, location):
        return {
            "file": "tools/review.mjs",
            "measure": "branches",
            "location": location,
            "why": "the arm cannot be reached",
            "proof": "the reason it cannot be reached",
        }

    def detail(self, *lines):
        return {
            "tools/review.mjs": {
                "branchMap": {str(i): {"loc": {"start": {"line": line}}} for i, line in enumerate(lines)},
                "b": {str(i): [0, 1] for i in range(len(lines))},
            }
        }

    def test_a_listed_line_is_accepted_and_printed_with_its_location(self):
        files = {"tools/review.mjs": {**all_at(10), "branches": (9, 10)}}
        total = {**all_at(10), "branches": (9, 10)}
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, total), [self.entry(57)], self.detail(57))
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)
            self.assertIn("accepted gap", result.stdout)
            self.assertIn("(line 57)", result.stdout)

    def test_a_short_figure_outside_the_listed_line_still_fails_and_names_it(self):
        files = {"tools/review.mjs": {**all_at(10), "branches": (8, 10)}}
        total = {**all_at(10), "branches": (8, 10)}
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, total), [self.entry(57)], self.detail(57, 159))
            self.assertEqual(1, result.returncode, result.stdout + result.stderr)
            self.assertIn("not listed: line 159", result.stdout)

    def test_a_listed_line_that_is_covered_now_fails_as_stale(self):
        files = {"tools/review.mjs": all_at(10)}
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, all_at(10)), [self.entry(57)], self.detail())
            self.assertEqual(1, result.returncode, result.stdout + result.stderr)
            self.assertIn("line 57 is covered now", result.stdout)

    def test_a_location_without_a_json_report_is_a_failed_gate(self):
        files = {"tools/review.mjs": {**all_at(10), "branches": (9, 10)}}
        total = {**all_at(10), "branches": (9, 10)}
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, total), [self.entry(57)])
            self.assertEqual(2, result.returncode, result.stdout + result.stderr)
            self.assertIn("no json report names its lines", result.stdout)


class GateTest(unittest.TestCase):
    def test_all_at_100_passes(self):
        files = {"tools/export.mjs": all_at(10)}
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, all_at(10)))
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)
            self.assertIn("PASSED", result.stdout)

    def test_a_failing_run_does_not_claim_a_pass(self):
        # The gate used to print "every measure at 100" before it listed the
        # figures that were short, so the top of a failing log read as a pass.
        files = {"tools/export.mjs": {**all_at(10), "branches": (4, 10)}}
        total = {**all_at(10), "branches": (4, 10)}
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, total))
            self.assertEqual(1, result.returncode, result.stdout + result.stderr)
            self.assertNotIn("every measure at 100", result.stdout)
            self.assertNotIn("PASSED", result.stdout)

    def test_short_measure_names_file_and_measure(self):
        files = {
            "tools/export.mjs": {
                "statements": (10, 10),
                "branches": (4, 10),
                "functions": (10, 10),
                "lines": (10, 10),
            }
        }
        total = {name: (10, 10) for name in MEASURES}
        total["branches"] = (4, 10)
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, total))
            self.assertEqual(1, result.returncode, result.stdout + result.stderr)
            self.assertIn("branches", result.stdout)
            self.assertIn("4 of 10", result.stdout)
            self.assertIn("tools/export.mjs", result.stdout)

    def test_every_measure_is_gated(self):
        for measure in MEASURES:
            with self.subTest(measure=measure):
                with tempfile.TemporaryDirectory() as tmp:
                    values = {name: (10, 10) for name in MEASURES}
                    values[measure] = (9, 10)
                    result = run(tmp, report({"a.js": values}, all_at(10)))
                    self.assertEqual(1, result.returncode)
                    self.assertIn(measure, result.stdout)

    def test_file_never_loaded_fails(self):
        # c8 runs with --all, so a file no test imports is in the report at 0
        files = {"tools/export.mjs": all_at(10), "pieces/grow/src/scenes.js": {m: (0, 5) for m in MEASURES}}
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, report(files, all_at(10)))
            self.assertEqual(1, result.returncode)
            self.assertIn("pieces/grow/src/scenes.js", result.stdout)

    def test_a_file_measured_in_a_browser_is_not_a_false_zero(self):
        # the piece's source runs in a page, where node's coverage sees nothing;
        # tools/test/pieces.test.mjs writes what the browser measured beside the report
        files = {"tools/export.mjs": all_at(10), "pieces/grow/src/scenes.js": {m: (0, 5) for m in MEASURES}}
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "coverage-browser.json"), "w", encoding="utf-8") as handle:
                json.dump({"pieces/grow/src/scenes.js": {m: block(5, 5) for m in MEASURES}}, handle)
            result = run(tmp, report(files, all_at(10)))
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)
            self.assertIn("measured in a browser: pieces/grow/src/scenes.js", result.stdout)

    def test_a_browser_figure_that_is_short_still_fails(self):
        files = {"tools/export.mjs": all_at(10), "pieces/grow/src/scenes.js": {m: (0, 5) for m in MEASURES}}
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "coverage-browser.json"), "w", encoding="utf-8") as handle:
                json.dump({"pieces/grow/src/scenes.js": {m: block(4, 5) for m in MEASURES}}, handle)
            result = run(tmp, report(files, all_at(10)))
            self.assertEqual(1, result.returncode)
            self.assertIn("statements  4 of 5   pieces/grow/src/scenes.js", result.stdout)

    def test_missing_report_fails_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, None)
            self.assertEqual(2, result.returncode)
            self.assertIn("no report at", result.stderr)
            self.assertIn("failed gate, not a pass", result.stderr)

    def test_unreadable_report_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, "not json")
            self.assertEqual(2, result.returncode)
            self.assertIn("not a readable coverage report", result.stderr)

    def test_empty_report_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = run(tmp, json.dumps({"total": {m: block(0, 0) for m in MEASURES}}))
            self.assertEqual(1, result.returncode)
            self.assertIn("holds no measured files", result.stderr)


class BrowserLinesTest(unittest.TestCase):
    """A browser-measured file's lines come from the browser report, not from node's row.

    Node never ran the file, so c8's row for it is zeros everywhere. Reading that row
    made every line of a browser file look uncovered, so a located entry could never
    match and the gate reported lines it had invented as "not listed".
    """

    name = "plugins/animate/skills/animate/tools/page/export.js"
    total = {"statements": (23, 23), "branches": (8, 10), "functions": (2, 2), "lines": (23, 23)}

    def test_a_browser_file_short_at_its_listed_line_is_accepted(self):
        entry = {
            "file": self.name,
            "measure": "branches",
            "location": [7, 7],
            "why": "the two 1080 fallbacks cannot be reached by any piece",
            "proof": "no piece draws a frame without TIMELINE.width and TIMELINE.height",
        }
        # node never ran the file, so its row in c8's report is zeros: a branch at line 1
        # that "did not run" is exactly what the old lookup read as an uncovered line
        detail = {self.name: {"statementMap": {"0": {"start": {"line": 1}}}, "s": {"0": 0},
                              "branchMap": {"0": {"loc": {"start": {"line": 1}, "end": {"line": 1}}, "type": "branch"}},
                              "b": {"0": [0]}, "fnMap": {}, "f": {}}}
        browser = {self.name: {**{m: block(*self.total[m]) for m in MEASURES}, "shortBranches": [7, 7]}}
        with tempfile.TemporaryDirectory() as tmp:
            # a report names absolute paths; the limits entry names the repository-relative one
            name = os.path.join(tmp, self.name)
            result = run(tmp, report({name: self.total}, self.total), [entry], detail={name: detail[self.name]}, browser={name: browser[self.name]})
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)
            self.assertIn("accepted gap", result.stdout)
            self.assertNotIn("not listed", result.stdout)

    def test_a_browser_line_the_entry_does_not_cover_is_still_short(self):
        entry = {
            "file": self.name,
            "measure": "branches",
            "location": [7, 7],
            "why": "the two 1080 fallbacks cannot be reached by any piece",
            "proof": "no piece draws a frame without TIMELINE.width and TIMELINE.height",
        }
        # node never ran the file, so its row in c8's report is zeros: a branch at line 1
        # that "did not run" is exactly what the old lookup read as an uncovered line
        detail = {self.name: {"statementMap": {"0": {"start": {"line": 1}}}, "s": {"0": 0},
                              "branchMap": {"0": {"loc": {"start": {"line": 1}, "end": {"line": 1}}, "type": "branch"}},
                              "b": {"0": [0]}, "fnMap": {}, "f": {}}}
        browser = {self.name: {**{m: block(*self.total[m]) for m in MEASURES}, "shortBranches": [12]}}
        with tempfile.TemporaryDirectory() as tmp:
            # a report names absolute paths; the limits entry names the repository-relative one
            name = os.path.join(tmp, self.name)
            result = run(tmp, report({name: self.total}, self.total), [entry], detail={name: detail[self.name]}, browser={name: browser[self.name]})
            self.assertEqual(1, result.returncode, result.stdout + result.stderr)
            self.assertIn("not listed: line 12", result.stdout)


class ReportAndTreeTest(unittest.TestCase):
    """A figure attributed to a path the repository does not have cannot be checked."""

    def tracked_repository(self, tmp):
        subprocess.run(["git", "init", "-q", tmp], check=True)
        os.makedirs(os.path.join(tmp, "tools", "page"), exist_ok=True)
        real = os.path.join(tmp, "tools", "page", "real.js")
        with open(real, "w", encoding="utf-8") as handle:
            handle.write("const a = 1;\n")
        subprocess.run(["git", "-C", tmp, "add", "tools/page/real.js"], check=True)
        return real

    def test_a_report_that_names_a_file_git_does_not_track_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.tracked_repository(tmp)
            ghost = os.path.join(tmp, "tools", "page", "ghost.js")
            result = run(tmp, report({ghost: all_at(10)}, all_at(10)))
            self.assertEqual(2, result.returncode, result.stdout + result.stderr)
            self.assertIn("git does not track it", result.stdout)
            self.assertIn("ghost.js", result.stdout)
            self.assertIn("the report and the tree disagree", result.stderr)

    def test_a_report_of_a_tracked_file_passes(self):
        with tempfile.TemporaryDirectory() as tmp:
            real = self.tracked_repository(tmp)
            result = run(tmp, report({real: all_at(10)}, all_at(10)))
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)
            self.assertIn("PASSED", result.stdout)


if __name__ == "__main__":
    unittest.main()
