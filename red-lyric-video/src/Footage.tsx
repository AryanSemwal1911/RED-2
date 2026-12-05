import React from "react";
import { AbsoluteFill, Loop, OffthreadVideo, random, staticFile } from "remotion";
import { C } from "./theme";
import type { Mode } from "./theme";

/** SVG filter used by the "outline" mode (edge detect -> red lines on transparent). Mount once. */
export const SvgDefs: React.FC = () => (
  <svg width="0" height="0" style={{ position: "absolute" }}>
    <defs>
      <filter id="edge" colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
        <feColorMatrix type="saturate" values="0" />
        <feGaussianBlur stdDeviation="1.1" />
        <feConvolveMatrix order="3" kernelMatrix="-1 -1 -1 -1 8 -1 -1 -1 -1" divisor="1" bias="0" preserveAlpha="true" />
        <feComponentTransfer>
          <feFuncR type="linear" slope="9" />
          <feFuncG type="linear" slope="9" />
          <feFuncB type="linear" slope="9" />
        </feComponentTransfer>
        <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 0.165  0 0 0 0 0.12  1 0 0 0 0" />
      </filter>
    </defs>
  </svg>
);

const Fill: React.FC<{ style?: React.CSSProperties; children?: React.ReactNode }> = ({ style, children }) => (
  <div style={{ position: "absolute", inset: 0, ...style }}>{children}</div>
);

const Vid: React.FC<{ src: string; loop: number }> = ({ src, loop }) => (
  <Loop durationInFrames={Math.max(1, loop)}>
    <OffthreadVideo src={staticFile(src)} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />
  </Loop>
);

/** Used when no footage is supplied: a moving red dot grid that pulses with the bass. */
const Procedural: React.FC<{ frame: number; bass: number }> = ({ frame, bass }) => (
  <>
    <Fill style={{ background: `radial-gradient(circle at 50% 40%, rgba(255,42,31,${0.18 + bass * 0.5}), transparent 65%)` }} />
    <Fill style={{
      backgroundImage: "radial-gradient(circle, rgba(255,42,31,0.55) 2.5px, transparent 3.5px)",
      backgroundSize: "40px 40px", backgroundPosition: `${frame * 0.8}px ${frame * 0.5}px`, opacity: 0.45 + bass * 0.4,
    }} />
  </>
);

/** One giant letter. "fill" is used as a multiply mask (white on black), "outline" is the red stroke on top. */
export const GlyphText: React.FC<{ glyph: string; size: number; top: number; scale: number; kind: "fill" | "outline" }> = ({
  glyph, size, top, scale, kind,
}) => (
  <div style={{
    position: "absolute", left: 0, right: 0, top, textAlign: "center", fontFamily: "'Khand', sans-serif", fontWeight: 700,
    fontSize: size, lineHeight: 1, transform: `scale(${scale})`,
    color: kind === "fill" ? "#fff" : "rgba(255,42,31,0.08)",
    WebkitTextStroke: kind === "outline" ? `${Math.max(3, size * 0.012)}px ${C.red}` : undefined,
    textShadow: kind === "outline" ? `0 0 ${size * 0.06}px rgba(255,42,31,0.8)` : undefined,
  }}>{glyph}</div>
);

export const FootageLayer: React.FC<{
  mode: Mode; src: string | null; loop: number; frame: number; bass: number;
  glyph: string; glyphSize: number; glyphTop: number; glyphScale: number;
}> = ({ mode, src, loop, frame, bass, glyph, glyphSize, glyphTop, glyphScale }) => {
  if (!src) return <Procedural frame={frame} bass={bass} />;

  switch (mode) {
    case "sobel":
      return (
        <>
          <Fill style={{ filter: "grayscale(1) brightness(0.22)" }}><Vid src={src} loop={loop} /></Fill>
          <Fill style={{ filter: "url(#edge)" }}><Vid src={src} loop={loop} /></Fill>
        </>
      );
    case "halftone":
      return (
        <>
          <Fill style={{ isolation: "isolate", filter: "contrast(16)" }}>
            <Fill style={{ filter: "grayscale(1) brightness(1.15)" }}><Vid src={src} loop={loop} /></Fill>
            <Fill style={{
              backgroundImage: "radial-gradient(circle at 50% 50%, #b8b8b8 0%, #4a4a4a 62%)",
              backgroundSize: "18px 18px", mixBlendMode: "hard-light",
            }} />
          </Fill>
          <Fill style={{ background: C.red, mixBlendMode: "multiply" }} />
        </>
      );
    case "glitch": {
      const f = Math.floor(frame / 2);
      const bands = [0, 1, 2].map((i) => ({
        top: random(`gt${f}-${i}`) * 88,
        h: 3 + random(`gh${f}-${i}`) * 12,
        dx: (random(`gx${f}-${i}`) - 0.5) * 200,
      }));
      return (
        <>
          <Fill style={{ filter: "grayscale(1) contrast(1.5) brightness(0.8)" }}><Vid src={src} loop={loop} /></Fill>
          {bands.map((b, i) => (
            <Fill key={i} style={{
              filter: "grayscale(1) contrast(1.6)",
              clipPath: `inset(${b.top}% 0 ${100 - b.top - b.h}% 0)`,
              transform: `translateX(${b.dx}px)`,
            }}><Vid src={src} loop={loop} /></Fill>
          ))}
          <Fill style={{ background: `rgba(255,42,31,${0.08 + random(`gf${f}`) * 0.25})`, mixBlendMode: "screen" }} />
        </>
      );
    }
    case "glyph":
      return (
        <>
          <Fill style={{ filter: "grayscale(0.8) brightness(0.2) contrast(1.2)" }}><Vid src={src} loop={loop} /></Fill>
          <Fill style={{ isolation: "isolate" }}>
            <Fill style={{ filter: "saturate(1.25)" }}><Vid src={src} loop={loop} /></Fill>
            <Fill style={{ background: "#000", mixBlendMode: "multiply" }}>
              <GlyphText glyph={glyph} size={glyphSize} top={glyphTop} scale={glyphScale} kind="fill" />
            </Fill>
          </Fill>
          <Fill><GlyphText glyph={glyph} size={glyphSize} top={glyphTop} scale={glyphScale} kind="outline" /></Fill>
        </>
      );
    case "raw":
    default:
      return (
        <>
          <Fill style={{ filter: "brightness(0.68) contrast(1.2) saturate(0.9)" }}><Vid src={src} loop={loop} /></Fill>
          <Fill style={{ background: "rgba(255,42,31,0.18)", mixBlendMode: "multiply" }} />
          <Fill style={{ backgroundImage: "radial-gradient(circle, rgba(0,0,0,0.6) 1.3px, transparent 1.8px)", backgroundSize: "7px 7px", opacity: 0.8 }} />
        </>
      );
  }
};
