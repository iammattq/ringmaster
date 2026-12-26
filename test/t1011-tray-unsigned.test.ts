// T1011: in the trial a press whose touch was cancelled goes without one when it is made again. From the tray it still
// passes the tray's checks first: the same project, exactly the lines shown, and the questions read again.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withTouch } from "../board/src/passkey";
import type { BoardAction, Sign } from "../core/types";

let a: BoardAction, n = 0; // each test its own press: a missed touch is remembered by the press
const asks = (trial = true) => ({ status: 428, reply: { sign: { payload: "{}", challenge: "", rpId: "", allow: [], trial } as Sign } });
const run = async (guard: { sign: (s: Sign) => string; touched: () => Promise<string> }, trial = true) => {
  const send = vi.fn(async (_: object) => ({ status: 200, reply: {} as unknown }));
  return { got: await withTouch(a, asks(trial), send, guard), send };
};
const fine = { sign: () => "", touched: async () => "" };
let get: ReturnType<typeof vi.fn>;
beforeEach(() => { a = { kind: "answers", answers: [{ id: `D${++n}`, text: "Merge" }] } as unknown as BoardAction; get = vi.fn(async () => { throw new Error("cancelled"); }); vi.stubGlobal("PublicKeyCredential", class {}); vi.stubGlobal("navigator", { credentials: { get } }); });
afterEach(() => { vi.unstubAllGlobals(); });

it("goes without a touch the second time, once the checks pass", async () => {
  expect((await run(fine)).got).toMatchObject({ error: expect.stringContaining("Press it again") });
  const { got, send } = await run(fine);
  expect(got).toMatchObject({ r: { status: 200 } });
  expect(send).toHaveBeenCalledExactlyOnceWith({ ...a, unsigned: "cancelled" });
  expect(get).toHaveBeenCalledTimes(1);
});
it.each([["what would be approved isn't what the tray shows", { ...fine, sign: () => "not shown" }, "not shown"], ["a question changed", { ...fine, touched: async () => "changed" }, "changed"]])("sends nothing when %s", async (_, guard, error) => {
  await run(fine);
  const { got, send } = await run(guard);
  expect(got).toEqual({ error });
  expect(send).not.toHaveBeenCalled();
});
it("asks for the touch again once signatures are required", async () => {
  await run(fine, false);
  const { send } = await run(fine, false);
  expect(send).not.toHaveBeenCalled();
  expect(get).toHaveBeenCalledTimes(2);
});
