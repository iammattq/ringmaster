#!/usr/bin/env node
// `ringmaster frames` (T229): cuts a screen recording (a to-do's, from the board) into frames and contact sheets, so the
// PM finds the frames where a UI glitch shows before briefing its fix. ffmpeg, on the laptop: a 30-second clip is light.
//
//   ringmaster frames <recording> [--from <s>] [--to <s>] [--fps <n>]
//
// - Without --from/--to: a whole-clip overview at 4 frames a second (--fps changes it), into
//   <scratch>/frames/<name>/overview/. With either: every frame of that range (or --fps a second), into
//   <scratch>/frames/<name>/<from>-<to>s/. <scratch> is /tmp/ringmaster/<project>; <name> the file's name without its
//   extension. Each run empties its own folder first.
// - Each frame is a PNG named <n>-<ms>ms.png, its time in the clip in ms drawn in its top-left corner; the contact sheets
//   (sheet-01.png, …) tile 16 of them, 4 across, each with its label, for the PM to open and find the glitch's times.
// - Prints the clip's length, frame rate and size, then the frames' folder and the sheets.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isMain } from "./queue-lib.mjs";
import { SCRATCH } from "./paths.mjs";

const USAGE = "usage: ringmaster frames <recording> [--from <s>] [--to <s>] [--fps <n>]";
/** The overview's frames a second, when --fps doesn't say. */
export const OVERVIEW_FPS = 4;
/** A contact sheet's columns and rows. */
export const SHEET = { cols: 4, rows: 4, width: 360 };

/** `<recording> [--from s] [--to s] [--fps n]`: { file, from, to, fps } (numbers or null), or { error }. */
export function parseArgs(argv) {
  const o = { file: null, from: null, to: null, fps: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (["--from", "--to", "--fps"].includes(a)) {
      const v = Number(argv[++i]);
      if (argv[i] === undefined || !Number.isFinite(v) || v < 0 || (a === "--fps" && v <= 0)) return { error: `${a} needs a number${a === "--fps" ? " above 0" : " of seconds"}` };
      o[a.slice(2)] = v;
    } else if (!o.file && !a.startsWith("--")) o.file = a;
    else return { error: USAGE };
  }
  if (!o.file) return { error: USAGE };
  if (o.from !== null && o.to !== null && o.to <= o.from) return { error: "--to must come after --from" };
  return o;
}

/** The clip's video stream: { duration (s), fps, width, height, frames } from ffprobe, or { error }. A phone's portrait
 *  clip stored sideways (a rotation of 90°) reads as it plays. */
