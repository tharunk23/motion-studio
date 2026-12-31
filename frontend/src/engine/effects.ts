import type { CSSProperties } from "react";
import type { EasingValue, MediaFilterFields, TransitionType } from "../types/scene";
import { evaluateEasing } from "./easing";

export interface FilterPreset {
  id: string;
  label: string;
  values: Partial<MediaFilterFields>;
}

export const FILTER_PRESETS: FilterPreset[] = [
  {
    id: "none",
    label: "None (Original)",
    values: { grayscale: false, contrast: 1, brightness: 1, saturate: 1, hueRotate: 0, sepia: 0, invert: 0, vignette: 0 },
  },
  {
    id: "doomsday",
    label: "Doomsday Green",
    values: { grayscale: false, contrast: 1.2, brightness: 0.9, saturate: 1.15, hueRotate: 24, sepia: 0.14, invert: 0, vignette: 0.35 },
  },
  {
    id: "teal_orange",
    label: "Cinematic Teal & Orange",
    values: { grayscale: false, contrast: 1.22, brightness: 0.98, saturate: 1.28, hueRotate: -10, sepia: 0.16, invert: 0, vignette: 0.28 },
  },
  {
    id: "noir",
    label: "Noir B&W",
    values: { grayscale: true, contrast: 1.4, brightness: 0.95, saturate: 0, hueRotate: 0, sepia: 0, invert: 0, vignette: 0.45 },
  },
  {
    id: "vintage",
    label: "Vintage Film",
    values: { grayscale: false, contrast: 0.94, brightness: 1.04, saturate: 0.78, hueRotate: -6, sepia: 0.34, invert: 0, vignette: 0.3 },
  },
  {
    id: "cold_scifi",
    label: "Cold Sci-Fi",
    values: { grayscale: false, contrast: 1.18, brightness: 0.94, saturate: 0.85, hueRotate: 165, sepia: 0, invert: 0, vignette: 0.25 },
  },
  {
    id: "high_contrast",
    label: "Punchy High Contrast",
    values: { grayscale: false, contrast: 1.38, brightness: 1.02, saturate: 1.22, hueRotate: 0, sepia: 0, invert: 0, vignette: 0.18 },
  },
  {
    id: "fade_film",
    label: "Matte Faded",
    values: { grayscale: false, contrast: 0.84, brightness: 1.12, saturate: 0.76, hueRotate: 0, sepia: 0.12, invert: 0, vignette: 0.15 },
  },
  {
    id: "cyber_neon",
    label: "Cyber Neon",
    values: { grayscale: false, contrast: 1.3, brightness: 1.05, saturate: 1.65, hueRotate: -28, sepia: 0, invert: 0, vignette: 0.32 },
  },
  {
    id: "golden_hour",
    label: "Golden Hour",
    values: { grayscale: false, contrast: 1.1, brightness: 1.08, saturate: 1.24, hueRotate: -8, sepia: 0.26, invert: 0, vignette: 0.16 },
  },
  {
    id: "sepia",
    label: "Classic Sepia",
    values: { grayscale: false, contrast: 1.05, brightness: 1.0, saturate: 0.9, hueRotate: 0, sepia: 0.85, invert: 0, vignette: 0.28 },
  },
  {
    id: "muted",
    label: "Muted Moody",
    values: { grayscale: false, contrast: 1.12, brightness: 0.88, saturate: 0.55, hueRotate: 0, sepia: 0.08, invert: 0, vignette: 0.36 },
  },
];

export interface NormalizedFilter {
  grayscale: boolean;
  contrast: number;
  brightness: number;
  saturate: number;
  hueRotate: number;
  sepia: number;
  invert: number;
  vignette: number;
  halftone?: boolean;
}

export function normalizeMediaFilter(m: MediaFilterFields & { halftone?: boolean }): NormalizedFilter {
  return {
    grayscale: Boolean(m.grayscale),
    contrast: m.contrast ?? 1,
    brightness: m.brightness ?? 1,
    saturate: m.saturate ?? 1,
    hueRotate: m.hueRotate ?? 0,
    sepia: m.sepia ?? 0,
    invert: m.invert ?? 0,
    vignette: m.vignette ?? 0,
    halftone: Boolean(m.halftone),
  };
}

export function isNeutralMediaFilter(f: NormalizedFilter, blurPx: number): boolean {
  return (
    !f.grayscale &&
    !f.halftone &&
    Math.abs(f.contrast - 1) <= 0.01 &&
    Math.abs(f.brightness - 1) <= 0.01 &&
    Math.abs(f.saturate - 1) <= 0.01 &&
    Math.abs(f.hueRotate) <= 0.5 &&
    f.sepia <= 0.01 &&
    f.invert <= 0.01 &&
    blurPx <= 0.25
  );
}

