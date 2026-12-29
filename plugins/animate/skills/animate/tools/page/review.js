// The review's page half: the timeline as the piece sees it, the protagonist's
// screen spot per frame, and the frame-to-shot and cut-to-frame maps. It lives in
// a file the page loads so the browser can measure it; review.mjs hands it nothing.
window.REVIEW = {
  info() {

  const T = window.TIMELINE;
  // protagonist screen position per frame; renderFrame first so camera state is current
  let anchor = null;
  if (T.anchor && typeof window.anchorAt === 'function') {
    anchor = [];
    for (let f = Math.round(T.anchor.t0 * T.fps); f < Math.round(T.anchor.t1 * T.fps); f++) {
      window.renderFrame(f / T.fps);
      const p = window.anchorAt(f / T.fps);
      anchor.push(p == null ? null : Array.isArray(p) ? p : [p.x, p.y]);
    }
  }
  return {
    T,
    anchor,
    shotOf: Array.from({ length: T.frames }, (_, f) => shotAtFrame(f).id),
    cutFrames: T.cuts.map((c) => { let f = 0; while (f < T.frames && !past(f / T.fps, c)) f++; return f; }),
  };
  },
};
