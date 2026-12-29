// Shared fixtures for the tool tests.
//
// Every measured file is a CLI, so the tests run it the way a piece's author
// runs it: as a child process. c8 sets NODE_V8_COVERAGE for the whole process
// tree, so the child's coverage lands in the same report as the test's own.
//
// The fixture piece is the smallest thing the tools accept: it renders, it has
// two shots and one cut, it can write a wav, a storyboard and a contact panel.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TOOLS = path.dirname(HERE);
export const SKILL = path.resolve(TOOLS, '..');
export const REPO = path.resolve(TOOLS, '../../../../..');
export const GROW = path.join(REPO, 'pieces', 'grow');

export const has = (bin) => spawnSync(bin, ['-version'], { stdio: 'ignore' }).status === 0;

export const tool = (name, args = [], opts = {}) => {
  const r = spawnSync(process.execPath, [path.join(TOOLS, name), ...args], {
    cwd: opts.cwd || REPO,
    encoding: 'utf8',
    timeout: opts.timeout ?? 180000,
    env: { ...process.env, ...(opts.env || {}) },
  });
  if (r.error) throw r.error;
  return r;
};

export const tmp = (prefix = 'bayang-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

export const copy = (from, to) => { fs.cpSync(from, to, { recursive: true }); return to; };

// a wav on disk (ffmpeg lavfi), for the tools that read audio
export const wav = (file, seconds = 2, freq = 440) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${seconds}`,
    '-ac', '1', '-ar', '48000', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('ffmpeg could not write ' + file + ': ' + r.stderr);
  return file;
};

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
export const pngSize = (file) => {
  const b = fs.readFileSync(file);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
};

export const isPng = (file) => {
  const b = fs.readFileSync(file);
  return b.length > 8 && b.subarray(0, 4).equals(PNG_MAGIC);
};

// The page every fixture piece shares. It answers what the tools ask of a
// piece: TIMELINE, renderFrame, a canvas with id "c", a wav renderer, a
// storyboard, contact panels and an anchor track.
export function page(o = {}) {
  const T = {
    width: o.width ?? 270, height: o.height ?? 480, fps: o.fps ?? 12, frames: o.frames ?? 24,
    bpm: o.bpm ?? 120,
    shots: null,
    cuts: null,
    cues: null,
    safe: { top: 0, bottom: 0, right: 0 },
  };
  const mid = (o.frames ?? 24) / (o.fps ?? 12) / 2;
  T.shots = [{ id: 1, title: 'open', t0: 0, t1: mid }, { id: 2, title: 'close', t0: mid, t1: (o.frames ?? 24) / (o.fps ?? 12) }];
  T.cuts = [mid];
  T.cues = { montage: [mid / 2, mid + mid / 2] };
  if (o.format) T.format = o.format;
  if (o.gpu) T.gpu = true;
  if (o.acts) T.acts = o.acts;
  if (o.narration) T.narration = o.narration;
  if (o.anchor) T.anchor = o.anchor;
  if (o.morphs) T.morphs = o.morphs;
  if (o.timeline) Object.assign(T, o.timeline);   // any other TIMELINE field a test needs: fastFrom, gridOffset, cues.rush, stage, ...
  if (o.irisClose) T.cues.irisClose = o.irisClose;
  return `<!doctype html>
<meta charset="utf-8">
<canvas id="c" width="${T.width}" height="${T.height}"></canvas>
<script>
"use strict";
const STYLE = { ones: ${o.ones === false ? 'false' : 'true'} };
const TIMELINE = ${JSON.stringify(T)};
const W = TIMELINE.width, H = TIMELINE.height;
function shotAtFrame(f) { const t = f / TIMELINE.fps; return TIMELINE.shots.filter((s) => t >= s.t0 && t < s.t1).pop() || TIMELINE.shots[0]; }
function past(t, c) { return t >= c; }
${o.anchor ? (o.anchorShapes ? 'function anchorAt(t) { return Math.round(t * 12) % 4 === 0 ? null : { x: 140, y: 300 }; }' : 'function anchorAt(t) { return [140, 300]; }') : ''}
function renderFrame(t, canvas) {
  const c = canvas || document.getElementById('c'), g = c.getContext('2d');
  g.fillStyle = '#101010'; g.fillRect(0, 0, W, H);
  ${o.flashAt == null ? '' : `if (Math.round(t * TIMELINE.fps) === ${o.flashAt}) { g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H); return; }`}
  ${o.stillFrom == null ? '' : `if (t >= ${o.stillFrom}) { g.fillStyle = '#f0b27c'; g.fillRect(80, 40, 60, 60); return; }`}
  ${
    o.scrolls
      ? `{
    // a scrolling background: vertical bars 60px wide on a 120px period, stepping 20px a
    // frame. The period divides frames*fps*20 exactly, so frame ${"${"}TIMELINE.frames} sits one step
    // from frame 0 on the same image and the piece loops pixel-exactly.
    const fi = Math.round(t * TIMELINE.fps), phase = (fi * 20) % 120;
    for (let x = -120; x < W + 120; x += 120) {
      g.fillStyle = '#20262e'; g.fillRect(x + phase, 0, 60, H);
      g.fillStyle = '#2c333d'; g.fillRect(x + phase + 60, 0, 60, H);
    }
  }`
      : `g.fillStyle = '#f0b27c'; g.fillRect(20 + Math.round((t * 40) % 60), 40, 60, 60);`
  }
  g.fillStyle = '#efe5cf'; g.font = '18px sans-serif';
  g.fillText('frame ' + Math.round(t * TIMELINE.fps), 24, 220);

  ${o.countsRenders ? "window.__renders = (window.__renders || 0) + 1; g.fillStyle = '#3ad'; g.fillRect(0, 0, 2 * window.__renders, 6);" : ''}
  ${o.consoleNoise ? "console.log('drawing ' + Math.round(t * TIMELINE.fps));" : ''}
  ${o.consoleError ? "console.error('bad pixel at ' + Math.round(t * TIMELINE.fps));" : ''}
  ${o.offFrameText ? "g.fillText('off the edge', W - 4, 260);" : ''}
  ${o.overlapText ? "g.fillText('same words', 24, 300); g.fillText('same words', 26, 301);" : ''}
}
window.renderFrame = renderFrame;
${o.fontsOk ? 'window.FONTS_OK = true;' : ''}
${o.broken ? "setTimeout(() => { throw new Error('the frame that cannot draw'); }, 0);" : ''}
window.TIMELINE = TIMELINE;
window.shotAtFrame = shotAtFrame;
window.past = past;
${o.anchor ? 'window.anchorAt = anchorAt;' : ''}
window.renderBoard = () => {
  const c = document.createElement('canvas'); c.width = W * 2; c.height = H * 2;
  const g = c.getContext('2d'); g.fillStyle = '#223'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#eee'; g.font = '20px sans-serif'; g.fillText('board', 20, 40);
  return c;
};
window.drawPanel = (k, scale) => {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  ctx = c.getContext('2d'); renderFrame(k / TIMELINE.fps, c);
};
function wavB64(sec, levels) {
  const SR = 48000, n = Math.round(sec * SR), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const ampAt = (t) => { const w = (levels || []).find(([a, b]) => t >= a && t < b); return w ? w[2] : 6000; };
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, SR, true);
  v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(i / SR * 2 * Math.PI * 440) * ampAt(i / SR)), true);
  let s = ''; const u = new Uint8Array(buf);
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
}
window.renderAudioWav = async () => wavB64(TIMELINE.frames / TIMELINE.fps, ${JSON.stringify(o.audioLevels || null)});
${o.stems ? "window.renderAudioStems = async () => ({ music: wavB64(TIMELINE.frames / TIMELINE.fps), sfx: wavB64(TIMELINE.frames / TIMELINE.fps) });" : ''}
</script>
`;
}

// write a fixture piece into dir and return dir
export function piece(dir, o = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const meta = { name: 'fixture', title: 'Fixture', style: o.style || 'cut-paper', review: {}, ...(o.meta || {}) };
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify(meta, null, 2));
  fs.writeFileSync(path.join(dir, 'index.html'), page(o));
  return dir;
}
