// The exporter's page half: the frame size the piece declares, and one frame as a
// base64 PNG - with the motion-blur average when the style asks for sub-frames.
// It lives in a file the page loads so the browser can measure it.
window.EXPORT = {
  meta() {
    const T = window.TIMELINE;
    return { frames: T.frames, fps: T.fps, width: T.width || 1080, height: T.height || 1080, narration: T.narration || null, gpu: !!T.gpu, aspect: T.aspect || null };
  },
  frameB64(fi, n) {
    const cv = document.getElementById('c'), fps = window.TIMELINE.fps;
    if (n <= 1) { window.renderFrame(fi / fps); return cv.toDataURL('image/png').split(',')[1]; }
    // motion blur: n sub-frames across half the frame interval (a 180-degree shutter), averaged
    const g = cv.getContext('2d'), acc = new Float32Array(cv.width * cv.height * 4);
    for (let j = 0; j < n; j++) { window.renderFrame((fi + (j / n) * 0.5) / fps, cv, true); const d = g.getImageData(0, 0, cv.width, cv.height).data; for (let k = 0; k < d.length; k++) acc[k] += d[k]; }
    const out = g.createImageData(cv.width, cv.height); for (let k = 0; k < acc.length; k++) out.data[k] = Math.round(acc[k] / n);
    g.putImageData(out, 0, 0); return cv.toDataURL('image/png').split(',')[1];
  },
};
