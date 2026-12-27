// Every push is checked for private data (T306, D-T306): git's pre-push hook (a git config hook), the tool guard before
// git runs, and release publish. A local bare repo stands in for GitHub. Every fake secret, address and path here is put
// together at run time, so this file holds none of them itself (this repository's own pushes are checked too).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const at = (...p: string[]) => p.join("");
// the fakes
const AWS = at("AK", "IA", "Q7XZ".repeat(4));
const PEM = at("-----BEGIN ", "RSA PRIVATE KEY-----");
const STRANGER = at("someone", "@", "elsewhere.org");
const MINE = at("me", "@", "mine.org");
const MY_NOREPLY = at("4242+devname", "@", "users.noreply.github.com");
const THEIR_NOREPLY = at("77+other", "@", "users.noreply.github.com");
// this machine's own user (D-fakehome: only its home folder is a hit), read at run time; made-up users pass
const ME = os.userInfo().username;
const HOME = at("/ho", "me/", ME, "/work/notes.md");
const MAC = at("/Us", "ers/", ME, "/Desktop");
const MADE_UP = [at("/ho", "me/a/work"), at("/Us", "ers/u/Desktop"), at("/ho", "me/u/Projects")];
const ENV_SECRET = at("STRIPE_SECRET", "=", "zq81Lm2Pk0XvR7");

let dir: string, work: string, bare: string, other: string, env: Record<string, string>;
const put = (f: string, v: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); };
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", env }).trim();
const push = (...a: string[]) => spawnSync("git", ["-C", work, "push", ...a], { encoding: "utf8", env });
const commit = (file: string, text: string, msg = "work") => { put(path.join(work, file), text); git(work, "add", "-A"); git(work, "commit", "-q", "-m", msg); };
const remoteHas = (ref = "refs/heads/main") => spawnSync("git", ["-C", bare, "rev-parse", "-q", "--verify", ref], { env }).status === 0;

let pp: any, pc: any, tg: any;
// git runs hooks from config from 2.54 (the laptop has 2.56); on an older git (the PC's 2.34) install puts the same
// command in as a hook file, so the hook's run is tested either way
const [maj, min] = /(\d+)\.(\d+)/.exec(execFileSync("git", ["--version"], { encoding: "utf8" }))!.slice(1).map(Number);
const configHooks = maj > 2 || (maj === 2 && min >= 54);
const hookIn = (repo: string) => pp.install(repo);
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t306-"));
  // the machine: two registered projects (one is "quokka-works"), a private name, a PC and a tailnet name
  other = dir + "/quokka-works";
  fs.mkdirSync(other + "/.ringmaster", { recursive: true });
  put(dir + "/machine.json", JSON.stringify({ projects: [other], privateNames: ["wombat"], pc: "boxen-pc", remoteHost: at("lappy.", "tail9f9f9f", ".ts.net") }));
  put(dir + "/gitconfig", "");
  // the hook runs this checkout as the harness copy
  fs.mkdirSync(dir + "/harness");
  fs.symlinkSync(ROOT, dir + "/harness/current");
  env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("GIT_"))) as Record<string, string>,
    RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/harness", RINGMASTER_STATE: dir + "/state", RINGMASTER_TMP: dir + "/tmp",
    GIT_CONFIG_GLOBAL: dir + "/gitconfig", GIT_CONFIG_NOSYSTEM: "1",
  };
  Object.assign(process.env, { RINGMASTER_CONFIG: env.RINGMASTER_CONFIG, GIT_CONFIG_GLOBAL: env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: "1" });
  pp = await import("../core/pre-push.mjs");
  pc = await import("../core/private-check.mjs");
  tg = await import("../core/tool-guard.mjs");
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

beforeEach(() => {
  work = dir + "/proj"; bare = dir + "/remote.git";
  fs.rmSync(work, { recursive: true, force: true }); fs.rmSync(bare, { recursive: true, force: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare], { env });
  execFileSync("git", ["init", "-q", "-b", "main", work], { env });
  git(work, "config", "user.email", MINE); git(work, "config", "user.name", "devname"); git(work, "config", "commit.gpgsign", "false");
  git(work, "remote", "add", "origin", bare);
  commit("README.md", "hello\n", "first");
  expect(push("-q", "origin", "main").status).toBe(0);
  git(work, "fetch", "-q");
  hookIn(work);
});
afterEach(() => { delete process.env.T306_NONE; });

