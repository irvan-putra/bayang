// page/review.js measured where it runs: the timeline the piece hands the review,
// the protagonist's spot per frame, and the frame-to-shot and cut-to-frame maps.

import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { TOOLS, piece, tmp } from './helpers.mjs';
import { convert, record } from './browser-coverage.mjs';
import { loadPageScript } from '../page-script.mjs';
import { loadChromium } from '../browser.mjs';
import { textCheck } from '../textcheck.mjs';

const chromium = loadChromium();
const PAGE_DIR = path.join(TOOLS, 'page');
const PAGE_FILE = path.join(PAGE_DIR, 'review.js');

async function infoOf(options) {
  const dir = piece(path.join(tmp('bayang-review-'), 'p'), options);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
  await page.goto(pathToFileURL(path.join(dir, 'index.html')).href + '?export=1');
  await page.waitForFunction(() => window.TIMELINE && window.renderFrame);
  await loadPageScript(page, PAGE_FILE);
  const info = await page.evaluate(() => window.REVIEW.info());
  const entries = await page.coverage.stopJSCoverage();
  await browser.close();
  const measured = await convert(entries, [PAGE_FILE]);
  record(measured);
  assert.deepEqual(errors, []);
  return { info, summary: measured[PAGE_FILE] };
}

test('page/review.js: the anchor comes back as a point per frame', async () => {
  const { info, summary } = await infoOf({ anchor: { t0: 0, t1: 2 }, frames: 24, fps: 12 });
  assert.equal(info.T.frames, 24);
  assert.equal(info.shotOf.length, 24, 'one shot id per frame');
  assert.equal(info.shotOf[0], 1);
  assert.equal(info.shotOf[23], 2);
  assert.deepEqual(info.cutFrames, [12], 'the cut lands on the frame the beat reaches');
  assert.equal(info.anchor.length, Math.round((info.T.anchor.t1 - info.T.anchor.t0) * 12));
  assert.deepEqual(info.anchor[0], [140, 300]);
  assert.ok(summary, 'review.js was measured');
  assert.equal(summary.statements.covered, summary.statements.total, JSON.stringify(summary.statements));
});

test('page/review.js: a shaped anchor is read as x and y, and a piece without one reports null', async () => {
  const shaped = await infoOf({ anchor: { t0: 0, t1: 2 }, anchorShapes: true, frames: 24, fps: 12 });
  assert.ok(shaped.info.anchor.some((p) => p === null), 'the shapes track has frames with no protagonist');
  assert.deepEqual(shaped.info.anchor.find((p) => p !== null), [140, 300]);

  assert.equal(shaped.summary.statements.covered, shaped.summary.statements.total);
  const none = await infoOf({ frames: 12, fps: 12 });
  assert.equal(none.info.anchor, null);
  assert.equal(none.info.shotOf.length, 12);
  // this page never enters the anchor loop, so its own statements are short by exactly that:
  // the branches and statements split across the pages, and the merged figure is the gate's
});

test('textcheck called with no options samples every 6th frame and passes no safe area', async () => {
  const dir = piece(path.join(tmp('bayang-review-'), 'p'), { frames: 24, fps: 12 });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(pathToFileURL(path.join(dir, 'index.html')).href + '?export=1');
  await page.waitForFunction(() => window.TIMELINE && window.renderFrame);
  try {
    const bare = await textCheck(page);
    assert.ok(bare.frames >= 4 && bare.frames <= 8, 'every 6th of 24 frames, plus each shot end');
    const given = await textCheck(page, { every: 12 });
    assert.ok(given.frames < bare.frames, 'a bigger step samples fewer frames');
  } finally { await browser.close(); }
});
