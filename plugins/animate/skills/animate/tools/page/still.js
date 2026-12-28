// The page half of tools/still.mjs: one frame, or several side by side, as a PNG.
//
// A file the page loads, not a page.evaluate body: an evaluated function has no
// URL, so the browser's coverage cannot attribute what it runs to the tool.
window.STILL = {
  // times in seconds, k the scale; returns the picture as a data URL
  compose(times, k) {
    const T = window.TIMELINE, c = document.createElement('canvas');
    c.width = T.width;
    c.height = T.height;
    const w = Math.round(T.width * k), h = Math.round(T.height * k), GAP = times.length > 1 ? Math.round(24 * k) : 0;
    const s = document.createElement('canvas');
    s.width = times.length * w + (times.length - 1) * GAP;
    s.height = h;
    const g = s.getContext('2d');
    g.fillStyle = '#222';
    g.fillRect(0, 0, s.width, s.height);
    g.imageSmoothingQuality = 'high';
    times.forEach((t, i) => { window.renderFrame(Math.round(t * T.fps) / T.fps, c); g.drawImage(c, i * (w + GAP), 0, w, h); });
    return s.toDataURL('image/png');
  },
};
