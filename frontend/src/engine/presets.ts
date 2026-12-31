import type { CSSProperties } from "react";
import type { EffectStackItem, SavedPreset } from "../types/scene";

export interface StackCatalogEntry {
  type: string;
  label: string;
  category: "filter" | "effect" | "transition";
  defaultIntensity: number;
  defaultDuration: number;
  previewCss: string;
}

export const FILTER_STACK_CATALOG: StackCatalogEntry[] = [
  { type: "cinematic", label: "Cinematic", category: "filter", defaultIntensity: 100, defaultDuration: 1, previewCss: "contrast(1.22) saturate(1.18) sepia(0.14)" },
  { type: "bw", label: "B&W Noir", category: "filter", defaultIntensity: 100, defaultDuration: 1, previewCss: "grayscale(1) contrast(1.38)" },
  { type: "duotone", label: "Duotone", category: "filter", defaultIntensity: 85, defaultDuration: 1, previewCss: "grayscale(1) sepia(1) hue-rotate(-35deg) saturate(2.2)" },
  { type: "vintage", label: "Vintage", category: "filter", defaultIntensity: 80, defaultDuration: 1, previewCss: "sepia(0.45) contrast(0.92) brightness(1.06)" },
  { type: "warm", label: "Warm Gold", category: "filter", defaultIntensity: 85, defaultDuration: 1, previewCss: "sepia(0.28) saturate(1.25) brightness(1.05)" },
  { type: "cool", label: "Cool Teal", category: "filter", defaultIntensity: 85, defaultDuration: 1, previewCss: "hue-rotate(155deg) saturate(0.85) contrast(1.1)" },
  { type: "matte", label: "Matte Fade", category: "filter", defaultIntensity: 75, defaultDuration: 1, previewCss: "contrast(0.82) brightness(1.14) saturate(0.75)" },
  { type: "vivid", label: "Vivid Pop", category: "filter", defaultIntensity: 90, defaultDuration: 1, previewCss: "contrast(1.28) saturate(1.5)" },
  { type: "cyber", label: "Cyber Neon", category: "filter", defaultIntensity: 90, defaultDuration: 1, previewCss: "contrast(1.3) saturate(1.75) hue-rotate(-28deg)" },
  { type: "muted", label: "Muted", category: "filter", defaultIntensity: 80, defaultDuration: 1, previewCss: "saturate(0.45) contrast(1.1) brightness(0.9)" },
];

export const EFFECT_STACK_CATALOG: StackCatalogEntry[] = [
  { type: "glow", label: "Glow", category: "effect", defaultIntensity: 60, defaultDuration: 1, previewCss: "drop-shadow(0 0 10px #ffe100)" },
  { type: "blur", label: "Gaussian Blur", category: "effect", defaultIntensity: 40, defaultDuration: 1, previewCss: "blur(3px)" },
  { type: "glitch", label: "Glitch", category: "effect", defaultIntensity: 55, defaultDuration: 0.6, previewCss: "contrast(1.35) hue-rotate(45deg)" },
  { type: "shake", label: "Shake", category: "effect", defaultIntensity: 50, defaultDuration: 0.5, previewCss: "none" },
  { type: "rgbSplit", label: "RGB Split", category: "effect", defaultIntensity: 60, defaultDuration: 1, previewCss: "drop-shadow(-3px 0 0 rgba(255,0,60,0.85)) drop-shadow(3px 0 0 rgba(0,225,255,0.85))" },
  { type: "grain", label: "Film Grain", category: "effect", defaultIntensity: 45, defaultDuration: 1, previewCss: "contrast(1.08)" },
  { type: "vignette", label: "Vignette", category: "effect", defaultIntensity: 60, defaultDuration: 1, previewCss: "brightness(0.88) contrast(1.12)" },
  { type: "lightLeak", label: "Light Leak", category: "effect", defaultIntensity: 50, defaultDuration: 1, previewCss: "brightness(1.15) saturate(1.35)" },
  { type: "motionBlur", label: "Motion Blur", category: "effect", defaultIntensity: 45, defaultDuration: 0.5, previewCss: "blur(2.2px)" },
  { type: "invert", label: "Invert", category: "effect", defaultIntensity: 100, defaultDuration: 1, previewCss: "invert(1)" },
  { type: "datamosh", label: "Datamosh (P-Frame)", category: "effect", defaultIntensity: 68, defaultDuration: 0.8, previewCss: "none" },
  { type: "cvTracker", label: "Vision Tracker (CV)", category: "effect", defaultIntensity: 85, defaultDuration: 1.5, previewCss: "none" },
  { type: "flashBurn", label: "Flash Burn (White)", category: "effect", defaultIntensity: 90, defaultDuration: 1.2, previewCss: "none" },
  { type: "thermalReceipt", label: "Thermal Receipt", category: "effect", defaultIntensity: 100, defaultDuration: 1.5, previewCss: "none" },
  { type: "cyanCrt", label: "Cyan CRT Lines", category: "effect", defaultIntensity: 90, defaultDuration: 1.5, previewCss: "none" },
  { type: "oneBitDither", label: "1-Bit Dither", category: "effect", defaultIntensity: 100, defaultDuration: 1.2, previewCss: "none" },
  { type: "magentaPhosphor", label: "Magenta Phosphor", category: "effect", defaultIntensity: 90, defaultDuration: 1.5, previewCss: "none" },
];