describe("the check (T306)", () => {
  it("finds each kind, masks a secret, and lets the designer's own addresses and placeholders through", () => {
    const test = pc.checker({ names: pc.privateNames([], ["quokka-works", "wombat"]), hosts: pc.hostNames({ pc: "boxen-pc" }), emails: [MINE], users: ["devname"], homeUsers: pc.ownUsers() });
    const kinds = (s: string) => test(s).map((f: any) => f.kind);
    expect(kinds(`id = "${AWS}"`)).toEqual(["AWS access key"]);
    expect(kinds(PEM)).toEqual(["private key"]);
    expect(kinds(ENV_SECRET)).toEqual(["secret (.env)"]);
    expect(kinds(`see Quokka Works and the WOMBAT`)).toEqual(["private name"]);
    expect(kinds(`mail ${STRANGER} or ${THEIR_NOREPLY}`)).toEqual(["email"]);
    expect(kinds(`open ${HOME} and ${MAC}`)).toEqual(["home path", "home path"]);
    // D-fakehome: a made-up user's home folder passes; one holding a private name is still that name's hit
    expect(kinds(MADE_UP.join(" "))).toEqual([]);
    expect(kinds(at("/ho", "me/a/wombat/x"))).toEqual(["private name"]);
    expect(pc.ownUsers()).toContain(ME);
    expect(pc.ownUsers()).toContain(path.basename(os.homedir()));
    // no known user (a checker given none, as a scan off this machine may be): no home path is a hit
    expect(pc.checker({})(HOME)).toEqual([]);
    expect(kinds(`ssh boxen-pc uptime; https://${at("lappy.", "tail9f9f9f", ".ts.net")}/`)).toEqual(["host", "host"]);
    // not hits: own addresses, no-reply senders, reserved domains, file names, a component's home folder, placeholders
    expect(kinds(`${MINE} ${MY_NOREPLY} ${at("noreply", "@", "anthropic.com")} ${at("a", "@", "example.com")} logo@2x.png`)).toEqual([]);
    // D-noreply: any GitHub no-reply address, with or without its number+, is no one's personal address
    expect(kinds(`${THEIR_NOREPLY} ${at("other", "@", "users.noreply.github.com")} ${at("9+X", "@", "Users.NoReply.GitHub.com")}`)).toEqual([]);
    expect(kinds(at("me", "@", "users.noreply.github.com.evil.org"))).toEqual(["email"]);
    expect(kinds(`import Hero from "./components${at("/ho", "me/Hero.tsx")}"; git@github.com:x/y`)).toEqual([]);
    expect(kinds(`API_KEY=changeme\nconst env = { OPENAI_API_KEY: '${at("sk-", "test-123456789")}' }`)).toEqual([]);
    expect(kinds(`autoComplete={a ? 'new-password' : 'current-password'} "token": "--color-text-muted"`)).toEqual([]);
    expect(kinds(at("postgres://dev:", "pw12345", "@localhost:5432/db"))).toEqual([]);
    // the masked line keeps no part of the secret
    const line = `aws_key: "${AWS}" # mine`;
    expect(pc.mask(line)).toBe(`aws_key: "****" # mine`);
  });

  it("finds and masks every secret on a line, a second of the same kind and a value too plain to count", () => {
    const test = pc.checker({ emails: [MINE] });
    const AWS2 = at("AS", "IA", "M3NB".repeat(4));
    const line = `a="${AWS}" b="${AWS2}" ask ${STRANGER}`;
    expect(test(line).map((f: any) => f.kind)).toEqual(["AWS access key", "AWS access key", "email"]);
    expect(pc.mask(line)).toBe(`a="****" b="****" ask ${STRANGER}`);
    // a secret-shaped value that isn't a hit itself is still hidden on a line shown for another hit
    const plain = `password: "examplepass123" for ${STRANGER}`;
    expect(test(plain).map((f: any) => f.kind)).toEqual(["email"]);
    expect(pc.mask(plain)).toBe(`password: "****" for ${STRANGER}`);
  });

  it("publicWords takes a plain word off the private names; a longer name holding it still stops (D-T306word)", () => {
    const names = pc.machineNames({ privateNames: ["wombat", "wombat-ai"], publicWords: ["Wombat"] });
    expect(names).toEqual(["wombat-ai"]);
    const test = pc.checker({ names });
    expect(test("a wombat in the garden")).toEqual([]);
    expect(test("built for wombat-ai").map((f: any) => f.kind)).toEqual(["private name"]);
  });

  it("pushAllow: a path glob, a folder, or /regex/ on what was found", () => {
    const allow = pc.allowTest(["test/fixtures/**", "vendor", `/${"elsewhere"}\\.org$/`]);
    expect(allow("test/fixtures/a/b.txt", "x")).toBe(true);
    expect(allow("vendor/lib.js", "x")).toBe(true);
    expect(allow("src/a.js", STRANGER)).toBe(true);
    expect(allow("src/a.js", "other")).toBe(false);
  });
});

