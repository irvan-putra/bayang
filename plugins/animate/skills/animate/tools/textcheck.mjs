#!/usr/bin/env node
// Text check: every string the piece draws (fillText / strokeText), traced to screen space on sampled frames.
// Flags text that is cut off by the frame edge, text that overlaps other text, and text under the phone UI.
// A model reviewing contact sheets by eye misses these (a cropped label reads as "fine" at thumbnail size).
//   usage: node tools/textcheck.mjs <piece dir> [--every 6]       (also run by review.mjs)
// Deliberate crowding (a storm of chat bubbles flying past the edges) goes in piece.json:
//   "review": { "textIgnore": [[t0, t1, "why"]] }  -> issues inside those seconds print as OK (allowed), not FAIL.
// Frames inside morph bridges are skipped (the world is scaled through a window there on purpose).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { loadChromium } from './browser.mjs';
import { loadPageScript } from './page-script.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export async function textCheck(page, o = {}) {
  await loadPageScript(page, path.join(HERE, 'page', 'textcheck.js'));
  return page.evaluate(({ every, safe }) => window.TEXTCHECK.run({ every, safe }), { every: o.every || 6, safe: o.safe ?? null });
}

export function printTextCheck(r, ignore = []) {
  const allowed = (i) => ignore.find(([a, b]) => i.t0 >= a - 1e-6 && i.t1 <= b + 1e-6);
  const ok = r.issues.filter(allowed), rest = r.issues.filter((i) => !allowed(i));
  const bad = rest.filter((i) => i.kind !== 'under the phone UI (safe zone)'), warn = rest.filter((i) => i.kind === 'under the phone UI (safe zone)');
  console.log(`\nTEXT (every string drawn, traced to screen; ${r.frames} frames sampled, morph windows skipped)`);
  for (const i of [...bad, ...warn]) console.log(`  ${bad.includes(i) ? 'FAIL' : 'WARN'}  ${i.kind}: ${i.text}  at ${i.t0.toFixed(2)}${i.t1 > i.t0 ? `–${i.t1.toFixed(2)}` : ''}s (${i.n} frames)`);
  for (const [a, b, why] of ignore) { const n = ok.filter((i) => i.t0 >= a - 1e-6 && i.t1 <= b + 1e-6).length; if (n) console.log(`  OK    ${n} issue(s) in ${a}–${b}s allowed by piece.json review.textIgnore: ${why || ''}`); }
  console.log(`text: ${bad.length ? 'FAIL' : 'PASS'} (${bad.length} cut-off/overlap, ${warn.length} in the safe zone)`);
  return !bad.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const chromium = loadChromium();
  const args = process.argv.slice(2), ei = args.indexOf('--every'), every = ei >= 0 ? Number(args.splice(ei, 2)[1]) : 6;
  const fmtI = args.indexOf('--format'), format = fmtI >= 0 ? args.splice(fmtI, 2)[1] : null;
  if (!args[0]) { console.error('usage: node tools/textcheck.mjs <piece dir> [--every 6]'); process.exit(2); }
  const file = args[0].endsWith('.html') ? args[0] : path.join(args[0], 'index.html');
  const browser = await chromium.launch(), page = await browser.newPage();
  page.on('pageerror', (e) => console.error('PAGE ERROR:', e.message));
  await page.goto(pathToFileURL(path.resolve(file)).href + '?export=1' + (format ? `&format=${encodeURIComponent(format)}` : ''));
  await page.waitForFunction(() => window.TIMELINE && window.renderFrame);
  const safe = await page.evaluate(() => (window.TIMELINE.height > window.TIMELINE.width ? window.TIMELINE.safe || { top: 240, bottom: 420, right: 140 } : null));
  const pj = path.join(args[0].endsWith('.html') ? path.dirname(args[0]) : args[0], 'piece.json');
  const ignore = fs.existsSync(pj) ? JSON.parse(fs.readFileSync(pj, 'utf8')).review?.textIgnore || [] : [];
  const ok = printTextCheck(await textCheck(page, { every, safe }), ignore);
  await browser.close();
  process.exit(ok ? 0 : 1);
}
