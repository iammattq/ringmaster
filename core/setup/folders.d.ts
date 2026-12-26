// What the board's page and server say to each other about folders (T1058, core/setup/folders.mjs): beside core/types.d.ts,
// whose ReposReply and AddRequest these add to. Every path is all of it, or from ~.
import type { AddRequest, ReposReply } from "../types";

/** A folder `leads` elsewhere when it's a link: the folder it leads to, which is what gets added. */
type Leads = { leads?: string };
/** GET /api/repos: the git repos in `where`, and `folders`, those that aren't in Git yet. `missing`: `where` isn't there yet
 *  (~/Projects; a new project makes it). `problem`: why `where` can't be looked in. `stuck`: why Git can't start in a folder there. `who`: what Git doesn't know yet, and
 *  needs before it can start in a folder. `cant`: the other folders in `where`, and why each can't be added, a sentence (T1068). */
export type FoldersReply = Omit<ReposReply, "repos"> & {
  repos: (ReposReply["repos"][number] & Leads)[]; folders: ({ folder: string; settings?: boolean; runsOn?: string } & Leads)[]
  missing?: boolean; problem?: string; stuck?: string; who?: ("name" | "email")[]
  cant?: ({ folder: string; why: string } & Leads)[]
}
/** GET /api/folders: the folders in `where`, to look in; `git` is a repo, so there's nothing to look in there. `up`: the folder above, or
 *  null when that can't be looked in. */
export type BrowseReply = { ok: true; where: string; up: string | null; folders: ({ folder: string; git?: boolean } & Leads)[] }
/** POST /api/add-project: `folder` is a name in `in` (left out: where projects are kept). `start`: it isn't in Git yet, so start it there.
 *  `make`: there's none yet, so make it. `who`: for Git, when it doesn't know. */
export type AddFolder = AddRequest & { in?: string; start?: boolean; make?: boolean; who?: { name?: string; email?: string } }
/** Its reply. `files`: the command that commits what a folder new to Git had in it: workers can't see those files until then. */
export type Added = { ok: true; project: string; warning?: string; commit?: string; files?: string }
