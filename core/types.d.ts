// The data file contract: what the harness scripts, the doorbell and the web board read and write in a project's data
// folder (`dataDir` in .ringmaster/config.json: `.ringmaster/` by default).
//
//   decisions.json          Queue    the designer's to-act-on list (written by the PM's scripts: ask, looks, answer)
//   decisions-answers.json  Answers  the designer's answers, by item id, until the PM acts and clears them
//   decisions-answer-images.json  { id: string[] }  the images sent with an answer (T396), absolute paths, beside its words
//   team-status.json        Work     the board: who is on what, their queues, what landed
//   todo.json               Todo[]   lines the designer parked (written only by the board)
//   next.json               Todo[]   approved work the designer queued for the PM
//   board-ids.json          Ids      the board's card numbers
//   inbox/<name>.jsonl      InboxLine, one per line: a member's progress, done, blocked and question lines
//   watch.json              Watch    the watchdog's view of each person, its alarms, running sub-agents, build count
//   bell.jsonl              Bell, one per line: what the designer just did on the board, or a member's question or
//                           blocker (core/report.sh), for the doorbell to wake the PM
//   questions.json          Question[]  the designer's questions from the board (written only by the board)
//   question-answers.json   QuestionAnswers  their answers, the /ask turn's final reply (written only by the doorbell)
//   stats/<ID>.json         TaskStats  a finished task's time, tokens and cost (core/stats.mjs)
//   stats/<ID>.rounds.jsonl TaskStats, one per line, oldest first: each time the card's stats were worked out (T472)
//   stats/replies.jsonl     Reply, one per line: every reply of the PM, its sub-agents and the members, tagged with its
//                           card (T475, core/card-cost.mjs); appended only
//   releases.json           PlannedRelease[]  the PM's release plan (core/release.mjs, T44)
// The harness copy's sync record (Sync) is ~/.local/share/ringmaster/sync.json, beside the copy.

/** A named link: one of the project's environments (config `environments`), or one of an item's `links`. */
export type Link = { name: string; url: string }

export type Decision = { id: string; /** A few words for the list; the full question shows when the item is opened. */ title?: string; q: string; rec?: string; blocks?: string; options?: string[]; /** What to open to decide, as on a look: a file:// path or a localhost URL. */ link?: string; /** More to open, named. */ links?: Link[]; /** The branch a merge decide is about (feature/t57-fold): its codes name the cards it answers (T73). */ branch?: string; /** The branch's PR (T321), added by the board's server. */ pr?: PullRequest }
/** A look passes the gate (core/looks.mjs) only with all four of branch, verifiedAt, screenshot and target. */
export type Look = { id: string; title?: string; what: string; link?: string; links?: Link[]; branch?: string; verifiedAt?: string; screenshot?: string; target?: string; /** The decide this look shows (a visual decision): the board pins the look over it, and the two are answered in one batch. */ for?: string; /** A re-look (T152): the earlier look whose screenshot it reuses (or its own id), and the commit counted from: the screenshot may predate the head while no commit since `base` touches board/. */ relook?: { of: string; base: string }; /** Why the look has no before image to pair with (T176): a brand-new screen; its `what` carries the why too. */ noBefore?: string; /** The target is a design the work copies, not main's before (T242): the board names it Reference, not Before. */ reference?: boolean; /** A motion look's recording (T221): a .webm, .mp4 or .gif the card plays, muted and looping, the screenshot its poster. */ recording?: string; /** An image card's look (T420): a capture of the picture in the real card at phone size. */ phone?: string; /** An image card's look whose link is a page (T420): a static image of it. */ still?: string; /** A look's choices (T239, without `for`): Good answers with `rec`, one of them; another option answers with its own words. */ options?: string[]; rec?: string; /** A study look (T297): a page the designer opens from `link`, its preview address; no screenshot, target or branch. */ study?: true; /** The branch's PR (T321), added by the board's server. */ pr?: PullRequest; /** The card's concepts (T509: its brief's Concepts: line), set by `ringmaster looks add`. */ concepts?: LookConcept[] }
/** A concept on a look (T509, core/concepts.mjs lookConcepts): its diff on the branch, or the member's report line. `intent`: a change to what the game does, called out at the top of the look. */
export type LookConcept = { file: string; card: string; status: 'updated' | 'unchanged' | 'proposed' | 'not updated'; words: string; intent?: boolean; diff?: string; /** The header is seen to already: the board leaves none of the diff's lines out as one (T939). A look from before has none. */ whole?: true; changesEdited?: true; private?: true }
/** Something only the designer can run: the commands, in order, each copied with one press. */
export type Run = { id: string; title?: string; what: string; commands: string[]; note?: string; links?: Link[]; auto?: string; /** The PM's context warning (W-pm-context, T47): its context in tokens when it was raised; the board shows the live reading when it has one. */ context?: number; /** false: an alarm the designer can't answer "Not now" (the PM's context card at red, T101) */ dismiss?: false; /** The Not now key in place of the title (a member's silence alarm, T101): a dismissal holds while this stays the same. */ snooze?: string; /** "warning": amber, a warning not an alarm (D334); else an alarm, red */ tone?: "warning";
  /** Answer buttons in place of Done: a member's permission prompt (auto "permission", core/permission.mjs, HF6) has Allow / Deny. */ options?: string[];
  /** The member a permission prompt is from. */ member?: string
  /** The held report it is for (auto "feedback", T819): its options are the report's actions, done by the board, never an answer for the PM. */ feedback?: string
  /** Nothing follows the designer's Done (D-T85run): the doorbell clears it with `ringmaster answer` and the PM hears in its digest; unmarked, Done wakes the PM. */ routine?: true
  /** One shell command line run in the project folder when the designer answers Done (T434): exit 0 says the step happened; a second failure or 30 s timeout, a minute after the first, rings the PM (a `run-verify-failed` bell line) and logs an incident. */ verify?: string
  /** Why the item's commands may name a session's scratch folder (T434): without it `ringmaster ask` refuses them. */ notCheckable?: string }
export type Queue = { updated?: string; decide: Decision[]; look: Look[]; run?: Run[]; error?: string; /** Looks the gate hid, with why. */ hidden?: Record<string, string> }
export type Kind = 'decide' | 'run' | 'look'
/** The designer's answers, by item id, until the PM pulls the item off the list. */
export type Answers = Record<string, string>

/** Who is doing what: the task in hand, what's queued behind it, and the worktree the board watches for live activity. */
export type Person = { who: string; now?: string; next?: string[]; tree?: string; /** For a helper that is a program, not a worktree: a pattern of its command line; it is active while such a process runs. */ proc?: string; /** When the task in hand was started, as a date the PM writes ("2026-11-12T22:35:00-05:00"). */ since?: string; /** Parked on purpose by the PM (ringmaster status --park, T101): why. No silence alarm while set. */ park?: string; /** The project a park waits on (`--park … --on <project>`, T187): its card's Waiting box names it; alerts repeat hourly. */ parkOn?: string; /** When the park began (T628): one past PARK_LONG_MIN rings the PM once. */ parkSince?: string }
export type Work = { updated?: string; people: Person[]; done?: string[]; error?: string }

/** Effort level for a task card (T408): Claude offers all five; Gemini (agy) offers low through xhigh (no max). */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** A line the designer parked (todo.json) or queued (next.json): `at` is an ISO date. */
export type Todo = { at: string; text: string; /** Its category for the metrics (T213: core/categories.mjs), set by the PM or from the card's label; none on an older card. */ category?: string; /** Its card number, "T3", given once by the board server and kept as the line moves between To do and Queued. */ id?: string; /** Its images (D257), up to 4: paths from the data folder ("attachments/<name>.png"; .jpg, .webp or .svg, T200), the files kept by the board server. */ images?: string[];
  /** A Queued line the PM can't start yet, and why (`ringmaster next hold`); the board shows "Waiting: <reason>". `after`:
   *  the cards it waits for (`--after`, T116), shown above the reason with each one's state; `auto`: a hold the harness
   *  wrote itself (T104), after one running card. */ hold?: { reason: string; at: string; after?: string[]; auto?: { after: string; why: string } }
  /** The board question (Q#) this idea, or queued task (T251), was made from (T69): its answer is in question-answers.json. */ question?: string
  /** The loose study (study:<name>) this queued card was made for (T867, `next add --idea`). */ idea?: string
  /** The agent a New task card asks for (T407, T414, T645): 'agy' = Gemini, 'codex' = Codex, 'claude' = Claude; omitted = project/PM default.
   *  `ringmaster next take` copies it to taken.json, where `ringmaster team` reads it; Unqueue drops it (To do doesn't show one). */ agent?: WorkerAgent
  agentBy?: "designer"
  modelBy?: "designer"
  /** The model a New task card asks for (T408): e.g. 'opus', 'sonnet' on Claude, or 'gemini-4-neon', 'gemini-4-carbon'
   *  on agy; omitted for default. Copied to taken.json by `next take`, dropped by Unqueue. */ model?: string
  /** The effort level a New task card asks for (T408): omitted for default; 'max' is Claude-only. Copied to taken.json
   *  by `next take`, dropped by Unqueue. */ effort?: Effort
  /** The answered decide this card followed (T1030: `next add --decide`); taken.json keeps it. */ followed?: string }
/** Which idea each decide is on, once something followed from it or it followed another (T1030, <data>/idea-decides.json): ids only. */
export type IdeaDecides = Record<string, string>
/** The board's card numbers: the last handed out of each kind (T: to-dos and Queued lines, which keep theirs in todo.json
 * and next.json; Q: lines in people's own `next` in team-status.json; F: done lines), and Q and F numbers by their text. */
export type Ids = { last: { T: number; Q: number; F: number }; queued: Record<string, string>; done: Record<string, string> }

/** A model an idea's chat can be answered by (T900). */
export type ChatModel = 'opus' | 'sonnet' | 'fable';
/** A question the designer asked on the board (T49): `Q<n>` from board-ids.json's Q counter; `done` when they dismissed
 *  its answer (the board shows it muted for a day, then not at all). */
export type Question = { id: string; at: string; text: string; done?: string
  /** Its images (T80), as a to-do's: up to 4 paths from the data folder. */ images?: string[]
  /** Archived (T69): out of the list, in the archive (Archive, or Make an idea). */ archived?: string
  /** The idea (a To do's T#) it was made into (T69). */ idea?: string
  /** The task (a Queued card's T#) it was made into (T251, Make a task); a question takes one idea and one task. */ task?: string
  /** Dismissed (T69) with no answer, or before T1048: removed from the board, no archive; kept in questions.json. */ dismissed?: string
  /** Unarchived (T69): back in the Questions list, its answer read (not in Your work again). */ unarchived?: string
  /** The later of `read` and `opened` when their last response cleared them (T1031): a page a worker left before that was seen (core/board/unread.mjs). */ seen?: string
  /** They did something with its last answer, or dismissed it (T1048): out of For you; cleared by a response. Before T1048, opening it. */ read?: string
  /** Its last answer opened, in For you or its chat (T1048): no longer new, still in For you; cleared by a response. */ opened?: string
  /** Assess (T99): the To do idea (T#) this question asks a feasibility read on; its text was built by the server. */ about?: string
  /** Respond (T105): a response in the thread of this question (always the thread's first); it shows under it. */ followUp?: string
  /** Make an idea (T105): a turn asking the PM for an idea from this thread's last answer (the thread's first question);
   *  never shown; its reply becomes the idea (`idea` set on both), or `failed` when it can't. */ makeIdea?: string; failed?: string
  /** A chat started by the first message on a study with none (T1030): the study's name; the study is on this idea from then. */ onStudy?: string
  /** It came with the board page's or the app's key (T1042): only such a message starts a discovery worker. */ designer?: true
  /** The answered decide this chat began from, once something followed from it (T1030). */ fromDecide?: string
  /** Make a task (T251): as `makeIdea`, its reply queued as a card in Queued (`task` set on both). */ makeTask?: string
  /** Make a study (T406): as `makeTask`, its reply queued as a research card that says it is a study (`study` set on both). */ makeStudy?: string; study?: string
  /** A brainstorm (T339, D-T339): a thread on its own list, kept until dismissed or archived; making an
   *  idea or a task from it never archives it. */ brainstorm?: boolean
  /** A Discovery idea made from feedback reports (T821, core/feedback.mjs openIdea); its text says the same in words. */
  evidence?: { key: string; summary: string; reports: string[]; count: number; projects: string[]; releases: string[] }
  /** The + window's Feature choice, resolved when the thread starts. */
  featurePick?: FeaturePick
  /** The model picked in an idea's chat (T900), on its first question: it answers from the next reply on. */ chatModel?: ChatModel
  /** The model a response was asked of, when its idea had one picked (T900); a later pick doesn't change it. */ model?: ChatModel
  /** The ideas and tasks made from this answer of a brainstorm (T339; on the thread's question it answers, the first
   *  question for its own; a brainstorm sets no `idea` or `task`; T406: `studies` the same). */ ideas?: string[]; tasks?: string[]; studies?: string[]
  /** A brainstorm's Make turn (T339): the answered question in the thread it makes the card from. */ from?: string
  /** A Make turn from a picked option (T646): the option's text ("Task: rewrite T370…") and the answer's question it was picked on. */ option?: string; on?: string
  /** The answers' options used that settled its idea (T858: Park, Drop, and Decided from before T1027); the board gets them as `picks`. */ picked?: OptionPick[]
  /** A brainstorm's conclusion line (T406 step 2): the option the designer's last pick named (and their notes), or their
   *  own response marked as the pick (`from`: the response), or what Close with conclusion wrote. */ conclusion?: { text: string; at: string; from?: string }
  /** Closed with its conclusion (T406 step 2): out of the open list (archived too), its decided.md line B-<id>. */ closed?: string
  /** A Brainstorm's Fable reviews (T507, Start a job): each one started, `cap` its spending cap in dollars; its result is in
   *  question-answers.json under its id (`<Qn>-R<k>`); the board shows each with it (BoardReview). */ reviews?: BoardReview[]
  /** A Brainstorm's job limit in dollars once raised (T507: $10 until then), and how many times it was raised. */ jobLimit?: number; jobRaises?: number
  /** A Summarize to doc turn on brainstorm `makeConcept` (T508): its answer is a concept draft, never a card. */ makeConcept?: string }
