// @vitest-environment jsdom
// T1069, the page's half (the server's is test/t1069-save-and-github.test.ts): Save my files on the page that says a folder
// new to Git is set up, and Put it on GitHub on that of any project with no remote.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let added: any, posts: any[], reply: (body: any) => any, asks: any[], hub: (body: any) => any, root: ReturnType<typeof createRoot>, el: HTMLElement;
const screen = () => document.querySelector<HTMLElement>(".add-project")!;
const text = () => screen().textContent ?? "";
const button = (name: string) => [...screen().querySelectorAll("button")].find(b => b.textContent === name)!;
const rows = (label: string) => [...screen().querySelectorAll(`ul[aria-label="${label}"] li`)].map(l => l.querySelector(".name")!.firstChild!.textContent);
const tick = (name: string) => [...screen().querySelectorAll<HTMLElement>(".points li")].find(l => l.querySelector(".name")!.firstChild!.textContent === name)!.querySelector<HTMLInputElement>("input, [role=checkbox]")!;
const ticked = (name: string) => { const t = tick(name); return t.checked ?? t.getAttribute("aria-checked") === "true"; };
const said = () => [...screen().querySelectorAll("[role=alert], [role=status]")].map(a => a.textContent).join(" | ");
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise(r => setTimeout(r)); });
const press = async (b: HTMLElement) => { await act(async () => b.click()); await settle(); };
const LIST = {
  ok: true, seen: "s1", files: 1204, size: 212e6, gone: 0, folders: [{ folder: "film", files: 3, size: 180e6 }, { folder: "src", files: 1200, size: 32e6 }, { folder: "", files: 1, size: 40 }],
  points: [{ i: 7, name: "film/cut.mov", size: 80e6, why: "it’s very big", large: true }, { i: 0, name: ".env", size: 40, why: "its name says it holds passwords or keys", secret: true }],
  not: [{ name: "lib", why: "it’s a Git repo of its own" }],
};
const SAVED = { ok: true, saved: { files: 1203, gone: 0, size: 212e6 }, out: [".env"], ignored: true, not: [] };
const READY = { ok: true, account: "sam-x", name: "notes", branch: "main", head: "h1", files: 12, unsaved: 0, stops: [], found: [], points: [] };
const DONE = { ok: true, done: { name: "sam-x/notes", url: "https://github.com/sam-x/notes" }, unsaved: 0 };
const field = () => screen().querySelector<HTMLInputElement>("section input");
const type = (value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value); field()!.dispatchEvent(new Event("input", { bubbles: true })); });
const code = () => [...screen().querySelectorAll("[data-command-block] code")].map(c => c.textContent);
async function open() {
  const m = await import("../board/src/add-project/AddProject");
  root = createRoot(el);
  await act(async () => root.render(h(m.AddProject)));
  await act(async () => m.openAddProject());
  await settle();
  await press(screen().querySelector<HTMLElement>(".add-project-list button")!);
  await press(button("Add notes"));
}
beforeEach(() => {
  vi.resetModules();
  history.replaceState(null, "", "/");
  added = { ok: true, project: "notes", files: true }; posts = []; asks = [];
  reply = body => (body.seen ? SAVED : LIST);
  hub = body => (body.head === undefined ? READY : DONE);
  el = document.body.appendChild(document.createElement("div"));
  el.id = "root";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("fetch", async (at: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (at === "/api/repos") return Response.json({ ok: true, computer: "studio", where: "~/Projects", repos: [], folders: [{ folder: "notes" }] });
    if (at === "/api/add-project") return Response.json(added);
    if (at !== "/api/save-files" && at !== "/api/github") throw new Error("unexpected " + at);
    (at === "/api/github" ? asks : posts).push(body);
    const r = await (at === "/api/github" ? hub : reply)(body);
    if (r === null) throw new Error("gone");
    return Response.json(r, { status: r.ok ? 200 : 400 });
  });
});
afterEach(async () => { await act(async () => root.unmount()); el.remove(); vi.unstubAllGlobals(); });

