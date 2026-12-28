// coverage.mjs: the browser-side coverage the tools collect from a piece's page.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tmp } from './helpers.mjs';
import { startCoverage, writeCoverage } from '../coverage.mjs';

function stubPage(entries) {
  const calls = [];
  return {
    calls,
    coverage: {
      async startJSCoverage(options) { calls.push(['start', options]); },
      async stopJSCoverage() { calls.push(['stop']); return entries; },
    },
  };
}

const entry = (url, ranges) => ({ url, functions: ranges.map(([count]) => ({ ranges: [{ count }] })) });

test('coverage: the page starts coverage without resetting on navigation', async () => {
  const page = stubPage([]);
  await startCoverage(page);
  assert.deepEqual(page.calls[0], ['start', { resetOnNavigation: false }]);
});

test('coverage: only file:// scripts are counted, and the report is written where COVERAGE_OUT says', async () => {
  const out = path.join(tmp(), 'browser.json');
  const page = stubPage([
    entry('file:///piece/pieces/grow/src/scenes.js', [[1], [0], [3]]),
    entry('https://cdn.example/x.js', [[1]]),
    entry('', [[1]]),
    entry('file:///piece/pieces/grow/src/score.js', [[0]]),
  ]);
  const before = process.env.COVERAGE_OUT;
  process.env.COVERAGE_OUT = out;
  try {
    await writeCoverage(page, 'still');
  } finally {
    if (before === undefined) delete process.env.COVERAGE_OUT; else process.env.COVERAGE_OUT = before;
  }
  const doc = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(doc.files.map((f) => f.file).sort(), ['src/scenes.js', 'src/score.js']);
  const scenes = doc.files.find((f) => f.file === 'src/scenes.js');
  assert.deepEqual({ covered: scenes.covered, total: scenes.total }, { covered: 2, total: 3 });
  assert.equal(doc.files.find((f) => f.file === 'src/score.js').covered, 0);
});

test('coverage: a second run keeps the larger count per file', async () => {
  const out = path.join(tmp(), 'browser.json');
  const before = process.env.COVERAGE_OUT;
  process.env.COVERAGE_OUT = out;
  try {
    await writeCoverage(stubPage([entry('file:///p/one/a.js', [[1], [1]])]), 'first');
    await writeCoverage(stubPage([entry('file:///p/one/a.js', [[1], [0], [0]])]), 'second');
  } finally {
    if (before === undefined) delete process.env.COVERAGE_OUT; else process.env.COVERAGE_OUT = before;
  }
  const doc = JSON.parse(fs.readFileSync(out, 'utf8'));
  const a = doc.files.find((f) => f.file === 'one/a.js');
  assert.deepEqual({ covered: a.covered, total: a.total }, { covered: 2, total: 3 });
});
