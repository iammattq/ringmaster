# Ringmaster: the trailer's storyboard

90 seconds, 1920×1080, 60 fps, cut to the designer's track: private/attachments/T246/music.mp3 (90.0 s, 90s lounge
hip-hop at ~88 BPM: boom-bap drums, Rhodes, positive and restrained). A beat is 0.68 s and a bar 2.73 s; the drums start in
bar one, so every cut lands on a beat (most on a bar line) and nothing slow-fades across a cut. The ten beats below are
whole bars, 33 in all (bars column); the rough cut snaps each cut to the track's real downbeats.

The look throughout: the board's own Cobalt Warm, light and dark, Inter for every word on screen, the word mark as the
board draws it (cream in dark, the ink in light). No cursor, no browser chrome, no mock-ups: every board frame is the real
board on a staged state (demo/PROJECT.md). Camera moves are slow and eased (`cubic-bezier(0.65, 0, 0.35, 1)`, the launch
wipe's curve), done as a transform on the captured page, never a screen recording. Cuts are hard or the board's own wipe;
no zooms that whoosh, no 3D, no particle effects.

Mode: the film runs in **dark**, with one turn to **light** at beat 7 (the designer's queue) and back to dark at beat 9,
to show both themes as the board shows them. Every still is made in both, so the designer can pick another split.

| # | Time | Bars | Beat | On screen (words) | Motion |
|---|---|---|---|---|---|
| 1 | 0:00–0:05.5 | 2 | **Open** | — | Black ground. The ring rides its launch loop (the real startup page's motion, captured), settles, and the word mark fades up beneath it over 1.2 s. Holds. |
| 2 | 0:05.5–0:10.9 | 2 | **The line** | *A team of AI engineers. One board. You decide.* | The lockup eases up 40 px and fades to 30%; the line fades in under it, one phrase per 0.8 s. Hold 2 s. |
| 3 | 0:10.9–0:16.4 | 2 | **The board, quiet** | — | The board's own wipe (left to right, 600 ms) uncovers Larkspur's board as a window on its own ground (Ideas full, nothing in progress, its foot fading into the ground); the window eases up to fill the frame over 5 s. No word is ever cut at a frame edge. |
| 4 | 0:16.4–0:32.7 | 6 | **The board comes alive** | caption: *Your ideas become cards. The team picks them up.* | States 2→4 play at about one change per 1.5 s: cards slide from Ideas to Queued, then into In progress as eng1, eng2, eng3 take them; progress dashes fill, the PM's log ticks. Camera: a slow pan right (Queued to In progress), then a push-in to 140% on eng1's card as its dashes step 1→3. |
| 5 | 0:32.7–0:43.6 | 4 | **A question** | *They ask when it's yours to decide.* | Camera pulls back to the Your work strip; D1 arrives (the strip's own arrival motion). Cut to D1's dialog, the board dimmed and softly blurred behind it (D1's card still under the dim), the camera pushed in to 110%: the question, the two options; *One note at 8:00* takes its selected state, Send; the dialog closes into the card and the card leaves. |
| 6 | 0:43.6–0:54.5 | 4 | **A look** | *You see the work before it ships.* | L1 arrives; its dialog opens; the After thumbnail opens the slider. The divider travels from 80% to 20% and back to 50% over 5 s (scripted, no cursor), showing the plant screen before and after. |
| 7 | 0:54.5–1:00.0 | 2 | **Light** | — | A hard cut on a bar to the board itself in light (it follows the system's mode): L1 waits in Your work, its dialog opens and the verdict *Good* is chosen. |
| 8 | 1:00.0–1:13.6 | 5 | **The team, for real** | *Real sessions. Real code.* | The terminal windows of one short real run (asciinema, rendered in the board's colours and a mono face), four tiles: PM, eng1, eng2, eng3. A slow drift across the grid; one tile fills the frame for 3 s as a member commits. |
| 9 | 1:13.6–1:24.5 | 4 | **Merge and release** | *Merged. Released.* | Back to the dark board: the merge decide answered; done lines land in the PM's log; then Completed: v0.2.0 at the top of Releases, its lines, cost and time. Camera eases in to 120% on the release row. |
| 10 | 1:24.5–1:30.0 | 2 | **Close** | *Ringmaster* · *github.com/iammattq/ringmaster* | The board fades to the black ground; the lockup returns, the URL under it in Inter at 60% ink. Hold to the track's last downbeat (1:30.0). |

## Captions

Inter 500, 2.25rem at 1080 (36 px), the board's default text colour, tracking −0.01em, sentence case, one line, centred
in the band under the board's window (beats 4–9; the window is centred, so the caption sits on its axis) or under
the lockup (2, 10). Each fades in 400 ms, holds, fades out 300 ms before
the cut. No more than six captions in the film.

## The GIFs (round 3), each under 8 s, looping

1. **The board filling**: beat 4 at 1200×750, the end state crossfading back to the start.
2. **A question answered**: beat 5, the dialog opening to the card leaving.
3. **A look's slider**: beat 6, the divider's sweep (it loops by nature).
4. **A merge landing**: beat 9's done lines.
5. **The phone view**: the phone board at 402×874, Your work then a decide, in a phone-shaped frame (no device art).

## What the rough cut needs

The Good on this storyboard (it unlocks the real run for beat 8, about $10–$20).
