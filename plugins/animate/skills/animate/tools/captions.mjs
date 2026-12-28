// The caption style's font per platform.
//
// A module of its own because export.mjs is a script: importing it would run the
// whole export. The platform is an argument with the running one as its default,
// so all three answers are testable from any machine.
export function captionFont(platform = process.platform) {
  return platform === 'win32' ? 'Consolas' : platform === 'darwin' ? 'Menlo' : 'DejaVu Sans Mono';
}
