// voice.mjs: the voice-over assembled from its takes, and the word times.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { has, tmp, tool, wav } from './helpers.mjs';
import { alignLine, scratchVoice, transcribe } from '../voice.mjs';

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

test('voice: the scratch voice uses the OS it is told to, not the one running it', () => {
  const calls = [];
  const run = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { status: 0 }; };
  assert.equal(scratchVoice('hello', '/tmp/x.wav', { platform: 'win32', rate: 2, run }), true);
  assert.equal(calls[0].cmd, 'powershell');
  assert.match(calls[0].args.join(' '), /\$s\.Rate = 2/);
  assert.equal(calls[0].opts.env.VO_TEXT, 'hello');
  assert.equal(calls[0].opts.env.VO_OUT, '/tmp/x.wav');
  assert.equal(scratchVoice('hi', '/tmp/y.wav', { platform: 'darwin', run }), true);
  assert.deepEqual(calls[1].args, ['-o', '/tmp/y.wav', '--data-format=LEI16@22050', 'hi']);
  assert.equal(scratchVoice('hi', '/tmp/z.wav', { platform: 'linux', run }), true);
  assert.deepEqual(calls[2].args, ['-w', '/tmp/z.wav', 'hi']);
  assert.equal(scratchVoice('hi', '/tmp/z.wav', { platform: 'linux', run: () => ({ status: 1 }) }), false);
});

test('voice: the recogniser is a parameter too, and both of its answers are handled', () => {
  const heard = [{ w: 'a', t0: 0.1, t1: 0.3 }];
  assert.deepEqual(transcribe('/tmp/v.wav', { run: () => ({ status: 0, stdout: Buffer.from('noise\n' + JSON.stringify(heard) + '\n') }) }), heard);
  assert.equal(transcribe('/tmp/v.wav', { run: () => ({ status: 1 }) }), null);
  assert.equal(transcribe('/tmp/v.wav', { run: () => ({ status: 0, stdout: Buffer.from('not json') }) }), null);
  const seen = [];
  transcribe('/tmp/v.wav', { platform: 'win32', model: 'tiny.en', run: (cmd, args) => { seen.push([cmd, args]); return { status: 1 }; } });
  assert.equal(seen[0][0], 'python');
  assert.ok(seen[0][1].includes('tiny.en'));
  const seen2 = [];
  transcribe('/tmp/v.wav', { platform: 'linux', run: (cmd) => { seen2.push(cmd); return { status: 1 }; } });
  assert.equal(seen2[0], 'python3');
});

test('voice: a line is timed from what was heard, and the words it missed are filled between their neighbours', () => {
  const heard = [
    { w: 'a', t0: 0.1, t1: 0.2 }, { w: 'tiny', t0: 0.25, t1: 0.5 },
    { w: 'wakes', t0: 1.2, t1: 1.4 }, { w: 'up', t0: 1.45, t1: 1.6 },
  ];
  const r = alignLine({ text: 'A tiny seed wakes up', t0: 0, t1: 2 }, heard);
  assert.equal(r.matched, 4);
  assert.deepEqual(r.words.map((w) => w.w), ['A', 'tiny', 'seed', 'wakes', 'up']);
  assert.deepEqual([r.words[0].t0, r.words[0].t1], [0.1, 0.2]);
  assert.ok(!('est' in r.words[0]), 'a heard word carries no estimate flag');
  assert.ok(r.words[2].t0 >= 0.5 && r.words[2].t1 <= 1.2, 'the missed word sits between its neighbours');
  const none = alignLine({ text: 'One two', t0: 0, t1: 1 }, null);
  assert.equal(none.matched, 0);
  assert.ok(none.words.every((w) => w.est === true));
});

test('voice: a line with no id of its own is named by its place in the script', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'voice'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'voice', 'script.json'), JSON.stringify({ lines: [{ text: 'One line.' }] }));
  wav(path.join(dir, 'voice', 'l1.wav'), 1);
  const r = tool('voice.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  const voice = JSON.parse(fs.readFileSync(path.join(dir, 'voice.json'), 'utf8'));
  assert.equal(voice.lines[0].id, 'l1');
  assert.equal(voice.lines[0].take, 'voice/l1.wav');
});

test('voice: a take that cannot be decoded stops the run and names the file', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'voice'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'voice', 'script.json'), JSON.stringify({ lines: [{ id: 'open', text: 'One line.', file: 'open.wav' }] }));
  fs.writeFileSync(path.join(dir, 'voice', 'open.wav'), 'this is not a wav file');
  const r = tool('voice.mjs', [dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /could not decode .*open\.wav/);
  assert.equal(fs.existsSync(path.join(dir, 'voice.json')), false, 'no voice.json is written');
});

test('voice: a word the recogniser heard but the script does not have is skipped over', () => {
  const heard = [
    { w: 'A', t0: 0.0, t1: 0.2 },
    { w: 'uh', t0: 0.2, t1: 0.3 },
    { w: 'seed', t0: 0.3, t1: 0.6 },
  ];
  const r = alignLine({ text: 'A seed', t0: 0, t1: 1 }, heard);
  assert.equal(r.matched, 2);
  assert.deepEqual(r.words.map((w) => w.w), ['A', 'seed']);
  assert.deepEqual([r.words[1].t0, r.words[1].t1], [0.3, 0.6]);
});

test('voice: words the recogniser missed at the ends of a line fill from the line itself', () => {
  const heard = [{ w: 'seed', t0: 0.4, t1: 0.7 }];
  const r = alignLine({ text: 'A seed wakes', t0: 0.1, t1: 1.1 }, heard);
  assert.equal(r.matched, 1);
  const [first, middle, last] = r.words;
  assert.equal(first.est, true);
  assert.equal(first.t0, 0.1, 'a missed word at the start begins where the line does');
  assert.equal(last.est, true);
  assert.equal(last.t1, 1.1, 'a missed word at the end finishes where the line does');
  assert.ok(middle.t0 >= 0.4 && middle.t1 <= 0.7);
});

// a stand-in for the word-timing pass: the tool runs `python3 voice_words.py <wav> --model <m>`,
// so a python3 first on PATH answers with the same shape the real one does
const fakeWords = (words) => {
  const dir = tmp('fake-python-');
  fs.writeFileSync(path.join(dir, 'python3'), `#!/bin/sh
echo "loading"
echo '${JSON.stringify(words)}'
`, { mode: 0o755 });
  return { PATH: dir + ':' + process.env.PATH };
};

test('voice: a partly-heard line says how many words it heard, and a dangling --model still finishes', () => {
  const dir = voicePiece(tmp(), [{ id: 'open', text: 'A tiny seed wakes up.' }]);
  // three of the five words heard: the rest are filled between their neighbours
  const heard = [{ w: 'A', t0: 0.1, t1: 0.2 }, { w: 'tiny', t0: 0.25, t1: 0.4 }, { w: 'seed', t0: 0.45, t1: 0.6 }];
  const r = tool('voice.mjs', [dir, '--model'], { env: fakeWords(heard) });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /word times [1-4]\/5 heard, the rest filled in/, 'some words heard, the rest filled in');
});
