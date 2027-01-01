#!/usr/bin/env python3
"""Fail unless every measure of every measured file is at 100.

c8 writes the report over the tool scripts and the grow piece; this gate reads
it and fails unless statements, branches, functions and lines are all 100 for
every file and for the total, naming the measure, the file and the count. A
file the tests never load is in the report at 0 (c8 runs with --all), so it
fails here rather than disappearing.

A report that is missing, empty or unreadable is a failed gate, not a pass.

Exit codes: 0 every figure at 100, 1 a figure is short, 2 no usable report.
"""

import argparse
import json
import math
import os
import subprocess
import sys

MEASURES = ("statements", "branches", "functions", "lines")

DEFAULT_REPORT = os.path.join("coverage", "coverage-summary.json")
# The piece's own source runs in a browser, where node's coverage cannot see it.
# tools/test/pieces.test.mjs measures it there and writes this file; when it is
# present its figures replace the node ones for the files it names.
BROWSER_REPORT = "coverage-browser.json"
LIMITS = "coverage-limits.json"
DETAIL = "coverage-final.json"


def load(path):
    with open(path, encoding="utf-8") as handle:
        document = json.load(handle)
    entries = {}
    for name, summary in document.items():
        if name == "total":
            continue
        entries[name] = {
            measure: (
                int(summary.get(measure, {}).get("covered", 0)),
                int(summary.get(measure, {}).get("total", 0)),
            )
            for measure in MEASURES
        }
    totals = {
        measure: (
            int(document.get("total", {}).get(measure, {}).get("covered", 0)),
            int(document.get("total", {}).get(measure, {}).get("total", 0)),
        )
        for measure in MEASURES
    }
    return entries, totals


def merge_browser(entries, totals, path=None):
    """Take the browser figures for the files it measured; recompute the totals.

    A file the browser ran is measured in the page, not in node: the node report
    has it at 0 (c8 runs with --all), which is a false zero rather than a fact
    about the tests. The browser's own numbers are the whole truth for that file,
    so they replace the entry instead of being added to it.
    """
    if path is None:
        path = BROWSER_REPORT
    if not os.path.exists(path):
        return entries, totals, [], []
    with open(path, encoding="utf-8") as handle:
        browser = json.load(handle)
    replaced = []
    unmatched = []
    for name, summary in browser.items():
        if name == "total":
            continue
        if name == "files":
            # The writer records the scripts it measured outside the roots it was
            # given under "files". Read it, say it, and never mistake it for a file.
            if not isinstance(summary, list):
                raise ValueError(
                    "the browser report's 'files' key holds %s, not the list of unmatched scripts"
                    % type(summary).__name__
                )
            unmatched = [str(entry) for entry in summary]
            continue
        if not isinstance(summary, dict):
            raise ValueError(
                "the browser report names %r with %s, which is not a measured file"
                % (name, type(summary).__name__)
            )
        entries[name] = {
            measure: (
                int(summary.get(measure, {}).get("covered", 0)),
                int(summary.get(measure, {}).get("total", 0)),
            )
            for measure in MEASURES
        }
        replaced.append(name)
    totals = {
        measure: (
            sum(entry[measure][0] for entry in entries.values()),
            sum(entry[measure][1] for entry in entries.values()),
        )
        for measure in MEASURES
    }
    return entries, totals, sorted(replaced), sorted(unmatched)


def percent(covered, total):
    if total == 0:
        return "   -  "
    return "%6.2f%%" % (100.0 * covered / total)


def load_limits(path):
    """The accepted gaps: every one of them named, with why it cannot be covered and its proof.

    A limits file is where an honest exclusion turns into a silent one, so it is
    read strictly: an entry without a why or a proof is an error, not a gap that
    quietly passes.
    """
    if not os.path.exists(path):
        return []
    with open(path, "r", encoding="utf-8") as handle:
        document = json.load(handle)
    limits = []
    for entry in document.get("limits", []):
        missing = [key for key in ("file", "measure", "why", "proof") if not entry.get(key)]
        if missing:
            raise ValueError(
                "%s: an entry for %s is missing %s"
                % (path, entry.get("file", "?"), ", ".join(missing))
            )
        if entry["measure"] not in MEASURES:
            raise ValueError(
                "%s: %s names measure %r, which is not one of %s"
                % (path, entry["file"], entry["measure"], ", ".join(MEASURES))
            )
        location = entry.get("location")
        if location is not None:
            if isinstance(location, int):
                entry["lines"] = (location, location)
            elif (
                isinstance(location, list)
                and len(location) == 2
                and all(isinstance(n, int) for n in location)
            ):
                entry["lines"] = (min(location), max(location))
            else:
                raise ValueError(
                    "%s: %s has a location that is neither a line nor a [start, end] pair"
                    % (path, entry["file"])
                )
        else:
            entry["lines"] = None
        limits.append(entry)
    return limits


