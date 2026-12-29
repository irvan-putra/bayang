// measure/refs.mjs: measuring a reference still before anything is drawn.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { isPng, tmp, tool } from './helpers.mjs';

const ref = (dir, name = 'ref.png') => {
  const file = path.join(dir, name);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=400x300',
    '-vf', 'drawbox=x=50:y=40:w=300:h=220:color=0xff3300@1:t=fill,drawbox=x=150:y=100:w=40:h=40:color=0x00ccff@1:t=fill',
    '-frames:v', '1', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return file;
};

test('refs: no image is a usage error', () => {
  const r = tool(path.join('measure', 'refs.mjs'), []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/measure\/refs\.mjs/);
});

test('refs: the picture is found inside its flat border, trimmed and measured', () => {
  const dir = tmp();
  const file = ref(dir);
  const r = tool(path.join('measure', 'refs.mjs'), [file]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /ref\.png: 400x300; picture 300x220 at 50,40 \(aspect 1\.364, landscape\)/);
  assert.match(r.stdout, /palette \(16 levels per channel, bucket means = exact colours\):/);
  const trimmed = file.replace(/\.png$/, '.trim.png');
  assert.ok(fs.existsSync(trimmed));
  assert.ok(isPng(trimmed));
});

test('refs: a folder is measured file by file, with points and accents', () => {
  const dir = tmp();
  ref(dir, 'a.png');
  ref(dir, 'b.png');
  const r = tool(path.join('measure', 'refs.mjs'), [dir, '--top', '3', '--points', '10,10;100,100', '--accent']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /a\.png: 400x300/);
  assert.match(r.stdout, /b\.png: 400x300/);
  assert.match(r.stdout, /point 10,10: rgb\(\d+,\d+,\d+\)/);
  assert.match(r.stdout, /accents \(.*% of the picture is bright \+ saturated\), by hue family:/);
  assert.match(r.stdout, /core #[0-9a-f]{6} rgb\(/);
  assert.match(r.stdout, /Thin lines read lighter than they are in a screenshot/);
  assert.ok(fs.existsSync(path.join(dir, 'a.trim.png')));
  assert.ok(fs.existsSync(path.join(dir, 'b.trim.png')));
});

test('refs: a jpeg, a webp and a portrait picture are each read as what they are', () => {
  const dir = tmp();
  const jpg = path.join(dir, 'shot.jpg');
  const webp = path.join(dir, 'shot.webp');
  const tall = path.join(dir, 'tall.png');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=400x300', '-vf', 'drawbox=x=50:y=40:w=300:h=220:color=0xff3300@1:t=fill', '-frames:v', '1', jpg]).status, 0);
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=400x300', '-vf', 'drawbox=x=50:y=40:w=300:h=220:color=0xff3300@1:t=fill', '-frames:v', '1', webp]).status, 0);
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=300x400', '-vf', 'drawbox=x=40:y=50:w=220:h=300:color=0xff3300@1:t=fill', '-frames:v', '1', tall]).status, 0);
  const r = tool(path.join('measure', 'refs.mjs'), [jpg, webp, tall]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /shot\.jpg: /);
  assert.match(r.stdout, /shot\.webp: /);
  assert.match(r.stdout, /tall\.png: .*, portrait\)/);
});
