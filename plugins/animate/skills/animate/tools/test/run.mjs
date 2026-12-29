// The suite's entry point: every test file, in one process, so c8 sees the
// child processes the tests spawn as well as the test process itself.
//
// The regression test for the export mux runs first as its own child: it calls
// process.exit at the end, which would end this process too.
import { spawnSync } from 'node:child_process';
import { after } from 'node:test';
import path from 'node:path';
import { HERE } from './helpers.mjs';
import { mergePerTool } from '../coverage.mjs';

const mux = spawnSync(process.execPath, [path.join(HERE, 'mux-audio-length.test.mjs')], { stdio: 'inherit' });
if (mux.status !== 0) process.exitCode = mux.status ?? 1;

for (const name of [
  'beats', 'browser', 'build', 'capture', 'compare', 'coverage', 'framehash', 'gallery',
  'export', 'gpu', 'grow', 'page', 'page-review', 'pieces', 'refs', 'review', 'still', 'storyboard',
  'textcheck', 'tile', 'voice',
]) {
  await import(`./${name}.test.mjs`);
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
after(() => {
  mergePerTool();
});