export function buildMediaFilterCss(f: NormalizedFilter, blurPx = 0): string {
  const parts: string[] = [];
  if (f.grayscale || f.halftone) parts.push("grayscale(1)");
  const con = f.halftone ? Math.max(1.45, f.contrast) : f.contrast;
  if (Math.abs(con - 1) > 0.01) parts.push(`contrast(${Number(con.toFixed(2))})`);
  if (Math.abs(f.brightness - 1) > 0.01) parts.push(`brightness(${Number(f.brightness.toFixed(2))})`);
  if (Math.abs(f.saturate - 1) > 0.01) parts.push(`saturate(${Number(f.saturate.toFixed(2))})`);
  if (Math.abs(f.hueRotate) > 0.5) parts.push(`hue-rotate(${Math.round(f.hueRotate)}deg)`);
  if (f.sepia > 0.01) parts.push(`sepia(${Number(f.sepia.toFixed(2))})`);
  if (f.invert > 0.01) parts.push(`invert(${Number(f.invert.toFixed(2))})`);
  if (blurPx > 0.25) parts.push(`blur(${(Math.round(blurPx * 2) / 2).toFixed(1)}px)`);
  return parts.length ? parts.join(" ") : "none";
}

export interface TransitionOption {
  value: TransitionType;
  label: string;
  short: string;
}

export const TRANSITION_OPTIONS: TransitionOption[] = [
  { value: "none", label: "None (Hard Cut)", short: "Cut" },
  { value: "fade", label: "Cross Fade", short: "Fade" },
  { value: "dipBlack", label: "Dip to Black", short: "Dip" },
  { value: "slideLeft", label: "Slide Left ←", short: "←" },
  { value: "slideRight", label: "Slide Right →", short: "→" },
  { value: "slideUp", label: "Slide Up ↑", short: "↑" },
  { value: "slideDown", label: "Slide Down ↓", short: "↓" },
  { value: "zoomIn", label: "Zoom In", short: "Zoom+" },
  { value: "zoomOut", label: "Zoom Out", short: "Zoom−" },
  { value: "wipeLeft", label: "Wipe Left", short: "Wipe←" },
  { value: "wipeRight", label: "Wipe Right", short: "Wipe→" },
  { value: "wipeUp", label: "Wipe Up", short: "Wipe↑" },
  { value: "wipeDown", label: "Wipe Down", short: "Wipe↓" },
  { value: "blurDissolve", label: "Blur Dissolve", short: "Blur" },
  { value: "spinZoom", label: "Spin + Zoom", short: "Spin" },
  { value: "flash", label: "White Flash", short: "Flash" },
  { value: "glitch", label: "Glitch Cut", short: "Glitch" },
  { value: "datamosh", label: "Datamosh (P-Frame)", short: "Mosh" },
  { value: "cvTracker", label: "Vision Tracker (CV)", short: "CV" },
  { value: "flashBurn", label: "Flash Burn (White)", short: "Burn" },
  { value: "thermalReceipt", label: "Thermal Receipt", short: "Rcpt" },
  { value: "cyanCrt", label: "Cyan CRT Lines", short: "CRT" },
  { value: "oneBitDither", label: "1-Bit Dither", short: "1Bit" },
  { value: "magentaPhosphor", label: "Magenta Phosphor", short: "Mag" },
];

export interface TransitionFrameState {
  opacity: number;
  txFrac: number; // fraction of stage width (-1..1)
  tyFrac: number; // fraction of stage height (-1..1)
  scale: number;
  rotateDeg: number;
  blurPx: number;
  /** Optional clip rectangle in normalized 0..1 coordinates (top, right, bottom, left insets). */
  clipInset?: [number, number, number, number];
  /** Optional black/white overlay alpha (0..1) for dipBlack / flash transitions. */
  overlayColor?: string;
  overlayAlpha?: number;
}

/**
 * Compute deterministic transform/opacity/clip for a transition at normalized progress `p` (0 -> 1).
 * `role === "in"` animates the incoming scene from off-screen/transparent to full rest state at p=1.
 * `role === "out"` animates the outgoing scene from full rest state at p=0 to exit state at p=1.
 */