describe("what one repo is let through with (T1075)", () => {
  it("knows a GitHub repo by its https and ssh addresses, and nothing that only looks like one", () => {
    for (const u of ["https://github.com/a/b", "https://github.com/A/B.git", `https://x${"@"}github.com/a/b.git/`, "https://github.com:443/a/b", "git@github.com:a/b.git", "ssh://git@github.com/a/b.git", "ssh://git@github.com:22/a/b"]) expect(pp.gitHubRepo(u), u).toBe("a/b");
    for (const u of ["", undefined, "a/b", "http://github.com/a/b", "github.com:a/b", "git@github.com.elsewhere.example:a/b", "https://elsewhere.example/github.com/a/b", "https://github.com@elsewhere.example/a/b", "https://elsewhere.example#@github.com/a/b", "https://elsewhere.example\\@github.com/a/b",
      "https://github.com/a/b/c", "https://github.com/a", "https://github.com:8443/a/b", "ext::git@github.com:a/b", "file:///github.com/a/b", "git@github.com:a/b x", "https://github.com/a/b?c"]) expect(pp.gitHubRepo(u), String(u)).toBe("");
  });

  it("compares without case, and a name without what joins its words; only the four kinds can be let through", () => {
    const key = (kind: string, value: string) => pp.passKey({ kind, value });
    expect(new Set(["Quokka Works", "quokka-works", "QuokkaWorks", "quokka_works", "quokka.works"].map(v => key("private name", v))).size).toBe(1);
    expect(key("email", STRANGER.toUpperCase())).toBe(key("email", STRANGER));
    expect(key("host", "boxen-pc")).not.toBe(key("host", "boxenpc"));
    expect(key("host", "wombat")).not.toBe(key("private name", "wombat"));
    expect(pp.CAN_PASS).toEqual(["private name", "email", "home path", "host"]);
    for (const v of [null, {}, "email", { kind: "AWS access key", value: "x" }, { kind: "new kind", value: "x" }, { kind: "email" }, { kind: "email", value: "" }]) expect(pp.canPass(v), JSON.stringify(v)).toBe(false);
  });

  it("tells every name on a line, the longest where one is in another, and never an address that may be part of a password", () => {
    const find = pp.everyFind({ names: ["quokka", "quokka-works", "wombat"], hosts: ["boxen-pc"], emails: [], users: [], homeUsers: [ME] });
    const finds = (t: string) => find(t).map((f: any) => (f.secret ? `(${f.kind})` : `${f.kind}: ${f.found}`)).sort();
    expect(finds(`Quokka Works, quokka, wombat on boxen-pc: ${STRANGER}`)).toEqual([`email: ${STRANGER}`, "host: boxen-pc", "private name: Quokka Works", "private name: quokka", "private name: wombat"]);
    expect(finds("nothing here")).toEqual([]);
    const url = find(at("db://sam:", "hunter", "@", STRANGER, "/x"));
    expect(url.length).toBeGreaterThan(0);
    expect(url.every((f: any) => f.secret)).toBe(true);
    // with no user name or an address as one, with a slash or an @ in it, and with a sign no address has
    for (const before of ["redis://:", "db://sam:pa/", "db://sam:pa/ss@", "redis://:pa!", "db://sam:1234", "db://sam:12345678/", at("smtp://sam", "@", "example.com:")]) expect(finds(`url = ${before}${STRANGER}:6379/x`), before).toEqual(["(password in a URL)"]);
    expect(finds(at("smtp://", STRANGER, ":", "Pa55w0rd", "@", "elsewhere.org"))).toContain("(password in a URL)");
    expect(finds(at("https://k3y", "abcdefghij0123456789", "@", "elsewhere.org/x"))).toEqual(["(password in a URL)"]);
    // with a quote or a port's look in it, or a short key where the user goes; a name or a computer in it is part of it
    for (const before of ["db://sam:pa\"ss", "db://sam:1234#a", "db://sam:quokka", "db://:boxen-pc-1"]) expect(finds(`url = ${before}${STRANGER}/x`), before).toEqual(["(password in a URL)"]);
    expect(finds(at("db://k3yabc", "123456", "@", "elsewhere.org/x"))).toEqual(["(password in a URL)"]);
    // as the user name, with a password after it that no address could end in
    for (const [word, host] of [["hunter", "mail"], ["hunter", "10.0.0.5"], ["hunter!", "smtp.example.com"], ["pa/ss@!", "mail"]]) {
      const url = at("smtps://", STRANGER, ":", word, "@", host, ":465"), f = find(`url = "${url}"`);
      expect(finds(`url = "${url}"`), url).toEqual(["(password in a URL)"]);
      expect([...f[0].hide].join(), url).toContain(`:${word}`);
    }
    for (const url of [`ssh://${STRANGER}:22/x/${"@"}scope`, `ssh://${STRANGER}/x`]) expect(finds(url), url).toEqual([`email: ${STRANGER}`]);
    // and where one address ends in another
    expect(finds(at("big", STRANGER, " redis://:", STRANGER))).toEqual(["(password in a URL)", `email: big${STRANGER}`]);
    // an address after a port, or after a URL that is over, is one
    for (const before of ["http://localhost:${PORT}/invite?to=", "http://[::1]:3000/?to=", '"https://a.example:8080", "', '<a href="http://a.example/">', "http://localhost:3000/invite?to=", "https://a.example/x?to=", "see https://a.example: ", "redis://a.example:6379 for ", "ssh://"]) expect(finds(before + STRANGER), before).toEqual([`email: ${STRANGER}`]);
    expect(finds(`${AWS} wombat`)).toEqual(["(AWS access key)", "private name: wombat"]);
  });

  it("takes an address that is, or ends, what a key that says secret is given for that secret, and no other address", () => {
    const find = pp.everyFind({ names: ["quokka"], hosts: ["boxen-pc"], emails: [], users: [], homeUsers: [] });
    const kinds = (t: string) => find(t).map((f: any) => (f.secret ? `(${f.kind})` : `${f.kind}: ${f.found}`));
    // in quotes, with a sign the push check's own search stops at
    for (const [key, value] of [['"password": "', "pa$s"], ['"db_password" : "', "{pa"], ["apiKey: '", "<pa"], ['"passphrase": "', "one $two "], ['"token": "', 'a\\"$b'], ['"secret": "', "$quokka-"]]) {
      const f = find(`${key}${value}${STRANGER}${key.slice(-1)}`);
      expect(f.map((x: any) => [x.kind, x.secret]), key + value).toEqual([["secret", true]]);
      expect([...f[0].hide], key + value).toEqual([value + STRANGER]);
    }
    // bare
    for (const before of ["password: ", "password: hunter/", "DB_PASSWD=$", "api_key = ", "access-token:", "private_key=", "https://a.example/?password="]) expect(kinds(before + STRANGER), before).toEqual(["(secret)"]);
    // an upper-case name that goes on after the word that says secret, with = alone
    for (const before of ["DJANGO_SECRET_KEY='$", "SECRET_KEY = \"{", "DB_PASSWORD_PROD=$", "export API_TOKEN_1=<"]) expect(kinds(before + STRANGER), before).toEqual(["(secret)"]);
    for (const before of ["password_reset_from = '", "PASSWORD_RESET_FROM: ", "passwordResetFrom: '"]) expect(kinds(before + STRANGER), before).toEqual([`email: ${STRANGER}`]);
    // bare, with a quote in it
    for (const before of ['password: pa"', "PASSWORD=pa'ss$", "password: pa`", '{"token":null,"password":"$', 'token=x,password:pa"']) expect(kinds(before + STRANGER), before).toEqual(["(secret)"]);
    for (const [before, after] of [['token = sign("', '")'], ['{"token":null,"email":"', '"}'], ['{"token":null,"to":["', '"]}'], ['<a href="https://a.example/?token=abc">', "</a>"], ['const token = make({to:"', '"})']]) expect(kinds(before + STRANGER + after), before).toEqual([`email: ${STRANGER}`]);
    // in back quotes, with a space
    expect(find(`password: \`one two ${STRANGER}\``).map((x: any) => [x.kind, ...x.hide])).toEqual([["secret", `one two ${STRANGER}`]]);
    expect(kinds(`password: \`write to ${STRANGER} for it\``)).toEqual([`email: ${STRANGER}`]);
    // Go's :=, a fat arrow, and a type between the key and the =
    for (const before of ['password := "$', "'password' => '$", 'const password: string = "$', 'let token: string | null = "{']) expect(kinds(before + STRANGER), before).toEqual(["(secret)"]);
    // no key that says secret, or it's another key's value
    for (const before of ["email: ", '"email": "', "user:pass", "mailto:", "tokens: ", "a new password for ", 'password: "$x", email: "', "password=$x ", "https://a.example/?token=abc&email=", "Password=$x;User="]) expect(kinds(before + STRANGER), before).toEqual([`email: ${before === "user:pass" ? "pass" : ""}${STRANGER}`]);
    expect(kinds(`"forgot_password": "Write to ${STRANGER} for it"`)).toEqual([`email: ${STRANGER}`]);
  });

  it("takes about 8 times the work for a line 8 times as long, with an address or a password many times over", () => {
    // processor time, the best of five: 8 for a search that keeps pace, 64 for one that compares each find with each
    const find = pp.everyFind({ names: ["quokka"], hosts: ["boxen-pc"], emails: [], users: [], homeUsers: [] });
    const work = (t: string) => { const c = process.cpuUsage(); find(t); const { user, system } = process.cpuUsage(c); return user + system; };
    for (const word of [`${STRANGER} `, `redis://:p${STRANGER} `, `password: ${STRANGER} `]) {
      const one: number[] = [], eight: number[] = [];
      for (let i = 0; i < 5; i++) { one.push(work(word.repeat(2_000))); eight.push(work(word.repeat(16_000))); }
      expect(Math.min(...eight) / Math.min(...one), word).toBeLessThan(24);
    }
  });
});

