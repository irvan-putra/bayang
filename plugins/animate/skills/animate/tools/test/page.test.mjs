// The tools' page-side files, measured where they run.
//
// A tool's work that happens in the page - drawing a frame, reading the GPU,
// composing a still - lives in tools/page/<tool>.js and is loaded with
// page.addScriptTag(). That is what makes it measurable: a page.evaluate body has
// no URL, so no coverage tool can attribute it to the file that shipped it, while
// a script the page loads keeps its own name in the report.
//
// Each test here loads the page the way its tool does, calls the file's entry
// points with the arguments the tool passes, and records what the browser
// measured. The gate reads that record (ci/check-coverage.py).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { TOOLS, piece, tmp } from './helpers.mjs';
import { collectCoverage, record } from './browser-coverage.mjs';
import { instrumentPage } from '../page-instrument.mjs';
import { loadPageScript } from '../page-script.mjs';
import { loadChromium } from '../browser.mjs';

const chromium = loadChromium();
const PAGE_DIR = path.join(TOOLS, 'page');

// The lines a slice left uncovered. The gate reads the union over the suite, so a
// single test's figure is not the file's: what it earns is named here instead.
const shortLines = (summary) => Object.entries(summary.raw.statementMap)
  .filter(([key]) => summary.raw.s[key] === 0)
  .map(([, loc]) => loc.start.line)
  .sort((a, b) => a - b);


// open a fixture piece the way the tools do, load the tool's page file, and hand
// back everything the browser measured for it
async function onPiece(pageFile, run, options = {}) {
  const dir = piece(path.join(tmp('bayang-page-'), 'p'), options.piece || {});
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await instrumentPage(page, [PAGE_DIR]);
  await page.goto(pathToFileURL(path.join(dir, 'index.html')).href + '?export=1');
  await page.waitForFunction(() => window.TIMELINE && window.renderFrame);
  await page.evaluate(() => document.fonts.ready);
  await loadPageScript(page, path.join(PAGE_DIR, pageFile));
  const result = await run(page);
  const measured = await collectCoverage(page, [path.join(PAGE_DIR, pageFile)]);
  await browser.close();
  record(measured);
  return { result, errors, measured };
}

test('page/framehash.js: a frame comes back as a PNG of the piece', async () => {
  const { result, errors, measured } = await onPiece('framehash.js', async (page) => {
    const one = await page.evaluate(() => window.FRAMEHASH.frame(0));
    const other = await page.evaluate(() => window.FRAMEHASH.frame(12));
    return { one, other };
  });
  assert.deepEqual(errors, []);
  assert.match(result.one, /^data:image\/png;base64,/);
  assert.notEqual(result.one, result.other, 'a different frame draws something else');
  const summary = measured[path.join(PAGE_DIR, 'framehash.js')];
  assert.ok(summary, 'framehash.js was measured');
  assert.equal(summary.statements.covered, summary.statements.total, JSON.stringify(summary.statements));
});

test('page/tile.js: a page whose drawing depends on how many times it has drawn is reported not deterministic', async () => {
  const { result, errors } = await onPiece('tile.js', async (page) => {
    const one = await page.evaluate(() => window.TILE.grid([0, 3]));
    return { one };
  }, { piece: { countsRenders: true } });
  assert.deepEqual(errors, []);
  assert.equal(result.one.ms.length, 2);
  assert.match(result.one.det, /frames 3, 0 differ on a second render/);
});

test('page/gpu.js: the page reports what WebGL is running on', async () => {
  const { result, errors, measured } = await onPiece('gpu.js', async (page) => {
    const first = await page.evaluate(() => window.GPUCHECK.read());
    return { first };
  });
  assert.deepEqual(errors, []);
  assert.equal(typeof result.first.renderer, 'string');
  assert.equal(typeof result.first.ok, 'boolean');
  const summary = measured[path.join(PAGE_DIR, 'gpu.js')];
  assert.ok(summary, 'gpu.js was measured');
});

test('page/still.js: one frame, and several side by side at a scale', async () => {
  const { result, errors, measured } = await onPiece('still.js', async (page) => ({
    one: await page.evaluate(() => window.STILL.compose([0.5], 1)),
    three: await page.evaluate(() => window.STILL.compose([0.25, 0.75, 1.5], 0.5)),
  }));
  assert.deepEqual(errors, []);
  assert.match(result.one, /^data:image\/png;base64,/);
  assert.match(result.three, /^data:image\/png;base64,/);
  assert.notEqual(result.one, result.three);
  const summary = measured[path.join(PAGE_DIR, 'still.js')];
  assert.ok(summary, 'still.js was measured');
  assert.equal(summary.statements.covered, summary.statements.total, JSON.stringify(summary.statements));
});

