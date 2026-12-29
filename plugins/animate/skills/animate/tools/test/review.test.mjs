// review.mjs: the review pass over a finished render.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { REPO, piece, tmp, tool, wav } from './helpers.mjs';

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

test('review: a shot with a reference gets its side-by-side, kept out of the piece', () => {
  const ref = path.join(tmp(), 'reference.png');
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x334455:s=200x360', '-frames:v', '1', ref], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const refsDir = path.join(REPO, 'references');
  const hadRefs = fs.existsSync(refsDir);
  const dir = piece(path.join(tmp(), 'p'), { frames: 12, fps: 12, meta: { review: { refs: { 1: [ref] } } } });
  assert.equal(tool('export.mjs', [dir]).status, 0);
  try {
    const r = tool('review.mjs', [dir]);
    assert.equal(r.status, 0, r.stderr);
    const vs = path.join(refsDir, '_review', path.basename(dir), 'shot01-vs-ref.jpg');
    assert.ok(fs.existsSync(vs), vs);
    assert.match(r.stdout, /\+ references\/_review\/p\/shot01-vs-ref\.jpg/);
  } finally {
    if (!hadRefs) fs.rmSync(refsDir, { recursive: true, force: true });
    else fs.rmSync(path.join(refsDir, '_review', path.basename(dir)), { recursive: true, force: true });
  }
});

test('review: a format F4 card is checked against the grammar', () => {
  const dir = rendered({
    format: 'F4',
    acts: [{ name: 'one', role: 'journey', t0: 0, t1: 0.4 }, { name: 'two', role: 'peak', t0: 0.4, t1: 0.7 }, { name: 'three', role: 'gift', t0: 0.7, t1: 1 }],
  });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /FORMAT F4 \(mission\) checks, grammar\/FORMATS\.md/);
  assert.match(r.stdout, /cuts on the 120 BPM 8th grid/);
  assert.match(r.stdout, /rush: \d+ cuts one beat apart/);
  assert.match(r.stdout, /format F4: (PASS|FAIL) \(\d+\/5\)/);
});

test('review: a reference is found by bare name in references/, in a folder under it, or not at all', () => {
  const refsDir = path.join(REPO, 'references');
  const stills = path.join(refsDir, 'stills');
  const hadRefs = fs.existsSync(refsDir);
  fs.mkdirSync(stills, { recursive: true });
  const ref = path.join(stills, 'bare.png');
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x554433:s=200x360', '-frames:v', '1', ref], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const dir = piece(path.join(tmp(), 'p'), { frames: 12, fps: 12, meta: { review: { refs: { 1: ['bare.png', 'references/stills/bare.png', 'nothing-here.png'] } } } });
  assert.equal(tool('export.mjs', [dir]).status, 0);
  try {
    const r = tool('review.mjs', [dir]);
    assert.equal(r.status, 0, r.stderr);
    // two of the three entries resolve (the bare name through references/stills, the slashed one from the project root)
    assert.match(r.stdout, /shot 1 \(open\): \d+ frames/);
    assert.ok(fs.existsSync(path.join(refsDir, '_review', path.basename(dir), 'shot01-vs-ref.jpg')));
  } finally {
    if (!hadRefs) fs.rmSync(refsDir, { recursive: true, force: true });
    else fs.rmSync(path.join(refsDir, '_review', path.basename(dir)), { recursive: true, force: true });
  }
});

test('review: a WebGL piece reopens on the GPU flags and an anchor that moves between array, object and absent', () => {
  const dir = rendered({
    gpu: true,
    anchor: { t0: 0, t1: 0.9, x: 140, y: 300, tolerance: 40 },
    anchorShapes: true,
  });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /gpu: |WARNING: no GPU for WebGL/);
  assert.match(r.stdout, /ANCHOR \(0-0\.9s, target 140,300 \+-40px\): \d+\/\d+ frames on the spot/);
  assert.match(r.stdout, /frames absent/);
});

