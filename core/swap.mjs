#!/usr/bin/env node
// GNU mv -T and mv -T --exchange without coreutils (T269: BSD mv has neither), for bin/ringmaster's switches.
//
//   node core/swap.mjs rename <from> <to>             rename(2): <to> replaced in one step, a symlink as itself (not
//                                                     what it points to): `current`'s switch to a new release
//   node core/swap.mjs exchange <new> <live> <aside>  <new> becomes <live>. On Linux in one atomic exchange (GNU mv
//                                                     --exchange, renameat2), <new> then holding the old; elsewhere, or
//                                                     where that fails (an older coreutils), <live> is renamed to
//                                                     <aside> first, then <new> to <live>: a brief gap with no <live>
//
// Exits 0 when done, 1 (with the error) when not.
import { spawnSync } from "node:child_process";
import fs from "node:fs";

const [op, a, b, c] = process.argv.slice(2);
try {
  if (op === "rename" && a && b) fs.renameSync(a, b);
  else if (op === "exchange" && a && b && c) {
    const atomic = process.platform === "linux" && spawnSync("mv", ["-T", "--exchange", a, b], { stdio: "ignore" }).status === 0;
    if (!atomic) { fs.renameSync(b, c); fs.renameSync(a, b); }
  } else { process.stderr.write("usage: swap.mjs rename <from> <to> | exchange <new> <live> <aside>\n"); process.exit(2); }
} catch (e) { process.stderr.write(`swap.mjs: ${e.message}\n`); process.exit(1); }
