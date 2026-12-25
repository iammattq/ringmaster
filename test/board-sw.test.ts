// @vitest-environment jsdom
// T173: the board's service worker (board/public/sw.js) answers a page load that can't reach the board with its own page,
// never a white screen; everything else goes to the network untouched, and nothing is stored. T958: the page names the
// likely cause where the worker can tell it, and lists the likely ones where it can't. The worker runs in a vm with a
// stand-in `self`, its page in jsdom with its own script running.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Wordmark } from "../board/src/ly1/Wordmark";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";

const SRC = fs.readFileSync(path.resolve(__dirname, "../board/public/sw.js"), "utf8");
const REMOTE = "https://laptop.example-tail.ts.net/", LOCAL = "http://localhost:4777/";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
type Fetch = (r?: unknown, init?: { signal: AbortSignal }) => Promise<Response>;
const refused = () => Promise.reject(new TypeError("Failed to fetch"));
/** A computer that never answers: only giving up on the request ends it. */
const never = (_?: unknown, init?: { signal: AbortSignal }) => new Promise<Response>((_, no) => { init!.signal.addEventListener("abort", () => no(new Error("aborted"))); });
const says = (status: number) => () => Promise.resolve(new Response("", { status }));

/** Loads sw.js with `fetch` as given; returns what its fetch handler answers for a request (null: not handled). */
function worker(fetchImpl: Fetch, userAgent = IPHONE) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const caches = { open: () => { throw new Error("the worker must not cache"); } };
  const self = { addEventListener: (t: string, f: (e: unknown) => void) => { handlers[t] = f; }, skipWaiting: () => {}, clients: { claim: () => Promise.resolve() }, navigator: { userAgent } };
  vm.runInNewContext(SRC, { self, fetch: fetchImpl, Response, caches, URL, AbortController, setTimeout: (...a: Parameters<typeof setTimeout>) => setTimeout(...a), clearTimeout: (t: never) => clearTimeout(t) });
  return async (request: { mode: string; url?: string; method?: string }) => {
    let answer: Promise<Response> | null = null;
    handlers.fetch!({ request: { url: REMOTE, method: "GET", ...request }, respondWith: (p: Promise<Response>) => { answer = p; } });
    return answer ? await (answer as Promise<Response>) : null;
  };
}
const load = async (fetchImpl: Fetch, url = REMOTE, ua?: string) => (await worker(fetchImpl, ua)({ mode: "navigate", url }))!;

/** The page open in a browser: `online`, and what its own probe gets, can change. */
async function open(r: Response, url = REMOTE, net: { online: boolean; probe: Fetch } = { online: true, probe: never }) {
  const errors: unknown[] = [];
  const dom = new JSDOM(await r.text(), {
    url, runScripts: "dangerously",
    beforeParse(w) {
      Object.defineProperty(w.navigator, "onLine", { get: () => net.online });
      Object.assign(w, { fetch: (r: unknown, init: { signal: AbortSignal }) => net.probe(r, init), setTimeout: (...a: Parameters<typeof setTimeout>) => setTimeout(...a), setInterval: (...a: Parameters<typeof setInterval>) => setInterval(...a) });
      w.addEventListener("error", e => errors.push(e.error));
    },
  });
  const shown = () => [...dom.window.document.querySelectorAll<HTMLElement>("[data-cause]")].filter(s => !s.hidden);
  return {
    dom, errors, retry: dom.window.document.getElementById("retry") as HTMLButtonElement,
    cause: () => { expect(shown()).toHaveLength(1); return shown()[0]!.dataset.cause; },
    text: () => shown()[0]!.textContent!.replace(/\s+/g, " "),
    listed: () => [...shown()[0]!.querySelectorAll("li h2")].map(h => h.textContent),
    commands: () => [...shown()[0]!.querySelectorAll("code")].map(c => c.textContent),
  };
}
const DOCTOR = "ringmaster setup --doctor", INSTALL = "curl -fsSL https://raw.githubusercontent.com/iammattq/ringmaster/main/install.sh | bash";

afterEach(() => { vi.useRealTimers(); });

