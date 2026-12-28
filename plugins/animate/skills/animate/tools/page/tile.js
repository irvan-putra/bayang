// The page half of tools/tile.mjs: the grid of chosen frames, its timings, and the
// second pass that proves each frame renders the same whatever came before it.
//
// A file the page loads, not a page.evaluate body: an evaluated function has no
// URL, so the browser's coverage cannot attribute what it runs to the tool.
window.TILE = {
  // frames are numbers at TIMELINE.fps; returns { png (base64), ms, det }
  grid(frames) {
    const cols = Math.min(6, frames.length), rows = Math.ceil(frames.length / cols), s = 0.25;
    const g = document.createElement('canvas');
    g.width = cols * 270;
    g.height = rows * 480;
    const x = g.getContext('2d');
    const src = document.getElementById('c');
    const ms = [], first = [];
    for (let i = 0; i < frames.length; i++) {
      const t0 = performance.now();
      window.renderFrame(frames[i] / window.TIMELINE.fps);
      ms.push(performance.now() - t0);
      const cx = (i % cols) * 270, cy = Math.floor(i / cols) * 480;
      first.push(src.toDataURL());
      x.drawImage(src, cx, cy, 270, 480);
      x.fillStyle = 'rgba(255,0,0,0.18)';
      x.fillRect(cx, cy + 1540 * s, 270, 380 * s);
      x.fillRect(cx + 950 * s, cy, 130 * s, 480);
      x.fillStyle = '#000';
      x.fillRect(cx, cy, 44, 16);
      x.fillStyle = '#fff';
      x.font = '12px monospace';
      x.fillText('f' + frames[i], cx + 3, cy + 12);
    }
    // determinism: every frame again, in reverse order (so each follows a different frame), compare pixels
    const bad = [];
    for (let i = frames.length - 1; i >= 0; i--) {
      window.renderFrame(frames[i] / window.TIMELINE.fps);
      if (src.toDataURL() !== first[i]) bad.push(frames[i]);
    }
    return { png: g.toDataURL('image/png').split(',')[1], ms, det: bad.length ? `false (frames ${bad.join(', ')} differ on a second render)` : true };
  },
};
