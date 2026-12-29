// gallery.mjs: every style's sample side by side, plus the custom slot.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { SKILL, isPng, pngSize, tmp, tool } from './helpers.mjs';

const sample = (dir, name) => {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  const file = path.join(dir, name, 'sample.png');
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=270x480', '-frames:v', '1', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return file;
};

test('gallery: no output is a usage error', () => {
  const r = tool('gallery.mjs', []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/gallery\.mjs/);
});

test('gallery: the skill styles are laid out with the custom slot last', () => {
  const out = path.join(tmp(), 'gallery.png');
  const r = tool('gallery.mjs', [out]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isPng(out));
  assert.match(r.stdout, /^gallery \S*gallery\.png cut-paper, crosshatch, riso, sketchbook, math, pixel, isometric, custom$/m);
  // 8 tiles, 4 to a row: two rows of 270x480 tiles plus the label band
  assert.deepEqual(pngSize(out), { width: 24 + 4 * (270 + 24), height: 24 + 2 * (480 + 52 + 24) });
});

test('gallery: --no-custom and an extra styles folder add tiles in the skill order', () => {
  const extra = tmp();
  sample(extra, 'zeta');
  sample(extra, 'cut-paper');
  const out = path.join(tmp(), 'gallery.png');
  const r = tool('gallery.mjs', [out, extra, '--no-custom']);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /custom/);
  assert.match(r.stdout, /zeta/);
  const names = r.stdout.match(/^gallery \S+ (.*)$/m)[1].split(', ');
  assert.equal(names.filter((n) => n === 'cut-paper').length, 1, 'a style given twice is one tile');
});

test('gallery: an extra styles folder is read, a missing one skipped, and unknown names sort last by name', () => {
  const extra = tmp();
  sample(extra, 'zeta-style');
  sample(extra, 'alpha-style');
  const out = path.join(tmp(), 'gallery.png');
  const r = tool('gallery.mjs', [out, extra, path.join(extra, 'not-there')]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isPng(out));
  assert.match(r.stdout, /isometric, alpha-style, zeta-style, custom$/m, 'the known styles first, then the unknown ones by name');
});

test('gallery: --styles reads that folder instead, and a folder with no samples stops with a plain message', () => {
  const mine = tmp();
  sample(mine, 'my-own-look');
  const out = path.join(tmp(), 'gallery.png');
  const r = tool('gallery.mjs', [out, '--styles', mine]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^gallery \S*gallery\.png my-own-look, custom$/m, 'only the folder given, not the skill styles');

  const empty = tmp();
  const none = tool('gallery.mjs', [path.join(tmp(), 'g.png'), '--styles', empty]);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /no styles\/\*\/sample\.png found/);
});
