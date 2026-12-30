import type { AspectConfig, PrismAspectKey, PrismConfig, PrismRectConfig } from "../types/scene";

export interface PrismThemePreset {
  id: string;
  label: string;
  colors: PrismConfig["colors"];
}

export const PRISM_THEME_PRESETS: PrismThemePreset[] = [
  { id: "crimson", label: "Crimson", colors: { main: "#DC1424", second: "#FFFFFF" } },
  { id: "doom_green", label: "Doom Green", colors: { main: "#16A34A", second: "#F0FDF4" } },
  { id: "ice_blue", label: "Ice Blue", colors: { main: "#0EA5E9", second: "#F0F9FF" } },
  { id: "gold", label: "Gold", colors: { main: "#D97706", second: "#FEFCE8" } },
];

export const PRISM_MAIN_FONTS = [
  "Bebas Neue",
  "Anton",
  "Oswald",
  "Archivo Black",
  "Montserrat",
  "Inter",
];

export const PRISM_SUB_FONTS = [
  "Montserrat",
  "Inter",
  "Oswald",
  "Bebas Neue",
  "JetBrains Mono",
];

export function hexToRgb(hex: string): [number, number, number] {
  const h = (hex || "#DC1424").replace("#", "").trim();
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0");
  const n = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(n)) return [220, 20, 36];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function shadeColor(hex: string, factor: number): string {
  const [r, g, b] = hexToRgb(hex);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  if (factor >= 1) {
    const t = Math.min(1, factor - 1);
    return `rgb(${clamp(r + (255 - r) * t)},${clamp(g + (255 - g) * t)},${clamp(b + (255 - b) * t)})`;
  }
  return `rgb(${clamp(r * factor)},${clamp(g * factor)},${clamp(b * factor)})`;
}

export function detectPrismAspectKey(w: number, h: number): PrismAspectKey {
  const r = w / Math.max(1, h);
  if (r < 0.68) return "9:16";
  if (r < 0.90) return "4:5";
  if (r < 1.25) return "1:1";
  if (r > 2.0) return "21:9";
  return "16:9";
}

export function getPrismAspectDimensions(key: PrismAspectKey): AspectConfig {
  switch (key) {
    case "9:16": return { label: "9:16 Vertical", width: 1080, height: 1920 };
    case "16:9": return { label: "16:9 YouTube", width: 1920, height: 1080 };
    case "1:1": return { label: "1:1 Square", width: 1080, height: 1080 };
    case "4:5": return { label: "4:5 Portrait", width: 1080, height: 1350 };
    case "21:9": return { label: "21:9 Ultrawide", width: 2560, height: 1080 };
  }
}

export function getPrismRectsForKey(key: PrismAspectKey): PrismRectConfig[] {
  if (key === "16:9" || key === "21:9") {
    return [
      { id: "r1", x: 0.22, w: 0.16, h: 0.88, opacity: 38, shade: "darker" },
      { id: "r2", x: 0.50, w: 0.20, h: 0.94, opacity: 44, shade: "same" },
      { id: "r3", x: 0.78, w: 0.16, h: 0.84, opacity: 36, shade: "lighter" },
    ];
  }
  return [
    { id: "r1", x: 0.20, w: 0.21, h: 0.78, opacity: 38, shade: "darker" },
    { id: "r2", x: 0.50, w: 0.24, h: 0.84, opacity: 46, shade: "same" },
    { id: "r3", x: 0.80, w: 0.21, h: 0.74, opacity: 36, shade: "lighter" },
  ];
}

export function getPrismLayoutForKey(key: PrismAspectKey): PrismConfig["layout"] {
  switch (key) {
    case "9:16":
      return {
        mImg: { x: 0.50, y: 0.62, w: 0.82, h: 0.34, scale: 1 },
        heading: { x: 0.50, y: 0.26, scale: 1 },
        subHeading: { x: 0.50, y: 0.125, scale: 1 },
      };
    case "16:9":
      return {
        mImg: { x: 0.50, y: 0.63, w: 0.44, h: 0.42, scale: 1 },
        heading: { x: 0.50, y: 0.24, scale: 1 },
        subHeading: { x: 0.50, y: 0.095, scale: 1 },
      };
    case "4:5":
      return {
        mImg: { x: 0.50, y: 0.63, w: 0.72, h: 0.38, scale: 1 },
        heading: { x: 0.50, y: 0.25, scale: 1 },
        subHeading: { x: 0.50, y: 0.11, scale: 1 },
      };
    case "1:1":
      return {
        mImg: { x: 0.50, y: 0.64, w: 0.62, h: 0.40, scale: 1 },
        heading: { x: 0.50, y: 0.24, scale: 1 },
        subHeading: { x: 0.50, y: 0.10, scale: 1 },
      };
    case "21:9":
      return {
        mImg: { x: 0.50, y: 0.64, w: 0.36, h: 0.42, scale: 1 },
        heading: { x: 0.50, y: 0.24, scale: 1 },
        subHeading: { x: 0.50, y: 0.095, scale: 1 },
      };
  }
}

