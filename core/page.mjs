// `ringmaster page` (T168): which board page is being served. The live page is HARNESS/current/board/dist; sync writes
// page.json into it as it lands ({ commit, subject, builtAt }), and a release that starts with the last good page carries
// that page's. A page from before T168 has none: then current's .page.done says the page is the current release's
// (sync.json's commit; built when .page.done was written), else its commit isn't recorded. Then whether that commit is
// main's head in the harness's source checkout, else how far behind and the newest commit it lacks. Times are local.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { isMain } from "./queue-lib.mjs";
import { HARNESS, MACHINE } from "./paths.mjs";

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const git = (src, ...a) => { try { return execFileSync("git", ["-C", src, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };

/** The live page: { commit, subject, builtAt } (commit and builtAt null when not recorded), sync.json's state of the
 *  current release's build (page, error), and against the source's main: { main, behind, newest, pageSame }. */
export function pageInfo({ harness = HARNESS, source = process.env.RINGMASTER_SOURCE || MACHINE.source || "", ref = process.env.RINGMASTER_REF || "main" } = {}) {
  const cur = `${harness}/current`;
  const sync = readJson(`${harness}/sync.json`) ?? {};
  let release = null;
  try { release = fs.readlinkSync(cur).replace(/^releases\//, ""); } catch {}
  let page = readJson(`${cur}/board/dist/page.json`);
  if (!page?.commit) {
    let done = null;
    try { done = fs.statSync(`${cur}/.page.done`).mtime.toISOString(); } catch {}
    page = done && sync.hash === release ? { commit: sync.commit, builtAt: done } : { commit: null, builtAt: null };
  }
  const out = { release, commit: page.commit ?? null, subject: page.subject ?? null, builtAt: page.builtAt ?? null, build: sync.hash === release ? sync.page ?? null : null, note: sync.hash === release ? sync.error ?? null : null };
  if (!source) return { ...out, main: null };
  const main = git(source, "rev-parse", "--short=10", ref);
  if (out.commit && !out.subject) out.subject = git(source, "log", "-1", "--format=%s", out.commit);
  if (!main || !out.commit) return { ...out, main };
  const behind = Number(git(source, "rev-list", "--count", `${out.commit}..${ref}`) ?? NaN);
  const newest = behind > 0 ? git(source, "log", "-1", "--format=%h %s", ref) : null;
  // the commits it lacks may not touch the page at all (board/ and the core it imports)
  let pageSame = null;
  if (behind > 0) { try { execFileSync("git", ["-C", source, "diff", "--quiet", out.commit, ref, "--", "board", "core"], { stdio: "ignore" }); pageSame = true; } catch (e) { pageSame = e.status === 1 ? false : null; } }
  return { ...out, main, behind, newest, pageSame };
}

/** A time in this machine's zone, as the designer reads it: "2026-11-25 07:37:33 EST". */
export function localTime(iso) {
  const d = new Date(iso), p = (n) => String(n).padStart(2, "0");
  const zone = new Intl.DateTimeFormat("en-US", { timeZoneName: "short" }).formatToParts(d).find(x => x.type === "timeZoneName")?.value ?? "";
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${zone}`.trim();
}

/** The lines `ringmaster page` prints. */
export function pageLines(i) {
  const lines = [];
  if (!i.commit) lines.push(`the board's page (release ${i.release ?? "none"}): its commit isn't recorded (a page from before T168, carried over from an earlier release)`);
  else lines.push(`the board's page: ${i.commit}${i.subject ? ` "${i.subject}"` : ""}, built ${i.builtAt ? localTime(i.builtAt) : "at a time not recorded"}`);
  if (i.commit && i.main) {
    if (i.main === i.commit) lines.push(`main's head: yes (${i.main})`);
    else if (i.behind === 0) lines.push(`main's head: no, ahead of main (${i.main}): built from another ref`);
    else if (i.behind > 0) lines.push(`main's head: no, ${i.behind} commit${i.behind === 1 ? "" : "s"} behind main (${i.main}); the newest it lacks: ${i.newest}${i.pageSame ? "; none of them change the page (board/, core/)" : ""}`);
    else lines.push(`main's head: unknown (${i.commit} isn't in the source checkout's history of main)`);
  } else if (!i.main) lines.push("main's head: unknown (no source checkout)");
  if (i.build === "building") lines.push(`this release's page is still to land: building or waiting for the PC${i.note ? ` (${i.note})` : ""}`);
  else if (i.build === "failed") lines.push(`this release's page build failed${i.note ? ` (${i.note})` : ""}`);
  return lines;
}

if (isMain(import.meta.url)) {
  if (process.argv[2] === "--json") console.log(JSON.stringify(pageInfo()));
  else console.log(pageLines(pageInfo()).join("\n"));
}
