import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { execSync } from 'node:child_process';
import fs from 'node:fs';

// what the phone's ?debug overlay names as the build (the commit, and the levain it was built with)
// BUILD_COMMIT when a job builds from a snapshot commit (ringmaster heavy does), else this checkout's HEAD
const commit = process.env.BUILD_COMMIT || (() => { try { return execSync('git rev-parse --short HEAD', { cwd: import.meta.dirname }).toString().trim(); } catch { return 'unknown'; } })();
const levain = (() => { try { return JSON.parse(fs.readFileSync(`${import.meta.dirname}/node_modules/@levain/ui-react/package.json`, 'utf8')).version; } catch { return 'unknown'; } })();

// The board's page: `pnpm build` writes dist/, which `ringmaster board` serves (ringmaster sync builds it once per
// version). No session runs a dev server; captures use the built page against the real server.
export default defineConfig({ root: import.meta.dirname, plugins: [react(), tailwindcss()], define: { __BUILD__: JSON.stringify(`${commit}, levain ${levain}`) }, build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 2048 } });
