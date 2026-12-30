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
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { GROW, REPO, SKILL, tmp } from './helpers.mjs';
import { collectCoverage, record } from './browser-coverage.mjs';
import { instrumentPage } from '../page-instrument.mjs';
import { loadChromium } from '../browser.mjs';

const chromium = loadChromium();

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

// render the piece in the harness and return the istanbul summary per measured file
export async function measurePiece({ every = 2, dir = tmp('bayang-harness-') } = {}) {
  const { file } = harnessPage(dir, { every });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await instrumentPage(page, [path.join(GROW, 'src')]);
  await page.goto(pathToFileURL(file).href + '?export=1');
  const frames = await page.evaluate(() => window.TIMELINE && window.TIMELINE.frames);
  await page.evaluate((step) => {
    for (let f = 0; f < window.TIMELINE.frames; f += step) window.renderFrame(f / window.TIMELINE.fps);
    window.renderFrame((window.TIMELINE.frames - 1) / window.TIMELINE.fps);
  }, every);
  const measured = await collectCoverage(page, [path.join(GROW, 'src')]);
  await browser.close();
  return { measured, errors, frames };
}

// one run of the harness, shared by the two tests: rendering the piece twice would
// double the slowest test in the suite for nothing
let run = null;
const measureOnce = () => (run = run || measurePiece({ every: 2 }));

test('grow: the piece\'s source runs in a browser and each file is measured under its own name', async () => {
  const { measured, errors, frames } = await measureOnce();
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

// What the conversion actually produced, for the case where this guard fails in CI
// and passes on a workstation: the keys measured, each file's statement total, and the
// first bytes of the source it converted. Silent unless GROW_COVERAGE_DEBUG is set, and
// printed on the failure path regardless, because a failure is when it is wanted.
function describeMeasured(measured) {
  const lines = [`measured ${Object.keys(measured).length} file(s)`];
  for (const [name, summary] of Object.entries(measured)) {
    const head = (() => {
      try {
        return JSON.stringify(fs.readFileSync(name, 'utf8').slice(0, 80));
      } catch (error) {
        return `unreadable: ${error.message}`;
      }
    })();
    lines.push(`  ${name}: statements ${summary.statements.covered}/${summary.statements.total}, source starts ${head}`);
  }
  return lines.join('\n');
}

test('grow: the browser report is written where the gate reads it', async () => {
  const { measured } = await measureOnce();
  if (process.env.GROW_COVERAGE_DEBUG) console.error(describeMeasured(measured));
  const out = record(measured);
  const written = JSON.parse(fs.readFileSync(out, 'utf8'));
  // The piece's own source, not any file called scenes.js: a temp build copy that some
  // other test measured can share the basename, and in CI one did, which made this guard
  // read a one-statement temp file and report the conversion as broken.
  const source = path.join(GROW, 'src', 'scenes.js');
  const scenes = Object.entries(written).find(([name]) => path.resolve(name) === path.resolve(source));
  if (!scenes || !(scenes[1].statements.total > 100)) console.error(describeMeasured(measured));
  assert.ok(scenes, 'scenes.js is in the report');
  assert.ok(scenes[1].statements.total > 100, `scenes.js statements: ${scenes[1].statements.total}`);
});
