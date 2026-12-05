// Model-free word timing refinement from the audio itself (no WhisperX needed).
// For each phrase: finds where the vocal burst actually ends before the next line (last strong onset),
// then spreads the words over [start, vocalEnd] and snaps word boundaries to nearby onsets.
// Never prints lyric text.
import fs from "node:fs";
import { spawnSync } from "node:child_process";

const SR = 16000, N = 1024, HOP = 160; // 10 ms frames

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = i + k + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

export function onsetCurve(audioPath) {
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", audioPath, "-vn", "-ac", "1", "-ar", String(SR), "-f", "s16le", "-"],
    { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error("ffmpeg could not decode the audio");
  const pcm = new Int16Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.length / 2));
  const frames = Math.floor((pcm.length - N) / HOP);
  const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
  const lo = Math.round((250 * N) / SR), hi = Math.round((3500 * N) / SR); // vocal band
  const E = new Float64Array(frames);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) { re[i] = (pcm[f * HOP + i] / 32768) * win[i]; im[i] = 0; }
    fft(re, im);
    let e = 0;
    for (let k = lo; k <= hi; k++) e += Math.log1p(30 * Math.hypot(re[k], im[k]));
    E[f] = e;
  }
  const flux = new Float64Array(frames);
  for (let f = 1; f < frames; f++) flux[f] = Math.max(0, E[f] - E[f - 1]);
  const sm = new Float64Array(frames);
  for (let f = 2; f < frames - 2; f++) sm[f] = (flux[f - 2] + flux[f - 1] + flux[f] + flux[f + 1] + flux[f + 2]) / 5;
  let mean = 0; for (const v of sm) mean += v; mean /= frames;
  let sd = 0; for (const v of sm) sd += (v - mean) ** 2; sd = Math.sqrt(sd / frames) || 1;
  const z = sm.map((v) => (v - mean) / sd);
  const peaks = [];
  for (let f = 8; f < frames - 8; f++) {
    if (z[f] < 1.0) continue;
    let isMax = true;
    for (let k = -8; k <= 8; k++) if (z[f + k] > z[f]) { isMax = false; break; }
    if (isMax) peaks.push({ t: f / 100, z: z[f] });
  }
  return { peaks, seconds: frames / 100 };
}

/** phrases/words: the JSON objects from lrc-to-json. Returns refined copies. */
export function refine(phrases, words, audioPath, { sungMax = 0.92, snap = 0.12 } = {}) {
  const { peaks } = onsetCurve(audioPath);
  const outWords = [];
  let compressed = 0;
  phrases.forEach((p, i) => {
    const ws = words.filter((w) => w.phraseId === p.id);
    if (!ws.length) return;
    if (ws.every((w) => w.source === "lrc-word")) { outWords.push(...ws); return; }
    const nextStart = phrases[i + 1]?.start ?? p.start + Math.max(2, ws.length * 0.45);
    const span = nextStart - p.start;
    // vocal end = last onset before the next line (+ a short release), never beyond the next start
    const inside = peaks.filter((k) => k.t > p.start + 0.25 && k.t < nextStart - 0.04);
    let vocalEnd = inside.length ? inside[inside.length - 1].t + 0.32 : p.start + Math.min(span, ws.length * 0.4);
    vocalEnd = Math.min(Math.max(vocalEnd, p.start + 0.4), nextStart - 0.02, p.start + span * sungMax + 0.3);
    if (vocalEnd < nextStart - 0.3) compressed++;

    const weights = ws.map((w) => Math.max(1, Array.from(w.word).length));
    const total = weights.reduce((a, b) => a + b, 0);
    const bounds = [p.start];
    let acc = 0;
    for (let k = 0; k < ws.length - 1; k++) {
      acc += weights[k];
      let b = p.start + (acc / total) * (vocalEnd - p.start);
      const near = peaks.filter((q) => Math.abs(q.t - b) <= snap).sort((x, y) => y.z - x.z)[0];
      if (near) b = near.t;
      bounds.push(Math.min(Math.max(b, bounds[bounds.length - 1] + 0.06), vocalEnd - 0.06 * (ws.length - 1 - k)));
    }
    bounds.push(vocalEnd);
    ws.forEach((w, k) => outWords.push({ ...w, start: round(bounds[k]), end: round(Math.max(bounds[k] + 0.05, bounds[k + 1])), source: "onset" }));
  });
  outWords.forEach((w, i) => (w.id = i));
  const outPhrases = phrases.map((p) => {
    const ws = outWords.filter((w) => w.phraseId === p.id);
    return ws.length ? { ...p, end: ws[ws.length - 1].end } : p;
  });
  return { phrases: outPhrases, words: outWords, stats: { phrases: phrases.length, endedEarly: compressed, onsets: peaks.length } };
}
const round = (n) => Math.round(n * 1000) / 1000;