def browser_document(path):
    """The browser report's per-file summaries, or {} when there is none to read.

    The report is the only source that says where a browser-measured file is short:
    c8's node report has those files at zero everywhere, because node never ran
    them. Reading the node row for them made every line look uncovered, which is a
    false red on exactly the files this gate was built to measure.
    """
    if not os.path.exists(path):
        return {}
    try:
        with open(path, encoding="utf-8") as handle:
            document = json.load(handle)
    except (OSError, json.JSONDecodeError):
        return {}
    return {name: summary for name, summary in document.items() if name != "files" and isinstance(summary, dict)}


def untracked(names, root):
    """The report's files that git does not track, or None when there is no repository.

    A figure attributed to a path the repository does not have cannot be checked by
    anyone, which makes it the same defect as a wrong number. None means the guard
    could not run, not that every file is fine.
    """
    try:
        top = subprocess.run(["git", "-C", root, "rev-parse", "--show-toplevel"], capture_output=True, text=True)
        if top.returncode != 0:
            return None
        listed = subprocess.run(["git", "-C", root, "ls-files"], capture_output=True, text=True)
    except OSError:
        return None
    if listed.returncode != 0:
        return None
    tracked = {os.path.normpath(path) for path in listed.stdout.splitlines()}
    missing = []
    for name in names:
        # The report names files relative to the repository root, whatever directory the gate is
        # run from: resolving them against the current directory instead made a report written at
        # the root look untracked when the gate ran from ci/, which is how a test that passes under
        # `python3 -m unittest ci.test_coverage_ratchet` fails under `python3 -m unittest
        # test_coverage_ratchet` from inside ci/ (bayang #35).
        absolute = name if os.path.isabs(name) else os.path.join(root, name)
        relative = os.path.normpath(os.path.relpath(absolute, top.stdout.strip()))
        if relative.startswith(".."):
            continue
        if relative not in tracked:
            missing.append(name)
    return missing


def uncovered_lines(detail, name, measure, browser=None):
    """The lines a measure is short on, from the report that measured the file.

    The summary says how many are missing; only a per-file report says where, and an
    accepted gap has to name a place rather than a whole measure. A file the browser
    measured is read from the browser document: its node row is zeros, so reading
    that row would report every line of it as short.
    """
    for path, summary in (browser or {}).items():
        # the report and the browser document name the same file the same way: both
        # are absolute, so equality is the match, and the suffix form covers a report
        # written somewhere else naming this tree's file
        if not (path == name or matches(name, path) or matches(path, name)):
            continue
        if measure != "branches":
            return None
        return {int(line) for line in summary.get("shortBranches") or []}
    file = None
    for path, data in detail.items():
        if path == name or path.endswith(os.sep + name) or name.endswith(path):
            file = data
            break
    if file is None:
        return None
    lines = set()
    if measure == "branches":
        for key, branch in file.get("branchMap", {}).items():
            counts = file.get("b", {}).get(key, [])
            if any(count == 0 for count in counts):
                lines.add(branch["loc"]["start"]["line"])
    elif measure in ("statements", "lines"):
        for key, statement in file.get("statementMap", {}).items():
            if file.get("s", {}).get(key, 1) == 0:
                lines.add(statement["start"]["line"])
    elif measure == "functions":
        for key, function in file.get("fnMap", {}).items():
            if file.get("f", {}).get(key, 1) == 0:
                lines.add(function["decl"]["start"]["line"])
    return lines


def matches(name, file):
    """A report names an absolute path; a limits entry names the repo-relative one."""
    return name == file or name.endswith(os.sep + file)


def totals_json(totals):
    """The four measures this gate judges on, under the names the history records.

    Printed for the ratchet, so the floor and the recorded point come from one scope: this
    reads the same `totals` the gate itself reads.
    """
    # The scope these figures were measured in. A floor recorded here cannot be compared with a run
    # judged somewhere else, and ci/coverage_ratchet.py refuses that comparison rather than making
    # it.
    out = {"scope": "coverage-gate"}
    for name in MEASURES:
        covered, whole = totals.get(name, (0, 0))
        if not whole:
            continue
        out[name] = 100.0 if covered >= whole else math.floor(10000.0 * covered / whole) / 100.0
        out[name + "_covered"], out[name + "_total"] = covered, whole
    return out


