// coverage.mjs and page-instrument.mjs: the browser-side coverage the tools collect
// from a piece's page, and the instrumenter that makes it a statement about the source.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { TOOLS, tmp } from './helpers.mjs';
import { startCoverage, writeCoverage, mergePerTool } from '../coverage.mjs';
import { collectCoverage, instrument, mergeCoverage, summaryOf, underRoots } from '../page-instrument.mjs';

// A page that answers with the coverage a browser would have written, and records the
// route it was given. The route itself is exercised through the fake requests below.
function stubPage(coverage = {}) {
  const calls = [];
  return {
    calls,
    async route(pattern, handler) { calls.push(['route', pattern]); this.handler = handler; },
    async evaluate() { calls.push(['evaluate']); return JSON.parse(JSON.stringify(coverage)); },
  };
}

// one request the page made, and the three answers a route can give it
const request = (url) => ({
  continued: false,
  answered: null,
  request: () => ({ url: () => url }),
  continue() { this.continued = true; return 'continued'; },
  fulfill(answer) { this.answered = answer; return answer; },
});

// real istanbul coverage for a source, by running its instrumented form in node
function coverageOf(file, source) {
  new Function(instrument(file, source))();
  return globalThis.__coverage__[file];
}

const TWO_ARMS = 'const a = 1;\nif (a) { globalThis.__seen = true; }\n';

test('page-instrument: the instrumented source counts every arm, whether or not it ran', () => {
  const file = path.join(tmp(), 'two-arms.js');
  const summary = summaryOf(coverageOf(file, TWO_ARMS));
  assert.deepEqual(summary.branches, { covered: 1, total: 2, pct: 50 });
  assert.equal(summary.statements.covered, summary.statements.total, 'every statement ran');
  assert.deepEqual(summary.shortBranches, [2], 'the arm that did not run is named by line');
});

test('page-instrument: a source with no branches reads as 100 percent of nothing', () => {
  const file = path.join(tmp(), 'no-arms.js');
  const summary = summaryOf(coverageOf(file, 'const a = 1;\n'));
  assert.deepEqual(summary.branches, { covered: 0, total: 0, pct: 100 });
  assert.deepEqual(summary.shortBranches, []);
});

test('page-instrument: a file is measured as a root, under one, and never under a test directory', () => {
  const dir = tmp();
  const measured = path.join(dir, 'a.js');
  assert.equal(underRoots(measured, [measured]), true, 'the file itself is a root');
  assert.equal(underRoots(measured, [dir]), true, 'a file under a root is measured');
  assert.equal(underRoots(measured, [path.join(dir, 'other')]), false, 'a file outside the roots is not');
  assert.equal(underRoots(path.join(dir, 'test', 'harness.js'), [dir]), false, 'the tests themselves are not measured');
  assert.equal(underRoots(`${dir}x/a.js`, [dir]), false, 'a root that only shares a prefix is not the root');
});

test('page-instrument: the route instruments a measured script and lets every other request through', async () => {
  const dir = tmp();
  fs.mkdirSync(dir, { recursive: true });
  const measured = path.join(dir, 'scenes.js');
  fs.writeFileSync(measured, TWO_ARMS);
  const outside = path.join(tmp(), 'other.js');
  fs.writeFileSync(outside, 'const c = 3;\n');
  const page = stubPage();
  await startCoverage(page, [dir]);
  assert.deepEqual(page.calls[0], ['route', '**/*.js'], 'the page is given one route for its scripts');

  const cdn = request('https://cdn.example/x.js');
  assert.equal(await page.handler(cdn), 'continued', 'a script from the network is not ours to change');
  assert.equal(await page.handler(request(`file://${outside}`)), 'continued', 'a file outside the roots is left alone');
  assert.equal(await page.handler(request(`file://${path.join(dir, 'test', 'harness.js')}`)), 'continued', 'a test harness is left alone');

  const answer = await page.handler(request(`file://${measured}?v=2`));
  assert.equal(answer.status, 200);
  assert.equal(answer.contentType, 'application/javascript');
  assert.match(answer.body, /__coverage__/, 'the browser is given the instrumented source');
  assert.ok(answer.body.length > fs.readFileSync(measured, 'utf8').length, 'and it carries the counters');
});

test('page-instrument: the instrumented source the route hands the page reports what it ran', async () => {
  const dir = tmp();
  fs.mkdirSync(dir, { recursive: true });
  const measured = path.join(dir, 'scenes.js');
  fs.writeFileSync(measured, TWO_ARMS);
  const page = stubPage();
  await startCoverage(page, [dir]);
  const answer = await page.handler(request(`file://${measured}`));
  new Function(answer.body)();
  const summary = summaryOf(globalThis.__coverage__[measured]);
  assert.deepEqual(summary.branches, { covered: 1, total: 2, pct: 50 });
});

