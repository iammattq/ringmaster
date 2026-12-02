// /levain/themes.css: levain's generated themes, byte for byte the pinned commit's (levain's README, "Colour before
// JavaScript"). Emitted as a file by the static export.
import { themesCss } from '../../levain';

export const dynamic = 'force-static';

export function GET() {
  return new Response(themesCss(), { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
}
