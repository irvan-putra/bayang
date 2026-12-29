// Recording what a browser measured for the files the gate reads.
//
// The pieces harness and the page-side files are measured in a real browser.
// Their coverage arrives as V8 function blocks, so it is converted with
// v8-to-istanbul - the converter c8 uses - and merged into
// coverage/coverage-browser.json, which ci/check-coverage.py reads beside the
// node report. Merging rather than overwriting: every run of the suite adds the
// files it measured and leaves the others alone.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { REPO } from './helpers.mjs';

const require = createRequire(import.meta.url);
const v8toIstanbul = require('v8-to-istanbul');

export const BROWSER_REPORT = path.join(REPO, 'coverage', 'coverage-browser.json');
// the coverage itself, kept so the slices one run measures can be merged by source
// location. Summaries cannot be merged: a slice that ran less of the file carries fewer
// branch points for the same code, so equal indices are not equal places.
const RAW_REPORT = path.join(REPO, 'coverage', 'coverage-browser-raw.json');

// istanbul's per-file coverage ({ s, f, b }) as the summary shape c8 writes
export function summaryOf(coverage) {
  const count = (counts) => ({ covered: counts.filter((n) => n > 0).length, total: counts.length });
  const shortBranches = Object.entries(coverage.branchMap || {})
    .filter(([key]) => (coverage.b[key] || []).some((n) => n === 0))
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

const locKey = (loc) => `${loc.start.line}:${loc.start.column}-${loc.end.line}:${loc.end.column}`;

// two istanbul coverages for one file, combined by where each unit sits in the source
export function mergeCoverage(a, b) {
  const out = { path: a.path || b.path, statementMap: {}, fnMap: {}, branchMap: {}, s: {}, f: {}, b: {} };
  for (const src of [a, b]) {
    for (const [k, loc] of Object.entries(src.statementMap || {})) {
      const key = locKey(loc);
      if (!(key in out.statementMap)) { out.statementMap[key] = loc; out.s[key] = 0; }
      out.s[key] = Math.max(out.s[key], (src.s || {})[k] || 0);
    }
    for (const [k, fn] of Object.entries(src.fnMap || {})) {
      const key = `${fn.name}|${locKey(fn.loc)}`;
      if (!(key in out.fnMap)) { out.fnMap[key] = fn; out.f[key] = 0; }
      out.f[key] = Math.max(out.f[key], (src.f || {})[k] || 0);
    }
    for (const [k, branch] of Object.entries(src.branchMap || {})) {
      const key = `${branch.type}|${locKey(branch.loc)}`;
      const counts = (src.b || {})[k] || [];
      if (!(key in out.branchMap)) out.branchMap[key] = branch;
      const kept = out.b[key] || [];
      out.b[key] = Array.from({ length: Math.max(kept.length, counts.length) }, (_, i) => Math.max(kept[i] || 0, counts[i] || 0));
    }
  }
  return out;
}

// what this process has measured so far, merged: the report is the suite's coverage, not
// the last test's. A fresh process starts empty, so a run's union never mixes with an
// earlier run's.
const thisRun = {};

// the entries Playwright collected, converted to istanbul summaries for the files
// that are under one of the given roots
export async function convert(entries, roots) {
  const measured = {};
  for (const entry of entries) {
    if (!entry.url || !entry.url.startsWith('file://')) continue;
    const source = fileURLToPath(entry.url.split('?')[0]);
    if (!roots.some((root) => source === root || source.startsWith(root + path.sep))) continue;
    const converter = v8toIstanbul(source, 0, { source: fs.readFileSync(source, 'utf8') });
    await converter.load();
    converter.applyCoverage(entry.functions);   // v8-to-istanbul takes the function blocks, not the script
    for (const [name, coverage] of Object.entries(converter.toIstanbul())) {
      const summary = summaryOf(coverage);
      // carried, not printed: the caller keeps the summary and record() merges the coverage
      Object.defineProperty(summary, 'raw', { value: coverage, enumerable: false });
      measured[name] = summary;
    }
  }
  return measured;
}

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