export function evaluateTransition(
  type: TransitionType | undefined,
  rawProgress: number,
  role: "in" | "out",
  easing: EasingValue = "easeInOut"
): TransitionFrameState {
  const identity: TransitionFrameState = {
    opacity: 1, txFrac: 0, tyFrac: 0, scale: 1, rotateDeg: 0, blurPx: 0,
  };
  if (!type || type === "none") return identity;

  const p = Math.max(0, Math.min(1, evaluateEasing(easing || "easeInOut", Math.max(0, Math.min(1, rawProgress)))));
  // k = 0 means fully at rest, k = 1 means fully transitioned out/away
  const k = role === "in" ? 1 - p : p;

  switch (type) {
    case "fade":
      return { ...identity, opacity: 1 - k };
    case "dipBlack":
      return {
        ...identity,
        opacity: k < 0.5 ? 1 : 1 - (k - 0.5) * 2,
        overlayColor: "#000000",
        overlayAlpha: Math.min(1, k * 1.4),
      };
    case "flash":
      return {
        ...identity,
        opacity: 1 - Math.max(0, (k - 0.35) / 0.65),
        overlayColor: "#ffffff",
        overlayAlpha: Math.sin(p * Math.PI) * 0.9,
      };
    case "slideLeft":
      return { ...identity, txFrac: role === "in" ? k : -k };
    case "slideRight":
      return { ...identity, txFrac: role === "in" ? -k : k };
    case "slideUp":
      return { ...identity, tyFrac: role === "in" ? k : -k };
    case "slideDown":
      return { ...identity, tyFrac: role === "in" ? -k : k };
    case "zoomIn":
      return {
        ...identity,
        scale: role === "in" ? 0.65 + 0.35 * p : 1 + 0.45 * p,
        opacity: 1 - k,
      };
    case "zoomOut":
      return {
        ...identity,
        scale: role === "in" ? 1.45 - 0.45 * p : 1 - 0.35 * p,
        opacity: 1 - k,
      };
    case "blurDissolve":
      return {
        ...identity,
        opacity: 1 - k,
        blurPx: k * 24,
        scale: 1 + k * 0.04,
      };
    case "spinZoom":
      return {
        ...identity,
        scale: role === "in" ? 0.45 + 0.55 * p : 1 + 0.4 * p,
        rotateDeg: role === "in" ? -38 * k : 38 * k,
        opacity: 1 - k,
      };
    case "wipeLeft":
      return role === "in"
        ? { ...identity, clipInset: [0, 0, 0, k] }
        : { ...identity, clipInset: [0, k, 0, 0] };
    case "wipeRight":
      return role === "in"
        ? { ...identity, clipInset: [0, k, 0, 0] }
        : { ...identity, clipInset: [0, 0, 0, k] };
    case "wipeUp":
      return role === "in"
        ? { ...identity, clipInset: [k, 0, 0, 0] }
        : { ...identity, clipInset: [0, 0, k, 0] };
    case "wipeDown":
      return role === "in"
        ? { ...identity, clipInset: [0, 0, k, 0] }
        : { ...identity, clipInset: [k, 0, 0, 0] };
    case "glitch": {
      const jitter = Math.sin(rawProgress * 55) * 0.08 * k;
      return {
        ...identity,
        txFrac: jitter,
        scale: 1 + k * 0.08,
        opacity: 1 - k * 0.75,
        overlayColor: "#00fff0",
        overlayAlpha: Math.abs(Math.sin(rawProgress * 42)) * 0.25 * k,
      };
    }
    case "datamosh":
      // Actual pixel macroblock cloning runs inside applyDatamoshToCanvas() in preview & export (zero blur/tint!)
      return { ...identity, opacity: 1 };
    case "cvTracker":
      // Actual hairline CV tracker overlay runs inside applyCvTrackerToCanvas() in preview & export
      return { ...identity, opacity: 1 };
    case "flashBurn":
      // Actual pure-white flash burn silhouette runs inside applyFlashBurnToCanvas() in preview & export
      return { ...identity, opacity: 1 };
    case "thermalReceipt":
      // Actual inline thermal dot-matrix receipt runs inside applyThermalReceiptToCanvas() in preview & export
      return { ...identity, opacity: 1 };
    case "cyanCrt":
      // Actual electric-cyan CRT bending lines run inside applyCyanCrtToCanvas() in preview & export
      return { ...identity, opacity: 1 };
    case "oneBitDither":
      // Actual pure black/white ordered dither runs inside applyOneBitDitherToCanvas() in preview & export
      return { ...identity, opacity: 1 };
    case "magentaPhosphor":
      // Actual single-channel magenta phosphor dot matrix runs inside applyMagentaPhosphorToCanvas() in preview & export
      return { ...identity, opacity: 1 };
    default:
      return identity;
  }
}

export function transitionToCss(state: TransitionFrameState, unitScale = 1): CSSProperties {
  const parts: string[] = [];
  if (Math.abs(state.txFrac) > 0.0005 || Math.abs(state.tyFrac) > 0.0005) {
    parts.push(`translate(${(state.txFrac * 100).toFixed(3)}%, ${(state.tyFrac * 100).toFixed(3)}%)`);
  }
  if (Math.abs(state.scale - 1) > 0.0005) {
    parts.push(`scale(${state.scale.toFixed(4)})`);
  }
  if (Math.abs(state.rotateDeg) > 0.05) {
    parts.push(`rotate(${state.rotateDeg.toFixed(2)}deg)`);
  }
  const style: CSSProperties = {
    opacity: state.opacity,
    transform: parts.length ? parts.join(" ") : undefined,
    filter: state.blurPx > 0.25 ? `blur(${(state.blurPx * unitScale).toFixed(1)}px)` : undefined,
  };
  if (state.clipInset) {
    const [t, r, b, l] = state.clipInset;
    style.clipPath = `inset(${(t * 100).toFixed(2)}% ${(r * 100).toFixed(2)}% ${(b * 100).toFixed(2)}% ${(l * 100).toFixed(2)}%)`;
  }
  return style;
}