export const TEXT_ANIMATION_PRESETS: Array<{ id: string; label: string }> = [
  { id: "none", label: "None" },
  { id: "pop", label: "Pop Scale" },
  { id: "bounce", label: "Bounce In" },
  { id: "slideUp", label: "Slide Up" },
  { id: "slideLeft", label: "Slide Left" },
  { id: "blurIn", label: "Blur Reveal" },
  { id: "tracking", label: "Tracking Expand" },
  { id: "wave", label: "Wave Float" },
  { id: "slam", label: "Impact Slam" },
  { id: "glitch", label: "Glitch Flash" },
];

export const STARTER_SAVED_PRESETS: SavedPreset[] = [
  {
    id: "preset_cinematic_glow",
    name: "Cinematic + Subtle Glow",
    kind: "effects",
    data: [
      { id: "fx1", type: "cinematic", label: "Cinematic", category: "filter", enabled: true, intensity: 85, duration: 1 },
      { id: "fx2", type: "glow", label: "Glow", category: "effect", enabled: true, intensity: 40, duration: 1 },
    ],
  },
  {
    id: "preset_noir_glitch",
    name: "Noir + RGB Glitch",
    kind: "effects",
    data: [
      { id: "fx1", type: "bw", label: "B&W Noir", category: "filter", enabled: true, intensity: 100, duration: 1 },
      { id: "fx2", type: "rgbSplit", label: "RGB Split", category: "effect", enabled: true, intensity: 55, duration: 1 },
    ],
  },
  {
    id: "preset_pop_in",
    name: "Snappy Pop Entrance",
    kind: "animation",
    data: {
      scaleX: [{ t: 0, value: 0.4, easing: "back" }, { t: 0.35, value: 1, easing: "easeOut" }],
      scaleY: [{ t: 0, value: 0.4, easing: "back" }, { t: 0.35, value: 1, easing: "easeOut" }],
      opacity: [{ t: 0, value: 0, easing: "easeOut" }, { t: 0.2, value: 1, easing: "linear" }],
    },
  },
];

