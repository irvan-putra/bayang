// tile.mjs: the test tile, its timings, and the determinism pass.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isPng, piece, pngSize, tmp, tool } from './helpers.mjs';

test('tile: no piece, no output or no frames is a usage error', () => {
  const r = tool('tile.mjs', []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/tile\.mjs/);
});

test('tile: chosen frames become a grid with the safe zones drawn in', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const out = path.join(tmp(), 'tile.png');
  const r = tool('tile.mjs', [dir, out, '0', '6', '12']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isPng(out));
  assert.deepEqual(pngSize(out), { width: 3 * 270, height: 480 });
  assert.match(r.stdout, /ms\/frame \d+ \d+ \d+ \| deterministic: true/);
});

test('tile: the older PIECE= form still finds the piece', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const out = path.join(tmp(), 'tile.png');
  const r = tool('tile.mjs', [out, '0', '3'], { env: { PIECE: dir } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(pngSize(out), { width: 2 * 270, height: 480 });
});

test('tile: more than six frames wrap onto a second row, and --format reaches the page', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const out = path.join(tmp(), 'tile.png');
  const frames = ['0', '2', '4', '6', '8', '10', '12', '14'];
  const r = tool('tile.mjs', [path.join(dir, 'index.html'), out, ...frames, '--format', '1:1']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(pngSize(out), { width: 6 * 270, height: 2 * 480 });
});

test('tile: a page that reports its fonts and logs while it draws says so', () => {
  const dir = piece(path.join(tmp(), 'p'), { fontsOk: true, consoleNoise: true });
  const out = path.join(tmp(), 'tile.png');
  const r = tool('tile.mjs', [dir, out, '0', '3']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /fonts ok: true/);
  assert.match(r.stderr, /console: log drawing \d+/);
});

test('tile: a page error is printed with the frame it happened on', () => {
  const dir = piece(path.join(tmp(), 'p'), { broken: true });
  const out = path.join(tmp(), 'tile.png');
  const r = tool('tile.mjs', [dir, out, '0', '3']);
  assert.match(r.stderr, /PAGE ERROR: the frame that cannot draw/);
  assert.ok(fs.existsSync(out), 'the tile is still written');
});
