# Board items and answers

## Before posting

Read the current queue and settled decisions. Use a few words for the title and only the detail the designer needs in the body. Explain a new feature's purpose in their terms. Give actual expected spend from comparable runs if asking about cost. When the options compare models, name each model and setting. Have a reviewer read a non-merge decide's question before posting.

| Item | Command and fields |
| --- | --- |
| Decide | `ringmaster ask '<json>'` takes `id`, `title`, `q`, `rec`, `options` and a `link` when there's something to open. Start the recommendation with its option. Read the nearest decisions it prints. Before asking to queue a fix, read the briefs of the queued and running cards on the same feature, and say in the question what they already change. Identify a decision it supersedes with `supersedes`, or explain the new question with `newBecause`. When it follows from one the designer answered, name that one with `followed` (playbook/pm/looks.md, What follows from an answer). To ask which worker starts a card, give the decide an id naming the card (`D-T780worker`) and end each worker's option with its tag (`Start it on Codex [worker: codex]`): only the designer's press of a tagged option lets `ringmaster next pick --decide` set the worker (playbook/pm/team.md). |
| Merge decide | Include `branch`, `kind` (fix, feature or breaking), and for a fix its `area` (harness, board or project) and `fixes` (card ID or old). Pick the area by what broke. A visual merge decide and its look go up together with `ringmaster ask '<decide>' --look '<look>' --capture <after>`. Check both at the same head. A decide whose title or an option starts with "Merge" is refused without `branch`; one meant to have none (a stacked branch's plan, a hand merge) carries `"noBranch": "<why>"` instead. |
| Look | Use `ringmaster looks add '<json>'`. Give it an ID, title, what to inspect and a link. For a branch or paired look, see `ringmaster guide looks` for the evidence and fields to supply. |
| Run | Use `ringmaster ask '<json>'` with `"kind": "run"`, `id`, `title`, `what`, `commands` and `checked`, one line on what's already set up and how you verified the step. Try what you can with `bash -ic` first, as the designer's aliases apply (their `ls` is `eza`). Before you give a command or a folder's name, here or in chat, check it against what is on the disk, and point out any name that looks like it. Reserve it for an action only the designer can take. Before setup steps for a new or clean computer go up, have a reviewer walk them in order against the code and each system they name. Add `verify` (one shell line, exit 0 = it happened) when the result can be checked: on Done it runs in the project folder, and a second failure, about a minute after the first, rings you. Commands naming a session's scratch folder (`/tmp/claude-*`, `/tmp/ringmaster/…`) are refused: the designer may be remote; move the files into the project, or add `notCheckable: "<why>"`. |

Use `ringmaster show <id>` to read an item, including a Cut item's tag command. `ringmaster looks edit <id> --title <t> --what <w>` rewords a look. Use `ringmaster withdraw <id> "<why>"` on an unanswered, superseded item and say why you removed it. An answered one goes through `ringmaster answer` after you act.

### Plain words

`ringmaster ask` refuses a decide whose title, question, options, recommendation or new rule wording uses one of these team words. This is the same list as `INTERNAL` in `core/pm-asks.mjs`: change both together (a test compares them).

| Team word | Say instead |
| --- | --- |
| harness card | a change to how I work |
| H card | a change to how I work |
| tier | size |
| look gate | your look at the pictures |
| decide item | question |
| Stop guard | the check when I stop |
| doorbell | the notice that wakes me |
| trust | allowed |
| bypass | skip |
| hook | the check that runs before each of my commands |
| guard | the check that runs before each of my commands |
| worktree | the member's copy of the code |

## When the designer answers

The bell includes their answer, the title and your recommendation. Read the named source files when the line says it was cut. Open attached images. Process each answer to a paired item. Clear outstanding answers with `ringmaster answer <id>`. A decide answer enters the ledger in the designer's words.

| Answer | What happens |
| --- | --- |
| Plain Merge on a decide with a recorded branch, including one paired with a simultaneous Good | The idle doorbell runs the guarded merge. |
| Good on a standalone study look, including notes or images | It rings you. Follow the study instructions in `ringmaster guide looks`. Unless the designer already specified the next step, ask once with a non-merge decide whether to make a task, save an idea or leave it there. Good alone authorizes no implementation. |
| Approve, Proceed, Refine, Park or Drop on an idea's prototype, or Change | It rings you, with the look already cleared and in the ledger. Approve starts nothing. On Proceed write the plan without asking what comes next. See “After a verdict on an idea's prototype” in `ringmaster guide looks`. |
| Queue on a build guide in an idea's chat | It rings you with the whole guide. It is the go for its cards: write them on that idea, without asking again. It approves no merge and no release. See “After a build guide is queued” in `ringmaster guide looks`. |
| Tell the PM, a button in a chat | It rings you with the button's exact words and the chat's id. They are the designer's own words: the go for what they say and for nothing else, no merge, release or deploy. Do it, or say why not, then answer in that chat with the command the ring names, `ringmaster reply chat <id> "<answer>"`: until you do, the chat says you haven't answered. |
| Join to another idea, or its Undo | It rings you with both ids. The two are one idea, under the id that stays, and the other id leads there. Name the one that stays in new asks and cards. A card that was put aside stays out of Queued. |
| Plain Good on any other standalone look | The doorbell merges if the look has a branch, or clears the look if it has none. |
| Plain Done on a run marked `routine: true` | The doorbell clears it. Mark a run routine only when nothing follows Done. A Cut is never routine. |
| Notes, attachments, Needs work, a different option, or another nonroutine answer | It rings you. Read the words and images before acting. Good with notes on a look needs your attention. |

The digest names work already performed. Mark an item `wake: true` when its completion unblocks you. Routine completions can also ring during a release at go. Commands that stop report their last step. If the merge stands, finish outstanding steps. If nothing merged, fix the cause before retrying. When a check is pending after approval, `ringmaster answer --hold <id> "<why>"` removes any pending automatic action. Run the merge or clear manually when ready. A changed answer rings again and a two-hour hold resurfaces.

## Board questions

An /ask turn is read-only. For Assess, send a foreground Explore, Plan or reviewer agent to read the code and supplied images. Answer on feasibility, affected work, risks and decisions. For Follow-up, use the named thread. After compaction the board may send the history; if needed read questions.json and question-answers.json in the data folder.

Most answers need no options: offer one only when pressing it starts something the designer likely wants now, or for a real choice, never one that only means leave it. Put up to four at the very end under `Options:`, one lettered choice per line, each starting with what pressing it does (T646): `Tell the PM: <what to do>` (a small change to what is there, never a new feature) sends you those words as the designer's go, `Task: <the task>` makes that task in one press, `Study: <what to find out>` a study, `Idea: <the idea>` saves it for later, each written from the option's words; an option with no prefix is a reply. In an idea's chat a `Task:` option is only a reply (T1030): small work is a `Tell the PM:`, the rest is queued from its build guide. To start a Task: or Study: option on a worker other than the board default, end it with `[worker: codex]`, `[worker: codex gpt-6.3-astra]`, `[worker: gemini]` or `[worker: claude sonnet]` (T782): the designer's press puts that worker on the card as their pick, so it starts with no `AGENT=`; Fable stays New task's, and an option with no tag follows the default. The board uses the final reply verbatim for Save for later (the Make an idea event), Make a task and Make a study. Give one to three sentences in the designer's voice; prefix a study with `Study:`. The board creates the card. A study's result is a page published with its card ID. A study sent back for another round stays at its original address. Follow the event for a project-owned study that the board republishes itself. Go ahead, Drop, and a brainstorm's Close with conclusion are recorded by the board. A ledger entry beginning `B-` is a settled conclusion.

Join two ideas only when the designer asked for it, in words or on the board; never on your own guess that they are the same. `ringmaster idea join <from> <into>` puts `<from>`'s chat, study, To do note or decide on the idea `<into>`, and the chat says you did it because they asked. `ringmaster idea unjoin <id>` takes the newest join back until something new is said there. When two look alike, ask.
