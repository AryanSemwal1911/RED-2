#!/usr/bin/env node
// One command:  input/ (song.mp3 + song.mp4 + song.txt)  ->  out/red-lyric-video.mp4
//   npm run make
// Flags: --format vertical|wide   --title "Red"   --artist "Name"   --out out/x.mp4
//        --lang hi|en|auto   --device cpu|cuda   --python python3   --separate (isolate vocals with Demucs first)
//        --start 1:06 (time in the SONG where the first lyric line is sung; shifts the whole LRC to match)
//        --offset -0.1 (lyrics earlier(-)/later(+) in seconds)   --preview 40-60 (render only that part, for quick sync checks)
//        --no-refine (skip audio-based word timing)   --data-only (prepare files, no render)   --render-only (reuse prepared files)   --concurrency N
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { convert } from "./lrc-to-json.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const log = (m) => console.log(`\n▶ ${m}`);
const fail = (m) => { console.error(`\n✖ ${m}`); process.exit(1); };
const run = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: "utf8", ...o });

const format = opt("format", "vertical");
if (!["vertical", "wide"].includes(format)) fail("--format must be vertical or wide");
const composition = format === "wide" ? "Wide" : "Vertical";
const outFile = opt("out", `out/red-lyric-video-${format}.mp4`);
const bin = path.join("node_modules", ".bin", process.platform === "win32" ? "remotion.cmd" : "remotion");