export function evaluateEffectStackStyle(
  stack: EffectStackItem[] | undefined,
  localT: number,
  globalSec: number
): { cssFilter: string; extraTransform: string; overlay?: CSSProperties } {
  if (!stack || stack.length === 0) return { cssFilter: "", extraTransform: "" };
  const filters: string[] = [];
  const transforms: string[] = [];
  let overlay: CSSProperties | undefined;

  for (const fx of stack) {
    if (!fx.enabled) continue;
    const k = Math.max(0, Math.min(1, (fx.intensity ?? 100) / 100));
    if (k <= 0.01) continue;
    switch (fx.type) {
      case "cinematic":
        filters.push(`contrast(${(1 + 0.22 * k).toFixed(2)}) saturate(${(1 + 0.18 * k).toFixed(2)}) sepia(${(0.14 * k).toFixed(2)})`);
        break;
      case "bw":
        filters.push(`grayscale(${k.toFixed(2)}) contrast(${(1 + 0.35 * k).toFixed(2)})`);
        break;
      case "duotone":
        filters.push(`grayscale(${k.toFixed(2)}) sepia(${k.toFixed(2)}) hue-rotate(${Math.round(-35 * k)}deg) saturate(${(1 + 1.2 * k).toFixed(2)})`);
        break;
      case "vintage":
        filters.push(`sepia(${(0.45 * k).toFixed(2)}) contrast(${(1 - 0.08 * k).toFixed(2)}) brightness(${(1 + 0.06 * k).toFixed(2)})`);
        break;
      case "warm":
        filters.push(`sepia(${(0.28 * k).toFixed(2)}) saturate(${(1 + 0.25 * k).toFixed(2)}) brightness(${(1 + 0.05 * k).toFixed(2)})`);
        break;
      case "cool":
        filters.push(`hue-rotate(${Math.round(155 * k)}deg) saturate(${(1 - 0.15 * k).toFixed(2)}) contrast(${(1 + 0.1 * k).toFixed(2)})`);
        break;
      case "matte":
        filters.push(`contrast(${(1 - 0.18 * k).toFixed(2)}) brightness(${(1 + 0.14 * k).toFixed(2)}) saturate(${(1 - 0.25 * k).toFixed(2)})`);
        break;
      case "vivid":
        filters.push(`contrast(${(1 + 0.28 * k).toFixed(2)}) saturate(${(1 + 0.5 * k).toFixed(2)})`);
        break;
      case "cyber":
        filters.push(`contrast(${(1 + 0.3 * k).toFixed(2)}) saturate(${(1 + 0.75 * k).toFixed(2)}) hue-rotate(${Math.round(-28 * k)}deg)`);
        break;
      case "muted":
        filters.push(`saturate(${(1 - 0.55 * k).toFixed(2)}) contrast(${(1 + 0.1 * k).toFixed(2)}) brightness(${(1 - 0.1 * k).toFixed(2)})`);
        break;
      case "glow":
        filters.push(`drop-shadow(0 0 ${(18 * k).toFixed(1)}px rgba(255,225,0,${(0.75 * k).toFixed(2)}))`);
        break;
      case "blur":
      case "motionBlur":
        filters.push(`blur(${(12 * k).toFixed(1)}px)`);
        break;
      case "invert":
        filters.push(`invert(${k.toFixed(2)})`);
        break;
      case "rgbSplit": {
        const px = (6 * k).toFixed(1);
        filters.push(`drop-shadow(-${px}px 0 0 rgba(255,0,70,${(0.75 * k).toFixed(2)})) drop-shadow(${px}px 0 0 rgba(0,225,255,${(0.75 * k).toFixed(2)}))`);
        break;
      }
      case "glitch": {
        const wave = Math.sin(globalSec * 38) > 0.55 ? 1 : 0;
        if (wave) {
          transforms.push(`translateX(${(Math.sin(globalSec * 90) * 10 * k).toFixed(1)}px) skewX(${(Math.cos(globalSec * 70) * 6 * k).toFixed(1)}deg)`);
          filters.push(`hue-rotate(${Math.round(50 * k)}deg) contrast(${(1 + 0.3 * k).toFixed(2)})`);
        }
        break;
      }
      case "shake": {
        const dx = Math.sin(globalSec * 47) * 8 * k * (1 - localT * 0.25);
        const dy = Math.cos(globalSec * 59) * 6 * k * (1 - localT * 0.25);
        transforms.push(`translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`);
        break;
      }
      case "vignette":
        overlay = {
          background: `radial-gradient(circle, transparent 48%, rgba(0,0,0,${(0.75 * k).toFixed(2)}) 100%)`,
          pointerEvents: "none",
        };
        break;
      case "lightLeak":
        overlay = {
          background: `linear-gradient(125deg, rgba(255,140,40,${(0.42 * k).toFixed(2)}) 0%, transparent 45%, rgba(255,50,120,${(0.28 * k).toFixed(2)}) 100%)`,
          mixBlendMode: "screen",
          pointerEvents: "none",
        };
        break;
      case "grain":
        filters.push(`contrast(${(1 + 0.08 * k).toFixed(2)})`);
        break;
    }
  }

  return {
    cssFilter: filters.join(" "),
    extraTransform: transforms.join(" "),
    overlay,
  };
}
