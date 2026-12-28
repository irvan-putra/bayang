// gpu.mjs: the launch flags, and the check that WebGL really reached a GPU.

import assert from 'node:assert/strict';
import test from 'node:test';
import { GPU_ARGS, gpuAdvice, gpuArgs, gpuReport } from '../gpu.mjs';

const page = (result) => ({ async evaluate() { return result; } });
const load = async () => {};   // the page file is loaded in a real page; the stub does not need it

test('gpu: the launch flags are a list of Chromium arguments for this platform', () => {
  assert.ok(Array.isArray(GPU_ARGS) && GPU_ARGS.length >= 3);
  for (const a of GPU_ARGS) assert.match(a, /^--/);
  assert.ok(GPU_ARGS.includes('--enable-gpu'));
  const expected = process.platform === 'win32' ? '--use-angle=d3d11' : process.platform === 'darwin' ? '--use-angle=metal' : '--use-angle=vulkan';
  assert.ok(GPU_ARGS.includes(expected));
});

test('gpu: a real renderer is reported as the GPU in use', async () => {
  const lines = [];
  const log = console.log;
  console.log = (s) => lines.push(String(s));
  try {
    const r = await gpuReport(page({ ok: true, renderer: 'ANGLE (NVIDIA GeForce RTX 3060)' }), { load });
    assert.deepEqual(r, { ok: true, renderer: 'ANGLE (NVIDIA GeForce RTX 3060)' });
  } finally { console.log = log; }
  assert.match(lines.join('\n'), /^gpu: ANGLE \(NVIDIA/);
});

test('gpu: a software renderer is a warning that says what the fallback costs', async () => {
  const warnings = [];
  const warn = console.warn;
  console.warn = (s) => warnings.push(String(s));
  let r;
  try {
    r = await gpuReport(page({ ok: false, renderer: 'SwiftShader Device (Subzero)' }), { load });
  } finally { console.warn = warn; }
  assert.equal(r.ok, false);
  const text = warnings.join('\n');
  assert.match(text, /no GPU for WebGL \(SwiftShader Device \(Subzero\)\)/);
  assert.match(text, /correct but much slower/);
  assert.match(text, process.platform === 'win32' ? /graphics driver/ : /software rendering in headless mode/);
});

test('gpu: the flags and the advice answer for every platform, not just this one', () => {
  assert.deepEqual(gpuArgs('win32'), ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist']);
  assert.deepEqual(gpuArgs('darwin'), ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']);
  assert.deepEqual(gpuArgs('linux'), ['--use-angle=vulkan', '--enable-features=Vulkan', '--enable-gpu', '--ignore-gpu-blocklist']);
  assert.deepEqual(gpuArgs(), GPU_ARGS, 'the default is the platform this is running on');
  assert.match(gpuAdvice('win32'), /^Check the graphics driver\.$/);
  assert.match(gpuAdvice('darwin'), /software rendering in headless mode/);
  assert.match(gpuAdvice('linux'), /software rendering in headless mode/);
});

test('gpu: the warning carries the advice for the platform it is told about', async () => {
  const warnings = [];
  const warn = console.warn;
  console.warn = (s) => warnings.push(String(s));
  try {
    await gpuReport({ async evaluate() { return { ok: false, renderer: 'llvmpipe' }; } }, { load: async () => {}, platform: 'win32' });
  } finally { console.warn = warn; }
  assert.match(warnings.join('\n'), /Check the graphics driver\./);
});
