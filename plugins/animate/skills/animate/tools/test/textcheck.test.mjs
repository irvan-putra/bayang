// textcheck.mjs: the report it prints, and a run over a piece that draws text.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { piece, tmp, tool } from './helpers.mjs';
import { printTextCheck } from '../textcheck.mjs';

const capture = (fn) => {
  const lines = [];
  const log = console.log;
  console.log = (s) => lines.push(String(s));
  try { return { result: fn(), out: lines.join('\n') }; } finally { console.log = log; }
};

const issue = (kind, text, t0, t1 = t0, n = 1) => ({ kind, text, t0, t1, n });

test('textcheck: a clean report passes', () => {
  const { result, out } = capture(() => printTextCheck({ frames: 12, issues: [] }));
  assert.equal(result, true);
  assert.match(out, /text: PASS \(0 cut-off\/overlap, 0 in the safe zone\)/);
});

test('textcheck: a string off the frame edge fails and names the time', () => {
  const { result, out } = capture(() => printTextCheck({ frames: 6, issues: [issue('cut off by the frame edge', 'off the edge', 0.5, 0.75, 3)] }));
  assert.equal(result, false);
  assert.match(out, /FAIL  cut off by the frame edge: off the edge {2}at 0\.50–0\.75s \(3 frames\)/);
  assert.match(out, /text: FAIL \(1 cut-off\/overlap, 0 in the safe zone\)/);
});

test('textcheck: text under the phone UI warns without failing', () => {
  const { result, out } = capture(() => printTextCheck({ frames: 6, issues: [issue('under the phone UI (safe zone)', 'caption', 1.25)] }));
  assert.equal(result, true);
  assert.match(out, /WARN  under the phone UI \(safe zone\): caption/);
  assert.match(out, /text: PASS \(0 cut-off\/overlap, 1 in the safe zone\)/);
});

test('textcheck: an issue inside a piece.json textIgnore window is reported as allowed', () => {
  const { result, out } = capture(() => printTextCheck({ frames: 6, issues: [issue('overlaps other text', '"a" × "b"', 2, 2.5)] }, [[1.5, 3, 'a storm of bubbles']]));
  assert.equal(result, true);
  assert.match(out, /OK {4}1 issue\(s\) in 1\.5–3s allowed by piece\.json review\.textIgnore: a storm of bubbles/);
});

test('textcheck: a piece whose text stays inside the frame passes', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const r = tool('textcheck.mjs', [dir, '--every', '4']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /TEXT \(every string drawn, traced to screen/);
  assert.match(r.stdout, /text: PASS/);
});

test('textcheck: a piece that draws past the frame edge fails, and the exit code says so', () => {
  const dir = piece(path.join(tmp(), 'p'), { offFrameText: true });
  const r = tool('textcheck.mjs', [dir, '--every', '6', '--format', '1:1']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /cut off by the frame edge: off the edge/);
  assert.match(r.stdout, /text: FAIL/);
});

test('textcheck: no piece directory is a usage error', () => {
  const r = tool('textcheck.mjs', []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/textcheck\.mjs/);
});

test('textcheck: an index.html path is taken directly, and a piece with no piece.json has no ignore windows', () => {
  const dir = piece(path.join(tmp(), 'p'), { offFrameText: true });
  const byFile = tool('textcheck.mjs', [path.join(dir, 'index.html'), '--every', '6']);
  assert.equal(byFile.status, 1, byFile.stdout + byFile.stderr);
  assert.match(byFile.stdout, /cut off by the frame edge: off the edge/);

  fs.rmSync(path.join(dir, 'piece.json'));
  const noJson = tool('textcheck.mjs', [dir, '--every', '6']);
  assert.equal(noJson.status, 1);
  assert.match(noJson.stdout, /text: FAIL/);
});

test('textcheck: an allowed window with no reason is still reported as allowed', () => {
  const { result, out } = capture(() => printTextCheck({ frames: 6, issues: [issue('overlaps other text', '"a" × "b"', 2, 2.5)] }, [[1.5, 3]]));
  assert.equal(result, true);
  assert.match(out, /OK {4}1 issue\(s\) in 1\.5–3s allowed by piece\.json review\.textIgnore: $/m);
});
