// A stand-in for the GitHub CLI (T304, T309), over a local bare repo standing in for GitHub: `node gh-stub.mjs <args>`
// with GH_STUB_DIR (its state: auth, gh.log, releases/<tag>, prs.json, checks/<n>.json, merge.log) and GH_STUB_BARE (the
// bare repo). Every call is logged to gh.log.
//   auth status                 exits with GH_STUB_DIR/auth's number (0 when there's none)
//   release view|create         a release is its notes file in releases/; create needs the tag on the bare repo
//   pr list|view|create|close   PRs in prs.json; create needs the head branch on the bare repo; close --delete-branch
//                               deletes it
//   pr checks <n>               checks/<n>.json ([{ name, bucket, link }]) or "none" (gh's "no checks reported", exit 1);
//                               exit 8 while one is pending, 1 when one failed; "broken" is gh failing (exit 1)
//   pr edit <n>                 sets the PR's --title and body (--body-file)
//   pr comment|review <n>       appends the --body-file's text to comments/<n> (review needs --comment), each one a
//                               paragraph headed by its kind
//   api -X POST repos/R/statuses/<sha>   a commit status (-f state=, context=, description=) in statuses/<sha>.json;
//                               `pr checks` reports a PR head's statuses next to checks/<n>.json's (a status's context
//                               replacing a check of that name), pending/success/failure as gh's buckets
//   pr merge <n> --merge        a real --no-ff merge of the branch into the bare main, authored by --author-email,
//                               refused (exit 1) when the head isn't --match-head-commit's or merge-fails exists
//   workflow run <file> --ref B a dispatched run (T511) in runs.json at B's head on the bare repo, in progress; refused
//                               (exit 1) with dispatch-fails' text when that file exists; prints the run's address when
//                               workflow-prints-url exists (newer gh)
//   run list|view               runs.json's runs (list: --branch, --workflow, --event filters); `view` reads its state
//                               from runs/<id>.json ({ status, conclusion, jobs }) when there, else in progress
//   api -X DELETE repos/R/git/refs/heads/B   deletes branch B on the bare repo (T511 r1); exit 1 when it isn't there
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const d = process.env.GH_STUB_DIR, bare = process.env.GH_STUB_BARE;
const a = process.argv.slice(2);
fs.appendFileSync(`${d}/gh.log`, a.join(" ") + "\n");
const opt = (k) => { const i = a.indexOf(k); return i < 0 ? undefined : a[i + 1]; };
const git = (...x) => execFileSync("git", ["-C", bare, ...x], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const ref = (r) => { try { return git("rev-parse", "-q", "--verify", r); } catch { return ""; } };
const prsFile = `${d}/prs.json`;
const prs = () => (fs.existsSync(prsFile) ? JSON.parse(fs.readFileSync(prsFile, "utf8")) : []);
// Concurrent pr edits must see a complete snapshot even during another edit's write.
const save = (l) => {
  const tmp = `${prsFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(l, null, 2));
  fs.renameSync(tmp, prsFile);
};
const view = (p) => ({ ...p, headRefOid: p.state === "OPEN" ? ref(`refs/heads/${p.headRefName}`) : p.headRefOid, mergeCommit: p.mergeCommit ?? null });
const pick = (p, fields) => Object.fromEntries(fields.split(",").map(f => [f, view(p)[f] ?? null]));
const fail = (msg, code = 1) => { process.stderr.write(msg + "\n"); process.exit(code); };

const [c1, c2, n] = a;
if (c1 === "auth" && c2 === "status") process.exit(Number(fs.existsSync(`${d}/auth`) ? fs.readFileSync(`${d}/auth`, "utf8") : 0));
if (c1 === "release" && c2 === "view") process.exit(fs.existsSync(`${d}/releases/${n}`) ? 0 : 1);
if (c1 === "release" && c2 === "create") {
  if (!ref(`refs/tags/${n}`)) fail(`tag ${n} doesn't exist`);
  fs.mkdirSync(`${d}/releases`, { recursive: true });
  fs.copyFileSync(opt("--notes-file"), `${d}/releases/${n}`);
  process.exit(0);
}
if (c1 === "pr" && c2 === "list") {
  const state = (opt("--state") ?? "open").toUpperCase(), head = opt("--head"), base = opt("--base");
  const l = prs().filter(p => (state === "ALL" || p.state === state) && (!head || p.headRefName === head) && (!base || p.baseRefName === base));
  console.log(JSON.stringify(l.map(p => pick(p, opt("--json")))));
  process.exit(0);
}
if (c1 === "pr" && c2 === "view") {
  const p = prs().find(x => x.number === Number(n));
  if (!p) fail(`no pull request ${n}`);
  console.log(JSON.stringify(pick(p, opt("--json"))));
  process.exit(0);
}
if (c1 === "pr" && c2 === "create") {
  const head = opt("--head");
  if (!ref(`refs/heads/${head}`)) fail(`head branch ${head} isn't on the repo`);
  if (prs().some(p => p.headRefName === head && p.state === "OPEN")) fail(`a pull request for branch "${head}" already exists`);
  const l = prs(), number = l.length + 1, url = `https://github.com/o/n/pull/${number}`;
  l.push({ number, state: "OPEN", url, title: opt("--title"), body: fs.readFileSync(opt("--body-file"), "utf8"), headRefName: head, baseRefName: opt("--base") });
  save(l);
  console.log(url);
  process.exit(0);
}
if (c1 === "api" && /^repos\/[^/]+\/[^/]+\/statuses\/[0-9a-f]+$/.test(a.find(x => x.startsWith("repos/")) ?? "")) {
  const sha = a.find(x => x.startsWith("repos/")).split("/").pop();
  const f = Object.fromEntries(a.flatMap((x, i) => (x === "-f" ? [a[i + 1].split(/=(.*)/s).slice(0, 2)] : [])));
  fs.mkdirSync(`${d}/statuses`, { recursive: true });
  const file = `${d}/statuses/${sha}.json`;
  const l = (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : []).filter(x => x.context !== f.context);
  l.push(f);
  // a `pr checks` running at the same time must see a complete file
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(l, null, 2));
  fs.renameSync(tmp, file);
  console.log(JSON.stringify({ state: f.state, context: f.context }));
  process.exit(0);
}
if (c1 === "api" && a.includes("DELETE") && /^repos\/[^/]+\/[^/]+\/git\/refs\/heads\/.+$/.test(a.find(x => x.startsWith("repos/")) ?? "")) {
  const b = a.find(x => x.startsWith("repos/")).split("/").slice(6).join("/");
  if (!ref(`refs/heads/${b}`)) fail("Reference does not exist (HTTP 422)");
  git("update-ref", "-d", `refs/heads/${b}`);
  process.exit(0);
}
if (c1 === "pr" && c2 === "edit") {
  const l = prs(), p = l.find(x => x.number === Number(n));
  if (!p || p.state !== "OPEN") fail(`pull request ${n} isn't open`);
  if (opt("--title")) p.title = opt("--title");
  if (opt("--body-file")) p.body = fs.readFileSync(opt("--body-file"), "utf8");
  save(l);
  console.log(p.url);
  process.exit(0);
}
if (c1 === "pr" && (c2 === "comment" || c2 === "review")) {
  const p = prs().find(x => x.number === Number(n));
  if (!p) fail(`no pull request ${n}`);
  if (c2 === "review" && !a.includes("--comment")) fail("only --comment reviews here");
  fs.mkdirSync(`${d}/comments`, { recursive: true });
  fs.appendFileSync(`${d}/comments/${n}`, `[${c2}]\n${fs.readFileSync(opt("--body-file"), "utf8").trim()}\n\n`);
  process.exit(0);
}
if (c1 === "pr" && c2 === "checks") {
  const f = `${d}/checks/${n}.json`;
  const p = prs().find(x => x.number === Number(n));
  const head = p ? view(p).headRefOid : "";
  const sf = head ? `${d}/statuses/${head}.json` : "";
  const st = sf && fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, "utf8")) : [];
  const raw = fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim() : st.length ? "[]" : "none";
  if (raw === "none") fail(`no checks reported on the 'release' branch`);
  if (raw === "broken") fail("HTTP 502: Bad Gateway (https://api.github.com/graphql)");
  const bucket = { success: "pass", failure: "fail", error: "fail", pending: "pending" };
  const l = [...JSON.parse(raw).filter(c => !st.some(s => s.context === c.name)), ...st.map(s => ({ name: s.context, bucket: bucket[s.state] ?? "pending", link: "" }))];
  console.log(JSON.stringify(l));
  process.exit(l.some(x => x.bucket === "fail" || x.bucket === "cancel") ? 1 : l.some(x => x.bucket === "pending") ? 8 : 0);
}
if (c1 === "pr" && c2 === "merge") {
  const l = prs(), p = l.find(x => x.number === Number(n));
  if (!p || p.state !== "OPEN") fail(`pull request ${n} isn't open`);
  if (fs.existsSync(`${d}/merge-fails`)) fail("merge refused: required checks haven't passed");
  const head = ref(`refs/heads/${p.headRefName}`);
  if (opt("--match-head-commit") !== head) fail("head commit doesn't match");
  if (!a.includes("--merge")) fail("only --merge here");
  const w = fs.mkdtempSync(path.join(os.tmpdir(), "gh-stub-"));
  const email = opt("--author-email") ?? "merger@example.com";
  const env = { ...process.env, GIT_AUTHOR_NAME: "merger", GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: "GitHub", GIT_COMMITTER_EMAIL: "noreply@github.com" };
  const g = (...x) => execFileSync("git", ["-C", w, "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...x], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  execFileSync("git", ["clone", "-q", "--branch", "main", bare, w], { stdio: "ignore" });
  const body = opt("--body-file") ? fs.readFileSync(opt("--body-file"), "utf8") : "";
  g("merge", "-q", "--no-ff", "-m", `${opt("--subject") ?? "Merge"}\n\n${body}`, `origin/${p.headRefName}`);
  g("push", "-q", "origin", "main");
  Object.assign(p, { state: "MERGED", headRefOid: head, mergeCommit: { oid: g("rev-parse", "HEAD") } });
  save(l);
  fs.appendFileSync(`${d}/merge.log`, a.join(" ") + "\n");
  fs.rmSync(w, { recursive: true, force: true });
  process.exit(0);
}
if (c1 === "pr" && c2 === "close") {
  const l = prs(), p = l.find(x => x.number === Number(n));
  if (!p || p.state !== "OPEN") fail(`pull request ${n} isn't open`);
  Object.assign(p, { state: "CLOSED", headRefOid: ref(`refs/heads/${p.headRefName}`), comment: opt("--comment") });
  if (a.includes("--delete-branch")) git("update-ref", "-d", `refs/heads/${p.headRefName}`);
  save(l);
  process.exit(0);
}
const runsFile = `${d}/runs.json`;
const runs = () => (fs.existsSync(runsFile) ? JSON.parse(fs.readFileSync(runsFile, "utf8")) : []);
const runOf = (r) => ({ ...r, status: "in_progress", conclusion: "", jobs: [], ...(fs.existsSync(`${d}/runs/${r.databaseId}.json`) ? JSON.parse(fs.readFileSync(`${d}/runs/${r.databaseId}.json`, "utf8")) : {}) });
if (c1 === "workflow" && c2 === "run") {
  if (fs.existsSync(`${d}/dispatch-fails`)) fail(fs.readFileSync(`${d}/dispatch-fails`, "utf8").trim());
  const branch = opt("--ref"), headSha = ref(`refs/heads/${branch}`);
  if (!headSha) fail(`could not find ref ${branch}`);
  const l = runs(), databaseId = 9000 + l.length + 1, url = `https://github.com/o/n-dev/actions/runs/${databaseId}`;
  l.push({ databaseId, headSha, branch, workflow: n, event: "workflow_dispatch", createdAt: new Date().toISOString(), url });
  fs.writeFileSync(runsFile, JSON.stringify(l, null, 2));
  if (fs.existsSync(`${d}/workflow-prints-url`)) console.log(url);
  process.exit(0);
}
if (c1 === "run" && c2 === "list") {
  const l = runs().filter(r => (!opt("--branch") || r.branch === opt("--branch")) && (!opt("--workflow") || r.workflow === opt("--workflow")) && (!opt("--event") || r.event === opt("--event")));
  console.log(JSON.stringify(l.map(r => pick(runOf(r), opt("--json")))));
  process.exit(0);
}
if (c1 === "run" && c2 === "view") {
  const r = runs().find(x => x.databaseId === Number(n));
  if (!r) fail(`could not find any workflow run with ID ${n}`);
  console.log(JSON.stringify(pick(runOf(r), opt("--json"))));
  process.exit(0);
}
fail(`gh stub: no ${a.join(" ")}`);
