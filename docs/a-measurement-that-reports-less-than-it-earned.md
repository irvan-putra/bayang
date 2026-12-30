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

## bayang: a report that kept only the last test's slice, and regions that lie

The tell, first: `record()` wrote the summaries of whichever test measured the file last, so the
same file read differently depending on test order. The tell, second: after merging a run's
slices by source location, five locations still read zero that provably run - a canvas context,
a page global, a pixel-data loop, and two page globals again.

The fix: merge a run's slices by location, then instrument the page from the source so every
branch point exists whether or not it ran. The merge landed; the instrumenter is #25.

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
