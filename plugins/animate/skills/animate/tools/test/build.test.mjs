// build.mjs: assembling a piece's index.html, and every way it refuses one.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { GROW, SKILL, copy, tmp, tool } from './helpers.mjs';

const build = (args, opts) => tool('build.mjs', args, opts);

// a piece made of source parts: the head opens the script block, the tail closes
// it, and anything in between is a part the build list names.
function srcPiece(dir, { style = 'cut-paper', build: list = [], parts = {}, meta = {} } = {}) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'head.html'), '<script>\n"use strict";\n');
  fs.writeFileSync(path.join(dir, 'src', 'tail.js'), '</script>\n');
  for (const [name, body] of Object.entries(parts)) fs.writeFileSync(path.join(dir, name), body);
  const buildList = list.length ? list : ['src/head.html', ...Object.keys(parts), 'src/tail.js'];
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ style, build: buildList, ...meta }));
  return dir;
}

test('build: no piece directory is a usage error', () => {
  const r = build([]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/build\.mjs/);
});

test('build: the grow piece builds from its own src parts', () => {
  const dir = path.join(tmp(), 'grow');
  copy(GROW, dir);
  fs.rmSync(path.join(dir, 'index.html'), { force: true });
  const r = build([dir]);
  assert.equal(r.status, 0, r.stderr);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.match(html, /const STYLE\s*=/);
  assert.match(r.stdout, /style: cut-paper/);
  assert.match(r.stdout, /syntax ok; no external assets/);
});

test('build: an unknown style names the styles the skill has', () => {
  const dir = srcPiece(path.join(tmp(), 'p'), { style: 'no-such-style', build: ['src/head.html', 'style', 'src/tail.js'] });
  const r = build([dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown style "no-such-style"/);
  assert.match(r.stderr, /cut-paper/);
});

test('build: a missing part is named and stops the build', () => {
  const dir = srcPiece(path.join(tmp(), 'p'), { build: ['src/head.html', 'src/nope.js'] });
  const r = build([dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /missing part: src\/nope\.js/);
});

test('build: a piece without a script block is refused', () => {
  const dir = path.join(tmp(), 'p');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plain.js'), 'const x = 1;\n');
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ build: ['plain.js'] }));
  const r = build([dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no <script> block found/);
});

test('build: a style that defines no STYLE hooks is refused', () => {
  const dir = srcPiece(path.join(tmp(), 'p'));
  const r = build([dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no STYLE hooks/);
});

test('build: a data: URI or an http URL in the code is refused', () => {
  const dir = srcPiece(path.join(tmp(), 'p'), { parts: { 'src/scenes.js': 'const u = "https://example.com/x.png";\n' }, build: ['src/head.html', 'style', 'src/scenes.js', 'src/tail.js'] });
  const r = build([dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /forbidden \(data: URI or http URL\)/);
  assert.match(r.stderr, /\d+: const u = "https:\/\/example\.com/);
});

test('build: a style beside the piece wins over the skill, and styles/<name>/<file> resolves inside it', () => {
  const dir = srcPiece(path.join(tmp(), 'p'), { style: 'mine' });
  fs.mkdirSync(path.join(dir, 'styles', 'mine'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'styles', 'mine', 'kit.js'), 'const STYLE = { own: true };\n');
  fs.writeFileSync(path.join(dir, 'styles', 'mine', 'extra.js'), 'const EXTRA = 1;\n');
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ style: 'mine', build: ['src/head.html', 'style', 'styles/mine/extra.js', 'src/tail.js'] }));
  const r = build([dir]);
  assert.equal(r.status, 0, r.stderr);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.match(html, /own: true/);
  assert.match(html, /const EXTRA = 1/);
});

test('build: the scenes list replaces src/scenes.js in the default order', () => {
  const dir = path.join(tmp(), 'p');
  copy(GROW, dir);
  fs.writeFileSync(path.join(dir, 'src', 'era-01.js'), 'const ERA_ONE = 1;\n');
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ style: 'cut-paper', scenes: ['src/era-01.js'] }));
  const r = build([dir]);
  assert.equal(r.status, 0, r.stderr);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.match(html, /const ERA_ONE = 1/);
  assert.doesNotMatch(html, /function sceneSeed/);
});

test('build: beats.json, voice.json and assets/ are injected, and renderFrame waits for the images', () => {
  const dir = srcPiece(path.join(tmp(), 'p'), { parts: { 'src/scenes.js': 'const STYLE_USE = 1;\n' } });
  fs.writeFileSync(path.join(dir, 'beats.json'), JSON.stringify({ bpm: 120, offset: 0.1, beats: [0.1, 0.6] }));
  fs.writeFileSync(path.join(dir, 'voice.json'), JSON.stringify({ duration: 2, lines: [{ id: 'a', text: 'hi', t0: 0, t1: 1, take: 'voice/a.wav', words: [] }] }));
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(dir, 'assets', 'notes.txt'), 'ignored');
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ style: 'cut-paper', build: ['src/head.html', 'style', 'src/scenes.js', 'src/tail.js'] }));
  const r = build([dir]);
  assert.equal(r.status, 0, r.stderr);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.match(html, /const BEATS = \{"bpm":120/);
  assert.match(html, /const VOICE = \{/);
  assert.match(html, /const ASSETS = \{\}/);
  assert.match(html, /ASSETS_READY/);
  assert.match(html, /hold renderFrame until the assets are decoded/);
  assert.doesNotMatch(html, /notes\.txt/);
  assert.match(r.stdout, /1 asset\(s\)/);
});

