// coverage.mjs: the browser-side coverage the tools collect from a piece's page.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { TOOLS, tmp } from './helpers.mjs';
import { startCoverage, writeCoverage, mergePerTool } from '../coverage.mjs';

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

test('coverage: only file:// scripts under the given roots are counted, and the report goes where COVERAGE_OUT says', async () => {
  const dir = tmp();
  fs.mkdirSync(dir, { recursive: true });
  const measured = path.join(dir, 'scenes.js');
  fs.writeFileSync(measured, 'export const a = 1;\nexport const b = 2;\n');
  const outside = path.join(tmp(), 'other.js');
  fs.writeFileSync(outside, 'export const c = 3;\n');
  const out = path.join(tmp(), 'browser.json');
  const whole = (file) => [{
    functionName: '',
    isBlockCoverage: true,
    ranges: [{ startOffset: 0, endOffset: fs.readFileSync(file, 'utf8').length, count: 1 }],
  }];
  const page = stubPage([
    { url: `file://${measured}`, functions: whole(measured) },
    { url: 'https://cdn.example/x.js', functions: whole(measured) },
    { url: '', functions: whole(measured) },
    { url: `file://${outside}`, functions: whole(outside) },
  ]);
  const before = process.env.COVERAGE_OUT;
  process.env.COVERAGE_OUT = out;
  try {
    await writeCoverage(page, 'still', [dir]);
  } finally {
    if (before === undefined) delete process.env.COVERAGE_OUT; else process.env.COVERAGE_OUT = before;
  }
  const doc = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(Object.keys(doc), [measured]);
  assert.ok(doc[measured].statements.total > 0, 'the script has statements');
  assert.equal(doc[measured].statements.covered, doc[measured].statements.total);
});

test('coverage: a second run keeps the larger count per file', async () => {
  const dir = tmp();
  fs.mkdirSync(dir, { recursive: true });
  const measured = path.join(dir, 'a.js');
  fs.writeFileSync(measured, 'export const a = 1;\nexport const b = 2;\n');
  const length = fs.readFileSync(measured, 'utf8').length;
  const out = path.join(tmp(), 'browser.json');
  const before = process.env.COVERAGE_OUT;
  process.env.COVERAGE_OUT = out;
  try {
    await writeCoverage(stubPage([{
      url: `file://${measured}`,
      functions: [{ functionName: '', isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: length, count: 1 }] }],
    }]), 'first', [dir]);
    await writeCoverage(stubPage([{
      url: `file://${measured}`,
      functions: [{ functionName: '', isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: length, count: 0 }] }],
    }]), 'second', [dir]);
  } finally {
    if (before === undefined) delete process.env.COVERAGE_OUT; else process.env.COVERAGE_OUT = before;
  }
  const doc = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(doc[measured].statements.covered, doc[measured].statements.total);
});

test('coverage: every per-tool report is folded into the one the gate reads, and removed', async () => {
  const dir = tmp();
  fs.mkdirSync(dir, { recursive: true });
  const report = path.join(tmp(), 'coverage-browser.json');
  const script = '/piece/pieces/grow/src/scenes.js';
  const measure = (covered, total) => ({ covered, total, pct: Math.round((10000 * covered) / total) / 100 });
  fs.writeFileSync(path.join(dir, 'coverage-browser-still.json'), JSON.stringify({
    [script]: { statements: measure(1, 4), branches: measure(0, 2), functions: measure(1, 2), lines: measure(1, 4) },
  }));
  fs.writeFileSync(path.join(dir, 'coverage-browser-review.json'), JSON.stringify({
    [script]: { statements: measure(3, 4), branches: measure(2, 2), functions: measure(1, 2), lines: measure(3, 4) },
  }));
  const before = process.env.BROWSER_REPORT;
  process.env.BROWSER_REPORT = report;
  let result;
  try {
    result = mergePerTool([dir]);
  } finally {
    if (before === undefined) delete process.env.BROWSER_REPORT; else process.env.BROWSER_REPORT = before;
  }
  const doc = JSON.parse(fs.readFileSync(report, 'utf8'));
  assert.equal(result.read.length, 2);
  assert.deepEqual(doc[script].statements, { covered: 3, total: 4, pct: 75 });
  assert.deepEqual(doc[script].branches, { covered: 2, total: 2, pct: 100 });
  assert.deepEqual(fs.readdirSync(dir), [], 'the folded reports are removed');
});

test('coverage: the tests themselves are not measured, even from the tools tree', async () => {
  const dir = tmp();
  const tests = path.join(dir, 'test');
  fs.mkdirSync(tests, { recursive: true });
  const harness = path.join(tests, 'harness.js');
  fs.writeFileSync(harness, 'export const a = 1;\n');
  const out = path.join(tmp(), 'browser.json');
  const before = process.env.COVERAGE_OUT;
  process.env.COVERAGE_OUT = out;
  try {
    await writeCoverage(stubPage([{
      url: `file://${harness}`,
      functions: [{ functionName: '', isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: 16, count: 1 }] }],
    }]), 'harness', [dir]);
  } finally {
    if (before === undefined) delete process.env.COVERAGE_OUT; else process.env.COVERAGE_OUT = before;
  }
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(out, 'utf8'))), []);
});

