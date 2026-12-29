// export.mjs: frames, audio, the mux, and every optional part of the render.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { has, piece, tmp, tool, wav } from './helpers.mjs';
import { captionFont } from '../captions.mjs';

const frames = (dir) => (fs.existsSync(path.join(dir, 'frames')) ? fs.readdirSync(path.join(dir, 'frames')).sort() : []);

// a piece small enough to export in a couple of seconds: 12 frames at 12fps
const smallPiece = (o = {}) => {
  const dir = piece(path.join(tmp(), 'p'), { frames: 12, fps: 12, ...o });
  return dir;
};

test('export: no piece is a usage error', () => {
  const r = tool('export.mjs', []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/export\.mjs/);
});

test('export: --no-audio --no-mux writes the frames of the range asked for', () => {
  const dir = smallPiece();
  const r = tool('export.mjs', [dir, '--no-audio', '--no-mux', '--from', '2', '--to', '5', '--workers', '2']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(frames(dir), ['f0002.png', 'f0003.png', 'f0004.png', 'f0005.png']);
  assert.match(r.stdout, /index\.html: 270x480, 12 frames @ 12fps \(1\.0000s\)/);
  assert.match(r.stdout, /frames 2\.\.5 written/);
});

test('export: a full run writes the audio and muxes the mp4', () => {
  const dir = smallPiece();
  const r = tool('export.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(frames(dir).length, 12);
  assert.ok(fs.existsSync(path.join(dir, 'renders', 'audio.wav')));
  const mp4 = path.join(dir, 'renders', 'final.mp4');
  assert.ok(fs.existsSync(mp4) && fs.statSync(mp4).size > 0);
  assert.match(r.stdout, /audio\.wav written/);
  assert.match(r.stdout, /wrote .*final\.mp4/);
});

test('export: stems are written when the piece has them', () => {
  const dir = smallPiece({ stems: true });
  const r = tool('export.mjs', [dir, '--no-mux']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'renders', 'stem-music.wav')));
  assert.ok(fs.existsSync(path.join(dir, 'renders', 'stem-sfx.wav')));
  assert.match(r.stdout, /stems written: stem-music\.wav, stem-sfx\.wav/);
});

test('export: a supplied track replaces the music and is mixed with the sfx stem', () => {
  const dir = smallPiece({ stems: true });
  fs.mkdirSync(path.join(dir, 'audio'), { recursive: true });
  wav(path.join(dir, 'audio', 'track.wav'), 2);
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ music: { file: 'audio/track.wav', start: 0.25, gain: -3, fade: 0.4 } }));
  const r = tool('export.mjs', [dir, '--no-mux']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'renders', 'stem-music.wav')));
  assert.match(r.stdout, /music: track\.wav from 0\.25s/);
  assert.match(r.stdout, /the score's sfx stem/);
});

test('export: a supplied track with no sfx stem is mixed alone', () => {
  const dir = smallPiece();
  fs.mkdirSync(path.join(dir, 'audio'), { recursive: true });
  wav(path.join(dir, 'audio', 'track.wav'), 2);
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ music: { file: 'audio/track.wav' } }));
  const r = tool('export.mjs', [dir, '--no-mux']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /music: track\.wav from 0s/);
});

test('export: a music file that is not there stops the run', () => {
  const dir = smallPiece();
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ music: { file: 'audio/missing.wav' } }));
  const r = tool('export.mjs', [dir, '--no-mux']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /music file not found: .*missing\.wav/);
});

test('export: the voice-over is mixed over the score and kept as its own stem', () => {
  const dir = smallPiece();
  fs.mkdirSync(path.join(dir, 'voice'), { recursive: true });
  wav(path.join(dir, 'voice', 'voice.wav'), 1);
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ voice: { file: 'voice/voice.wav', music: -18, gain: 0 } }));
  const r = tool('export.mjs', [dir, '--no-mux']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'renders', 'audio-score.wav')));
  assert.ok(fs.existsSync(path.join(dir, 'renders', 'stem-voice.wav')));
  assert.match(r.stdout, /voice: voice\.wav over the score at -18 dB/);
});

test('export: a voice file that is not there stops the run', () => {
  const dir = smallPiece();
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ voice: { file: 'voice/missing.wav' } }));
  const r = tool('export.mjs', [dir, '--no-mux']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /voice file not found: .*missing\.wav \(run tools\/voice\.mjs\)/);
});