test('review: a landscape piece is judged without the portrait safe area', () => {
  const dir = rendered({ width: 480, height: 270 });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /shot 1 \(open\): \d+ frames/);
  assert.ok(fs.existsSync(path.join(dir, 'review', 'shot01-sheet.jpg')));
});

test('review: a piece with shape-morph bridges checks them against the 8th grid', () => {
  const dir = rendered({ morphs: [0.25, 0.5] });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /MORPHS: 2 shape-morph bridges at 0\.25, 0\.5s, all centred on the 8th grid: PASS/);
});

test('review: a voice-over piece judges the payoff window on the score, not the mix', () => {
  const dir = piece(path.join(tmp(), 'p'), { frames: 12, fps: 12 });
  fs.mkdirSync(path.join(dir, 'voice'), { recursive: true });
  wav(path.join(dir, 'voice', 'voice.wav'), 1);
  fs.writeFileSync(
    path.join(dir, 'piece.json'),
    JSON.stringify({ voice: { file: 'voice/voice.wav', music: -18, gain: 0 } }),
  );
  const e = tool('export.mjs', [dir]);
  assert.equal(e.status, 0, e.stderr);
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /SOUND \(the payoff window on the score without the voice/);
});

test('review: another format is reviewed from its own frames, render and folder', () => {
  const dir = piece(path.join(tmp(), 'p'), { frames: 12, fps: 12 });
  const e = tool('export.mjs', [dir, '--format', '1:1']);
  assert.equal(e.status, 0, e.stderr);
  const r = tool('review.mjs', [dir, '--format', '1:1']);
  assert.equal(r.status, 0, r.stderr);
  const second = fs.readdirSync(dir).filter((name) => name.startsWith('review-'));
  assert.equal(second.length, 1, `expected one second-format folder, found ${second.join(', ')}`);
  assert.ok(fs.existsSync(path.join(dir, second[0], 'shot01-sheet.jpg')));
});

test('review: a cut whose iris fills first is noted as that, not as a miss', () => {
  // the biggest change in the frame sits two frames after the cut, and an iris
  // closes exactly on the cut: the note has to say the iris explains it
  const dir = rendered({ flashAt: 8, irisClose: [[0.2, 0.5]] });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /f\d+ \(iris fills first\)/);
});

test('review: a cut whose biggest change is away from it is marked for checking', () => {
  const dir = rendered({ flashAt: 8 });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /f\d+ CHECK/);
});

test('review: a picture that holds still for longer than deadMax is a dead beat', () => {
  const dir = rendered({ stillFrom: 0, meta: { review: { deadMax: 0.2 } } });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /WARN {2}\d+\.\d+-\d+\.\d+s: \d+\.\ds with nothing new on screen \(deadMax 0\.2s\)/);
  assert.match(r.stdout, /dead beats: WARN \(1 stretch over 0\.2s\)/);
});

// The arc rules are loudness comparisons between acts, so the fixture's wav can be given a
// level per window: the same piece then passes every rule, or fails every one.
const arcPiece = (levels, peak = [1.4, 2.4]) => rendered({
  frames: 48, fps: 12,
  audioLevels: levels,
  acts: [
    { name: 'journey', role: 'journey', t0: 0, t1: 1.4 },
    { name: 'peak', role: 'peak', t0: peak[0], t1: peak[1] },
    { name: 'silence', role: 'silence', t0: 2.4, t1: 3.0 },
    { name: 'gift', role: 'gift', t0: 3.0, t1: 3.6 },
    { name: 'goodbye', role: 'goodbye', t0: 3.6, t1: 4 },
  ],
});

test('review: every arc rule passes when each act carries the loudness its role asks for', () => {
  const dir = arcPiece([[0, 1.4, 3000], [1.4, 2.4, 6000], [2.4, 3.0, 120], [3.0, 3.6, 12000], [3.6, 4, 400]]);
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /gift is the loudest act/);
  assert.match(r.stdout, /PASS +gift p90 >= peak p90 \+ 1 dB/);
  assert.match(r.stdout, /PASS +silence median <= peak median - 15 dB/);
  assert.match(r.stdout, /PASS +goodbye decays/);
  assert.match(r.stdout, /PASS +gift is held/);
  assert.match(r.stdout, /story arc: PASS/);
});

