// voice.mjs: the voice-over assembled from its takes, and the word times.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { has, tmp, tool, wav } from './helpers.mjs';

function voicePiece(dir, lines = [{ id: 'open', text: 'A tiny seed wakes up.', after: 0.2 }, { id: 'close', text: 'And it grows.' }]) {
  fs.mkdirSync(path.join(dir, 'voice'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'voice', 'script.json'), JSON.stringify({ lead: 0.5, tail: 1.0, lines }));
  for (const l of lines) wav(path.join(dir, 'voice', `${l.id}.wav`), 1.5);
  return dir;
}

test('voice: no piece is a usage error', () => {
  const r = tool('voice.mjs', []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/voice\.mjs/);
});

test('voice: the takes are placed on the timeline and every word gets a time', () => {
  const dir = voicePiece(tmp());
  const r = tool('voice.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'voice', 'voice.wav')));
  const voice = JSON.parse(fs.readFileSync(path.join(dir, 'voice.json'), 'utf8'));
  assert.equal(voice.lines.length, 2);
  assert.equal(voice.lead, 0.5);
  assert.equal(voice.tail, 1);
  assert.ok(voice.lines[0].t0 >= 0.5 - 1e-6);
  assert.ok(voice.lines[1].t0 > voice.lines[0].t1, 'the second line starts after the first, plus its pause');
  assert.equal(voice.lines[0].take, 'voice/open.wav');
  const words = voice.lines[0].words;
  assert.deepEqual(words.map((w) => w.w), ['A', 'tiny', 'seed', 'wakes', 'up.']);
  for (const w of words) assert.ok(w.t1 > w.t0);
  assert.ok(voice.duration > voice.lines[1].t1);
  assert.match(r.stdout, /voice: 2 lines, 8 words/);
  assert.match(r.stdout, /word times (estimated|.* heard)/);
});

test('voice: a line with no take is named and the run stops, unless --scratch asks for a timing voice', () => {
  const dir = voicePiece(tmp(), [{ id: 'open', text: 'A tiny seed wakes up.' }]);
  fs.rmSync(path.join(dir, 'voice', 'open.wav'));
  const r = tool('voice.mjs', [dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /missing take for line "open": .*open\.wav/);
  if (!has('espeak')) {
    const s = tool('voice.mjs', [dir, '--scratch']);
    assert.equal(s.status, 1);
    assert.match(s.stderr, /scratch voice failed for open/);
  }
});

test('voice: a line named without a file falls back to <id>.wav', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'voice'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'voice', 'script.json'), JSON.stringify({ lines: [{ id: 'only', text: 'One line.' }] }));
  wav(path.join(dir, 'voice', 'only.wav'), 1);
  const r = tool('voice.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  const voice = JSON.parse(fs.readFileSync(path.join(dir, 'voice.json'), 'utf8'));
  assert.equal(voice.lines[0].id, 'only');
  assert.equal(voice.lead, 0.8);
  assert.equal(voice.tail, 1.5);
});
