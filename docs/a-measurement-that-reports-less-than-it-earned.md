# A measurement that reports less than it earned

A coverage report is read as a statement about the code. Sometimes it is only a statement about
the instrument. When that happens the report is not conservative, it is wrong, and the wrongness
looks exactly like a gap - so the first person to meet it writes a test for a path that is
already tested, and the second writes an exclusion for a line that runs.

Two repositories have hit this, in different instruments, with the same shape.

## The shape

Something in the pipeline decides which parts of a file exist to be counted. If that set is built
from what ran, rather than from the source, then:

- a part that never ran does not appear at all, so it cannot be counted as a gap;
- a part that ran can be reported at zero, so it appears as a gap it is not;
- and the denominator moves between runs of unchanged code, so two figures are not comparable.

The tell is the same in both cases: a location reported uncovered that you can prove ran. Prove
it by behaviour - an assertion that only passes if the arm executed - not by reading the code.

## sahut: blocks counted at zero while their ranges ran

The tell: the raw V8 blocks carry a function whose outer range has a large count while inner
ranges read zero with siblings reading hundreds. The smaller version of the same thing: a pass
drives an import that must refuse a half-readable copy file, the refusal is asserted from the
notice text, and the range the refusal runs through is still reported at zero - outer range
7499-8073 at count 1, inner range 8009-8072 at count 0, in the same report.

The fix: the region set has to come from the source. Until it does, a zero inside a block that
ran is not evidence that an arm did not run.

## bayang: the arm that ran is the arm the report leaves out

The tell, first: `record()` wrote the summaries of whichever test measured the file last, so the
same file read differently depending on test order. #24 fixed that by merging a run's slices by
source location.

The tell, second, and the one that matters: V8 reports a range only for the arm that did **not**
run in a slice, and never reports the arm that did. So a single slice reads "one branch, count 0"
for every conditional it half-took, and a merge by location unions two zeros.

Measured on `page/tile.js` line 38, one slice per test, then the same two slices merged:

- counts-renders test, the string arm ran: one branch, 38:141-147, count 0.
- determinism test, the `true` arm ran: one branch, 38:78-140, count 0.
- merged: 4/7 branches, with line 38 reading as two uncovered branches although both arms ran
  across the suite.

The same two tests through `istanbul-lib-instrument`: `[1,0]` and `[0,1]`, merged `[1,1]`, the file
at 4/4 branches. That is the proof the merge cannot supply: the region set has to come from the
source.

Two claims made here when this page was first written did not survive their own test, and are
corrected rather than softened. `page/textcheck.js` lines 43 and 50 were named as regions that run
and still report zero; they are the arms that did not run. With BRIDGES absent the zero sits at
43:51-60, the BRIDGES arm, and declaring `BRIDGES` moves it to 43:61-65, the `[]` arm. Line 50 is
the same: the zero is the `|| []` arm when a piece has shots, and the loop body when it has none.
`page/gpu.js` 9/10/12 and `page/export.js` 7 are genuine untaken arms as well. The instrument's
fault is not that it lies about an arm; it is that the arm that ran is absent, so the denominator
is not the source's.

The second hole is the bigger one: a function no test ever enters contributes no regions at all,
so it is invisible. `page/textcheck.js` reports 7 functions and 75 statements against 17 functions
and 133 statements in the source, and a nested function inside a function nothing enters takes its
statements and its arms out of the denominator entirely.

The fix is the instrumenter the first version of this page named, reached through a route:
`tools/page-instrument.mjs` answers the page's own request for the file with the instrumented
source, so the URL and the report keys stay the real paths, and every arm and function exists
whether or not the run reached it.

## A case that did not survive the check

An earlier draft of this page named a third repository whose coverage merge kept a range only
when its count went up. Checked against the source, no such merge exists: ambang's
tools/v8-coverage.cjs has merged per range with `Math.max` since its first commit, f8dc28b, with
the comment "a range is covered if it ever ran, in any load of the page", and daya, simak and
tengok do the same. The case was cut rather than softened, because a page whose first example a
reader can disprove teaches them to distrust the second.

## What to do when you meet it

1. Before writing a test for an uncovered location, prove the arm can be reached and check
   whether the region even appears in the run where it ran.
2. If it appears at zero in a run that ran it, stop. The report is wrong and a test will not move
   it. Write it down where the instrument is discussed, not in a test.
3. If a location is covered by one half of the suite and not the other, the missing half is a
   scenario, not a test. Different file, different reviewer.
4. Never write an exclusion for a line that runs. An entry on a live line is worse than a red
   gate, because it makes the gate lie quietly.
