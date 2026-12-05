// LRC -> phrases / words conversion. Pure functions, no I/O, never logs lyric text.

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TAG = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;

const toSeconds = (m, s, frac) =>
  Number(m) * 60 + Number(s) + (frac ? Number(`0.${frac}`) : 0);

/** Parse LRC text into entries [{start, text, wordTimes?}] plus metadata tags. */
export function parseLrc(raw) {
  const meta = {};
  let offset = 0; // seconds; LRC [offset:+500] means lyrics appear 500ms EARLIER
  const entries = [];

  for (const rawLine of raw.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const metaMatch = line.match(/^\[([a-zA-Z#]+):(.*)\]$/);
    if (metaMatch && !/^\d/.test(metaMatch[1])) {
      const key = metaMatch[1].toLowerCase();
      const value = metaMatch[2].trim();
      if (key === "offset") offset = Number(value) / 1000 || 0;
      else meta[key] = value;
      continue;
    }

    const stamps = [...line.matchAll(TIME_TAG)];
    if (!stamps.length) continue;
    const body = line.replace(TIME_TAG, "");

    // Enhanced LRC: "<mm:ss.xx> word <mm:ss.xx> word"
    let wordTimes = null;
    let text = body;
    if (WORD_TAG.test(body)) {
      WORD_TAG.lastIndex = 0;
      wordTimes = [];
      const parts = body.split(WORD_TAG);
      // split with 3 capture groups -> [pre, m, s, f, text, m, s, f, text ...]
      for (let i = 1; i + 3 < parts.length + 1; i += 4) {
        const t = toSeconds(parts[i], parts[i + 1], parts[i + 2]);
        const w = (parts[i + 3] ?? "").trim();
        if (w) for (const piece of w.split(/\s+/)) wordTimes.push({ word: piece, start: t });
      }
      text = wordTimes.map((w) => w.word).join(" ");
    }
    WORD_TAG.lastIndex = 0;

    text = text.replace(/\s+/g, " ").trim();
    for (const s of stamps) {
      const start = Math.max(0, toSeconds(s[1], s[2], s[3]) - offset);
      entries.push({ start, text, wordTimes: wordTimes ? wordTimes.map((w) => ({ ...w })) : null });
    }
  }

  entries.sort((a, b) => a.start - b.start);
  return { meta, entries };
}

const glyphCount = (w) => Array.from(w).length;

/**
 * Build phrases + even-split words.
 * An empty timestamp line (e.g. "[01:23.40]") is treated as "previous line ends here".
 */
export function buildData(entries, opts = {}) {
  const { maxSecondsPerWord = 0.6, minPhraseSeconds = 0.8 } = opts;
  const phrases = [];
  const words = [];

  entries.forEach((entry, i) => {
    if (!entry.text) return;
    const nextStart = entries[i + 1]?.start;
    const wordList = entry.text.split(" ");
    const estimate = Math.max(minPhraseSeconds, wordList.length * maxSecondsPerWord);
    // Runs until the next entry (a following line, or an empty "end" stamp), capped by an estimate.
    const explicitEnd = entries[i + 1] && !entries[i + 1].text; // empty stamp = authoritative end
    const phraseEnd = Math.max(
      entry.start + 0.2,
      explicitEnd ? nextStart : Math.min(nextStart ?? Infinity, entry.start + estimate),
    );

    const id = phrases.length;
    phrases.push({ id, text: entry.text, start: round(entry.start), end: round(phraseEnd) });

    if (entry.wordTimes && entry.wordTimes.length === wordList.length) {
      entry.wordTimes.forEach((w, k) => {
        const wEnd = entry.wordTimes[k + 1]?.start ?? phraseEnd;
        words.push({
          id: words.length, word: w.word, start: round(w.start), end: round(Math.max(w.start + 0.05, wEnd)),
          phraseId: id, source: "lrc-word",
        });
      });
      return;
    }

    const weights = wordList.map((w) => Math.max(1, glyphCount(w)));
    const total = weights.reduce((a, b) => a + b, 0);
    let cursor = entry.start;
    const span = phraseEnd - entry.start;
    wordList.forEach((word, k) => {
      const dur = (weights[k] / total) * span;
      words.push({
        id: words.length, word, start: round(cursor), end: round(cursor + dur),
        phraseId: id, source: "even",
      });
      cursor += dur;
    });
  });

  return { phrases, words, lyricsTxt: phrases.map((p) => p.text).join("\n") + "\n" };
}

const round = (n) => Math.round(n * 1000) / 1000;

export function deriveTitleArtist(meta, fileBaseName) {
  if (meta.ti || meta.ar) return { title: meta.ti ?? fileBaseName, artist: meta.ar ?? "" };
  const clean = fileBaseName.replace(/_/g, " ").replace(/\s*[-–]\s*/g, " - ").replace(/\s+/g, " ").trim();
  const [artist, ...rest] = clean.split(" - ");
  return rest.length ? { title: rest.join(" - "), artist } : { title: clean, artist: "" };
}
