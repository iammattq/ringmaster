// A computer that was added (T987) and runs jobs (T988), from this computer's side: the login a project has there.
import crypto from "node:crypto";
import { place } from "../press-sign.mjs";

/** The login a project's jobs run as on an added computer. It comes from the project alone, and two projects never share
 *  one: the name is for a person who looks, the rest is from where the project is here. */
export const loginFor = ({ name, root }) => loginAt({ name, root: place(root) });
/** The same for a project as an approval signed it: its folder is the one the login was made from, wherever it is now. */
export function loginAt({ name, root }) {
  const slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 20).replace(/-+$/, "") || "project";
  return `rm-${slug}-${crypto.createHash("sha256").update(root).digest("hex").slice(0, 6)}`;
}

/** The end of the reply to a computer that was approved: a login for each project, which approval made them, and last the
 *  line that says so. join.sh acts on none of it before that last line. */
export const approvedReply = ({ approval, logins, names }) => [...logins.map((l) => `login ${l}`), `approval ${approval}`, `approved ${names}`].join("\n") + "\n";
