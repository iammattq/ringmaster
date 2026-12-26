// @vitest-environment jsdom
// T955, the page's half (the server's is test/t955-no-projects.test.ts): with no projects the page shows the welcome and
// asks again until the first one is there; whatever else has no board says why, as it did before.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const board = (name: string, version = "v1") => ({ project: { name }, version, at: new Date().toISOString(), queue: { decide: [], look: [], run: [] }, answers: {}, todo: [], next: [], ids: { queued: {} }, work: { people: [] }, questions: [] });
const refused = () => Response.json({ ok: false, error: "no such project" }, { status: 404 });

let up: boolean, helloUp: boolean, broken: boolean, late: string[] | null, projects: string[], version: string, helloRoute: boolean, asked: string[], sockets: string[];
let root: ReturnType<typeof createRoot> | null, el: HTMLElement, b: any;
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const text = () => el.textContent ?? "";

/** The page's startup path as main.tsx has it, the board itself stood in for by its project's name. */
async function open(address = "/") {
  history.replaceState(null, "", address);
  const api = await import("../board/src/api");
  const { Welcome } = await import("../board/src/welcome/Welcome");
  const App = () => {
    b = api.useBoard();
    return b.state ? h("i", null, "board of " + b.state.project.name) : b.hello ? h(Welcome, { hello: b.hello, lost: !!b.error, unopened: b.unopened }) : null;
  };
  root = createRoot(el);
  await act(async () => root!.render(h(App)));
  await tick(0);
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  up = true; helloUp = true; broken = false; late = null; projects = []; version = "v1"; helloRoute = true; asked = []; sockets = [];
  el = document.body.appendChild(document.createElement("div"));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("WebSocket", class { readyState = 0; onopen: (() => void) | null = null; constructor(url: string) { sockets.push(url); setTimeout(() => { this.readyState = 1; this.onopen?.(); }); } close() {} });
  vi.stubGlobal("fetch", async (at: string) => {
    asked.push(at);
    if (!up) throw new TypeError("Failed to fetch");
    const url = new URL(at, "http://x"), want = url.searchParams.get("project") ?? projects[0];
    if (url.pathname === "/api/hello" && !helloUp) throw new TypeError("Failed to fetch");
    if (url.pathname === "/api/hello") return helloRoute ? Response.json({ version, release: "v0.61.0", computer: "studio", projects: projects.map(name => ({ name, pmRunning: false })) }) : refused();
    // a board that can't be built: the server's plain-text 400
    if (broken && want) return new Response("bad request", { status: 400 });
    const reply = want && projects.includes(want) ? Response.json(board(want, version)) : refused();
    // the first project lands right after this reply
    if (late) { projects = late; late = null; }
    return reply;
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  el.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("no projects", () => {
  it("shows the welcome with the next step, and no error", async () => {
    await open();
    expect(el.querySelector("h1")!.textContent).toBe("Ringmaster is ready for a project");
    expect(text()).toContain("Connected to studio");
    expect(text()).toContain("Ringmaster v0.61.0");
    expect([...el.querySelectorAll("button")].map(x => x.textContent)).toEqual(["Add a project"]);
    expect([...el.querySelectorAll("li[data-mark]")].map(x => x.getAttribute("data-mark"))).toEqual(["done", "todo", "todo", "todo"]);
    expect(b.error).toBeNull();
    expect(sockets).toEqual([]);
  });

  it("opens the board by itself once the first project is there", async () => {
    await open();
    await tick(20_000);
    expect(text()).toContain("Ringmaster is ready");
    projects = ["one"];
    await tick(5000);
    expect(text()).toBe("board of one");
    expect(b.hello).toBeNull();
    expect(sockets).toHaveLength(1);
  });

  it("opens it too when the address names a project that isn't there, and nothing else of that project's", async () => {
    await open("/?project=gone&open=D-T1&idea=Q1&tab=knowledge&doc=a&rule=b&mode=light");
    expect(text()).toContain("Ringmaster is ready");
    projects = ["one"];
    await tick(6000);
    expect(text()).toBe("board of one");
    expect(location.search).toBe("?mode=light");
  });

  it("says when the server stops answering, and takes it back when it does", async () => {
    await open();
    up = false;
    await tick(6000);
    expect(text()).toContain("studio isn’t answering");
    expect(text()).not.toContain("Connected to studio");
    up = true;
    await tick(6000);
    expect(text()).toContain("Connected to studio");
  });

  it("knows the version the page runs when a newer server brings its first board, so the page reloads", async () => {
    await open();
    expect(b.loaded).toBe("v1");
    version = "v2"; projects = ["one"];
    await tick(6000);
    expect({ loaded: b.loaded, state: b.state.version }).toEqual({ loaded: "v1", state: "v2" });
    expect(sockets[0]).toContain("v=v1");
  });
});

describe("no projects, and something goes wrong", () => {
  it("asks again when the check doesn't answer, and then shows the welcome", async () => {
    helloUp = false;
    await open();
    expect({ hello: b.hello, error: b.error }).toEqual({ hello: null, error: "no such project" });
    helloUp = true;
    await tick(6000);
    expect(text()).toContain("Connected to studio");
    expect(b.error).toBeNull();
  });

  it.each([["the bare address", "/"], ["the project's own address", "/?project=one"]])("opens the board when the first project lands between the two requests, at %s", async (_, address) => {
    late = ["one"];
    await open(address);
    expect({ state: b.state, error: b.error }).toEqual({ state: null, error: null });
    await tick(6000);
    expect(text()).toBe("board of one");
  });

  it("the first project landing between the two requests is no trouble at the welcome", async () => {
    await open();
    late = ["one"];
    for (let i = 0; i < 60 && !b.state; i++) {
      expect(text()).toContain("Connected to studio");
      expect(b.unopened).toBeNull();
      await tick(100);
    }
    expect(text()).toBe("board of one");
  });

  it("says the new project's board won't open, not that the server is gone, and opens it once it can", async () => {
    await open();
    projects = ["one"]; broken = true;
    await tick(6000);
    expect(text()).toContain("Connected to studio");
    expect(text()).toContain("The project’s board won’t open yet");
    expect(text()).toContain("The board server's reply wasn't a board. Trying again");
    expect(text()).not.toContain("isn’t answering");
    expect(el.querySelector("h1")!.textContent).toBe("Your project’s board isn’t open yet");
    expect(el.querySelector("button")).toBeNull();
    expect(text()).not.toContain("no projects yet");
    // the server gone too: said, and the project is still there (T959)
    up = false;
    await tick(6000);
    expect(text()).toContain("studio isn’t answering");
    expect(text()).not.toContain("Connected to studio");
    expect(text()).toContain("The project’s board won’t open yet");
    expect(text()).not.toContain("wasn't a board");
    expect(el.querySelector("h1")!.textContent).toBe("Your project’s board isn’t open yet");
    expect(text()).not.toContain("no projects yet");
    expect(el.querySelector("button")).toBeNull();
    up = true; broken = false;
    await tick(6000);
    expect(text()).toBe("board of one");
  });
});

describe("as before", () => {
  it("a project's board that can't be built, on a fresh page, is said and asked again", async () => {
    projects = ["one"]; broken = true;
    await open();
    expect(b.hello).toBeNull();
    expect(b.error).toMatch(/JSON/);
    expect(asked).toEqual(["/api/state"]);
    broken = false;
    await tick(6000);
    expect(text()).toBe("board of one");
  });

  it("a board with projects opens without asking what the server is", async () => {
    projects = ["one", "two"];
    await open("/?project=two");
    expect(text()).toBe("board of two");
    expect(asked).toEqual(["/api/state?project=two"]);
    expect(b.loaded).toBe("v1");
  });

  it("a project the server doesn't know, beside ones it does, is said and not asked again", async () => {
    projects = ["one"];
    await open("/?project=nope");
    const n = asked.length;
    await tick(20_000);
    expect({ state: b.state, hello: b.hello, error: b.error }).toEqual({ state: null, hello: null, error: "no such project" });
    expect(asked).toHaveLength(n);
    expect(location.search).toBe("?project=nope");
  });

  it("a server from before the check says what it said", async () => {
    helloRoute = false;
    await open();
    expect({ hello: b.hello, error: b.error }).toEqual({ hello: null, error: "no such project" });
  });
});
