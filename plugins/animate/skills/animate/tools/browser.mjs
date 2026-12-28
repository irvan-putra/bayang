// playwright is looked for here first, then in the global root: a machine that ran
// `npm i -g playwright` has it there. load is the lookup and names is what to ask
// for, in order, so a test can decide which answer it gets.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import path from 'node:path';

const require = createRequire(import.meta.url);

export function loadChromium(load = require, names = ['playwright']) {
  for (const name of names) { try { return load(name).chromium; } catch {} }
  return load(path.join(execSync('npm root -g').toString().trim(), 'playwright')).chromium;
}
