// T246 round 2: the track's tempo and its first downbeat, from a 16-bit PCM WAV (no dependencies). Runs on the PC:
//   node e2e/t246-beat.mjs <wav> <out.json>
// An onset envelope (rectified rise of a low-passed energy, 10 ms hops), its autocorrelation over 60–180 BPM for the
// beat, the phase that best sits on its onsets, and of the four beats in a bar the one with the most low end (the kick).
import fs from 'node:fs';
const [wav, outFile] = process.argv.slice(2);
const b = fs.readFileSync(wav);
let o = 12, fmt, data;
while (o < b.length) { const id = b.toString('ascii', o, o + 4), n = b.readUInt32LE(o + 4); if (id === 'fmt ') fmt = { ch: b.readUInt16LE(o + 10), rate: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) }; if (id === 'data') { data = [o + 8, n]; break; } o += 8 + n + (n & 1); }
const { ch, rate, bits } = fmt, step = bits / 8, frames = Math.floor(data[1] / (step * ch));
const dur = frames / rate;
const sample = i => { let s = 0; for (let c = 0; c < ch; c++) { const p = data[0] + (i * ch + c) * step; s += bits === 16 ? b.readInt16LE(p) / 32768 : bits === 24 ? (b.readIntLE(p, 3) / 8388608) : b.readInt32LE(p) / 2147483648; } return s / ch; };
const hop = Math.round(rate / 100), n = Math.floor(frames / hop);
const low = new Float64Array(n), all = new Float64Array(n), high = new Float64Array(n);
let lp = 0, lp2 = 0; const a = 1 - Math.exp(-2 * Math.PI * 150 / rate), a2 = 1 - Math.exp(-2 * Math.PI * 1500 / rate);
for (let k = 0; k < n; k++) { let el = 0, ea = 0, eh = 0; for (let i = k * hop; i < (k + 1) * hop; i++) { const s = sample(i); lp += a * (s - lp); lp2 += a2 * (s - lp2); const h = s - lp2; el += lp * lp; ea += s * s; eh += h * h; } low[k] = Math.sqrt(el / hop); all[k] = Math.sqrt(ea / hop); high[k] = Math.sqrt(eh / hop); }
const onset = (e) => { const r = new Float64Array(n); for (let k = 1; k < n; k++) r[k] = Math.max(0, Math.log(1e-4 + e[k]) - Math.log(1e-4 + e[k - 1])); return r; };
const on = onset(all), onL = onset(low), onH = onset(high);
const env = on.map((v, k) => v + 2 * onL[k]);
const first = all.findIndex(v => v > 0.01) / 100;
let best = null;
for (let bpm = 60; bpm <= 180; bpm += 0.05) {
  const lag = 6000 / bpm; let s = 0;
  for (let k = 0; k + 4 * lag < n; k++) { const i = Math.round(k + lag), j = Math.round(k + 2 * lag), l = Math.round(k + 4 * lag); s += env[k] * (env[i] + 0.5 * env[j] + 0.25 * env[l]); }
  if (!best || s > best.s) best = { bpm, s };
}
const scores = [];
for (const m of [0.5, 1, 2]) { const bpm = best.bpm * m; if (bpm < 60 || bpm > 180) continue; const lag = 6000 / bpm; let s = 0; for (let k = 0; k + lag < n; k++) s += env[k] * env[Math.round(k + lag)]; scores.push({ bpm, s }); }
// refine: the phase (in hops) that collects the most onset on the beat grid
const lag = 6000 / best.bpm; let ph = 0, phs = -1;
for (let p = 0; p < lag; p += 0.25) { let s = 0; for (let t = p; t < n; t += lag) { const k = Math.round(t); s += env[k] + 0.5 * ((env[k - 1] ?? 0) + (env[k + 1] ?? 0)); } if (s > phs) { phs = s; ph = p; } }
const kick = [0, 0, 0, 0];
for (let i = 0, t = ph; t < n; t += lag, i++) kick[i % 4] += onL[Math.round(t)] + (low[Math.round(t)] ?? 0);
const snare = [0, 0, 0, 0];
for (let i = 0, t = ph; t < n; t += lag, i++) { const k = Math.round(t); snare[i % 4] += Math.max(onH[k] ?? 0, onH[k + 1] ?? 0, onH[k - 1] ?? 0); }
// the snare's two beats (2 and 4) are the pair i, i+2 with the most; the downbeat is the beat before the first of them
const pair = [0, 1].map(i => snare[i] + snare[i + 2]), sn = pair[0] > pair[1] ? 0 : 1;
const down = (sn + 3) % 4, downByKick = kick.indexOf(Math.max(...kick));
const beat = 60 / best.bpm, firstDown = (ph / 100) + down * beat;
const res = { file: wav, rate, ch, bits, durationS: +dur.toFixed(3), firstSoundS: first, bpm: +best.bpm.toFixed(2), beatS: +beat.toFixed(4), barS: +(4 * beat).toFixed(4),
  firstBeatS: +(ph / 100).toFixed(3), firstDownbeatS: +firstDown.toFixed(3), kickByBeat: kick.map(v => +v.toFixed(2)), snareByBeat: snare.map(v => +v.toFixed(2)), downByKick, bars: +((dur - firstDown) / (4 * beat)).toFixed(2),
  candidates: scores.map(s => ({ bpm: +s.bpm.toFixed(2), s: +s.s.toFixed(1) })) };
// the loudness per bar, to see the drops and the build
res.barLoudness = []; for (let t = firstDown; t < dur; t += 4 * beat) { const k0 = Math.round(t * 100), k1 = Math.min(n, Math.round((t + 4 * beat) * 100)); let s = 0; for (let k = k0; k < k1; k++) s += all[k]; res.barLoudness.push(+(s / Math.max(1, k1 - k0)).toFixed(3)); }
fs.writeFileSync(outFile, JSON.stringify(res, null, 1) + '\n');
console.log(JSON.stringify(res));
// the loudness per beat over the first 24 beats from the first beat, to find the entry (it lands on a downbeat)
const perBeat = []; for (let i = 0, t = ph / 100; i < 24; i++, t += beat) { const k0 = Math.round(t * 100), k1 = Math.round((t + beat) * 100); let s = 0; for (let k = k0; k < k1; k++) s += all[k]; perBeat.push(+(s / (k1 - k0)).toFixed(3)); }
console.log('perBeat', JSON.stringify(perBeat.map((v, i) => [i, +(ph / 100 + i * beat).toFixed(2), v])));
