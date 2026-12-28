// storyboard.mjs: the board PNG, and single panels at full size.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isPng, piece, pngSize, tmp, tool } from './helpers.mjs';
import { loadChromium } from '../storyboard.mjs';

test('storyboard: no piece is a usage error', () => {
  const r = tool('storyboard.mjs', []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/storyboard\.mjs/);
});

test('storyboard: the board goes to <piece>/storyboard.png by default', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const r = tool('storyboard.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  const out = path.join(dir, 'storyboard.png');
  assert.ok(isPng(out));
  assert.deepEqual(pngSize(out), { width: 540, height: 960 });
  assert.match(r.stdout, /^board .*storyboard\.png \d+ms$/m);
});

test('storyboard: panel numbers write one full-size PNG each, and --format reaches the page', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const out = path.join(tmp(), 'board.png');
  const r = tool('storyboard.mjs', [path.join(dir, 'index.html'), out, '1', '3', '--format', '9:16']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isPng(out));
  for (const n of ['1', '3']) {
    const p = out.replace(/\.png$/, `-p${n}.png`);
    assert.ok(fs.existsSync(p), p);
    assert.deepEqual(pngSize(p), { width: 270, height: 480 });
  }
  assert.match(r.stdout, /panel .*-p1\.png/);
});

test('storyboard: the local module is preferred, and the global one is the fallback', () => {
  const local = loadChromium((spec) => {
    if (spec !== 'playwright') throw new Error('unexpected lookup ' + spec);
    return { chromium: 'the local one' };
  });
  assert.equal(local, 'the local one');
  const asked = [];
  const global = loadChromium((spec) => {
    asked.push(spec);
    if (spec === 'playwright') throw new Error('Cannot find module');
    return { chromium: 'the global one' };
  });
  assert.equal(global, 'the global one');
  assert.equal(asked.length, 2);
});
