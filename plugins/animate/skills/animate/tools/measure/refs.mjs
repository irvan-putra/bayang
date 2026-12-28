#!/usr/bin/env node
// Measure reference stills before anything is drawn (new-style.md step 2):
//   - finds the picture inside screenshot letterboxing / flat borders and writes <name>.trim.png beside the original
//   - prints the size, aspect and content box, and the palette: the most common colours (16-level buckets; the mean of each)
//   - --points x,y;x,y samples the 5x5 median at points of the trimmed image (a flat area, a line, the accent)
//   - --accent lists the bright, saturated colours by hue family (neon tubes, inks on black: each is < 1% of the
//     pixels, so the plain palette shows only the ground), with each family's core (brightest) and halo colour
//   usage: node tools/measure/refs.mjs <image | folder> [more...] [--top 10] [--points 120,40;300,500]
// Everything written here contains reference pixels: keep it in the gitignored references/<look>/ folder.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { loadPageScript } from '../page-script.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = (() => { try { return require('playwright'); } catch { return require(path.join(execSync('npm root -g').toString().trim(), 'playwright')); } })();
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
const accent = args.includes('--accent') ? (args.splice(args.indexOf('--accent'), 1), true) : false;
const top = Number(opt('--top', 10)), points = (opt('--points', '') || '').split(';').filter(Boolean).map((p) => p.split(',').map(Number));
const files = args.flatMap((a) => (fs.existsSync(a) && fs.statSync(a).isDirectory()
  ? fs.readdirSync(a).filter((n) => /\.(png|jpe?g|webp)$/i.test(n) && !/\.trim\.png$|^cmp-/i.test(n)).map((n) => path.join(a, n)) : [a]));
if (!files.length) { console.error('usage: node tools/measure/refs.mjs <image | folder> [more...] [--top 10] [--points x,y;x,y]'); process.exit(2); }
const browser = await chromium.launch(), page = await browser.newPage();
await loadPageScript(page, path.join(HERE, '..', 'page', 'refs.js'));
for (const f of files) {
  const mime = /\.jpe?g$/i.test(f) ? 'image/jpeg' : /\.webp$/i.test(f) ? 'image/webp' : 'image/png';
  const r = await page.evaluate((o) => window.REFS.measure(o),
    { url: `data:${mime};base64,` + fs.readFileSync(f).toString('base64'), top, points, accent });
  const out = f.replace(/\.[^.]+$/, '.trim.png');
  fs.writeFileSync(out, Buffer.from(r.png, 'base64'));
  const [x0, y0, cw, ch] = r.box;
  console.log(`\n${path.basename(f)}: ${r.W}x${r.H}; picture ${cw}x${ch} at ${x0},${y0} (aspect ${(cw / ch).toFixed(3)}${cw < ch ? ', portrait' : ', landscape'}) -> ${path.basename(out)}`);
  console.log('  palette (16 levels per channel, bucket means = exact colours):');
  for (const p of r.pal) console.log(`    ${p.hex}  rgb(${p.rgb.join(',')})  ${(p.share * 100).toFixed(1)}%`);
  for (const p of r.pts) console.log(`  point ${p.x},${p.y}: rgb(${p.rgb.join(',')})`);
  if (r.acc) {
    const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
    console.log(`  accents (${(r.acc.share * 100).toFixed(1)}% of the picture is bright + saturated), by hue family:`);
    for (const a of r.acc.fams) console.log(`    ${a.name.padEnd(12)} ${(a.share * 100).toFixed(0).padStart(3)}%  core ${hex(a.core)} rgb(${a.core.join(',')})  halo ${hex(a.halo)} rgb(${a.halo.join(',')})`);
  }
}
console.log('\nThin lines read lighter than they are in a screenshot (anti-aliasing): take line colours from the source when there is one.');
await browser.close();
