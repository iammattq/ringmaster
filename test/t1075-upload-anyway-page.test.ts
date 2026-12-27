// @vitest-environment jsdom
// T1075, the page's half (the server's is test/t1075-upload-anyway.test.ts): Put it on GitHub from the row of a project on the
// board, what was found listed by the thing, and Upload anyway, which a secret takes away.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";


let repos: any[], asks: any[], hub: (body: any) => any, root: ReturnType<typeof createRoot>, el: HTMLElement;
const screen = () => document.querySelector<HTMLElement>(".add-project")!;
const text = () => screen()?.textContent ?? "";
const button = (name: string) => [...screen().querySelectorAll("button")].find(b => b.textContent === name)!;
const FOUND = "Names and addresses in it";
const list = (label = FOUND) => [...screen().querySelectorAll(`ul[aria-label="${label}"] li .name`)].map(l => l.firstChild!.textContent);
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise(r => setTimeout(r)); });
const press = async (b: HTMLElement) => { await act(async () => b.click()); await settle(); };
const at = (name: string, line?: number) => ({ name, commit: "abcdef1234", ...(line && { line }) });
const MAIL = ["pat", "elsewhere.example"].join("@");
const four = [
  { kind: "private name", value: "hushhush", n: 12, files: 3, where: at("src/a.js", 4) }, { kind: "email", value: MAIL, n: 1, files: 0, where: at("A commit’s message") },
  { kind: "home path", value: "/home/sam", n: 2, files: 1, where: at("b.md") }, { kind: "host", value: "boxxy", n: 1, files: 1, where: at("b.md", 9) },
];
const READY = { ok: true, account: "sam-x", name: "notes", branch: "main", head: "h1", files: 12, unsaved: 0, stops: [], found: four, points: [] };
const DONE = { ok: true, done: { name: "sam-x/notes", url: "https://github.com/sam-x/notes" }, unsaved: 0 };
const sent = four.map(({ kind, value }) => ({ kind, value }));
const WARNING = "These go into a private repo. If you ever make it public, anyone could read them.";
const GO = "Upload anyway";
const row = (name: string) => screen().querySelector<HTMLElement>(`button[aria-label="Put it on GitHub: ${name}"]`);
async function open(go = true) {
  const m = await import("../board/src/add-project/AddProject");
  root = createRoot(el);
  await act(async () => root.render(h(m.AddProject)));
  await act(async () => m.openAddProject());
  await settle();
  if (go) await press(row("notes")!);
}
beforeEach(() => {
  vi.resetModules();
  history.replaceState(null, "", "/");
  repos = [{ folder: "my-notes", project: "notes", github: true }, { folder: "sketch", project: "sketch" }, { folder: "new", project: null }]; asks = [];
  hub = body => (body.head === undefined ? READY : DONE);
  el = document.body.appendChild(document.createElement("div"));
  el.id = "root";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/repos") return Response.json({ ok: true, computer: "studio", where: "~/Projects", repos, folders: [] });
    if (url !== "/api/github") throw new Error("unexpected " + url);
    const body = JSON.parse(String(init!.body)); asks.push(body);
    const r = await hub(body);
    return Response.json(r, { status: r.ok ? 200 : 400 });
  });
});
afterEach(async () => { await act(async () => root.unmount()); el.remove(); vi.unstubAllGlobals(); });

describe("a project's row", () => {
  it("has Put it on GitHub beside Open when it has no remote, which opens that screen for it", async () => {
    await open(false);
    expect([...screen().querySelectorAll("[aria-label^='Put it on GitHub']")]).toHaveLength(1);
    expect(asks).toEqual([]);
    await press(row("notes")!);
    expect(asks).toEqual([{ project: "notes" }]);
    expect(text()).toContain("Put it on GitHub");
    expect(text()).not.toContain("Save my files");
    expect(button("Open notes")).toBeTruthy();
  });

  it("opens the project as before, by the row itself", async () => {
    await open(false);
    await press([...screen().querySelectorAll<HTMLElement>(".add-project-list button")].find(b => b.textContent!.startsWith("my-notes"))!);
    expect(screen()).toBeNull();
    expect(asks).toEqual([]);
  });

  it("says when it has a remote by then", async () => {
    hub = () => ({ ok: true, remote: true });
    await open();
    expect(text()).toContain("This project is linked to a repo now");
  });
});