describe("Save my files", () => {
  it("lists first, with what to check at the top, and nothing goes without a press", async () => {
    await open();
    expect(posts).toEqual([]);
    expect(button("Open notes")).toBeTruthy(); // the way past
    await press(button("Save my files"));
    expect(posts).toEqual([{ project: "notes" }]);
    expect([...screen().querySelectorAll("ul")].map(u => u.getAttribute("aria-label"))).toEqual(["Check these first", "What’s in the folder", "Won’t be saved"]);
    expect(rows("Check these first")).toEqual(["film/cut.mov", ".env"]);
    expect(text()).toContain("80 MB · it’s very big");
    expect(rows("What’s in the folder")).toEqual(["film", "src", "Not in a folder"]);
    expect(text()).toContain("1,200 files · 32 MB");
    expect(text()).toContain("libit’s a Git repo of its own");
    expect([ticked(".env"), ticked("film/cut.mov")]).toEqual([true, false]);
    expect(button("Save 1,203 files, 212 MB")).toBeTruthy();
    expect(text()).toContain("What you leave out stays in your folder. Its name goes in .gitignore, which is saved too.");
  });

  it("saves that list, with what was turned over, and says what was left out", async () => {
    await open();
    await press(button("Save my files"));
    await press(tick(".env")); await press(tick("film/cut.mov"));
    await press(button("Save 1,203 files, 132 MB"));
    expect(posts[1]).toEqual({ project: "notes", seen: "s1", take: [0], leave: [7] });
    expect(said()).toContain("1,203 files saved.");
    expect(text()).toContain("Left out: .env. Added to .gitignore, so Git leaves it out from now on.");
    expect(button("Save my files")).toBeUndefined();
    await press(button("Open notes"));
    expect(new URLSearchParams(location.search).get("project")).toBe("notes");
  });

  it("leaves a likely secret out when nothing is touched", async () => {
    await open();
    await press(button("Save my files"));
    await press(button("Save 1,203 files, 212 MB"));
    expect(posts[1]).toEqual({ project: "notes", seen: "s1", take: [], leave: [] });
  });

  it("starts a file over what GitHub takes left out, and saves it only when it's put back in", async () => {
    const why = "it’s over 100 MB, the most GitHub takes. Saved, it would stop this project going on GitHub, even if deleted later";
    reply = body => (body.seen ? SAVED : { ...LIST, points: [{ i: 7, name: "film/cut.mov", size: 180e6, why, large: true, tooLarge: true }, { i: 9, name: "film/b.mov", size: 60e6, why: "it’s very big", large: true }] });
    await open();
    await press(button("Save my files"));
    expect([ticked("film/cut.mov"), ticked("film/b.mov")]).toEqual([true, false]);
    expect(text()).toContain(`180 MB · ${why}`);
    expect(button("Save 1,203 files, 32 MB")).toBeTruthy();
    await press(tick("film/cut.mov")); await press(tick("film/b.mov"));
    await press(button("Save 1,203 files, 152 MB"));
    expect(posts[1]).toMatchObject({ take: [7], leave: [9] });
  });

  it("says that .gitignore was saved when it was all there was, and no longer that the files are as they were", async () => {
    reply = body => (body.seen ? { ...SAVED, saved: { files: 0, gone: 0, size: 0, ignore: true } } : { ...LIST, files: 1, size: 40, points: [LIST.points[1]], not: [] });
    await open();
    expect(text()).toContain("notes is in Git now, and your files are as they were.");
    await press(button("Save my files")); await press(button("Save .gitignore only"));
    expect(said()).toContain(".gitignore saved.");
    expect(text()).not.toContain("nothing left to save");
    expect(text()).toContain("notes is in Git now.");
    expect(text()).not.toContain("as they were");
  });

  it("shows the new list when the files changed, with its own choices", async () => {
    await open();
    await press(button("Save my files"));
    await press(tick(".env"));
    reply = body => (body.seen === "s2" ? SAVED : { ...LIST, seen: "s2", changed: true, files: 1205 });
    await press(button("Save 1,204 files, 212 MB"));
    expect(said()).toContain("nothing was saved. This is the list now.");
    expect(ticked(".env")).toBe(true); // out again: it may be another file now
    await press(button("Save 1,204 files, 212 MB"));
    expect(posts[2]).toMatchObject({ seen: "s2", take: [] });
    expect(said()).toContain("1,203 files saved.");
  });

  it("waits while it saves, and says why it didn't, with what puts it right", async () => {
    await open();
    await press(button("Save my files"));
    let end = (_: any) => {};
    reply = () => new Promise(r => { end = r; });
    await press(button("Save 1,203 files, 212 MB"));
    expect([button("Saving…").disabled, button("Open notes").disabled, button("Close").disabled]).toEqual([true, true, true]);
    await act(async () => end({ ok: false, error: "Git doesn’t know your name and email yet", command: "git config x" })); await settle();
    expect(said()).toContain("Git doesn’t know your name and email yet");
    expect(screen().querySelector("[data-command-block] code")!.textContent).toBe("git config x");
    expect([button("Save 1,203 files, 212 MB").disabled, button("Open notes").disabled]).toEqual([false, false]);
    reply = () => null;
    await press(button("Save 1,203 files, 212 MB"));
    expect(said()).toContain("your files may be saved. Try again");
  });

  it("says when there is nothing to save, and warns of a .gitignore that brings a file back", async () => {
    await open();
    reply = () => ({ ...LIST, files: 0, size: 0, folders: [], points: [], not: [] });
    await press(button("Save my files"));
    expect(said()).toContain("Everything here is saved already.");
    await act(async () => root.unmount());
    reply = body => (body.seen ? { ...SAVED, still: [".env"] } : LIST);
    await open();
    await press(button("Save my files")); await press(button("Save 1,203 files, 212 MB"));
    expect(said()).toContain(".env wasn’t saved, but another .gitignore in this folder tells Git to take it.");
    expect(text()).not.toContain("Left out:");
  });

  it("counts out the likely secrets past the most shown, and says when one was saved before", async () => {
    await open();
    reply = body => (body.seen ? { ...SAVED, out: [".env", "old.env"], before: ["old.env"] } : { ...LIST, morePoints: 3, moreSize: 12e6 });
    await press(button("Save my files"));
    await press(button("Save 1,200 files, 200 MB"));
    expect(text()).toContain("Left out: .env. Added to .gitignore, so Git leaves it out from now on.");
    expect(text()).toContain("Left out: old.env. It was saved before, and that copy stays in Git.");
  });

  it("isn't there for a project with nothing to save", async () => {
    added = { ok: true, project: "notes", commit: "git commit" };
    await open();
    expect(button("Save my files")).toBeUndefined();
  });
});

