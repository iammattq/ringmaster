// /install.sh: the repo's own installer, from the same commit as the page, so the curl line can't drift from it (T368).
import fs from 'node:fs';
import path from 'node:path';

export const dynamic = 'force-static';

export function GET() {
  return new Response(fs.readFileSync(path.join(process.cwd(), '../install.sh')), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
