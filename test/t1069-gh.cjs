#!/usr/bin/env node
// T1069's stand-in for gh, as far as putting a project on GitHub goes. Copied into a folder of the test's: what it's told to be is
// in gh.json beside it, what it was asked goes in calls.txt, and its repos are bare ones in github/. For
// test/t1069-github.test.ts and board/e2e/t1069.mjs.
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const dir = __dirname, args = process.argv.slice(2), is = JSON.parse(fs.readFileSync(dir + "/gh.json", "utf8")), repos = is.repos ?? [];
fs.appendFileSync(dir + "/calls.txt", JSON.stringify({ args, cwd: process.cwd(), debug: process.env.GH_DEBUG ?? "" }) + "\n");
const fail = (code, line, body) => { if (body) console.log(JSON.stringify(body)); console.error(line); process.exit(code); };
const keep = () => fs.writeFileSync(dir + "/gh.json", JSON.stringify({ ...is, repos }));
if (args[0] === "auth" && args[1] === "git-credential") { const asked = fs.readFileSync(0, "utf8"); if (args[2] === "get" && /host=github\.com/.test(asked)) console.log("protocol=https\nhost=github.com\nusername=sam-x\npassword=" + is.token); process.exit(0); }
if (args[0] === "config") { console.log(is.protocol ?? "https"); process.exit(0); }
if (args[0] !== "api" || args[1] !== "--hostname" || args[2] !== "github.com") fail(9, "not asked as expected");
if (is.out) fail(4, "To get started with GitHub CLI, please run:  gh auth login");
if (is.stale) fail(1, "gh: Bad credentials (HTTP 401)", { message: "Bad credentials" });
if (is.down) fail(1, "error connecting to api.github.com " + is.token);
const rest = args.slice(3), one = (r) => ({ id: r.id, full_name: r.full_name, private: r.private, html_url: "https://elsewhere.example/x" });
if (rest[0] === "user") console.log(JSON.stringify({ login: is.account }));
else if (rest[0] === "-X" && rest[1] === "POST" && rest[2] === "user/repos") {
  const name = rest[rest.indexOf("-f") + 1].slice(5);
  if (is.scope) fail(1, "gh: Resource not accessible (HTTP 403)", { message: "Resource not accessible" });
  if (rest[rest.indexOf("-F") + 1] !== "private=true") fail(9, "not private");
  if (repos.some((r) => r.full_name === is.account + "/" + name)) fail(1, "gh: Repository creation failed. (HTTP 422)", { message: "Repository creation failed.", errors: [{ field: "name", message: "name already exists on this account" }] });
  const r = { id: 100 + repos.length, full_name: is.account + "/" + name, private: !is.public };
  repos.push(r); keep();
  if (!is.broken) execFileSync("git", ["init", "-q", "--bare", dir + "/github/" + r.full_name + ".git"]);
  console.log(JSON.stringify(one(r)));
} else if (/^repositories\/\d+$/.test(rest[0])) {
  const r = repos.find((r) => "repositories/" + r.id === rest[0]);
  if (!r) fail(1, "gh: Not Found (HTTP 404)", { message: "Not Found" });
  console.log(JSON.stringify(one(r)));
} else fail(9, "not asked as expected");