/** The answers to board questions, by question id: the /ask turn's final reply, saved by the doorbell at turn end. */
export type QuestionAnswers = Record<string, { at: string; text: string; /** the Claude session that answered (the asker's or the PM's) */ session?: string
  /** "board" when no agent wrote it: the first line of a chat a decide began (T1030) */ by?: string
  /** the idea's name and where it stands, from the asker's reply (T864) */ name?: string; stand?: string
  /** a Fable review's result (T507, keyed by the review's id): `kind: "review"`, its real cost in dollars (past its cap
   *  too), its time, its cap, and `stopped` when its cap or the clock stopped it */ kind?: string; model?: string; cost?: number; ms?: number; cap?: number; stopped?: 'cap' | 'time'; failed?: boolean }>
/** A Brainstorm's review as the board shows it (T507): its result once back. */
export type BoardReview = { id: string; at: string; cap: number; answer?: { at: string; text: string; model?: string; cost: number; ms: number; stopped?: 'cap' | 'time'
  /** the call failed (an error, no review): its text says why */ failed?: true }
  /** still running: no result yet, started under JOBS.ms ago (one with neither didn't come back) */ running?: true }
/** A build guide in an answer (T1030, core/board/guide.mjs): its title and where in the answer's text it is; `digest` names its
 *  words as they are; `queued`: when the designer queued those words; `discarded`: when they took it out, its words gone. */
export type BuildGuide = { title: string; from: number; to?: number; digest?: string; queued?: string; discarded?: string }
/** A question as the board shows it: with its answer once there is one. */
export type BoardQuestion = Question & { answer?: { at: string; text: string; by?: string; /** the idea's name and where it stands (T864) */ name?: string; stand?: string; guide?: BuildGuide; /** the idea what was asked for is on (T1031) */ found?: string }
  /** The thread's responses (T105), oldest first, each with its answer once there is one. */ thread?: BoardQuestion[]
  /** What the model is doing on this turn while it waits (T899): "reading core/asker.mjs", "writing". */ activity?: string
  /** A Make an idea turn on it is being written (T105): when it was asked. */ writing?: string
  /** A Make a task turn on it is being written (T251): when it was asked. */ writingTask?: string
  /** A Make a study turn on it is being written (T406): when it was asked. */ writingStudy?: string
  /** What discovery workers make or made here (T1042), oldest first. */ work?: DiscoveryRun[]
  /** A chat's newest card of each kind made since the designer's last message in it (T1053), while it stands: that Make waits for the next message. */ madeSince?: { idea?: string; task?: string; study?: string }
  /** A discovery worker makes or made this chat a study since that message (T1042), and it stands: Make a study waits too. */ studySince?: true
  /** An idea's side threads (T869), oldest first; absent with none. */ sides?: SideThread[]
  /** The asker has asked the PM on this thread and waits on the reply (T444, an open ask in asker-asks.jsonl). */ asking?: true
  /** A Brainstorm's jobs' spend (T507): the finished reviews' real cost, its limit, and what's left. */ jobs?: { spent: number; limit: number; left: number }
  /** A Brainstorm's concept drafts (T508, Summarize to doc), oldest first. */ concepts?: BoardConcept[]
  /** The answers' options picked: to make a card (T646), made (`card`) or being written; or to settle the idea (T858). */ picks?: OptionPick[] }
/** An answer's option picked to make a card (T646), or to park or drop its idea, or on an old answer decide it (T858: done as it's pressed,
 *  so no `card` or `writing`): `on` the answer's question, `option` its text. */
export type OptionPick = { on: string; option: string; make: 'idea' | 'task' | 'study' | 'park' | 'drop' | 'decided'; at: string; card?: string; writing?: true; /** the discovery worker's run that makes it (T1042) */ run?: string }
/** What a discovery worker makes or made in a chat (T1042, core/discovery.mjs), a round each: `ask` the message, option or Refine
 *  it was asked in, `name` its page. `full`: how many are made at once, while it waits for one of them; `why`: why it stopped;
 *  `url`: its page, one that stopped at its hour too when it had one. */
export type DiscoveryRun = { id: string; ask: string; kind: 'prototype' | 'research'; title: string; name: string; round: number; state: 'waiting' | 'running' | 'done' | 'stopped'; at: string
  startedAt?: string; endedAt?: string; full?: number; why?: string; url?: string; note?: string
  /** the designer stopped it, so its end is no news (T1031) */ pressed?: true }
/** A concept draft as the board shows it (T508): being written, back (`draft`, shaped by core/knowledge.mjs draftOf, and
 *  `slug` from its title), or lost (never came back); `save` once Saved (<data>/concepts.json's entry): waiting on the
 *  PM, then `saved` (private: in <data>/knowledge/) or `branch` (public: on knowledge/<slug>), or `error`. */
export type BoardConcept = { id: string; at: string; writing?: true; lost?: true; draft?: { at: string; text: string }; slug?: string
  save?: { slug: string; at: string; question?: string; saved?: { at: string; rel: string; file?: string; commit?: string }; branch?: { at: string; name: string; commit?: string }; error?: string } }

/** One thing the designer did on the board that the PM must hear of (parking or dropping a to-do is not). The board appends it to bell.jsonl as one JSON line (with its newline, in one
 * write) after it has written the file the change belongs in; the doorbell (doorbell/) wakes the PM with it, once.
 * `text` is the item's or the line's text as the designer sees it; `whose` the person whose queue it is ("PM", "eng1"). */
export type Bell = { /** The format's version (1); fields are only added, a removal or rename bumps it. */ v?: number; at: string } & (
  /** answered a decide, look or run item (the answer itself is in decisions-answers.json); an empty `text` withdrew the answer.
   *  `images` (T396): the images sent with it, absolute paths (also in decisions-answer-images.json); an answer from
   *  before T396 (T382, a look's Needs work) has them in `text`, its last line "Images: <absolute paths>" */
  | { kind: 'answer'; id: string; text: string; images?: string[]; /** Needs work on a paired look (T325): the decide it was `for`, withdrawn with this answer, not answered */ withdrew?: string;
      /** Pressed on the open board page (T763, T782): the decide's option it is, the project, the card the decide's id
       *  names, that card's digest as the page showed it, the whole question's (T885, core/knowledge-docs.mjs
       *  questionDigest), whether the decide changed under the page, and, on a Merge or Yes to a rule change's
       *  question, the digest of the rule and its old and new words (T895, pressDigest) */
      designer?: true; option?: string; project?: string; card?: string; cardDigest?: string; question?: string; decideChanged?: true; ruleDigest?: string }
  /** queued approved work for the PM (added to next.json); `id` is the card's number: the to-do's when it was queued from
   *  one, a New task's (T251), or a Make a task reply's (T251, with `question`) */
  | { kind: 'next'; text: string; id?: string; /** the line's images, as absolute paths, when it has any */ images?: string[]; /** the board question it was made from (T69) */ question?: string; /** worker agent chosen on the board ('agy' = Gemini, 'codex' = Codex, 'claude' = Claude) */ agent?: WorkerAgent; /** worker model chosen on the board (T408) */ model?: string; /** worker effort chosen on the board (T408) */ effort?: Effort
    /** a Make a study reply's card (T406): queued with the research category, so the doorbell still rings it */ study?: boolean }
  /** pressed Start on a to-do (taken off todo.json; this line carries it) */
  | { kind: 'start'; text: string; id?: string; images?: string[]; question?: string }
  /** took a queued line off someone's queue and back onto the to-do list */
  /** Approvals given without a touch, confirmed with one (T803): `text` names them, `press` is its row in the press record */
  | { kind: 'confirm'; text: string; press?: string }
  | { kind: 'cancel'; text: string; whose: string; id?: string; /** the project the card came off (T782 round 4): a pick matches a cancel by project and card */ project?: string }
  /** changed a To do line's text (`text` is the new one) */
  | { kind: 'edit'; id: string; text: string; list: 'todo'; images?: string[]; question?: string }
  /** answered a watchdog alarm (a watch.json run) "Not now": `text` is its title; it stays hidden while it is the same,
   *  and shows again when it clears and comes back (the PC-down item: its next down spell) */
  | { kind: 'dismiss'; id: string; text: string }
  /** a member's question or blocker (core/report.sh writes it beside the inbox line): `who` is the member, `said` which */
  | { kind: 'member'; who: string; said: 'question' | 'blocked'; text: string }
  /** pressed Nudge on Queued line `id` (D272): it moved to the top of next.json and its hold was cleared; start it next */
  | { kind: 'nudge'; id: string; text: string }
  /** asked question `id` on the board (T49): the doorbell rings it as an /ask turn and saves the turn's final reply */
  | { kind: 'question'; id: string; text: string; /** its images, as absolute paths (T80) */ images?: string[]; /** an Assess question's idea (T99) */ about?: string
    /** a response in this question's thread (T105): `text` carries the thread before it */ followUp?: string
    /** a Make an idea turn on this question's thread (T105): `text` asks for the idea */ makeIdea?: string
    /** a New brainstorm (T339) */ brainstorm?: boolean
    /** a Make a task turn on this question's thread (T251): `text` asks for the task */ makeTask?: string
    /** a Make a study turn on this question's thread (T406): `text` asks for the study */ makeStudy?: string }
  /** pressed "Prep next release" on the release warning `id` (T61): plan and ready `version` (`count` lines), or say why
   *  not; `text` is the warning's title */
  | { kind: 'release-prep'; /** before T635: the warning's id (W-release) */ id?: string; text: string; version: string; count: number }
  /** pressed Release (confirmed) on the release dialog (T87): the designer's go for `version` (`count` lines). Its
   *  unlanded items were moved on to `to` (`moved`) and it is ready: tag it on main, push the tag, then run
   *  `ringmaster release tagged <version>` (D319); `planned` is the number it had in the plan if the cut changed it */
  | { kind: 'release-go'; version: string; count: number; text: string; /** the tag command (D319); "" while `mac` */ command: string; moved?: string[]; to?: string; planned?: string;
      /** T511 r1: its Mac run (link, else workflow and branch) is going: no tag until the check-in says it passed */ mac?: string }
  /** pressed Deploy (confirmed) on a released version (T170): the PM runs `command`, `ringmaster release deploy <v>`
   *  (T216: the config's `deploy` in a worktree at the tag; it stamps deployed or deploy-failed itself). */
  | { kind: 'deploy-go'; version: string; text: string; command: string }
  /** the landing queue (T517, core/suite.mjs) sent a queued card back (a failed check, a conflict, a red test) or its
   *  guard refused it and it left the queue: `text` says what stopped it and what to do */
  | { kind: 'worker-harness'; text: string }
  | { kind: 'held-merge'; id: string; text: string }
  /** Needs work on a study card in Studies (T406): `text` is the designer's words; `round` the round it goes back for
   *  (from the board's study record), `card` the card that made it when publish recorded one; `images` (T396) absolute
   *  paths. Nothing is on the queue for it, so nothing is cleared. */
  | { kind: 'study'; name: string; title: string; text: string; url: string; round: number; card?: string; source?: string; images?: string[] }
  /** A run item answered Done whose `verify` failed or timed out (T434, core/board/actions.mjs verifyRun): `text` is
   *  "<id> answered Done, but its check failed: <first line of output>"; `verify` the command that ran. The answer
   *  stands (a routine one is still cleared); this rings the PM on its own. */
  | { kind: 'run-verify-failed'; id: string; text: string; verify?: string }
  /** A note the designer sent from card `id`'s chat (T452, core/card-note.mjs): the PM's copy, never its delivery. `text`
   *  is its first 200 characters; `delivered` where it went: sent to the member, held for a Wake, kept on the card (no
   *  builder yet), or to the PM (the card's done is in its review: Needs work from the card chat). A plain note rides the
   *  digest; a scope change or a `pm` one rings. */
  | { kind: 'card-note'; id: string; member: string | null; text: string; scope: boolean; delivered: CardNoteStatus }
  /** Save on a Brainstorm's concept draft (T508): draft `id` from brainstorm `question`, to be saved as knowledge/<slug>.md
   *  where `project` keeps its concepts (`where`); `text` the designer's (maybe edited) concept, also in concepts.json.
   *  The PM runs `ringmaster concept save <project> <slug>`; Save is the designer's go to merge it. */
  | { kind: 'concept'; id: string; question: string; project: string; slug: string; where: 'public' | 'private'; text: string }
  /** an idea parked, dropped or picked up (T535): `text` says it whole, with its reason and the queued cards that left
   *  Queued or went back (each of those rings its own `cancel` or `next` line too) */
  | { kind: 'idea'; id?: string; uid?: string; how: 'later' | 'no' | 'pickup' | 'approve' | 'proceed' | 'change' | 'drop' | 'join' | 'unjoin'; text: string; cards?: string[]; /** What was joined to `id`, or taken out of it (T1031). */ from?: string }
)

/** One line of a member's inbox (core/report.sh). `hash` comes with `done`. `answer` is the PM's reply (core/reply.mjs):
 *  it marks the member's question or blocker before it answered, unless it is a harness `notice` or a `cardNote` (T452:
 *  a card-chat note, or the held notes a Wake sent, `wake`), which answer nothing. */
