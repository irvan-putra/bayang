// Recording what a browser measured for the files the gate reads.
//
// The pieces harness and the page-side files are measured in a real browser, with
// istanbul's instrumenter in front of them (../page-instrument.mjs). The maps come
// from the source, so a run's slices merge by index and the denominator is the
// file's rather than whatever the browser happened to report (#25). record()
// writes the merged coverage into coverage/coverage-browser.json, which
// ci/check-coverage.py reads beside the node report. Merging rather than
// overwriting: every run of the suite adds the files it measured and leaves the
// others alone.

import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers.mjs';
import { mergeCoverage, summaryOf } from '../page-instrument.mjs';

export { collectCoverage } from '../page-instrument.mjs';

export const BROWSER_REPORT = path.join(REPO, 'coverage', 'coverage-browser.json');
// the coverage itself, kept so the slices one run measures can be merged by index.
// A summary cannot be merged that way: it has lost the maps the indices point into.
const RAW_REPORT = path.join(REPO, 'coverage', 'coverage-browser-raw.json');

// what this process has measured so far, merged: the report is the suite's coverage,
// not the last test's. A fresh process starts empty, so a run's union never mixes
// with an earlier run's.
const thisRun = {};

// add what this run measured to the report the gate reads
export function record(measured) {
  fs.mkdirSync(path.dirname(BROWSER_REPORT), { recursive: true });
  const read = (file) => {
    if (!fs.existsSync(file)) return {};
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
  };
  for (const [name, summary] of Object.entries(measured)) {
    if (!summary.raw) continue;
    thisRun[name] = thisRun[name] ? mergeCoverage(thisRun[name], summary.raw) : summary.raw;
  }
  // this run's union for the files it measured, and whatever earlier runs left for the rest
  const raw = { ...read(RAW_REPORT), ...thisRun };
  fs.writeFileSync(RAW_REPORT, JSON.stringify(raw));
  const out = read(BROWSER_REPORT);
  for (const name of Object.keys(thisRun)) out[name] = summaryOf(raw[name]);
  fs.writeFileSync(BROWSER_REPORT, JSON.stringify(out, null, 1));
  for (const name of Object.keys(measured)) {
    const summary = out[name];
    const short = (summary.shortBranches || []).length ? ` (short at lines ${summary.shortBranches.join(', ')})` : '';
    console.log(`  ${path.basename(name)} ${summary.statements.covered}/${summary.statements.total} statements, ${summary.branches.covered}/${summary.branches.total} branches${short}`);
  }
  return BROWSER_REPORT;
}