test('page/tile.js: the grid comes back with timings and a determinism verdict', async () => {
  const { result, errors, measured } = await onPiece('tile.js', async (page) => {
    const two = await page.evaluate(() => window.TILE.grid([0, 6]));
    const eight = await page.evaluate(() => window.TILE.grid([0, 2, 4, 6, 8, 10, 12, 14]));
    return { two, eight };
  });
  assert.deepEqual(errors, []);
  assert.match(result.two.png, /^[A-Za-z0-9+/=]+$/);
  assert.equal(result.two.ms.length, 2);
  assert.equal(result.two.det, true, 'the fixture renders the same twice');
  assert.equal(result.eight.ms.length, 8);
  const summary = measured[path.join(PAGE_DIR, 'tile.js')];
  assert.ok(summary, 'tile.js was measured');
  // this test renders the same frames twice, so the arm that records a differing
  // frame does not run; the counts-renders test above runs it, and the gate reads
  // the union of both slices
  assert.deepEqual(shortLines(summary), [36]);
});

test('page/gallery.js: samples and the open slot are laid out together', async () => {
  const { result, errors, measured } = await onPiece('gallery.js', async (page) => {
    // a 4x4 png for the sample, made in the page itself
    const items = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 270;
      c.height = 480;
      const g = c.getContext('2d');
      g.fillStyle = '#335577';
      g.fillRect(0, 0, 270, 480);
      return [{ name: 'one', url: c.toDataURL('image/png') }, { name: 'custom', custom: true }];
    });
    return { png: await page.evaluate((list) => window.GALLERY.compose(list), items) };
  });
  assert.deepEqual(errors, []);
  assert.match(result.png, /^[A-Za-z0-9+/=]+$/);
  const summary = measured[path.join(PAGE_DIR, 'gallery.js')];
  assert.ok(summary, 'gallery.js was measured');
  assert.equal(summary.statements.covered, summary.statements.total, JSON.stringify(summary.statements));
});

test('page/refs.js: the picture is trimmed out of its border and its palette read', async () => {
  const { result, errors, measured } = await onPiece('refs.js', async (page) => {
    const url = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 200;
      c.height = 160;
      const g = c.getContext('2d');
      g.fillStyle = '#000';
      g.fillRect(0, 0, 200, 160);
      g.fillStyle = '#ff3300';
      g.fillRect(20, 20, 160, 120);
      g.fillStyle = '#00ccff';
      g.fillRect(60, 50, 30, 30);
      return c.toDataURL('image/png');
    });
    return { one: await page.evaluate((u) => window.REFS.measure({ url: u, top: 3, points: [[5, 5], [100, 80]], accent: true }), url) };
  });
  assert.deepEqual(errors, []);
  assert.equal(result.one.W, 200);
  assert.deepEqual(result.one.box, [20, 20, 160, 120]);
  assert.ok(result.one.pal.length <= 3 && result.one.pal.length > 0);
  assert.equal(result.one.pts.length, 2);
  assert.ok(result.one.acc && result.one.acc.fams.length >= 1, 'the bright patch is an accent family');
  const summary = measured[path.join(PAGE_DIR, 'refs.js')];
  assert.ok(summary, 'refs.js was measured');
  // the trim leaves only the bright patch in the sampled pixels, so the arm that
  // skips a pixel too dark or too grey to be an accent does not run here
  assert.deepEqual(shortLines(summary), [59]);
});