export type InboxLine = { at: string; kind: 'progress' | 'done' | 'rebased' | 'blocked' | 'question' | 'answer' | 'ack'; text: string; end?: boolean; hash?: string; branch?: string; notice?: string; back?: boolean; stop?: boolean; cardNote?: boolean; wake?: boolean }
/** A sub-agent the PM started, while it runs. */
export type Agent = { type: string; description: string; at: string }
/** What the watchdog saw (core/watchdog.mjs): each person's state, the run items it raises for the silent ones, the
 * PM's running sub-agents and how many team builds run. */
export type Watch = { at?: string; people?: Record<string, { state: string; lastSeen: string | null; alive: boolean; branch?: string; busy?: true; job?: string; /** The added computer its job is on, by name (T988). */ on?: string; /** Its job on the PC, or on that computer (T329): what the board's box needs for its line (core/board/waiting.mjs jobLine). */ pcJob?: PcJob; /** Its job's link to the PC dropped (T284): `job` says "lost the PC after 41 min". */ lost?: true; /** Parked by the PM (ringmaster status --park, T101): why. */ parked?: string; /** A park naming queue items that have all gone (answered or withdrawn, T628): their ids; it no longer counts as parked. */ parkGone?: string[]; /** Its ended job was stopped at its limit (T628). */ limit?: true; /** On Antigravity (T235) or Codex (T645): its agent, and the weekly allowance left ("Gemini 72% left", "Codex 64% left"). */ agent?: 'agy' | 'codex'; allowance?: string }>; runs: Run[]; agents?: Agent[]; builds?: number; /** The slots `ringmaster heavy` jobs hold now (T121). */ slots?: HeldSlot[]; /** Codex runs by card, and the usage limit while it holds (T195, core/codex.mjs summary): absent when no card has run Codex. */ codex?: CodexWatch }
/** T195: each card's Codex runs used of its budget, and the account's usage limit while it holds (`resetsAt` ISO; `card` the run that hit it). */
export type CodexWatch = { cards: Record<string, { used: number; budget: number }>; limit?: { resetsAt: string; card: string } }
/** A slot held by a `ringmaster heavy` job (T121): its label, kind, machine, since when, and the member whose worktree started it. */
export type HeldSlot = { pid: number; label: string; kind: string | null; machine: string; /** The name of a computer that was added (T988). */ on?: string; since: string; member: string | null }

/** What a worktree shows right now, read from git every few seconds. Times are seconds since the epoch. */
export type Pulse = { commitAt: number; branch: string; subject: string; dirty: number; editedAt: number }
export type Live = { at: number; trees: Record<string, Pulse>; /** By a person's `proc` pattern: how many such processes run now, and for how long the oldest has (seconds). */ procs?: Record<string, { n: number; secs: number }>; /** By a person's tag: tokens on the current item, when their session's transcript last moved (seconds), and what its live Claude is doing (T348: Claude Code's status, "busy" mid-turn, "shell" running a Bash call, "idle"; absent with no live Claude). */ sessions?: Record<string, { tokens: number; at: number; status?: string }>; /** The PM's vitals, fresh each pulse (null: no PM running, or unreadable). */ pm?: PmVitals | null }
/** The PM's vitals for the header (T31): its state, since when (ms; the timer counts from it, D274), its context in
 *  tokens (null when the transcript can't be read), and its conversation's cost so far in $ (D303; null when a model is
 *  unpriced or the transcript unreadable). */
export type PmVitals = {
  /** `down` (T172): no PM session while a forced restart runs or has just ended (its `since` is the press) */
  state: 'working' | 'idle' | 'waiting' | 'down'; since: number; tokens: number | null; cost: number | null
  /** Which harness runs the live PM ("claude" | "agy"); absent from older servers. */
  harness?: PmHarness
  /** The resolved model the live PM runs on, when known. */
  model?: string
  /** T50: how many times this session has been compacted (core/pm-compactions.mjs), still counted and sent with the vitals; T150: it no longer offers Restart, which is red only */
  compactions?: number
  /** T50: the newest restart from the board and how far it got (core/pm-restart.mjs); null when none was pressed */
  restart?: PmRestart | null
  /** T172: the PM is stuck, so the board offers Restart anyway (core/pm-restart.mjs, stuckOf); absent when it isn't */
  stuck?: PmStuck
}
/** A PM-capable harness (core/pm-config.mjs). */
export type PmHarness = 'claude' | 'agy' | 'codex'
/** A worker's agent (T407, T645): Claude Code, Antigravity (Gemini) or Codex. */
export type WorkerAgent = 'claude' | 'agy' | 'codex'
/** Default worker harness setting (T414, T645, core/pm-config.mjs): 'pm' = match PM, or a worker agent. */
export type WorkerHarness = 'pm' | WorkerAgent
export type FeaturePick = { agent: WorkerAgent; model?: string; effort?: Effort }
/** The configured PM harness, model, and effort (<data>/settings.json `pm`, else machine config `pm`, else claude). */
export type PmConfig = { harness: PmHarness; model?: string; effort?: Effort }
/** Which PM-capable harnesses are installed on this machine (core/pm-config.mjs). */
export type Harnesses = { claude: boolean; agy: boolean; codex?: boolean }
/** Why the PM is stuck (T172): at a prompt or dialog 5 minutes (`since` it began, ms; `what` it waits on, "" when unknown;
 *  `dialog`: an AskUserQuestion), or an `asked` restart no doorbell picked up (`since` the press). `handoffAt`: when
 *  PM-HANDOFF.md was last written (ms; null when there is none): what the PM did after it is lost in a restart. */
export type PmStuck = { why: 'prompt' | 'unpicked'; since: number; what: string; dialog: boolean; handoffAt?: number | null }
/** A restart of the PM from the board (T50), written by the board (`asked`) and then by the doorbell
 *  (doorbell/hooks/restart.ts) as it goes: waiting for the PM between turns, the handoff turn, the /clear, and the end.
 *  `at`: the press (ISO); `updated`: the last step's time; `why`: what stopped it. */
export type PmRestart = {
  at: string; updated: string; step: 'asked' | 'waiting' | 'handoff' | 'restarting' | 'ending' | 'opening' | 'done' | 'stopped'; why?: string
  /** T172, Restart anyway: carried out by the board, not the doorbell (core/pm-restart.mjs, forceRestart): `ending` the
   *  stuck PM's Claude (SIGTERM, SIGKILL after 10 s), `opening` a fresh `ringmaster pm` window, then `done` or `stopped`.
   *  `unit`: the fresh window's systemd unit, once it opened */
  forced?: true; unit?: string
  /** T954, Start the PM: opened with no PM running, so nothing was ended (`ending` passes at once) */
  start?: true
}
/** What the board shows beside the people: the PM's running sub-agents, each person's latest inbox line, and how many team builds run. */
export type Extra = { agents: Agent[]; inbox: Record<string, { at: string; kind: string; text: string }>; builds: number }

/** The harness copy in use (written by `ringmaster sync`): its hash, when it was last checked, and any failure. */
export type Sync = { hash?: string; commit?: string; ok?: boolean; error?: string; at?: string }

// ---- The board server (`ringmaster board`, core/board/) and its page ----
// One writer: the server alone writes the data files and bell.jsonl; the page only reads state and posts actions.
// Every endpoint takes `?project=<name>` (a registered project's config name); left out, the first registered project.
//   GET  /api/state            BoardState
//   WS   /api/live             LiveMessage: first the page's `key` (T566), then a fresh `state` whenever a data file changes, a `pulse` every few seconds
//   POST /api/action           a BoardAction as JSON; replies ActionReply. A page that asks to wait gets a 409, nothing done,
//                              when its key's socket is gone: it sends the action again with its new key (T885)
//   GET  /api/computers/asking AskingReply: the computers that ask to join (T987)
//   POST /api/computers/approve  { id, code, projects, signed? }; 428 { sign: Sign } first, then { ok }
//   POST /api/computers/refuse   { id }; replies { ok }
//   POST /api/computers/remove   { id, browsers? }; replies { ok } (T989)
//   GET  /join, POST /api/join a new computer's page and its one request (T987): text, for a terminal; core/board/server.mjs
//   GET  /api/hello            Hello: takes no project, and answers with none (T955)
//   GET  /api/repos            ReposReply: the folders that could be a project (T959)
//   GET  /api/devices          DevicesReply: the phones approved to open the board (T957)
//   POST /api/devices/remove   { id }, one of those; replies DevicesReply
//   POST /api/app-push         the iPhone app's own notifications (T1006): AppPush; replies { ok, key }, whether this
//                              computer has an Apple key
//   GET  /api/computers        ComputersReply: the PC and the Mac, and what adding one needs; ?line=linux|mac: JoinLineReply (T991)
//   POST /api/add-project      AddRequest, one of those; replies { ok, project, warning?, commit? } or an AddRefusal
//   POST /api/upload           a to-do's image, its bytes as the body; replies UploadReply (core/board/server.mjs has the limits)
//   GET  /api/attachment?path= a to-do's image, by its path in `Todo.images`

/** What a Ringmaster is (T955, GET /api/hello), whether or not it has a project. */
export type Hello = {
  /** Its harness release's hash, or null from a checkout; a board state's `version`. */
  version: string | null
  /** The release tag behind it ("v0.61.0"), or null. */
  release: string | null
  /** The computer it runs on: the name chosen at setup (T961), else its host name's first part. */
  computer: string
  /** The machine's levain theme, as in a board's state. */
  boardTheme: string | number | null
  projects: { name: string; pmRunning: boolean }[]
}

/** The git repos on the board's computer (T959, GET /api/repos): those in `where`, each with the name of the project it is
 *  on this board, or null when it can be added; that one has `settings` when it was set up before, and `runsOn` when they
 *  name another computer (T961). `ask`: this computer has no name yet, and this is the one to offer ("" for none). */
export type ReposReply = { ok: true; computer: string; where: string; ask?: string; repos: { folder: string; project: string | null; settings?: boolean; runsOn?: string }[] }
/** A project to add: `computer` names this computer, for a new project while it has no name; `anyway` adds one that runs on
 *  another computer; `agree` says yes to the commands an AddRefusal listed. */
export type AddRequest = { folder: string; computer?: string; anyway?: boolean; agree?: string }
/** Why it wasn't added. A repo that brings commands Ringmaster would run (T975) has them in `commands`, each with when it
 *  runs, and `agree`, the code to send back for a yes to exactly those. */
export type AddRefusal = { ok: false; error: string; commands?: { when: string; run: string }[]; agree?: string }

/** The phones approved to open the board over Tailscale (T957, GET /api/devices). `host`: its address there, "" when it has
 *  none. `seen` is written every few minutes at most; `here` marks the one asking. `app`: it's the iPhone app. `notify`: it
 *  asked for notifications (T1006). `inApp`: a browser on a phone whose notifications the app shows. `appleKey`: this
 *  computer has the Apple key the app's are sent with. `replaces`, for the app that asks: the browsers its own stand in for. */
export type DevicesReply = { ok: true; host: string; appleKey?: true; devices: { id: string; name: string; added: string; seen: string; here: boolean; app?: true; notify?: true; inApp?: true; replaces?: string[] }[] }
/** What the app says of its notifications: where Apple finds it (`sandbox`: Xcode put it on the phone) and which approved
 *  browsers are on the same phone (left out: those it said before); or that it wants none for now. */
export type AppPush = { token: string; sandbox: boolean; replaces?: string[] } | { off: true }

/** A computer that runs jobs for this one (T991). `old`: set up by hand, before Add a computer. `state`: "unknown" when it
 *  is reached through another computer, so whether it answers can't be told. The rest are for one approved on the board
 *  (T987, T988): "trying" while its trial runs, "failed" when a check or the trial went wrong, "unchecked" with no trial yet,
 *  "unapproved" when its approval's signature doesn't check out, "unused" for a Mac, which gets no jobs. `why`: the reason
 *  it failed. `jobs`: running first, then those waiting, each in the board's words. `trial`: what it found there (`memory` in
 *  GB); `kinds`: how many of each kind the designer wants at once; `most`: of all kinds together. "removing" (T989): Remove
 *  was pressed and studio hasn't been refused there yet; `tried` is what its last try found ("refused": once, so one more
 *  try has to agree; "key": studio can't use its own), and `jobs` those still being stopped. `browsers`: the approved ones on
 *  that same computer. `bare`: an added Mac, which never got a project's login or code. */
export type Computer = {
  id: string; name: string; old?: true; bare?: true; why?: string
  state: 'ready' | 'busy' | 'off' | 'unreachable' | 'unknown' | 'trying' | 'failed' | 'unchecked' | 'unapproved' | 'unused' | 'removing'
  jobs: { line: string; project?: string }[]; projects: string[]
  trial?: { threads: number; memory: number; kinds: Record<JobPlace, { ok: boolean; why?: string }> }; kinds?: Record<JobPlace, number>; most?: number
  tried?: 'not yet' | 'in' | 'off' | 'key' | 'refused'; browsers?: { id: string; name: string; here?: true }[]
}
/** The kinds of job an added computer can take. */
export type JobPlace = 'suite' | 'build' | 'capture'
/** One thing that has to be right before a computer can be added, and why it isn't. `fix`: what puts it right,
 *  when it isn't that check's usual way. */
export type ComputerCheck = { id: 'tailscale' | 'phone' | 'passkey'; ok: boolean; why?: string; fix?: { say: string; run: string } }
/** GET /api/computers (T991). `computer`: the board's own; `host`: its Tailscale address, "" when it has none. `removed`: the
 *  computers removed within the hour (T989); `answers`: a server still answered there, though studio's key opens nothing. */