describe("what was found", () => {
  it("is listed by the thing, with what it is, how many places and one of them", async () => {
    await open();
    expect(list()).toEqual(four.map(f => f.value));
    for (const words of ["a private project’s name · 12 places in 3 files, such as line 4 of src/a.js, commit abcdef1", "someone’s email address · 1 place: a commit’s message, commit abcdef1", "your home folder’s path · 2 places in 1 file, such as b.md, commit abcdef1", "one of your computers · 1 place: line 9 of b.md, commit abcdef1"]) expect(text()).toContain(words);
  });

  it("goes with one press, which sends what was shown, under a line that says who could read it", async () => {
    await open();
    expect(text()).toContain("lets them through now, and in later uploads to this repo");
    expect(text()).toMatch(new RegExp(WARNING.replace(/\./g, "\\.") + GO)); // right above the button
    expect(button("Put it on GitHub")).toBeUndefined();
    await press(button(GO));
    expect(asks[1]).toEqual({ project: "notes", name: "notes", account: "sam-x", head: "h1", anyway: sent });
    expect(screen().querySelector("a")!.href).toBe("https://github.com/sam-x/notes");
  });

  it("opens to the end when it's long", async () => {
    const many = Array.from({ length: 1234 }, (_, i) => ({ ...four[0]!, value: `name-${i}` }));
    hub = body => (body.head === undefined ? { ...READY, found: many } : DONE);
    await open();
    expect(list()).toHaveLength(8);
    await press(button("Show all 1,234"));
    expect(list()).toHaveLength(1234);
    await press(button("Show the first 8"));
    expect(list()).toHaveLength(8);
    await press(button(GO));
    expect(asks[1].anyway).toHaveLength(1234);
  });

  it("has no button with a secret found too, and is listed all the same", async () => {
    hub = () => ({ ...READY, stops: [{ name: "src/keys.js", why: "has what looks like a password or key", commit: "abcdef1234", line: 3, n: 1 }] });
    await open();
    expect(list("What stops it")).toEqual(["src/keys.js"]);
    expect(list()).toEqual(four.map(f => f.value));
    expect(text()).toContain("always stops an upload");
    expect(text()).toContain("Once what’s above is gone, you can choose to upload with them.");
    expect(text()).not.toContain(WARNING);
    for (const name of [GO, "Put it on GitHub", "Try again"]) expect(button(name), name).toBeUndefined();
    expect(button("Look again")).toBeTruthy();
  });

  it("has no button with a file too large or in Git LFS, and says what to do about each", async () => {
    const big = { name: "film.mov", why: "is 120 MB", commit: "abcdef1234", n: 1 };
    hub = () => ({ ...READY, points: [big], tooLarge: true });
    await open();
    expect(list()).toEqual(four.map(f => f.value));
    expect(text()).toContain("Once what’s below is gone, you can choose to upload with them.");
    expect(text()).toContain("over 100 MB");
    hub = () => ({ ...READY, points: [big], lfs: true });
    await press(button("Look again"));
    expect(list()).toEqual(four.map(f => f.value));
    expect(text()).toContain("Git LFS keeps some of these files");
    expect(text()).not.toContain("you can choose to upload");
    for (const name of [GO, "Put it on GitHub"]) expect(button(name), name).toBeUndefined();
    expect(text()).not.toContain(WARNING);
  });

  it("is shown again, and nothing is said to have gone, when there's more at the press", async () => {
    const more = [...four, { ...four[3]!, value: "attic" }];
    hub = body => (body.head === undefined ? READY : body.anyway.length === 5 ? DONE : { ...READY, found: more, changed: true });
    await open();
    await press(button(GO));
    expect(text()).toContain("nothing was uploaded. This is how it is now.");
    expect(list()).toEqual(more.map(f => f.value));
    await press(button(GO));
    expect(text()).toContain("It’s on GitHub");
  });

  it("isn't asked again after an upload that failed", async () => {
    hub = body => (body.head === undefined ? READY : { ok: false, error: "sam-x/notes was made, but the upload didn’t finish", made: { name: "sam-x/notes", url: "https://github.com/sam-x/notes" } });
    await open();
    await press(button(GO));
    expect(list()).toEqual([]);
    expect(text()).not.toContain(WARNING);
    hub = () => DONE;
    await press(button("Try again"));
    expect(asks[2].anyway).toBeUndefined();
    expect(text()).toContain("It’s on GitHub");
  });

  it("with nothing found, it's Put it on GitHub, with no warning and nothing let through", async () => {
    hub = body => (body.head === undefined ? { ...READY, found: [] } : DONE);
    await open();
    expect(text()).not.toContain(WARNING);
    await press(button("Put it on GitHub"));
    expect(asks[1]).toEqual({ project: "notes", name: "notes", account: "sam-x", head: "h1" });
  });
});
