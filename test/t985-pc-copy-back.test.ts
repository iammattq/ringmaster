// T985: what comes back from the PC holds no link that leads out of its folder (opened as a picture, it would read a
// private file here), and every connection to the PC turns forwarding and key lending off by name. End to end through
// `ringmaster heavy`, with ssh stubbed (helpers/heavy-e2e.ts).
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { probePc, remoteBenchStatus } from "../core/heavy.mjs";
import { heavyE2E } from "./helpers/heavy-e2e";

const h = heavyE2E();
let dir: string, laptop: string, home: string;
beforeEach(() => { ({ dir, laptop, home } = h.paths()); });
const branch = { HEAVY_BRANCH: "feature/t985-pc-copy-back-safe" };

describe("links in what a PC job left", () => {
  // two pictures, links between them, and four ways out: by full path, by .., a folder, and through a link that is
  // itself inside (chain.png's path counts as inside read as text; sub/top being the folder itself takes it two up)
  const job = () => {
    for (const d of [dir, home]) fs.writeFileSync(d + "/private.txt", "private\n");
    return `cd "$HEAVY_OUT"; mkdir sub; echo one > a.png; echo two > sub/b.png
      ln -s sub/b.png inside.png; ln -s ../a.png sub/up.png
      ln -s ${dir}/private.txt full.png; ln -s ../../../private.txt out.png; ln -s ${dir} folder; ln -s .. sub/top; ln -s sub/top/../../private.txt chain.png`;
  };
  const check = (back: string) => {
    // the job did leave them, and each did lead to the private file
    for (const f of ["full.png", "out.png", "chain.png", "folder/private.txt"]) expect(fs.readFileSync(`${home}/proj/frames/${f}`, "utf8")).toBe("private\n");
    expect(fs.readdirSync(back).sort()).toEqual(["a.png", "inside.png", "sub"]);
    expect(fs.readdirSync(back + "/sub").sort()).toEqual(["b.png", "top", "up.png"]);
    expect(["a.png", "inside.png", "sub/b.png", "sub/up.png"].map((f) => fs.readFileSync(`${back}/${f}`, "utf8"))).toEqual(["one\n", "two\n", "two\n", "one\n"]);
    expect(fs.readlinkSync(back + "/inside.png")).toBe("sub/b.png");
  };

  it.each(["suite", "capture"])("a %s job's outside links are left behind; pictures and inside links come back", (kind) => {
    const r = h.heavy(["t", "--kind", kind, "--on", "pc", "--out", "frames", "bash", "-ec", job()], branch);
    expect(r.code, r.err).toBe(0);
    check(laptop + "/frames");
  });

  it("so are a capture's that was cut off", () => {
    const r = h.heavy(["t", "--kind", "capture", "--on", "pc", "--out", "frames", "--limit", "0.03", "bash", "-ec", job() + "; sleep 20"], branch);
    expect(r.code, r.err).toBe(124);
    expect(r.err).toContain("cut off: 2 files kept in ");
    check(laptop + "/frames");
  });

  it("so are those that come back to the Codex launcher's folder", () => {
    const back = dir + "/returned";
    const r = h.heavy(["t", "--kind", "suite", "--on", "pc", "--out", "frames", "bash", "-ec", job()], { ...branch, HEAVY_OUT_LOCAL: back });
    expect(r.code, r.err).toBe(0);
    check(back);
  });
});

describe("every connection to the PC", () => {
  const OFF = ["ClearAllForwardings=yes", "ForwardAgent=no", "ForwardX11=no"];
  let log: string;
  /** The ssh stub, noting each connection's options and command first (`ssh -G` only reads the config). */
  const calls = () => fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]).filter((a) => !a.includes("-G"))
    .map((a) => ({ opts: a.flatMap((x, i) => (a[i - 1] === "-o" ? [x] : [])), flags: a.slice(0, a.indexOf("pc-host")), cmd: a.slice(a.indexOf("pc-host") + 1).join(" ") }));
  beforeEach(() => {
    log = dir + "/ssh-calls";
    fs.writeFileSync(dir + "/ssh-noted", `#!/usr/bin/env bash\nnode -e 'require("fs").appendFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)) + "\\n")' ${log} -- "$@"\nexec ${dir}/ssh "$@"\n`, { mode: 0o755 });
  });
  afterEach(() => vi.unstubAllEnvs());
  /** Each option's first value is the one ssh takes; a flag of its own (-A, -L…) would turn one back on. */
  const safe = (c: { opts: string[]; flags: string[]; cmd: string }) => {
    for (const want of ["BatchMode=yes", "ConnectTimeout=2", ...OFF]) expect(c.opts.find((o) => o.startsWith(want.split("=")[0] + "=")), c.cmd).toBe(want);
    expect(c.flags.filter((f) => /^-[AXYLRDW]/.test(f)), c.cmd).toEqual([]);
  };

  it("a job's: the look at the PC, the repo, the push, the pictures there and back, the job, the clean-up", () => {
    const out = fs.mkdtempSync("/tmp/t985out-"), back = dir + "/returned";
    fs.mkdirSync(back); fs.writeFileSync(back + "/old.png", "old\n");
    try {
      const r = h.heavy(["t", "--kind", "capture", "--on", "pc", "--out", out, "--resume", "bash", "-c", 'echo made > "$HEAVY_OUT/new.png"'], { ...branch, HEAVY_SSH: dir + "/ssh-noted", HEAVY_OUT_LOCAL: back });
      expect(r.code, r.err).toBe(0);
      expect(fs.readdirSync(back).sort()).toEqual(["new.png", "old.png"]);
      expect(fs.existsSync(out)).toBe(false);
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
    const all = calls();
    const kinds = { look: /^cat '?\.ringmaster-pc\.json/, repo: /git init -q --bare/, push: /git-receive-pack/, there: /^rsync --server (?!--sender).*heavy-seed/, job: /HEAVY_OUT=/, back: /^rsync --server --sender/, cleanUp: /rm -rf -- "\$p"/ };
    for (const [k, re] of Object.entries(kinds)) expect(all.filter((c) => re.test(c.cmd)).length, `${k}: ${all.map((c) => c.cmd.slice(0, 80)).join("\n")}`).toBeGreaterThan(0);
    for (const c of all) safe(c);
    // the job's own link keeps its keepalive and stays off a shared connection
    expect(all.find((c) => kinds.job.test(c.cmd))!.opts).toEqual(expect.arrayContaining(["ControlMaster=no", "ControlPath=none", "ServerAliveInterval=15", "ServerAliveCountMax=4"]));
  });

  it("the look at the PC and at a later bench, called from elsewhere in the harness", () => {
    for (const [k, v] of Object.entries({ HEAVY_SSH: dir + "/ssh-noted", RINGMASTER_PC: "pc-host", STUB_HOME: home })) vi.stubEnv(k, v);
    expect(probePc()).toMatchObject({ reachable: true });
    expect(remoteBenchStatus({ token: "a".repeat(24), pc: "pc-host" })).toBe("absent");
    const all = calls();
    expect(all.length).toBe(2);
    for (const c of all) safe(c);
  });
});