export type ComputersReply = { ok: true; computer: string; host: string; checks: ComputerCheck[]; computers: Computer[]; removed?: { id: string; name: string; at: string; answers: boolean; bare?: true }[] }
/** GET /api/computers/asking (T987). `key`: its SSH server's, as a fingerprint; `left`: how many wrong codes it still takes;
 *  `had`: the projects it was approved for before, `changed` when it had another key then. `ended`: those over lately. */
export type AskingReply = { ok: true; projects: string[]; asking: Asking[]; ended: { id: string; name: string; address: string; reason: AskEnd; at: number; had: string[] }[] }
export type Asking = { id: string; name: string; address: string; system: string; account: string; key: string; at: number; ends: number; left: number; had: string[]; changed?: true }
/** `unsaved`: refused, but the day it can't ask again couldn't be saved. `board`: the board doesn't know the request. */
export type AskEnd = 'approved' | 'refused' | 'unsaved' | 'tries' | 'timeout' | 'again' | 'left' | 'board'
/** GET /api/computers?line= (T991): the line to paste on a new computer, or why there is none and what to do. */
export type JoinLineReply = { ok: true; line: string } | { ok: false; error: string; fix?: string }

/** A registered project, for the switcher (shown only when there is more than one). In `projects`, each carries its
 * alert marks (core/board/state.mjs `alerts`): its Your work items the designer hasn't viewed (T252), and those blocked plus the alarms. */
export type Project = { name: string; root: string; waiting?: number; blocked?: number; /** Its PM or any member is mid-turn now (core/board/state.mjs `working`). */ working?: boolean }

/** One `done` line on the Completed tab, placed in the release it shipped in (core/board/completed.mjs). */
export type DoneLine = {
  text: string
  /** Its card number, "F12". */
  id?: string
  /** The commit named in the line, when it is a real one. */
  hash?: string
  /** The release tag ("v0.12.2"), or null for not released yet. */
  release: string | null
  /** How it was placed: by its hash's first tag, by the release line above it in `done`, or neither (not released). */
  by: 'hash' | 'position' | 'none'
  /** The task's time, tokens and cost, when the first task ID the line names has them. */
  stats?: TaskStats
}
/** `fresh`: input + cache write (T177); files from before T177 lack it. */
export type Tokens = { input: number; output: number; cacheWrite: number; cacheRead: number; fresh?: number }
/** A finished task's time, tokens and cost (core/stats.mjs, T40): <data>/stats/<ID>.json, written by report.sh's done
 * or `ringmaster stats backfill`; each round also one line of <data>/stats/<ID>.rounds.jsonl (T472), from the members' transcripts (never the PM's). Times are ms; cost is $ (null when a
 * model has no price in core/stats.mjs's PRICES). */
export type TaskStats = {
  v: 1
  id: string
  /** The members whose sessions were handed the task. */
  members: string[]
  sessions: number
  /** From the PM's first message handing the task over, to the done. ISO. */
  from: string
  to: string
  wallMs: number
  /** The gaps under 5 minutes between consecutive transcript lines. */
  activeMs: number
  tokens: Tokens
  models: Record<string, { tokens: Tokens; cost: number | null }>
  cost: number | null
  /** The date of the price table used. */
  pricesAt: string
  /** 'merge': the last round a merge appends to stats/<ID>.rounds.jsonl (T472), never in <ID>.json. */
  source: 'done' | 'backfill' | 'merge'
  /** When it was worked out. */
  at: string
  note?: string
}
/** Stats added up for a release (each task once, at its newest line). `costUnknown`: tasks left out of `cost`. */
export type StatsTotals = { tasks: number; wallMs: number; activeMs: number; tokens: Tokens; cost: number; costUnknown: number }
/** A release on the Completed tab, newest first. */
export type Release = {
  tag: string
  /** The tag's date, YYYY-MM-DD. */
  date: string | null
  /** The heading when the group holds older tags no line was placed in ("v0.6.1 and earlier"), and those tags. */
  label?: string
  includes?: string[]
  /** Done lines placed in it. */
  count: number
  /** Days since the previous group's release; null for the oldest. */
  gapDays: number | null
  /** Its lines' task stats, added up; absent when none has any. */
  totals?: StatsTotals
  /** The designer's decisions answered in its window, by how they stood to the PM's rec (T42); absent when none. */
  decisions?: DecisionCounts
}
/** How the designer's answer stood to the PM's recommendation (core/ledger.mjs bucketOf): the option the rec named,
 * another listed option, or their own words. */
export type Bucket = 'with' | 'against' | 'own'
/** Decisions counted by bucket; `none`: no rec on record (answered before T42 and not backfilled). */
export type DecisionCounts = { with: number; against: number; own: number; none: number }
/** One answered decide item from the ledger (decided.md), placed in the first release tagged after it was answered. */
export type Decided = {
  id: string
  /** The day it was answered, YYYY-MM-DD; `at` the time, when the board's bell line has it. */
  date: string
  at?: string
  title: string
  answer: string
  rec?: string
  bucket?: Bucket
  release: string | null
}
/** A branch's pull request on the dev repository (T321, core/pr.mjs): `checks` is both required checks in one word. */
export type PullRequest = { branch: string; number: number; url: string; state: 'open' | 'merged' | 'closed'; checks: 'pass' | 'fail' | 'pending'; title?: string }
/** Metrics' Pull requests (T321; T541 moved them from the Releases page): PRs opened and merged, and releases, for today, this week and this month; the last few PRs. */
export type PrCounts = { counts: { label: string; opened: number; merged: number; releases: number }[]; recent: PullRequest[] }

/** One local day of the Month screen (T471, core/board/month.mjs dayOf), from that day's rows (usage-days/<day>.json). */
export type MonthDay = {
  day: string
  /** A day file exists (and could be read). */
  recorded: boolean
  sessionHours: number
  /** The most distinct sessions replying in one 10-minute slot. */
  peak: number
  /** Tokens (every kind) by model family. */
  tokens: Record<string, number>
  /** Cost by model family; null when every row of that family is unpriced. */
  cost: Record<string, number | null>
  pmCost: number
  memberCost: number
  /** Rows with no project: their session-hours and tokens. */
  noProject: { sessionHours: number; tokens: number }
  /** Replies with no price (Codex, Gemini): out of both sides of cost per session-hour. */
  unpriced: number
  /** The median reply's context bucket: its edge and the next (null above the last). */
  ctxMedian: [number, number | null] | null
  /** Session-hours of the priced rows: cost per session-hour's divisor. */
  pricedHours: number
  /** Priced cost ÷ priced session-hours; null under 5 priced session-hours. */
  costPerHour: number | null
  flagged: boolean
  /** A flagged day's model family with the most cost, and its card with the most cost (null when no row names one). */
  mainModel?: string | null
  topCard?: { id: string; cost: number } | null
  /** Cards finished that day (taken.json `finished.at` as a local day, closed cards out), by project (T495). */
  cards?: Record<string, number>
}
/** A card finished in the Month window (T495): its local finish day and its stats' member cost (null: no stats or no cost). */
export type MonthCard = { id: string; project: string; day: string; cost: number | null }
/** GET /api/month?end=YYYY-MM-DD (T471): the 30 local days ending on `end`, oldest first; or ?month=YYYY-MM (T495). */
export type MonthReply = {
  end: string
  days: MonthDay[]
  /** The window's median cost per session-hour (flagged = above 1.5 times it). */
  median: number | null
  /** The earliest day file's date. */
  since: string | null
  /** With `?month=YYYY-MM` (T495): that calendar month, up to today in the month under way. */
  month?: string
  /** The window's finished cards, by day (T495). */
  cards?: MonthCard[]
  /** Member cost per card over the window: median, nearest-rank p90 (null under 10 priced cards), cards with a cost and without. */
  cardCost?: { median: number | null; p90: number | null; priced: number; unknown: number }
  /** The earliest card finish day in any project: days before it have no card record. */
  cardsSince?: string | null
}

/** One local day of a project's done to main (T525, core/board/landed.mjs landedDays): the cards whose PR merged that
 *  day; medians over the measured ones (a known done→main); the rest skipped. */
/** Done to main over a set of cards (T525): cards landed, those with a done time (`measured`), the median minutes from
 *  done to main and median rounds over them (null when none), and the rest (`skipped`). `recorded` false: before the
 *  project's first launch, so unknown, not zero. */
export type LandedSum = {
  recorded: boolean; landed: number; measured: number; minutes: number | null; rounds: number | null; skipped: number
  /** T533: done to main's slowest tenth (nearest-rank p90, minutes); null under 5 measured cards. */
  tenth: number | null
  /** T533: the split at the designer's go (the card's queuedAt on the landing queue's log): medians of done to go and go
   *  to main over the measured cards with a go (`measured`); `noGo`: measured cards with none (landed before the log);
   *  `badGo` (T550): measured cards whose go is before their done or after their merge (no usable go time). */
  split: { measured: number; noGo: number; badGo: number; doneToGo: number | null; goToMain: number | null }
}
export type LandedDay = LandedSum & { day: string }
/** GET /api/landed?project= (T525): the project's days (Month's window), its releases oldest first, its baseline day,
 *  and `since`, its first launch (ISO; null when none). */
/** T533 `waiting`: the live landing queue's cards waiting longer than the config's `landingStuckMins` (`limit`), longest
 *  first: what each waits on (pc, checks, reviewer, member), since when, and for how many minutes. */
export type LandedReply = { name: string; today: string; since: string | null; baseline: LandedDay; days: LandedDay[]; releases: (LandedSum & { version: string })[]
  waiting: { limit: number; cards: { code: string; on: string; since: string; mins: number }[] } }

export type Completed = {
  /** PRs and releases per day, week and month (T321); absent for a project with no dev repository and no PR. */
  prs?: PrCounts
  releases: Release[]
  /** Every done line, in `done` order (newest first). */
  lines: DoneLine[]
  /** The task stats of the lines not released yet, added up; absent when none has any. */
  unreleasedTotals?: StatsTotals
  /** The designer's decisions, oldest first, each with its release (T42); and those not released yet, counted. */
  decisions?: Decided[]
  unreleasedDecisions?: DecisionCounts
  stats: { releases: number; averageGapDays: number | null; unreleased: number; placed: number; total: number }
}

/** A card's stage (core/board/progress.mjs): Queued → Briefed → Building n/m → Review → Checks → For you → Landing → Merged. */
export type Stage = 'queued' | 'briefed' | 'building' | 'review' | 'checks' | 'you' | 'landing' | 'merged'
/** A card's PR checks while it's at Checks (T494): running (`pending`: those still to pass), passed, or failed (`failed`: which); `pr`: its number. */
export type StageChecks = { state: 'running' | 'passed' | 'failed'; failed: string[]; pending: string[]; pr?: number }
/** Usual minutes per stage (T834); `tiers` holds only the tiers with enough history. */
export type Estimates = { building: number; review: number; checks: number; landing: number; tiers: Record<string, number> }
/** A card's status facts (T510): see Progress['facts']. */
export type StatusFacts = { waiting?: { on: string; card?: string; versions?: string[] }; running?: string; last?: { text: string; at?: string }; round?: number; doneAt?: string; reviewed?: string; suite?: string; at?: string; since?: string; item?: { kind: 'look' | 'decide'; at?: string }; going?: string }
/** Progression (D277, D286, T33), every stage read from a harness fact. */
export type Progress = {
  /** Each work card's stage, by its code; `who` is the member that owns it (its brief, its `now`, or its inbox: T72);
   *  `step`/`steps` while Building; `since`: the first send-back (`ringmaster reply --back`) after the member's last
   *  done, when that made it Building again; `checks` at Checks: its PR's checks (T494); `outside`: a session
   *  outside the pool builds it, `who` its name (T852); `nobody`: taken over 30 min ago and no one is on it, so it
   *  reads Not started (T784; its stage stays queued or briefed). */
  stages: Record<string, { stage: Stage; who?: string; outside?: true; nobody?: true; step?: number; steps?: number; since?: string; checks?: StageChecks }>
  /** Cards taken from the queue (taken.json) and not finished yet (merged, named in a `done` line's final parenthetical,
   *  or closed with `ringmaster next close`): drawn in In progress, as their member's card or their own (T127). */
  started: { id: string; text: string; at: string; tier?: string }[]
  /** Each member's codes (In progress cards lead with all of them): its brief's, then the run its `now` starts with. */
  members: Record<string, string[]>
  /** Each card's status facts (T510, core/board/progress.mjs factsOf), read by its status line (core/board/status-line.mjs):
   *  Building, its member's last progress line; Review, its last done's time, the latest review file since (round, time);
   *  Checks, the suite's state, when they started or ended; For you, the item's kind and asked time. On any, `going`: when its Good or Merge was pressed, while
   *  that waits for the PM's turn to end (T1080, state.mjs goingCards). */
  facts?: Record<string, StatusFacts>
  /** The started cards no member's card carries (T127, core/board/onecard.mjs): each is In progress's own card. */
  alone?: { id: string; text: string; at: string; tier?: string }[]
}
/** A queued card in short (T1051): its brief's title, none without a brief, and what it waits for, in one word: `next` is
 *  the first that can start, `place` the limit on harness cards, `other` a hold that names nothing. */
export type QueueCard = { title?: string; wait: { on: 'next' | 'ready' | 'you' | 'cards' | 'version' | 'place' | 'other'; cards?: string[]; version?: string } }
/** One version in the PM's release plan, releases.json (core/release.mjs). Items are task IDs, done-line card numbers
 * (F12) or commit hashes. A planned version's number is a forecast, renumbered from its items (D278); ready freezes it
 * and the map's Release details read ready (T636: no "Cut <version>" in Your work); tagged once the designer's go has tagged it. */
export type PlannedRelease = { version: string; items: string[]; notes?: string; status: 'planned' | 'ready' | 'tagged'; at?: string
  /** Held open (Keep adding, T307): a planned version new work joins before any other; when. */
  held?: string } & DeployState
