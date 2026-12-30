// Coverage for the animate tools' browser runs.
//
// still.mjs, storyboard.mjs and export.mjs already launch Chromium and render a
// piece; this only instruments that page and writes what it collected, so the
// piece is measured by the run that already exists rather than by a second
// harness.
//
// The page is loaded from file://, so the scripts have no http origin: the
// filter is "anything that is a file on disk next to the piece", which is
// exactly the piece's own code. The instrumenter reads the source
// (page-instrument.mjs), so every arm and every function is counted whether or
// not the run reached it.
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
import { collectCoverage, instrumentPage } from './page-instrument.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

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

export async function startCoverage(page, roots = [here]) {
  await instrumentPage(page, roots);
}

export async function writeCoverage(page, name, roots = [here]) {
  const measured = await collectCoverage(page, roots);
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { report, read } = mergePerTool(process.argv.slice(2));
  console.log(`browser coverage: folded ${read.length} per-tool report(s) into ${path.relative(process.cwd(), report)}`);
  for (const file of read) console.log(`  ${path.basename(file)}`);
}
