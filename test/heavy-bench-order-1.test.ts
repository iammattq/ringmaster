// `ringmaster heavy` (core/heavy.mjs): round 1 of 5 of the bench-order test, in its own file and fake home so the five
// rounds run side by side (T335 split heavy.test.ts's 31 s test; the round is test/helpers/heavy-slots.ts's).
import { describe, it } from "vitest";
import { benchOrderRound, slotLocks } from "./helpers/heavy-slots";

describe("the PC's slot locks, run in bash under a fake home", () => {
  const s = slotLocks();

  it("a bench queued behind a bench runs before a suite queued after it, every time (round 1 of 5)", { timeout: 90_000 }, () => benchOrderRound(s, 0));
});
