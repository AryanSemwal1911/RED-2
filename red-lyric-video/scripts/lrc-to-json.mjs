#!/usr/bin/env node
// Usage: node scripts/lrc-to-json.mjs <song.lrc> [outDir=public] [fileBaseName]
// Writes lyrics.txt, phrases.json, word-timestamps.json. Never prints lyric text.
import fs from "node:fs";
import path from "node:path";
import { parseLrc, buildData, deriveTitleArtist } from "./lib/lrc.mjs";

export function convert(lrcPath, outDir = "public", baseName) {
  const raw = fs.readFileSync(lrcPath, "utf8");
  const { meta, entries } = parseLrc(raw);
  const { phrases, words, lyricsTxt } = buildData(entries);
  if (!phrases.length) throw new Error("No timestamped lyric lines found in the LRC file.");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "lyrics.txt"), lyricsTxt);
  fs.writeFileSync(path.join(outDir, "phrases.json"), JSON.stringify(phrases, null, 2));
  fs.writeFileSync(path.join(outDir, "word-timestamps.json"), JSON.stringify(words, null, 2));
  const base = baseName ?? path.basename(lrcPath, path.extname(lrcPath));
  return { phrases: phrases.length, words: words.length, ...deriveTitleArtist(meta, base) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , src, out = "public", base] = process.argv;
  if (!src) { console.error("Usage: node scripts/lrc-to-json.mjs <song.lrc> [outDir] [name]"); process.exit(1); }
  const r = convert(src, out, base);
  console.log(`Wrote ${r.phrases} phrases / ${r.words} words to ${out}/`);
}
