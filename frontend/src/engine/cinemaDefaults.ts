import type { AspectConfig, CinemaConfig } from "../types/scene";
import { detectPosterAspectKey } from "./posterDefaults";

export interface CinemaThemePreset {
  id: string;
  label: string;
  colors: CinemaConfig["colors"];
}

export const CINEMA_THEME_PRESETS: CinemaThemePreset[] = [
  { id: "crimson_drama", label: "Crimson Drama", colors: { base: "#121214", banner: "#9E0B0F", text: "#F5F2EB" } },
  { id: "burnt_amber", label: "Burnt Amber", colors: { base: "#111315", banner: "#B8501A", text: "#F4EFE6" } },
  { id: "cold_steel", label: "Cold Steel", colors: { base: "#0E1318", banner: "#2B4F6E", text: "#F0F4F8" } },
  { id: "muted_olive", label: "Muted Olive", colors: { base: "#121410", banner: "#5F6636", text: "#EFECE1" } },
];

export const CINEMA_FONTS = [
  "Bebas Neue",
  "Oswald",
  "Anton",
  "Archivo Black",
  "Cinzel",
  "Inter",
];

export function getCinemaPresetDefaults(key: CinemaConfig["aspectKey"]): {
  banner: Pick<CinemaConfig["banner"], "width" | "height" | "posY">;
  align: CinemaConfig["text"]["align"];
  layout: CinemaConfig["layout"];
} {
  switch (key) {
    case "16:9":
      return {
        banner: { width: 0.90, height: 0.37, posY: 0.38 },
        align: "left",
        layout: {
          subjectA: { x: 0.615, y: 0.61, w: 0.31, h: 0.90, scale: 1 },
          subjectB: { x: 0.835, y: 0.59, w: 0.35, h: 0.95, scale: 1 },
          title: { x: 0.29, y: 0.38 },
        },
      };
    case "21:9":
      return {
        banner: { width: 0.86, height: 0.40, posY: 0.39 },
        align: "left",
        layout: {
          subjectA: { x: 0.635, y: 0.61, w: 0.24, h: 0.91, scale: 1 },
          subjectB: { x: 0.835, y: 0.59, w: 0.27, h: 0.96, scale: 1 },
          title: { x: 0.26, y: 0.39 },
        },
      };
    case "9:16":
      return {
        banner: { width: 1.0, height: 0.24, posY: 0.23 },
        align: "center",
        layout: {
          subjectA: { x: 0.33, y: 0.72, w: 0.58, h: 0.58, scale: 1 },
          subjectB: { x: 0.69, y: 0.71, w: 0.64, h: 0.62, scale: 1 },
          title: { x: 0.50, y: 0.23 },
        },
      };
    case "4:5":
      return {
        banner: { width: 1.0, height: 0.26, posY: 0.24 },
        align: "center",
        layout: {
          subjectA: { x: 0.35, y: 0.70, w: 0.52, h: 0.64, scale: 1 },
          subjectB: { x: 0.68, y: 0.69, w: 0.58, h: 0.68, scale: 1 },
          title: { x: 0.50, y: 0.24 },
        },
      };
    case "1:1":
      return {
        banner: { width: 1.0, height: 0.28, posY: 0.25 },
        align: "center",
        layout: {
          subjectA: { x: 0.35, y: 0.69, w: 0.46, h: 0.68, scale: 1 },
          subjectB: { x: 0.68, y: 0.68, w: 0.52, h: 0.72, scale: 1 },
          title: { x: 0.50, y: 0.25 },
        },
      };
  }
}

