// Load a tool's page-side file into a page as a real script.
//
// Not page.addScriptTag({ path }): that inlines the file, so the browser reports
// its code under the page's own URL and the file the code lives in stays at 0 in
// the coverage report. A <script src="file://..."> keeps the file's name, which
// is what makes tools/page/*.js measurable.
import { pathToFileURL } from 'node:url';

export async function loadPageScript(page, file) {
  const url = pathToFileURL(file).href;
  const loaded = await page.evaluate((src) => new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  }), url).catch(() => false);
  if (loaded) return url;
  // A page that is not on file:// (about:blank, a fresh tab) cannot load a file://
  // script. Inline it there: the tool still works, and the file is measured by the
  // harness, which loads it from a piece page where the script tag does resolve.
  try {
    await page.addScriptTag({ path: file });
    return null;
  } catch {
    throw new Error(`could not load ${file} into the page`);
  }
}
