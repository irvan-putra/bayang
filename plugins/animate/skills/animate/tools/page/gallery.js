// The page half of tools/gallery.mjs: every style's sample side by side with its
// name, and the open "your look" slot last.
//
// A file the page loads, not a page.evaluate body: an evaluated function has no
// URL, so the browser's coverage cannot attribute what it runs to the tool.
window.GALLERY = {
  // items: [{ name, url }] for a sample, [{ name, custom: true }] for the open slot
  async compose(items) {
    const PW = 270, PH = 480, GAP = 24, LAB = 52, cols = Math.min(items.length, 4), rows = Math.ceil(items.length / cols);
    const c = document.createElement('canvas');
    c.width = GAP + cols * (PW + GAP);
    c.height = GAP + rows * (PH + LAB + GAP);
    const g = c.getContext('2d');
    g.fillStyle = '#1e1b19';
    g.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < items.length; i++) {
      const x = GAP + (i % cols) * (PW + GAP), y = GAP + Math.floor(i / cols) * (PH + LAB + GAP);
      if (items[i].custom) {   // the open slot: any other look, from the user's references
        const SANS = '"Segoe UI", "Helvetica Neue", Arial, sans-serif', HANDF = '"Ink Free", "Segoe Print", "Bradley Hand", "Comic Sans MS", cursive';
        g.fillStyle = '#2a2420';
        g.beginPath();
        g.roundRect(x, y, PW, PH, 14);
        g.fill();
        g.save();
        g.setLineDash([14, 10]);
        g.lineWidth = 3;
        g.strokeStyle = '#f0b27c';
        g.beginPath();
        g.roundRect(x + 8, y + 8, PW - 16, PH - 16, 10);
        g.stroke();
        g.restore();
        g.textAlign = 'center';
        g.font = `700 230px ${HANDF}`;
        g.fillStyle = 'rgba(240,178,124,0.35)';
        g.fillText('?', x + PW / 2 + 6, y + 236);
        g.fillStyle = '#efe5cf';
        g.fillText('?', x + PW / 2, y + 230);
        g.font = `700 30px ${SANS}`;
        g.fillStyle = '#f0b27c';
        g.fillText('your look', x + PW / 2, y + 300);
        g.font = `400 19px ${SANS}`;
        g.fillStyle = '#d9c9a8';
        ['show it a video, stills', 'or a web page:', 'it measures the style,', 'matches frames with you', 'and saves it to reuse'].forEach((l, k) => g.fillText(l, x + PW / 2, y + 344 + k * 26));
        g.textAlign = 'left';
      } else {
        const img = new Image();
        img.src = items[i].url;
        await img.decode();
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, x, y, PW, PH);
      }
      g.fillStyle = '#f0b27c';
      g.font = '700 24px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
      g.fillText(`${i + 1}`, x, y + PH + 34);
      g.fillStyle = '#efe5cf';
      g.font = '600 24px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
      g.fillText(items[i].name, x + 30, y + PH + 34);
    }
    return c.toDataURL('image/png').split(',')[1];
  },
};