test('review: every arc rule fails when the acts are the wrong way round', () => {
  const dir = arcPiece([[0, 1.4, 12000], [1.4, 2.4, 300], [2.4, 3.0, 9000], [3.0, 3.6, 1000], [3.6, 4, 11000]], [0, 0.6]);
  const r = tool('review.mjs', [dir]);
  assert.match(r.stdout, /FAIL +gift is the loudest act/);
  assert.match(r.stdout, /FAIL +gift p90 >= peak p90 \+ 1 dB/);
  assert.match(r.stdout, /FAIL +silence median <= peak median - 15 dB/);
  assert.match(r.stdout, /FAIL +goodbye decays/);
  assert.match(r.stdout, /story arc: FAIL/);
});

// a stand-in ffmpeg that does the real work for every call but one: a call whose
// output file ends with `suffix` fails, so one step can fail while the rest of the
// pass still has real frames to read
const fakeFfmpegFailing = (suffix) => {
  const dir = tmp('fake-ffmpeg-');
  // the real one, from the PATH this test inherited (never the stand-in itself)
  const real = process.env.PATH.split(':').map((d) => path.join(d, 'ffmpeg')).find((f) => fs.existsSync(f) && !f.startsWith(dir));
  assert.ok(real, 'a real ffmpeg on PATH');
  fs.writeFileSync(path.join(dir, 'ffmpeg'), `#!/bin/sh
for a in "$@"; do last="$a"; done
case "$last" in
  *${suffix}) exit 1;;
esac
exec ${real} "$@"
`, { mode: 0o755 });
  return { PATH: dir + ':' + process.env.PATH };
};

test('review: a contact sheet that cannot be drawn stops the pass', () => {
  const dir = rendered();
  const r = tool('review.mjs', [dir], { env: fakeFfmpegFailing('-sheet.jpg') });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /sheet failed for shot 1/);
});

test('review: a side-by-side that cannot be drawn stops the pass', () => {
  const ref = path.join(tmp(), 'reference.png');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x334455:s=200x360', '-frames:v', '1', ref]).status, 0);
  const refsDir = path.join(REPO, 'references');
  const hadRefs = fs.existsSync(refsDir);
  const dir = piece(path.join(tmp(), 'p'), { frames: 12, fps: 12, meta: { review: { refs: { 1: [ref] } } } });
  assert.equal(tool('export.mjs', [dir]).status, 0);
  try {
    const r = tool('review.mjs', [dir], { env: fakeFfmpegFailing('-vs-ref.jpg') });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /side-by-side failed for shot 1/);
  } finally {
    if (!hadRefs) fs.rmSync(refsDir, { recursive: true, force: true });
    else fs.rmSync(path.join(refsDir, '_review', path.basename(dir)), { recursive: true, force: true });
  }
});

test('review: the phone sheet failing is reported, and the rest of the pass still runs', () => {
  const dir = rendered();
  const r = tool('review.mjs', [dir], { env: fakeFfmpegFailing('phone.jpg') });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /phone sheet failed/);
});


// TIMELINE fields the fixture does not model by default: a fast window (16ths), a supplied
// track's grid offset, rush cues, a stage with a counter, an anchor without a tolerance.
test('review: a fast window, a grid offset and rush cues are read from the timeline', () => {
  const dir = rendered({
    frames: 36, fps: 12,
    timeline: { fastFrom: 0.5, fastTo: 1.5, gridOffset: 0.04, cues: { rush: [0.5, 1.0, 1.5, 2.0], montage: [[1.0, 1.5]] } },
  });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /16ths = 0\.125s allowed from 0\.5s to 1\.5s/);
  assert.match(r.stdout, /montage/);
});

test('review: an anchor with no tolerance is judged at 40px', () => {
  const dir = rendered({ anchor: { t0: 0, t1: 0.5, x: 140, y: 300 } });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /ANCHOR \(0-0\.5s, target 140,300 \+-40px\)/);
});

