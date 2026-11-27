// The mark beside the switcher (T76): its state and name from the other projects; none with one project.
import { describe, expect, it } from "vitest";
import { othersOf } from "../board/src/others";

const p = (name: string, x: { waiting?: number; blocked?: number; working?: boolean } = {}) => ({ name, root: "/" + name, ...x });

describe("the other projects' mark", () => {
  it("hides with only one project", () => {
    expect(othersOf([p("ringmaster", { working: true })], "ringmaster")).toBeNull();
  });
  it("is idle when nothing happens in the others, whatever the shown project does", () => {
    expect(othersOf([p("ringmaster", { working: true, waiting: 2 }), p("levain"), p("sample-game")], "ringmaster"))
      .toEqual({ state: "idle", label: "Other projects: nothing happening" });
  });
  it("is working when a member works in another project", () => {
    expect(othersOf([p("ringmaster"), p("levain", { working: true }), p("sample-game")], "ringmaster"))
      .toEqual({ state: "working", label: "Other projects: levain is working" });
  });
  it("is waiting when another project has something for the designer: waiting wins over working", () => {
    expect(othersOf([p("ringmaster"), p("levain", { working: true }), p("sample-game", { waiting: 1 })], "ringmaster"))
      .toEqual({ state: "waiting", label: "Other projects: levain is working; sample-game has 1 waiting for you" });
  });
  it("counts blocked as waiting, and names both", () => {
    expect(othersOf([p("ringmaster"), p("levain", { working: true, waiting: 1, blocked: 2 })], "ringmaster"))
      .toEqual({ state: "waiting", label: "Other projects: levain is working and has 1 waiting for you, 2 blocked" });
    expect(othersOf([p("ringmaster"), p("levain", { blocked: 1 })], "ringmaster")!.state).toBe("waiting");
  });
  it("leaves out the shown project's own waiting and work", () => {
    expect(othersOf([p("levain", { waiting: 3, working: true }), p("ringmaster")], "ringmaster"))
      .toEqual({ state: "waiting", label: "Other projects: levain is working and has 3 waiting for you" });
    expect(othersOf([p("levain", { waiting: 3, working: true }), p("ringmaster")], "levain")!.state).toBe("idle");
  });
});
