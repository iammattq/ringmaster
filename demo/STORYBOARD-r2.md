# Ringmaster, the film: storyboard, round 2

The plan is TREATMENT.md (private/attachments/T246). This file holds the round-2 style, the plan in bars for the
designer's track (music-take2.wav, 74.0 s), and the snap test. The film page is `board/e2e/fixture/t246/film.html`. It
draws every frame from `render(t)` or `scene(name)`. `board/e2e/t246-film.mjs` renders it on the PC.

## Style

The board is drawn, not captured. It is flat rounded shapes, and text is greeked bars. Only the words that carry the
story are set, in Inter. The film is warm black, with one hard cut to light for the phone chapter. There are no real
screenshots, no real terminal and no real run. "Claude" is never named or shown; the windows are "AI sessions".

| token | dark (the film) | light (the phone chapter) |
|---|---|---|
| ground | #0c0b0a | #f4f2ee |
| column | #161412 | — |
| card | #1f1c19 | #fffdf9 |
| ink | #f2efe9 | #1d1b19 |
| muted | #8f887e | |
| word mark | #f5e9cf | |

**Signals.** Each colour appears only where it means something:
- cobalt #7d97ff is work
- amber #eba53d is you (a question, D1)
- green #66b981 is done

**Type.** Inter, one face, set large. Weight 600 carries the film's words, 500 the UI and 400 quiet text.

**Shape.** Radius 12–22, 1 px hairlines, soft shadows, flat fills. The hand in chapter 4 is drawn flat, in the same
language.

**Motion.**
- Moves use expo-out, `cubic-bezier(.16,1,.3,1)`, over about 0.6 s.
- Staggers are 25 ms.
- Settles overshoot by 3.5% and no more.
- Every cut and every hit lands on a beat.

**The open.** It is the app's own launch loop, using board/index.html's maths: the line rides in, fills the ring and
rolls out. It is redrawn in the film's colours, with the real ring and word mark.

## The track

These figures were measured on the PC with `board/e2e/t246-beat.mjs`:
- 87.45 BPM: a beat is 0.686 s and a bar 2.744 s.
- The intro is quiet. The drums enter at 10.61 s, on a downbeat.
- Counting back gives a 3-beat pickup, with bar 1's downbeat at 2.378 s.
- Bar *n*, beat *b* (b = 0 is the downbeat) falls at `2.378 + (n−1)·2.744 + b·0.686`.
- Beat 9.24 s (bar 3, beat 3) is nearly silent: the drop.
- The track is full from bar 4 to about bar 23, thins at bar 24 and fades out by 74 s.
- 26 whole bars end at 73.73 s.

## The plan in bars (74 s)

| bars | time | act | beats |
|---|---|---|---|
| pickup + 1 | 0–5.1 s | **Open** | The line rides in on the pickup and fills the ring on bar 1's downbeat. It rolls out, then the launch wipe. |
| 2 | 5.1–7.9 | **The mess** | One window a beat: 1, 2, 4, then 6 AI sessions, all scrolling. |
| 3 | 7.9–10.6 | **The mess** | b1 "Six AI sessions." On b3 (the drop) "Which one needs you?" and the scrolling freezes. On b4, push in on eng2's "waiting 41 min". |
| 4 | 10.6–13.4 | **The snap** | On the drum entry every window flies to its card. The waiting one becomes D1 in Your work. The bell's badge pops on b3. The line rides in on b4. |
| 5 | 13.4–16.1 | **Lockup** | The board dims and blurs; the ring fills on the downbeat. "Run the team." on b3, "Keep the thread." on b4. |
| 6–8 | 16.1–24.4 | **1 · You have ideas.** | An idea typed; the PM briefs it; windows open; commits land; In progress fills. |
| 9–11 | 24.4–32.6 | **2 · Only what needs you reaches you.** | The rest dims. The question slides in with the bell, then the PM's recommendation, two options and Send. |
| 12–14 | 32.6–40.8 | **3 · See it before it ships.** | The slider sweeps the plant screen; Good; "Merged." on a downbeat. |
| 15–17 | 40.8–49.1 | **4 · From anywhere.** | A hard cut to light: the same question on a phone, a thumb on Send. |
| 18–20 | 49.1–57.3 | **5 · Nothing slips.** | One cut per two beats: quiet engineer, parked card, tests on the PC, release notes, Release, v0.2.0 tagged. |
| 21–23 | 57.3–65.6 | **Payoff** | Larkspur on a phone at 8:00. The numbers count up, one a beat: 4 changes, 3 decisions, 4h 36m, $22. Then "Built while you did something else." |
| 24–26 | 65.6–73.7 | **Close** | The lockup and the repo, as the track thins and fades. |

**How the bars map onto the acts:**
- The track's quiet intro and its drop carry the mess: the pickup and bars 1–3.
- The drum entry is the snap: bar 4.
- The full section carries the lockup, the five chapters and the payoff: bars 5–23. Each chapter gets three bars (12
  beats).
- The thinning tail is the close: bars 24–26.

## The snap test

The test runs 0 to 18.84 s, which is the pickup plus bars 1–6, then 0.6 s of black under an audio fade: 19.44 s in all.
Bar 6 is held as a tail and fades to black on its last beat; in the film, chapter 1 begins there.

```
ringmaster heavy t246-r2 --kind capture --on pc --out <dir> sh board/e2e/t246-film.sh <dir> test
```

The storyboard frames, sheet and style frame come from the same command with `boards`.