export function computeCinemaTimeline(anim: CinemaConfig["animation"]): {
  s1Start: number; s1End: number;
  s2Start: number; s2End: number;
  s3Start: number; s3End: number;
  s4Start: number; s4End: number;
  holdStart: number; holdEnd: number;
  exitStart: number; total: number;
} {
  const s1Start = 0;
  const s1End = Math.max(0.05, anim.bgFadeDur);
  const s2Start = s1End + Math.max(0, anim.bannerDelay);
  const s2End = s2Start + Math.max(0.1, anim.bannerDur);
  const s3Start = s2Start + Math.max(0, anim.titleOffset);
  const s3End = s3Start + Math.max(0.1, anim.titleDur) + Math.max(0, anim.titleStagger) * 2;
  const s4Start = s2Start + Math.max(0, anim.subjOffset);
  const s4End = s4Start + Math.max(0.1, anim.subjDur) + Math.max(0, anim.subjStagger);
  const holdStart = Math.max(s1End, s2End, s3End, s4End);
  const autoTotal = holdStart + Math.max(1.0, anim.holdDur) + (anim.exitOn ? Math.max(0.2, anim.exitDur) : 0);
  const total = anim.manualDuration && anim.manualDuration >= 3 ? Math.min(15, anim.manualDuration) : Math.min(15, autoTotal);
  const exitStart = anim.exitOn ? Math.max(holdStart, total - Math.max(0.2, anim.exitDur)) : total;
  return { s1Start, s1End, s2Start, s2End, s3Start, s3End, s4Start, s4End, holdStart, holdEnd: exitStart, exitStart, total: Number(total.toFixed(2)) };
}

export function createDefaultCinemaConfig(aspect?: AspectConfig): CinemaConfig {
  const key = aspect ? detectPosterAspectKey(aspect.width, aspect.height) : "16:9";
  const p = getCinemaPresetDefaults(key);
  return {
    aspectKey: key,
    colors: { base: "#121214", banner: "#9E0B0F", text: "#F5F2EB" },
    tintHarmony: 18,
    background: {
      url: "/media/uploads/cinema_ph_bg.jpg",
      opacity: 65,
      blendMode: "normal",
      desaturate: 85,
      brightness: 1.0,
      contrast: 1.12,
      blur: 1.0,
      cropZoom: 1.0,
      panX: 0,
      panY: 0,
      kenBurns: true,
      mistOpacity: 34,
      mistHeight: 58,
      vignetteOpacity: 94,
      vignetteHeight: 34,
      vignetteSoftness: 78,
    },
    banner: {
      width: p.banner.width,
      height: p.banner.height,
      posY: p.banner.posY,
      cornerRadius: 0,
      opacity: 96,
      grungeIntensity: 68,
      innerVignette: 45,
      roughEdge: true,
      inFront: false,
    },
    text: {
      heading: "SILENT\nLETTERS",
      fontFamily: "Bebas Neue",
      fontSize: 1.0,
      lineHeight: 0.88,
      letterSpacing: 0.04,
      align: p.align,
      vAlign: "middle",
      distress: 38,
      shadow: 24,
      colorOverride: "",
      showTagline: false,
      tagline: "A FILM ABOUT MEMORY AND SURVIVAL",
      showCredit: false,
      credit: "OFFICIAL KEY-ART EDITION",
      showYear: false,
      year: "2026",
    },
    subjects: {
      urlA: "/media/uploads/cinema_ph_subj_a.png",
      urlB: "/media/uploads/cinema_ph_subj_b.png",
      saturation: 44,
      contrast: 1.16,
      brightness: 0.98,
      warmth: 10,
      tintStrength: 14,
      bottomFeather: 46,
      sepShadow: 58,
      flipA: false,
      flipB: false,
      cropZoomA: 1.0,
      panXA: 0,
      panYA: 0,
      cropZoomB: 1.0,
      panXB: 0,
      panYB: 0,
      swapOrder: false,
      swapPositions: false,
    },
    filmFx: {
      grainOn: true,
      grain: 38,
      dustOn: true,
      dust: 52,
      scratchesOn: true,
      scratches: 28,
      vignetteOn: true,
      vignette: 48,
      flickerOn: true,
      flicker: 10,
    },
    animation: {
      bgFadeDur: 1.0,
      bannerDelay: 0.15,
      bannerStyle: "wipeLeft",
      bannerDur: 0.85,
      titleOffset: 0.25,
      titleStyle: "maskSlideUp",
      titleDur: 0.75,
      titleStagger: 0.15,
      subjOffset: 0.30,
      subjDur: 1.0,
      subjStagger: 0.20,
      subjSlideDist: 0.22,
      holdDur: 3.5,
      parallax: true,
      easing: "easeOutCubic",
      exitOn: false,
      exitDur: 0.7,
      loop: false,
      manualDuration: 0,
    },
    layout: p.layout,
  };
}
