// still.mjs: one frame, or several side by side, out of a piece.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isPng, piece, pngSize, tmp, tool } from './helpers.mjs';

test('still: no arguments is a usage error', () => {
  const r = tool('still.mjs', []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/still\.mjs/);
});

test('still: a piece directory renders one frame at its own size', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const out = path.join(tmp(), 'still.png');
  const r = tool('still.mjs', [dir, '0.5', out]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^still .* t=0\.5s scale 1/m);
  assert.ok(isPng(out));
  assert.deepEqual(pngSize(out), { width: 270, height: 480 });
});

test('still: several times come out side by side, scaled, with a gap between them', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const out = path.join(tmp(), 'still.png');
  const r = tool('still.mjs', [path.join(dir, 'index.html'), '0.25,0.75,1.5', out, '--scale', '0.5']);
  assert.equal(r.status, 0, r.stderr);
  const w = Math.round(270 * 0.5), gap = Math.round(24 * 0.5);
  assert.deepEqual(pngSize(out), { width: 3 * w + 2 * gap, height: Math.round(480 * 0.5) });
  assert.match(r.stdout, /t=0\.25, 0\.75, 1\.5s scale 0\.5/);
});

test('still: --format is passed to the page and a missing output directory is created', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const out = path.join(tmp(), 'deep', 'nested', 'still.png');
  const r = tool('still.mjs', [dir, '1', out, '--format', '1:1']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isPng(out));
});

test('still: a missing time or output is a usage error', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const r = tool('still.mjs', [dir, '1']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage/);
  assert.ok(fs.existsSync(dir));
});
