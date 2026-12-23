---
name: ringmaster-board
description: How the Ringmaster board works, for the person (the designer) who answers on it. Use when someone asks how the board works, what a column or card means, what a decide, a look or a run wants from them, what a status ring means, or how to add a feature, answer a question, compare a before and after, merge, or release. A short map that points into Ringmaster's docs/ for the detail.
---

# The Ringmaster board

Ringmaster runs a project with one Claude Code **PM** session and a team of **member** sessions. A person, the
**designer**, steers it through a web board at http://localhost:4777. The PM writes briefs, opens members, reviews and
merges; members do one task each on their own branch and never merge. The board shows only what needs the designer.

Answer from what's below, and read the linked page when someone wants more. If something here disagrees with what the
person sees on their board, believe the board and say so.

## The layout

The header has three tabs: **Product**, **Knowledge** and **Metrics** (on a phone, rows in the menu). Product shows the switch
**Ideas** | **Build and Deploy**, and goes back to whichever was last. **Your work** runs across the top of Product and Knowledge: everything waiting on the designer, as a stack, each card naming its feature. **Show all N** spreads it out;
**Stack** folds it again.

- **Ideas**: the list at the left (Active and Parked; its search box finds the done and dropped ones) and the
  **Chat** beside it. It opens on "What's on your mind?", where a line starts a new feature; pick one from the list and its
  chat is there instead. **New** in the list's head goes back to the empty box. **This idea** at the top of a chat opens
  its stages, from Talk to Done, and its cards.
- **Build and Deploy**: four columns. **Queued** (approved work, in order, waiting for a member), **In progress** (one card per
  member at work, its latest line under it, and a count like "3 / 4": members working / the pool's size), **In review**
  and **Done**, grouped by release, the planned one with **Release…** on it.

**Knowledge** is what is true now: a document for each subject, with its rules in plain words, then its open questions. Pick
one to read it beside the list; its contents list jumps to a part (on a phone or a narrow window it's behind **Contents**). A rule nobody decided
says it's from the code; one with new words decided shows them as not live yet.

**Metrics** shows shipping (releases so far, how often, what's done but not released, PRs) and each release's figures.
On a phone the view switch sits above the column pills, and the columns are swiped one at a time: two in
Ideas (it opens on the chat; the list is a swipe or a tap away), four in Build and Deploy.

More: [A day with it](https://github.com/iammattq/ringmaster/blob/main/docs/day.md),
[the README's screenshots](https://github.com/iammattq/ringmaster/blob/main/README.md)

## The rings

Each card leads with a small glyph, and each column's head carries its column's glyph, so the heads are the legend.
Plain grey is normal; colour means look now.

| Glyph | Means |
|---|---|
| dashed ring | a feature, or a stage not reached yet |
| numbered list | queued, not started |
| three arcs, turning / still | a member working / idle |
| faint ring, one wide gap | a member that's gone silent |
| ring with a centre dot | waiting on you (amber when it blocks running work) |
| ring with a bar, red | blocked, or an alarm |
| ring with an upright bar and dot, amber | a warning, such as a release warning |
| ring with a question mark | a question you asked |
| closed ring with a check | done |

Hover a glyph, or open the card: the dialog's head names the status in words.

More: [A day with it](https://github.com/iammattq/ringmaster/blob/main/docs/day.md)

## What each card in Your work wants

- **decide**: a question whose answer changes what gets built. It shows the PM's options, one tagged
  **Recommended**. Pick one, or answer in your own words (or both), then **Send**.
- **look**: something to see: a screenshot, a preview link, or a before and after. Answer **Good** or
  **Needs work**. Needs work always needs words saying what's wrong; it won't send without them.
- **run**: something only you can do on your own machine, such as a login or a token. It lists the commands, each with a
  copy button. Do them, then press **Done**, or say what happened. A permission prompt has **Allow** and **Deny**
  instead.
- A look made for a decide sits pinned over it as one card: give the look's verdict first (Good goes on to the decide,
  Needs work with its words sends at once), then the decide.
- An **answer** to a question you asked shows here too; **Done** puts it away.
- A **Cut** card says a version is ready to release.

Your answer rings the PM, which acts on it. Routine answers don't wait for the PM at all (see Merging below).

More: [A day with it](https://github.com/iammattq/ringmaster/blob/main/docs/day.md)

## The usual moves

**Start a feature, ask, or make a task.** **New** at the head of the list starts a feature as a conversation with the PM,
in its chat; from there the PM makes its cards (**Make a task**), and they show in **This idea**. **Park** puts a feature
aside (Later, as Parked; or No, as Done and dropped), with a line of why; **Pick up** brings a Parked one back.

The round button at the bottom right opens the + window: one box with three tabs at the top, **Feature**, **Task** and
**Ask**. Type, pick a tab, send.

- **Feature** starts a feature, as **New** does: the board switches to Ideas with its chat open (on a phone, the
  Chat column), and the PM's first answer arrives there.
- **Task** goes straight to Queued, for the PM to brief. **Park** on a Queued card's dialog makes it a Parked feature.
- **Ask** asks the PM about the work. It answers in Your work and doesn't act on it. Reply, and at your third message
  the thread becomes a feature, Active in Ideas.

Paste a screenshot to attach it. Each tab keeps its own draft through a close or a reload until it's sent; switching
to a tab with nothing in it takes what you typed along. A task's chat starts with the words you filed it with.
You can also just tell the PM in its terminal. Either way it proposes the task and waits for your go before a member starts.

**Answer a decide.** Open it from Your work, read the options, pick or write, Send.

**Compare a before and after.** A look shows its After as a thumbnail. Open it: when the two images are the same
shape they open in a slider (drag across to compare); otherwise they sit side by side. The left one is labelled
**Before** (main today), or **Reference** when the work copies a design.

**Merge.** You don't merge by hand. "Merge" on a merge decide, or **Good** on a look that has a branch, runs the merge
itself: a guard, the git merge, the done line, the board. The PM hears about it afterwards. Needs work, notes on a Good,
or any other answer rings the PM, which acts on your words.

**Release.** When a version is ready, a **Cut** card appears in Your work, and Done's planned group has **Release…** too. Pressing
**Release** is your go; the PM tags it. A project with a deploy command gets a **Deploy** button on the last shipped release that asks first.

More: [A day with it](https://github.com/iammattq/ringmaster/blob/main/docs/day.md),
[Commands](https://github.com/iammattq/ringmaster/blob/main/docs/commands.md)

## Members and the pool

Members are named eng1, eng2… (the pool) or by role. Each works one task in its own git worktree and window, commits as
it goes, and reports done; its latest line shows under its card in In progress. The pool's size is the settings button
at the right of the In progress head.

More: [The members and the pool](https://github.com/iammattq/ringmaster/blob/main/docs/members.md),
[Heavy jobs](https://github.com/iammattq/ringmaster/blob/main/docs/heavy-jobs.md)

## Starting and fixing

`ringmaster pm` in a project starts the PM; the board runs as a service. A board on a phone goes through Tailscale.
When something looks wrong (an old page, a refused command, a member that won't open), the troubleshooting page lists
the messages and what to do.

More: [Install](https://github.com/iammattq/ringmaster/blob/main/docs/install.md),
[Add it to a project](https://github.com/iammattq/ringmaster/blob/main/docs/projects.md),
[Connecting remotely](https://github.com/iammattq/ringmaster/blob/main/docs/remote.md),
[Troubleshooting](https://github.com/iammattq/ringmaster/blob/main/docs/troubleshooting.md),
[Layout of the repo](https://github.com/iammattq/ringmaster/blob/main/docs/layout.md)
