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
  }), url);
  if (!loaded) throw new Error(`could not load ${file} into the page`);
  return url;
}
