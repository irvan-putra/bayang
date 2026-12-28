// beats.mjs: the beat map of a supplied track.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { tmp, tool } from './helpers.mjs';

// a click every 0.5s: 120 BPM, with the click band well inside the low-band split
const clicks = (file, seconds = 6) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi',
    '-i', `aevalsrc='if(lt(mod(t\\,0.5)\\,0.03)\\,0.9*sin(2*PI*1000*t)\\,0)':s=22050:d=${seconds}`,
    '-ac', '1', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return file;
};

test('beats: no track or no destination is a usage error', () => {
  const r = tool('beats.mjs', []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/beats\.mjs/);
});

test('beats: a click track comes back at its tempo, with beats, bars and hits', () => {
  const dir = tmp();
  const track = clicks(path.join(dir, 'clicks.wav'));
  const r = tool('beats.mjs', [track, dir]);
  assert.equal(r.status, 0, r.stderr);
  const map = JSON.parse(fs.readFileSync(path.join(dir, 'beats.json'), 'utf8'));
  assert.ok(Math.abs(map.bpm - 120) < 2, `bpm ${map.bpm}`);
  assert.ok(map.beats.length >= 10, `beats ${map.beats.length}`);
  assert.ok(map.downbeats.length >= 2);
  assert.ok(map.hits.length >= 1);
  assert.equal(map.source, 'clicks.wav');
  assert.equal(map.start, 0);
  assert.ok(map.period > 0.4 && map.period < 0.6);
  assert.match(r.stdout, /clicks\.wav: .*s used from 0s; .* BPM/);
  assert.match(r.stdout, /hits \(the strongest onsets\):/);
  assert.match(r.stdout, /loudest 100ms:/);
  assert.match(r.stdout, /other tempos it considered:/);
});

test('beats: a known tempo is trusted to 0.2% and a window is taken from --start and --dur', () => {
  const dir = tmp();
  const track = clicks(path.join(dir, 'clicks.wav'), 8);
  const out = path.join(dir, 'out.json');
  const r = tool('beats.mjs', [track, out, '--bpm', '120', '--start', '1', '--dur', '4']);
  assert.equal(r.status, 0, r.stderr);
  const map = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.ok(Math.abs(map.bpm - 120) < 0.5, `bpm ${map.bpm}`);
  assert.equal(map.start, 1);
  assert.ok(map.duration > 3.9 && map.duration <= 4.01);
});

test('beats: a file ffmpeg cannot decode is refused', () => {
  const dir = tmp();
  const junk = path.join(dir, 'not-audio.wav');
  fs.writeFileSync(junk, 'this is not audio');
  const r = tool('beats.mjs', [junk, dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /could not decode/);
});

test('beats: a track with no beat still answers, from the middle of the range it was given', () => {
  const dir = tmp();
  const noise = path.join(dir, 'noise.wav');
  const r0 = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=4:c=white:a=0.3', '-ac', '1', noise], { encoding: 'utf8' });
  assert.equal(r0.status, 0, r0.stderr);
  const r = tool('beats.mjs', [noise, dir, '--bpm', '90-150']);
  assert.equal(r.status, 0, r.stderr);
  const map = JSON.parse(fs.readFileSync(path.join(dir, 'beats.json'), 'utf8'));
  assert.ok(map.bpm >= 90 && map.bpm <= 150, `bpm ${map.bpm}`);
  assert.ok(map.beats.length >= 1);
});

test('beats: a range with no peak in it still answers from its middle', () => {
  const dir = tmp();
  const track = clicks(path.join(dir, 'clicks.wav'), 6);
  const r = tool('beats.mjs', [track, dir, '--bpm', '200-260']);
  assert.equal(r.status, 0, r.stderr);
  const map = JSON.parse(fs.readFileSync(path.join(dir, 'beats.json'), 'utf8'));
  assert.ok(map.bpm >= 200 && map.bpm <= 260, `bpm ${map.bpm}`);
});

test('beats: a real track with a quiet stretch reports it as a drop', () => {
  const dir = tmp();
  const track = path.join(dir, 'drop.wav');
  // clicks over a quiet tone (a track, not digital silence between clicks), with the middle 2s muted
  const r0 = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi',
    '-i', "aevalsrc='0.01*sin(2*PI*200*t)+if(lt(mod(t\\,0.5)\\,0.03)\\,0.9*sin(2*PI*1000*t)\\,0)':s=22050:d=10",
    '-af', "volume=enable='between(t,4,6)':volume=0", '-ac', '1', track], { encoding: 'utf8' });
  assert.equal(r0.status, 0, r0.stderr);
  const r = tool('beats.mjs', [track, dir]);
  assert.equal(r.status, 0, r.stderr);
  const map = JSON.parse(fs.readFileSync(path.join(dir, 'beats.json'), 'utf8'));
  assert.equal(map.quiet.length, 1, JSON.stringify(map.quiet));
  assert.ok(map.quiet[0][0] >= 3.9 && map.quiet[0][0] <= 4.2, `drop starts at ${map.quiet[0][0]}s`);
  assert.ok(map.quiet[0][1] >= 5.9 && map.quiet[0][1] <= 6.1, `drop ends at ${map.quiet[0][1]}s`);
  assert.match(r.stdout, /drops: 4\.\d-6s/);
});

test('beats: a long track truncates the hit list', () => {
  const dir = tmp();
  const track = path.join(dir, 'long.wav');
  // 10s of clicks at 120 BPM with the middle 2s silent: 20 beats, and a drop the tool should name
  const r0 = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi',
    '-i', `aevalsrc='if(between(t\,4\,6)\,0\,if(lt(mod(t\,0.5)\,0.03)\,0.9*sin(2*PI*1000*t)\,0))':s=22050:d=10`,
    '-ac', '1', track], { encoding: 'utf8' });
  assert.equal(r0.status, 0, r0.stderr);
  const r = tool('beats.mjs', [track, dir]);
  assert.equal(r.status, 0, r.stderr);
  const map = JSON.parse(fs.readFileSync(path.join(dir, 'beats.json'), 'utf8'));
  assert.ok(map.hits.length > 12, `hits ${map.hits.length}`);
  assert.match(r.stdout, /hits \(the strongest onsets\): .*…/);
  // the drop line is printed whether or not the track has one
  assert.match(r.stdout, /drops: (none|\d+(\.\d)?-\d+(\.\d)?s)/);
});