describe("the service worker's offline page", () => {
  it("a page load that can't get through gets the offline page with Retry", async () => {
    const r = await load(refused);
    expect(r.status).toBe(503);
    expect(r.headers.get("content-type")).toMatch(/^text\/html/);
    const p = await open(r);
    expect(p.retry.textContent).toBe("Retry");
    p.retry.click();
    expect([p.retry.disabled, p.retry.textContent]).toEqual([true, "Trying…"]);
  });

  it("the proxy's gateway errors: the computer is on, the board has stopped, with the command that starts it", async () => {
    for (const status of [502, 503, 504]) {
      const p = await open(await load(says(status)));
      expect(p.cause()).toBe("stopped");
      expect(p.text()).toContain("Ringmaster has stopped on laptop");
      expect(p.commands()).toEqual([DOCTOR, INSTALL]);
    }
  });

  it("a preview's gateway error is the previews server's, not the board's", async () => {
    const url = `${REMOTE}preview/t1/`, p = await open(await load(says(502), url), url);
    expect(p.text()).toContain("The previews have stopped on laptop");
    expect(p.text()).not.toContain("Its board isn’t");
  });

  it("any other error at the board's address isn't the board; elsewhere (a preview that's gone) it goes through", async () => {
    for (const status of [404, 421, 500]) expect((await open(await load(says(status)))).cause()).toBe("elsewhere");
    expect((await load(says(404), `${REMOTE}preview/gone/`)).status).toBe(404);
  });

  it("no network on this device: says so, whether the load failed or hung", async () => {
    const p = await open(await load(refused), REMOTE, { online: false, probe: refused });
    expect(p.cause()).toBe("offline");
    expect(p.text()).toContain("This phone is offline");
  });

  it("refused at once with a network: can't be told, so the causes in order, Tailscale here first", async () => {
    const p = await open(await load(refused));
    expect(p.cause()).toBe("failed");
    expect(p.listed()).toEqual(["Tailscale is off on this phone", "laptop is asleep, turned off or offline", "The address has changed"]);
    expect(p.commands()).toEqual(["tailscale serve status"]);
  });

  it("no answer in 10 seconds: can't be told, so the causes in order, asleep first", async () => {
    vi.useFakeTimers();
    let r: Response | undefined;
    void load(never).then(x => { r = x; });
    await vi.advanceTimersByTimeAsync(9900);
    expect(r).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    const p = await open(r!);
    expect(p.cause()).toBe("silent");
    expect(p.listed()).toEqual(["laptop is asleep, turned off or offline", "Tailscale is off on this phone", "This phone’s connection is weak"]);
  });

  it("on the computer itself neither sleep nor Tailscale nor the network is a cause: Ringmaster isn't running", async () => {
    for (const url of [LOCAL, "http://127.0.0.1:4777/"]) {
      const p = await open(await load(refused, url, "Mozilla/5.0 (X11; Linux x86_64)"), url, { online: false, probe: refused });
      expect(p.cause()).toBe("here");
      expect(p.text()).not.toMatch(/Tailscale|asleep/);
      expect(p.commands()).toEqual([DOCTOR, INSTALL]);
    }
  });

  it("on the computer itself: no answer, or another program's, isn't called stopped", async () => {
    vi.useFakeTimers();
    let r: Response | undefined;
    void load(never, LOCAL).then(x => { r = x; });
    await vi.advanceTimersByTimeAsync(10_100);
    const silent = await open(r!, LOCAL);
    expect(silent.cause()).toBe("here-silent");
    expect(silent.commands()).toEqual([DOCTOR]);
    for (const status of [404, 502]) {
      const other = await open(await load(says(status), LOCAL), LOCAL);
      expect(other.cause()).toBe("here-elsewhere");
      expect(other.commands()).toEqual(["ringmaster doctor"]);
    }
  });

  it("only the board's page and previews get the limit: anything else keeps the marks of the site it came from", async () => {
    const asked: unknown[][] = [];
    const go = worker((...a) => { asked.push(a); return Promise.resolve(new Response("")); });
    const last = async (url: string, method = "GET") => { await go({ mode: "navigate", url, method }); return asked.at(-1)!; };
    for (const url of [REMOTE, `${REMOTE}?p=x`, `${REMOTE}preview/t1/`]) expect(await last(url)).toHaveLength(2);
    for (const url of [`${REMOTE}api/study?name=x`, `${REMOTE}previews`]) expect(await last(url)).toHaveLength(1);
    expect(await last(REMOTE, "POST")).toHaveLength(1);
  });

  it("asks again at the board's page, never at an /api/ address", async () => {
    vi.useFakeTimers();
    for (const [at, asks] of [["api/study?name=x", "/"], ["preview/t1/?a=1", "/preview/t1/?a=1"]]) {
      const url = REMOTE + at, asked: unknown[] = [];
      await open(await load(refused, url), url, { online: true, probe: r => { asked.push(r); return refused(); } });
      await vi.advanceTimersByTimeAsync(5000);
      expect(asked).toEqual([asks]);
    }
  });

  it("keeps asking: the cause follows what it sees, and the board answering loads it", async () => {
    vi.useFakeTimers();
    const net = { online: true, probe: refused as Fetch };
    const p = await open(await load(refused), REMOTE, net);
    net.probe = never; // Tailscale on now, the computer asleep
    await vi.advanceTimersByTimeAsync(15_100); // asked at 5 s, given up on at 15 s, and asked again
    expect(p.cause()).toBe("silent");
    net.probe = says(502); // awake, the board not up yet: seen once the request under way is given up on
    await vi.advanceTimersByTimeAsync(15_000);
    expect(p.cause()).toBe("stopped");
    expect(p.retry.disabled).toBe(false);
    net.probe = says(200);
    await vi.advanceTimersByTimeAsync(5000);
    expect(p.retry.disabled).toBe(true); // it's loading the board
    expect(p.errors).toEqual([]);
  });

  it("is in the mode the board was left in, with the board's word mark", async () => {
    const html = await (await load(refused)).text();
    for (const [theme, dark] of [[null, true], ["dark", true], ["light", false]] as const) {
      const dom = new JSDOM(html, { url: REMOTE, runScripts: "dangerously", beforeParse(w) { if (theme) w.localStorage.setItem("theme", theme); } });
      expect(dom.window.document.documentElement.classList.contains("dark")).toBe(dark);
      dom.window.close();
    }
    expect(html).toContain(renderToStaticMarkup(createElement(Wordmark)).match(/ d="([^"]+)"/)![1]);
  });

  it("a page load that answers goes through as it came", async () => {
    const page = new Response("<!doctype html><div id=root></div>", { status: 200 });
    expect(await load(() => Promise.resolve(page))).toBe(page);
  });

  it("the board's data, its socket's page and its assets aren't touched: the worker doesn't answer them", async () => {
    const go = worker(() => { throw new Error("not asked"); });
    for (const mode of ["cors", "same-origin", "no-cors"]) expect(await go({ mode })).toBeNull();
  });

  it("stores nothing", () => {
    expect(SRC).not.toMatch(/caches\.|cache\.put|indexedDB|localStorage\.set/);
  });
});
