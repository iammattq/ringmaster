// `ringmaster heavy --on mac --kind ios` (T776): a project's iOS simulator build on the designer's Mac, SSH stubbed by the
// script of test/helpers/heavy-e2e.ts, which runs the "remote" command under a fake home. Stand-ins for the Mac's own
// tools (xcodebuild, xcrun simctl, plutil, pnpm) write what they were asked to do in <home>/mac.log.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { macLine, plainLines, versionRows } from "../core/doctor.mjs";
import { iosConfig, parseArgs } from "../core/heavy.mjs";
import { heavyE2E } from "./helpers/heavy-e2e";

const IOS = { build: "sh build-app.sh", project: "ios/App.xcodeproj", bundleId: "com.example.app" };

describe("ringmaster heavy --on mac, ssh stubbed", { timeout: 60_000 }, () => {
  const h = heavyE2E();
  let dir: string, laptop: string, home: string;
  const MAC = { RINGMASTER_MAC: "builder@mac-host", HEAVY_IOS_SETTLE: "0", HEAVY_POLL_MS: "50" };
  const mac = (args: string[], extra: Record<string, string> = {}) => h.heavy(["t776", "--on", "mac", "--kind", "ios", ...args], { ...MAC, ...extra });
  const macAsync = (args: string[], extra: Record<string, string> = {}) => h.heavyAsync(["t776", "--on", "mac", "--kind", "ios", ...args], { ...MAC, ...extra });
  const log = () => { try { return fs.readFileSync(home + "/mac.log", "utf8").trim().split("\n"); } catch { return []; } };
  const config = (ios: unknown) => fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "proj" }, ...(ios ? { ios } : {}) }));
  const until = async (ok: () => boolean) => { const t = Date.now() + 15_000; while (!ok()) { if (Date.now() > t) throw new Error("never came: " + log().join(" | ")); await h.wait(50); } };

  beforeEach(() => {
    ({ dir, laptop, home } = h.paths());
    config(IOS);
    fs.writeFileSync(laptop + "/build-app.sh", 'echo "build in ${PWD#$HOME/} v1 on $HEAVY_MACHINE" >> "$HOME/mac.log"\n');
    const bin = (name: string, body: string) => fs.writeFileSync(`${dir}/pc-bin/${name}`, "#!/usr/bin/env bash\n" + body, { mode: 0o755 });
    bin("pnpm", 'echo "pnpm $*" >> "$HOME/mac.log"\n');
    bin("xcodebuild", `[ "$1" = -version ] && exit 0
echo "xcodebuild $*" >> "$HOME/mac.log"
while [ $# -gt 0 ]; do [ "$1" = -derivedDataPath ] && dd=$2; shift; done
for a in Other App; do mkdir -p "$dd/Build/Products/Debug-iphonesimulator/$a.app"; echo "com.example.\${a,,}" > "$dd/Build/Products/Debug-iphonesimulator/$a.app/Info.plist"; done
`);
    bin("plutil", 'cat "${@: -1}"\n');
    bin("id", '[ "$*" = -un ] && { if [ -n "$STUB_MAC_THEN" ] && [ -f "$HOME/asked" ]; then echo "$STUB_MAC_THEN"; else echo "${STUB_MAC_USER:-builder}"; fi; touch "$HOME/asked"; exit 0; }; exec /usr/bin/id "$@"\n');
    // <home>/hang: the simctl call that never answers, as when the Mac's simulator service is stuck (20 s, so a red test ends)
    bin("xcrun", `[ "$1" = --find ] && exit 0
shift
[ -f "$HOME/hang" ] && [[ "$*" == "$(cat "$HOME/hang")"* ]] && { echo "hung $1" >> "$HOME/mac.log"; sleep 20; exit 0; }
case "$1 $2" in
  "list runtimes") echo "iOS 27.3 (27.3 - 1A1) - x.iOS-27-3";;
  "list devicetypes") echo "iPhone 9 Pro (x.iPhone-9-Pro)"; echo "iPhone 18 Pro (x.iPhone-18-Pro)"; echo "iPhone 18 Pro Max (x.iPhone-18-Pro-Max)"; echo "iPhone 17 Pro (x.iPhone-17-Pro)";;
  "list devices") echo "    t819 (AAAA-1) (Shutdown) "; [ ! -f "$HOME/device" ] || echo "    $(cat "$HOME/device") (BBBB-2) (Shutdown) ";;
  *) echo "simctl $*" >> "$HOME/mac.log"
    [ "$1" = create ] && { echo "$2" > "$HOME/device"; echo BBBB-2; }
    [ "$1" = io ] && echo png > "$4";;
esac
exit 0
`);
  });

  it("copies the uncommitted tree to the project's folder, builds, launches, and brings the screenshot back", () => {
    fs.writeFileSync(laptop + "/build-app.sh", fs.readFileSync(laptop + "/build-app.sh", "utf8").replace("v1", "v2 uncommitted"));
    const r = mac(["--out", "out"]);
    expect(r.err).not.toContain("failed");
    expect(r.code).toBe(0);
    expect(r.out.split("\n")[0]).toBe("on mac: asked, ios");
    const tree = "ringmaster-heavy/proj/tree", dd = `${home}/ringmaster-heavy/proj/dd`;
    const app = `${dd}/Build/Products/Debug-iphonesimulator/App.app`;
    expect(log()).toEqual([
      "pnpm install --frozen-lockfile --reporter=silent",
      `build in ${tree} v2 uncommitted on mac`,
      `xcodebuild -quiet -project ios/App.xcodeproj -scheme App -configuration Debug -sdk iphonesimulator -destination generic/platform=iOS Simulator -derivedDataPath ${dd} CODE_SIGNING_ALLOWED=NO build`,
      "simctl create ringmaster-proj iPhone 18 Pro iPhone 18 Pro",
      "simctl shutdown BBBB-2", "simctl erase BBBB-2", "simctl bootstatus BBBB-2 -b",
      `simctl install BBBB-2 ${app}`, "simctl launch BBBB-2 com.example.app",
      expect.stringMatching(/^simctl io BBBB-2 screenshot .*\/ringmaster-heavy\/proj\/out-[0-9a-f]+\/launch\.png$/),
      "simctl shutdown BBBB-2",
    ]);
    expect(fs.readFileSync(laptop + "/out/launch.png", "utf8")).toBe("png\n");
    expect(r.out).toMatch(/on the mac \(exit 0\)/);
    const time = JSON.parse(fs.readFileSync(dir + "/state/heavy-times.jsonl", "utf8"));
    expect(time).toMatchObject({ machine: "mac", kind: "ios", code: 0 });
    // no upload is left beside the project's folder, and the laptop's tree is untouched
    expect(fs.readdirSync(home + "/ringmaster-heavy").filter((n) => n.startsWith(".in-"))).toEqual([]);
    expect(h.sh(laptop, "git", "status", "--porcelain")).toContain("?? build-app.sh");
  });

  it("runs the job's own checks instead of the screenshot, with the device, the app and HEAVY_OUT, and returns their exit code", () => {
    fs.mkdirSync(laptop + "/sub");
    fs.writeFileSync(laptop + "/sub/check.sh", 'echo "$1 $IOS_UDID $IOS_BUNDLE_ID ${IOS_APP##*/} ${PWD##*/} $EXTRA" > "$HEAVY_OUT/said.txt"; echo checked; exit 7\n');
    const result = dir + "/result.json";
    const r = mac(["--out", dir + "/shots", "sh", "sub/check.sh", "two words"], { HEAVY_ENV: "EXTRA", EXTRA: "it's", HEAVY_RESULT: result });
    expect(r.code).toBe(7);
    expect(r.out).toContain("checked");
    expect(fs.readFileSync(dir + "/shots/said.txt", "utf8")).toBe("two words BBBB-2 com.example.app App.app tree it's\n");
    expect(log().join("\n")).not.toContain("screenshot");
    expect(log().at(-1)).toBe("simctl shutdown BBBB-2");
    expect(JSON.parse(fs.readFileSync(result, "utf8"))).toMatchObject({ ran: true, code: 7, machine: "mac" });
  });

  it("starts each job on a fresh copy and the project's own device, erased, never made twice", () => {
    fs.writeFileSync(laptop + "/old.txt", "x");
    expect(mac([]).code).toBe(0);
    expect(fs.existsSync(home + "/ringmaster-heavy/proj/tree/old.txt")).toBe(true);
    fs.rmSync(laptop + "/old.txt");
    expect(mac([]).code).toBe(0);
    expect(fs.existsSync(home + "/ringmaster-heavy/proj/tree/old.txt")).toBe(false);
    expect(log().filter((l) => l.startsWith("simctl create"))).toHaveLength(1);
    expect(log().filter((l) => l === "simctl erase BBBB-2")).toHaveLength(2);
  });

  it("never erases a device it didn't make, whatever its name, or empties a folder that is a link", () => {
    fs.writeFileSync(home + "/device", "ringmaster-proj iPhone 18 Pro\n"); // someone else's, by the same name
    expect(mac([]).code).toBe(0);
    expect(log().filter((l) => l.startsWith("simctl create"))).toHaveLength(1);
    fs.rmSync(home + "/ringmaster-heavy/proj", { recursive: true });
    fs.mkdirSync(home + "/precious/tree", { recursive: true });
    fs.symlinkSync(home + "/precious", home + "/ringmaster-heavy/proj");
    const r = mac([]);
    expect(r.code).toBe(75);
    expect(r.err).toContain("is a link");
    expect(fs.existsSync(home + "/precious/tree")).toBe(true);
    // the folder all jobs share, too: not even the upload or the lock goes through it
    fs.rmSync(home + "/ringmaster-heavy", { recursive: true });
    fs.symlinkSync(home + "/precious", home + "/ringmaster-heavy");
    expect(mac([])).toMatchObject({ code: 75, err: expect.stringContaining("ringmaster-heavy on the mac is a link") });
    expect(fs.readdirSync(home + "/precious")).toEqual(["tree"]);
    fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "../precious" }, ios: IOS }));
    expect(mac([])).toMatchObject({ code: 2, err: expect.stringContaining("plain folder name") });
  });

  it("gives variables sent along to the job alone, never to the script that cleans up", () => {
    fs.writeFileSync(laptop + "/check.sh", 'echo "$p $udid $out $HEAVY_OUT $IOS_UDID"\n');
    fs.mkdirSync(home + "/precious");
    const bad = home + "/precious";
    const r = mac(["sh", "check.sh"], { HEAVY_ENV: "p,in,out,root,udid,rc", p: bad, in: bad, out: bad, root: bad, udid: "AAAA-1", rc: "9" });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^\S+precious AAAA-1 \S+precious \S+\/proj\/out-[0-9a-f]+ BBBB-2$/m);
    expect(fs.existsSync(bad)).toBe(true);
    expect(log().at(-1)).toBe("simctl shutdown BBBB-2");
  });

  it("stops at a failed build with its exit code, before xcodebuild; and at an app with another bundle id", () => {
    fs.writeFileSync(laptop + "/build-app.sh", "echo broken >&2; exit 5\n");
    const r = mac(["--out", "out"]);
    expect(r.code).toBe(5);
    expect(r.err).toContain("the project's build (sh build-app.sh) failed (exit 5)");
    expect(log().join("\n")).not.toMatch(/xcodebuild|simctl/);
    fs.writeFileSync(laptop + "/build-app.sh", "true\n");
    config({ ...IOS, bundleId: "com.example.wrong" });
    const wrong = mac([]);
    expect(wrong.code).toBe(1);
    expect(wrong.err).toContain("no app with the bundle id com.example.wrong");
  });

  it("counts the install in the limit: one that hangs doesn't hold the Mac", async () => {
    fs.writeFileSync(dir + "/pc-bin/pnpm", '#!/bin/sh\necho install >> "$HOME/mac.log"; sleep 60\n', { mode: 0o755 });
    const r = await macAsync(["--limit", "0.05"]);
    expect(r.code).toBe(124);
    expect(r.err).toContain("stopped at its limit");
    expect(log()).toEqual(["install"]);
    expect(fs.existsSync(home + "/ringmaster-heavy/who")).toBe(false);
  });

  it.each([
    ["list devicetypes", "30", []], ["list devices available", "30", []], ["create", "30", []],
    // the one at every end, too: with nothing left to interrupt it, its own bound ends it
    ["shutdown", "1", ["sh", "check.sh"]],
  ])("ends at its limit and frees the Mac when simctl %s hangs", async (call, bound, checks) => {
    fs.writeFileSync(laptop + "/check.sh", "sleep 60\n");
    if (call.startsWith("list devices")) { fs.mkdirSync(home + "/ringmaster-heavy/proj", { recursive: true }); fs.writeFileSync(home + "/ringmaster-heavy/proj/devices", "BBBB-2 iPhone 18 Pro\n"); }
    fs.writeFileSync(home + "/hang", call);
    const t0 = Date.now();
    const r = await macAsync(["--limit", "0.07", ...checks], { HEAVY_SIMCTL_WAIT: bound });
    expect(log().filter((l) => l.startsWith("hung"))).not.toEqual([]);
    expect(r.code).toBe(124);
    expect(Date.now() - t0).toBeLessThan(14_000);
    expect(h.sh(home, "flock", "-n", home + "/ringmaster-heavy/lock", "echo", "free").trim()).toBe("free");
  });

  it("stops at a simctl that never answers when the job has no limit, and makes no second device for it", async () => {
    expect((await macAsync([])).code).toBe(0);
    fs.writeFileSync(home + "/hang", "list devices available");
    const r = await macAsync(["--limit", "none"], { HEAVY_SIMCTL_WAIT: "1" });
    expect(r.code).toBe(75);
    expect(r.err).toContain("simctl list devices failed or didn't answer in 1 s");
    expect(log().filter((l) => l.startsWith("simctl create"))).toHaveLength(1);
  });

  it("refuses a login that isn't builder's, before anything is copied", () => {
    const r = mac([], { STUB_MAC_USER: "someone" });
    expect(r.code).toBe(75);
    expect(r.err).toContain("logs in as someone, not builder");
    expect(fs.existsSync(home + "/ringmaster-heavy")).toBe(false);
    // the host changed after the first look: each connection that writes checks again
    fs.rmSync(home + "/asked");
    const then = mac([], { STUB_MAC_THEN: "someone" });
    expect(then.code).toBe(75);
    expect(then.err).toContain("logs in as someone, not builder; nothing there is touched");
    expect(fs.existsSync(home + "/ringmaster-heavy")).toBe(false);
    expect(log()).toEqual([]);
  });

  it("lends the Mac neither this machine's ssh agent nor its screen, on any connection", () => {
    fs.renameSync(dir + "/ssh", dir + "/ssh-stub");
    fs.writeFileSync(dir + "/ssh", `#!/usr/bin/env bash\n[ "$1" = -G ] || echo "$*" | head -1 >> "${dir}/ssh-args"\nexec "${dir}/ssh-stub" "$@"\n`, { mode: 0o755 });
    expect(mac(["--out", "out"]).code).toBe(0);
    const calls = fs.readFileSync(dir + "/ssh-args", "utf8").trim().split("\n");
    expect(calls.length).toBeGreaterThanOrEqual(4); // the look, the tree up, the job, the files back
    for (const c of calls) for (const o of ["ForwardAgent=no", "ForwardX11=no", "ClearAllForwardings=yes"]) expect(c).toContain(o);
  });

  it("makes a second job wait while one runs", async () => {
    fs.writeFileSync(laptop + "/build-app.sh", 'echo start >> "$HOME/mac.log"; sleep 1.5; echo end >> "$HOME/mac.log"\n');
    const first = macAsync([]);
    await until(() => log().includes("start"));
    const second = macAsync([]);
    const [a, b] = await Promise.all([first, second]);
    expect([a.code, b.code]).toEqual([0, 0]);
    expect(b.err).toContain("waiting for the mac: t776");
    expect(log().filter((l) => l === "start" || l === "end")).toEqual(["start", "end", "start", "end"]);
    expect(log().lastIndexOf("start")).toBeGreaterThan(log().indexOf("simctl shutdown BBBB-2"));
  });

  it("waits for a job still on the Mac whose laptop side is gone, and gives up in time without touching its folder", async () => {
    fs.mkdirSync(home + "/ringmaster-heavy/proj/tree", { recursive: true });
    fs.writeFileSync(home + "/ringmaster-heavy/proj/tree/mine", "x");
    fs.writeFileSync(home + "/ringmaster-heavy/who", "other job since 10:00Z\n");
    const holder = spawn("flock", [home + "/ringmaster-heavy/lock", "sleep", "30"], { stdio: "ignore", detached: true });
    try {
      await h.wait(300);
      const r = mac([], { HEAVY_WAIT: "1" });
      expect(r.err).toContain("waiting for the mac: other job since 10:00Z");
      expect(r.code).toBe(75);
      expect(fs.existsSync(home + "/ringmaster-heavy/proj/tree/mine")).toBe(true);
      expect(log()).toEqual([]);
      expect(fs.readdirSync(home + "/ringmaster-heavy").filter((n) => n.startsWith(".in-"))).toEqual([]);
    } finally { process.kill(-holder.pid!); }
  });

  it("stops the build and shuts the device down when it's stopped on the laptop, or passes its limit", async () => {
    fs.writeFileSync(laptop + "/check.sh", 'echo "check $$" >> "$HOME/mac.log"; sleep 60\n');
    const pid = () => Number(/^check (\d+)$/m.exec(log().join("\n"))?.[1]);
    const gone = (p: number) => { try { process.kill(p, 0); return false; } catch { return true; } };
    const limited = await macAsync(["--limit", "0.05", "sh", "check.sh"]);
    expect(limited.code).toBe(124);
    expect(limited.err).toContain("stopped at its limit");
    expect(gone(pid())).toBe(true);
    expect(log().at(-1)).toBe("simctl shutdown BBBB-2");
    fs.rmSync(home + "/mac.log");
    const job = macAsync(["sh", "check.sh"]);
    await until(() => pid() > 0);
    const p = pid();
    const card = fs.readdirSync(dir + "/locks/heavy-jobs").map((f) => ({ pid: parseInt(f), ...JSON.parse(fs.readFileSync(`${dir}/locks/heavy-jobs/${f}`, "utf8")) })).find((j) => j.state === "running");
    expect(card).toMatchObject({ machine: "mac", kind: "ios" });
    process.kill(card!.pid, "SIGTERM");
    expect((await job).code).toBe(143);
    await until(() => gone(p) && log().at(-1) === "simctl shutdown BBBB-2");
  });

  it("refuses a project with no iOS config, naming the keys it needs, before reaching the Mac", () => {
    config(null);
    const r = mac([], { STUB_PC: "off" });
    expect(r.code).toBe(2);
    for (const key of ['"ios"', "build", "project", "workspace", "scheme", "bundleId", ".ringmaster/config.json"]) expect(r.err).toContain(key);
    config({ build: "pnpm build:app", scheme: "App" });
    expect(mac([]).err).toMatch(/needs "ios" .*: missing bundleId\./);
  });

  it("says when no Mac is set up, it doesn't answer or it lacks a tool, and never runs elsewhere or marks the PC down", () => {
    const none = mac([], { RINGMASTER_MAC: "" });
    expect(none.code).toBe(75);
    expect(none.err).toContain("no mac set up");
    const off = mac([], { STUB_PC: "off" });
    expect(off.code).toBe(75);
    expect(off.err).toContain("the mac doesn't answer");
    expect(fs.existsSync(dir + "/state/pc-down.json")).toBe(false);
    fs.writeFileSync(dir + "/pc-bin/xcrun", "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const bare = mac([]);
    expect(bare.code).toBe(75);
    expect(bare.err).toContain("the mac lacks Xcode");
    expect(log()).toEqual([]);
  });
});