def gate(report_path, max_short, report_only=False):
    if not os.path.exists(report_path):
        print("coverage gate: no report at %s" % report_path, file=sys.stderr)
        print(
            "coverage gate: the tests did not run, so nothing was measured. A "
            "missing report is a failed gate, not a pass.",
            file=sys.stderr,
        )
        return 2

    try:
        entries, totals = load(report_path)
    except (json.JSONDecodeError, ValueError) as error:
        print(
            "coverage gate: %s is not a readable coverage report: %s"
            % (report_path, error),
            file=sys.stderr,
        )
        return 2

    if not entries:
        print("coverage gate: %s holds no measured files" % report_path, file=sys.stderr)
        print(
            "coverage gate: an empty report is a failed gate, not a pass.",
            file=sys.stderr,
        )
        return 1

    try:
        entries, totals, from_browser, unmatched = merge_browser(
            entries, totals, os.path.join(os.path.dirname(report_path), BROWSER_REPORT)
        )
    except ValueError as error:
        print("coverage gate: %s is not a usable browser report: %s" % (BROWSER_REPORT, error), file=sys.stderr)
        print("coverage gate: FAILED - a browser report the gate cannot read hides the files it measured", file=sys.stderr)
        return 2
    for name in unmatched:
        print("  measured by the browser outside the roots it was given: %s" % name)

    # A per-tool report that nothing folded in is a figure written where the gate
    # does not read: the merge step removes each one as it folds it, so anything
    # still here was written by a tool and never consumed.
    root = os.environ.get("COVERAGE_ROOT") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    unread = sorted(os.path.join(root, name) for name in os.listdir(root) if name.startswith("coverage-browser-") and name.endswith(".json"))
    if unread:
        for name in unread:
            print("coverage gate: %s was written but nothing folded it in" % name)
        print(
            "coverage gate: FAILED - %d report(s) unread; run tools/coverage.mjs to fold them"
            % len(unread)
        )
        return 1

    missing = untracked(sorted(entries), root)
    if missing:
        for name in missing:
            print("coverage gate: %s is named by the report and git does not track it" % name)
        print(
            "coverage gate: FAILED - the report and the tree disagree about which files exist, "
            "so nothing it says can be checked against the source",
            file=sys.stderr,
        )
        return 2
    browser = browser_document(os.path.join(os.path.dirname(report_path), BROWSER_REPORT))

    limits_path = os.environ.get("COVERAGE_LIMITS") or os.path.join(root, "ci", LIMITS)
    try:
        limits = load_limits(limits_path)
    except (OSError, json.JSONDecodeError, ValueError) as error:
        print("coverage gate: %s is not a usable limits file: %s" % (limits_path, error), file=sys.stderr)
        print("coverage gate: FAILED - a limits file that cannot be read hides every gap it names", file=sys.stderr)
        return 2

    detail = {}
    if any(entry["lines"] is not None for entry in limits):
        detail_path = os.environ.get("COVERAGE_DETAIL") or os.path.join(
            os.path.dirname(report_path), DETAIL
        )
        if os.path.exists(detail_path):
            try:
                with open(detail_path, encoding="utf-8") as handle:
                    detail = json.load(handle)
            except (OSError, json.JSONDecodeError):
                detail = {}

    short = []
    accepted = []
    considered = set()
    located_hits = []
    for name in sorted(entries):
        for measure in MEASURES:
            covered, total = entries[name].get(measure, (0, 0))
            if not total or covered >= total:
                continue
            entries_for = [e for e in limits if e["measure"] == measure and matches(name, e["file"])]
            whole = [e for e in entries_for if e["lines"] is None]
            located = [e for e in entries_for if e["lines"] is not None]
            if whole:
                accepted.append((name, measure, covered, total, whole[0]))
                considered.add((name, measure))
                continue
            if located:
                where = uncovered_lines(detail, name, measure, browser)
                if where is None:
                    print(
                        "coverage gate: %s is listed with a location but no json report names its lines; "
                        "run c8 with --reporter=json and pass --detail" % name
                    )
                    return 2
                outside = sorted(
                    line
                    for line in where
                    if not any(e["lines"][0] <= line <= e["lines"][1] for e in located)
                )
                for e in located:
                    if any(e["lines"][0] <= line <= e["lines"][1] for line in where):
                        located_hits.append((name, measure, e))
                if not outside:
                    for e in located:
                        accepted.append((name, measure, covered, total, e))
                    considered.add((name, measure))
                    continue
                short.append((name, measure, covered, total, outside))
                considered.add((name, measure))
                continue
            short.append((name, measure, covered, total, None))
            considered.add((name, measure))

    # An entry whose figure is whole now is a stale exclusion, and a stale
    # exclusion reads as a gap that is still open when it is not.
    stale = [
        entry
        for entry in limits
        if not any(m == entry["measure"] and matches(name, entry["file"]) for name, m in considered)
    ]

    print("measured files (%d)" % len(entries))
    for name in from_browser:
        print("  measured in a browser: %s" % name)
    for measure in MEASURES:
        covered, total = totals.get(measure, (0, 0))
        print(
            "  %-11s %9d/%-9d %s"
            % (measure.lower(), covered, total, percent(covered, total))
        )
    print()

    # Printed on every run, green or red: an accepted gap nobody sees is a gap.
    for name, measure, covered, total, entry in accepted:
        where = entry["lines"]
        print(
            "accepted gap: %-11s %d of %d   %s%s"
            % (
                measure.lower(),
                covered,
                total,
                name,
                " (line %d)" % where[0] if where and where[0] == where[1] else
                " (lines %d-%d)" % where if where else "",
            )
        )
        print("  why:   %s" % entry["why"])
        print("  proof: %s" % entry["proof"])
    for name, measure, entry in located_hits:
        start, end = entry["lines"]
        print(
            "accepted line: %-11s line %s   %s"
            % (measure.lower(), start if start == end else "%d-%d" % (start, end), name)
        )
        print("  why:   %s" % entry["why"])
        print("  proof: %s" % entry["proof"])
    if accepted or located_hits:
        print()

    for entry in stale:
        where = entry["lines"]
        print(
            "coverage gate: %s %s is listed in %s but %s now; remove the entry"
            % (
                entry["file"],
                entry["measure"],
                os.path.basename(limits_path),
                "line %d is covered" % where[0] if where and where[0] == where[1]
                else "lines %d-%d are covered" % where if where
                else "is at 100",
            )
        )
    if stale:
        print(
            "coverage gate: FAILED - %d stale limit%s; an exclusion that is no longer needed "
            "must not stay in the file" % (len(stale), "" if len(stale) == 1 else "s")
        )
        return 1

    if not short:
        print(
            "coverage gate: PASSED - every file is at 100 on every measure"
            + (
                " (%d accepted gap%s listed and printed above)"
                % (len(accepted), "" if len(accepted) == 1 else "s")
                if accepted
                else ""
            )
        )
        return 0

    print(
        "short: %d figure%s across %d file%s"
        % (
            len(short),
            "" if len(short) == 1 else "s",
            len({s[0] for s in short}),
            "" if len({s[0] for s in short}) == 1 else "s",
        )
    )
    for name, measure, covered, total, outside in short[:max_short]:
        print("  %-11s %d of %d   %s" % (measure.lower(), covered, total, name))
        if outside:
            print("      not listed: line%s %s" % ("" if len(outside) == 1 else "s", ", ".join(str(n) for n in outside)))
    if len(short) > max_short:
        print("  ... and %d more" % (len(short) - max_short))
    print()
    if report_only:
        # The 100 goal, printed and not failed: the gate is ci/coverage_ratchet.py, held to the
        # best this repository has recorded. This step still fails for a missing or unreadable
        # report, which the ratchet does not check.
        print(
            "coverage goal: %d figure%s short of 100, printed and not failed"
            % (len(short), "" if len(short) == 1 else "s")
        )
        return 0
    print(
        "coverage gate: FAILED - %d figure%s short; every one of them has to reach "
        "100 before this gate is green" % (len(short), "" if len(short) == 1 else "s")
    )
    return 1


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--report",
        default=DEFAULT_REPORT,
        help="path to c8's json-summary report (default: %s)" % DEFAULT_REPORT,
    )
    parser.add_argument(
        "--report-only",
        action="store_true",
        help="print the 100 goal without failing on it; a missing or unreadable report still fails",
    )
    parser.add_argument(
        "--totals-json",
        action="store_true",
        help="print the four measures in this gate's scope as JSON and exit 0; the ratchet "
             "reads this so the floor and the recorded point share one scope",
    )
    parser.add_argument(
        "--max-short",
        type=int,
        default=60,
        help="how many short figures to list (default: 60)",
    )
    args = parser.parse_args(argv)
    if args.totals_json:
        if not os.path.exists(args.report):
            print("coverage gate: no report at %s" % args.report, file=sys.stderr)
            return 2
        try:
            _entries, totals = load(args.report)
        except (json.JSONDecodeError, ValueError) as error:
            print("coverage gate: %s is not a readable coverage report: %s"
                  % (args.report, error), file=sys.stderr)
            return 2
        print(json.dumps(totals_json(totals), sort_keys=True))
        return 0
    return gate(args.report, args.max_short, args.report_only)


if __name__ == "__main__":
    sys.exit(main())
