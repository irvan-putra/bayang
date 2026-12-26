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
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const totals = new Map();

export async function startCoverage(page) {
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
}

export async function writeCoverage(page, name) {
  const entries = await page.coverage.stopJSCoverage();
  for (const entry of entries) {
    if (!entry.url) continue;
    // file:// scripts only: the piece's own code, not an extension or devtools.
    if (!entry.url.startsWith('file://')) continue;
    let covered = 0;
    let total = 0;
    for (const fn of entry.functions) {
      for (const range of fn.ranges) {
        total += 1;
        if (range.count > 0) covered += 1;
      }
    }
    const key = fileURLToPath(entry.url).split(path.sep).slice(-2).join('/');
    const previous = totals.get(key) || { covered: 0, total: 0 };
    totals.set(key, {
      covered: Math.max(previous.covered, covered),
      total: Math.max(previous.total, total),
    });
  }
  const files = [...totals.entries()].map(([file, counts]) => ({ file, ...counts }));
  const covered = files.reduce((n, f) => n + f.covered, 0);
  const total = files.reduce((n, f) => n + f.total, 0);
  const out = process.env.COVERAGE_OUT || path.join(here, '..', '..', '..', '..', '..', `coverage-browser-${name}.json`);
  fs.writeFileSync(out, JSON.stringify({ files }, null, 1));
  console.log(`browser coverage (${name}): ${files.length} scripts, ranges ${covered}/${total}`);
  for (const f of files) console.log(`  ${f.file} ${f.covered}/${f.total}`);
}