describe("the mac's flags and config (T776)", () => {
  it("--on mac and --kind ios go together, and only an ios job may have no command", () => {
    expect(parseArgs(["t", "--kind", "ios"])).toMatchObject({ on: "mac", kind: "ios", cmd: [] });
    expect(() => parseArgs(["t", "--on", "mac", "--kind", "suite", "x"])).toThrow("go together");
    expect(() => parseArgs(["t", "--on", "mac", "x"])).toThrow("go together");
    expect(() => parseArgs(["t", "--on", "pc", "--kind", "ios"])).toThrow("go together");
    expect(() => parseArgs(["t", "--on", "pc"])).toThrow("no command");
  });
  it("takes the scheme from the project's or workspace's name, and a scheme alone", () => {
    expect(iosConfig(IOS)).toMatchObject({ scheme: "App", where: ["-project", "ios/App.xcodeproj"] });
    expect(iosConfig({ ...IOS, project: undefined, workspace: "ios/Game.xcworkspace" })).toMatchObject({ scheme: "Game", where: ["-workspace", "ios/Game.xcworkspace"] });
    expect(iosConfig({ ...IOS, project: undefined, scheme: "Solo" })).toMatchObject({ scheme: "Solo", where: [] });
    expect(iosConfig({ ...IOS, build: " " }).error).toContain("missing build");
    expect(iosConfig({ build: "x", bundleId: "a.b" }).error).toContain("missing project (or workspace, or scheme)");
  });
});

