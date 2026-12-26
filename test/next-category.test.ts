// T213: every queued card gets one category for the metrics. `next add --category`, `next category <id> <name>`,
// `next category --new <name> "<meaning>"` (the data folder's categories.json), take's refusal of a card with none
// (and the category carried to taken.json), and the Stop guard's reminder.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { CORE, PM, data, env, guard, read, write } from "./helpers/harness";
import { CATEGORIES, UNCATEGORISED, addCategory, categoryNamed, guessCategory, readCategories } from "../core/categories.mjs";

const next = (...a: string[]) => {
  const r = spawnSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
const held = { reason: "after T1", at: "t" };

describe("the categories (T213)", () => {
  it("start as feature, fix, polish, harness and research, each with its meaning", () => {
    expect(CATEGORIES.map(c => c.name)).toEqual(["feature", "fix", "polish", "harness", "research"]);
    expect(CATEGORIES.every(c => c.meaning.length > 0)).toBe(true);
    expect(readCategories(data(""))).toEqual(CATEGORIES);
  });

  it("a new one is kept in the data folder's categories.json; a bad or known name is refused", () => {
    addCategory(data(""), "docs", "writing for people, no code");
    expect(read(data("categories.json"))).toEqual([expect.objectContaining({ name: "docs", meaning: "writing for people, no code" })]);
    expect(readCategories(data("")).map(c => c.name)).toEqual(["feature", "fix", "polish", "harness", "research", "docs"]);
    expect(() => addCategory(data(""), "docs", "again")).toThrow(/already/);
    expect(() => addCategory(data(""), "Fix", "x")).toThrow(/already/);
    expect(() => addCategory(data(""), "two words", "x")).toThrow(/a category is/);
    expect(() => addCategory(data(""), UNCATEGORISED, "x")).toThrow(/a category is/);
    expect(() => addCategory(data(""), "perf", " ")).toThrow(/meaning/);
  });

  it("categoryNamed matches a known name whatever its case, else null", () => {
    const list = readCategories(data(""));
    expect(categoryNamed(list, "Polish")).toBe("polish");
    expect(categoryNamed(list, "bogus")).toBeNull();
    expect(categoryNamed(list, undefined)).toBeNull();
  });
});

describe("the board's guess (T465)", () => {
  it("guessCategory reads the card's words: research, harness, fix, polish, else feature", () => {
    expect(guessCategory("Study: three rims")).toBe("research");
    expect(guessCategory("compare the two layouts")).toBe("research");
    expect(guessCategory("the doorbell rings twice")).toBe("harness");
    expect(guessCategory("the menu crashes on open")).toBe("fix");
    expect(guessCategory("login isn't working")).toBe("fix");
    expect(guessCategory("tighten the spacing on the card")).toBe("polish");
    expect(guessCategory("a dark mode")).toBe("feature");
    expect(guessCategory("")).toBe("feature");
  });

  it("next category replaces the board's guess and drops its mark; the list names a guess", () => {
    write(data("next.json"), [{ at: "t", text: "a", id: "T1", category: "fix", categoryBy: "board" }]);
    expect(next().out).toContain("[fix, the board's guess]");
    const r = next("category", "T1", "polish");
    expect(r.code, r.err).toBe(0);
    expect(read(data("next.json"))[0]).toEqual({ at: "t", text: "a", id: "T1", category: "polish" });
    expect(next().out).toContain("[polish] a");
  });
});

describe("ringmaster next and the category (T213)", () => {
  it("add --category queues the card with it; an unknown one is refused, naming the list", () => {
    let r = next("add", "the rim glows", "--category", "polish");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("[polish]");
    expect(read(data("next.json"))[0]).toMatchObject({ text: "the rim glows", category: "polish" });
    r = next("add", "x", "--category", "bogus");
    expect(r.code).toBe(2);
    expect(r.err).toContain("feature, fix, polish, harness, research");
    expect(read(data("next.json")).length).toBe(1);
    r = next("add", "y", "--category");
    expect(r.code).toBe(2);
    // no category yet: queued all the same, and said
    r = next("add", "no kind yet");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("ringmaster next category");
  });

  it("category <id> <name> sets it on a queued card, or on a taken one; the list shows it", () => {
    write(data("next.json"), [{ at: "t", text: "a", id: "T1" }, { at: "t", text: "b", id: "T2" }]);
    write(data("taken.json"), [{ id: "T9", text: "c", at: "t", category: "feature" }]);
    expect(next("category", "T2", "Fix").code).toBe(0);
    expect(read(data("next.json"))[1].category).toBe("fix");
    expect(next("category", "1", "harness").code).toBe(0);
    expect(read(data("next.json"))[0].category).toBe("harness");
    expect(next().out).toContain("2. T2 [fix] b");
    // a taken card's too (the board changes it on In progress as well)
    expect(next("category", "T9", "research").code).toBe(0);
    expect(read(data("taken.json"))[0].category).toBe("research");
    // a card taken under a sentence is found by its real code (T581, T583)
    write(data("taken.json"), [{ id: "Sliders snap to the grid", was: "T40", text: "c", at: "t", category: "feature" }]);
    expect(next("category", "T40", "polish").code).toBe(0);
    expect(read(data("taken.json"))[0].category).toBe("polish");
    // an unknown name or card changes nothing
    expect(next("category", "T2", "bogus").code).toBe(2);
    expect(next("category", "T77", "fix").code).toBe(2);
    expect(read(data("next.json"))[1].category).toBe("fix");
  });

  it("category alone lists them; --new adds one and the next card can take it", () => {
    let r = next("category");
    expect(r.out).toContain("feature: new behaviour");
    r = next("category", "--new", "docs", "writing for people, no code");
    expect(r.code, r.err).toBe(0);
    expect(next("category").out).toContain("docs: writing for people, no code");
    expect(next("add", "a guide", "--category", "docs").code).toBe(0);
    expect(next("category", "--new", "docs", "again").code).toBe(2);
    expect(next("category", "--new", "perf").code).toBe(2);
  });

  it("take refuses a card with no category, naming the command; with one, taken.json carries it", () => {
    write(data("next.json"), [{ at: "t", text: "a", id: "T5" }, { at: "t", text: "b", id: "T6", category: "fix" }]);
    write(data("tasks/T6-x.md"), "# T6: x\n");
    let r = next("take", "T5");
    expect(r.code).toBe(1);
    expect(r.err).toContain("T5 has no category");
    expect(r.err).toContain("ringmaster next category T5 <feature|fix|polish|harness|research>");
    expect(read(data("next.json")).length).toBe(2);
    r = next("take", "T6");
    expect(r.code, r.err).toBe(0);
    expect(read(data("taken.json"))[0]).toMatchObject({ id: "T6", category: "fix" });
  });

  it("take keeps the + conversation a card came from (T506): its question, and study when set; none when it had none", () => {
    write(data("next.json"), [{ at: "t", text: "a", id: "T7", category: "research", question: "Q12", study: "s1" }, { at: "t", text: "b", id: "T8", category: "fix" }]);
    for (const id of ["T7", "T8"]) write(data(`tasks/${id}-x.md`), `# ${id}: x\n`);
    expect(next("take", "T7").code).toBe(0);
    expect(next("take", "T8").code).toBe(0);
    const [t7, t8] = read(data("taken.json"));
    expect(t7).toMatchObject({ id: "T7", question: "Q12", study: "s1" });
    expect(t8).not.toHaveProperty("question");
    expect(t8).not.toHaveProperty("study");
  });
});

describe("the Stop guard's reminder (T213)", () => {
  it("names each queued card with no category and the command; none when every card has one", () => {
    write(data("next.json"), [{ at: "t", text: "a", id: "T5", hold: held }, { at: "t", text: "b", id: "T6", hold: held, category: "fix" }]);
    const g = guard({});
    expect(g).toContain("1 queued card has no category: T5");
    expect(g).toContain("ringmaster next category <id> <feature|fix|polish|harness|research>");
    write(data("next.json"), [{ at: "t", text: "b", id: "T6", hold: held, category: "fix" }]);
    expect(guard({})).not.toContain("no category");
  });
});
