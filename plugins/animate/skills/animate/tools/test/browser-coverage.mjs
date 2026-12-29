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
    for (const [name, coverage] of Object.entries(converter.toIstanbul())) measured[name] = summaryOf(coverage);
  }
  return measured;
}

// add what this run measured to the report the gate reads
export function record(measured) {
  fs.mkdirSync(path.dirname(BROWSER_REPORT), { recursive: true });
  let existing = {};
  if (fs.existsSync(BROWSER_REPORT)) {
    try { existing = JSON.parse(fs.readFileSync(BROWSER_REPORT, 'utf8')); } catch { existing = {}; }
  }
  fs.writeFileSync(BROWSER_REPORT, JSON.stringify({ ...existing, ...measured }, null, 1));
  for (const [name, summary] of Object.entries(measured)) {
    const short = (summary.shortBranches || []).length ? ` (short at lines ${summary.shortBranches.join(', ')})` : '';
    console.log(`  ${path.basename(name)} ${summary.statements.covered}/${summary.statements.total} statements, ${summary.branches.covered}/${summary.branches.total} branches${short}`);
  }
  return BROWSER_REPORT;
}