test('coverage: a report that will not parse is treated as empty, not a crash', async () => {
  const dir = tmp();
  fs.mkdirSync(dir, { recursive: true });
  const report = path.join(tmp(), 'coverage-browser.json');
  fs.writeFileSync(report, 'not json');
  fs.writeFileSync(path.join(dir, 'coverage-browser-still.json'), JSON.stringify({
    '/piece/a.js': {
      statements: { covered: 1, total: 2, pct: 50 },
      branches: { covered: 0, total: 0, pct: 100 },
      functions: { covered: 1, total: 1, pct: 100 },
      lines: { covered: 1, total: 2, pct: 50 },
    },
  }));
  const before = process.env.BROWSER_REPORT;
  process.env.BROWSER_REPORT = report;
  try {
    mergePerTool([dir, path.join(tmp(), 'missing')]);
  } finally {
    if (before === undefined) delete process.env.BROWSER_REPORT; else process.env.BROWSER_REPORT = before;
  }
  const doc = JSON.parse(fs.readFileSync(report, 'utf8'));
  assert.deepEqual(doc['/piece/a.js'].statements, { covered: 1, total: 2, pct: 50 });
});

test('coverage: running the module folds the reports and names them', () => {
  const dir = tmp();
  fs.mkdirSync(dir, { recursive: true });
  const report = path.join(tmp(), 'coverage-browser.json');
  fs.writeFileSync(path.join(dir, 'coverage-browser-review.json'), JSON.stringify({
    '/piece/b.js': {
      statements: { covered: 2, total: 2, pct: 100 },
      branches: { covered: 1, total: 1, pct: 100 },
      functions: { covered: 1, total: 1, pct: 100 },
      lines: { covered: 2, total: 2, pct: 100 },
    },
  }));
  const run = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'coverage.mjs'), dir], {
    encoding: 'utf8',
    env: { ...process.env, BROWSER_REPORT: report },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /folded 1 per-tool report/);
  assert.match(run.stdout, /coverage-browser-review\.json/);
  assert.ok(JSON.parse(fs.readFileSync(report, 'utf8'))['/piece/b.js']);
});

test('coverage: a measure missing from one report keeps the other report\'s figures', async () => {
  const dir = tmp();
  fs.mkdirSync(dir, { recursive: true });
  const report = path.join(tmp(), 'coverage-browser.json');
  const script = '/piece/c.js';
  fs.writeFileSync(path.join(dir, 'coverage-browser-still.json'), JSON.stringify({
    [script]: { statements: { covered: 1, total: 2, pct: 50 } },
  }));
  fs.writeFileSync(path.join(dir, 'coverage-browser-review.json'), JSON.stringify({
    [script]: {
      statements: { covered: 2, total: 2, pct: 100 },
      branches: { covered: 1, total: 1, pct: 100 },
    },
  }));
  const before = process.env.BROWSER_REPORT;
  process.env.BROWSER_REPORT = report;
  try {
    mergePerTool([dir]);
  } finally {
    if (before === undefined) delete process.env.BROWSER_REPORT; else process.env.BROWSER_REPORT = before;
  }
  const doc = JSON.parse(fs.readFileSync(report, 'utf8'));
  assert.deepEqual(doc[script].statements, { covered: 2, total: 2, pct: 100 });
  assert.deepEqual(doc[script].branches, { covered: 1, total: 1, pct: 100 });
});

// The four arms nothing took: no COVERAGE_OUT, no BROWSER_REPORT, no roots given,
// and a root that is not there. Each is a default a run without the CI environment
// would take, so the paths are the repository's own.
test('coverage: with no environment set, the defaults are the repository root and a root that is not there is skipped', async () => {
  const repo = path.resolve(TOOLS, '../../../../..');
  const out = path.join(repo, 'coverage-browser-noenv.json');
  const report = path.join(repo, 'coverage', 'coverage-browser.json');
  const hadOut = process.env.COVERAGE_OUT, hadReport = process.env.BROWSER_REPORT;
  const previous = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : null;
  const dir = tmp();
  const measured = path.join(dir, 'scenes.js');
  fs.writeFileSync(measured, 'export const a = 1;\n');
  const page = stubPage([entry('file://' + measured, [[1]])]);
  try {
    delete process.env.COVERAGE_OUT;
    await writeCoverage(page, 'noenv', [dir]);
    assert.ok(fs.existsSync(out), 'the default report path is the repository root');

    delete process.env.BROWSER_REPORT;
    const folded = mergePerTool([]);
    assert.equal(folded.report, report, 'the default report is coverage/coverage-browser.json');
    assert.deepEqual(fs.readdirSync(repo).filter((n) => /^coverage-browser-.+\.json$/.test(n)), [], 'the per-tool report was folded and removed');

    process.env.BROWSER_REPORT = path.join(tmp(), 'browser.json');
    const skipped = mergePerTool([path.join(tmp(), 'not-here')]);
    assert.deepEqual(skipped.read, [], 'a root that does not exist is skipped, not a crash');
  } finally {
    if (hadOut === undefined) delete process.env.COVERAGE_OUT; else process.env.COVERAGE_OUT = hadOut;
    if (hadReport === undefined) delete process.env.BROWSER_REPORT; else process.env.BROWSER_REPORT = hadReport;
    if (fs.existsSync(out)) fs.rmSync(out);
    if (previous !== null) fs.writeFileSync(report, previous);
  }
});