describe("git's pre-push hook (T306)", () => {
  it("is a config hook, beside a project's own hook file, which it never replaces", () => {
    fs.rmSync(work + "/.git/hooks/pre-push", { force: true });
    put(work + "/.git/hooks/pre-push", "#!/bin/sh\nexit 0\n"); fs.chmodSync(work + "/.git/hooks/pre-push", 0o755);
    expect(pp.install(work)).toMatchObject({ own: work + "/.git/hooks/pre-push", unchecked: !configHooks });
    expect(fs.readFileSync(work + "/.git/hooks/pre-push", "utf8")).toBe("#!/bin/sh\nexit 0\n");
    expect(git(work, "config", "--get-all", "hook.ringmaster-push.event")).toBe("pre-push");
  });

  it("on git below 2.54, also a hook file where the repo has none and no core.hooksPath; never over the project's own", () => {
    const hook = work + "/.git/hooks/pre-push";
    fs.rmSync(hook, { force: true });
    expect(pp.install(work, false)).toEqual({ own: "", file: hook, unchecked: false });
    expect(fs.readFileSync(hook, "utf8")).toContain("core/pre-push.mjs");
    expect(fs.statSync(hook).mode & 0o111).toBeTruthy();
    expect(pp.install(work, false).file).toBe(hook); // idempotent
    // a newer git takes our file out: the config hook runs instead
    expect(pp.install(work, true)).toEqual({ own: "", file: "", unchecked: false });
    expect(fs.existsSync(hook)).toBe(false);
    // the project's own hooks folder: left as it is, and said
    git(work, "config", "core.hooksPath", ".husky/_");
    const r = pp.install(work, false);
    expect(r).toMatchObject({ own: "", file: "", unchecked: true });
    expect(fs.existsSync(work + "/.husky/_/pre-push")).toBe(false);
    expect(pp.installNote(r)).toContain("a hand push isn't checked here");
    git(work, "config", "--unset", "core.hooksPath");
  });

  it("reads an added line that starts with '++ ' as a line, not a file's header", () => {
    commit("docs/x.md", `++ /dev/null\n++ b/elsewhere\nask ${STRANGER}\n`, "plus lines");
    const hits = pp.checkPush(work, "origin", [{ localRef: "refs/heads/main", localSha: git(work, "rev-parse", "HEAD"), remoteRef: "refs/heads/main", remoteSha: git(work, "rev-parse", "origin/main") }]);
    expect(hits.map((h: any) => `${h.file}:${h.line}: ${h.kind}`)).toEqual(["docs/x.md:3: email"]);
  });

  it("checks the path of a pure rename and of an empty new file", () => {
    commit("docs/plain.md", "same text\n", "plain");
    git(work, "push", "-q", "origin", "main"); git(work, "fetch", "-q");
    git(work, "mv", "docs/plain.md", "docs/quokka-works.md");
    put(work + "/notes/wombat.txt", "");
    git(work, "add", "-A"); git(work, "commit", "-q", "-m", "moves");
    const hits = pp.checkPush(work, "origin", [{ localRef: "refs/heads/main", localSha: git(work, "rev-parse", "HEAD"), remoteRef: "refs/heads/main", remoteSha: git(work, "rev-parse", "origin/main") }]);
    expect(hits.map((h: any) => `${h.file}:${h.line}: ${h.kind}`).sort()).toEqual(["docs/quokka-works.md:0: private name", "notes/wombat.txt:0: private name"]);
    // a path git quotes (a " in it), empty and new
    put(work + '/notes/say "wombat".txt', ""); git(work, "add", "-A"); git(work, "commit", "-q", "-m", "quoted");
    const q = pp.checkPush(work, "origin", [{ localRef: "refs/heads/main", localSha: git(work, "rev-parse", "HEAD"), remoteRef: "refs/heads/main", remoteSha: git(work, "rev-parse", "HEAD~1") }]);
    expect(q.map((h: any) => h.file)).toEqual(['notes/say "wombat".txt']);
  });

  it("reads a path with a space in it: the report names it, and an exact pushAllow entry lets it through", () => {
    commit("docs/my notes.md", `line one\nask ${STRANGER}\n`, "spaced");
    const refs = [{ localRef: "refs/heads/main", localSha: git(work, "rev-parse", "HEAD"), remoteRef: "refs/heads/main", remoteSha: git(work, "rev-parse", "origin/main") }];
    const hits = pp.checkPush(work, "origin", refs);
    expect(hits.map((h: any) => `${h.file}:${h.line}: ${h.kind}`)).toEqual(["docs/my notes.md:2: email"]);
    expect(pp.report(hits)[1]).toContain("docs/my notes.md:2: email");
    expect(pp.checkPush(work, "origin", refs, { ...pp.optionsFor(work, undefined, { allow: ["docs/my notes.md"] }, "origin") })).toEqual([]);
  });

  it("this repository's own pushAllow passes the docs' made-up tailnet address and still stops any other (T972)", () => {
    const EXAMPLE = at("laptop.", "tail1234", ".ts.net"), OTHER = at("other.", "tail9999", ".ts.net");
    const allow = JSON.parse(fs.readFileSync(path.join(ROOT, ".ringmaster/config.json"), "utf8")).pushAllow;
    const hosts = (entries: string[], line: string) => {
      const base = git(work, "rev-parse", "HEAD");
      commit("docs/remote.md", `${line}\n`, "the board's address");
      const refs = [{ localRef: "refs/heads/main", localSha: git(work, "rev-parse", "HEAD"), remoteRef: "refs/heads/main", remoteSha: base }];
      return pp.checkPush(work, "origin", refs, { emails: [MINE], users: ["devname"], allow: entries }).map((h: any) => [h.kind, h.found]);
    };
    expect(hosts([], `e.g. \`${EXAMPLE}\``)).toEqual([["host", EXAMPLE]]);
    expect(hosts(allow, `this machine's name (e.g. \`${EXAMPLE}\`)`)).toEqual([]);
    // another tailnet, another machine on the made-up one, and a longer name ending in the example's
    for (const h of [OTHER, at("studio.", "tail1234", ".ts.net"), at("my-", EXAMPLE)]) expect(hosts(allow, `https://${h}/`)).toEqual([["host", h]]);
    expect(hosts(allow, `${EXAMPLE} and ${OTHER}`)).toEqual([["host", OTHER]]);
  });

  it("a clean push goes", () => {
    commit("src/app.js", `console.log("fine")\n// by ${MINE}, ${MY_NOREPLY}, in ${MADE_UP.join(", ")}\n`, `Feature\n\nCo-Authored-By: Bot <${at("noreply", "@", "anthropic.com")}>`);
    const r = push("origin", "main");
    expect(r.status, r.stderr).toBe(0);
    expect(git(bare, "rev-parse", "main")).toBe(git(work, "rev-parse", "main"));
  });

  for (const [what, file, text, kind] of [
    ["a private name", "docs/a.md", "built for Quokka Works\n", "private name"],
    ["a key", "src/keys.js", `const k = "${AWS}";\n`, "AWS access key"],
    ["a stranger's email", "docs/who.md", `ask ${STRANGER}\n`, "email"],
    ["a home path", "docs/where.md", `it lives in ${HOME}\n`, "home path"],
  ] as const) {
    it(`${what} refuses a plain git push from a shell, naming the commit, file, line and kind, with nothing sent`, () => {
      commit(file, `line one\n${text}`, "adds it");
      const before = git(bare, "rev-parse", "main");
      const r = push("origin", "main");
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("Push refused (T306)");
      expect(r.stderr).toMatch(new RegExp(`${git(work, "rev-parse", "--short=9", "HEAD")} ${file.replace(".", "\\.")}:2: ${kind}`));
      expect(git(bare, "rev-parse", "main")).toBe(before);
      if (kind === "AWS access key") expect(r.stderr).not.toContain(AWS.slice(4));
    });
  }

  it("checks the message and the author, an older commit in the push, and a new branch's whole history not on the remote", () => {
    commit("a.txt", "a\n", `fix for ${STRANGER}`);
    commit("b.txt", "b\n", "later");
    let r = push("origin", "main");
    expect(r.stderr).toMatch(/\(message\):1: email/);
    git(work, "reset", "-q", "--hard", "origin/main");
    put(work + "/c.txt", "c\n"); git(work, "add", "-A");
    execFileSync("git", ["-C", work, "-c", "user.name=Some One", "-c", `user.email=${STRANGER}`, "commit", "-q", "-m", "c"], { env });
    git(work, "switch", "-q", "-c", "topic");
    r = push("origin", "topic");
    expect(r.stderr).toMatch(/\(author\): email/);
    expect(remoteHas("refs/heads/topic")).toBe(false);
  });

  it("an allow-list entry lets it through; the designer's addresses and user name pass", () => {
    commit("test/fixtures/mail.txt", `${STRANGER}\n`, "fixture");
    expect(push("origin", "main").status).not.toBe(0);
    put(work + "/.ringmaster/config.json", JSON.stringify({ name: "proj", pushAllow: ["test/fixtures/**"] }));
    git(work, "add", "-A"); git(work, "commit", "-q", "-m", `config, by devname <${MY_NOREPLY}>`);
    const r = push("origin", "main");
    expect(r.status, r.stderr).toBe(0);
  });

  it("a push to the repo's own remote may name its own project (and allowNames); never another's", () => {
    // the work repo is registered as "quokka-works" here: its own name passes on its own remote
    put(work + "/.ringmaster/config.json", JSON.stringify({ name: "quokka-works", allowNames: ["wombat"] }));
    commit("docs/a.md", "Quokka Works and its wombat\n", "own names");
    expect(push("origin", "main").status).toBe(0);
    // to a folder that isn't one of its remotes, its own name is a private name like any other
    const elsewhere = dir + "/elsewhere.git";
    fs.rmSync(elsewhere, { recursive: true, force: true });
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", elsewhere], { env });
    const r = push(elsewhere, "main");
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("private name");
  });

  it("a remote that is the project's public repository (publicRepo) gets no own-names pass", () => {
    put(work + "/.ringmaster/config.json", JSON.stringify({ name: "quokka-works", publicRepo: bare + "/" }));
    commit("docs/a.md", "Quokka Works\n", "own name");
    const r = push("origin", "main");
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("private name");
    expect(pp.ownRemote(work, "origin", "")).toBe(true);
    expect(pp.ownRemote(work, "origin", bare)).toBe(false);
    expect(pp.repoKey("git@github.com:a/b.git")).toBe(pp.repoKey("https://GitHub.com/a/b/"));
  });

  it("the private dev repository (devRemote, T321) takes private names, home paths and hosts; never a secret or a stranger", () => {
    const devBare = dir + "/dev.git";
    fs.rmSync(devBare, { recursive: true, force: true });
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", devBare], { env });
    git(work, "remote", "add", "dev", devBare);
    put(work + "/.ringmaster/config.json", JSON.stringify({ name: "proj", devRemote: devBare + "/" }));
    commit("docs/a.md", `Quokka Works and the wombat, at ${HOME} on boxen-pc and ${at("lappy.", "tail9f9f9f", ".ts.net")}\n`, "private things");
    // to origin, a remote like any other: refused
    let r = push("origin", "main");
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/private name/);
    // to dev, by its name or its URL: through
    r = push("dev", "main");
    expect(r.status, r.stderr).toBe(0);
    expect(pp.devPush(work, devBare, devBare)).toBe(true);
    expect(pp.devPush(work, "origin", devBare)).toBe(false);
    // a dev remote that is the public repository gets no pass
    expect(pp.devPush(work, "dev", devBare, devBare)).toBe(false);
    // a planted secret and a stranger's address are still refused there
    commit("x.env", `${ENV_SECRET}\n`, "a secret");
    r = push("dev", "main");
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("secret (.env)");
    git(work, "reset", "-q", "--hard", "HEAD~1");
    commit("y.txt", `${STRANGER}\n`, "an address");
    r = push("dev", "main");
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/email/);
  });

  it("a push of a deleted branch or of commits the remote has sends nothing to check", () => {
    commit("x.txt", `${STRANGER}\n`, "x");
    git(work, "switch", "-q", "-c", "gone"); git(work, "switch", "-q", "main");
    expect(pp.checkPush(work, "origin", [{ localRef: "(delete)", localSha: "0".repeat(40), remoteRef: "refs/heads/gone", remoteSha: git(work, "rev-parse", "main") }])).toEqual([]);
  });
});

