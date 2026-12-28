// Load a tool's page-side file into a page as a real script.
//
// Not page.addScriptTag({ path }): a path inlines the file, so the browser reports
// its code under the page's own URL and the file the code lives in stays at 0 in
// the coverage report. A url makes Playwright append a script element with that
// src, the browser fetches the file, and the coverage keeps the file's name.
import { pathToFileURL } from 'node:url';

export async function loadPageScript(page, file) {
  const url = pathToFileURL(file).href;
  try {
    await page.addScriptTag({ url });
    return url;
  } catch {
    // A page with no file origin (about:blank, a fresh tab) cannot fetch a file://
    // script. Inline it there: the tool works, and the file is measured by the
    // harness, which loads it from a piece page where the url form resolves.
    try {
      await page.addScriptTag({ path: file });
      return null;
    } catch {
      throw new Error(`could not load ${file} into the page`);
    }
  }
}
