// T221 (PM review v0.14.0, finding 6): a motion look carries its recording (`recording` on looks add, or a .webm, .mp4
// or .gif its what or links name), and the board plays it in the look's dialog (desktop and phone alike): muted,
// looping, playsInline, with Pause/Play and the screenshot as its poster. The server serves it (board.test.ts).
// Playback itself runs in a real browser: the PC capture in the T221 report.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordingOf as lookRecording } from "../core/looks.mjs";
import { ItemBody, imagesOf, Recording, recordingOf, type Item } from "../board/src/items";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t221rec-"));
  fs.mkdirSync(root + "/shots");
  for (const f of ["wipe.webm", "wipe.mp4", "wipe.gif", "a.png"]) fs.writeFileSync(`${root}/shots/${f}`, "x");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("looks add: a look's recording", () => {
  it("takes a named recording that is a .webm, .mp4 or .gif file", () => {
    expect(lookRecording({ recording: "shots/wipe.webm" }, root)).toEqual({ path: "shots/wipe.webm", from: "recording" });
    expect(lookRecording({ recording: `file://${root}/shots/wipe.gif` }, root).path).toBe(`file://${root}/shots/wipe.gif`);
  });
  it("refuses a named recording that isn't one, or isn't there", () => {
    expect(lookRecording({ recording: "shots/a.png" }, root).error).toMatch(/\.webm, \.mp4 or \.gif file/);
    expect(lookRecording({ recording: "https://x.test/a.webm" }, root).error).toMatch(/\.webm, \.mp4 or \.gif file/);
    expect(lookRecording({ recording: 3 }, root).error).toBeTruthy();
    expect(lookRecording({ recording: "shots/none.webm" }, root).error).toBe("recording shots/none.webm not found");
  });
  it("finds one its links or what name, links first, only files that exist", () => {
    expect(lookRecording({ links: [{ name: "r", url: "shots/wipe.mp4" }], what: "see shots/wipe.webm" }, root)).toEqual({ path: "shots/wipe.mp4", from: "links" });
    expect(lookRecording({ what: "The wipe (shots/wipe.webm), frame by frame." }, root)).toEqual({ path: "shots/wipe.webm", from: "what" });
    expect(lookRecording({ what: "shots/gone.webm and https://x.test/a.mp4" }, root)).toEqual({});
    expect(lookRecording({ what: "no motion here", link: "shots/a.png" }, root)).toEqual({});
  });
  it("a refused recording stops the add, exit 1, the queue unchanged", async () => {
    const { spawnSync } = await import("node:child_process");
    const data = root + "/.ringmaster";
    fs.mkdirSync(data);
    fs.writeFileSync(data + "/config.json", JSON.stringify({ name: "p", dataDir: ".ringmaster" }));
    const q = JSON.stringify({ decide: [], look: [] });
    fs.writeFileSync(data + "/decisions.json", q);
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    const r = spawnSync("node", [path.resolve(__dirname, "../core/looks.mjs"), "add", JSON.stringify({ id: "L1", what: "w", target: "shots/a.png", recording: "shots/none.webm" })],
      { env: { ...env, RINGMASTER_PROJECT: root, RINGMASTER_STATE: root + "/state", RINGMASTER_HARNESS: root + "/h", RINGMASTER_CONFIG: root + "/m.json", RINGMASTER_TMP: root + "/tmp" }, encoding: "utf8", cwd: root });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("L1 not added: recording shots/none.webm not found");
    expect(fs.readFileSync(data + "/decisions.json", "utf8")).toBe(q);
  });
});

const look = (l: object): Item => ({ kind: "look", id: "L1", title: "t", l: { id: "L1", what: "w", screenshot: "shots/a.png", ...l } });
const html = (it: Item) => renderToStaticMarkup(createElement(ItemBody, { item: it, answer: async () => true, project: "p" }));

describe("the board: a look's recording plays in its dialog", () => {
  it("recordingOf: the look's field, else a local link to one; nothing on other items", () => {
    expect(recordingOf(look({ recording: "shots/wipe.webm" }))).toBe("shots/wipe.webm");
    expect(recordingOf(look({ links: [{ name: "r", url: "shots/wipe.gif" }] }))).toBe("shots/wipe.gif");
    expect(recordingOf(look({ links: [{ name: "r", url: "https://x.test/a.mp4" }] }))).toBeUndefined();
    expect(recordingOf({ kind: "run", id: "R1", title: "t", r: { id: "R1", what: "w", commands: [] } })).toBeUndefined();
  });
  it("a video: muted, looping, inline, autoplaying, the screenshot its poster, with Pause", () => {
    const h = html(look({ recording: "shots/wipe.webm" }));
    const v = h.match(/<video[^>]*>/)![0];
    expect(v).toContain('src="/api/file?');
    expect(v).toContain(encodeURIComponent("shots/wipe.webm"));
    expect(v).toMatch(/poster="[^"]*shots%2Fa\.png/);
    for (const a of ["muted", "loop", "playsInline", "autoPlay"]) expect(v.toLowerCase()).toContain(a.toLowerCase());
    expect(h).toMatch(/lucide-pause[\s\S]*?Pause<\/span><\/button>/);
    // the still stays: its thumbnail is still there, after the recording
    expect(h.indexOf("<video")).toBeLessThan(h.indexOf('alt="After"'));
  });
  it("a GIF plays in an img; a recording link isn't repeated as a thumbnail or a link", () => {
    const it2 = look({ links: [{ name: "Recording", url: "shots/wipe.gif" }] });
    expect(imagesOf(it2).map(i => i.src)).toEqual(["shots/a.png"]);
    const h = html(it2);
    expect(h).toMatch(/<img[^>]*alt="Recording"/);
    expect(h).not.toMatch(/<a [^>]*href="shots\/wipe\.gif"/);
  });
  it("a look with no recording has no player", () => {
    expect(html(look({}))).not.toContain("data-recording");
  });
  it("a GIF with no poster just plays: no Pause it couldn't keep", () => {
    const h = renderToStaticMarkup(createElement(Recording, { src: "x.gif" }));
    expect(h).not.toContain("<button");
    expect(renderToStaticMarkup(createElement(Recording, { src: "x.gif", poster: "a.png" }))).toContain("Pause");
  });
});