/** A tagged version's deploy (T170), in releases.json: when it went out (`ringmaster release deployed`), when the
 *  designer pressed Deploy and the PM is running it (cleared by deployed or deploy-failed), its last failure
 *  (`ringmaster release deploy-failed`; cleared by deployed or a new press). */
export type DeployState = { deployedAt?: string; deploying?: string; deployFailed?: { at: string; why: string } }
export type ReleaseKind = 'feature' | 'fix' | 'breaking'
/** The release plan as the board shows it (core/release.mjs releaseState). */
export type Releases = {
  /** The newest v* tag, or null before the first release. */
  latest: string | null
  /** Unreleased done lines (release lines left out): past 10, `warning` (T635). */
  count: number
  /** The release caution (T635, core/release.mjs releaseWarning): past 10 unreleased lines the map's Release
   *  count turns amber with a caution icon whose tooltip reads `what`. `prep`: "Prep next release"
   *  (T61), the version it asks the PM for and its lines; `asked` (when) once pressed, until the Cut item lands or the
   *  count moves on; absent while a version is ready. Absent under the threshold. */
  warning?: { title: string; what: string; prep?: { version: string; count: number; asked?: string } }
  /** Those lines, newest first, each with its kind (a "Fix:" or "Breaking:" prefix, else a feature) and planned version. */
  lines: { text: string; id?: string; kind: ReleaseKind; version: string | null }[]
  /** The versions not yet tagged, in order: their done lines, and the items no line names yet (work still to land). */
  versions: { version: string; status: 'planned' | 'ready'; notes?: string; lines: Releases['lines']; pending: string[]; /** When the designer said go (T87). */ go?: string; /** Held open (Keep adding, T307): when. */ held?: string; mac?: MacCheck }[]
  /** The kind of the next release (D278), from the same lines as `next`: the Completed tab's pill (T34). */
  nextKind: 'major' | 'minor' | 'patch'
  /** Each planned item's version, for the Queued and In progress cards' tags. */
  targets: Record<string, string>
  /** The version the unreleased lines would make now (D278). */
  next: string
  /** Deploying a released version (T170, core/release.mjs deployOf): null when the project's config names no `deploy`
   *  command. `next`: the newest tag, the one Deploy deploys, with its command (`ringmaster release deploy <v>`, T216) (null before the first tag);
   *  `versions`: each version's deploy state, by version. Absent from a server before T170. */
  deploy?: { next: { version: string; command: string } | null; versions: Record<string, DeployState> } | null
  /** The next release as it would be cut now (T87, core/release.mjs cutOf): the plan's first open version with only its
   *  landed lines, its unlanded items moved on to `to`, renumbered; null when nothing has landed for it. Absent from a
   *  server before T87. */
  cut?: {
    version: string
    /** Its number in the plan now (a planned number is a forecast: the cut can change it). */
    planned: string
    status: 'planned' | 'ready'
    lines: Releases['lines']
    /** The planned items not landed: they move on to `to` (a new version when there's none after it). */
    moved: string[]
    to: string | null
    /** The tag command the PM runs on the designer's go (D319). */
    command: string
    /** When the designer said go (Release, T87): the PM is tagging it, once its Mac check passed (T511). */
    go?: string
    /** Its Mac run (T511 r2): while it goes or after it failed, a go waits */
    mac?: MacCheck
    /** The cut's eval offer when one is due (T183, core/eval/score.mjs evalOffer): the Release dialog says it (T636). */
    eval?: string
  } | null
}

/** A version's dev Mac run (T511, releases.json `mac`): going, passed, failed or lost (never found, or stalled), at
 *  commit `sha`, its run's link `url`. */
export type MacCheck = { state: 'running' | 'passed' | 'failed' | 'lost'; sha: string; url: string; at: string }

/** A card a decide or look answers (T73): `card` is the designer's own (taken or queued: their words, date and
 *  screenshots, paths in the data folder); an archived one falls back to a board `done` line or the ledger's line. */
export type Origin = { code: string; text: string; at?: string; images?: string[]; from: 'card' | 'done' | 'ledger' }

/** What a PM log line was (T137): its icon on the strip. A command's line has its command's kind; a status line's is read
 *  from its words (core/pm-log.mjs, kindOf). */
export type PmLogKind = 'reviewing' | 'back' | 'merged' | 'waiting' | 'started' | 'released' | 'answered' | 'other'
export type PmLogLine = { at: string; text: string; kind: PmLogKind }

/** A study (T399): a page in the previews folder. `title` is a study look's, else the page's <title>, else its name;
 *  `project` and `card` are what `previews publish` recorded (absent on a page published before that); `at` is when
 *  publish recorded it, else index.html's modified time, ISO; `path` its index.html on disk; `url` its address. */
export type Study = {
  name: string; title: string; project?: string; card?: string; at: string; path: string; url: string
  /** The answered decide it followed (T1030: `previews publish --decide`). */
  decide?: string
  /** The chat a discovery worker made it in (T1042), and `research` for what nobody has checked. */ idea?: string; research?: true
  /** What it found, one line (T400: `previews publish --note`, `previews note`). */
  note?: string
  /** A project study (T400): the folder inside its project; `url` is the board's link that copies it into the previews folder. */
  source?: string
  /** When this board archived it (T400), in studiesArchived only (T406: and a dropped one, in studiesDecided). */
  archived?: string
  /** The round it is in once Needs work sent one back (T406): 2 after the first. */
  round?: number
  /** Go ahead ("go") or Drop ("drop") on it (T406), when, and the designer's words (Drop's reason); in studiesDecided only. */
  decided?: { how: 'go' | 'drop'; at: string; words?: string }
}

// ---- Ideas (T506 step two, T535; core/board/ideas.mjs): read from the Brainstorms, notes and studies where they lie ----

/** A stage of an idea's track ("This idea"): groups, not a progress rail. A stage with nothing on it is absent. */
export type IdeaStage = 'Talk' | 'Review' | 'Concept' | 'Cards' | 'Build' | 'In review' | 'Done'
/** What a track item, an event or a chip opens: a Fable review (its id, "Q712-R1"), a concept draft (its turn's id), a
 *  card (its code), a look or decide (its queue id), a release (its version). */
export type IdeaOpen = { kind: 'review' | 'concept' | 'card' | 'look' | 'decide' | 'release'; id: string }
/** One thing on a stage of the track: its words, its live line ("done · $0.84", a T510 status line), what it opens, and
 *  `you` when it waits on the designer. */
export type IdeaItem = { text: string; line?: string; open?: IdeaOpen; you?: true }
/** Something that happened to an idea, from what is already recorded: the chat's boxed lines, oldest first. `item`: the look or
 *  decide, or the study ("study:<name>"), these are the designer's words on, whole in that item's own row (T1030). */
export type IdeaEvent = { at: string; text: string; open?: IdeaOpen; you?: true; item?: string; /** The join (T1031) it tells of: the id that was joined. */ join?: string }
/** A join in <data>/idea-joins.json (T1031, core/board/idea-join.mjs): `from`, a chat, a study's page, a To do note or a
 *  decide, is on idea `into`. The rest is what an undo needs: a chat's messages (`moved`, each id@at), what was on its first
 *  message and its mark, and `into`'s own as they were and as the join wrote them. */
export type IdeaJoin = {
  from: string; into: string; kind: 'chat' | 'study' | 'note' | 'decide'; at: string; by: 'designer' | 'pm'; name?: string
  moved?: string[]; root?: Record<string, unknown>; mark?: Record<string, unknown>
  was?: { root?: Record<string, unknown>; mark?: Record<string, unknown> }; wrote?: { root?: Record<string, unknown>; mark?: Record<string, unknown> }
}
/** An idea (T506: "the idea owns the conversation; cards hang off it"). `id`: a Brainstorm's or an Ask question's (T639) Q number, a To do or Later
 *  note's T number, a study's "study:<name>". `at`: its newest activity (ISO). `from`: what it is read from. `badge`: an
 *  Active idea's one-line need. `reason`: a Parked idea's why, a Done idea's conclusion or drop reason. `doc`: its study
 *  page's address, or its saved concept's file. `release`: the newest release its cards shipped in. `cards`: its cards'
 *  codes, oldest first. `messages`: the designer's and the model's turns in its chat. */
export type KeptLine = { id: string; at: string; on: string; by: 'you' | 'answer'; text: string; note?: string }
/** A side thread (T869): a short conversation of its own on one line of an idea's chat, `on` the turn (Q#) the line is in and
 *  `by` whose words it is. The main chat's agent is told nothing of it but `back`, the one line it brought back, which the
 *  agent wrote; `bringing` (when it was asked) while that line is being written. `removed`: its messages are gone and only
 *  that line is left. */
export type SideThread = {
  id: string; at: string; on: string; by: 'you' | 'answer'; line: string
  turns: { id: string; at: string; text: string; answer?: { at: string; text: string } }[]
  back?: { at: string; text: string; by: 'agent' }; bringing?: string; removed?: string
}
/** A verdict on an idea's prototype (T867). */
export type Verdict = 'approve' | 'proceed' | 'refine' | 'park' | 'drop'
/** An idea's prototype (T867): the study its newest open study look links, else the one its last verdict was on. `look`:
 *  the open look a verdict clears, absent with none open. `verdict`: the last one, with its words; `locked` why it can't be
 *  changed any more; `reviewed` the Reviewed that ended it before the designer's Done did (T909, T1027). */
export type Prototype = { study: string; title: string; url: string; look?: string; verdict?: { how: Verdict; at: string; words?: string; locked?: string; reviewed?: { at: string; key: string; none?: true }; older?: true }; alone?: string[]; build?: { landed: number; total: number; cards: string[] } }
export type Idea = {
  id: string; title: string; state: 'active' | 'parked' | 'done'; at: string; from: 'brainstorm' | 'question' | 'todo' | 'study'
  badge?: string; you?: true; reason?: string; doc?: string; release?: string; dropped?: true
  cards: string[]; messages: number; track: Partial<Record<IdeaStage, IdeaItem[]>>; events: IdeaEvent[]
  /** The asker's short name for it and where it stands, one line (T864): the last good pair an answer gave; absent until
   *  an answer has (`title` stays the question's first line). `renamed`: the name is the designer's own (T1031). */
  name?: string; stand?: string; renamed?: true
  /** What its last quiet spell's run wrote (T864, core/idea-summary.mjs), covering the chat up to `upTo`: each decision
   *  the designer's own words (`quote`) and what they decided, each topic with the message (`on`, a Q#) it is from. */
  summary?: { at: string; upTo: string; text: string; decisions: { on: string; quote: string; what: string }[]; topics: { on: string; title: string }[] }
  /** The chat's lines the designer kept (T864), oldest first: `on` the turn (Q#), `by` whose words. Absent with none. */
  kept?: KeptLine[]
  prototype?: Prototype
  /** Its other studies with an open look or a Proceed still going (T1028). `verdict.older`: not the last one given, so it has no
   *  Change. `build`, on each: that Proceed's own part, when more than one is going. */
  prototypes?: Prototype[]
  /** The open look or decide its badge counts (T982), an Active idea's only: the chat's bar opens it. */
  needs?: { kind: 'look' | 'decide'; id: string; title: string }
  /** The tasks an Active idea set going (T909, T1027): how many of them have landed. `total` 0 after a Proceed, before the
   *  first is queued. */
  build?: { landed: number; total: number; cards: string[] }
  /** The tasks its queued build guides set going (T1030), none written yet at first. */ guideBuild?: { landed: number; total: number; cards: string[] }
  /** Done because its cards were before the designer's Done was the only end (T632, T1027: DONE_FROM). */
  cardsDone?: true
  /** A Park of the designer's is on it, or it is Active over a Drop of theirs (T1027): the next they go on with it lifts that. */
  held?: true
  /** What still goes on under a Parked or Done one (T1027): "1 task still being built". */
  still?: string
  /** In the closed line at the list's foot, not in a group (T1027): a question nothing was made from, or a study's page nobody is on. */
  aside?: 'question' | 'study'
  /** An Active Brainstorm (or question, T639) whose last answer the designer hasn't opened (T633): by unread.mjs. Opening
   *  the chat reads it; the designer's next response clears it, so the answer to that is unread again. */
  unread?: true
  /** A parked Brainstorm's queued cards (T535): out of Queued, still the idea's, offered back at Pick up. */
  shelved?: { id: string; text: string }[]
  /** A To do note a Brainstorm or a question made (T661): that idea's id. It has its own Parked row, with Start and
   *  Drop; Park and Pick up are the plain notes'. */
  of?: string
  /** The To do note (T#) it was picked up from (T858): the page's chat on that note goes on as this idea's. */
  note?: string
  /** Its cards that are work in the app (T1028): with any, it has no Drop. */
  tasks?: string[]
  /** Every study on it (T1028), its page up or not. */
  studies?: IdeaStudy[]
  /** What was joined to it (T1031), oldest first; `undo` on the last while it can still be taken back. */
  joins?: { id: string; kind: IdeaJoin['kind']; at: string; by: IdeaJoin['by']; name?: string; undo?: true }[]
}
/** GET /api/idea-drop (T1028): what a Drop of an idea, or of one study on it, deletes now, in the confirm's words, and the key the press carries. */
export type DropAsk = { ok: true; id: string; whole: boolean; key: string; title: string; lines: string[]; button: string }
/** A study on an idea (T1028). `name`: its page's, or its card's code while it has none (`page` unset). `of`: the study it was made
 *  from; `cards`: every card on it before any other study; `tasks`: those of them that are work in the app; `notes`: those in To do; `making`: someone is on its card; `source`: it lies in the project's own folder. */
