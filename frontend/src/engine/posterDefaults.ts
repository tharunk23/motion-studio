import type { AspectConfig, PosterConfig } from "../types/scene";

export interface PosterThemePreset {
  id: string;
  label: string;
  colors: PosterConfig["colors"];
}

export const POSTER_THEME_PRESETS: PosterThemePreset[] = [
  { id: "red_legacy", label: "Red Legacy", colors: { bg: "#070709", textAndBorder: "#F2F0EA", accent: "#E11D2E" } },
  { id: "doom_green", label: "Doom Green", colors: { bg: "#050A07", textAndBorder: "#EDF5EE", accent: "#22E574" } },
  { id: "stark_blue", label: "Stark Blue", colors: { bg: "#050911", textAndBorder: "#EAF2FA", accent: "#3B82F6" } },
  { id: "cinema_gold", label: "Cinema Gold", colors: { bg: "#0A0805", textAndBorder: "#F7F1E1", accent: "#EAB308" } },
];

export const POSTER_FONTS = [
  "Anton",
  "Bebas Neue",
  "Oswald",
  "Cinzel",
  "Playfair Display",
  "Inter",
];

export function detectPosterAspectKey(w: number, h: number): PosterConfig["aspectKey"] {
  const r = w / Math.max(1, h);
  if (r >= 2.0) return "21:9";
  if (r >= 1.35) return "16:9";
  if (r >= 0.9) return "1:1";
  if (r >= 0.72) return "4:5";
  return "9:16";
}

/**
 * Balanced percentage layouts (4-6% safe margins, zero text/image overlap)
 * for all 5 requested aspect ratios.
 */
export function getPosterLayoutForKey(key: PosterConfig["aspectKey"]): PosterConfig["layout"] {
  switch (key) {
    case "16:9":
      return {
        main: { x: 0.49, y: 0.46, w: 0.34, h: 0.80, scale: 1 },
        rectLeft: { x: 0.165, y: 0.62, w: 0.21, h: 0.23, scale: 1 },
        rectRightTop: { x: 0.825, y: 0.25, w: 0.23, h: 0.23, scale: 1 },
        rectRightBottom: { x: 0.815, y: 0.625, w: 0.24, h: 0.23, scale: 1 },
        heading: { x: 0.50, y: 0.835 },
        subheading: { x: 0.50, y: 0.935 },
        quote: { x: 0.165, y: 0.34 },
        icon: { x: 0.115, y: 0.165 },
      };
    case "9:16":
      return {
        main: { x: 0.49, y: 0.40, w: 0.78, h: 0.56, scale: 1 },
        rectLeft: { x: 0.24, y: 0.585, w: 0.36, h: 0.135, scale: 1 },
        rectRightTop: { x: 0.74, y: 0.16, w: 0.37, h: 0.135, scale: 1 },
        rectRightBottom: { x: 0.72, y: 0.655, w: 0.40, h: 0.135, scale: 1 },
        heading: { x: 0.50, y: 0.835 },
        subheading: { x: 0.50, y: 0.92 },
        quote: { x: 0.24, y: 0.38 },
        icon: { x: 0.16, y: 0.155 },
      };
    case "1:1":
      return {
        main: { x: 0.49, y: 0.42, w: 0.52, h: 0.68, scale: 1 },
        rectLeft: { x: 0.19, y: 0.60, w: 0.26, h: 0.18, scale: 1 },
        rectRightTop: { x: 0.80, y: 0.22, w: 0.28, h: 0.18, scale: 1 },
        rectRightBottom: { x: 0.78, y: 0.62, w: 0.29, h: 0.19, scale: 1 },
        heading: { x: 0.50, y: 0.84 },
        subheading: { x: 0.50, y: 0.93 },
        quote: { x: 0.19, y: 0.35 },
        icon: { x: 0.14, y: 0.16 },
      };
    case "4:5":
      return {
        main: { x: 0.49, y: 0.42, w: 0.64, h: 0.64, scale: 1 },
        rectLeft: { x: 0.21, y: 0.60, w: 0.30, h: 0.155, scale: 1 },
        rectRightTop: { x: 0.78, y: 0.19, w: 0.32, h: 0.16, scale: 1 },
        rectRightBottom: { x: 0.76, y: 0.63, w: 0.34, h: 0.165, scale: 1 },
        heading: { x: 0.50, y: 0.845 },
        subheading: { x: 0.50, y: 0.93 },
        quote: { x: 0.21, y: 0.355 },
        icon: { x: 0.15, y: 0.15 },
      };
    case "21:9":
      return {
        main: { x: 0.50, y: 0.45, w: 0.27, h: 0.80, scale: 1 },
        rectLeft: { x: 0.17, y: 0.60, w: 0.18, h: 0.25, scale: 1 },
        rectRightTop: { x: 0.83, y: 0.26, w: 0.19, h: 0.25, scale: 1 },
        rectRightBottom: { x: 0.82, y: 0.625, w: 0.20, h: 0.24, scale: 1 },
        heading: { x: 0.50, y: 0.835 },
        subheading: { x: 0.50, y: 0.935 },
        quote: { x: 0.17, y: 0.31 },
        icon: { x: 0.085, y: 0.165 },
      };
  }
}