test('export: --only-audio swaps the score into an existing master', () => {
  const dir = smallPiece();
  const first = tool('export.mjs', [dir]);
  assert.equal(first.status, 0, first.stderr);
  const mp4 = path.join(dir, 'renders', 'final.mp4');
  const before = fs.statSync(mp4).mtimeMs;
  const r = tool('export.mjs', [dir, '--only-audio']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /remuxed the new audio into/);
  assert.ok(fs.existsSync(mp4));
  assert.ok(fs.statSync(mp4).mtimeMs >= before);
});

test('export: --share writes a smaller encode beside the master', () => {
  const dir = smallPiece();
  const r = tool('export.mjs', [dir, '--share']);
  assert.equal(r.status, 0, r.stderr);
  const share = path.join(dir, 'renders', 'share.mp4');
  assert.ok(fs.existsSync(share));
  assert.ok(fs.statSync(share).size <= fs.statSync(path.join(dir, 'renders', 'final.mp4')).size);
});

test('export: --formats runs the exporter once per format, each with its own frames and render', () => {
  const dir = smallPiece();
  const r = tool('export.mjs', [dir, '--formats', '1:1,9:16']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /=== format 1:1/);
  assert.match(r.stdout, /=== format 9:16/);
  assert.ok(fs.existsSync(path.join(dir, 'frames-270x480')));
  assert.ok(fs.existsSync(path.join(dir, 'renders', 'final-270x480.mp4')));
});

test('export: --blur averages sub-frames for a style on 1s, and says so when the style is on 2s', () => {
  const dir = smallPiece();
  const r = tool('export.mjs', [dir, '--blur', '3', '--no-audio', '--no-mux', '--from', '0', '--to', '1']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(frames(dir).length, 2);

  const slow = smallPiece({ ones: false });
  const s = tool('export.mjs', [slow, '--blur', '2', '--no-audio', '--no-mux', '--from', '0', '--to', '1']);
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stderr, /warning: --blur 2 does nothing for a style on 2s/);
});

test('export: narration becomes an srt and a captioned preview', () => {
  const dir = smallPiece({ narration: [{ t0: 0, t1: 0.5, text: 'A tiny seed.' }, { t0: 0.5, t1: 1, text: 'It grows.' }] });
  const r = tool('export.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  const srt = fs.readFileSync(path.join(dir, 'renders', 'narration.srt'), 'utf8');
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:00,500\nA tiny seed\./);
  assert.match(srt, /2\n00:00:00,500 --> 00:00:01,000\nIt grows\./);
  assert.ok(fs.existsSync(path.join(dir, 'renders', 'final-captions.mp4')));
  assert.match(r.stdout, /\(narration preview\)/);
});

test('export: --no-captions keeps the srt out of the render', () => {
  const dir = smallPiece({ narration: [{ t0: 0, t1: 1, text: 'Only one line.' }] });
  const r = tool('export.mjs', [dir, '--no-captions']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(dir, 'renders', 'narration.srt')));
});

test('export: an old tail of frames is removed so the image sequence cannot join it on', () => {
  const dir = smallPiece();
  fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'frames', 'f0099.png'), 'stale');
  const r = tool('export.mjs', [dir, '--no-audio', '--no-mux', '--from', '0', '--to', '1']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(dir, 'frames', 'f0099.png')));
});

test('export: a piece whose wav renderer is missing stops before the mux', () => {
  const dir = smallPiece();
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace(/window\.renderAudioWav = async \(\) => wavB64\([^)]*\);/, '');
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  const r = tool('export.mjs', [dir, '--no-mux', '--from', '0', '--to', '0']);
  assert.notEqual(r.status, 0);
  assert.ok(has('ffmpeg'));
});

test('export: a WebGL piece relaunches on the GPU flags and reports the renderer', () => {
  const dir = smallPiece({ gpu: true });
  const r = tool('export.mjs', [dir, '--no-audio', '--no-mux', '--from', '0', '--to', '0']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /gpu: |WARNING: no GPU for WebGL/);
  assert.equal(frames(dir).length, 1);
});

test('export: the caption font is the one the platform has', () => {
  assert.equal(captionFont('win32'), 'Consolas');
  assert.equal(captionFont('darwin'), 'Menlo');
  assert.equal(captionFont('linux'), 'DejaVu Sans Mono');
  assert.equal(captionFont(), captionFont(process.platform));
});