describe("Put it on GitHub", () => {
  const GO = "Put it on GitHub", OPEN = "Open notes";
  beforeEach(() => { added = { ok: true, project: "notes", github: true }; });

  it("keeps a project with no remote on this page, says what would happen, and makes nothing without a press", async () => {
    await open();
    expect(screen().querySelector("h1")!.textContent).toBe("notes is set up");
    expect(asks).toEqual([{ project: "notes" }]);
    expect(rows("The repo")).toEqual(["Account", "Who can see it", "What goes"]);
    for (const t of ["sam-x", "Private, only you", "12 files and their history"]) expect(text()).toContain(t);
    expect(field()!.value).toBe("notes");
    expect(document.activeElement).toBe(screen()); // it looked by itself, so it takes no focus
    await press(button(OPEN));
    expect(new URLSearchParams(location.search).get("project")).toBe("notes");
    expect(asks).toHaveLength(1);
  });

  it("makes it under the name typed, and shows its address", async () => {
    await open();
    await type("my notes");
    let end = (_: any) => {};
    hub = () => new Promise(r => { end = r; });
    await press(button(GO));
    expect(asks[1]).toEqual({ project: "notes", name: "my-notes", account: "sam-x", head: "h1" });
    expect([button("Uploading…").disabled, button(OPEN).disabled, button("Close").disabled, field()!.disabled]).toEqual([true, true, true, true]);
    await act(async () => end({ ...DONE, unsaved: 2 })); await settle();
    const link = screen().querySelector<HTMLAnchorElement>("section a")!;
    expect([link.href, link.textContent, link.target, link.rel]).toEqual(["https://github.com/sam-x/notes", "https://github.com/sam-x/notes", "_blank", "noreferrer"]);
    expect(text()).toContain("2 files here aren’t saved in Git, so they didn’t go.");
    expect(button(GO)).toBeUndefined();
    expect(button(OPEN).disabled).toBe(false);
  });

  it("waits for the files to be saved before it looks by itself, and never gets in the way of a save", async () => {
    added = { ok: true, project: "notes", files: true, github: true };
    await open();
    expect(asks).toEqual([]);
    expect(text()).toContain("Your files don’t go until you save them.");
    hub = () => ({ ...READY, files: 1, unsaved: 1204 });
    expect(button(GO)).toBeUndefined(); // gh hasn't been asked yet
    await press(button("See what would go"));
    expect(asks).toEqual([{ project: "notes" }]);
    expect(said()).toContain("1,204 files here aren’t saved in Git, so they don’t go.");
    await press(button("Save my files"));
    let end = (_: any) => {};
    reply = () => new Promise(r => { end = r; });
    await press(button("Save 1,203 files, 212 MB"));
    expect(button(GO).disabled).toBe(true);
    hub = () => ({ ...READY, head: "h2", files: 1204 });
    await act(async () => end(SAVED)); await settle();
    expect(asks).toEqual([{ project: "notes" }, { project: "notes" }]);
    expect(text()).toContain("1,204 files and their history");
    expect(said()).not.toContain("so they don’t go");
  });

  it("says what's saved after the upload isn't there yet", async () => {
    added = { ok: true, project: "notes", files: true, github: true };
    await open();
    await press(button("See what would go"));
    hub = () => ({ ...DONE, unsaved: 1204 });
    await press(button(GO));
    expect(text()).toContain("1,204 files here aren’t saved in Git, so they didn’t go.");
    await press(button("Save my files")); await press(button("Save 1,203 files, 212 MB"));
    expect(text()).not.toContain("so they didn’t go");
    expect(text()).toContain("What was saved after that isn’t there yet. It goes with your next push.");
    expect(asks).toHaveLength(2);
  });

  it("names what the push check would stop, and what is too big, in place of the button", async () => {
    hub = () => ({ ...READY, stops: [{ name: "src/keys.js", why: "has what looks like a password or key", commit: "abcdef1234", line: 3, n: 2 }, { name: "A commit’s message", why: "has what looks like a password or key", commit: "1234567890", n: 1 }], moreStops: 4 });
    await open();
    expect(rows("What stops it")).toEqual(["src/keys.js", "A commit’s message", "4 more"]);
    expect(text()).toContain("has what looks like a password or key · commit abcdef1 · line 3 · 2 places");
    expect([button(GO), field()]).toEqual([undefined, null]);
    hub = () => ({ ...READY, tooLarge: true, points: [{ name: "film.bin", size: 180e6, why: "it’s too big for GitHub", tooLarge: true, old: true }] });
    await press(button("Look again"));
    expect(text()).toContain("180 MB · it’s too big for GitHub · in an earlier commit only");
    expect([button(GO), field()]).toEqual([undefined, null]);
    hub = () => ({ ...READY, points: [{ name: ".env", size: 40, why: "its name says it holds passwords or keys" }] });
    await press(button("Look again"));
    expect(rows("Check before it goes")).toEqual([".env"]);
    expect(button(GO)).toBeTruthy();
    expect(asks.every(a => a.head === undefined)).toBe(true);
  });

  it("says when Git LFS keeps some of it, in place of the button", async () => {
    hub = () => ({ ...READY, lfs: true, points: [{ name: "film.mov", size: 84e6, why: "Git LFS keeps what’s in it", lfs: true }] });
    await open();
    expect(text()).toContain("Ringmaster can’t send those to GitHub, so it can’t put this project there.");
    expect(text()).toContain("84 MB · Git LFS keeps what’s in it");
    expect(text()).not.toContain("Check this first");
    expect([button(GO), field()]).toEqual([undefined, null]);
  });

  it("says that it's checking, and that it can take minutes", async () => {
    const wait = "With a long history this can take a few minutes.";
    let end = (_: any) => {};
    hub = () => new Promise(r => { end = r; });
    await open();
    expect(said()).toContain(wait); // the first look, which nobody pressed for
    await act(async () => end({ ...READY, tooLarge: true, points: [] })); await settle();
    expect(said()).not.toContain(wait);
    await press(button("Look again"));
    expect(said()).toContain(wait);
    await act(async () => end(READY)); await settle();
    expect(said()).not.toContain(wait);
  });

  it("says what is missing and what puts it right, with no button", async () => {
    hub = () => ({ ok: true, missing: { why: "gh isn’t signed in to GitHub on this computer.", commands: ["gh auth login"] } });
    await open();
    expect(text()).toContain("gh isn’t signed in to GitHub on this computer. Run this, then look again:");
    expect(code()).toEqual(["gh auth login"]);
    expect(button(GO)).toBeUndefined();
    hub = () => ({ ...READY, head: "", files: 0 });
    await press(button("Look again"));
    expect(text()).toContain("Nothing is saved in Git here yet");
    expect(button(GO)).toBeUndefined();
    hub = () => null;
    await press(button("Look again"));
    expect(said()).toContain("The board server isn’t answering");
  });

  it("uploads to the same repo when the upload failed, and makes a new one when that is gone", async () => {
    await open();
    await type("mine");
    hub = () => ({ ok: false, error: "sam-x/mine was made, but the upload didn’t finish", command: "gh auth refresh", made: { name: "sam-x/mine", url: "https://github.com/sam-x/mine" } });
    await press(button(GO));
    expect(said()).toContain("sam-x/mine was made, but the upload didn’t finish");
    expect(code()).toEqual(["gh auth refresh"]);
    expect(field()).toBeNull();
    hub = () => ({ ok: false, error: "sam-x/mine isn’t on GitHub any more", forget: true });
    await press(button("Try again"));
    expect(asks[2]).toMatchObject({ name: "mine", head: "h1" });
    expect(field()!.value).toBe("mine");
    hub = () => DONE;
    await press(button(GO));
    expect(said()).toContain("It’s on GitHub");
  });

  it("lets the name be changed when it's taken", async () => {
    await open();
    hub = body => (body.name === "notes" ? { ok: false, error: "sam-x already has a repo called notes", taken: true } : DONE);
    await press(button(GO));
    expect(said()).toContain("already has a repo called notes");
    expect(document.activeElement).toBe(field());
    await type("notes-2");
    expect(said()).not.toContain("already has");
    await press(button(GO));
    expect(asks[2].name).toBe("notes-2");
    expect(said()).toContain("It’s on GitHub");
  });

  it("shows how it is now when something changed, uploads that only when pressed again, and is not there for a remote", async () => {
    await open();
    hub = body => (body.head === "h2" ? { ok: true, remote: true, changed: true } : { ...READY, head: "h2", files: 13, changed: true });
    await press(button(GO));
    expect(said()).toContain("nothing was uploaded. This is how it is now.");
    expect(text()).toContain("13 files and their history");
    await press(button(GO));
    expect(text()).toContain("This project is linked to a repo now");
    await act(async () => root.unmount());
    hub = () => ({ ok: true, remote: true });
    await open();
    expect(screen().querySelector("section")).toBeNull();
    expect(button(OPEN)).toBeTruthy();
  });

  it("isn't there for a project with a remote", async () => {
    added = { ok: true, project: "notes", files: true };
    await open();
    expect(screen().querySelector("section")).toBeNull();
    expect(asks).toEqual([]);
  });
});

