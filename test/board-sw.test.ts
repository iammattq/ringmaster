// T173: the board's service worker (board/public/sw.js) answers a page load that can't reach the board with its own
// small "Can't reach the board" page, never a white screen; everything else goes to the network untouched, and nothing
// is stored. Run in a vm with a stand-in `self`.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const SRC = fs.readFileSync(path.resolve(__dirname, "../board/public/sw.js"), "utf8");

/** Loads sw.js with `fetch` as given; returns what its fetch handler answers for a request (null: not handled). */
function worker(fetchImpl: (r: unknown) => Promise<Response>) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const caches = { open: () => { throw new Error("the worker must not cache"); } };
  const self = { addEventListener: (t: string, f: (e: unknown) => void) => { handlers[t] = f; }, skipWaiting: () => {}, clients: { claim: () => Promise.resolve() } };
  vm.runInNewContext(SRC, { self, fetch: fetchImpl, Response, caches, URL });
  return async (request: { mode: string; url?: string }) => {
    let answer: Promise<Response> | null = null;
    handlers.fetch!({ request, respondWith: (p: Promise<Response>) => { answer = p; } });
    return answer ? await answer : null;
  };
}

describe("the service worker's offline page", () => {
  it("a page load with no network gets the offline page with Retry", async () => {
    const r = (await worker(() => Promise.reject(new TypeError("Failed to fetch")))({ mode: "navigate" }))!;
    expect(r.status).toBe(503);
    expect(r.headers.get("content-type")).toMatch(/^text\/html/);
    const html = await r.text();
    expect(html).toContain("Can't reach the board");
    expect(html).toContain(">Retry</button>");
    expect(html).toContain("addEventListener('online'");
  });

  it("the proxy's gateway errors (the board server down behind tailscale serve) get it too", async () => {
    for (const status of [502, 503, 504]) {
      const r = (await worker(() => Promise.resolve(new Response("Bad Gateway", { status })))({ mode: "navigate" }))!;
      expect(await r.text()).toContain("Can't reach the board");
    }
  });

  it("a page load that answers goes through as it came", async () => {
    const page = new Response("<!doctype html><div id=root></div>", { status: 200 });
    const r = await worker(() => Promise.resolve(page))({ mode: "navigate" });
    expect(r).toBe(page);
  });

  it("the board's data, its socket's page and its assets aren't touched: the worker doesn't answer them", async () => {
    const go = worker(() => { throw new Error("not asked"); });
    for (const mode of ["cors", "same-origin", "no-cors"]) expect(await go({ mode })).toBeNull();
  });

  it("stores nothing", () => {
    expect(SRC).not.toMatch(/caches\.|cache\.put|indexedDB/);
  });
});
