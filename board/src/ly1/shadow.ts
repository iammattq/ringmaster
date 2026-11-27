// T209: a box-shadow's transparent twin: every layer's colour with its alpha set to 0 and the rest (offsets, blur, spread,
// inset) untouched, so framer can tween a shadow to nothing and back without a pop. Handles rgb()/rgba()/hsl()/hsla()/
// hwb()/lab()/lch()/oklab()/oklch()/color() in comma or space syntax (with or without "/ alpha") and #rgb/#rgba/#rrggbb/
// #rrggbbaa, in any number of comma-separated layers. A colour it doesn't know (a keyword like "black") is left as is.
const FN = /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(([^()]*)\)/gi;
const HEX = /#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})\b/gi;

function zeroFn(name: string, args: string): string {
  const slash = args.indexOf('/');
  if (slash >= 0) return `${name}(${args.slice(0, slash).trimEnd()} / 0)`;
  if (args.includes(',')) {
    const parts = args.split(',').map(p => p.trim());
    return `${name}(${[...parts.slice(0, 3), '0'].join(', ')})`;
  }
  return `${name}(${args.trim()} / 0)`;
}

function zeroHex(h: string): string {
  if (h.length === 3 || h.length === 4) return `#${h.slice(0, 3)}0`;
  return `#${h.slice(0, 6)}00`;
}

export function transparentShadow(shadow: string): string {
  return shadow.replace(FN, (_, name: string, args: string) => zeroFn(name, args)).replace(HEX, (_, h: string) => zeroHex(h));
}
