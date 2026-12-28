// review.mjs: the review pass over a finished render.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { piece, tmp, tool } from './helpers.mjs';

// a rendered piece to review: export writes the frames, the audio and the mp4
const rendered = (o = {}) => {
  const dir = piece(path.join(tmp(), 'p'), { frames: 12, fps: 12, ...o });
  const r = tool('export.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  return dir;
};

test('review: no piece is a usage error', () => {
  const r = tool('review.mjs', []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/review\.mjs/);
});

test('review: a piece that was never rendered is refused', () => {
  const dir = piece(path.join(tmp(), 'p'), { frames: 12, fps: 12 });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no render at .*final\.mp4 - run export\.mjs first/);
});

test('review: the pass writes a sheet per shot and reports cuts, pacing, text, sound and dead beats', () => {
  const dir = rendered();
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'review', 'shot01-sheet.jpg')));
  assert.ok(fs.existsSync(path.join(dir, 'review', 'shot02-sheet.jpg')));
  assert.ok(fs.existsSync(path.join(dir, 'review', 'phone.jpg')));
  assert.match(r.stdout, /shot 1 \(open\): \d+ frames/);
  assert.match(r.stdout, /CUTS vs beat grid @ 120 BPM, 12fps/);
  assert.match(r.stdout, /all cuts on grid within 1 frame: (PASS|FAIL)/);
  assert.match(r.stdout, /PACING: 1 hard cuts/);
  assert.match(r.stdout, /MONTAGE ON 2s/);
  assert.match(r.stdout, /FLAT FRAMES \(contrast < 6\/255\)/);
  assert.match(r.stdout, /LOOP: diff\(last=/);
  assert.match(r.stdout, /TEXT \(every string drawn/);
  assert.match(r.stdout, /SOUND \(mix: renders\/audio\.wav\)/);
  assert.match(r.stdout, /loudest 100ms window/);
  assert.match(r.stdout, /loudness: .*LUFS integrated/);
  assert.match(r.stdout, /DEAD BEATS/);
  assert.match(r.stdout, /PHONE SHEET: review\/phone\.jpg/);
  assert.match(r.stdout, /video: 270x480, 12 frames decoded/);
});

test('review: acts, narration, an anchor and a format card are all checked', () => {
  const dir = rendered({
    acts: [
      { name: 'one', role: 'journey', t0: 0, t1: 0.5 },
      { name: 'two', role: 'gift', t0: 0.5, t1: 0.9 },
      { name: 'three', role: 'goodbye', t0: 0.9, t1: 1 },
    ],
    narration: [{ t0: 0.1, t1: 0.6, text: 'A tiny seed wakes up.', hits: [{ word: 'seed', t: 0.5 }] }],
    anchor: { t0: 0, t1: 0.5, x: 140, y: 300, tolerance: 40 },
    format: 'F2',
    morphs: [0.25, 0.5, 0.75, 1],
  });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /NARRATION \(voice-over added outside; checks density and word hits\)/);
  assert.match(r.stdout, /hit "seed" @ 0\.50s -> nearest cut/);
  assert.match(r.stdout, /narration: 5 words, density (PASS|FAIL)/);
  assert.match(r.stdout, /STORY ARC \(loudness in dBFS over 100ms windows/);
  assert.match(r.stdout, /gift is held: <= 0\.5 cuts\/s/);
  assert.match(r.stdout, /story arc: (PASS|FAIL) \(\d+\/\d+ rules\)/);
  assert.match(r.stdout, /ANCHOR \(0-0\.5s, target 140,300 \+-40px\)/);
  assert.match(r.stdout, /anchor: (PASS|FAIL)/);
  assert.match(r.stdout, /FORMAT F2 \(fixed-stage chronology\) checks/);
  assert.match(r.stdout, /format F2: (PASS|FAIL) \(\d+\/6\)/);
});

test('review: --format 1:1 reviews that format in its own folder', () => {
  const dir = rendered();
  const r = tool('export.mjs', [dir, '--format', '1:1']);
  assert.equal(r.status, 0, r.stderr);
  const v = tool('review.mjs', [dir, '--format', '1:1']);
  assert.equal(v.status, 0, v.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'review-270x480', 'shot01-sheet.jpg')));
  assert.match(v.stdout, /video: 270x480/);
});