export function createDefaultPosterConfig(aspect?: AspectConfig): PosterConfig {
  const key = aspect ? detectPosterAspectKey(aspect.width, aspect.height) : "16:9";
  return {
    aspectKey: key,
    colors: {
      bg: "#070709",
      textAndBorder: "#F2F0EA",
      accent: "#E11D2E",
    },
    bgFx: {
      grain: 42,
      scratches: 36,
      dust: 30,
      flicker: 14,
      vignette: 62,
    },
    images: {
      main: "/media/uploads/poster_ph_main.png",
      rectLeft: "/media/uploads/poster_ph_left.png",
      rectRightTop: "/media/uploads/poster_ph_rt.png",
      rectRightBottom: "/media/uploads/poster_ph_rb.png",
    },
    mainImage: {
      contrast: 1.28,
      brightness: 1.02,
      grain: 22,
      edgeFade: 68,
      tintStrength: 0,
      kenBurns: true,
      fit: "contain",
    },
    rects: {
      duotoneIntensity: 92,
      borderWidth: 3.5,
      cornerRadius: 14,
    },
    text: {
      fontFamily: "Anton",
      letterSpacing: 0.04,
      heading: "IRON MAN",
      headingSize: 1.0,
      subheading: "“GENIUS. BILLIONAIRE. PLAYBOY. PHILANTHROPIST.”",
      subheadingSize: 1.0,
      showHeaderStrip: true,
      headerLeft: "STUDIO LEGACY EDITION",
      headerRight: "PREMIUM POSTER CUT",
      headerSize: 1.0,
      showQuote: true,
      quote: "“SOMETIMES YOU GOTTA\nRUN BEFORE YOU\nCAN WALK.”",
      quoteSize: 1.0,
      showIcon: true,
      iconStyle: "reactor",
      iconSize: 1.0,
      rectLeftTopCap: "",
      rectLeftBotCap: "PROOF OF POWER",
      rectRightTopTopCap: "I AM LEGACY",
      rectRightTopBotCap: "STARK ARCHIVE",
      rectRightBotTopCap: "PART OF THE JOURNEY\nIS THE END.",
      rectRightBotBotCap: "",
      showCaptions: true,
      captionSize: 1.0,
    },
    animation: {
      stage1FadeDur: 1.2,
      stage1ScaleFrom: 1.04,
      stage2Delay: 0.2,
      rectSlideDur: 0.9,
      rectSlideDist: 0.72,
      rectStagger: 0.14,
      textFadeDur: 0.8,
      totalDuration: 6.0,
      holdAtEnd: 2.2,
      easing: "easeOutCubic",
      exitReverse: false,
      loop: false,
    },
    layout: getPosterLayoutForKey(key),
  };
}
