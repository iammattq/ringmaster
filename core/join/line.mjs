#!/usr/bin/env node
// `ringmaster join-line [linux|mac]` (T986): the one line to paste on a computer that should run jobs for this one. It
// downloads core/join/join.sh from the public repo at one exact commit, checks it against this release's own copy, and
// runs it only when they match. The line alone goes to stdout; what to know about it goes to stderr.
//
// The public repo's commits aren't this repo's (core/publish.mjs), so the commit is looked up: the newest release, or its
// main, whose script is byte for byte the installed one. That lookup and download are signed out, like the new computer's.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MACHINE } from "../paths.mjs";
import { serveStatus, Stop, tailnetName } from "../phone.mjs";
import { isMain } from "../queue-lib.mjs";
import { ownVersion } from "../version.mjs";

const REPO = "iammattq/ringmaster";
const FILE = "core/join/join.sh";
const url = (commit) => `https://raw.githubusercontent.com/${REPO}/${commit}/${FILE}`;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The public commits to look in, from what `git ls-remote` prints: releases, newest first, then main. */
export function publicCommits(text) {
  const refs = new Map(text.split("\n").map(l => l.split("\t")).filter(([c, r]) => /^[0-9a-f]{40}$/.test(c) && r).map(([c, r]) => [r, c]));
  const tags = [...refs.keys()].filter(r => /^refs\/tags\/v\d+\.\d+\.\d+$/.test(r))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  // an annotated tag's own hash is not a commit: its ^{} line has that
  return [...new Set([...tags.slice(0, 5).map(r => refs.get(`${r}^{}`) ?? refs.get(r)), refs.get("refs/heads/main")])].filter(Boolean);
}

/** The public commit whose script is `sum`. */
function publicCommit(sum) {
  const git = spawnSync("git", ["-c", "credential.helper=", "ls-remote", `https://github.com/${REPO}`], {
    encoding: "utf8", timeout: 20_000, cwd: os.tmpdir(),
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });
  if (git.status !== 0) throw new Stop("can't reach Ringmaster's public repo", "check this computer is online");
  for (const commit of publicCommits(git.stdout)) {
    const got = spawnSync("curl", ["-q", "-fsSL", "--max-time", "20", url(commit)], { timeout: 25_000 });
    if (got.status === 0 && sha256(got.stdout) === sum) return commit;
  }
  throw new Stop("the script this version of Ringmaster would send isn't public yet", "wait for the next release, or update Ringmaster");
}

/** studio's key for jobs, made the first time: the public half, without its comment (that names a person and a computer). */
function jobsKey(file = path.join(os.homedir(), ".ssh", "ringmaster_jobs")) {
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const made = spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "ringmaster jobs", "-f", file], { encoding: "utf8" });
    if (made.status !== 0) throw new Stop(`can't make a key at ${file}`, (made.stderr || made.error?.message || "").trim() || "check that folder can be written");
    console.error(`Made a key for jobs: ${file}`);
  }
  // -P "": a key with a passphrase fails here instead of asking
  const key = spawnSync("ssh-keygen", ["-y", "-P", "", "-f", file], { encoding: "utf8" }).stdout?.trim().split(" ").slice(0, 2).join(" ") ?? "";
  if (!/^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}$/.test(key)) throw new Stop(`the key at ${file} isn't one Ringmaster can use`, "move that file away: the next run makes a new one");
  return key;
}

/** The line. In one pair of quotes, so a paste that is cut short is an unfinished string and runs nothing. */
export const joinLine = ({ commit, sum, host, key, mac }) =>
  `bash -c 'f=$(mktemp) && curl -fsSL ${url(commit)} -o "$f" && echo "${sum}  $f" | ${mac ? "shasum -a 256" : "sha256sum"} -c && bash "$f" ${host} "${key}"'`;

if (isMain(import.meta.url)) {
  const [system = "linux", ...more] = process.argv.slice(2);
  if (!/^(linux|mac)$/.test(system) || more.length) { console.error("usage: ringmaster join-line [linux|mac]   (the new computer's system; linux when not said)"); process.exit(2); }
  try {
    if (!ownVersion(import.meta.url)) throw new Stop("this is a working copy of Ringmaster, not an installed one", "run the installed command: ~/.local/share/ringmaster/current/bin/ringmaster join-line");
    const cfg = MACHINE.tailscale;
    const host = tailnetName(cfg, (process.env.RINGMASTER_OS || process.platform) === "darwin");
    const served = serveStatus(cfg);
    if (!served) throw new Stop("Tailscale won't say what it serves, so Funnel could be on", "see what this prints: tailscale serve status");
    // a `tailscale funnel` still running in a terminal is listed apart, under Foreground
    const funnels = [served, ...Object.values(served.Foreground ?? {})].flatMap(s => Object.entries(s?.AllowFunnel ?? {}));
    if (funnels.some(([at, on]) => on && at.startsWith(`${host}:`))) throw new Stop("Tailscale Funnel is on, so part of this computer is open to the whole internet", "turn it off: tailscale funnel reset (and stop any `tailscale funnel` left running in a terminal)");
    const sum = sha256(fs.readFileSync(fileURLToPath(new URL("join.sh", import.meta.url))));
    const commit = publicCommit(sum);
    const mac = system === "mac";
    const line = joinLine({ commit, sum, host, key: jobsKey(), mac });
    console.error(`Paste this in a terminal on the new ${mac ? "Mac" : "Linux computer (for a Mac: ringmaster join-line mac)"}. It says what it will change and asks before it starts.\n`);
    console.log(line);
    console.error("\nIf the terminal says FAILED, nothing ran: copy the line again. If it fails twice, don’t add this computer yet.");
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    console.error(`ringmaster join-line: ${e.message}\n  fix: ${e.fix}`);
    process.exit(1);
  }
}
