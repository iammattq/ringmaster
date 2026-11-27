# Board checks in a real browser

Browsers never run on the laptop (D219). All of this runs on the PC, in one job, through `pc.sh`:

```sh
ringmaster heavy wb2-e2e --kind capture --on pc --out private/tasks/reports/WB2 sh board/e2e/pc.sh private/tasks/reports/WB2
```

- `fixture-server.mjs [port]`: a stand-in for `ringmaster board` that serves the built page and a sample project's state
  (`fixture/state.json` and its two images: invented, no real names or text), applies actions in memory, and has two
  test hooks (a version change, a 503). Times are shifted to read as now. With no port it takes a free one from the OS and prints it on its first line;
  every server here (this and the static ones in the other checks) does, so two runs at once never collide.
- `interact.mjs <url>`: every interaction (drag by mouse, touch and keyboard; park, Start, Drop; answers; Releases'
  filter), the retry after a 503, drafts surviving a reload, and the reload rules on a new version. PASS or FAIL each.
- `pair-check.mjs <out>` (T36, T46, T54): a look pinned over the decide it's `for` (`fixture/pair.json`): one slot; it
  opens on levain's dialog stack (growing out of the pair's card, levain's cardId), the look in front and the decide in the pile behind; Next sends the look away, Back
  brings it back, focus, Escape and ✕ close the pair, a reopen after step 1 lands on step 2 and collapses into the card
  on close, one `answers` action with each answer's own notes, Reduce Motion cross-fades; captures the pile, motion
  frames and each step beside an unpaired decide. T78: the decide's step has the lone decide's own-words box, and words
  with no option send as the decide's answer with the look's verdict, from the step's Send (the box's own is hidden).
  `t78-pc.sh` runs it in dark and light with the suite, pc.sh and the sample checks.
- `amber-check.mjs <out> <after dist> <before dist>` (T54, D-amber): on two sample builds, every amber the board draws
  (For you icons and counts, the Asked and late Waiting flags, Releases' Breaking kind) computes to the board's own
  `--rm-amber`, not levain's caution; at 1440 and 402, dark and light, with captures before and after.
- `t62-check.mjs <url> <out>` (T62): at 402 px with touch, the board is never blank: an unknown project's reply, a card that
  throws (`?throw=<id>`: its column's message, the rest stays, the error posted to `/api/client-error`), a new version
  mid-dialog, a new version whose assets don't answer. `t62-pc.sh` runs it on this branch and on main, with the suite.
- `t67-check.mjs <out>` (T67): one left edge in each column: the head's glyph, the empty line (`?bare` empties Ideas,
  Queued and In progress) and the first card's text, within 1px, at 1440 and 402, dark and light; before (main's padding
  injected) and after, shots with a guide line. `t67-pc.sh` runs it with the suite and the sample checks.
- `capture.mjs <url> <out>`: screenshots at 1440 and 390 wide, and a recording of a drag and a card opening into its
  dialog.

They use playwright-core (a devDependency) and the machine's Chromium (`CHROMIUM`, else the usual paths). The files each
action writes, and the bell line it rings, are the server's (core/board/actions.mjs) and tested there.
