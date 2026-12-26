# Visual evidence and looks

## From a recording to a review

1. For a recording attached to a card, run `ringmaster frames <recording>` for the overview, then use `--from` and `--to` around the glitch. Put the affected frame times in milliseconds in the brief. Give studies and visual changes a first step within about 20 minutes, beside the reference.
2. Have the member capture a matched pair for each changed frame. Use the same viewport size, theme, app state, scroll and settled screen. The before shows main today, or the reference being copied. The after shows the reviewed branch. Browser scripts run on the PC as captures.
3. Send all capture paths, the branch, base and report to the reviewer. Read its per-pair findings. On a retake or second round send the new paths. Personally open a review frame when its words leave a specific doubt. In a send-back that asks for pictures, name the frames to capture.
4. Before posting, open the real running preview (in Chrome at `http://localhost:4790/<name>/`; the look's own `/preview/` link is on the board's address, where agents' Chrome is refused, T1011) and the exact final pair yourself, side by side or on the slider. Zoom in. Play motion and check each motion step from the brief against the frame strip. Describe what the strip shows. A screen still loading needs a fresh capture. Fix visible defects before asking, subject to the three-send-back decision.
5. For a few-pixel position or size change, put three to five choices side by side on one look. For a study whose deliverable is a page, open the published page and post a study look with its URL at the member's first done, without waiting on review rounds: the look has no `branch`, so Good doesn't merge, and the reviewer runs beside it; the merge decide waits for its pass (T436). Before the designer answers, only a defect that stops the page being seen or heard goes back (a crash, a page that doesn't load, a broken merge); the rest goes in the look's `what` or the next round. `ringmaster reply --back --why review` refuses otherwise (playbook/pm/review.md).

## Posting

- For a standalone branch look use `ringmaster looks add '<look json>' --capture <after.png>`. Supply `branch`, `target` (the before image of the same frame), `kind` (fix, feature or breaking), and for a fix `area` and `fixes`. The command fills `screenshot` and stamps `verifiedAt` from the branch.
- For a merge decide with a look, use `ringmaster ask '<decide json>' --look '<look json>' --capture <after.png>`. Checks on the look run before either item is added. The look inherits the branch and kind from the decide and its `for` is the decide ID. For a non-merge visual decision, post its decide first and attach one look with `for`. The designer answers both as one card.
- A target is a PNG, JPEG or WebP. Use `reference: true` for a design being copied. A genuinely new screen takes `noBefore: "<why>"`. Retake mismatched sizes unless the difference is essential and can be explained with `--sizes-differ "<why>"`. A blank or near-solid PNG or a screenshot already used by another look can be refused.
- On a standalone look offering choices, use `options` and a `rec` exactly matching one option. Good chooses the recommendation and can merge when the look has a branch. Another choice wakes you. Give the look a `feature` so notes enter its decision ledger. If the feature has open Needs work notes, explain how you addressed them in `answers`. Good supersedes those notes.
- A study uses `study: true` and the published address as `link`. Use `ringmaster previews publish <name> <folder> --card <ID> --study` for a new study (`--study` marks it: its look goes first, T436). A site or game preview for a non-study card goes without `--study`. For another round keep its address and follow the bell's source/republish instruction.

## After Good on a standalone study look

Read the full answer and open its images. Good approves the study alone, including any recommended direction. It grants no implementation, merge or release authority. Paired looks follow their decide. Leave the Studies controls and their existing Go ahead, Drop and Needs work outcomes alone.

Check the queue, ledger and linked cards for this look and study before acting, including on repeat delivery. Reuse any pending question and honor a settled answer or explicit next step in the designer's words without asking again. Otherwise ask once with `ringmaster ask` as a non-merge decide. Use a stable ID such as `D-T755-next` for `L-T755`, cite the look ID, link the page and name the concrete proposal. For example, “What comes next for the compact tray?” Offer “Make a task”, “Save an idea” and “Leave it there”. Clear the look with `ringmaster answer <look-id>` once the question is posted or the explicit instruction handled.

Wait for the choice. Make a task creates one linked task through the usual intake. Save an idea records only a linked idea for later. Leave it there creates nothing and does not archive the study. Act only on the chosen step, then clear the decide with `ringmaster answer <decide-id>`.

## After a verdict on an idea's prototype

A study look linked to an idea is that idea's prototype. The designer can answer it in the idea's chat with one press: Proceed, Refine, Park or Drop (T867). When two studies of one idea have looks open, each is answered on its own. The press clears the look and writes its ledger line, so never clear it, record it or ask about it again. The bell names the idea, the look and any question withdrawn with it.

- Proceed: nobody asks what comes next. The idea stays Active, counting its cards as they land, until the designer presses Done (T1027); all of them landed doesn't end it. Write its plan now. Queue each card of the plan with `ringmaster next add '<text>' --category <name> --idea <idea>`, so the card links back to the idea. Proceed is the go for the plan, not for a merge or a release.
- Refine: make the next round from their words, as for Needs work on a study.
- Park: do nothing more on it. They may add why afterwards, and nothing waits for it. When the idea has more on it, the button reads Park the idea, and that is what it does.
- Drop: the board asks, then deletes the idea, or that one study of it, for good (T1028): its chat, studies, pages and looks. Only the designer's own press does it; there is no command, and never delete one by hand. The decisions ledger, briefs, reports and commits stay. Don't ask about it, make it again or point at its page.
- Change: they took the verdict back and its look is up again. Stop what you began and wait for the new verdict. The board refuses Change once a new card of the idea is queued, one of its cards is taken, the next round is published, a newer look of the study is up or the study was decided or archived since.

A Good on the same look from For you is still an ordinary study answer: follow the section above.

## Image cards (T420, D-imgproc)

A card whose brief has `Image reference: <path> — controls <roles>` is an image card. Its looks follow four rules, and `looks add` checks the factual ones:

- The picture goes up beside the designer's reference: the target is the reference (filled in when you give none, marked `reference`). Pass the generated picture as `--capture`.
- `phone`: a capture of the picture in the real card at phone size: portrait and 1290 px wide or less (a desktop capture fails). The pair catches style drift; the phone capture catches legibility and cropping.
- `still`: when the look's link is a page (a WebGL preview, a demo), a static image of it as a phone shows it. A live page can render black on the designer's phone (L-T116-boombox2). Open the page yourself before posting, at `http://localhost:4790/<name>/`.
- No study looks on an image card: only a capture look shows the reference beside the result.

Before posting, compare the picture with the reference yourself and ask the reviewer to as well. Check it against what the brief says the reference controls, not against the previous round. Don't paraphrase the designer's notes into a new style. When their note says "too literal" or "restrained", the next round is still an edit of the closest picture with the reference attached, unless the designer drops the reference (`Image dropped: <path> — <decision id>` in the brief).

## A moved head

Review the new commits, update its dev PR and post a fresh approval at the new head. A re-look may use `--relook <L-id>` when the existing image still shows exactly what will ship. The command checks files that affect the page. In Ringmaster it tracks the board and its imports; another project has narrower detection. A change confined to capture scripts can qualify. Re-look checks skip merge commits, so personally open the render after a conflict resolution. Where the render could have changed, retake the pair.

If a conflict fix touches what a look approved with a bare Good shows, use `ringmaster looks add '{"target":"frame-before.png"}' --capture frame-after.png --retake <L-id>` to replace the pair and keep the answer and any park. Use `'{}'` to keep the existing before.
