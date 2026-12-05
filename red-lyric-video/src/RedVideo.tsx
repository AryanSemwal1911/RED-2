import "@fontsource/khand/500.css";
import "@fontsource/khand/700.css";
import "@fontsource/jetbrains-mono/500.css";
import React, { useEffect, useMemo, useState } from "react";
import {
  AbsoluteFill, Audio, Easing, continueRender, delayRender, interpolate, random, staticFile, useCurrentFrame, useVideoConfig,
} from "remotion";
import { useAudioData, visualizeAudio } from "@remotion/media-utils";
import { C, DISPLAY, LINES_PER_BLOCK, MODES, MONO } from "./theme";
import type { Mode } from "./theme";
import { FootageLayer, GlyphText, SvgDefs } from "./Footage";
import type { VideoProps, Word } from "./types";

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const pad3 = (n: number) => String(n).padStart(3, "0");
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

const DEV = /[\u0900-\u097F]/;
const clock1 = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

const BrandLabel: React.FC<{ artist: string; title: string; size: number }> = ({ artist, title, size }) => (
  <span style={{ fontFamily: DISPLAY, fontWeight: 700, fontSize: size, letterSpacing: size * 0.08, color: C.chalk, lineHeight: 1 }}>
    {artist ? <>{artist.toUpperCase()}<span style={{ color: C.red, margin: `0 ${size * 0.35}px` }}>|</span></> : null}
    {title.toUpperCase()}
  </span>
);

const Brackets: React.FC<{ m: number; size: number }> = ({ m, size }) => {
  const b = `3px solid rgba(243,238,234,0.55)`;
  const base: React.CSSProperties = { position: "absolute", width: size, height: size };
  return (
    <>
      <div style={{ ...base, left: m / 2, top: m / 2, borderLeft: b, borderTop: b }} />
      <div style={{ ...base, right: m / 2, top: m / 2, borderRight: b, borderTop: b }} />
      <div style={{ ...base, left: m / 2, bottom: m / 2, borderLeft: b, borderBottom: b }} />
      <div style={{ ...base, right: m / 2, bottom: m / 2, borderRight: b, borderBottom: b }} />
    </>
  );
};

const firstGlyph = (text: string) => {
  const Seg = (Intl as unknown as { Segmenter?: new (l: string, o: object) => { segment: (s: string) => Iterable<{ segment: string }> } }).Segmenter;
  if (Seg) for (const g of new Seg("hi", { granularity: "grapheme" }).segment(text.trim())) return g.segment;
  return Array.from(text.trim())[0] ?? "";
};

function useFonts() {
  const [handle] = useState(() => delayRender("fonts"));
  useEffect(() => {
    Promise.all([
      document.fonts.load("700 100px Khand", "अआक A"),
      document.fonts.load("500 40px Khand", "अआक A"),
      document.fonts.load("500 24px 'JetBrains Mono'", "> render"),
    ]).finally(() => continueRender(handle));
  }, [handle]);
}

