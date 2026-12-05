# Red — lyric video (Remotion)

Terminal HUD + footage effects (outline / halftone / glitch / giant glyph) + karaoke lyrics, driven by the audio.

## Run (GitHub Codespaces or any Linux/Mac)
```bash
# once
sudo apt-get update && sudo apt-get install -y libnss3 libdbus-1-3 libatk1.0-0 libatk-bridge2.0-0 libgbm-dev \
  libxrandr2 libxkbcommon-dev libxfixes3 libxcomposite1 libxdamage1 libpango-1.0-0 libcairo2 libcups2 libasound2t64
npm install
pip install whisperx

# every song: put song.mp3, song.mp4 (optional), song.txt in ./input, then
npm run make
```
Output: `out/red-lyric-video-vertical.mp4` (1080x1920 reel). Wide: `npm run make -- --format wide`.

## Options
```bash
npm run make -- --title "Red" --artist "Artist Name"
npm run make -- --separate        # isolate vocals with Demucs first (pip install demucs) — better timing on loud tracks
npm run make -- --lang hi         # force alignment language (auto: hi if Devanagari, else en)
npm run make -- --device cuda
npm run render                    # re-render with already prepared files (after editing src/)
npm run studio                    # live preview in a browser
```

## Lyrics file
- **Plain text** (one sung line per line): timed automatically with WhisperX forced alignment. `[Chorus]`-style header lines are ignored.
- **LRC with timestamps** (`[00:12.30] line`): used directly; WhisperX refines word timing if installed.
- Devanagari lyrics align best. Romanized Hindi uses the English model (rougher).
- Check the result in `public/phrases.json`; lines with a very long duration usually mean that part didn't align.

## Look
Every 3 lines the effect changes: `raw → outline → halftone → glitch → glyph`. Edit `MODES` / `LINES_PER_BLOCK` in `src/theme.ts`.
Without `song.mp4` a procedural red dot-grid background is used. Footage is re-encoded to 1080p/30fps (needs ffmpeg) and loops if shorter than the song.

## Troubleshooting
- `libatk... cannot open shared object` → run the apt-get line above.
- Render slow → `--concurrency 2` (less RAM) or use the vertical format.
