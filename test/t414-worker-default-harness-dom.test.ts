// @vitest-environment jsdom
// T414: UI tests for PoolRow Default harness option and AddMenu New task inheriting the worker default.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AddMenu, defaultTaskPick, pickTag, type TaskPick } from "../board/src/ly1/AddMenu";
import { PoolRow } from "../board/src/ly1/PoolSettings";
import type { Harnesses, PmConfig, PmVitals, WorkerHarness } from "../core/types";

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
  it("matches the worker harness without inheriting PM model or effort", () => {
    expect(defaultTaskPick()).toEqual({ agent: "claude" });
    expect(defaultTaskPick(null, { harness: "codex" })).toEqual({ agent: "claude" });
    expect(defaultTaskPick(null, { harness: "claude", model: "fable", effort: "high" })).toEqual({ agent: "claude" });
    expect(defaultTaskPick(null, { harness: "agy", model: "gemini-4-carbon", effort: "high" })).toEqual({ agent: "agy" });
    expect(defaultTaskPick(null, { harness: "agy" }, "claude")).toEqual({ agent: "claude" });
    expect(defaultTaskPick(null, { harness: "claude" }, "codex")).toEqual({ agent: "codex" });
    expect(pickTag({ agent: "claude" })).toBe("Claude");
  });
});

describe("PoolRow Default harness option (T414)", () => {
  it("renders Match PM / Claude / Gemini / Codex, disables unavailable harnesses, and saves on click", async () => {
    const saved: WorkerHarness[] = [];
    await act(async () => {
      root.render(createElement(PoolRow, {
        narrow: true,
        pool: 4,
        onSave: () => {},
        workerHarness: "pm",
        onSaveHarness: h => saved.push(h),
        harnesses: { claude: true, agy: false, codex: false },
        pmHarness: "claude",
      }));
    });
    await press(host.querySelector<HTMLButtonElement>('[data-pool-row]')!);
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
      root.render(createElement(PoolRow, {
        narrow: true,
        pool: 4, onSave: () => {}, workerHarness: "codex", onSaveHarness: h => saved.push(h),
        harnesses: { claude: true, agy: true, codex: true }, pmHarness: "claude",
      }));
    });
    await press(host.querySelector<HTMLButtonElement>('[data-pool-row]')!);
    const codexBtn = host.querySelector<HTMLButtonElement>('[data-worker-harness="codex"]')!;
    expect(codexBtn.getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("New workers use Codex unless a card picks another.");
    await press(host.querySelector<HTMLButtonElement>('[data-worker-harness="agy"]')!);
    expect(saved).toEqual(["agy"]);
  });
});

describe("AddMenu Task tab defaults to project worker (T414)", () => {
  async function openNewTask(pm?: PmVitals | null, pmConfig?: PmConfig, workerHarness: WorkerHarness = "pm", harnesses?: Harnesses) {
    const sent: { text: string; pick?: TaskPick }[] = [];
    const send = async (text: string, _images: string[], pick?: TaskPick) => {
      sent.push({ text, pick });
      return true;
    };
    const noop = async () => true;
    await act(async () => {
      root.render(createElement(AddMenu, { project: "t414-proj", addTask: send, ask: noop, pm, pmConfig, workerHarness, harnesses }));
    });
    await press(host.querySelector<HTMLButtonElement>("[data-fab-trigger]")!);
    await frame();
    // the + window's Task tab (T482)
    await press([...host.querySelectorAll<HTMLButtonElement>("[data-add-tabs] [role=radio]")].find(b => b.textContent === "Task")!);
    return sent;
  }

  it("sends Claude with Sonnet under an Opus PM and Codex worker default", async () => {
    const sent = await openNewTask(null, { harness: "claude", model: "opus" }, "codex");
    await press(host.querySelector<HTMLButtonElement>("[data-task-pick-trigger]")!);
    await press(document.querySelector<HTMLButtonElement>('[data-pick-model="sonnet"]')!);
    await type(host.querySelector<HTMLTextAreaElement>("#add-task-text")!, "Use Sonnet");
    await press(host.querySelector<HTMLButtonElement>('[data-add-form="task"] button[aria-label="Queue"]')!);
    expect(sent).toEqual([{ text: "Use Sonnet", pick: { agent: "claude", model: "sonnet" } }]);
  });

  it("shows Codex and lets a changed draft return to inheritance", async () => {
    const sent = await openNewTask(null, { harness: "claude", model: "opus" }, "codex");
    const trigger = host.querySelector<HTMLButtonElement>("[data-task-pick-trigger]")!;
    expect(trigger.textContent).toBe("Codex · Default");
    await press(trigger);
    const inherit = document.querySelector<HTMLButtonElement>("[data-pick-inherit]")!;
    expect(inherit.className).toContain("bg-[var(--color-state-active)]");
    await press(document.querySelector<HTMLButtonElement>('[data-pick-model="sonnet"]')!);
    expect(inherit.className).not.toContain("bg-[var(--color-state-active)]");
    await press(inherit);
    expect(trigger.textContent).toBe("Codex · Default");
    await type(host.querySelector<HTMLTextAreaElement>("#add-task-text")!, "Inherit");
    await press(host.querySelector<HTMLButtonElement>('[data-add-form="task"] button[aria-label="Queue"]')!);
    expect(sent).toEqual([{ text: "Inherit", pick: undefined }]);
  });

  it("explains a missing worker and offers another", async () => {
    const sent = await openNewTask(null, undefined, "codex", { claude: true, agy: true, codex: false });
    expect(host.textContent).toContain("Install codex or choose another worker");
    await press(host.querySelector<HTMLButtonElement>("[data-task-pick-trigger]")!);
    expect(document.querySelector<HTMLButtonElement>('[data-pick-model="gpt-6.3-astra"]')!.disabled).toBe(true);
    await press(document.querySelector<HTMLButtonElement>('[data-pick-model="opus"]')!);
    await type(host.querySelector<HTMLTextAreaElement>("#add-task-text")!, "Available");
    await press(host.querySelector<HTMLButtonElement>('[data-add-form="task"] button[aria-label="Queue"]')!);
    expect(sent[0].pick).toEqual({ agent: "claude", model: "opus" });
  });

  it("defaults to Gemini when PM is Gemini and leaves the worker inherited", async () => {
    const sent = await openNewTask(
      { state: "idle", since: 1, harness: "agy", model: "gemini-4-neon", tokens: null, cost: null },
      { harness: "agy", model: "gemini-4-neon", effort: "high" },
    );
    const pickBtn = host.querySelector<HTMLButtonElement>("[data-task-pick-trigger]")!;
    expect(pickBtn.textContent).toBe("Gemini · Default");

    await type(host.querySelector<HTMLTextAreaElement>("#add-task-text")!, "Build widget");
    const queueBtn = host.querySelector<HTMLButtonElement>('[data-add-form="task"] button[aria-label="Queue"]')!;
    await press(queueBtn);

    expect(sent).toEqual([{ text: "Build widget", pick: undefined }]);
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
    expect(pickBtn.textContent).toBe("Claude");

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
