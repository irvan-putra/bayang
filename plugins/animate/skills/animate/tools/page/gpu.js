// The page half of tools/gpu.mjs: what WebGL says it is running on.
//
// In a file the page loads, not a page.evaluate body: a browser reports coverage
// per script and an evaluated function has no URL, so nothing it runs can be
// attributed to the tool. Loaded with loadPageScript() and called from the tool.
window.GPUCHECK = {
  // { ok, renderer }: ok is false when the renderer is a software fallback
  read() {
    const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
    if (!gl) return { ok: false, renderer: 'no WebGL' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    return { ok: !/swiftshader|llvmpipe|software|basic render/i.test(renderer), renderer };
  },
};
