// T93: on the phone every board dialog is a bottom sheet that fits the screen; desktop keeps its dialog. The sheets are
// levain's (v0.6.0): StatusCardDialog and StatusCardDialogStack turn into sheets below md themselves, and the PM's restart
// confirmation, levain's ConfirmationModal on desktop, is levain's BottomSheet on the phone. Checked in a browser at 390,
// 402 and 1440 on the PC (board/e2e/t93-check.mjs); this guards the pin, the wiring and that the board has no sheet of
// its own.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

const read = (p: string) => fs.readFileSync(new URL("../board/src/" + p, import.meta.url), "utf8");
const pkg = JSON.parse(fs.readFileSync(new URL("../board/package.json", import.meta.url), "utf8"));
const css = read("ly1/board.css");
const restart = read("ly1/RestartPm.tsx");
const files = (dir: string): string[] => fs.readdirSync(new URL("../board/src/" + dir, import.meta.url), { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? files(dir + e.name + "/") : /\.tsx?$/.test(e.name) ? [dir + e.name] : []));

describe("bottom sheets on the phone (T93)", () => {
  it("levain is pinned to v0.19.0 db64811 (T863; v0.17.0 06342f2 before, T742; v0.16.1 2d4064b before, T326; main 0cd33c7 before, v0.15.0 with Modal size='6xl', T299; c890b58 before, T259 round 4; 2496473 before that; 1ec381b at T259, 82296fe at T201, 16d72b0 at T175), whose dialogs are sheets below md", () => {
    for (const dep of ["@levain/tokens", "@levain/ui-react"]) expect(pkg.dependencies[dep]).toContain("#db648114fb8e6800df4d551d7d963105e54a05b6&");
  });
  it("the board draws no sheet of its own: only levain's", () => {
    for (const f of files("")) expect(read(f), f).not.toMatch(/SheetPanel|SheetScrim|data-sheet-handle/);
  });
  it("the restart confirmation is levain's BottomSheet on the phone, ConfirmationModal elsewhere", () => {
    const confirm = restart.slice(restart.indexOf("export function RestartConfirm"), restart.indexOf("function Tip("));
    expect(confirm).toMatch(/const phone = useIsPhone\(\);[\s\S]*if \(phone\) return <RestartSheet/);
    expect(confirm).toContain("<ConfirmationModal");
    // T172: Restart PM's words or Restart anyway's
    expect(confirm).toMatch(/<BottomSheet open=\{open\} onClose=\{onClose\} title=\{words\.title\}>/);
  });
  it("inside levain's sheet the same promises hold: below --rm-top, actions above --rm-bottom, only the body scrolls", () => {
    expect(css).toContain(".rmb [data-sheet] { max-height: calc(100dvh - var(--rm-top, env(safe-area-inset-top, 0px)) - 2rem - var(--rm-keyboard-top, 0px)); }");
    expect(css).toMatch(/\.rmb \[data-sheet-body\] \{ padding-bottom: calc\(var\(--rm-bottom/);
    expect(css).toContain(".rmb [data-sheet-body] > *, .rmb [data-sheet-body] > [data-dialog-step] > * { flex-shrink: 0; }");
    expect(css).toMatch(/\.rmb \[data-sheet-body\] > \[data-dialog-step\] > \[data-dialog-scroll\] \{\s*flex-shrink: 1;[^}]*overflow-y: auto/);
  });
  it("the board's every-dialog-fits rules (T87, T91) leave the layer and panel rules to desktop dialogs", () => {
    const rules = css.slice(css.indexOf("/* the layer:"), css.indexOf("/* a body that scrolls shows"));
    expect(rules).toContain(".rmb > .fixed:not([data-sheet-overlay], [data-drawer-overlay], [data-menu-overlay], [data-side-panel-overlay]):is("); // T206: nor the phone menu; T866: nor levain's SidePanel
    expect(rules).not.toMatch(/\[role='dialog'\](?!:not\(\[data-sheet\](, \[data-drawer\](, \[data-menu-panel\](, \[data-side-panel\])?)?)?\))[^)]/);
    expect(rules).not.toMatch(/\[data-stack-depth\](?!:not\(\[data-sheet\]\))/);
  });
});