// a stand-in ffmpeg on PATH: it counts its calls and fails from the one after `ok`,
// so each failure path can be reached without breaking the ones before it
const fakeFfmpeg = (ok) => {
  const dir = tmp('fake-ffmpeg-');
  fs.writeFileSync(path.join(dir, 'ffmpeg'), `#!/bin/sh
C="${dir}/count"
n=0; [ -f "$C" ] && read n < "$C"
n=$((n+1)); echo $n > "$C"
[ "$n" -gt ${ok} ] && exit 1
for a in "$@"; do last="$a"; done
case "$last" in *.mp4|*.wav|*.m4a) : > "$last";; esac
exit 0
`, { mode: 0o755 });
  return { PATH: dir + ':' + process.env.PATH };
};

test('export: ffmpeg failing stops the run', () => {
  const dir = smallPiece();
  const r = tool('export.mjs', [dir], { env: fakeFfmpeg(0) });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ffmpeg failed/);
});

test('export: a music mix that fails stops the run', () => {
  const dir = smallPiece({ stems: true });
  fs.mkdirSync(path.join(dir, 'audio'), { recursive: true });
  wav(path.join(dir, 'audio', 'track.wav'), 2);
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ music: { file: 'audio/track.wav' } }));
  const r = tool('export.mjs', [dir], { env: fakeFfmpeg(0) });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /music mix failed/);
});

test('export: a voice mix that fails stops the run', () => {
  const dir = smallPiece();
  fs.mkdirSync(path.join(dir, 'voice'), { recursive: true });
  wav(path.join(dir, 'voice', 'voice.wav'), 1);
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ voice: { file: 'voice/voice.wav' } }));
  const r = tool('export.mjs', [dir], { env: fakeFfmpeg(0) });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /voice mix failed/);
});

test('export: the caption burn failing stops the run', () => {
  const dir = smallPiece({ narration: [{ t: 0.5, text: 'a line' }] });
  const r = tool('export.mjs', [dir], { env: fakeFfmpeg(1) });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /caption burn failed/);
});

test('export: the remux failing stops the run', () => {
  const dir = smallPiece();
  fs.mkdirSync(path.join(dir, 'renders'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'renders', 'final.mp4'), 'an existing master');
  const r = tool('export.mjs', [dir, '--only-audio'], { env: fakeFfmpeg(0) });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /remux failed/);
});

test('export: the share encode failing stops the run', () => {
  const dir = smallPiece();
  const r = tool('export.mjs', [dir, '--share'], { env: fakeFfmpeg(1) });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /share encode failed/);
});

test('export: a long piece reports its pace and shares the queue between workers', () => {
  const dir = piece(path.join(tmp(), 'p'), { frames: 30, fps: 12 });
  const r = tool('export.mjs', [dir, '--no-audio', '--no-mux', '--workers', '2']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(frames(dir).length, 30);
  assert.match(r.stdout, /24\/30 frames/);
});

test('export: a format run stops when one of its children does', () => {
  const dir = smallPiece();
  const r = tool('export.mjs', [dir, '--formats', '1:1,9:16', '--no-audio'], { env: fakeFfmpeg(0) });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /=== format 1:1/);
});

test('export: a piece with no piece.json still exports', () => {
  const dir = smallPiece();
  fs.rmSync(path.join(dir, 'piece.json'));
  const r = tool('export.mjs', [dir, '--no-audio', '--no-mux', '--from', '0', '--to', '0']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(frames(dir).length, 1);
});



test('export: a piece with no wav renderer muxes the picture alone', () => {
  const dir = piece(path.join(tmp(), 'p'), { frames: 12, fps: 12, noAudio: true });
  const r = tool('export.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'renders', 'final.mp4')));
});

test('export: a page that logs an error has it printed', () => {
  const dir = piece(path.join(tmp(), 'p'), { frames: 12, fps: 12, consoleError: true });
  const r = tool('export.mjs', [dir, '--no-audio', '--no-mux', '--from', '0', '--to', '1']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /console: bad pixel at \d+/);
});

test('export: a voice-over with no music level is mixed at the -14 dB default', () => {
  const dir = smallPiece();
  fs.mkdirSync(path.join(dir, 'voice'), { recursive: true });
  wav(path.join(dir, 'voice', 'voice.wav'), 1);
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ voice: { file: 'voice/voice.wav' } }));
  const r = tool('export.mjs', [dir, '--no-mux']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /voice: voice\.wav over the score at -14 dB/);
});

test('export: a landscape piece burns its captions with the landscape margins', () => {
  const dir = piece(path.join(tmp(), 'p'), {
    width: 480, height: 270, frames: 12, fps: 12,
    narration: [{ t0: 0, t1: 0.5, text: 'A tiny seed.' }, { t0: 0.5, t1: 1, text: 'It grows.' }],
  });
  const r = tool('export.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'renders', 'final-captions.mp4')));
  assert.match(r.stdout, /\(narration preview\)/);
});
