// The suite's entry point: every test file, split into batches that each run in
// their own child process, so c8 sees every batch and the processes its tests
// spawn. The split lives here, not in the workflow: a workflow that knew how
// long a file takes would have to be edited every time a test grew, and the
// second chunk of the workflow's own split already stopped fitting one command
// when review.test.mjs reached 100 seconds on its own (2026-12-29).
//
// The regression test for the export mux runs first as its own child: it calls
// process.exit at the end, which would end this process too.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { HERE } from './helpers.mjs';
import { mergePerTool } from '../coverage.mjs';

const mux = spawnSync(process.execPath, [path.join(HERE, 'mux-audio-length.test.mjs')], { stdio: 'inherit' });
if (mux.status !== 0) process.exitCode = mux.status ?? 1;

// Batches of consecutive names, in the order they have always run: nothing is
// reordered, only cut. review is alone because it is the one file that takes
// longer than the rest of its neighbours together.
const CHUNKS = [
  ['beats', 'browser', 'build', 'capture', 'compare'],
  ['coverage', 'framehash', 'gallery', 'export', 'gpu'],
  ['grow', 'page', 'page-review', 'pieces', 'refs'],
  ['review'],
  ['still', 'storyboard', 'textcheck', 'tile', 'voice'],
];
const ALL = CHUNKS.flat();

const batchAt = process.argv.indexOf('--batch');
if (batchAt !== -1) {
  // A batch runs only its own files, and never folds: the fold is the parent's.
  for (const name of process.argv[batchAt + 1].split(',')) {
    if (!ALL.includes(name)) {
      console.error(`run.mjs: ${name} is not in the suite's list`);
      process.exitCode = 1;
      continue;
    }
    await import(`./${name}.test.mjs`);
  }
} else {
  let failed = 0;
  for (const chunk of CHUNKS) {
    const run = spawnSync(process.execPath, [path.join(HERE, 'run.mjs'), '--batch', chunk.join(',')], { stdio: 'inherit' });
    if (run.status !== 0) failed += 1;
  }
  if (failed) process.exitCode = 1;
  // Every batch has finished, so every browser report exists; this is the one
  // fold, and it happens here rather than in a workflow step.
  mergePerTool();
}

// Every tool that drove a browser wrote its own report; fold them into the one
// the gate reads, so no figure ends up written where nothing looks for it.
//
// In an after() hook, not here. node:test registers each file's tests when it is
// imported and runs them once this module's top-level code has finished, so a
// mergePerTool() call at the end of this file ran before a single test had
// executed: the fold found no per-tool reports, deleted nothing, and the reports
// the review and still passes wrote a moment later sat at the repository root
// until the gate refused them ("written but nothing folded it in", 2026-12-29).
// after() runs once every test in the process has finished, which is when the
// reports exist.
// The mux child has already run by this point, so its report is on disk too.

