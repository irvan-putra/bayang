// pieces/grow/src: the piece's own camera bridges and score body.
//
// These two files run inside the page, so node's coverage cannot see them in a
// browser run. They are plain scripts with no imports, so the tests run them
// here with the kit functions they expect, which is also the only way to check
// what they ask the score to play without listening to it.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { GROW } from './helpers.mjs';

const load = (file, globals, expose) => {
  const src = fs.readFileSync(path.join(GROW, 'src', file), 'utf8');
  const context = vm.createContext(globals);
  // the absolute path as the script name: that is how the coverage report finds the file
  vm.runInContext(`${src}\n;globalThis.__exposed = { ${expose.join(', ')} };`, context, { filename: path.join(GROW, 'src', file) });
  return context;
};

test('grow bridges: the four era colours and the three morphs the piece is built on', () => {
  const calls = [];
  const ctx = load('bridges.js', {
    PAL: { yellow: '#f6cf55', snow: '#ffffff', green: '#3f9f9a', pink: '#e78fb3', woodL: '#b98b5e' },
    ellipsePts: (...a) => a,
    bump: (...a) => { calls.push(a); return 'bump'; },
  }, ['ERA_BG', 'pieceCam', 'BRIDGES']);
  const { ERA_BG, pieceCam, BRIDGES } = ctx.__exposed;
  assert.deepEqual(JSON.parse(JSON.stringify([...ERA_BG])), ['#cfe2ee', '#3f9f9a', '#f6cf55', '#f3ead6']);
  assert.equal(pieceCam(0, 1), null);
  assert.equal(pieceCam(1, 5), null);
  assert.equal(pieceCam(3, 12.5), 'bump');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].slice(1))), [12, [540, 1045], 0.05, 1]);
  assert.deepEqual(JSON.parse(JSON.stringify(BRIDGES.map((b) => b.tc))), [4, 8, 12]);
  for (const b of BRIDGES) {
    for (const side of ['A', 'B']) {
      const shape = b[side]();
      assert.ok(Array.isArray(shape.P) && typeof shape.c === 'string', `${side} at ${b.tc}`);
    }
  }
});

test('grow score: the arc the file describes, asked of the kit in order', () => {
  const calls = [];
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  const cues = { plant: 0.2, worm: 0.9, rain: 4.1, sprout: 5.2, birds: 8.6, blossoms: 9.1, fruit: 10.4, gift: 12.0, leaf: 13.9 };
  const ctx = load('score.js', {
    TIMELINE: { cues }, cu: cues, E8: 0.25, BEAT: 0.5, nz: (n) => n,
    pad: rec('pad'), pluck: rec('pluck'), bass: rec('bass'), blip: rec('blip'),
    chime: rec('chime'), sub: rec('sub'), sweep: rec('sweep'), to: '',
  }, ['to']);
  const pads = calls.filter((c) => c[0] === 'pad').map((c) => [c[1], c[2]]);
  assert.deepEqual(pads[0], [0, 4.1], 'the seed era pad');
  assert.ok(pads.some(([a, b]) => a === 12.35 && b === 16.05), 'the warm chord after the payoff');
  const notes = new Set(['pad', 'pluck', 'bass', 'blip', 'chime', 'sub']);
  const quiet = calls.filter((c) => notes.has(c[0]) && typeof c[1] === 'number' && c[1] > 11.55 && c[1] < 12.0);
  assert.deepEqual(quiet, [], 'the hush before the payoff stays empty');
  const payoff = calls.filter((c) => c[1] === cues.gift);
  assert.ok(payoff.length >= 4, `payoff voices: ${payoff.map((c) => c[0]).join(',')}`);
  assert.ok(calls.some((c) => c[0] === 'sub' && c[1] === cues.gift));
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter((c) => c[0] === 'sweep').map((c) => c[1]))), [3.7, 7.7, 11.7]);
  assert.equal(ctx.to, 's', 'the file ends on the sfx bus');
});