test('build: the v0.1 kit/paper.js name still resolves to the cut-paper style', () => {
  const dir = srcPiece(path.join(tmp(), 'p'), { build: ['src/head.html', 'kit/paper.js', 'src/tail.js'] });
  const r = build([dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), /cut-paper/);
});

test('build: the skill kit is where kit/<file> resolves', () => {
  const dir = srcPiece(path.join(tmp(), 'p'), { build: ['src/head.html', 'style', 'kit/core.js', 'src/tail.js'] });
  const r = build([dir]);
  assert.equal(r.status, 0, r.stderr);
  const core = fs.readFileSync(path.join(SKILL, 'kit', 'core.js'), 'utf8').replace(/\s*$/, '');
  assert.ok(fs.readFileSync(path.join(dir, 'index.html'), 'utf8').includes(core.slice(0, 400)));
});

test('build: more than 12 MB of assets is built with a warning to resize them', () => {
  const dir = srcPiece(path.join(tmp(), 'p'), { parts: { 'src/scenes.js': 'const STYLE_USE = 1;\n' }, build: ['src/head.html', 'style', 'src/scenes.js', 'src/tail.js'] });
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', 'huge.png'), Buffer.alloc(13 * 1024 * 1024, 7));
  const r = build([dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /warning: \d+\.\d MB of assets/);
  assert.match(r.stderr, /resize screenshots to the size they're shown at/);
});

test('build: a piece with no piece.json builds from the default parts', () => {
  const dir = path.join(tmp(), 'grow');
  copy(GROW, dir);
  fs.rmSync(path.join(dir, 'piece.json'), { force: true });
  fs.rmSync(path.join(dir, 'index.html'), { force: true });
  const r = build([dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /style: cut-paper/);
  assert.match(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), /const STYLE\s*=/);
});

test('build: only the image extensions in assets/ are embedded, and a build list wins over a scenes list', () => {
  const dir = srcPiece(path.join(tmp(), 'p'), { parts: { 'src/scenes.js': 'const STYLE_USE = 1;\n' } });
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', 'shot.PNG'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(dir, 'assets', 'logo.svg'), '<svg/>');
  fs.writeFileSync(path.join(dir, 'assets', 'README'), 'no extension');
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({
    style: 'cut-paper',
    build: ['src/head.html', 'style', 'src/scenes.js', 'src/tail.js'],
    scenes: ['src/nowhere.js'],
  }));
  const r = build([dir]);
  assert.equal(r.status, 0, r.stderr);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.match(html, /shot\.PNG/);
  assert.match(html, /logo\.svg/);
  assert.doesNotMatch(html, /README/);
  assert.match(r.stdout, /2 asset\(s\)/);
});

test('build: a head without "use strict" gets the generated parts after the script tag', () => {
  const dir = path.join(tmp(), 'p');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'head.html'), '<script>\n');
  fs.writeFileSync(path.join(dir, 'src', 'tail.js'), '\nconst STYLE = {};\n</script>\n');
  fs.writeFileSync(path.join(dir, 'beats.json'), JSON.stringify({ bpm: 100 }));
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ build: ['src/head.html', 'src/tail.js'] }));
  const r = build([dir]);
  assert.equal(r.status, 0, r.stderr);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.match(html, /<script>\n\/\/ ---- beats\.json/);
});

test('build: a styles/<name>/<file> the piece ships itself is taken from the piece', () => {
  const dir = srcPiece(path.join(tmp(), 'p'), { style: 'mine' });
  fs.mkdirSync(path.join(dir, 'styles', 'mine'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'styles', 'mine', 'kit.js'), 'const STYLE = { own: true };\n');
  fs.writeFileSync(path.join(dir, 'styles', 'mine', 'own.js'), 'const OURS = "the piece own copy";\n');
  fs.writeFileSync(path.join(dir, 'piece.json'), JSON.stringify({ style: 'mine', build: ['src/head.html', 'style', 'styles/mine/own.js', 'src/tail.js'] }));
  const r = build([dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), /the piece own copy/);
});

test('build: a styles/ path the piece does not have is read from the style folder', () => {
  const dir = srcPiece(path.join(tmp(), 'p'), { parts: { 'src/a.js': 'const A = 1;\n' }, meta: { build: ['src/head.html', 'src/a.js', 'styles/cut-paper/kit.js', 'src/tail.js'] } });
  const r = build([dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'index.html')));
});

test('build: a part with a syntax error stops the build and says where', () => {
  const dir = srcPiece(path.join(tmp(), 'p'), { parts: { 'src/bad.js': 'const = ;\n' }, build: ['src/head.html', 'style', 'src/bad.js', 'src/tail.js'] });
  const r = build([dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /syntax error:/);
});
