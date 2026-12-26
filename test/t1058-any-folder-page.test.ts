// @vitest-environment jsdom
// T1058, the page's half (the server's is test/t1058-any-folder.test.ts): folders that aren't in Git yet, the folder it looks
// in, a new project, and the page that says what is left to do.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let list: any, places: Record<string, any>, added: (body: any) => Promise<Response>, posts: any[], kept: (at: string) => any;
let root: ReturnType<typeof createRoot>, el: HTMLElement;
const screen = () => document.querySelector<HTMLElement>(".add-project");
const text = () => screen()?.textContent ?? "";
const title = () => screen()!.querySelector("h1")!.textContent;
const button = (name: string) => [...screen()!.querySelectorAll("button")].find(b => b.textContent === name)!;
const row = (name: string) => [...screen()!.querySelectorAll<HTMLButtonElement>(".add-project-list button")].find(b => b.querySelector(".name")!.firstChild!.textContent === name)!;
const field = (label: string) => [...screen()!.querySelectorAll("label")].find(l => l.textContent!.startsWith(label))?.htmlFor;
const input = (label: string) => document.getElementById(field(label) ?? "") as HTMLInputElement | null;
const codes = () => [...screen()!.querySelectorAll("[data-command-block] code")].map(c => c.textContent);
const alert = () => screen()!.querySelector("[role=alert]")?.textContent;
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise(r => setTimeout(r)); });
const press = async (b: HTMLElement) => { await act(async () => b.click()); await settle(); };
const type = (label: string, v: string) => act(async () => { const i = input(label)!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(i, v); i.dispatchEvent(new Event("input", { bubbles: true })); });
const escape = async () => { await act(async () => { (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(); };
async function open() {
  const m = await import("../board/src/add-project/AddProject");
  root = createRoot(el);
  await act(async () => root.render(h(m.AddProject)));
  await act(async () => m.openAddProject());
  await settle();
}

beforeEach(() => {
  vi.resetModules();
  history.replaceState(null, "", "/");
  list = { ok: true, computer: "studio", where: "~/Projects", repos: [{ folder: "my-app", project: null }], folders: [{ folder: "field-notes" }, { folder: "pottery", leads: "~/Work/pottery" }] };
  places = {
    "": { ok: true, where: "~/Projects", up: "~", folders: [{ folder: "field-notes" }, { folder: "my-app", git: true }] },
    "~": { ok: true, where: "~", up: null, folders: [{ folder: "Projects" }, { folder: "Work" }, { folder: "far", leads: "/srv/far" }] },
    "~/Work": { ok: true, where: "~/Work", up: "~", folders: [] }, "/srv/far": { ok: true, where: "/srv/far", up: null, folders: [] },
  };
  posts = [];
  added = async body => Response.json({ ok: true, project: body.folder });
  kept = at => { if (!places[at]) return { ok: false, error: `There’s no folder at ${at}` }; list = { ...list, where: at, repos: [], folders: [] }; return { ok: true, where: at }; };
  el = document.body.appendChild(document.createElement("div"));
  el.id = "root";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("fetch", async (at: string, init?: RequestInit) => {
    const url = new URL(at, "http://x"), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.pathname === "/api/repos") return list ? Response.json(list) : Response.json({ ok: false, error: "no list" }, { status: 500 });
    if (body) posts.push([url.pathname, body]);
    if (url.pathname === "/api/add-project") return added(body);
    if (url.pathname === "/api/folders") { const to = url.searchParams.get("at") ?? "", r = await (body ? kept(body.at) : places[to]) ?? { ok: false, error: `There’s no folder at ${to}` }; return Response.json(r, { status: r.ok ? 200 : 400 }); }
    throw new Error("unexpected " + at);
  });
});
afterEach(async () => { await act(async () => root.unmount()); el.remove(); vi.unstubAllGlobals(); });

describe("a folder that isn't in Git yet", () => {
  it("is in the same list, under its own heading, and says before the press what will be done", async () => {
    await open();
    expect([...screen()!.querySelectorAll(".add-project-list")].map(l => l.getAttribute("aria-label"))).toEqual(["Git repos", "Not in Git yet"]);
    expect(screen()!.querySelector("h2")!.textContent).toBe("Not in Git yet");
    expect(row("pottery").textContent).toContain("~/Work/pottery");
    await press(row("my-app"));
    expect(text()).not.toContain("will start Git");
    await press(row("field-notes"));
    expect(row("field-notes").getAttribute("aria-pressed")).toBe("true");
    expect(row("my-app").getAttribute("aria-pressed")).toBe("false");
    expect(text()).toContain("field-notes isn’t in Git yet. Ringmaster will start Git in it, and commit only its own settings.");
    expect(text()).toContain("Your own files stay as they are.");
    expect(text()).not.toContain("Adds a .ringmaster folder"); // one note, not two
    expect(posts).toEqual([]);
  });

  it("is added, then says how to commit its files, leaving passwords out first", async () => {
    await open();
    await press(row("field-notes"));
    added = async () => Response.json({ ok: true, project: "field-notes", files: "cd ~/Projects/field-notes && git add ." });
    await press(button("Add field-notes"));
    expect(posts).toEqual([["/api/add-project", { in: "~/Projects", folder: "field-notes", start: true }]]);
    expect(title()).toBe("field-notes is set up");
    expect(text()).toMatch(/can’t see your files until they’re committed\. Leave out passwords and keys first/);
    expect(codes()).toEqual(["cd ~/Projects/field-notes && git add ."]);
    expect(document.activeElement).toBe(screen());
    await press(button("Open field-notes"));
    expect(new URLSearchParams(location.search).get("project")).toBe("field-notes");
  });

  it("behind a link is added where it really is", async () => {
    await open();
    await press(row("pottery"));
    await press(button("Add pottery"));
    expect(posts).toEqual([["/api/add-project", { in: "~/Work", folder: "pottery", start: true }]]);
  });

  it("asks for what Git doesn't know, for these and not for a repo", async () => {
    list.who = ["name", "email"];
    await open();
    await press(row("my-app"));
    expect(input("Your name")).toBeNull();
    await press(row("field-notes"));
    expect(button("Add field-notes").disabled).toBe(true);
    // under the picked row, not over the list in the foot
    expect(row("field-notes").closest("li")!.contains(input("Your name"))).toBe(true);
    expect([...screen()!.querySelectorAll("footer input")]).toEqual([]);
    await type("Your name", " Sam ");
    expect(button("Add field-notes").disabled).toBe(true);
    await type("Your email", "sam@example.com");
    await press(button("Add field-notes"));
    expect(posts[0][1]).toEqual({ in: "~/Projects", folder: "field-notes", start: true, who: { name: "Sam", email: "sam@example.com" } });
  });

  it("asks for this computer's name with them, on a first run, and for that alone for a repo", async () => {
    Object.assign(list, { who: ["name", "email"], ask: "desktop" });
    await open();
    await press(row("my-app"));
    expect(row("my-app").closest("li")!.querySelectorAll("input")).toHaveLength(1);
    await type("This computer’s name", "studio");
    await press(row("field-notes"));
    expect(row("my-app").closest("li")!.querySelectorAll("input")).toHaveLength(0);
    expect(row("field-notes").closest("li")!.querySelectorAll("input")).toHaveLength(3);
    await type("Your name", "Sam"); await type("Your email", "sam@example.com");
    await press(button("Add field-notes"));
    expect(posts[0][1]).toEqual({ in: "~/Projects", folder: "field-notes", start: true, who: { name: "Sam", email: "sam@example.com" }, computer: "studio" });
  });

  it("whose settings name another computer is asked about first, and still gets Git started", async () => {
    list.folders = [{ folder: "ledger", settings: true, runsOn: "laptop" }];
    await open();
    await press(row("ledger"));
    expect(title()).toBe("ledger already runs on laptop");
    await press(button("Set it up on studio anyway"));
    expect(posts[0][1]).toEqual({ in: "~/Projects", folder: "ledger", start: true, anyway: true });
  });
});

describe("the folder it looks in", () => {
  it("is changed by going up and into others, and kept only on Look here", async () => {
    await open();
    expect(text()).toContain("Looking in ~/Projects");
    await press(button("Change"));
    expect(title()).toBe("Where to look");
    expect(row("my-app")).toBeUndefined(); // a repo: nothing to look in
    expect(text()).toContain("my-appGit repo");
    await press(row("Up to ~"));
    expect(row("Up to ~")).toBeUndefined();
    await press(row("far"));
    expect(input("Folder")!.value).toBe("/srv/far");
    expect(text()).toContain("No folders in /srv/far yet.");
    await type("Folder", "~/Work");
    await press(button("Open"));
    expect(row("Up to ~")).toBeDefined();
    expect(posts).toEqual([]);
    await press(button("Look here"));
    expect(posts).toEqual([["/api/folders", { at: "~/Work" }]]);
    expect(title()).toBe("Add a project");
    expect(text()).toContain("Looking in ~/Work");
    expect(text()).toContain("There’s nothing to add in ~/Work yet.");
  });

  it("stays as it was on a path that won't do, on Back and on Escape, which go to the list", async () => {
    await open();
    await press(button("Change"));
    await type("Folder", "~/Nope");
    await press(button("Open"));
    expect(alert()).toBe("There’s no folder at ~/Nope");
    await press(button("Look here"));
    expect(alert()).toBe("There’s no folder at ~/Nope");
    expect(title()).toBe("Where to look");
    await press(button("Back"));
    expect(text()).toContain("Looking in ~/Projects");
    await press(button("Change"));
    await escape();
    expect(title()).toBe("Add a project");
    await escape();
    expect(screen()).toBeNull();
  });

  it("is the one shown when the page is left while the board saves it", async () => {
    await open();
    await press(button("Change"));
    await press(row("Up to ~"));
    let saved!: () => void;
    const keep = kept;
    kept = at => new Promise(r => { saved = () => r(keep(at)); });
    await press(button("Look here"));
    // focus may be on a button that is off now: the screen itself hears the key
    await act(async () => screen()!.focus());
    await escape();
    expect(text()).toContain("Looking in ~/Projects");
    saved();
    await settle();
    expect(title()).toBe("Add a project");
    expect(text()).toContain("Looking in ~");
    expect(text()).not.toContain("Looking in ~/Projects");
  });

  it("isn't kept while another is on its way: the box still has the last one", async () => {
    await open();
    await press(button("Change"));
    let come!: () => void;
    const home = places["~"];
    places["~"] = new Promise(r => { come = () => r(home); });
    await press(row("Up to ~"));
    expect(button("Look here").disabled).toBe(true);
    come();
    await settle();
    expect(button("Look here").disabled).toBe(false);
  });

  it("where Git can't start says so, and makes nothing new", async () => {
    list = { ...list, stuck: "Git can’t be started in a folder here: it’s inside another Git repo, ~", folders: [], repos: [] };
    await open();
    expect(text()).toContain("it’s inside another Git repo, ~.");
    expect(text()).not.toContain("nothing to add");
    expect(button("New project").disabled).toBe(true);
    expect(button("Change").disabled).toBe(false);
  });

  it("is the last one asked for, though an older answer comes later", async () => {
    await open();
    const answers: (() => void)[] = [], real = fetch;
    vi.stubGlobal("fetch", (at: string, init?: RequestInit) => {
      if (at !== "/api/repos") return real(at, init);
      const now = Response.json(list);
      return new Promise(r => answers.push(() => r(now)));
    });
    added = async () => Response.json({ ok: false, error: "no" }, { status: 400 });
    await press(row("my-app"));
    await press(button("Add my-app")); // refused, so the list is read again
    await press(button("Change"));
    await press(row("Up to ~"));
    await press(button("Look here"));
    expect(answers).toHaveLength(2);
    answers[1](); await settle();
    expect(text()).toContain("Looking in ~");
    answers[0](); await settle();
    expect(text()).not.toContain("Looking in ~/Projects");
  });

  it("that has gone says so, with Change still there", async () => {
    list = { ...list, where: "~/Gone", problem: "There’s no folder at ~/Gone", repos: [], folders: [] };
    await open();
    expect(alert()).toBe("There’s no folder at ~/Gone");
    expect(button("New project").disabled).toBe(true);
    expect(button("Change").disabled).toBe(false);
  });
});

describe("a new project", () => {
  it("is made from a name, in the folder looked in, and opens", async () => {
    list.ask = "desktop";
    await open();
    await press(button("New project"));
    expect(document.activeElement).toBe(input("Name"));
    expect(button("Make a project").disabled).toBe(true);
    await type("Name", " Pottery shop ");
    await press(button("Change"));
    expect(title()).toBe("Where it goes");
    await press(row("Up to ~"));
    await press(row("Work"));
    await press(button("Put it here"));
    expect(title()).toBe("New project");
    expect(text()).toContain("Goes in ~/Work");
    await press(button("Make Pottery-shop"));
    expect(posts.at(-1)).toEqual(["/api/add-project", { in: "~/Work", folder: "Pottery-shop", make: true, computer: "desktop" }]);
    expect(screen()).toBeNull();
    expect(new URLSearchParams(location.search).get("project")).toBe("Pottery-shop");
  });

  it("isn't made while the folder it goes in can't be told", async () => {
    await open();
    await press(button("New project"));
    await type("Name", "shop");
    await press(button("Change"));
    await press(row("Up to ~"));
    const before = list;
    kept = at => { list = null; return { ok: true, where: at }; };
    await press(button("Put it here"));
    expect(title()).toBe("New project");
    expect(alert()).toContain("no list");
    expect(button("Make shop").disabled).toBe(true);
    list = { ...before, where: "~" };
    await press(button("Try again"));
    expect(text()).toContain("Goes in ~");
    await press(button("Make shop"));
    expect(posts.at(-1)).toEqual(["/api/add-project", { in: "~", folder: "shop", make: true }]);
  });

  it("keeps the name when it's refused; Escape goes back to the list, not while it's being made", async () => {
    list = { ...list, missing: true, repos: [], folders: [] };
    await open();
    expect(text()).toContain("There’s no ~/Projects folder yet. A new project makes it.");
    await press(button("New project"));
    await type("Name", "my-app");
    let done!: (r: Response) => void;
    added = () => new Promise(r => { done = r; });
    await press(button("Make my-app"));
    expect(button("Making my-app…").disabled).toBe(true);
    await escape();
    expect(title()).toBe("New project");
    done(Response.json({ ok: false, error: "There’s already something called my-app in ~/Projects. Pick another name" }, { status: 400 }));
    await settle();
    expect(alert()).toContain("already something called my-app");
    expect(input("Name")!.value).toBe("my-app");
    expect(posts).toHaveLength(1);
    await escape();
    expect(title()).toBe("Add a project");
    expect(screen()).not.toBeNull();
  });

  it("whose settings couldn't be committed gets the command", async () => {
    await open();
    await press(button("New project"));
    await type("Name", "shop");
    added = async () => Response.json({ ok: true, project: "shop", commit: "cd ~/Projects/shop && git commit" });
    await press(button("Make shop"));
    expect(text()).toContain("Ringmaster’s own settings couldn’t be committed for you");
    expect(codes()).toEqual(["cd ~/Projects/shop && git commit"]);
  });
});

describe("a folder that can't be added (T1068)", () => {
  const lists = () => [...screen()!.querySelectorAll(".add-project-list")].map(l => l.getAttribute("aria-label"));
  const cant = () => [...screen()!.querySelectorAll(".add-project-list.cant li")].map(l => l.textContent);
  beforeEach(() => { list.cant = [{ folder: "field-notes-old", why: "It’s another copy of a repo you have elsewhere" }, { folder: "My-Field", why: "You can’t write in it" }, { folder: "zinc", why: "It can’t be read" }]; });

  it("is found by name after the ones that can, with why, and can't be pressed", async () => {
    await open();
    expect(lists()).toEqual(["Git repos", "Not in Git yet"]);
    expect(text()).not.toMatch(/zinc|Can’t be added/);
    await type("Find a folder", "   ");
    expect(cant()).toEqual([]);
    await type("Find a folder", " FIELD ");
    expect(lists()).toEqual(["Not in Git yet", "Can’t be added"]);
    expect(cant()).toEqual(["field-notes-oldIt’s another copy of a repo you have elsewhere", "My-FieldYou can’t write in it"]);
    expect(screen()!.querySelector(".add-project-list.cant :is(button, a, [tabindex])")).toBeNull();
    await press(row("field-notes"));
    expect(button("Add field-notes").disabled).toBe(false);
    await type("Find a folder", "zinc");
    expect(lists()).toEqual(["Can’t be added"]);
    expect(button("Add a project").disabled).toBe(true);
    await type("Find a folder", "nowhere");
    expect(lists()).toEqual([]);
    expect(text()).toContain("No folder here has “nowhere” in its name.");
    await type("Find a folder", "");
    expect(lists()).toEqual(["Git repos", "Not in Git yet"]);
  });

  it("is found where none can be, whose page says so until then", async () => {
    list = { ...list, repos: [], folders: [] };
    await open();
    expect(text()).toContain("There’s nothing to add in ~/Projects yet.");
    expect(text()).not.toContain("zinc");
    await type("Find a folder", "zi");
    expect(cant()).toEqual(["zincIt can’t be read"]);
    expect(text()).not.toContain("nothing to add");
    await type("Find a folder", "zip");
    expect(text()).toContain("No folder here has “zip” in its name.");
  });
});