describe("the page's key", () => {
  it("is waited for when the one it has is out of date: the press goes again with the new one", async () => {
    history.replaceState(null, "", "/?project=notes");
    const sockets: { onmessage: ((e: { data: string }) => void) | null }[] = [], keys: (string | undefined)[] = [];
    vi.stubGlobal("WebSocket", class { readyState = 1; onopen = null; onclose = null; onmessage = null; constructor() { sockets.push(this); } close() {} send() {} });
    const board = { project: { name: "notes" }, queue: { decide: [], look: [], run: [] }, answers: {}, todo: [], next: [], ids: { queued: {} }, work: { people: [] }, questions: [] };
    vi.stubGlobal("fetch", async (at: string, init?: RequestInit) => {
      if (at !== "/api/save-files" && at !== "/api/github") return Response.json(board);
      const key = (init!.headers as Record<string, string>)["x-board-key"];
      keys.push(key);
      return key === "two" ? Response.json(at === "/api/github" ? READY : LIST) : Response.json({ ok: false, error: "Reload it and try again" }, { status: 403 });
    });
    const api = await import("../board/src/api");
    root = createRoot(el);
    await act(async () => root.render(h(() => { api.useBoard(); return null; })));
    await settle();
    const key = (k: string) => act(async () => sockets.at(-1)!.onmessage!({ data: JSON.stringify({ type: "key", key: k }) }));
    await key("one"); // and then the board restarts
    let r: any, g: any;
    const asked = Promise.all([api.saveFiles({ project: "notes" }).then(x => { r = x; }), api.putOnGitHub({ project: "notes" }).then(x => { g = x; })]);
    await settle();
    expect([keys, r, g]).toEqual([["one", "one"], undefined, undefined]);
    await key("two");
    await asked;
    expect(keys).toEqual(["one", "one", "two", "two"]);
    expect([r, g]).toMatchObject([{ ok: true, seen: "s1" }, { ok: true, account: "sam-x" }]);
  });
});
