// What the board's page and server say to each other about folders (T1058, core/setup/folders.mjs): beside core/types.d.ts,
// whose ReposReply and AddRequest these add to. Every path is all of it, or from ~.
import type { AddRequest, ReposReply } from "../types";

/** A folder `leads` elsewhere when it's a link: the folder it leads to, which is what gets added. */
type Leads = { leads?: string };
/** GET /api/repos: the git repos in `where`, and `folders`, those that aren't in Git yet. `missing`: `where` isn't there yet
 *  (~/Projects; a new project makes it). A repo's `github`: it's a project on the board with no remote, so it can be put on GitHub (T1075). `problem`: why `where` can't be looked in. `stuck`: why Git can't start in a folder there. `who`: what Git doesn't know yet, and
 *  needs before it can start in a folder. `cant`: the other folders in `where`, and why each can't be added, a sentence (T1068). */
export type FoldersReply = Omit<ReposReply, "repos"> & {
  repos: (ReposReply["repos"][number] & Leads & { github?: boolean })[]; folders: ({ folder: string; settings?: boolean; runsOn?: string } & Leads)[]
  missing?: boolean; problem?: string; stuck?: string; who?: ("name" | "email")[]
  cant?: ({ folder: string; why: string } & Leads)[]
}
/** GET /api/folders: the folders in `where`, to look in; `git` is a repo, so there's nothing to look in there. `up`: the folder above, or
 *  null when that can't be looked in. */
export type BrowseReply = { ok: true; where: string; up: string | null; folders: ({ folder: string; git?: boolean } & Leads)[] }
/** POST /api/add-project: `folder` is a name in `in` (left out: where projects are kept). `start`: it isn't in Git yet, so start it there.
 *  `make`: there's none yet, so make it. `who`: for Git, when it doesn't know. */
export type AddFolder = AddRequest & { in?: string; start?: boolean; make?: boolean; who?: { name?: string; email?: string } }
/** Its reply. `files`: the folder was new to Git and has files in it: workers can't see those until they're saved (SaveList). `github`: it has no remote (GitHubLook). */
export type Added = { ok: true; project: string; warning?: string; commit?: string; files?: boolean; github?: boolean }

/** POST /api/save-files { project } (T1069, core/setup/save.mjs): what is in the project's folder and not saved in Git. `folders`: those at the top, ""
 *  for the files in none, and `moreFolders` past the most a page is sent. `gone`: saved before and deleted since. `points`: files that look like
 *  a secret or are too big for GitHub, which are left out unless taken, or are very big; `morePoints`: those of the first two past the most shown, left out too, and `moreSize` theirs. `not`: never saved, and why.
 *  `changed`: the files weren't as listed before, so nothing was saved and this is the new list. */
export type SaveList = {
  ok: true; seen: string; files: number; size: number; gone: number; changed?: boolean
  folders: { folder: string; files: number; size: number }[]; moreFolders?: number
  points: SavePoint[]; morePoints?: number; moreSize?: number; not: { name: string; why: string }[]
}
export type SavePoint = { i: number; name: string; size: number; why: string; secret?: boolean; large?: boolean; tooLarge?: boolean; tracked?: boolean }
/** The same with that list's `seen`: saves it. `take`: those that start left out (`secret`, `tooLarge`) to save after all; `leave`: the other big ones not to; each by its `i`. */
export type SavePress = { project: string; seen?: string; take?: number[]; leave?: number[] }
/** `saved.ignore`: only .gitignore was saved. `out`: the files left out, now in .gitignore (`ignored`); `before`: those saved before, which Git
 *  still follows; `still`: those another .gitignore brings back. */
export type Saved = { ok: true; saved: { files: number; gone: number; size: number; ignore?: boolean }; out: string[]; ignored: boolean; before?: string[]; still?: string[]; not: SaveList["not"] }

/** POST /api/github { project } (T1069, core/setup/github.mjs): what putting the project on GitHub would do. `remote`: it has one already, so there's
 *  nothing to offer. `missing`: no gh, or it isn't signed in, and what puts that right. `head`: what is saved, "" for nothing yet; `unsaved`: files
 *  that don't go. `stops`: what looks like a secret, so there is no upload until it's gone (`n` places, the first in `commit`).
 *  `found` (T1075): the names, addresses, paths and computers the push check found, all of them, which a press can let through: `n` places in `files` files, one of them `where`.
 *  `points`: files that look like a secret or are very big, `old` in an earlier commit only; `tooLarge`: GitHub would refuse one; `lfs`: Git LFS keeps some, which aren't sent from here. `made`: the
 *  repo a press before this made, whose upload failed: the next one uploads there. `changed`: it wasn't as looked at, so nothing was done. */
export type GitHubLook = { ok: true; remote: true; changed?: boolean } | { ok: true; missing: { why: string; commands: string[] } } | GitHubReady
export type GitHubReady = {
  ok: true; changed?: boolean; account: string; name: string; branch: string; head: string; files: number; unsaved: number
  stops: { name: string; why: string; commit: string; line?: number; n: number }[]; moreStops?: number
  found: GitHubFound[]
  points: { name: string; size?: number; why: string; old?: boolean; tooLarge?: boolean; lfs?: boolean }[]; morePoints?: number; tooLarge?: boolean; lfs?: boolean
  made?: GitHubRepo
}
/** `value`: the thing itself, as it's written in the first place found. */
export type GitHubFound = { kind: "private name" | "email" | "home path" | "host"; value: string; n: number; files: number; where: { name: string; commit: string; line?: number } }
export type GitHubRepo = { name: string; url: string }
/** The same with the repo's name, and the account and head that were shown: makes the repo, always private, and uploads. `anyway`: what was `found`,
 *  let through; anything found that isn't in it uploads nothing. */
export type GitHubPress = { project: string; name?: string; account?: string; head?: string; anyway?: Pick<GitHubFound, "kind" | "value">[] }
export type GitHubDone = { ok: true; done: GitHubRepo; unsaved: number }
/** `made`: the repo is there, and what failed came after. `taken`: the name is. */
export type GitHubRefusal = SaveRefusal & { made?: GitHubRepo; taken?: boolean; forget?: boolean }
/** `command`: what puts it right, to run in a terminal. */
export type SaveRefusal = { ok: false; error: string; command?: string }
