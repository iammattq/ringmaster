// ringmasterai.dev (T370): a static export (out/), plain files Vercel serves. levain ships TypeScript source, so Next
// compiles it (levain's README, "Compile the source").
// T379: SITE_BASE_PATH=/preview/site builds it for the tailnet preview (https://<laptop>/preview/site/): every page
// link, script, style and font then lives under that path. Unset (Vercel's build), the site stays at the root. The
// layout's own <link> to /levain/themes.css reads it as BASE_PATH, as Next prefixes only its own assets and links.
export const basePathOf = (v = process.env.SITE_BASE_PATH) => {
  if (!v) return '';
  if (!/^(\/[A-Za-z0-9._-]+)+$/.test(v)) throw new Error(`SITE_BASE_PATH is a path like /preview/site (no trailing slash), not ${JSON.stringify(v)}`);
  return v;
};
const basePath = basePathOf();

/** @type {import('next').NextConfig} */
export default {
  output: 'export',
  transpilePackages: ['@levain/tokens', '@levain/ui-react'],
  images: { unoptimized: true },
  ...(basePath ? { basePath } : {}),
  env: { BASE_PATH: basePath },
};