export type IdeaStudy = {
  name: string; title: string; page?: true; url?: string; card?: string; look?: string; of?: string
  cards?: string[]; tasks?: string[]; notes?: string[]; making?: true; source?: true
}
/** A card in review (T506: everything after a member's done: reviewer, tests on the PC, your look): its words, its
 *  T510 `line`, its member, and `you` when a look or decide naming it waits. */
export type InReviewCard = { id: string; text: string; line?: string; who?: string; you?: true }
/** Done by release (T506): the planned version, the last shipped one, and the lines no version holds (`version` null,
 *  `status` "none"). `count`: every card in it (`cards` may be cut). `at`: a shipped version's date. `notes`: its
 *  knowledge/releases file, absent until it exists (T536). */
export type DoneGroup = { version: string | null; status: 'planned' | 'shipped' | 'none'; at?: string; cards: { id?: string; text: string; at?: string }[]; count: number; notes?: string }

/** Display fields of the actual run on a card. */
export type WorkerActivity = { who: string; agent: 'Codex'; model: string; effort: string; action: string; launchedAt?: number }

export type FeedbackAct = 'release' | 'drop' | 'words' | 'card' | 'discovery' | 'not-a-bug'
/** A feedback report as GET /api/feedback gives it (T819): checked fields only, none of the reporter's words. */
export type FeedbackReport = {
  id: string; kind: 'bug' | 'request'; at: string; project: string; release: string | null; commit: string | null
  status: 'sorting' | 'held' | 'new' | 'dropped' | 'not-a-bug' | 'discovery'
  /** Why it is held; `words` says the rule plainly. Only with x-board-key, as `failed` is. */ held?: { rule: string; field: string; words: string }[]
  /** The categoriser's result, absent while held; `by` 'designer' when the summary is their own. */
  sorted?: { kind: string; area: string; symptom?: string; command: string; clusterKey?: string; summary: string; ask?: string; causeGuess?: string; by?: 'designer' }
  /** Which check the categoriser's reply failed, in fixed words. */ failed?: string
  /** What it names that was found, and how many names weren't. */ evidence: { kind: 'card' | 'command' | 'file' | 'commit'; value: string; where?: string }[]; unchecked: number
  /** The decide waiting on it. */ decide?: string
  /** What the designer can do with it now. */ actions: FeedbackAct[]
}
export type FeedbackReply = { ok: true; reports: FeedbackReport[] }
/** GET /api/feedback-quote (x-board-key): the reporter's own words by field. Show them as a quote, never as the board's text. */
export type FeedbackQuote = { ok: true; id: string; quote: true; from: string; words: Partial<Record<'text' | 'cmd' | 'error' | 'cause' | 'ask' | 'repro', string>> }

/** The whole board for one project. */
export type BoardState = {
  /** The feedback intake's counts (T819), on Ringmaster's own project only. */
  feedback?: { held: number; new: number }
  /** Approvals still open that no key signed, once the project's cut-over refuses them (T803); absent at none. */
  unsignedOpen?: number
  workers?: Record<string, WorkerActivity>
  project: Project
  projects: Project[]
  /** The designer's name (machine config `designer`): the first column's title, "For <name>". */
  designer: string
  /** The board's levain theme (machine config `boardTheme`): a theme's name, or its index; null for levain's first. */
  boardTheme: string | number | null
  /** The project's environments (config `environments`), always in the header. */
  environments: Link[]
  /** The worker count (the data folder's settings.json `pool`, else config `pool`, else 4; 1–10): the pool members eng1…eng<pool> (core/pool.mjs, MP1). */
  pool: number
  /** One row per configured worker. Busy includes every status except free. */
  poolSlots?: { busy: number; free: number; rows?: {
    who: string; status: 'working' | 'waiting' | 'blocked' | 'in review' | 'stopped' | 'finishing' | 'free'
    code?: string; title?: string; reason?: string
  }[] } | null
  /** Queued holds grouped for the free slots in In progress (T729). */
  poolWhy?: string
  /** What the Flow map's Queued shows of each queued card, by its id (T1051, core/board/pool-why.mjs queueCards). */
  queueCards?: Record<string, QueueCard>
  /** The default worker harness (<data>/settings.json `workerHarness`, else 'pm' to match the PM; T414). */
  workerHarness?: WorkerHarness
  queue: Queue
  answers: Answers
  work: Work
  todo: Todo[]
  next: Todo[]
  /** The designer's questions (T49), oldest first, the archived ones too (marked); a done one only for a day after, one
   *  `dismissed` never. */
  questions: BoardQuestion[]
  /** Each card's chat in brief (T451), by card id; absent from a server before it. */
  cardChats?: Record<string, CardChatBrief>
  /** The studies (T399, core/previews.mjs studiesIndex): every project's pages in the previews folder, newest first, the
   *  built apps left out unless publish recorded them or a study look links them. Absent from a server before it. */
  studies?: Study[]
  /** The studies this project's board archived (T400, <data>/studies-archived.json), newest first. */
  studiesArchived?: Study[]
  /** The studies Go ahead or Drop decided (T406, <data>/studies-outcomes.json), newest first; a dropped one is archived too. */
  studiesDecided?: Study[]
  /** The numbers given so far and the done lines' (F); those of `queued` stay in the file (T1061). */ ids: Omit<Ids, 'queued'>
  /** Each person's latest inbox line, by name. */
  inbox: Record<string, InboxLine>
  watch: Watch | null
  sync: Sync | null
  /** The release the running harness includes (T108): the newest v* tag behind sync's commit ("v0.3.0"); null with none. */
  release?: string | null
  /** The landing queue's line (T517, core/landing-line.mjs): "Landing: T310, T311 tested together · 6 of about 11 min",
   *  "Landed T310 · T311 sent back: …"; "" or absent with nothing landing. */
  landing?: string
  landingProgress?: { cards: string[]; at: string; about?: number | null; step: string; stepAt: string; stepAbout?: number | null }
  /** How many minutes a card usually stays at each of the Flow map's stages (T834, core/board/estimate.mjs), from this
   *  project's history; `tiers`: Building's own by tier. Absent from a server before it. */
  estimates?: Estimates
  /** The PM's doorbell: the harness version it runs and the current one. `behind`: the header says "PM on an older
   *  doorbell; restart the PM when convenient". */
  doorbell: { version: string | null; current: string | null; behind: boolean }
  completed: Completed
  /** The release plan (T44); absent from a server before it. */
  releases?: Releases
  /** The PM's vitals when the state was read (the pulse keeps them fresh); null when there is no PM to read. */
  pm: PmVitals | null
  /** The PM choice for + → Feature, including CLI defaults known to the server. */
  featureDefault?: FeaturePick
  /** The configured PM harness/model/effort (core/pm-config.mjs); absent from older servers. */
  pmConfig?: PmConfig
  /** Which PM-capable harnesses are installed on this machine (core/pm-config.mjs); absent from older servers. */
  harnesses?: Harnesses
  /** The PM's last status lines (T137, core/pm-log.mjs), newest first: the PM's panel shows them.
   *  Absent from a server before it. */
  pmLog?: PmLogLine[]
  progress: Progress
  /** What each member in progress waits on (T187, core/board/waiting.mjs), by name; a member waiting on nothing is left
   *  out. Absent from a server before it. */
  waiting?: Record<string, Wait>
  /** The members running hidden in tmux (T289, the registry's `tmux`): their In progress cards get Watch (GET
   *  /api/screen). Absent from a server before it. */
  hidden?: string[]
  /** The alerts silenced now (T187): key → until, ISO. Absent from a server before it. */
  silences?: Record<string, string>
  /** Each release's metrics snapshot (T182: <data>/metrics/v*.json, core/metrics.mjs), oldest first; empty with none.
   *  Absent from a server before it. */
  metrics?: MetricsSnapshot[]
  /** The replay test (T461, core/board/state.mjs readEvals): the newest eval against the newest baseline, each summed
   *  over the cards both ran; null with no eval. Absent from a server before it. */
  evals?: { latest: EvalSum; baseline: EvalSum } | null
  /** Each decide and look's origins (T73, core/board/origins.mjs): the designer's cards its codes name, by item id; an
   *  item with none is left out. Absent from a server before it. */
  origins?: Record<string, Origin[]>
  /** The revision of each decide and the card its id names, as this state shows them, by decide id (T782,
   *  core/board/actions.mjs cardRevs), and of each look and permission prompt with the commit it is for (T803,
   *  shownRevs); the page sends it back as it is. Before T885 a decide naming no card on the board was left out. Absent
   *  from a server before it. */
  cardRevs?: Record<string, string>
  /** The categories (T213, core/categories.mjs) for a card's label menu, and each Queued or In progress card's by its
   *  code (next.json and taken.json). Absent from a server before it. */
  categories?: { list: Category[]; of: Record<string, string>; /** The open taken cards (not finished or closed): only these In progress cards can change theirs. */ open?: string[] }
  /** The ideas (T535, core/board/ideas.mjs ideasOf): Active first (the ones waiting on the designer, then newest
   *  activity), then Parked, then Done, each newest first. Absent from a server before it. */
  ideas?: Idea[]
  /** The ideas joined to another (T1031): id → the idea it is now, which its links open. */
  joined?: Record<string, string>
  /** The ids a Drop deleted (T1028): ideas, their messages, notes and study cards, and study:<name>. A link to one says so. */
  dropped?: string[]
  /** Those of them that went with one study's own Drop, its idea still there. */
  droppedAlone?: string[]
  /** Where a preview's address starts, on this machine. */
  previews?: string[]
  /** The Drops going on, by idea (T1028): of one `study` or the whole; `why` once one failed, and nothing was deleted. */
  drops?: Record<string, { study?: string; at: string; why?: string }>
  /** Each card's idea (T535): card code → idea id. A card with none is a quick task. */
  cardIdea?: Record<string, string>
  /** Each look's and decide's idea (T549): queue item id → idea id, the idea whose Q it names, else its card's. */
  itemIdea?: Record<string, string>
  /** Of those, the ones about the idea itself or a study on it, not a task of it (T1027): words of the designer's on one go on with the idea. */
  ideaItems?: Record<string, string>
  /** Each study's idea, by the study's name (T1027); none for a study with a row of its own. */
  studyIdeas?: Record<string, string>
  /** The cards in review (T535): at review, checks or you; `text` its title, `you` when a look or decide waits. */
  inReview?: InReviewCard[]
  /** Done grouped by release (T535): planned, last shipped, and the lines no version holds. */
  doneGroups?: DoneGroup[]
  /** Who has each started or in-review card now (T570, core/board/holder.mjs holdersFor), by code: its member building,
   *  the PM, checks, landing, the designer, or a hold. Absent from a server before it. */
  holders?: Record<string, Holder>
  /** When the server read it, ISO. */
  at: string
  /** The harness version the server runs (null from a checkout). An open page that loaded under another version
   *  reloads at a quiet moment (core/board/reload.mjs). */
  version: string | null
}

/** A queued card's category (T213): its name, and what it covers. */
export type Category = { name: string; meaning: string }

/** What a member in progress waits on (T187): its In progress card's "Waiting for" box. `key`: the alert key when it
 *  blocks (a blocker, a question that's the designer's, a park on another project), for its Silence. */
export type Wait = {
  kind: 'blocked' | 'question' | 'you' | 'project' | 'card' | 'pc' | 'parked'
  text: string
  /** a job running on the PC (kind pc, T329): its box reads "Working on the PC", with no chip */ working?: true
  /** the added computer that job runs on, named in place of the PC (T988) */ on?: string
  /** a blocker's or question's time */ at?: string
  /** who or what it waits on, where the kind leaves it open: "you" or "the PM" (a question), "PC" (a job waiting for it, T329), "the PC" (a lost job), "the laptop" (a job) or an added computer's name */ to?: string
  /** the Your work item it waits on (kind you) */ id?: string
  /** that item's alert key ("Decide:D12", a paired decide's look's "Look:L4") (kind you) */ item?: string
  /** the card it's stacked on, and that card's branch (kind card) */ card?: string; branch?: string
  /** the project it waits on (kind project) */ project?: string
  key?: string
}

/** A `ringmaster heavy` job on the PC, as the watchdog saw it (T329): running, with its estimate in seconds (null: no past
 *  runs to go by); waiting, with its place in the PC's line when known. */
export type PcJob = { kind: string | null; label: string; state: 'running' | 'waiting'; since: string; est?: number | null; place?: number }

/** One eval's sums over the cards it shares with the other (T461): hidden tests passed, and the medians' $, PM turns
 *  and minutes summed (null when a card lacks one). */
export type EvalSum = { version: string; at: string | null; cards: string[]; passed: number; usd: number | null; pmTurns: number | null; minutes: number | null }

/** A release's metrics snapshot (v 1 to 3, core/metrics.mjs; the T177 plan's "Snapshot shape"). Every field the data
 *  couldn't fill honestly is null and named in `partial` (a dotted path: "perCard.minutes", "breakages.board.incidents"). */