export function probe(file) {
  const r = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,avg_frame_rate,r_frame_rate,nb_frames,duration:stream_side_data=rotation:format=duration", "-of", "json", file], { encoding: "utf8" });
  if (r.error) return { error: "ringmaster frames needs ffmpeg (ffprobe isn't on the PATH)" };
  let j;
  try { j = JSON.parse(r.stdout); } catch { return { error: `can't read ${file}: ${r.stderr.trim() || "ffprobe said nothing"}` }; }
  const s = j.streams?.[0];
  if (r.status !== 0 || !s) return { error: `${file} has no video: ${r.stderr.trim() || "no video stream"}` };
  const rate = (q) => { const [n, d] = String(q ?? "0/1").split("/").map(Number); return d ? n / d : 0; };
  const fps = rate(s.avg_frame_rate) || rate(s.r_frame_rate);
  const duration = Number(s.duration ?? j.format?.duration ?? 0);
  const turned = Math.abs(Number(s.side_data_list?.find(d => d.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
  return {
    duration, fps,
    width: turned ? s.height : s.width, height: turned ? s.width : s.height,
    frames: Number(s.nb_frames) || Math.round(duration * fps),
  };
}

const secs = (n) => String(Number(n.toFixed(3)));
const ms = (s) => Math.round(s * 1000);
/** "2.00 s, 30 fps, 1170×2532 (60 frames)": the line about the clip. */
export const clipLine = (c) => `${c.duration.toFixed(2)} s, ${Number(c.fps.toFixed(2))} fps, ${c.width}×${c.height} (${c.frames} frames)`;

/** Whether this ffmpeg has drawtext (a build without freetype hasn't: the frames then go unlabelled, their times still
 *  in their names). */
export function canLabel() {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-filters"], { encoding: "utf8" });
  return / drawtext /.test(r.stdout ?? "");
}

/** Cuts `file` into frames and sheets under `out` (emptied first). Returns { frames: [{ file, ms }], sheets: [file] } or { error }. */
export function cut(file, { from = null, to = null, fps = null }, out, labelled = canLabel()) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const range = from !== null || to !== null;
  const trim = range ? [`trim=${from !== null ? `start=${secs(from)}` : ""}${from !== null && to !== null ? ":" : ""}${to !== null ? `end=${secs(to)}` : ""}`] : [];
  const rate = fps ?? (range ? null : OVERVIEW_FPS);
  const label = "drawtext=text='%{eif\\:t*1000+0.5\\:d} ms':x=6:y=6:fontsize=max(12\\,h/24):fontcolor=white:box=1:boxcolor=black@0.7:boxborderw=4";
  // `rate` a second: the first frame in each 1/rate slot, so each keeps its own time (the fps filter would retime the
  // frame it picks, and its label would lie)
  const slot = (v) => `floor(${v}*${rate}+0.0005)`;
  const every = rate ? [`select='isnan(prev_selected_t)+gt(${slot("t")}\\,${slot("prev_selected_t")})'`] : [];
  const chain = [...trim, ...every, "showinfo", ...(labelled ? [label] : []), "split[f][s]"].join(",");
  const { cols, rows, width } = SHEET;
  const graph = `[0:v]${chain};[s]scale=${width}:-2,tile=${cols}x${rows}:padding=6:margin=6:color=0x1c1c1c[t]`;
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostdin", "-y", "-i", file, "-filter_complex", graph,
    "-map", "[f]", "-fps_mode", "passthrough", path.join(out, "frame-%04d.png"),
    "-map", "[t]", "-fps_mode", "passthrough", path.join(out, "sheet-%02d.png")], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) return { error: "ringmaster frames needs ffmpeg (it isn't on the PATH)" };
  if (r.status !== 0) return { error: `ffmpeg failed on ${file}: ${r.stderr.trim().split("\n").slice(-3).join(" ")}` };
  // showinfo logs each frame's time in order: frame n (from 1) is the nth
  const times = [...r.stderr.matchAll(/\bn:\s*\d+\s+pts:\s*-?\d+\s+pts_time:(-?[\d.]+)/g)].map(m => Number(m[1]));
  const files = fs.readdirSync(out).filter(f => /^frame-\d{4}\.png$/.test(f)).sort();
  const frames = files.map((f, i) => {
    const t = ms(times[i] ?? 0), name = `${f.slice(6, 10)}-${String(t).padStart(5, "0")}ms.png`;
    fs.renameSync(path.join(out, f), path.join(out, name));
    return { file: path.join(out, name), ms: t };
  });
  const sheets = fs.readdirSync(out).filter(f => /^sheet-\d+\.png$/.test(f)).sort().map(f => path.join(out, f));
  if (!frames.length) return { error: `no frames in ${range ? "that range" : file}` };
  return { frames, sheets, labelled };
}

/** The folder a run writes to: <scratch>/frames/<name>/overview or <name>/<from>-<to>s. */
export function outFor(file, { from, to }, c, scratch = SCRATCH) {
  // a name of dots alone ("...mov" gives "..") would climb out of frames/: it is "clip"
  const base = path.basename(file).replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "-");
  const name = /^\.*$/.test(base) ? "clip" : base;
  const sub = from === null && to === null ? "overview" : `${secs(from ?? 0)}-${secs(to ?? c.duration)}s`;
  return path.join(scratch, "frames", name, sub);
}

function main(argv) {
  const o = parseArgs(argv);
  if (o.error) { console.error(`ringmaster frames: ${o.error}`); return 2; }
  if (!fs.existsSync(o.file) || !fs.statSync(o.file).isFile()) { console.error(`ringmaster frames: no file ${o.file}`); return 2; }
  const c = probe(o.file);
  if (c.error) { console.error(`ringmaster frames: ${c.error}`); return 1; }
  if (o.from !== null && o.from >= c.duration) { console.error(`ringmaster frames: --from ${o.from} is past the clip's end (${c.duration.toFixed(2)} s)`); return 2; }
  const out = outFor(o.file, o, c);
  const r = cut(o.file, o, out);
  if (r.error) { console.error(`ringmaster frames: ${r.error}`); return 1; }
  const first = r.frames[0].ms, last = r.frames.at(-1).ms;
  const how = o.from === null && o.to === null ? `overview, ${o.fps ?? OVERVIEW_FPS} a second` : o.fps ? `${o.fps} a second` : "every frame";
  console.log([
    `${path.basename(o.file)}: ${clipLine(c)}`,
    `${r.frames.length} frames (${how}), ${first}–${last} ms: ${out}/ (each named <n>-<ms>ms.png)`,
    `Contact sheets (${SHEET.cols * SHEET.rows} frames each${r.labelled ? ", labelled with their time in ms" : ""}):`,
    ...r.sheets.map(s => `  ${s}`),
    ...(r.labelled ? [] : ["(this ffmpeg has no drawtext, so the frames carry no label: their times are in their names)"]),
  ].join("\n"));
  return 0;
}

if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));
