// The suite's entry point: every test file, in one process, so c8 sees the
// child processes the tests spawn as well as the test process itself.
//
// The regression test for the export mux runs first as its own child: it calls
// process.exit at the end, which would end this process too.
import { spawnSync } from 'node:child_process';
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
mergePerTool();