export type MetricsSnapshot = {
  v: 1 | 2 | 3
  version: string
  from: string | null
  to: string
  partial: string[]
  cards: { merged: number | null; feature: number | null; fix: number | null; firstPass: number | null; sizeMedian: number | null }
  you: { answered: number | null; decides: number | null; looks: number | null; needsWork: number | null; minutes: number | null; answerMedianMin: number | null; approvalToMainMin?: number | null }
  ledger: { merge: LedgerSplit | null; choice: LedgerSplit | null }
  breakages: Record<string, { repairs: number | null; incidents: number | null; items: string[] }>
  cost: { pm: MetricsCost | null; members: MetricsCost | null }
  perCard: {
    usd: number | null; minutes: number | null; breakages: number | null; answered: number | null
    /** v 3 (T461): the PM's own turns (its sub-agents' left out), tokens (every prompt token read, and output) split
     *  PM / members, and what woke the PM by trigger, each per merged card. Absent before v 3. */
    pmTurns?: number | null
    tokens?: { total: number; pm: { in: number; out: number }; members: { in: number; out: number } } | null
    wakes?: Record<string, number> | null
  }
  /** v 3 (T461): merged cards per day of the window. Absent before v 3. */
  cardsPerDay?: number | null
  /** Ask to main (T607): the median minutes from a card queued to its merge on main, and each part's median (queued to
   *  taken, taken to the member's first done, done to merged), each its own median, the card's holds on the designer or
   *  a release left out; `of` the cards it's over. Null (and "askToMain" in `partial`) before it was recorded or when a
   *  merged card lacks an event; absent from a snapshot written before T607. */
  askToMain?: { medianMin: number | null; queueMin: number | null; buildingMin: number | null; landingMin: number | null; of: number } | null
  /** Follow-up share (T607): of the cards with a recorded take, how many were queued from another card's review
   *  (`next add --from`). Null (and "followUps" in `partial`) before it was recorded or when a merged card has no
   *  recorded take; absent before T607. */
  followUps?: { share: number | null; count: number; of: number } | null
  /** Per category (T213): the merged cards, the designer's answers and minutes, and the repairs, by the card's category;
   *  "uncategorised" for cards with none. Absent from a snapshot before it. */
  categories?: Record<string, { merged: number | null; answered: number | null; minutes: number | null; repairs: number | null }>
  /** The whole suite's time on the PC (T340): the mean secs of the window's passing whole-suite runs, and how many;
   *  avgSecs null (and "suite.avgSecs" partial) with none. Absent from a snapshot before it, until the backfill. */
  suite?: { avgSecs: number | null; runs: number }
}
export type LedgerSplit = { with: number; against: number; own: number }
export type MetricsCost = { usd: number; out: number; fresh: number }

/** `card-chat-delta` (T451): a card host's reply so far, while it streams; the thread's line replaces it once saved.
 *  With a question's id (T899), what the model is doing on that turn ("" when a call starts over). */
export type LiveMessage = { type: 'key'; key: string } | { type: 'state'; state: BoardState } | { type: 'pulse'; live: Live } | { type: 'card-chat-delta'; id: string; text: string }

/** One line of a card's chat (T451, <data>/card-chats/<ID>.jsonl). A host line carries its call: the model, cost in US
 *  dollars, ms the whole call, first the ms to its first words, fresh when it began the session; failed when no answer
 *  came. */
export type CardChatLine = ({ at: string; from: 'you' | 'host'; text: string; model?: string; cost?: number; ms?: number; first?: number; fresh?: true; failed?: true
  /** T452: the host's `Note for the builder:` (taken off `text`), and whether it said `Scope: changes the brief` */
  draft?: string; scope?: true }
  /** A note the designer sent the builder (T452): where it went (a held one turns `sent` when a Wake or a send-back delivers it) */
  | { at: string; from: 'note'; text: string; scope?: true; status: CardNoteStatus; member?: string; deliveredAt?: string; via?: 'send' | 'wake' | 'back' }
  /** The PM's reply about the card (T503, `ringmaster say`): its own bubble, labelled PM; it answers nothing */
  | { at: string; from: 'pm'; text: string })
  /** T503: read from the id the card had before `next take --as` renamed it (taken.json's `was`): shown, never acted on */
  & { was?: string }
/** One thing said about an idea outside its chat (T1030, core/board/said-elsewhere.mjs): where (`place` and its `id`: the
 *  card, the look or decide, the study's name), that place's title, whose words, and the words. */
export type SaidElsewhere = { at: string; place: 'card' | 'look' | 'decide' | 'study'; id: string; title: string; who: 'you' | 'agent' | 'pm'; text: string; images?: string[]; card?: string; rec?: string; url?: string; look?: string }
/** The words a search found (T1031, core/board/find.mjs), with a little of what is round them, on one line. */
export type FindWords = { before: string; match: string; after: string }
/** What a search matched on an idea, when it isn't the idea's own title: a task, a study's page, or a message (`key` the page's own
 *  for it; `near` the line a side thread's hangs on, where it opens from). */
export type FindHit = { kind: 'task'; id: string; title?: string } | { kind: 'study'; title: string } | ({ kind: 'message'; key: string; who: 'you' | 'agent'; near?: string; side?: string } & FindWords)
/** A card's chat a search found: the newest line with the words, `n` lines down its thread. */
export type FoundChat = { id: string; title: string; n: number; who: 'you' | 'host' | 'pm' } & FindWords
/** GET /api/find-cards?q= (T1031): the cards whose words hold the search, and the cards' chats that do. */
export type FindCardsReply = { ok: true; tasks: { id: string; title: string }[]; chats: FoundChat[] } | { ok: false; error: string }
/** GET /api/said-elsewhere?id=<idea> (T1030), read when an idea's chat is open. */
export type SaidElsewhereReply = { ok: true; id: string; rows: SaidElsewhere[] } | { ok: false; error: string }
/** A card's history (T503, core/card-chat.mjs cardHistory), read at request time from the records that already exist:
 *  filed, the card's own words and images (the thread's first message); taken, into work; decide and look, a board
 *  question or look the designer answered (`id` its item), asked, one still open; started, question, done, rebased,
 *  blocked, the member's lines (`who`); answer and back, the PM's answers and send-backs to it; merged, finished,
 *  closed. `text` is one line, `full` the whole text when it is longer. */
export type CardHistoryKind = 'filed' | 'taken' | 'decide' | 'look' | 'asked' | 'started' | 'question' | 'done' | 'rebased' | 'blocked' | 'answer' | 'back' | 'merged' | 'finished' | 'closed' | 'talk'
/** A card's history entry (T503). `talk` (T506): a line of the + conversation the card was made from, `who` "you" (the
 *  designer's question or response), "pm" (its answer) or "conclusion" (a Brainstorm's), `id` the conversation's Q id. */
export type CardHistoryEntry = { at: string; kind: CardHistoryKind; text: string; full?: string; images?: string[]; who?: string; id?: string }
/** A card-chat note can be sent to the member or PM, held for Wake, cancelled by a stop, or kept on the card. */
export type CardNoteStatus = 'sent' | 'held' | 'cancelled' | 'card' | 'pm'
/** A card's chat in brief, on the state: its lines, the newest's time, and whether the designer's last line waits (notes
 *  aside). T452: its builder, its state (working mid-turn, idle between turns, exited, none: no one yet or merged),
 *  whether it is on this card, what a Wake costs in US dollars (null when nothing would wake), the held notes, and
 *  `reviewing` while its done is in the PM's review (Wake refused, a note goes to the PM). */
export type CardChatBrief = { n: number; lastAt: string; waiting: boolean; /** the host has asked the PM and waits on the reply (T444) */ asking?: true; member?: string | null; state?: 'working' | 'idle' | 'exited' | 'none'; onCard?: boolean; price?: number | null; held?: number; reviewing?: true
  /** an answer in it the designer hasn't opened (T1031), with the card's first line and the answer's for its row */ unread?: true; title?: string; said?: string }
/** GET /api/card-chat?project=&id= */
/** Who has a card now (T570, core/board/holder.mjs holderOf): `lead` its words ("eng2 building", "PM reviewing"), `at`
 *  since when; `of` its usual minutes (landing, checks), `late` the minutes past which it turns red, `red` red at once. */
export type Holder = { kind: 'member' | 'pm' | 'checks' | 'you' | 'landing' | 'held'; who: string; lead: string; at?: string; of?: number; late?: number; red?: true }
/** One line of a card's story (T570, GET /api/story): newest first; `by` who said or did it. */
export type WorkerStep = { at: string; text: string }
export type StoryLine = WorkerStep & { by: string }
export type StoryReply = { ok: true; id: string; lines: StoryLine[]; activity?: WorkerStep[] } | { ok: false; error: string }
export type CardChatReply = { ok: true; id: string; lines: CardChatLine[]; /** T503; absent from a server before it */ history?: CardHistoryEntry[] } | { ok: false; error: string }

/**
 * What the designer did, posted to /api/action. The server writes the file (atomically), then appends the Bell line the
 * doorbell rings, then replies with the new state.
 *   answer   decisions-answers.json; `text` "" withdraws the answer      bell: answer
 *   answers  several answers at once (a look and the decide it's `for`), in one write   bell: one answer line each, in one append (one ring)
 *            Needs work alone on a paired look also withdraws its decide (T325): off decisions.json first, the look's line carries `withdrew`
 *   todo     a new line on todo.json, numbered T#                          no bell
 *   drop     removes to-do `id` from todo.json                             no bell
 *   start    to-do `id` leaves todo.json (the bell line carries it)        bell: start
 *   queue    to-do `id` moves to the end of next.json   bell: next
 *   task     a new line at the end of next.json, numbered T# (New task, T251)   bell: next
 *   unqueue  Queued line `id` moves back to todo.json                      bell: cancel (whose "PM")
 *   nudge    Queued line `id` moves to the top of next.json, its hold cleared   bell: nudge
 *   category card `id`'s category (T213): next.json, else taken.json      no bell
 *   pool     the worker count `size` (1–10) into <data>/settings.json as `pool`   no bell
 *   worker-harness  the default worker harness (`pm` | `claude` | `agy`) into <data>/settings.json as `workerHarness` (T414)   no bell
 *   desktop-notify  the laptop's desktop notifications on or off: <data>/settings.json `desktopNotify` (T108)   no bell
 *   question a new question on questions.json, numbered Q# (T49); with `about` (T99, Assess) on To do idea `about`, its text built by the server   bell: question (rung as an /ask turn)
 *   question-done  question `id`'s answer dismissed (Done)               no bell
 *   question-read  Ask thread `id`'s answer opened (T406 step 3)         no bell
 *   question-archive / question-unarchive  answered question `id` into or out of the archive (T69)   no bell
 *   question-dismiss  answered question `id` out of For you, its thread kept (T1048); an unanswered one removed (T455)  no bell
 *   study-archive / study-unarchive  study `name` into or out of <data>/studies-archived.json (T400)   no bell
 *   question-idea  a new to-do from `text`, linked to answered question `id`; the question archived, linked to it (T69)   no bell
 *   release-prep   "Prep next release" (T635): <state>/release-prep.json, once while it stands   bell: release-prep
 *   restart  Restart PM (T50): <state>/pm-restart.json `asked`, for the doorbell to carry out; refused while a member's
 *            question or blocker is unanswered, with no PM or an old doorbell, or while one runs   no bell
 *   pm-restart-force  Restart anyway (T172): a stuck PM's Claude ended and a fresh `ringmaster pm` window opened, its steps in
 *            <state>/pm-restart.json (forced); refused unless the PM is stuck, its pid is its Claude, and a terminal is set   no bell
 *   pm-start  Start the PM (T954): a `ringmaster pm` window opened, its steps in <state>/pm-restart.json (forced, start); refused
 *            while a PM runs or its window is open, while a start or restart runs, or with no terminal set   no bell
 *   release-go     Release on the release dialog (T87): `version` must be the cut (Releases.cut), with the `lines` it showed; releases.json cut and
 *                  made ready with `go`, a pre-T636 "Cut" item answered; once per version   bell: release-go
 *   release-hold   Keep adding on the release dialog (T307): `version` (the next version's number in the plan) back to planned and
 *                  held open, a pre-T636 "Cut" item and its answer gone; not while releasing; again changes nothing   no bell
 *   deploy-go      Deploy on a released version (T170): `version` must be the newest tag, the project must name a `deploy`
 *                  command, and it mustn't be deploying already; `command` must be the one the confirm showed (Releases.deploy.next);
 *                  releases.json marks it `deploying`   bell: deploy-go
 * Lines are named by id, never by position: the PM may take one off Queued in the same second the designer presses.
 */
