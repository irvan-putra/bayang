// Coverage a source can describe: the page's own files, instrumented before the
// browser runs them.
//
// V8 coverage - page.coverage, and Profiler.startPreciseCoverage under it - has no
// branch model. It reports a range only for the arm that did not run, so one test
// reports the arm it skipped, the next reports the other, and merging by location
// keeps both at zero: a branch both tests took reads as uncovered (#25). istanbul's
// instrumenter reads the source, so every arm and every function exists whether or
// not it ran, and the maps are the same from one slice to the next.
//
// The hook is a route. The page still asks for the file by its own URL, so the
// report is keyed by the path the gate reads, and the route answers with the
// instrumented source. The page, the tools and the harness page do not change.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createInstrumenter } = require('istanbul-lib-instrument');

/** The source with its coverage counters in it, keyed to the file's own path. */
export function instrument(file, source = fs.readFileSync(file, 'utf8')) {
  return createInstrumenter({ esModules: false, produceSourceMap: false }).instrumentSync(source, file);
}

/**
 * Whether a path is one of the measured files: a root itself, or a file under one.
 * The gate does not measure the tests themselves (ci/check-coverage.py excludes
 * tools/test), so the browser must not add them to its figures either.
 * @param {string} file
 * @param {string[]} roots
 * @returns {boolean}
 */
export function underRoots(file, roots) {
  const root = roots.find((candidate) => file === candidate || file.startsWith(candidate + path.sep));
  if (!root) return false;
  return !path.relative(root, file).split(path.sep).includes('test');
}

/**
 * Answer every script request under the roots with its instrumented source.
 * @param {any} page a Playwright page
 * @param {string[]} roots
 * @returns {Promise<void>}
 */
export async function instrumentPage(page, roots) {
  await page.route('**/*.js', async (route) => {
    const url = route.request().url();
    if (!url.startsWith('file://')) return route.continue();
    const file = fileURLToPath(url.split('?')[0]);
    if (!underRoots(file, roots)) return route.continue();
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: instrument(file) });
  });
}

/** istanbul's per-file coverage ({ s, f, b }) as the summary shape the gate reads. */
export function summaryOf(coverage) {
  const count = (counts) => ({ covered: counts.filter((n) => n > 0).length, total: counts.length });
  const shortBranches = Object.entries(coverage.branchMap)
    .filter(([key]) => coverage.b[key].some((n) => n === 0))
    .map(([, branch]) => branch.loc.start.line)
    .sort((a, b) => a - b);
  const statements = count(Object.values(coverage.s));
  const functions = count(Object.values(coverage.f));
  const branches = count(Object.values(coverage.b).flat());
  const pct = (c) => (c.total ? Math.round((c.covered / c.total) * 10000) / 100 : 100);
  return {
    statements: { ...statements, pct: pct(statements) },
    branches: { ...branches, pct: pct(branches) },
    functions: { ...functions, pct: pct(functions) },
    lines: { ...statements, pct: pct(statements) },
    shortBranches,
  };
}

const keysOf = (map) => Object.keys(map).join(',');

/**
 * Two coverages of one file as one, keeping the higher count per measure. The maps
 * come from the same source, so the same key is the same place: an index merge is
 * exact here, where merging V8's ranges by location was not (#24, #25).
 * @param {any} a
 * @param {any} b
 * @returns {any}
 */
export function mergeCoverage(a, b) {
  if (keysOf(a.statementMap) !== keysOf(b.statementMap) || keysOf(a.fnMap) !== keysOf(b.fnMap) || keysOf(a.branchMap) !== keysOf(b.branchMap)) {
    throw new Error(`cannot merge ${a.path}: the two runs were instrumented from different sources`);
  }
  // the guard above is what lets this be a plain index merge: the same keys in the
  // same order means the same place, and the same number of arms on each branch
  const merge = (x, y) => {
    const out = {};
    for (const key of Object.keys(x)) {
      out[key] = Array.isArray(x[key]) ? x[key].map((n, i) => Math.max(n, y[key][i])) : Math.max(x[key], y[key]);
    }
    return out;
  };
  return { path: a.path, statementMap: a.statementMap, fnMap: a.fnMap, branchMap: a.branchMap, s: merge(a.s, b.s), f: merge(a.f, b.f), b: merge(a.b, b.b) };
}

/**
 * What the page measured, as the gate's summaries, keyed by the file's own path.
 * The raw coverage rides along (not enumerable, so it cannot reach the report) for
 * record() to merge across the tests that measured the same file.
 * @param {any} page a Playwright page
 * @param {string[]} roots
 * @returns {Promise<any>}
 */
export async function collectCoverage(page, roots) {
  const all = await page.evaluate(() => (window.__coverage__ ? JSON.parse(JSON.stringify(window.__coverage__)) : {}));
  const measured = {};
  for (const [file, coverage] of Object.entries(all)) {
    if (!underRoots(file, roots)) continue;
    const summary = summaryOf(coverage);
    Object.defineProperty(summary, 'raw', { value: coverage, enumerable: false });
    measured[file] = summary;
  }
  return measured;
}
