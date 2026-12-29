#!/usr/bin/env node
// Lay every style's sample.png side by side with its name — the intake gallery ("which of these, or show me a reference?").
//   usage: node tools/gallery.mjs <out.png> [extra styles dirs...] [--no-custom] [--styles <dir>]
//   --styles    lay out that folder instead of this skill's own styles (a project with its own set)
// The last tile is "custom": any other look, made from the user's references (new-style.md).
// Reads this skill's styles/*/sample.png, then any extra styles/ folders given (e.g. a project's own styles/).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPageScript } from './page-script.mjs';
import { loadChromium } from './browser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const chromium = loadChromium();
const argv = process.argv.slice(2), noCustom = argv.includes('--no-custom');
const si = argv.indexOf('--styles'), only = si >= 0 ? argv[si + 1] : null;
if (si >= 0) argv.splice(si, 2);
const [out, ...extra] = argv.filter((a) => a !== '--no-custom');
if (!out) { console.error('usage: node tools/gallery.mjs <out.png> [extra styles dirs...]'); process.exit(2); }
const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORDER = ['cut-paper', 'crosshatch', 'riso', 'sketchbook', 'math', 'pixel', 'isometric'];
const items = [];
for (const dir of [...(only ? [] : [path.join(SKILL, 'styles')]), ...(only ? [path.resolve(only)] : []), ...extra.map((d) => path.resolve(d))]) {
  if (!fs.existsSync(dir)) continue;
  const names = fs.readdirSync(dir).filter((n) => fs.existsSync(path.join(dir, n, 'sample.png')));
  names.sort((a, b) => ((ORDER.indexOf(a) + 1) || 99) - ((ORDER.indexOf(b) + 1) || 99) || a.localeCompare(b));
  for (const n of names) if (!items.some((i) => i.name === n)) items.push({ name: n, url: 'data:image/png;base64,' + fs.readFileSync(path.join(dir, n, 'sample.png')).toString('base64') });
}
if (!items.length) { console.error('no styles/*/sample.png found'); process.exit(1); }
if (!noCustom) items.push({ name: 'custom', custom: true });
const browser = await chromium.launch(), page = await browser.newPage();
await loadPageScript(page, path.join(HERE, 'page', 'gallery.js'));
const png = await page.evaluate((list) => window.GALLERY.compose(list), items);
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, Buffer.from(png, 'base64'));
console.log('gallery', out, items.map((i) => i.name).join(', '));
await browser.close();