describe("heavy's push to the PC (T310, D-T309)", () => {
  const url = "boxen-pc:remote.git";
  // ssh to the PC: runs git's remote command in the test folder, where remote.git is
  const ssh = () => { put(dir + "/ssh", `#!/bin/sh\nfor last; do :; done\ncd "${dir}" && exec sh -c "$last"\n`); fs.chmodSync(dir + "/ssh", 0o755); return dir + "/ssh"; };
  const pushTo = (to: string, extra: Record<string, string> = {}) =>
    spawnSync("git", ["-C", work, "push", to, "main"], { encoding: "utf8", env: { ...env, GIT_SSH_COMMAND: ssh(), ...extra } });

  it("passes only with heavy's marker naming the URL pushed to, whose host is the machine config's pc", () => {
    expect(pp.pcPass(url, { [pp.PC_PUSH]: url }, { pc: "boxen-pc" })).toBe(true);
    expect(pp.pcPass("boxen-pc:/srv/remote.git", { [pp.PC_PUSH]: "boxen-pc:/srv/remote.git" }, { pc: "boxen-pc" })).toBe(true);
    expect(pp.pcPass(url, {}, { pc: "boxen-pc" })).toBe(false);
    expect(pp.pcPass(url, { [pp.PC_PUSH]: "boxen-pc:other.git" }, { pc: "boxen-pc" })).toBe(false);
    expect(pp.pcPass(url, { [pp.PC_PUSH]: url }, {})).toBe(false);
    for (const u of ["github.com:a/b.git", "git@boxen-pc:remote.git", "ssh://boxen-pc/remote.git", "/srv/boxen-pc:remote.git", "boxen-pc-2:remote.git",
      "boxen-pc::anything", "boxen-pc::ssh://elsewhere/remote.git", "boxen-pc::/srv/remote.git", "boxen-pc:/abs::x"])
      expect(pp.pcPass(u, { [pp.PC_PUSH]: u }, { pc: "boxen-pc" })).toBe(false);
  });

  it("heavy's push of the same commits goes to the PC; to the PC without the marker, or anywhere else with it, it's refused", () => {
    commit("docs/who.md", `ask ${STRANGER}\n`, "adds it");
    // without the marker: checked, as any push is
    let r = pushTo(url);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("Push refused (T306)");
    const before = git(bare, "rev-parse", "main");
    // the marker for the PC's URL doesn't carry to another remote, nor a marker naming another URL to the PC's
    r = pushTo("origin", { [pp.PC_PUSH]: url });
    expect(r.stderr).toContain("Push refused (T306)");
    r = pushTo(bare, { [pp.PC_PUSH]: bare });
    expect(r.stderr).toContain("Push refused (T306)");
    r = pushTo(url, { [pp.PC_PUSH]: "boxen-pc:elsewhere.git" });
    expect(r.stderr).toContain("Push refused (T306)");
    // RINGMASTER_PC doesn't move the pass to another host: only the machine config's pc
    r = pushTo("other-pc:remote.git", { [pp.PC_PUSH]: "other-pc:remote.git", RINGMASTER_PC: "other-pc" });
    expect(r.stderr).toContain("Push refused (T306)");
    expect(git(bare, "rev-parse", "main")).toBe(before);
    // heavy's push: the marker and the PC's URL
    r = pushTo(url, { [pp.PC_PUSH]: url });
    expect(r.status, r.stderr).toBe(0);
    expect(git(bare, "rev-parse", "main")).toBe(git(work, "rev-parse", "main"));
  });
});