export function computePrismTimeline(cfg: PrismConfig): {
  s1Start: number; s1End: number;
  rectStart: number; rectEnd: number;
  imgStart: number; imgEnd: number;
  headStart: number; headEnd: number;
  holdStart: number; holdEnd: number;
  exitStart: number; total: number;
} {
  const a = cfg.animation;
  const s1Start = 0;
  const s1End = Math.max(0.05, a.bgFadeDur);
  const rectStart = s1End + Math.max(0, a.stageDelay);
  const rectCount = Math.max(1, cfg.rects.items.length);
  const rectEnd = cfg.rects.on ? rectStart + Math.max(0.05, a.rectSlideDur) + (rectCount - 1) * Math.max(0, a.rectStagger) : rectStart;
  const imgStart = rectEnd + Math.max(0, a.stageDelay);
  const imgEnd = imgStart + Math.max(0.05, a.imgInDur);
  const headStart = imgEnd + Math.max(0, a.stageDelay);

  const lines = (cfg.heading.text || "").split("\n").map((s) => s.trim()).filter(Boolean);
  let hCursor = headStart;
  lines.forEach((ln, idx) => {
    const chCount = Math.max(1, ln.replace(/\s+/g, "").length);
    if (idx > 0) hCursor += Math.max(0, a.lineDelay);
    hCursor += Math.max(0.05, a.letterDur) + (chCount - 1) * Math.max(0, a.letterStagger);
  });
  const headEnd = lines.length ? hCursor : headStart;
  const holdStart = Math.max(s1End, rectEnd, imgEnd, headEnd);
  const autoTotal = holdStart + Math.max(0.1, a.holdDur) + Math.max(0.05, a.exitDur);
  const total = a.manualDuration && a.manualDuration >= 1.5 ? Math.min(15, a.manualDuration) : Math.min(15, autoTotal);
  const exitStart = Math.max(holdStart, total - Math.max(0.05, a.exitDur));

  return {
    s1Start: Number(s1Start.toFixed(3)),
    s1End: Number(s1End.toFixed(3)),
    rectStart: Number(rectStart.toFixed(3)),
    rectEnd: Number(rectEnd.toFixed(3)),
    imgStart: Number(imgStart.toFixed(3)),
    imgEnd: Number(imgEnd.toFixed(3)),
    headStart: Number(headStart.toFixed(3)),
    headEnd: Number(headEnd.toFixed(3)),
    holdStart: Number(holdStart.toFixed(3)),
    holdEnd: Number(exitStart.toFixed(3)),
    exitStart: Number(exitStart.toFixed(3)),
    total: Number(total.toFixed(2)),
  };
}

export function createDefaultPrismConfig(aspectKey: PrismAspectKey = "9:16"): PrismConfig {
  return {
    aspectKey,
    lockAspect: false,
    colors: { main: "#DC1424", second: "#FFFFFF" },
    background: { angle: 165, darkness: 76, brightness: 46, spread: 88 },
    bImg: {
      url: "", on: false, opacity: 32, x: 0.5, y: 0.5, scale: 1, entrance: "fade",
      cropZoom: 1, panX: 0, panY: 0, brightness: 1, contrast: 1, shadow: 0, vignette: 20,
    },
    sImg: {
      url: "", on: false, opacity: 100, x: 0.78, y: 0.76, w: 0.24, h: 0.16, scale: 1, entrance: "rise",
      cropZoom: 1, panX: 0, panY: 0, brightness: 1, contrast: 1, shadow: 28, vignette: 0,
    },
    lines: {
      on: true, count: 9, angle: -28, thickness: 1.4, opacity: 24,
      circleOn: true, circleSize: 0.62, circleX: 0.5, circleY: 0.54, driftOn: true,
    },
    rects: {
      on: true,
      items: getPrismRectsForKey(aspectKey),
      slideDir: "top",
      slideDist: 0.95,
    },
    mImg: {
      url: "", cropZoom: 1, panX: 0, panY: 0, brightness: 1.0, contrast: 1.08,
      shadow: 42, vignette: 18, filterOn: true, filterIntensity: 36, filterMode: "duotone",
      driftOn: true, zoomAmount: 6, driftAmount: 2.5,
    },
    reflection: { on: true, opacity: 38, blur: 5, fadeLength: 72, gap: 4, squash: 0.78 },
    heading: {
      text: "RED\nCAR", fontFamily: "Bebas Neue", fontSize: 1.0, fontWeight: 700,
      letterSpacing: 0.04, lineHeight: 0.88, opacity: 100, glow: 14, align: "center", revealStyle: "fadeRise",
    },
    subHeading: {
      on: false, text: "SIGNATURE SERIES", color: "#FFFFFF", fontFamily: "Montserrat",
      fontSize: 1.0, fontWeight: 300, letterSpacing: 0.26, lineHeight: 1.1, opacity: 88, glow: 6, align: "center",
    },
    animation: {
      bgFadeDur: 0.40, stageDelay: 0.05, rectSlideDur: 0.70, rectStagger: 0.12,
      imgInDur: 0.60, letterDur: 0.20, letterStagger: 0.08, lineDelay: 0.12,
      holdDur: 0.47, exitDur: 0.60, exitStyle: "fade", exitReverse: false,
      easing: "easeOutCubic", loop: false, manualDuration: 0,
    },
    layout: getPrismLayoutForKey(aspectKey),
  };
}
