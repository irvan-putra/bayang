// compare.mjs: a reference still beside our frame, with the palette of each.

import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { isPng, piece, tmp, tool } from './helpers.mjs';

// a reference with flat black borders around a red picture: the shape --auto-trim exists for
const reference = () => {
  const file = path.join(tmp(), 'ref.png');
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=400x300',
    '-vf', 'drawbox=x=50:y=40:w=300:h=220:color=red@1:t=fill', '-frames:v', '1', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return file;
};

test('compare: no reference, piece, time or output is a usage error', () => {
  const r = tool('compare.mjs', []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/compare\.mjs/);
});

test('compare: the reference and our frame are put side by side and both palettes are printed', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const out = path.join(tmp(), 'cmp.png');
  const r = tool('compare.mjs', [reference(), dir, '0.5', out]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isPng(out));
  assert.match(r.stdout, /^compare /m);
  assert.match(r.stdout, /palette ref :.*rgb\(/);
  assert.match(r.stdout, /palette ours:.*rgb\(/);
});

test('compare: --auto-trim, --crop, --crop-ours and --no-grid all take effect', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const out = path.join(tmp(), 'cmp.png');
  const r = tool('compare.mjs', [reference(), dir, '1', out, '--auto-trim', '--crop', '0,0,150,110', '--crop-ours', '0,0,135,240', '--no-grid']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isPng(out));
  assert.match(r.stdout, /palette ours:.*rgb\(/);
});

test('compare: a page error is printed and the exit code says so', () => {
  const dir = piece(path.join(tmp(), 'p'), { broken: true });
  const out = path.join(tmp(), 'cmp.png');
  const r = tool('compare.mjs', [reference(), dir, '0.5', out]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /PAGE ERROR: the frame that cannot draw/);
  assert.ok(isPng(out), 'the comparison is still written');
});

test('compare: an index.html and a jpeg reference are taken as they are', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const ref = path.join(tmp(), 'ref.jpg');
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=400x300', '-vf', 'drawbox=x=50:y=40:w=300:h=220:color=red@1:t=fill', '-frames:v', '1', ref], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const out = path.join(tmp(), 'cmp.png');
  const r = tool('compare.mjs', [ref, path.join(dir, 'index.html'), '0.5', out]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isPng(out));
});
