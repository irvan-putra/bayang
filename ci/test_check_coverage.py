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


def run(tmp, text):
    path = os.path.join(tmp, "coverage-summary.json")
    if text is not None:
        with open(path, "w", encoding="utf-8") as handle:
            handle.write(text)
    environment = dict(os.environ, COVERAGE_ROOT=tmp)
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


if __name__ == "__main__":
    unittest.main()
