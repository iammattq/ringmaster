// @vitest-environment jsdom
// T1011: the page's own reload onto a new version waits while approvals wait in a tray, which lives only in the page:
// another project's too, which the page doesn't show.
import { expect, it } from "vitest";
import { entryOf, tray } from "../board/src/stack/tray";
import { busy } from "../board/src/update";
import type { Sign } from "../core/types";

it("counts a filled tray as unsent work, whichever project's it is, and an empty one as none", () => {
  expect(busy().unsent).toBe(false);
  const sign = { payload: JSON.stringify({ project: "/p", items: [{ id: "D1", words: "Merge" }] }) } as Sign;
  tray.add("other", entryOf([{ id: "D1", text: "Merge" }], sign));
  expect(document.querySelector("[data-tray]")).toBeNull();
  expect(busy().unsent).toBe(true);
  tray.take("other", "D1");
  expect(busy().unsent).toBe(false);
});
