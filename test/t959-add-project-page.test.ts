// @vitest-environment jsdom
// T959, the page's half (the server's is test/t959-add-project.test.ts): the Add a project screen, from the welcome, the
// project menu and the phone's menu.
import fs from "node:fs";
import path from "node:path";
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Repo = { folder: string; project: string | null; settings?: boolean; runsOn?: string };
let repos: Repo[], listed: () => Response, added: (folder: string) => Promise<Response>, posts: { body: any; key: string | null }[], lists: number;
let root: ReturnType<typeof createRoot>, el: HTMLElement;

const screen = () => document.querySelector<HTMLElement>(".add-project");
const rows = () => [...document.querySelectorAll<HTMLButtonElement>(".add-project-list button")];
const main = () => document.querySelector<HTMLButtonElement>(".add-project footer button")!;
const text = () => screen()?.textContent ?? "";
/** What a browser does to the pressed button once it's disabled; jsdom leaves its focus. */
const blur = () => { (document.activeElement as HTMLElement).blur(); };
const read = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "..", f), "utf8");
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise(r => setTimeout(r)); });
const press = async (b: HTMLElement) => { await act(async () => b.click()); await settle(); };
const key = (at: HTMLElement, k: string) => act(async () => { at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

async function mount(children: (m: typeof import("../board/src/add-project/AddProject")) => any = () => null) {
  const m = await import("../board/src/add-project/AddProject");
  root = createRoot(el);
  await act(async () => root.render(h("div", null, children(m), h(m.AddProject))));
  return m;
}
const open = async () => { const m = await mount(); await act(async () => m.openAddProject()); await settle(); };

beforeEach(() => {
  vi.resetModules();
  history.replaceState(null, "", "/");
  repos = [{ folder: "my-app", project: null }, { folder: "notes", project: "notes-board" }, { folder: "site", project: null }];
  posts = []; lists = 0;
  listed = () => Response.json({ ok: true, computer: "studio", where: "~/Projects", repos });
  added = async folder => Response.json({ ok: true, project: folder });
  el = document.body.appendChild(document.createElement("div"));
  el.id = "root";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("fetch", async (at: string, init?: RequestInit) => {
    if (at === "/api/repos") { lists++; return listed(); }
    if (at === "/api/add-project") {
      const body = JSON.parse(String(init!.body));
      posts.push({ body, key: new Headers(init!.headers).get("x-board-key") });
      return added(body.folder);
    }
    throw new Error("unexpected " + at);
  });
});
afterEach(async () => { await act(async () => root.unmount()); el.remove(); vi.unstubAllGlobals(); });

describe("the screen", () => {
  it("lists the repos, says which are set up, and picks none by itself", async () => {
    await open();
    expect(rows().map(r => r.querySelector(".name")!.firstChild!.textContent)).toEqual(["my-app", "notes", "site"]);
    expect(rows().map(r => /Already set up/.test(r.textContent!))).toEqual([false, true, false]);
    expect(rows()[0]!.textContent).toContain("~/Projects/my-app");
    expect(text()).toContain("studio");
    expect(main().disabled).toBe(true);
    expect(posts).toEqual([]);
  });

  it("adds the picked one once, then opens its board", async () => {
    await open();
    await press(rows()[2]!);
    expect(rows().map(r => r.getAttribute("aria-pressed"))).toEqual(["false", null, "true"]);
    expect(main().textContent).toBe("Add site");
    let done!: (r: Response) => void;
    added = () => new Promise(r => { done = r; });
    await press(main());
    expect(main().textContent).toBe("Adding site…");
    expect(main().disabled).toBe(true);
    await key(screen()!, "Escape");
    expect(screen()).not.toBeNull();
    await press(main());
    done(Response.json({ ok: true, project: "site" }));
    await settle();
    expect(posts).toEqual([{ body: { folder: "site" }, key: null }]);
    expect(screen()).toBeNull();
    expect(new URLSearchParams(location.search).get("project")).toBe("site");
  });

  it("opens the board of one that's already set up, by its project's name, and adds nothing", async () => {
    await open();
    await press(rows()[1]!);
    expect(new URLSearchParams(location.search).get("project")).toBe("notes-board");
    expect(posts).toEqual([]);
    expect(screen()).toBeNull();
  });

  it("says why an add was refused, and asks for the list again", async () => {
    await open();
    await press(rows()[0]!);
    added = async () => { blur(); return Response.json({ ok: false, error: "There’s already a project called my-app." }, { status: 409 }); };
    await press(main());
    expect(screen()!.querySelector("[role=alert]")!.textContent).toBe("There’s already a project called my-app.");
    expect(main().textContent).toBe("Add my-app");
    expect(lists).toBe(2);
    await key(document.activeElement as HTMLElement, "Escape");
    expect(screen()).toBeNull();
  });

  it("says when a Git check is missing before it opens the board, and adds nothing more", async () => {
    await open();
    await press(rows()[0]!);
    added = async () => { blur(); return Response.json({ ok: true, project: "my-app", warning: "my-app is set up, but one of its Git checks isn’t on" }); };
    await press(main());
    expect(screen()!.querySelector("[role=alert]")!.textContent).toContain("isn’t on");
    expect(document.activeElement).toBe(screen());
    expect(rows().every(r => r.disabled)).toBe(true);
    expect(main().textContent).toBe("Open my-app");
    await press(main());
    expect(posts).toHaveLength(1);
    expect(screen()).toBeNull();
    expect(new URLSearchParams(location.search).get("project")).toBe("my-app");
  });

  it("a reply that never came isn't sent again: the list then shows whether it went through", async () => {
    await open();
    await press(rows()[0]!);
    added = async () => { repos = repos.map(r => (r.folder === "my-app" ? { ...r, project: "my-app" } : r)); throw new TypeError("Failed to fetch"); };
    await press(main());
    expect(posts).toHaveLength(1);
    expect(text()).toContain("No reply from the board server");
    expect(rows()[0]!.textContent).toContain("Already set up");
    expect(main().disabled).toBe(true);
  });

  it("narrows by name, and never adds a picked one the filter hides", async () => {
    await open();
    await press(rows()[0]!);
    const input = screen()!.querySelector("input")!;
    const type = (v: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, v); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await type("SIT");
    expect(rows()).toHaveLength(1);
    expect(main().disabled).toBe(true);
    await type("zzz");
    expect(text()).toContain("No folder here has “zzz” in its name.");
  });

  it("says there are none, and how to add one kept somewhere else", async () => {
    repos = [];
    await open();
    expect(text()).toContain("There are no Git repos in ~/Projects yet.");
    expect(screen()!.querySelector("[data-command-block] code")!.textContent).toBe("ringmaster init");
    expect(screen()!.querySelector("input")).toBeNull();
  });

  it("says when the list can't be had, and tries again on a press", async () => {
    listed = () => Response.json({ ok: false, error: "This board shows one project" }, { status: 409 });
    await open();
    expect(text()).toContain("This board shows one project");
    listed = () => Response.json({ ok: true, computer: "studio", where: "~/Projects", repos });
    await press([...screen()!.querySelectorAll("button")].find(b => b.textContent === "Try again")!);
    expect(rows()).toHaveLength(3);
  });

  it("keeps what's under it out of reach, and gives focus back when it closes", async () => {
    const m = await mount(() => h("button", { id: "from" }, "from"));
    const from = document.getElementById("from")!;
    from.focus();
    await act(async () => m.openAddProject());
    await settle();
    expect(el.inert).toBe(true);
    expect(document.activeElement).toBe(screen());
    await key(screen()!, "Escape");
    expect(screen()).toBeNull();
    expect(el.inert).toBe(false);
    expect(document.activeElement).toBe(from);
  });
});

// T961: a project remembers the computer it runs on (the server's half is test/t961-home-computer.test.ts)
describe("the computer it runs on", () => {
  const button = (name: string) => [...screen()!.querySelectorAll("button")].find(b => b.textContent === name)!;
  const field = () => [...screen()!.querySelectorAll("input")].find(i => i.maxLength === 40);
  const type = (i: HTMLInputElement, v: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(i, v); i.dispatchEvent(new Event("input", { bubbles: true })); });
  const elsewhere = () => { repos = [{ folder: "ledger", project: null, settings: true, runsOn: "laptop" }, ...repos]; };

  it("a project of another computer opens a page that says so, and nothing is added by looking", async () => {
    elsewhere();
    await open();
    expect(rows()[0]!.textContent).toContain("Runs on laptop");
    expect(rows()[0]!.getAttribute("aria-pressed")).toBeNull();
    await press(rows()[0]!);
    expect(screen()!.querySelector("h1")!.textContent).toBe("ledger already runs on laptop");
    expect(text()).toContain("You’re connected to studio");
    expect(text()).toContain("a second board and a second PM");
    expect(screen()!.querySelector("[data-command-block] code")!.textContent).toBe("ringmaster phone");
    expect(document.activeElement).toBe(screen());
    await press(button("Back to the list"));
    expect(rows()).toHaveLength(4);
    expect(main().disabled).toBe(true);
    expect(posts).toEqual([]);
  });

  it("sets it up here when told to, and opens it", async () => {
    elsewhere();
    await open();
    await press(rows()[0]!);
    added = async () => Response.json({ ok: false, error: "Another project is being added. Try again in a moment" }, { status: 409 });
    await press(button("Set it up on studio anyway"));
    expect(screen()!.querySelector("[role=alert]")!.textContent).toContain("Another project is being added");
    added = async folder => Response.json({ ok: true, project: folder });
    await press(button("Set it up on studio anyway"));
    expect(posts.map(p => p.body)).toEqual([{ folder: "ledger", anyway: true }, { folder: "ledger", anyway: true }]);
    expect(screen()).toBeNull();
  });

  it("lists the commands a repo brings (T975), and adds it only on a second press, with the rest of what was asked", async () => {
    repos = [{ folder: "my-app", project: null }];
    listed = () => Response.json({ ok: true, computer: "studio", where: "~/Projects", ask: "desktop", repos });
    const theirs = (agree: string, ...runs: string[]) => async () => Response.json({ ok: false, error: "my-app’s commands have changed since you looked", agree, commands: runs.map(run => ({ when: "Every few minutes, without asking you", run })) }, { status: 400 });
    await open();
    await press(rows()[0]!);
    added = theirs("aaa", "node watch.mjs");
    await press(button("Add my-app"));
    expect(screen()!.querySelector("h1")!.textContent).toBe("my-app brings its own commands");
    expect([...screen()!.querySelectorAll(".add-project-runs code")].map(c => c.textContent)).toEqual(["node watch.mjs"]);
    expect(screen()!.querySelector("[role=alert]")).toBeNull();
    expect(document.activeElement).toBe(screen());
    // changed while it was read: the new list, saying so
    added = theirs("bbb", "node watch.mjs", "sh new.sh");
    await press(button("Add my-app with these commands"));
    expect(screen()!.querySelector("[role=alert]")!.textContent).toContain("have changed");
    expect(screen()!.querySelectorAll(".add-project-runs > li")).toHaveLength(1);
    expect(screen()!.querySelectorAll(".add-project-runs code")).toHaveLength(2);
    added = async folder => Response.json({ ok: true, project: folder });
    await press(button("Add my-app with these commands"));
    const first = { folder: "my-app", computer: "desktop" };
    expect(posts.map(p => p.body)).toEqual([first, { ...first, agree: "aaa" }, { ...first, agree: "bbb" }]);
    expect(screen()).toBeNull();
  });

  it("sends nothing more when the commands get a no", async () => {
    elsewhere();
    await open();
    await press(rows()[0]!);
    added = async () => Response.json({ ok: false, error: "x", agree: "aaa", commands: [{ when: "Before work is merged", run: "pnpm test" }] }, { status: 400 });
    await press(button("Set it up on studio anyway"));
    await press(button("Back to the list"));
    expect(rows()).toHaveLength(4);
    expect(posts.map(p => p.body)).toEqual([{ folder: "ledger", anyway: true }]);
  });

  it("asks for this computer's name with a new project, only while it has none, and says who can read it", async () => {
    repos = [{ folder: "my-app", project: null }, { folder: "old", project: null, settings: true }];
    listed = () => Response.json({ ok: true, computer: "studio", where: "~/Projects", ask: "desktop", repos });
    await open();
    expect(field()).toBeUndefined();
    await press(rows()[1]!);
    expect(field()).toBeUndefined(); // set up before: as it was
    await press(rows()[0]!);
    expect(field()!.value).toBe("desktop");
    expect(text()).toContain("Anyone with the repo can read it");
    await type(field()!, " ");
    expect(button("Add my-app").disabled).toBe(true);
    await type(field()!, "omen");
    added = async () => Response.json({ ok: false, error: "“omen” is a name on your network, and those stay out of the repo. Pick another" }, { status: 400 });
    await press(button("Add my-app"));
    expect(text()).toContain("is a name on your network");
    expect(field()!.value).toBe("omen");
    await type(field()!, "tower ");
    added = async () => Response.json({ ok: true, project: "my-app", commit: "cd ~/Projects/my-app && git commit" });
    await press(button("Add my-app"));
    expect(posts.at(-1)!.body).toEqual({ folder: "my-app", computer: "tower" });
    // the command first, then the board on a press
    expect(text()).toContain("Commit this, then push, so your other computers know:");
    expect(text()).toContain("cd ~/Projects/my-app && git commit");
    expect(screen()!.querySelector("[role=alert]")).toBeNull();
    await press(button("Open my-app"));
    expect(posts).toHaveLength(2);
    expect(new URLSearchParams(location.search).get("project")).toBe("my-app");
  });
});

it("waits longer for an add than the server's commands may take", () => {
  const page = Number(/ADD_TIMEOUT_MS = ([\d_]+)/.exec(read("board/src/api.ts"))![1]!.replaceAll("_", ""));
  const each = Number(/timeout: ([\d_]+)/.exec(read("core/setup/projects.mjs"))![1]!.replaceAll("_", ""));
  expect(page).toBeGreaterThan(5 * each);
});

it("the foot is over levain's button icons, which are on layer 10", () => {
  const css = read("board/src/add-project/add-project.css");
  expect(Number(/\.add-project footer \{[^}]*z-index: (\d+)/.exec(css)![1])).toBeGreaterThan(10);
});

describe("the ways in", () => {
  it("the project menu has it under the projects, with one project too, and the arrow keys reach it", async () => {
    const { Switcher } = await import("../board/src/ly1/Switcher");
    await mount(m => h(Switcher, { current: "one", projects: [{ name: "one" }] as any, onAdd: m.openAddProject }));
    await press(el.querySelector<HTMLButtonElement>(".switcher-button")!);
    const add = el.querySelector<HTMLButtonElement>("[data-add-project]")!;
    expect(add.textContent).toBe("Add a project");
    expect(add.closest("[role=listbox]")).toBeNull();
    expect(el.querySelectorAll("[role=listbox] [role=option]")).toHaveLength(1);
    await key(document.activeElement as HTMLElement, "ArrowDown");
    expect(document.activeElement).toBe(add);
    await press(add);
    expect(screen()).not.toBeNull();
  });

  it("a sample board's menu doesn't have it", async () => {
    const { Switcher } = await import("../board/src/ly1/Switcher");
    await mount(() => h(Switcher, { current: "one", projects: [{ name: "one" }, { name: "two" }] as any }));
    await press(el.querySelector<HTMLButtonElement>(".switcher-button")!);
    expect(el.querySelectorAll("[role=option]")).toHaveLength(2);
    expect(el.querySelector("[data-add-project]")).toBeNull();
  });
});
