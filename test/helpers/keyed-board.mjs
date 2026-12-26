// The board's server with its key list read from a test's own file (T803): node keyed-board.mjs <file>. The real one reads
// the fixed path only; the file is a parameter of start(), which no environment variable reaches.
// Trying a computer out (T988) is a stand-in too: it notes what it was started with in ~/trials, and stays until it's stopped.
// REMOVAL_MS: how long a computer being removed waits between two tries (T989), for a test that can't wait minutes.
import { trials } from "../../core/board/computers.mjs";
import { start } from "../../core/board/server.mjs";
import { removals } from "../../core/join/removal.mjs";
import { pressKeys } from "../../core/press-sign.mjs";

const TRIAL = 'require("fs").appendFileSync(process.env.HOME + "/trials", process.argv.slice(1).join(" ") + "\\n"); process.stdin.resume()';
const every = Number(process.env.REMOVAL_MS || 60_000);
const { port } = await start({ port: 0, removed: removals({ every, apart: every * 0.8 }), tryOut: trials({ command: [process.execPath, "-e", TRIAL, "--"] }), readKeys: () => pressKeys({ file: process.argv[2], owner: process.getuid() }) });
console.log(`http://localhost:${port}`);
