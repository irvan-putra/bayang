// capture.mjs: the user's own page, a part of it, or the whole scroll.

import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { isPng, piece, pngSize, tmp, tool } from './helpers.mjs';
import { loadChromium } from '../capture.mjs';

const url = (dir) => pathToFileURL(path.join(dir, 'index.html')).href;

test('capture: no url or no output is a usage error', () => {
  const r = tool('capture.mjs', []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node tools\/capture\.mjs/);
});

test('capture: a page is captured at the width, height and scale asked for', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const out = path.join(tmp(), 'shot.png');
  const r = tool('capture.mjs', [url(dir), out, '--width', '320', '--height', '200', '--scale', '1', '--wait', '50']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isPng(out));
  assert.deepEqual(pngSize(out), { width: 320, height: 200 });
  assert.match(r.stdout, /captured .*320x200 @1x/);
});

test('capture: a selector captures just that element, with --dark and --hide', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const out = path.join(tmp(), 'deep', 'element.png');
  const r = tool('capture.mjs', [url(dir), out, '--selector', 'canvas', '--dark', '--hide', '#nothing', '--wait', '50']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isPng(out));
  assert.deepEqual(pngSize(out), { width: 540, height: 960 }); // the element at the default 2x scale
  assert.match(r.stdout, /\[canvas\] -> /);
});

test('capture: --full captures the whole scrolling page', () => {
  const dir = piece(path.join(tmp(), 'p'));
  const out = path.join(tmp(), 'full.png');
  const r = tool('capture.mjs', [url(dir), out, '--full', '--width', '300', '--height', '120', '--scale', '1', '--wait', '50']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(pngSize(out).height >= 120);
});

test('capture: a machine without a local playwright falls back to the global one', () => {
  const asked = [];
  const chromium = loadChromium((spec) => {
    asked.push(spec);
    if (spec === 'playwright') throw new Error('Cannot find module');
    return { chromium: 'the global one' };
  });
  assert.equal(chromium, 'the global one');
  assert.equal(asked[0], 'playwright');
  assert.match(asked[1], /playwright$/);
  assert.ok(asked[1].length > asked[0].length, 'the second lookup is the global root');
});