if (!flag("render-only")) {
  // 1. find inputs -----------------------------------------------------------
  const files = fs.existsSync("input") ? fs.readdirSync("input").map((f) => path.join("input", f)) : [];
  const byExt = (exts) => files.filter((f) => exts.includes(path.extname(f).toLowerCase())).sort();
  const audioSrc = opt("audio") ?? byExt([".mp3", ".wav", ".m4a", ".flac", ".ogg"])[0];
  const videoSrc = opt("video") ?? byExt([".mp4", ".mov", ".webm", ".mkv", ".mo4"])[0];
  const textSrc = opt("lyrics") ?? byExt([".lrc"])[0] ?? byExt([".txt"]).find((f) => !/readme/i.test(path.basename(f)));
  if (!audioSrc || !fs.existsSync(audioSrc)) fail("No audio found. Put song.mp3 in ./input");
  if (!textSrc || !fs.existsSync(textSrc)) fail("No lyrics found. Put song.txt in ./input");
  console.log(`  audio:   ${audioSrc}\n  footage: ${videoSrc ?? "(none — procedural background will be used)"}\n  lyrics:  ${textSrc}`);

  fs.mkdirSync("public", { recursive: true });
  for (const f of fs.readdirSync("public")) if (/^(audio|footage)\./.test(f)) fs.rmSync(path.join("public", f));

  // 2. stage audio -----------------------------------------------------------
  log("Staging audio");
  const audioFile = `audio${path.extname(audioSrc).toLowerCase()}`;
  fs.copyFileSync(audioSrc, path.join("public", audioFile));

  // 3. stage footage (optional) ----------------------------------------------
  let footageFile = null;
  if (videoSrc) {
    log("Preparing footage");
    footageFile = "footage.mp4";
    const hasFfmpeg = run("ffmpeg", ["-version"]).status === 0;
    if (hasFfmpeg) {
      const probe = run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", videoSrc]);
      const [w, h] = (probe.stdout || "0,0").trim().split(",").map(Number);
      const scale = w > h ? "scale=-2:1080" : "scale=1080:-2"; // keep detail, keep it light for rendering
      const r = run("ffmpeg", ["-y", "-loglevel", "error", "-i", videoSrc, "-vf", `${scale},fps=30`, "-an", "-c:v", "libx264",
        "-preset", "veryfast", "-crf", "22", "-g", "30", "-pix_fmt", "yuv420p", "-movflags", "+faststart", path.join("public", footageFile)]);
      if (r.status !== 0) { console.warn("  ffmpeg re-encode failed, copying original."); fs.copyFileSync(videoSrc, path.join("public", footageFile)); }
      else console.log("  footage re-encoded (silent, 30 fps)");
    } else {
      fs.copyFileSync(videoSrc, path.join("public", footageFile));
      console.log("  ffmpeg not found; copied footage as-is");
    }
  }

  // 4. lyrics -> phrases.json / word-timestamps.json -------------------------
  const raw = fs.readFileSync(textSrc, "utf8");
  const isLrc = /^\s*\[\d{1,3}:\d{2}/m.test(raw);
  const pyCandidates = [opt("python"), process.env.PYTHON, "python3", "python"].filter(Boolean);
  const findPython = () => pyCandidates.find((py) => run(py, ["-c", "import whisperx"]).status === 0);
  const installHelp = "WhisperX is required to time plain lyrics. Install once with:  pip install whisperx";

  let alignedBy;
  if (isLrc) {
    log("Lyrics file has timestamps (LRC): converting");
    const info = convert(textSrc, "public", path.basename(textSrc, path.extname(textSrc)));
    console.log(`  ${info.phrases} phrases, ${info.words} words`);
    alignedBy = "LRC timestamps";
    if (opt("start") !== undefined) {
      const toSec = (v) => (String(v).includes(":") ? String(v).split(":").reduce((a, x) => a * 60 + Number(x), 0) : Number(v));
      const target = toSec(opt("start"));
      const ph = JSON.parse(fs.readFileSync("public/phrases.json", "utf8"));
      const ws = JSON.parse(fs.readFileSync("public/word-timestamps.json", "utf8"));
      const shift = target - ph[0].start;
      const mv = (o) => ({ ...o, start: Math.round((o.start + shift) * 1000) / 1000, end: Math.round((o.end + shift) * 1000) / 1000 });
      fs.writeFileSync("public/phrases.json", JSON.stringify(ph.map(mv), null, 2));
      fs.writeFileSync("public/word-timestamps.json", JSON.stringify(ws.map(mv), null, 2));
      console.log(`  lyrics shifted by ${shift.toFixed(2)}s: first line now at ${target}s`);
    }
    const py = findPython();
    if (py) {
      log("Refining word timing with WhisperX");
      const r = spawnSync(py, ["scripts/align_whisperx.py", "--audio", path.join("public", audioFile), "--phrases", "public/phrases.json",
        "--words", "public/word-timestamps.json", "--lang", opt("lang", "auto"), "--device", opt("device", "auto")], { stdio: "inherit" });
      if (r.status === 0) alignedBy = "LRC + WhisperX";
    }
  } else {
    log("Plain lyrics: aligning to the audio with WhisperX (this takes a few minutes)");
    const py = findPython();
    if (!py) fail(installHelp);
    let alignAudio = path.join("public", audioFile);
    if (flag("separate")) {
      log("Isolating vocals with Demucs");
      const d = spawnSync(py, ["-m", "demucs", "--two-stems=vocals", "-o", ".cache/demucs", alignAudio], { stdio: "inherit" });
      const v = path.join(".cache/demucs/htdemucs", path.basename(alignAudio, path.extname(alignAudio)), "vocals.wav");
      if (d.status === 0 && fs.existsSync(v)) alignAudio = v;
      else console.warn("  Demucs unavailable (pip install demucs); aligning the full mix instead.");
    }
    fs.copyFileSync(textSrc, "public/lyrics.txt");
    const r = spawnSync(py, ["scripts/align_text.py", "--audio", alignAudio, "--lyrics", "public/lyrics.txt", "--out", "public",
      "--lang", opt("lang", "auto"), "--device", opt("device", "auto")], { stdio: "inherit" });
    if (r.status !== 0) fail("Alignment failed (see messages above).");
    alignedBy = "WhisperX forced alignment";
  }
  if (alignedBy === "LRC timestamps" && !flag("no-refine")) {
    log("Refining word timing from the audio (onset detection)");
    try {
      const { refine } = await import("./refine-timing.mjs");
      const ph = JSON.parse(fs.readFileSync("public/phrases.json", "utf8"));
      const ws = JSON.parse(fs.readFileSync("public/word-timestamps.json", "utf8"));
      const r = refine(ph, ws, path.join("public", audioFile));
      fs.writeFileSync("public/phrases.json", JSON.stringify(r.phrases, null, 2));
      fs.writeFileSync("public/word-timestamps.json", JSON.stringify(r.words, null, 2));
      alignedBy = "LRC + audio onsets";
      console.log(`  ${r.stats.endedEarly}/${r.stats.phrases} lines end before the next line starts`);
    } catch (e) { console.warn(`  refinement skipped: ${e.message}`); }
  }
  console.log(`  Timing: ${alignedBy}`);

  const old = fs.existsSync("public/meta.json") ? JSON.parse(fs.readFileSync("public/meta.json", "utf8")) : {};
  fs.writeFileSync("public/meta.json", JSON.stringify({
    title: opt("title", old.title ?? "Red"), artist: opt("artist", old.artist ?? ""), audioFile, footageFile,
    offset: Number(opt("offset", old.offset ?? -0.1)),
  }, null, 2));
} else if (opt("offset") !== undefined && fs.existsSync("public/meta.json")) {
  const m = JSON.parse(fs.readFileSync("public/meta.json", "utf8"));
  m.offset = Number(opt("offset"));
  fs.writeFileSync("public/meta.json", JSON.stringify(m, null, 2));
  console.log(`  lyric offset set to ${m.offset}s`);
}

if (flag("data-only")) { console.log("\n✔ Data files ready in ./public"); process.exit(0); }

// 5. render ----------------------------------------------------------------
log(`Rendering ${composition} → ${outFile}`);
fs.mkdirSync(path.dirname(outFile), { recursive: true });
let outPath = outFile, frameArgs = [];
const prev = opt("preview");
if (prev) {
  const [a, b] = prev.split("-").map(Number);
  if (!(b > a)) fail("--preview needs a range in seconds, e.g. --preview 40-60");
  frameArgs = [`--frames=${Math.round(a * 30)}-${Math.round(b * 30) - 1}`];
  outPath = `out/preview-${a}-${b}.mp4`;
}
const render = spawnSync(bin, ["render", "src/index.ts", composition, outPath, "--codec=h264", "--overwrite", ...frameArgs,
  ...(opt("concurrency") ? [`--concurrency=${opt("concurrency")}`] : [])], { stdio: "inherit", shell: process.platform === "win32" });
if (render.status !== 0) fail("Render failed. If Chrome libraries are missing, see README → Troubleshooting.");
console.log(`\n✔ Done: ${path.resolve(outPath)}`);
