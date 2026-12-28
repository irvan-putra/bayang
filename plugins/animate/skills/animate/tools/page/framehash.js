// The page half of tools/framehash.mjs.
//
// It lives in a file the page loads, not inside a page.evaluate body, because a
// browser reports coverage per script and an evaluated function has no URL: what
// it runs is invisible to every coverage tool, including this repository's gate.
// Loaded with page.addScriptTag() and called from the tool.
window.FRAMEHASH = {
  // one frame's PNG, as a data URL
  frame(fr) {
    const T = window.TIMELINE, c = document.createElement('canvas');
    c.width = T.width;
    c.height = T.height;
    window.renderFrame(fr / T.fps, c);
    return c.toDataURL('image/png');
  },
};
