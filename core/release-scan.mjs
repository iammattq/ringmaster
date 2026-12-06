#!/usr/bin/env node
// The release PR's private-data scan in CI (T309): `node core/release-scan.mjs <base> <head>`, run by
// .github/workflows/private-data-scan.yml from main's copy, on the PR's commits read as data (T486: never the PR's own code).
//
// It checks what the PR brings (the commits in <head> not in <base>: their changes, messages and authors) with every
// push's check (T306, core/pre-push.mjs checkPush) and no machine config: keys and secrets, strangers' email addresses
// and tailnet host names. The private project names, this machine's hosts and home folder are the laptop's check before
// the push (core/publish.mjs): that list never goes in the public repo. Addresses that pass: the config's
// `publicAuthor` (and a GitHub no-reply address of its name); the config's `pushAllow` applies. Exits 1 with the hits
// (secrets masked), 0 when there are none, 2 when it can't run (a check that can't run is a fail).
import fs from "node:fs";
import path from "node:path";
import { checkPush } from "./pre-push.mjs";
import { isMain } from "./queue-lib.mjs";
import { parseAuthor } from "./publish.mjs";

/** The scan's hits for `repo`'s commits in `head` not in `base`. */
export function scan(repo, base, head) {
  let config = {};
  try { config = JSON.parse(fs.readFileSync(path.join(repo, ".ringmaster/config.json"), "utf8")); } catch {}
  let author = null;
  try { author = parseAuthor(config.publicAuthor); } catch {}
  const o = {
    names: [], hosts: [], homeUsers: [],
    emails: author ? [author.email] : [], users: author ? [author.name] : [],
    allow: Array.isArray(config.pushAllow) ? config.pushAllow : [],
  };
  return checkPush(repo, "", [{ localRef: "HEAD", localSha: head, remoteRef: "refs/heads/main", remoteSha: base }], o);
}

if (isMain(import.meta.url)) {
  const [base, head] = process.argv.slice(2);
  try {
    if (!base || !head) throw new Error("usage: node core/release-scan.mjs <base> <head>");
    const hits = scan(process.cwd(), base, head);
    if (hits.length) {
      console.error(`release scan (T309): ${hits.length} private thing${hits.length === 1 ? "" : "s"} in this release; don't merge it`);
      for (const h of hits) console.error(`  ${h.commit} ${h.file}${h.line ? `:${h.line}` : ""}: ${h.kind}${h.found ? ` "${h.found}"` : ""}: ${h.text}`);
      process.exit(1);
    }
    console.log(`release scan (T309): ${base.slice(0, 9)}..${head.slice(0, 9)} holds no keys, secrets or strangers' addresses`);
  } catch (e) { console.error(`release scan (T309): couldn't run (${String(e.message).split("\n")[0]}): a check that can't run is a fail`); process.exit(2); }
}