test('page-instrument: only the files under the roots reach the report, and each carries its raw coverage', async () => {
  const dir = tmp();
  fs.mkdirSync(dir, { recursive: true });
  const measured = path.join(dir, 'scenes.js');
  const outside = path.join(tmp(), 'other.js');
  const coverage = coverageOf(measured, TWO_ARMS);
  const page = stubPage({ [measured]: coverage, [outside]: coverage, [path.join(dir, 'test', 'harness.js')]: coverage });
  const got = await collectCoverage(page, [dir]);
  assert.deepEqual(Object.keys(got), [measured]);
  assert.equal(got[measured].statements.covered, got[measured].statements.total);
  assert.equal(Object.keys(got[measured]).includes('raw'), false, 'the raw coverage cannot reach the report');
  assert.deepEqual(got[measured].raw.statementMap, coverage.statementMap, 'and is carried for the merge');
});

test('page-instrument: a page that never loaded a measured file reports nothing', async () => {
  assert.deepEqual(await collectCoverage(stubPage(), [tmp()]), {});
});

test('page-instrument: two slices of one file merge by index, and two sources refuse to', () => {
  const file = path.join(tmp(), 'two-arms.js');
  const ran = coverageOf(file, TWO_ARMS);
  const notRun = coverageOf(file, 'const a = 1;\nif (a) { globalThis.__seen = false; }\n'.replace('a = 1', 'a = 0'));
  const merged = mergeCoverage(ran, notRun);
  assert.ok(Object.values(merged.b).flat().every((n) => n > 0), 'each arm is covered by the slice that ran it');
  assert.ok(Object.values(merged.s).every((n) => n > 0), 'and so is every statement');
  const other = coverageOf(path.join(tmp(), 'other.js'), 'const b = 2;\n');
  assert.throws(() => mergeCoverage(ran, other), /instrumented from different sources/);
});

test('coverage: the page is given the instrumenting route before anything loads', async () => {
  const page = stubPage();
  await startCoverage(page);
  assert.deepEqual(page.calls[0], ['route', '**/*.js']);
});

test('coverage: only files under the given roots are counted, and the report goes where COVERAGE_OUT says', async () => {
  const dir = tmp();
  fs.mkdirSync(dir, { recursive: true });
  const measured = path.join(dir, 'scenes.js');
  fs.writeFileSync(measured, 'export const a = 1;\nexport const b = 2;\n');
  const outside = path.join(tmp(), 'other.js');
  const out = path.join(tmp(), 'browser.json');
  const coverage = coverageOf(measured, TWO_ARMS);
  const page = stubPage({ [measured]: coverage, [outside]: coverage });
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
  fs.writeFileSync(measured, TWO_ARMS);
  const out = path.join(tmp(), 'browser.json');
  const ran = coverageOf(measured, TWO_ARMS);
  const skipped = coverageOf(path.join(dir, 'b.js'), 'const a = 1;\nif (a) { globalThis.__seen = false; }\n'.replace('a = 1', 'a = 0'));
  const before = process.env.COVERAGE_OUT;
  process.env.COVERAGE_OUT = out;
  try {
    await writeCoverage(stubPage({ [measured]: ran }), 'first', [dir]);
    await writeCoverage(stubPage({ [measured]: skipped }), 'second', [dir]);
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
    await writeCoverage(stubPage({ [harness]: coverageOf(harness, 'const a = 1;\n') }), 'harness', [dir]);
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

// The arms nothing took: no COVERAGE_OUT, no BROWSER_REPORT, no roots given, and a
// root that is not there. Each is a default a run without the CI environment would
// take, so the paths are the repository's own.
test('coverage: with no environment set, the defaults are the repository root and a root that is not there is skipped', async () => {
  const repo = path.resolve(TOOLS, '../../../../..');
  const out = path.join(repo, 'coverage-browser-noenv.json');
  const report = path.join(repo, 'coverage', 'coverage-browser.json');
  const hadOut = process.env.COVERAGE_OUT, hadReport = process.env.BROWSER_REPORT;
  const previous = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : null;
  const dir = tmp();
  const measured = path.join(dir, 'scenes.js');
  fs.writeFileSync(measured, 'export const a = 1;\n');
  const page = stubPage({ [measured]: coverageOf(measured, 'const a = 1;\n') });
  try {
    delete process.env.COVERAGE_OUT;
    await writeCoverage(page, 'noenv');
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
