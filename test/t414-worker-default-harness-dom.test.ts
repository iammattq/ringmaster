// @vitest-environment jsdom
// T414: UI tests for PoolSettings/PoolInline Default harness option and AddMenu New task defaulting to PM's model.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AddMenu, defaultTaskPick, pickTag, type TaskPick } from "../board/src/ly1/AddMenu";
import { PoolInline } from "../board/src/ly1/PoolSettings";
import type { PmConfig, PmVitals, WorkerHarness } from "../core/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement, root: Root;

const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); };
const type = async (el: HTMLTextAreaElement, text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const frame = () => act(async () => {
  await new Promise(r => requestAnimationFrame(() => r(null)));
  await new Promise(r => requestAnimationFrame(() => r(null)));
});

beforeEach(() => {
  localStorage.clear();
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  delete (Element.prototype as unknown as { getAnimations?: unknown }).getAnimations;
});

describe("defaultTaskPick (T414)", () => {
  it("derives Gemini model and effort from pm/pmConfig, Claude model/effort from pmConfig, and falls back to {} for Claude default or Codex", () => {
    expect(defaultTaskPick(null, undefined)).toEqual({});
    expect(defaultTaskPick({ state: "idle", since: 1, harness: "claude", tokens: null, cost: null }, { harness: "claude" })).toEqual({});
    expect(defaultTaskPick({ state: "idle", since: 1, harness: "codex", model: "gpt-5", tokens: null, cost: null }, { harness: "codex" })).toEqual({});
    expect(defaultTaskPick({ state: "idle", since: 1, harness: "claude", tokens: null, cost: null }, { harness: "claude", model: "opus", effort: "high" })).toEqual({ model: "opus", effort: "high" });
    expect(defaultTaskPick({ state: "idle", since: 1, harness: "agy", model: "gemini-4-neon-high", tokens: null, cost: null }, { harness: "agy" })).toEqual({ agent: "agy", model: "gemini-4-neon", effort: "high" });
    expect(defaultTaskPick(null, { harness: "agy", model: "gemini-4-carbon", effort: "high" })).toEqual({ agent: "agy", model: "gemini-4-carbon", effort: "high" });
    expect(defaultTaskPick(null, { harness: "agy", model: "gemini-4-neon", effort: "xhigh" })).toEqual({ agent: "agy", model: "gemini-4-neon", effort: "xhigh" });
    // never Fable by default (T590): a Fable PM's Task starts at Claude · Default, Fable only from the picker
    expect(defaultTaskPick({ state: "idle", since: 1, harness: "claude", model: "claude-fable-5-2", tokens: null, cost: null }, { harness: "claude" })).toEqual({});
    expect(defaultTaskPick(null, { harness: "claude", model: "fable", effort: "high" })).toEqual({ effort: "high" });
    expect(pickTag({ agent: "claude" })).toBe("Claude");
  });
});

describe("PoolInline Default harness option (T414)", () => {
  it("renders Match PM / Claude / Gemini / Codex, disables unavailable harnesses, and saves on click", async () => {
    const saved: WorkerHarness[] = [];
    await act(async () => {
      root.render(createElement(PoolInline, {
        pool: 4,
        onSave: () => {},
        workerHarness: "pm",
        onSaveHarness: h => saved.push(h),
        harnesses: { claude: true, agy: false, codex: false },
        pmHarness: "claude",
      }));
    });
    const pmBtn = host.querySelector<HTMLButtonElement>('[data-worker-harness="pm"]')!;
    const claudeBtn = host.querySelector<HTMLButtonElement>('[data-worker-harness="claude"]')!;
    const agyBtn = host.querySelector<HTMLButtonElement>('[data-worker-harness="agy"]')!;
    expect(pmBtn.getAttribute("aria-pressed")).toBe("true");
    expect(claudeBtn.disabled).toBe(false);
    expect(agyBtn.disabled).toBe(true);
    const codexBtn = host.querySelector<HTMLButtonElement>('[data-worker-harness="codex"]')!;
    expect(codexBtn.textContent).toContain("Codex");
    expect(codexBtn.disabled).toBe(true);

    await press(claudeBtn);
    expect(saved).toEqual(["claude"]);
  });

  it("T645: Codex, when installed, saves as the default harness and says so", async () => {
    const saved: WorkerHarness[] = [];
    await act(async () => {
      root.render(createElement(PoolInline, {
        pool: 4, onSave: () => {}, workerHarness: "codex", onSaveHarness: h => saved.push(h),
        harnesses: { claude: true, agy: true, codex: true }, pmHarness: "claude",
      }));
    });
    const codexBtn = host.querySelector<HTMLButtonElement>('[data-worker-harness="codex"]')!;
    expect(codexBtn.getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("New workers use Codex unless a card picks another.");
    await press(host.querySelector<HTMLButtonElement>('[data-worker-harness="agy"]')!);
    expect(saved).toEqual(["agy"]);
  });
});

describe("AddMenu Task tab defaults to PM model (T414)", () => {
  async function openNewTask(pm?: PmVitals | null, pmConfig?: PmConfig) {
    const sent: { text: string; pick?: TaskPick }[] = [];
    const send = async (text: string, _images: string[], pick?: TaskPick) => {
      sent.push({ text, pick });
      return true;
    };
    const noop = async () => true;
    await act(async () => {
      root.render(createElement(AddMenu, { project: "t414-proj", addTask: send, ask: noop, pm, pmConfig }));
    });
    await press(host.querySelector<HTMLButtonElement>("[data-fab-trigger]")!);
    await frame();
    // the + window's Task tab (T482)
    await press([...host.querySelectorAll<HTMLButtonElement>("[data-add-tabs] [role=radio]")].find(b => b.textContent === "Task")!);
    return sent;
  }

  it("defaults to Gemini when PM is Gemini and submits that default unchanged", async () => {
    const sent = await openNewTask(
      { state: "idle", since: 1, harness: "agy", model: "gemini-4-neon", tokens: null, cost: null },
      { harness: "agy", model: "gemini-4-neon", effort: "high" },
    );
    const pickBtn = host.querySelector<HTMLButtonElement>("[data-task-pick-trigger]")!;
    expect(pickBtn.textContent).toBe("Gemini · High");

    await type(host.querySelector<HTMLTextAreaElement>("#add-task-text")!, "Build widget");
    const queueBtn = host.querySelector<HTMLButtonElement>('[data-add-form="task"] button[aria-label="Queue"]')!;
    await press(queueBtn);

    expect(sent).toEqual([{ text: "Build widget", pick: { agent: "agy", model: "gemini-4-neon", effort: "high" } }]);
  });

  it("explicitly switching to Claude while PM is Gemini sends agent: claude", async () => {
    const sent = await openNewTask(
      { state: "idle", since: 1, harness: "agy", model: "gemini-4-neon", tokens: null, cost: null },
      { harness: "agy", model: "gemini-4-neon", effort: "medium" },
    );
    const pickBtn = host.querySelector<HTMLButtonElement>("[data-task-pick-trigger]")!;
    await press(pickBtn);
    const claudeDef = document.querySelector<HTMLButtonElement>('[data-pick-model="default"]')!;
    await press(claudeDef);
    expect(pickBtn.textContent).toBe("Claude · Default");

    await type(host.querySelector<HTMLTextAreaElement>("#add-task-text")!, "Run on Claude");
    const queueBtn = host.querySelector<HTMLButtonElement>('[data-add-form="task"] button[aria-label="Queue"]')!;
    await press(queueBtn);

    expect(sent).toEqual([{ text: "Run on Claude", pick: { agent: "claude" } }]);
  });

  it("falls back to Claude · Default when PM is Codex and submits no pick", async () => {
    const sent = await openNewTask(
      { state: "idle", since: 1, harness: "codex", model: "gpt-5", tokens: null, cost: null },
      { harness: "codex" },
    );
    const pickBtn = host.querySelector<HTMLButtonElement>("[data-task-pick-trigger]")!;
    expect(pickBtn.textContent).toBe("Claude · Default");

    await type(host.querySelector<HTMLTextAreaElement>("#add-task-text")!, "Codex fallback task");
    const queueBtn = host.querySelector<HTMLButtonElement>('[data-add-form="task"] button[aria-label="Queue"]')!;
    await press(queueBtn);

    expect(sent).toEqual([{ text: "Codex fallback task", pick: undefined }]);
  });
});
