// Coverage for the animate tools' browser runs.
//
// still.mjs, storyboard.mjs and export.mjs already launch Chromium and render a
// piece; this only switches coverage on for that page and writes what it
// collected, so the piece is measured by the run that already exists rather
// than by a second harness.
//
// The page is loaded from file://, so the scripts have no http origin: the
// filter is "anything that is a file on disk next to the piece", which is
// exactly the piece's own code.
//
// Usage inside a tool:
//   import { startCoverage, writeCoverage } from './coverage.mjs';
//   await startCoverage(page);      // right after newPage()
//   ...the tool's own work...
//   await writeCoverage(page, 'still');
//
// Each tool writes its own coverage-browser-<name>.json. `node coverage.mjs`
// folds every one of them into coverage/coverage-browser.json, which is the
// report the coverage gate reads.
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const v8toIstanbul = require('v8-to-istanbul');

/** A report already on disk, or {} when there is none or it will not parse. */
function readReport(file) {
  if (!fs.existsSync(file)) return {};
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

/**
 * Two reports of the same scripts as one, keeping the higher count per measure:
 * a script measured twice is covered where either run covered it.
 * @param {any} a
 * @param {any} b
 * @returns {any}
 */
export function fold(a, b) {
  const merged = { ...a };
  for (const [file, summary] of Object.entries(b)) {
    const previous = merged[file];
    if (!previous) { merged[file] = summary; continue; }
    const next = { ...previous };
    for (const measure of ['statements', 'branches', 'functions', 'lines']) {
      const x = previous[measure], y = summary[measure];
      if (!x || !y) continue;
      const total = Math.max(x.total, y.total);
      const covered = Math.max(x.covered, y.covered);
      next[measure] = { covered, total, pct: total ? Math.round((10000 * covered) / total) / 100 : 100 };
    }
    merged[file] = next;
  }
  return merged;
}

export async function startCoverage(page) {
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
}

export async function writeCoverage(page, name, roots = [here]) {
  const entries = await page.coverage.stopJSCoverage();
  const measured = await convert(entries, roots);
  const out = process.env.COVERAGE_OUT || path.join(here, '..', '..', '..', '..', '..', `coverage-browser-${name}.json`);
  const previous = readReport(out);
  fs.writeFileSync(out, JSON.stringify(fold(previous, measured), null, 1));
  const files = Object.keys(measured);
  console.log(`browser coverage (${name}): ${files.length} script(s) measured into ${path.basename(out)}`);
  for (const file of files) {
    const s = measured[file].statements;
    console.log(`  ${path.relative(here, file)} ${s.covered}/${s.total}`);
  }
}

// The per-tool reports are written by the tool that opened the browser, one file
// each. This is the one consumer: it folds every one of them into the report the
// gate reads, in the summary shape the gate expects, and removes them so the
// tree cannot drift into "written but unread" again.
export function mergePerTool(roots) {
  const report = process.env.BROWSER_REPORT || path.join(here, '..', '..', '..', '..', '..', 'coverage', 'coverage-browser.json');
  const dirs = roots && roots.length ? roots : [path.join(here, '..', '..', '..', '..', '..')];
  let merged = readReport(report);
  const read = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!/^coverage-browser-.+\.json$/.test(name)) continue;
      const file = path.join(dir, name);
      merged = fold(merged, JSON.parse(fs.readFileSync(file, 'utf8')));
      read.push(file);
    }
  }
  fs.mkdirSync(path.dirname(report), { recursive: true });
  fs.writeFileSync(report, JSON.stringify(merged, null, 1));
  for (const file of read) fs.rmSync(file);
  return { report, read };
}

/**
 * The entries Playwright collected, as the istanbul summary the gate reads: one
 * entry per script under one of the given roots.
 * @param {any[]} entries
 * @param {string[]} roots
 * @returns {Promise<any>}
 */
export async function convert(entries, roots) {
  const measured = {};
  for (const entry of entries) {
    if (!entry.url || !entry.url.startsWith('file://')) continue;
    const source = fileURLToPath(entry.url.split('?')[0]);
    const root = roots.find((candidate) => source === candidate || source.startsWith(candidate + path.sep));
    if (!root) continue;
    // The gate does not measure the tests themselves (ci/check-coverage.py
    // excludes tools/test), so the browser must not add them to its figures.
    if (path.relative(root, source).split(path.sep).includes('test')) continue;
    const converter = v8toIstanbul(source, 0, { source: fs.readFileSync(source, 'utf8') });
    await converter.load();
    converter.applyCoverage(entry.functions);
    for (const [name, coverage] of Object.entries(converter.toIstanbul())) {
      const count = (counts) => ({ covered: counts.filter((n) => n > 0).length, total: counts.length });
      const statements = count(Object.values(coverage.s));
      const branches = count(Object.values(coverage.b).flat());
      const functions = count(Object.values(coverage.f));
      const pct = (c) => (c.total ? Math.round((10000 * c.covered) / c.total) / 100 : 100);
      measured[name] = {
        statements: { ...statements, pct: pct(statements) },
        branches: { ...branches, pct: pct(branches) },
        functions: { ...functions, pct: pct(functions) },
        lines: { ...statements, pct: pct(statements) },
      };
    }
  }
  return measured;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { report, read } = mergePerTool(process.argv.slice(2));
  console.log(`browser coverage: folded ${read.length} per-tool report(s) into ${path.relative(process.cwd(), report)}`);
  for (const file of read) console.log(`  ${path.basename(file)}`);
}
