#!/usr/bin/env node
// The PM's sub-agent definitions for `claude --agents`, from the playbook's agent files (frontmatter: name,
// description, tools, model; the body is the prompt). Prints the JSON object.
//
//   node core/agents.mjs playbook/reviewer.md [more.md…]
import fs from "node:fs";
import { isMain } from "./queue-lib.mjs";

/** One agent file as [name, { description, prompt, tools?, model? }]. */
export function parseAgent(text) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error("no frontmatter");
  const head = Object.fromEntries(m[1].split("\n").map(l => /^(\w+):\s*(.*)$/.exec(l)).filter(Boolean).map(x => [x[1], x[2].trim()]));
  if (!head.name || !head.description) throw new Error("an agent needs name and description");
  const def = { description: head.description, prompt: m[2].trim() };
  if (head.tools) def.tools = head.tools.split(",").map(t => t.trim()).filter(Boolean);
  if (head.model) def.model = head.model;
  return [head.name, def];
}

const files = isMain(import.meta.url) ? process.argv.slice(2) : [];
if (files.length) console.log(JSON.stringify(Object.fromEntries(files.map(f => parseAgent(fs.readFileSync(f, "utf8"))))));