export type BoardAction =
  /** `images` (T396, after T382): paths UploadReply gave, up to 4, images only, on any answer but a permission prompt's;
   *  the server keeps them in decisions-answer-images.json, beside the words (never in them), and rings them */
  | { kind: 'answer'; id: string; text: string; images?: string[]; /** Needs work on a paired look (T325): the decide it was `for`, withdrawn with this answer, not answered */ withdrew?: string; /** A decide's revision as the page showed it (T782, BoardState.cardRevs) */ rev?: string }
  /** `tray`: the approvals tray's (T1011): a question that changed refuses it whole, signed or not, so none goes unread */
  | { kind: 'answers'; answers: { id: string; text: string; images?: string[]; rev?: string }[]; tray?: true }
  /** `images`: paths UploadReply gave, up to 4 */
  | { kind: 'todo'; text: string; images?: string[] }
  /** A message in a card's chat (T451): up to 4,000 characters; its host answers on the card's thread. No bell */
  | { kind: 'card-chat'; id: string; text: string }
  /** Send note on a card (T452): delivered by its builder's state, kept on its thread; `scope` left out takes the newest
   *  host draft's. Bell: card-note */
  | { kind: 'card-note'; id: string; text: string; scope?: boolean }
  /** Wake on a card (T452): its held notes to the member (`reply --wake`); refused while its done is in review. No bell */
  | { kind: 'card-wake'; id: string }
  /** Stop on a card (T452): `reply --stop` with `words` exactly as typed, while its member works or idles on it. No bell */
  | { kind: 'card-stop'; id: string; words: string }
  | { kind: 'drop'; id: string }
  | { kind: 'start'; id: string }
  | { kind: 'queue'; id: string }
  /** New task (T251): straight to the end of Queued, numbered; never in To do. Bell: next */
  | { kind: 'task'; text: string; images?: string[]; agent?: WorkerAgent; model?: string; effort?: Effort }
  | { kind: 'unqueue'; id: string }
  /** a To do line's new text; it keeps its time, number and place */
  | { kind: 'edit'; id: string; text: string; /** left out: the line keeps its images; a list (empty too) replaces them */ images?: string[] }
  /** "Not now" on a watchdog alarm `id` (a watch.json run): hidden until it clears and comes back */
  | { kind: 'dismiss'; id: string }
  /** Nudge on Queued line `id`: to the top, hold cleared, the PM woken */
  | { kind: 'nudge'; id: string }
  /** a Queued or In progress card's category (T213): next.json or taken.json; no bell */
  | { kind: 'category'; id: string; category: string }
  /** "Prep next release" on the release warning (T61): asks the PM to ready the next version */
  | { kind: 'release-prep' }
  /** Rerun on the Main is red card (T156): `ringmaster suite run` as the designer; refused unless main is red with no run going */
  /** `lines`: the done lines the dialog showed (Releases.cut.lines' text); refused without them, or if the cut has changed since */
  | { kind: 'release-go'; version: string; lines: string[] }
  /** Keep adding on the release dialog (T307): `version` is the cut's number in the plan (Releases.cut.planned) */
  | { kind: 'release-hold'; version: string }
  /** Deploy on the newest released version (T170); `command`: the one its confirm showed, refused if the config's differs */
  | { kind: 'deploy-go'; version: string; command: string }
  /** A feedback report's action (T819), with the page's key only: `text` is In my words' summary. A held report's item takes
   *  the same by its buttons, as an `answer`. No bell */
  | { kind: 'feedback'; id: string; act: FeedbackAct; text?: string }
  /** the worker count, 1–10: `pool` in <data>/settings.json (MP1); no bell */
  | { kind: 'pool'; size: number }
  /** the default worker harness (`pm` | `claude` | `agy`): `workerHarness` in <data>/settings.json (T414); no bell */
  | { kind: 'worker-harness'; harness: WorkerHarness }
  /** the laptop's Notifications switch (T108): `desktopNotify` in <data>/settings.json; no bell */
  | { kind: 'desktop-notify'; on: boolean }
  /** Confirm on /keys (T803): `items` are OpenApproval keys, signed with one touch. Bell: confirm */
  | { kind: 'confirm'; items: string[] }
  /** Your work items the designer has viewed (T252): face up a second, or opened; the switcher's blue mark skips them */
  | { kind: 'viewed'; ids: string[] }
  /** a question for the PM (T49), answered without acting */
  | { kind: 'question'; text: string; /** paths UploadReply gave, up to 4 (T80) */ images?: string[]; /** New brainstorm (T339): a thread on the Brainstorms list */ brainstorm?: boolean; featurePick?: Partial<FeaturePick> }
  /** Assess (T99): a question asking for a feasibility read on To do idea `about`; the server builds its text and takes the idea's images */
  | { kind: 'question'; about: string }
  /** Respond (T105): a response in the thread of question `followUp` (any of its questions), once its last is answered */
  | { kind: 'question'; text: string; followUp: string }
  /** Make an idea (T105): the PM writes a To do idea from the thread's last answer; its reply lands in To do, linked */
  /** (on a brainstorm, T339, `makeIdea`/`makeTask` may name any answered question in its thread: the card is made from that answer) */
  | { kind: 'question'; makeIdea: string; /** the answer's option picked to make it (T646): the card is written from its words */ option?: string }
  /** Make a task (T251): as Make an idea, its reply queued (the end of Queued), linked */
  | { kind: 'question'; makeTask: string; /** the answer's option picked to make it (T646): the card is written from its words */ option?: string }
  /** Make a study (T406): as Make a task, its reply queued as a research card that says it is a study */
  | { kind: 'question'; makeStudy: string; /** the answer's option picked to make it (T646): the card is written from its words */ option?: string }
  /** Summarize to doc (T508): the Brainstorm's session writes a concept draft from the thread */
  | { kind: 'question'; makeConcept: string }
  /** Save on a concept draft (T508): the (edited) text as knowledge/<slug>.md, through the PM */
  | { kind: 'concept-save'; id: string; slug: string; text: string }
  /** Done on an answer: the question is marked done */
  | { kind: 'question-done'; id: string }
  | { kind: 'question-read'; id: string }
  /** an answered question into or out of the archive (T69), or out of For you (T1048) */
  | { kind: 'question-archive' | 'question-unarchive' | 'question-dismiss'; id: string }
  /** a brainstorm's own response `from` marked as its pick (T406 step 2): the conclusion line */
  | { kind: 'brainstorm-pick'; id: string; from: string }
  /** Close with conclusion (T406 step 2): the line goes to decided.md (B-<id>), the brainstorm out of the open list */
  | { kind: 'brainstorm-close'; id: string; text: string }
  /** Park an idea (T535): `how` "later" → Parked, "no" → Done, dropped (Drop is this); `reason` one line, or none (T1027: nothing asks);
   *  its queued cards leave Queued and stay on the idea, cards in progress finish; `summarize` runs Summarize to doc
   *  first (a Brainstorm's). Kept in <data>/ideas.json */
  | { kind: 'idea-park'; id: string; how: 'later' | 'no'; reason?: string; summarize?: boolean }
  /** Drop (T1028): deletes idea `id`, or its one `study`, for good. `confirm`: the key GET /api/idea-drop gave with the words the
   *  designer was shown; without it, or once what goes has changed, nothing is dropped. `keep`: Keep, after a Drop that failed. */
  | { kind: 'idea-drop'; id: string; study?: string; confirm: string }
  | { kind: 'idea-drop'; id: string; keep: true }
  /** Pick up a parked, done or dropped idea (T535, T1027): Active again, same id and chat; its next turn starts a fresh model session
   *  from its concept and conclusion. A To do idea starts a Brainstorm from its words (a new Q number). `cards`: the
   *  offered cards to put back in Queued (none are re-queued without it) */
  /** `text`, `images` (T858): on a To do note, its chat's first message, sent with the note's words; on a study with no chat
   *  (T1030), the message that starts its chat. */
  | { kind: 'idea-pickup'; id: string; cards?: string[]; text?: string; images?: string[] }
  /** An answer's "Park: …" or "Drop: …" option pressed (T858): `on` the answered question in idea `id`'s chat, `option` its
   *  whole text; its words are the reason. "Decided: …", on an answer from before T1027, does what Done does. Once: a second press is refused. */
  | { kind: 'idea-option'; id: string; on: string; option: string }
  /** The verdict on idea `id`'s prototype (T867), in one press: recorded once and its open look `look` cleared. `text`:
   *  Refine's words (required), Approve's or Proceed's notes, or a line on a Park or Drop. Approve (T1030) settles the study
   *  and starts nothing. `study`, in place of `look`: an open study of the idea with no look up, which takes Approve and Refine. `idea-change` takes the latest verdict back and puts its look up again, until the PM has started on it. Both
   *  need the board page's key. */
  | { kind: 'idea-verdict'; id: string; look?: string; study?: string; verdict: Verdict; text?: string; images?: string[] }
  | { kind: 'idea-change'; id: string }
  /** Queue or Discard on a build guide in idea `id`'s chat (T1030): `on` the turn whose answer has it, `digest` its words as
   *  the page showed them. Queue hands the newest one to the PM as the go for its cards, once: the same words again do
   *  nothing. Discard takes the words out for good, of one not queued. Both need the board page's key. */
  | { kind: 'guide-queue' | 'guide-discard'; id: string; on: string; digest: string }
  /** Stop what a discovery worker is making (T1042): `id` its run. Needs the board page's key. */
  | { kind: 'discovery-stop'; id: string }
  /** Done (T1027), which alone ends an idea, whatever still goes on under it. Needs the board page's key. `idea-reviewed` is
   *  what an app or a tab from before it sends, with fields nothing reads now. */
  | { kind: 'idea-done' | 'idea-reviewed'; id: string }
  /** Keep a line of idea `id`'s chat (T864): `text` its words as they stand in turn `on` (the message or its answer), with
   *  a note or none; and take kept line `line` off again. */
  | { kind: 'idea-keep'; id: string; on: string; text: string; note?: string; by?: 'you' | 'answer' }
  | { kind: 'idea-unkeep'; id: string; line: string }
  /** The model that answers idea `id`'s chat from its next reply on (T900). */
  | { kind: 'idea-model'; id: string; model: ChatModel }
  /** The designer's title for idea `id`'s chat (T1031), over the agent's; "" gives the naming back to the agent. Needs the board page's key. */
  | { kind: 'idea-rename'; id: string; title: string }
  /** Join idea `id`, or the decide `id`, to the idea `into` (T1031); and take the newest join of idea `id` back, until
   *  something new is said in it. Both need the board page's key. */
  | { kind: 'idea-join'; id: string; into: string }
  | { kind: 'idea-unjoin'; id: string }
  /** A side thread on a line of idea `id`'s chat (T869): `line` its words as they stand in turn `on`, `text` the first
   *  message, if any. Then, on side thread `side`: another message; Bring back, which has the thread's own agent write its
   *  conclusion in one line for the main chat; and removing it, with or without messages (a line it brought back stays). */
  | { kind: 'idea-side'; id: string; on: string; line: string; by?: 'you' | 'answer'; text?: string }
  | { kind: 'idea-side-say'; id: string; side: string; text: string }
  | { kind: 'idea-side-back' | 'idea-side-remove'; id: string; side: string }
  /** Start a job → Fable review on an open brainstorm (T507), and Raise its job limit from the refusal ($10 more, a decided.md line) */
  | { kind: 'brainstorm-review' | 'brainstorm-raise'; id: string }
  /** a study into or out of this board's archive (T400) */
  | { kind: 'study-archive' | 'study-unarchive'; name: string }
  /** Needs work on an open study (T406): the designer's words (and images, T396) ring the PM as a `study` bell line */
  | { kind: 'study-needs-work'; name: string; text: string; images?: string[] }
  /** Go ahead on an open study (T406): decided, a decided.md line with the words if any; no bell */
  | { kind: 'study-go'; name: string; text?: string }
  /** Drop an open study (T406): decided and archived, with a one-line reason if any (T1027); no bell */
  | { kind: 'study-drop'; name: string; text?: string }
  /** Make an idea from an answered question (T69, D356): the idea is `text`, as the designer typed it */
  | { kind: 'question-idea'; id: string; text: string }
  /** Restart PM (T50): the doorbell brings the handoff up to date and clears the PM (<state>/pm-restart.json); no bell */
  | { kind: 'restart' }
  /** Restart anyway (T172): only for a stuck PM (PmVitals.stuck); the board ends its Claude and opens a fresh `ringmaster pm`
   *  window (<state>/pm-restart.json, forced); no bell */
  | { kind: 'pm-restart-force' }
  /** Start the PM (T954): only with no PM running; the board opens a `ringmaster pm` window (<state>/pm-restart.json, start); no bell */
  | { kind: 'pm-start' }
  /** Switch the PM's harness/model/effort (`pm` in <data>/settings.json); when `restart` is true and a PM runs, hands off / restarts onto it. */
  | { kind: 'pm-harness'; harness: PmHarness; model?: string; effort?: Effort; restart?: boolean }
export type UploadReply = { ok: true; image: string } | { ok: false; error: string }
export type ActionReply = { ok: true; state: BoardState } | { ok: false; error: string; state: BoardState; /** with a 428 (T803) */ sign?: Sign }
/** What a press that approves something has the designer's passkey sign (core/board/press-touch.mjs): `payload` the text, `challenge` its hash, `allow` the keys registered for this address; `trial`: a press without it is still taken. */
export type Sign = { payload: string; challenge: string; rpId: string; allow: string[]; trial: boolean }
/** A press's signature, base64url: what the browser gave for it, or the iPhone app's own key (T1013). Which of the two a key is, its saved record says. */
export type Signed =
  | { payload: string; id: string; authenticatorData: string; clientDataJSON: string; signature: string }
  | { payload: string; id: string; kind: 'app'; signature: string }
/** GET /api/press-keys: the keys root has saved, those made here and not saved yet, and the command that saves them. */
export type KeysShown = { state: 'none' | 'bad' | 'ok'; why?: string; keys: ShownKey[]; waiting: ShownKey[]; command?: string; /** approvals still open that no key signed, this project's */ open: OpenApproval[]; /** why they can't be read */ openError?: string }
/** One of them (core/board/press-open.mjs): `key` names it in a confirm; `pressed`: the record has the designer's unsigned press for these words */
export type OpenApproval = { key: string; id: string; title: string; words: string; why: string; pressed: boolean; /** the question's own text */ q?: string; /** what it merges, with its commit */ branch?: string; /** what a permission prompt runs */ commands?: string[] }
export type ShownKey = { id: string; name: string; origin: string; code: string; /** the iPhone app's own (T1013); `origin` is then the board's address */ app?: boolean }

/** One reply in stats/replies.jsonl (T475): a message.id of a transcript, once (key: message.id alone; a resumed or forked session copies earlier messages). */
export type Reply = {
  /** Its first line's time. */ at: string
  /** The transcript's session id; a sub-agent's is "<session>/agent-<id>". */ session: string
  /** The reply's message.id. */ id: string
  /** "pm", the sub-agent's agentType, or the member's name. */ who: string
  role: "pm" | "reviewer" | "agent" | "member"
  card: string | null
  /** Which rule gave the card (D-T475attr): command, carried, woke, many (two or more cards: none), none; agent, parent (a sub-agent's); session (a member's). */
  how: "command" | "carried" | "woke" | "many" | "none" | "agent" | "parent" | "session"
  model: string
  /** $ as core/stats.mjs prices it; null for a model it doesn't price. */ cost: number | null
  /** The prompt it read: input + cache read + cache write. */ ctx: number
  /** A sub-agent's reply: counted in cost, not in context per reply. */ side?: true
}
