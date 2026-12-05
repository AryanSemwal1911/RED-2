export const C = {
  ink: "#0B0708",
  red: "#FF2A1F",
  chalk: "#F3EEEA",
  ghost: "rgba(243,238,234,0.45)",
  dim: "rgba(243,238,234,0.32)",
};
export const DISPLAY = "'Khand', sans-serif";
export const MONO = "'JetBrains Mono', monospace";

// One look per block of lines, cycling. Names double as the "--mode" shown in the terminal HUD.
export const MODES = ["raw", "sobel", "halftone", "glitch", "glyph"] as const;
export type Mode = (typeof MODES)[number];
export const LINES_PER_BLOCK = 3;