describe("doctor says whether the Mac answers (T776)", () => {
  const data = { current: "1", unit: "active", port: 1, version: null, phone: "phone  x", notify: "notify  y", units: [], doorbells: [], suite: [] };
  const row = (mac: string) => versionRows({ ...data, mac }).find((r: { id: string }) => r.id === "mac");
  it("as a line and a row", () => {
    const ok = macLine({ configured: true, host: "b@m", reachable: true, user: "builder", missing: [] });
    expect(ok).toBe("mac       answers as builder (b@m)");
    expect(plainLines({ ...data, mac: ok })).toContain(ok);
    expect(row(ok)).toMatchObject({ state: "ok", found: "answers as builder (b@m)" });
    const bare = macLine({ configured: true, host: "b@m", reachable: true, user: "builder", missing: ["pnpm"] });
    expect(bare).toContain(", but it lacks pnpm");
    expect(row(bare)).toMatchObject({ state: "warn" });
    const other = macLine({ configured: true, host: "b@m", reachable: true, user: "someone", missing: [] });
    expect(other).toBe("mac       answers as someone (b@m), not builder, so it takes no jobs");
    expect(row(other)).toMatchObject({ state: "warn" });
    expect(row(macLine({ configured: true, host: "b@m", reachable: false }))).toMatchObject({ state: "warn", found: "b@m doesn't answer over SSH" });
    expect(row(macLine({ configured: false }))).toMatchObject({ state: "skip" });
  });
});
