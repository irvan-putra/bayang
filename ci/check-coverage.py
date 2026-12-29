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
import os
import sys

MEASURES = ("statements", "branches", "functions", "lines")

DEFAULT_REPORT = os.path.join("coverage", "coverage-summary.json")
# The piece's own source runs in a browser, where node's coverage cannot see it.
# tools/test/pieces.test.mjs measures it there and writes this file; when it is
# present its figures replace the node ones for the files it names.
BROWSER_REPORT = "coverage-browser.json"
LIMITS = "coverage-limits.json"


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
        return entries, totals, []
    with open(path, encoding="utf-8") as handle:
        browser = json.load(handle)
    replaced = []
    for name, summary in browser.items():
        if name == "total":
            continue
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
    return entries, totals, sorted(replaced)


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
        return {}
    with open(path, "r", encoding="utf-8") as handle:
        document = json.load(handle)
    limits = {}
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
        limits[(entry["file"], entry["measure"])] = entry
    return limits


def matches(name, file):
    """A report names an absolute path; a limits entry names the repo-relative one."""
    return name == file or name.endswith(os.sep + file)


def gate(report_path, max_short):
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

    entries, totals, from_browser = merge_browser(
        entries, totals, os.path.join(os.path.dirname(report_path), BROWSER_REPORT)
    )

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

    limits_path = os.environ.get("COVERAGE_LIMITS") or os.path.join(root, "ci", LIMITS)
    try:
        limits = load_limits(limits_path)
    except (OSError, json.JSONDecodeError, ValueError) as error:
        print("coverage gate: %s is not a usable limits file: %s" % (limits_path, error), file=sys.stderr)
        print("coverage gate: FAILED - a limits file that cannot be read hides every gap it names", file=sys.stderr)
        return 2

    short = []
    accepted = []
    for name in sorted(entries):
        for measure in MEASURES:
            covered, total = entries[name].get(measure, (0, 0))
            if not total or covered >= total:
                continue
            entry = next((e for (f, m), e in limits.items() if m == measure and matches(name, f)), None)
            if entry:
                accepted.append((name, measure, covered, total, entry))
            else:
                short.append((name, measure, covered, total))

    # An entry whose figure is whole now is a stale exclusion, and a stale
    # exclusion reads as a gap that is still open when it is not.
    stale = [
        entry
        for (file, measure), entry in limits.items()
        if not any(matches(name, file) and m == measure for name, m, _, _, _ in accepted)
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
        print(
            "accepted gap: %-11s %d of %d   %s"
            % (measure.lower(), covered, total, name)
        )
        print("  why:   %s" % entry["why"])
        print("  proof: %s" % entry["proof"])
    if accepted:
        print()

    for entry in stale:
        print(
            "coverage gate: %s %s is listed in %s but is at 100 now; remove the entry"
            % (entry["file"], entry["measure"], os.path.basename(limits_path))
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
    for name, measure, covered, total in short[:max_short]:
        print("  %-11s %d of %d   %s" % (measure.lower(), covered, total, name))
    if len(short) > max_short:
        print("  ... and %d more" % (len(short) - max_short))
    print()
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
        "--max-short",
        type=int,
        default=60,
        help="how many short figures to list (default: 60)",
    )
    args = parser.parse_args(argv)
    return gate(args.report, args.max_short)


if __name__ == "__main__":
    sys.exit(main())
