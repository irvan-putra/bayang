// framehash.mjs: the same piece twice hashes the same, a changed piece does not.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { piece, tmp, tool } from './helpers.mjs';

test('framehash: no file or no frame is a usage error', () => {
  const r = tool('framehash.mjs', ['a.html']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/framehash\.mjs/);
});

test('framehash: one file prints a hash per frame', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const r = tool('framehash.mjs', [path.join(dir, 'index.html'), '0', '12', '23']);
  assert.equal(r.status, 0, r.stderr);
  const rows = r.stdout.trim().split('\n').filter((l) => /^f\d+\s/.test(l));
  assert.equal(rows.length, 3);
  for (const row of rows) assert.match(row, /^f\d+\s{2}[0-9a-f]{10}$/);
});

test('framehash: two copies of the same piece are identical', () => {
  const a = piece(path.join(tmp(), 'a'));
  const b = piece(path.join(tmp(), 'b'));
  const r = tool('framehash.mjs', [path.join(a, 'index.html'), path.join(b, 'index.html'), '0', '6']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /same/);
  assert.match(r.stdout, /2\/2 frames identical/);
});

test('framehash: a piece that draws differently is reported and exits 1', () => {
  const a = piece(path.join(tmp(), 'a'));
  const b = piece(path.join(tmp(), 'b'));
  const html = fs.readFileSync(path.join(b, 'index.html'), 'utf8').replace("fillStyle = '#101010'", "fillStyle = '#202020'");
  fs.writeFileSync(path.join(b, 'index.html'), html);
  const r = tool('framehash.mjs', [path.join(a, 'index.html'), path.join(b, 'index.html'), '0', '6']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /DIFF/);
  assert.match(r.stdout, /0\/2 frames identical/);
});
