// Paths and words as setup prints them in a command to paste.
export const shq = s => `'${s.replace(/'/g, `'\\''`)}'`;
export const shWord = s => (/^[\w./@%+=:,-]+$/.test(s) ? s : shq(s));
const shNames = p => p.split('/').map(n => (n ? shWord(n) : n)).join('/');
/** A path as a command takes it: ~ outside the quotes, each name quoted only where it must be. */
export const shPath = (p, home) => (p === home ? '~' : p.startsWith(`${home}/`) ? `~/${shNames(p.slice(home.length + 1))}` : shNames(p));
