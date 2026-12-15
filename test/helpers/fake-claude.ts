// A stand-in for a session's Claude: a live process whose /proc comm is "claude", in a given folder (T327). The tests
// used to copy `sleep` to <dir>/claude, but where coreutils is one multicall binary (uutils', on ubuntu-26.04 and so
// GitHub's ubuntu-latest) a copy named claude exits at once ("unknown program 'claude'"). A script keeps its own
// name as its comm; it sleeps in a child it stops when it is stopped.
import fs from "node:fs";

/** Writes <dir>/claude: `claude <seconds>` lives that long, as `sleep` would, under the name claude. */
export function fakeClaude(dir: string) {
  fs.writeFileSync(dir + "/claude", "#!/bin/sh\ntrap 'kill $! 2>/dev/null; exit 0' TERM INT HUP\nsleep \"${1:-60}\" &\nwait\n");
  fs.chmodSync(dir + "/claude", 0o755);
  return dir + "/claude";
}


/** Team checks for Claude before assigning a slot. Keep "claude" in the command and fail if actually launched. */
export function teamPath(dir: string) {
  const bin = dir + "/claude-bin";
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(bin + "/claude", "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  return bin + ":" + process.env.PATH;
}
