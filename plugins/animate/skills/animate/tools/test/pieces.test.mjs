// pieces/grow/src in a real browser.
//
// The gate measures the piece's own source, but node's coverage cannot see code
// that only ever runs in a page: build.mjs inlines the parts into one <script>,
// so the browser reports a single script called index.html and none of the four
// files the gate names. This harness loads the same parts, in the same order, as
// separate scripts - head, kit and style stay in the first one, then src/scenes.js
// gets its own, then the rest - so each file keeps its own ranges. It renders the
// piece's frames, converts what the browser measured with the same converter c8
// uses, and writes the result where the gate reads it.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { GROW, REPO, SKILL, tmp } from './helpers.mjs';

const require = createRequire(import.meta.url);
const v8toIstanbul = require('v8-to-istanbul');
const { chromium } = require('playwright');

const read = (f) => fs.readFileSync(f, 'utf8');

// the harness page: the piece's own parts, in build.mjs's order, with the measured
// file on its own <script src>
export function harnessPage(dir, { style = 'cut-paper', every = 2 } = {}) {
  const styleKit = path.join(SKILL, 'styles', style, 'kit.js');
  let html = read(path.join(GROW, 'src', 'head.html'));      // the html, the <script> and the timeline constants
  html += read(path.join(SKILL, 'kit', 'core.js')) + '\n';
  html += read(styleKit) + '\n';
  html += '</script>\n';
  html += `<script src="${pathToFileURL(path.join(GROW, 'src', 'scenes.js')).href}"></script>\n`;
  html += '<script>\n';
  html += read(path.join(GROW, 'src', 'bridges.js')) + '\n';
  for (const f of ['kit/morph.js', 'kit/board.js', 'kit/score-head.js']) html += read(path.join(SKILL, f)) + '\n';
  html += read(path.join(GROW, 'src', 'score.js')) + '\n';
  html += read(path.join(SKILL, 'kit', 'score-tail.js')) + '\n';
  html += '</script>\n';
  const file = path.join(dir, `harness-${style}-every${every}.html`);
  fs.writeFileSync(file, html);
  return { file, every };
}

// istanbul's per-file coverage ({ s, f, b, statementMap, ... }) as the summary shape c8 writes
const summaryOf = (coverage) => {
  const count = (counts) => ({ covered: counts.filter((n) => n > 0).length, total: counts.length });
  const statements = count(Object.values(coverage.s));
  const functions = count(Object.values(coverage.f));
  const branches = count(Object.values(coverage.b).flat());
  const pct = (c) => (c.total ? Math.round((c.covered / c.total) * 10000) / 100 : 100);
  return {
    statements: { ...statements, pct: pct(statements) },
    branches: { ...branches, pct: pct(branches) },
    functions: { ...functions, pct: pct(functions) },
    lines: { ...statements, pct: pct(statements) },
  };
};

// render the piece in the harness and return the istanbul summary per measured file
export async function measurePiece({ every = 2, dir = tmp('bayang-harness-') } = {}) {
  const { file } = harnessPage(dir, { every });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
  await page.goto(pathToFileURL(file).href + '?export=1');
  const frames = await page.evaluate(() => window.TIMELINE && window.TIMELINE.frames);
  await page.evaluate((step) => {
    for (let f = 0; f < window.TIMELINE.frames; f += step) window.renderFrame(f / window.TIMELINE.fps);
    window.renderFrame((window.TIMELINE.frames - 1) / window.TIMELINE.fps);
  }, every);
  const entries = await page.coverage.stopJSCoverage();
  await browser.close();
  const measured = {};
  for (const entry of entries) {
    if (!entry.url.startsWith('file://')) continue;
    const source = fileURLToPath(entry.url.split('?')[0]);
    if (!source.startsWith(path.join(GROW, 'src') + path.sep)) continue;
    const converter = v8toIstanbul(source, 0, { source: read(source) });
    await converter.load();
    converter.applyCoverage(entry.functions);   // v8-to-istanbul takes the function blocks, not the script
    const istanbul = converter.toIstanbul();
    for (const [name, coverage] of Object.entries(istanbul)) measured[name] = summaryOf(coverage);
  }
  return { measured, errors, frames };
}

test('grow: the piece\'s source runs in a browser and each file is measured under its own name', async () => {
  const { measured, errors, frames } = await measurePiece({ every: 2 });
  assert.deepEqual(errors, [], 'the harness page raises no errors');
  assert.equal(frames, 384);
  // scenes.js is the one on its own <script src>; bridges.js and score.js run inside the
  // page's second script, and the node-side vm test measures those two at 100 already
  const names = Object.keys(measured).map((n) => path.basename(n)).sort();
  assert.deepEqual(names, ['scenes.js']);
  for (const [name, summary] of Object.entries(measured)) {
    assert.ok(summary.statements.total > 0, `${name} has statements`);
    assert.ok(summary.statements.covered > 0, `${name} was run`);
  }
});

test('grow: the browser report is written where the gate reads it', async () => {
  const { measured } = await measurePiece({ every: 4 });
  const out = path.join(REPO, 'coverage', 'coverage-browser.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(measured, null, 1));
  const written = JSON.parse(fs.readFileSync(out, 'utf8'));
  const scenes = Object.entries(written).find(([name]) => name.endsWith('scenes.js'));
  assert.ok(scenes, 'scenes.js is in the report');
  assert.ok(scenes[1].statements.total > 100, `scenes.js statements: ${scenes[1].statements.total}`);
});
