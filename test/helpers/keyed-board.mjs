// The board's server with its key list read from a test's own file (T803): node keyed-board.mjs <file>. The real one reads
// the fixed path only; the file is a parameter of start(), which no environment variable reaches.
import { start } from "../../core/board/server.mjs";
import { pressKeys } from "../../core/press-sign.mjs";

const { port } = await start({ port: 0, readKeys: () => pressKeys({ file: process.argv[2], owner: process.getuid() }) });
console.log(`http://localhost:${port}`);