const LyricLine: React.FC<{ words: Word[]; t: number; size: number; since: number; bass: number; maxWidth: number }> = ({
  words, t, size, since, bass, maxWidth,
}) => (
  <div style={{ display: "flex", flexWrap: "wrap", columnGap: size * 0.24, rowGap: size * 0.02, maxWidth }}>
    {words.map((w, k) => {
      const p = clamp01((t - w.start) / Math.max(0.05, w.end - w.start));
      const sung = t >= w.end;
      const active = p > 0 && !sung;
      const e = interpolate(since - k * 1.5, [0, 9], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
      return (
        <span key={w.id} style={{
          position: "relative", display: "inline-block", fontSize: size, lineHeight: 1.1, fontWeight: 700,
          opacity: e, transformOrigin: "left bottom",
          transform: `translateY(${(1 - e) * 40 + (active ? -5 : 0)}px) scale(${active ? 1.06 + bass * 0.05 : 1})`,
          textShadow: active ? `0 0 ${22 + bass * 36}px rgba(255,42,31,0.85)` : "0 2px 18px rgba(0,0,0,0.65)",
        }}>
          <span style={{ color: "transparent", WebkitTextStroke: `2px ${C.ghost}` }}>{w.word}</span>
          <span style={{
            position: "absolute", left: 0, top: 0, whiteSpace: "nowrap",
            color: sung ? C.chalk : C.red,
            clipPath: `inset(0 ${(1 - (sung ? 1 : p)) * 100}% 0 0)`,
          }}>{w.word}</span>
        </span>
      );
    })}
  </div>
);

export const RedVideo: React.FC<VideoProps> = ({ phrases, words, meta, footageFrames }) => {
  useFonts();
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const t = frame / fps;
  const lt = t - (meta.offset ?? 0); // lyric clock: shifted by --offset so text can be nudged against the song
  const wide = width > height;
  const u = wide ? 1.25 : 1; // size unit; layouts are designed on 1080 wide

  const audioSrc = staticFile(meta.audioFile);
  const audioData = useAudioData(audioSrc);
  const bars = audioData ? visualizeAudio({ fps, frame, audioData, numberOfSamples: 64 }) : new Array(64).fill(0);
  const bass = clamp01(Math.pow(avg(bars.slice(0, 5)), 0.5) * 1.6);

  const wordsByPhrase = useMemo(() => {
    const m = new Map<number, Word[]>();
    for (const w of words) (m.get(w.phraseId) ?? m.set(w.phraseId, []).get(w.phraseId)!).push(w);
    return m;
  }, [words]);

  let idx = -1;
  for (let i = 0; i < phrases.length; i++) if (phrases[i].start <= lt) idx = i; else break;
  const cur = phrases[idx];
  const next = phrases[idx + 1];
  const last = phrases[phrases.length - 1];

  const INTRO_CARD = 5; // seconds of title card before the footage starts
  const introModes = MODES.filter((m) => m !== "glyph");
  const mode: Mode = idx < 0
    ? introModes[Math.floor(Math.max(0, t - INTRO_CARD) / 6) % introModes.length]
    : MODES[Math.floor(idx / LINES_PER_BLOCK) % MODES.length];
  const blockStart = idx < 0
    ? INTRO_CARD + Math.floor(Math.max(0, t - INTRO_CARD) / 6) * 6
    : phrases[Math.floor(idx / LINES_PER_BLOCK) * LINES_PER_BLOCK].start;
  const flash = interpolate(((idx < 0 ? t : lt) - blockStart) * fps, [0, 6], [0.75, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  const since = cur ? (lt - cur.start) * fps : 0;
  const enter = interpolate(since, [0, 8], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const lineOpacity = cur
    ? interpolate(lt, [cur.end + 2.5, cur.end + 3.5], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })
    : 1;
  const outro = !!last && lt > last.end + 1.5;

  const n = cur ? Array.from(cur.text).length : 0;
  const lyricSize = (n <= 12 ? 132 : n <= 22 ? 106 : n <= 36 ? 86 : 70) * u;
  const margin = 64 * u;
  const maxW = width - margin * 2;

  const intro = idx < 0 && t < INTRO_CARD; // title card only; later the footage plays with changing looks
  const hasFootage = !!meta.footageFile;
  const glyphSrc = intro ? meta.title : cur?.text ?? "";
  const glyph = firstGlyph(glyphSrc).toUpperCase();
  const glyphSize = height * (wide ? 0.72 : 0.33);
  const glyphTop = height * (wide ? 0.1 : 0.16);
  const glyphScale = intro ? 1 : 1.22 - enter * 0.22 + bass * 0.025;
  const firstWord = cur ? cur.text.split(" ")[0] : "";
  const caption = DEV.test(glyph) ? `${glyph} से ${firstWord}` : `${glyph} for ${firstWord.toLowerCase()}`;
  // "1911": every 9 s for ~1.6 s, jumping between four spots
  const cycleIdx = Math.floor(t / 9);
  const show1911 = t > 2.5 && t - cycleIdx * 9 < 1.6;
  const spots: React.CSSProperties[] = [
    { right: margin, top: 160 * u }, { right: margin, bottom: 250 * u },
    { left: margin, top: height * 0.42 }, { right: margin, top: height * 0.42 },
  ];
  const spot = spots[cycleIdx % spots.length];
  const jitter = (random(`j${Math.floor(frame / 2)}`) - 0.5) * 14;
  const flicker = random(`f${Math.floor(frame / 3)}`) > 0.2;
  const lyricBottom = height * (wide ? 0.27 : 0.2);

  // red waveform polyline from the spectrum
  const wfW = (width - margin * 2) * (wide ? 0.35 : 0.5);
  const wfH = 54 * u;
  const wf = bars.slice(0, 48).map((v, i) => `${(i / 47) * wfW},${wfH / 2 + (i % 2 ? -1 : 1) * clamp01(Math.pow(v, 0.5) * 1.7) * wfH * 0.5}`).join(" ");

  return (
    <AbsoluteFill style={{ backgroundColor: C.ink, fontFamily: DISPLAY, color: C.chalk, overflow: "hidden" }}>
      <Audio src={audioSrc} />
      <SvgDefs />

      {/* footage / effect layer, pushed slightly by the bass (hidden during the intro and outro) */}
      {!intro && !outro && (
        <AbsoluteFill style={{ transform: `scale(${1 + bass * 0.035})` }}>
          <FootageLayer mode={mode} src={meta.footageFile} loop={footageFrames || durationInFrames} frame={frame} bass={bass}
            glyph={glyph} glyphSize={glyphSize} glyphTop={glyphTop} glyphScale={glyphScale} />
        </AbsoluteFill>
      )}
      {(intro || outro) && (
        <AbsoluteFill style={{ backgroundImage: "radial-gradient(circle, rgba(243,238,234,0.10) 1.2px, transparent 1.8px)", backgroundSize: "9px 9px" }} />
      )}

      {/* vignette + scanlines */}
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 45%, transparent 45%, rgba(0,0,0,0.65) 100%)" }} />
      <AbsoluteFill style={{ backgroundImage: "repeating-linear-gradient(to bottom, rgba(0,0,0,0.18) 0 2px, transparent 2px 5px)", opacity: 0.5 }} />

      {/* block-change flash */}
      {!intro && <AbsoluteFill style={{ background: C.red, opacity: flash * 0.5, mixBlendMode: "screen" }} />}

      {/* glyph without footage: just the outlined letter */}
      {mode === "glyph" && !hasFootage && !intro && !outro && (
        <AbsoluteFill><GlyphText glyph={glyph} size={glyphSize} top={glyphTop} scale={glyphScale} kind="outline" /></AbsoluteFill>
      )}

      {/* intro card: big glowing letter + scan line, like the reference */}
      {intro && (
        <>
          <AbsoluteFill style={{ opacity: interpolate(t, [0.4, 1.2], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) }}>
            <GlyphText glyph={glyph} size={glyphSize * 0.62} top={height * (wide ? 0.22 : 0.3)} scale={1 + bass * 0.03} kind="outline" />
            <div style={{
              position: "absolute", left: margin, right: margin, top: height * (wide ? 0.22 : 0.3) + glyphSize * 0.31, height: 3,
              background: C.red, boxShadow: `0 0 18px ${C.red}`,
            }} />
          </AbsoluteFill>
        </>
      )}

      {/* glyph caption */}
      {mode === "glyph" && cur && !outro && !intro && (
        <div style={{ position: "absolute", left: 0, right: 0, top: glyphTop + glyphSize * 1.02, textAlign: "center", fontSize: 54 * u, fontWeight: 700, color: C.chalk, textShadow: "0 2px 16px rgba(0,0,0,0.8)", opacity: enter }}>
          {caption}
        </div>
      )}

      {/* outro */}
      {outro && (
        <div style={{ position: "absolute", left: 0, right: 0, top: height * 0.47, textAlign: "center", opacity: interpolate(lt, [last.end + 1.5, last.end + 2.5], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) }}>
          <BrandLabel artist={meta.artist} title={meta.title} size={56 * u} />
        </div>
      )}

      {/* HUD frame */}
      <Brackets m={margin} size={44 * u} />

      {/* brand, top-left */}
      <div style={{ position: "absolute", left: margin, top: 74 * u, textShadow: "0 1px 10px rgba(0,0,0,0.8)" }}>
        <BrandLabel artist={meta.artist} title={meta.title} size={38 * u} />
      </div>

      {/* "1911" tag that pops in now and then, hopping between corners with a little glitch */}
      {show1911 && flicker && (
        <div style={{
          position: "absolute", ...spot, fontFamily: MONO, fontWeight: 500, fontSize: 46 * u, letterSpacing: 8, color: C.red,
          transform: `translateX(${jitter}px)`, textShadow: `0 0 18px rgba(255,42,31,0.8)`,
        }}>1911</div>
      )}

      {/* lyrics */}
      {cur && !outro && (
        <div style={{
          position: "absolute", left: margin, right: margin, bottom: lyricBottom,
          display: "flex", flexDirection: "column", gap: 28 * u, opacity: lineOpacity,
        }}>
          <div style={{ position: "relative", paddingLeft: 30 * u }}>
            <div style={{
              position: "absolute", left: 0, top: 6, bottom: 6, width: 9 * u, borderRadius: 5, background: C.red,
              transform: `scaleY(${0.35 + enter * 0.65 + bass * 0.2})`, boxShadow: `0 0 ${18 + bass * 36}px ${C.red}`,
            }} />
            <LyricLine words={wordsByPhrase.get(cur.id) ?? []} t={lt} size={lyricSize} since={since} bass={bass} maxWidth={maxW - 30 * u} />
          </div>
          {next && (
            <div style={{ paddingLeft: 30 * u, fontSize: 44 * u, fontWeight: 500, color: C.dim, textShadow: "0 2px 12px rgba(0,0,0,0.7)", maxWidth: maxW }}>
              {next.text}
            </div>
          )}
        </div>
      )}

      {/* waveform, bottom-right */}
      <div style={{ position: "absolute", right: margin, bottom: 112 * u, textAlign: "right", fontFamily: MONO }}>
        <svg width={wfW} height={wfH} style={{ display: "block", marginLeft: "auto", overflow: "visible" }}>
          <polyline points={wf} fill="none" stroke={C.red} strokeWidth={3} />
        </svg>
      </div>

      <div style={{ position: "absolute", left: 0, bottom: 0, height: 7, width: `${(frame / durationInFrames) * 100}%`, background: C.red }} />
    </AbsoluteFill>
  );
};