test('page/refs.js: a dim pixel and a grey one inside the picture are not accents, and each hue family keeps a core', async () => {
  const { result, errors, measured } = await onPiece('refs.js', async (page) => {
    const url = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 200;
      c.height = 160;
      const g = c.getContext('2d');
      g.fillStyle = '#000';
      g.fillRect(0, 0, 200, 160);
      g.fillStyle = '#ff3300';
      g.fillRect(20, 20, 160, 120);
      // inside the picture: too dark to be an accent, grey (no saturation), a green
      // family, and a second red so one family has more than one pixel to keep a core from
      g.fillStyle = '#000'; g.fillRect(30, 60, 8, 8);
      g.fillStyle = 'rgb(60,60,60)'; g.fillRect(30, 30, 8, 8);
      g.fillStyle = 'rgb(200,200,200)'; g.fillRect(50, 30, 8, 8);
      g.fillStyle = 'rgb(80,200,80)'; g.fillRect(70, 30, 40, 40);
      g.fillStyle = 'rgb(200,40,40)'; g.fillRect(120, 80, 20, 20);
      return c.toDataURL('image/png');
    });
    return {
      one: await page.evaluate((u) => window.REFS.measure({ url: u, top: 4, points: [[5, 5]], accent: true }), url),
      plain: await page.evaluate((u) => window.REFS.measure({ url: u, top: 4, points: [[5, 5]] }), url),
    };
  });
  assert.deepEqual(errors, []);
  const fams = result.one.acc.fams.map((f) => f.name);
  assert.ok(fams.includes('green '), `the green block is an accent family: ${fams.join(', ')}`);
  for (const f of result.one.acc.fams) {
    assert.ok(!(f.core[0] === f.core[1] && f.core[1] === f.core[2]), `${f.name} has a grey core, so a grey pixel was counted as an accent`);
    assert.ok(f.core.some((v) => v > 60), `${f.name} has a core too dark to be an accent`);
  }
  assert.ok(result.one.acc.fams.every((f) => f.halo), 'each family carries its halo as well as its core');
  assert.equal(result.plain.acc, null, 'a run that does not ask for accents reads none');
  const summary = measured[path.join(PAGE_DIR, 'refs.js')];
  assert.ok(summary, 'refs.js was measured');
  assert.deepEqual(shortLines(summary), []);
});

test('page/compare.js: the reference and our frame side by side, with both palettes', async () => {
  const { result, errors, measured } = await onPiece('compare.js', async (page) => {
    const refURL = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 200;
      c.height = 160;
      const g = c.getContext('2d');
      g.fillStyle = '#000';
      g.fillRect(0, 0, 200, 160);
      g.fillStyle = '#cc4422';
      g.fillRect(20, 20, 160, 120);
      return c.toDataURL('image/png');
    });
    return {
      plain: await page.evaluate((u) => window.COMPARE.build({ refURL: u, t: 0.5, crop: null, grid: true, trim: false, cropOurs: null }), refURL),
      trimmed: await page.evaluate((u) => window.COMPARE.build({ refURL: u, t: 1, crop: '0,0,80,60', grid: false, trim: true, cropOurs: '0,0,135,240' }), refURL),
    };
  });
  assert.deepEqual(errors, []);
  assert.match(result.plain.png, /^[A-Za-z0-9+/=]+$/);
  assert.equal(result.plain.ref.length, 2);
  assert.match(result.plain.ref[0], /^rgb\(\d+,\d+,\d+\) \d+\.\d%$/);
  assert.ok(result.plain.ours.length >= 1);
  assert.notEqual(result.plain.png, result.trimmed.png);
  const summary = measured[path.join(PAGE_DIR, 'compare.js')];
  assert.ok(summary, 'compare.js was measured');
  assert.equal(summary.statements.covered, summary.statements.total, JSON.stringify(summary.statements));
});

test('page-script: a page with no file origin gets the file inlined instead', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('about:blank');
  const url = await loadPageScript(page, path.join(PAGE_DIR, 'gpu.js'));
  assert.equal(url, null, 'the inline path returns null: there is no script URL to report');
  assert.equal(await page.evaluate(() => typeof window.GPUCHECK.read), 'function');
  await browser.close();
});

test('page-script: a file that cannot be loaded says so instead of failing quietly', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('about:blank');
  await assert.rejects(() => loadPageScript(page, path.join(PAGE_DIR, 'not-here.js')), /could not load .*not-here\.js into the page/);
  await browser.close();
});

