// T229: a to-do's screen recording in its dialog (board/src/VideoThumb.tsx): the first frame with a play mark and its
// length; on a desktop a link to the clip in a new tab, in the app and at phone widths a button for the viewer. The
// dialog's word for its attachments and the client-side check before an upload (board/src/api.ts). Playing and the
// can't-play frame run in a real browser: board/e2e/t229-check.mjs, on the PC.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { clipLength, VideoThumb } from "../board/src/VideoThumb";
import { imagesWord, labelOf, Thumbs } from "../board/src/ly1/TodoDialog";
import { isRecording, refusal } from "../board/src/api";
import { pictureLabel } from "../board/src/items";

const thumb = (inBoard: boolean) => renderToStaticMarkup(createElement(VideoThumb, { src: "/api/attachment?path=attachments%2Fa.mov", label: "Recording 1", inBoard }));
const file = (name: string, type: string, size = 1000) => ({ name, type, size }) as File;

describe("a recording's thumbnail (T229)", () => {
  it("says its length as Photos does", () => {
    expect([clipLength(7.2), clipLength(62), clipLength(0.3), clipLength(NaN)]).toEqual(["0:07", "1:02", "0:01", ""]);
  });
  it("on a desktop: a link to the clip in a new tab, its first frame asked for by time", () => {
    const h = thumb(false);
    expect(h).toMatch(/<a href="\/api\/attachment\?path=attachments%2Fa.mov" target="_blank"/);
    expect(h).toContain('#t=0.001"');
    expect(h).toContain('data-video-thumb="frame"');
  });
  it("in the board: a button that opens the viewer", () => {
    const h = thumb(true);
    expect(h).toMatch(/<button type="button" data-thumb="true" aria-haspopup="dialog" aria-label="Play Recording 1"/);
    expect(h).not.toContain("<a ");
  });
  it("the dialog shows a recording as one, beside its images", () => {
    const h = renderToStaticMarkup(createElement(Thumbs, { images: ["attachments/a.png", "attachments/b.mov"] }));
    expect(h).toContain('alt="Image 1"');
    expect(h).toContain("data-video-thumb");
    expect(h).toContain("Recording 1");
  });
});

describe("the attachments' words (T229)", () => {
  it("counts recordings apart", () => {
    expect(imagesWord(["a.png", "b.mov"])).toBe("1 image, 1 recording");
    expect(imagesWord(["a.png", "b.png"])).toBe("2 images");
    expect(imagesWord(["a.webm", "b.mp4"])).toBe("2 recordings");
    expect(imagesWord(3)).toBe("3 images");
    expect(labelOf(["a.png", "b.mov", "c.png"], 2)).toBe("Image 2");
  });
  it("an origin numbers its recordings, as its screenshots", () => {
    const l = ["a.png", "r.mov", "b.png", "s.mp4"];
    expect(l.map((_, i) => pictureLabel("T5", l, i))).toEqual(["T5 screenshot 1", "T5 recording 1", "T5 screenshot 2", "T5 recording 2"]);
    expect(["a.png", "r.mov"].map((_, i, x) => pictureLabel("T5", x, i))).toEqual(["T5 screenshot", "T5 recording"]);
  });
  it("knows a recording by its path", () => {
    expect(["a.mp4", "a.MOV", "/api/attachment?path=x.webm", "blob:x#recording"].map(isRecording)).toEqual([true, true, true, true]);
    expect(["a.png", "a.mov.png", "blob:x"].map(isRecording)).toEqual([false, false, false]);
  });
});

describe("the check before an upload (T229)", () => {
  it("an idea takes a recording up to 30 MB; images keep 5 MB", () => {
    expect(refusal(file("a.mov", "video/quicktime", 29 * 1024 * 1024), true)).toBe("");
    expect(refusal(file("a.mov", "", 1000), true)).toBe(""); // a desktop .mov with no type, by its name
    expect(refusal(file("a.mov", "video/quicktime", 31 * 1024 * 1024), true)).toMatch(/30 MB/);
    expect(refusal(file("a.png", "image/png", 6 * 1024 * 1024), true)).toMatch(/5 MB/);
  });
  it("a question takes images only", () => {
    expect(refusal(file("a.mp4", "video/mp4"))).toBe("A question takes images only, not recordings");
  });
});
