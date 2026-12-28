// GPU launch flags per platform, and a check that WebGL really runs on a GPU.
// Headless Chromium falls back to software rendering (SwiftShader / llvmpipe) when it can't reach the GPU:
// the frames are still correct, just many times slower. WebGL pieces set TIMELINE.gpu (or pass --gpu).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPageScript } from './page-script.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// the platform is an argument with the running one as its default, so the Windows and
// macOS answers are testable from any machine (the same shape voice.mjs uses)
export function gpuArgs(platform = process.platform) {
  if (platform === 'win32') return ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'];
  if (platform === 'darwin') return ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'];
  return ['--use-angle=vulkan', '--enable-features=Vulkan', '--enable-gpu', '--ignore-gpu-blocklist'];
}

export function gpuAdvice(platform = process.platform) {
  return platform === 'win32' ? 'Check the graphics driver.'
    : 'GPU flags are best on Windows (ANGLE/D3D11); on macOS/Linux expect software rendering in headless mode, or run with a display.';
}

export const GPU_ARGS = gpuArgs();

export async function gpuReport(page, { load = loadPageScript, platform = process.platform } = {}) {
  await load(page, path.join(HERE, 'page', 'gpu.js'));
  const r = await page.evaluate(() => window.GPUCHECK.read());
  if (r.ok) console.log(`gpu: ${r.renderer}`);
  else console.warn(`WARNING: no GPU for WebGL (${r.renderer}). Rendering falls back to software: correct but much slower. ` +
    gpuAdvice(platform));
  return r;
}