test('page/textcheck.js: cut-off words, overlaps and the safe zone, with decoration and noise left out', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await instrumentPage(page, [PAGE_DIR]);
  const dir = tmp('bayang-textcheck-');
  const html = `<!doctype html><meta charset="utf-8"><canvas id="c" width="270" height="480"></canvas>
<script>
"use strict";
const TIMELINE = { width: 270, height: 480, fps: 12, frames: 24, safe: { top: 40, bottom: 60, right: 30 },
  shots: [{ t0: 0, t1: 1 }, { t0: 1, t1: 3 }] };
const BRIDGES = [{ tc: 0.5 }];   // no d: the default tolerance
function renderFrame(t, canvas) {
  const c = canvas || document.getElementById('c'), g = c.getContext('2d');
  g.fillStyle = '#101010'; g.fillRect(0, 0, 270, 480);
  g.font = '18px sans-serif'; g.fillStyle = '#fff';
  g.fillText('inside', 20, 200);
  g.fillText('a very long label that runs well past forty characters', 10, 240, 60);
  g.textAlign = 'center'; g.fillText('centred', 135, 260);
  g.textAlign = 'right'; g.fillText('right', 260, 280); g.textAlign = 'left';
  g.fillText('off the edge', 268, 300);
  g.fillText('a very long label that runs well past forty characters', 200, 250);
  g.fillText('z', -20, 10);
  g.fillText('alpha', 24, 380); g.fillText('bravo', 25, 381);
  g.fillText('under ui', 40, 440);
  g.fillText('   ', 30, 400);
  g.globalAlpha = 0.01; g.fillText('invisible', 30, 420); g.globalAlpha = 1;
  const other = document.createElement('canvas'); other.width = 100; other.height = 100;
  other.getContext('2d').fillText('small canvas', 5, 5);
  g.fillText('twice', 268, 360); g.fillText('twice', 268, 360);
  g.strokeText('stroked', 150, 100);
}
window.renderFrame = renderFrame;
window.TIMELINE = TIMELINE;
</script>`;
  fs.writeFileSync(path.join(dir, 'probe.html'), html);
  await page.goto(pathToFileURL(path.join(dir, 'probe.html')).href);
  await page.evaluate(() => document.fonts.ready);
  await loadPageScript(page, path.join(PAGE_DIR, 'textcheck.js'));
  const res = await page.evaluate(() => window.TEXTCHECK.run({ every: 1, safe: { top: 40, bottom: 60, right: 30 } }));
  const measured = await collectCoverage(page, [path.join(PAGE_DIR, 'textcheck.js')]);
  await browser.close();
  record(measured);

  assert.deepEqual(errors, []);
  const kinds = (text) => res.issues.filter((i) => i.text.includes(text)).map((i) => i.kind);
  assert.deepEqual(kinds('off the edge'), ['cut off by the frame edge']);
  assert.deepEqual(kinds('alpha'), ['overlaps other text'], 'two different words on top of each other');
  assert.deepEqual(kinds('under ui'), ['under the phone UI (safe zone)']);
  assert.deepEqual(kinds('z'), [], 'a single character is decoration, not a label');
  assert.deepEqual(kinds('invisible'), [], 'text drawn at almost no alpha is not read');
  assert.deepEqual(kinds('small canvas'), [], 'a canvas that is not the frame is not read');
  assert.equal(res.issues.filter((i) => i.text === 'twice').length, 1, 'the same words drawn twice at the same place are one issue');
  assert.deepEqual(kinds('stroked'), [], 'a stroke inside the frame is fine');
  assert.ok(res.issues.some((i) => i.kind === 'cut off by the frame edge' && i.text.endsWith('…')), 'a long label is shortened');
  assert.ok(res.frames > 0, 'frames were sampled');

  const summary = measured[path.join(PAGE_DIR, 'textcheck.js')];
  assert.ok(summary, 'textcheck.js was measured');
  assert.equal(summary.statements.covered, summary.statements.total, JSON.stringify(summary.statements));
});

test('page/textcheck.js: a piece with no shots and no bridges is checked the same way', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await instrumentPage(page, [PAGE_DIR]);
  const dir = tmp('bayang-textcheck-bare-');
  const html = `<!doctype html><meta charset="utf-8"><canvas id="c" width="270" height="480"></canvas>
<script>
"use strict";
const TIMELINE = { width: 270, height: 480, fps: 12, frames: 24 };
function renderFrame(t, canvas) {
  const c = canvas || document.getElementById('c'), g = c.getContext('2d');
  g.fillStyle = '#101010'; g.fillRect(0, 0, 270, 480);
  g.font = '18px sans-serif'; g.fillStyle = '#fff';
  g.fillText('a single shot with no bridge list at all', 240, 200);
}
window.renderFrame = renderFrame;
window.TIMELINE = TIMELINE;
</script>`;
  fs.writeFileSync(path.join(dir, 'probe.html'), html);
  await page.goto(pathToFileURL(path.join(dir, 'probe.html')).href);
  await page.evaluate(() => document.fonts.ready);
  await loadPageScript(page, path.join(PAGE_DIR, 'textcheck.js'));
  const res = await page.evaluate(() => window.TEXTCHECK.run({ every: 1, safe: { top: 0, bottom: 0, right: 0 } }));
  // no options at all: the defaults are every 6th frame and no safe area
  const defaults = await page.evaluate(() => window.TEXTCHECK.run());
  const measured = await collectCoverage(page, [path.join(PAGE_DIR, 'textcheck.js')]);
  await browser.close();
  record(measured);

  assert.deepEqual(errors, []);
  assert.ok(res.frames > 0, 'a piece with no shots is still sampled');
  assert.ok(defaults.frames > 0 && defaults.frames < res.frames, 'with no options every 6th frame is sampled');
  assert.deepEqual(res.issues.map((i) => i.kind), ['cut off by the frame edge'], 'the one word runs past the edge');
  assert.ok(measured[path.join(PAGE_DIR, 'textcheck.js')], 'textcheck.js was measured');
});