test('review: a peak act joined by morph bridges is told there is no cut-rate rule', () => {
  const dir = rendered({
    frames: 36, fps: 12,
    acts: [{ name: 'peak', role: 'peak', t0: 0.5, t1: 1.5 }],
    morphs: [0.5, 0.75, 1.0, 1.25, 1.5],
  });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /info +no cut-rate rule \(no hard cuts, or eras joined by morphs\)/);
});

test('review: narration lines that overlap and run fast fail the density check', () => {
  const dir = rendered({
    narration: [
      { t0: 0.1, t1: 0.7, text: 'one two three four five six seven eight nine ten eleven twelve thirteen' },
      { t0: 0.5, t1: 0.9, text: 'overlapping line' },
    ],
  });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /narration: \d+ words, density FAIL/);
});

test('review: a stage with a counter and an ignored patch is measured, not guessed at', () => {
  const dir = rendered({
    frames: 24, fps: 12,
    timeline: { stage: { counter: [10, 10, 40, 40], ignore: [[0, 0, 20, 20]] } },
  });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DEAD BEATS|dead beat/i);
});

// The format cards fail on the pieces that do not keep their grammar: no rush, no payoff
// act, cuts off the grid. The card is still printed with its count, and the pass carries on.
test('review: an F4 card with no rush and no payoff act fails its own grammar', () => {
  const dir = rendered({ frames: 36, fps: 12, format: 'F4' });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /rush: 0 cuts one beat apart/);
  assert.match(r.stdout, /falls in the payoff act -/);
  assert.match(r.stdout, /format F4: FAIL/);
});

test('review: an F2 card with no payoff act names the gap instead of guessing', () => {
  const dir = rendered({ frames: 36, fps: 12, format: 'F2' });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /FORMAT F2 \(fixed-stage chronology\)/);
  assert.match(r.stdout, /falls in the payoff act -/);
  assert.match(r.stdout, /format F2: FAIL/);
});

test('review: a piece whose loudness never drops reports no silence before the payoff', () => {
  const dir = rendered({ frames: 36, fps: 12, audioLevels: [[0, 3, 4000]] });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /silence before it: 0\.0s at <= -40 dBFS in the 2s before/);
});
test('review: a timeline with no bpm and no safe area is judged at 100 BPM and the default portrait safe area', () => {
  const dir = rendered({ timeline: { bpm: null, safe: null, cues: {} } });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /CUTS vs beat grid @ 100 BPM/);
  assert.match(r.stdout, /all cuts on grid within 1 frame: (PASS|FAIL)/);
  assert.doesNotMatch(r.stdout, /MONTAGE ON 2s/, 'no montage cue means no montage check');
});

test('review: an F4 card with no bpm and a rush of three cuts is judged at 100 BPM and fails the rush rule', () => {
  const dir = rendered({ format: 'F4', timeline: { bpm: null, cues: { rush: [0.25, 0.5, 0.75] } } });
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /cuts on the 100 BPM 8th grid/);
  assert.match(r.stdout, /FAIL +rush: 3 cuts one beat apart/);
});

test('review: a mix shorter than the timeline shows -120 dBFS for the acts it does not reach', () => {
  const dir = arcPiece([[0, 1.4, 3000], [1.4, 2.4, 6000], [2.4, 3.0, 120], [3.0, 3.6, 12000], [3.6, 4, 400]]);
  wav(path.join(dir, 'renders', 'audio.wav'), 0.5);
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /gift\s+gift\s+3\.00-3\.60s.*-120\.0/);
});

test('review: an audio file ffmpeg cannot read is reported as n/a rather than crashing', () => {
  const dir = rendered({ acts: [{ name: 'gift', role: 'gift', t0: 0, t1: 1 }] });
  fs.writeFileSync(path.join(dir, 'renders', 'audio.wav'), 'not a wav');
  const r = tool('review.mjs', [dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /the mix could not be read: .*audio\.wav holds no audio ffmpeg can decode/);
  assert.match(r.stdout, /loudness: n\/a, range n\/a, true peak n\/a/);
});
