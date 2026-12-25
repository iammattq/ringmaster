// Loaded with `node --import` into a script a test starts (T803): core/press-sign.mjs reads its key list from the test's
// own file, owned by whoever runs the tests. The real path and owner are fixed in that file on purpose, with nothing in the
// environment to change them, so the test changes its source as it loads.
import { registerHooks } from "node:module";

const FILE = process.env.TEST_PRESS_KEYS;
if (FILE) registerHooks({
  load(url, context, next) {
    const r = next(url, context);
    if (!url.split("?")[0].endsWith("/core/press-sign.mjs")) return r;
    const source = String(r.source), ours = source.replace('"/etc/ringmaster/press-keys.json"', JSON.stringify(FILE)).replace("owner = 0 }", `owner = ${process.getuid()} }`);
    if (ours === source || !ours.includes(`owner = ${process.getuid()} }`)) throw new Error("press-keys-hook: press-sign.mjs doesn't read its key list as this expects");
    return { ...r, source: ours };
  },
});
