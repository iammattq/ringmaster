#!/usr/bin/env node
// Copies the snapshot (demo-data/demo/) in beside the built preview (dist-demo/demo/), ready to deploy as static files.
import fs from 'node:fs';
import path from 'node:path';
const here = path.dirname(new URL(import.meta.url).pathname);
const from = path.join(here, '..', 'demo-data', 'demo'), to = path.join(here, '..', 'dist-demo', 'demo');
if (!fs.existsSync(path.join(from, 'state.json'))) throw new Error('no snapshot: run node demo/snapshot.mjs first');
if (!fs.existsSync(path.join(here, '..', 'dist-demo', 'index.html'))) throw new Error('no build: run pnpm build:demo first');
fs.rmSync(to, { recursive: true, force: true });
fs.cpSync(from, to, { recursive: true });
console.log('preview ready in', path.dirname(to));