test('page/textcheck.js: a shot list that cannot be trusted, and two words that only brush past each other', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await instrumentPage(page, [PAGE_DIR]);
  const dir = tmp('bayang-textcheck-shots-');
  const html = `<!doctype html><meta charset="utf-8"><canvas id="c" width="270" height="480"></canvas>
<script>
"use strict";
// a shot that ends where it starts, and one that starts past the last frame: the
// loop adds neither, which is the point
const TIMELINE = { width: 270, height: 480, fps: 12, frames: 24,
  shots: [{ t0: 5, t1: 5 }, { t0: 0, t1: 1 }] };
function renderFrame(t, canvas) {
  const c = canvas || document.getElementById('c'), g = c.getContext('2d');
  g.fillStyle = '#101010'; g.fillRect(0, 0, 270, 480);
  g.font = '18px sans-serif'; g.fillStyle = '#fff';
  g.fillText('overlap', 20, 200);
  g.fillText('edge', 78, 205);   // the two boxes meet over a few pixels, not over a word
  // a zero-width space: a string that survives trim(), and a browser reports no
  // ascent and no descent for it, which is the only way those fallbacks run
  g.fillText('\u200b', 30, 250);
}
window.renderFrame = renderFrame;
window.TIMELINE = TIMELINE;
</script>`;
  fs.writeFileSync(path.join(dir, 'probe.html'), html);
  await page.goto(pathToFileURL(path.join(dir, 'probe.html')).href);
  await page.evaluate(() => document.fonts.ready);
  await loadPageScript(page, path.join(PAGE_DIR, 'textcheck.js'));
  const res = await page.evaluate(() => window.TEXTCHECK.run({ every: 1 }));
  const measured = await collectCoverage(page, [path.join(PAGE_DIR, 'textcheck.js')]);
  await browser.close();
  record(measured);
  assert.deepEqual(errors, []);
  assert.ok(res.frames > 0, 'the every-1 frame list still samples the piece');
  assert.deepEqual(res.issues.map((i) => i.kind), [], 'a few pixels of contact is not a collision');
});

test('page/gpu.js: a browser with no WebGL at all says so instead of reporting a renderer', async (t) => {
  const browser = await chromium.launch({ args: ['--disable-3d-apis'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await instrumentPage(page, [PAGE_DIR]);
  const dir = piece(path.join(tmp('bayang-gpu-off-'), 'p'), {});
  await page.goto(pathToFileURL(path.join(dir, 'index.html')).href + '?export=1');
  await page.waitForFunction(() => window.TIMELINE && window.renderFrame);
  await loadPageScript(page, path.join(PAGE_DIR, 'gpu.js'));
  const hasGL = await page.evaluate(() => {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  });
  if (hasGL) {
    // this browser has a GPU: the no-GPU behaviour is not this machine's state to assert
    await browser.close();
    return t.skip('this browser has WebGL, so there is no no-WebGL path to check');
  }
  const read = await page.evaluate(() => window.GPUCHECK.read());
  record(await collectCoverage(page, [path.join(PAGE_DIR, 'gpu.js')]));
  await browser.close();

  assert.deepEqual(errors, []);
  assert.equal(read.ok, false, 'a browser without WebGL is not a renderer to trust');
  assert.equal(read.renderer, 'no WebGL');
});

test('page/export.js: the frame size the piece declares, a frame as a PNG, and the motion-blur average', async () => {
  const { result, errors, measured } = await onPiece('export.js', async (page) => ({
    meta: await page.evaluate(() => window.EXPORT.meta()),
    one: await page.evaluate(() => window.EXPORT.frameB64(0, 1)),
    blur: await page.evaluate(() => window.EXPORT.frameB64(0, 3)),
  }));
  assert.deepEqual(errors, []);
  assert.equal(result.meta.frames, 24);
  assert.equal(result.meta.width, 270);
  assert.equal(result.meta.gpu, false);
  assert.match(result.one, /^iVBOR/, 'a base64 PNG, without the data: prefix');
  assert.match(result.blur, /^iVBOR/);
  assert.notEqual(result.blur, result.one, 'three averaged sub-frames are a different image');
  const summary = measured[path.join(PAGE_DIR, 'export.js')];
  assert.ok(summary, 'export.js was measured');
  assert.equal(summary.statements.covered, summary.statements.total, JSON.stringify(summary.statements));
});