describe("the tool guard (T306)", () => {
  it("refuses a session's git push whose check fails, before git runs, --no-verify or not", async () => {
    commit("docs/who.md", `ask ${STRANGER}\n`, "who");
    for (const cmd of ["git push origin main", "git push --no-verify", `cd ${work} && git push -u origin HEAD`]) {
      const found = await tg.pushPrivateHits(cmd, work, work);
      expect(found.length, cmd).toBe(1);
      expect(found[0].hits[0]).toMatchObject({ file: "docs/who.md", line: 1, kind: "email" });
    }
    expect(await tg.pushPrivateHits("git status && ls", work, work)).toEqual([]);
    // the hook's whole run: the guard denies with the hook's report
    const out = spawnSync("node", [ROOT + "/core/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git push origin main" }, cwd: work }), encoding: "utf8", env: { ...env, RINGMASTER_PROJECT: work } });
    const d = JSON.parse(out.stdout).hookSpecificOutput;
    expect(d.permissionDecision).toBe("deny");
    expect(d.permissionDecisionReason).toContain("docs/who.md:1: email");
  });

  it("lets a clean push and a push it can't work out (an unnamed URL) through to git", async () => {
    commit("ok.txt", "fine\n", "ok");
    expect(await tg.pushPrivateHits("git push origin main", work, work)).toEqual([]);
    commit("bad.txt", `${STRANGER}\n`, "bad");
    expect(await tg.pushPrivateHits("git push https://github.com/x/y main", work, work)).toEqual([]);
    // a folder remote is asked what it has: only the new commit is checked
    expect((await tg.pushPrivateHits(`git push ${bare} main`, work, work))[0].hits.map((h: any) => h.file)).toEqual(["bad.txt"]);
  });

  it("refuses what it can't work out, saying why: a pushing alias, a wildcard refspec, followed tags", async () => {
    commit("ok.txt", "fine\n", "ok");
    const refused = async (cmd: string) => (await tg.pushPrivateHits(cmd, work, work)).map((f: any) => f.refuse ?? "hits");
    git(work, "config", "alias.p", "push");
    expect((await refused("git p origin main"))[0]).toMatch(/"git p" is a git alias that pushes/);
    expect(await refused("git st")).toEqual([]);
    expect(tg.pushesOtherMain("git p origin main", work, work)).toBe("");
    expect((await refused("git push origin refs/heads/*:refs/heads/*"))[0]).toMatch(/wildcard/);
    expect((await refused("git push --follow-tags origin main"))[0]).toMatch(/--follow-tags/);
    git(work, "config", "push.followTags", "true");
    expect((await refused("git push origin main"))[0]).toMatch(/push\.followTags/);
    expect(await refused("git push --no-follow-tags origin main")).toEqual([]);
    git(work, "config", "--unset", "push.followTags");
    // ":" is every matching branch, not a delete; ":<dst>" is a delete
    expect((await refused("git push --no-verify origin :"))[0]).toMatch(/every matching branch/);
    expect((await refused("git push origin +:"))[0]).toMatch(/every matching branch/);
    expect(await refused("git push origin :refs/heads/gone")).toEqual([]);
    // no refspec where the config decides what goes
    git(work, "config", "push.default", "matching");
    expect((await refused("git push origin"))[0]).toMatch(/push\.default=matching/);
    expect(await refused("git push origin main")).toEqual([]);
    git(work, "config", "--unset", "push.default");
    git(work, "config", "remote.origin.push", "refs/heads/*:refs/heads/*");
    expect((await refused("git push"))[0]).toMatch(/remote\.origin\.push/);
    git(work, "config", "--unset", "remote.origin.push");
    git(work, "config", "remote.origin.mirror", "true");
    expect((await refused("git push origin"))[0]).toMatch(/remote\.origin\.mirror/);
    git(work, "config", "--unset", "remote.origin.mirror");
    // config set on the line
    for (const cmd of ["git -c alias.p=push p --no-verify", "git -c push.followTags=true push --no-verify", "git --config-env=alias.q=X q", "GIT_CONFIG_COUNT=1 git push origin main",
      "GIT_CONFIG_GLOBAL=/x/cfg git push origin main", "GIT_CONFIG_SYSTEM=/x/cfg git push origin main", "GIT_CONFIG=/x/cfg git push origin main",
      "export GIT_CONFIG_COUNT=1; git push origin main", "GIT_DIR=/x/.git git push origin main", "git --git-dir=/x/.git push origin main",
      "git --git-dir /x/.git push origin main", "git --work-tree=/x push origin main",
      "GIT_WORK_TREE=/x git push origin main", "git --work-tree /x push origin main"])
      expect((await refused(cmd))[0], cmd).toMatch(/sets git config or points git at another repository/);
    expect(await refused("git -c color.ui=never status")).toEqual([]);
  });

  it("refuses when the check runs out of time, saying why", async () => {
    commit("ok.txt", "fine\n", "ok");
    const found = await tg.pushPrivateHits("git push origin main", work, work, 1);
    expect(found).toHaveLength(1);
    expect(found[0].refuse).toMatch(/didn't finish within/);
  });
});
