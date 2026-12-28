// The one playwright lookup every tool uses: the local module first, the global
// root as the fallback, and the names asked for in the order the caller gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadChromium } from '../browser.mjs';

test('browser: the local module wins when it resolves', () => {
  const asked = [];
  const chromium = loadChromium((spec) => { asked.push(spec); return { chromium: 'the local one' }; });
  assert.equal(chromium, 'the local one');
  assert.deepEqual(asked, ['playwright'], 'the global root is never asked');
});

test('browser: a machine without the local module falls back to the global root', () => {
  const asked = [];
  const chromium = loadChromium((spec) => {
    asked.push(spec);
    if (spec === 'playwright') throw new Error('Cannot find module');
    return { chromium: 'the global one' };
  });
  assert.equal(chromium, 'the global one');
  assert.equal(asked.length, 2);
  assert.equal(asked[0], 'playwright');
  assert.match(asked[1], /playwright$/);
  assert.ok(asked[1].length > asked[0].length, 'the second lookup is the global root');
});

test('browser: the names are tried in the order given, and the global root is the last resort', () => {
  const first = [];
  const picked = loadChromium((spec) => {
    first.push(spec);
    if (spec !== 'playwright-core') throw new Error('not here: ' + spec);
    return { chromium: 'the core one' };
  }, ['playwright-core', 'playwright']);
  assert.equal(picked, 'the core one');
  assert.deepEqual(first, ['playwright-core'], 'nothing after the hit is asked for');

  const asked = [];
  const global = loadChromium((spec) => {
    asked.push(spec);
    if (!spec.includes('/') && !spec.includes('\\')) throw new Error('Cannot find module');
    return { chromium: 'the global one' };
  }, ['playwright-core', 'playwright']);
  assert.equal(global, 'the global one');
  assert.deepEqual(asked.slice(0, 2), ['playwright-core', 'playwright']);
  assert.match(asked[2], /playwright$/);
});

test('browser: the real lookup finds a chromium that can launch', () => {
  assert.equal(typeof loadChromium().launch, 'function');
});
