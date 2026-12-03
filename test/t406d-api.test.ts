// T406 step 4: api.ts asks /api/past once a page load (per project), however many letters are typed; a failed ask is
// asked again next time.
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe("pastCards (api.ts)", () => {
  it("one fetch of /api/past for many asks, each given the same cards", async () => {
    const past = [{ code: "T1", title: "x", outcome: "merged", at: null }];
    const fetch = vi.fn(async () => ({ json: async () => ({ past }) }));
    vi.stubGlobal("fetch", fetch);
    const { pastCards } = await import("../board/src/api");
    const asks = await Promise.all([pastCards(), pastCards(), pastCards()]);
    expect(await pastCards()).toEqual(past);
    expect(asks).toEqual([past, past, past]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((fetch.mock.calls[0] as unknown[])[0]).toBe("/api/past");
  });
  it("a failed ask is asked again", async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ json: async () => ({ past: [] }) });
    vi.stubGlobal("fetch", fetch);
    const { pastCards } = await import("../board/src/api");
    await expect(pastCards()).rejects.toThrow("offline");
    expect(await pastCards()).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
