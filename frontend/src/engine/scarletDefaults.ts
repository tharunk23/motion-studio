import type { AspectConfig, ScarletAspectKey, ScarletConfig } from "../types/scene";

export interface ScarletThemePreset {
  id: string;
  label: string;
  colors: ScarletConfig["colors"];
}

export const SCARLET_THEME_PRESETS: ScarletThemePreset[] = [
  { id: "crimson_night", label: "Crimson Night", colors: { main: "#C81020", sub: "#F5F5F7", bg: "#09090B" } },
  { id: "doom_green", label: "Doom Green", colors: { main: "#22C55E", sub: "#F0FDF4", bg: "#070D09" } },
  { id: "ice_blue", label: "Ice Blue", colors: { main: "#38BDF8", sub: "#F0F9FF", bg: "#070C12" } },
  { id: "gold", label: "Gold", colors: { main: "#EAB308", sub: "#FEFCE8", bg: "#0D0B06" } },
];

export const SCARLET_MAIN_FONTS = [
  "Bebas Neue",
  "Oswald",
  "Anton",
  "Archivo Black",
  "Montserrat",
  "Inter",
];

export const SCARLET_SUB_FONTS = [
  "Montserrat",
  "Inter",
  "Oswald",
  "Bebas Neue",
  "JetBrains Mono",
];

export function detectScarletAspectKey(w: number, h: number): ScarletAspectKey {
  const r = w / Math.max(1, h);
  if (r < 0.68) return "9:16";
  if (r < 0.90) return "4:5";
  if (r < 1.25) return "1:1";
  if (r > 2.0) return "21:9";
  return "16:9";
}

export function getScarletLayoutForKey(key: ScarletAspectKey): ScarletConfig["layout"] {
  switch (key) {
    case "9:16":
      return {
        image: { x: 0.50, y: 0.67, w: 0.96, h: 0.66, scale: 1 },
        subHeading: { x: 0.50, y: 0.215, scale: 1 },
        mainHeading: { x: 0.50, y: 0.305, scale: 1 },
      };
    case "16:9":
      return {
        image: { x: 0.50, y: 0.69, w: 0.56, h: 0.68, scale: 1 },
        subHeading: { x: 0.50, y: 0.195, scale: 1 },
        mainHeading: { x: 0.50, y: 0.315, scale: 1 },
      };
    case "4:5":
      return {
        image: { x: 0.50, y: 0.68, w: 0.84, h: 0.66, scale: 1 },
        subHeading: { x: 0.50, y: 0.21, scale: 1 },
        mainHeading: { x: 0.50, y: 0.315, scale: 1 },
      };
    case "1:1":
      return {
        image: { x: 0.50, y: 0.69, w: 0.72, h: 0.66, scale: 1 },
        subHeading: { x: 0.50, y: 0.20, scale: 1 },
        mainHeading: { x: 0.50, y: 0.315, scale: 1 },
      };
    case "21:9":
      return {
        image: { x: 0.50, y: 0.70, w: 0.42, h: 0.70, scale: 1 },
        subHeading: { x: 0.50, y: 0.195, scale: 1 },
        mainHeading: { x: 0.50, y: 0.315, scale: 1 },
      };
  }
}

export function getScarletAspectDimensions(key: ScarletAspectKey): AspectConfig {
  switch (key) {
    case "9:16": return { label: "9:16 Vertical", width: 1080, height: 1920 };
    case "16:9": return { label: "16:9 YouTube", width: 1920, height: 1080 };
    case "1:1": return { label: "1:1 Square", width: 1080, height: 1080 };
    case "4:5": return { label: "4:5 Portrait", width: 1080, height: 1350 };
    case "21:9": return { label: "21:9 Ultrawide", width: 2560, height: 1080 };
  }
}

export function computeScarletTimeline(cfg: ScarletConfig): {
  s1Start: number; s1End: number;
  subStart: number; subEnd: number;
  mainStart: number; mainEnd: number;
  maskStart: number; maskEnd: number;
  holdStart: number; holdEnd: number;
  exitStart: number; total: number;
} {
  const a = cfg.animation;
  const wordCount = Math.max(1, (cfg.subHeading.text || "").trim().split(/\s+/).filter(Boolean).length);
  const letterCount = Math.max(1, (cfg.mainHeading.text || "").replace(/\s+/g, "").length);

  const s1Start = 0;
  const s1End = Math.max(0.05, a.bgFadeDur);
  const subStart = s1End + Math.max(0, a.stageDelay);
  const subEnd = subStart + Math.max(0.05, a.subWordDur) + (wordCount - 1) * Math.max(0, a.subStagger);
  const mainStart = subEnd + Math.max(0, a.stageDelay);
  const mainEnd = mainStart + Math.max(0.05, a.mainLetterDur) + (letterCount - 1) * Math.max(0, a.mainStagger);
  const maskStart = mainEnd + 0.05;
  const maskEnd = cfg.mask.on ? maskStart + Math.max(0.05, a.maskInDur) : mainEnd;
  const holdStart = maskEnd;
  const autoTotal = holdStart + Math.max(0.2, a.holdDur) + Math.max(0.05, a.exitDur);
  const total = a.manualDuration && a.manualDuration >= 1.5 ? Math.min(15, a.manualDuration) : Math.min(15, autoTotal);
  const exitStart = Math.max(holdStart, total - Math.max(0.05, a.exitDur));

  return {
    s1Start: Number(s1Start.toFixed(3)),
    s1End: Number(s1End.toFixed(3)),
    subStart: Number(subStart.toFixed(3)),
    subEnd: Number(subEnd.toFixed(3)),
    mainStart: Number(mainStart.toFixed(3)),
    mainEnd: Number(mainEnd.toFixed(3)),
    maskStart: Number(maskStart.toFixed(3)),
    maskEnd: Number(maskEnd.toFixed(3)),
    holdStart: Number(holdStart.toFixed(3)),
    holdEnd: Number(exitStart.toFixed(3)),
    exitStart: Number(exitStart.toFixed(3)),
    total: Number(total.toFixed(2)),
  };
}

export function createDefaultScarletConfig(aspectKey: ScarletAspectKey = "9:16"): ScarletConfig {
  return {
    aspectKey,
    lockAspect: false,
    colors: { main: "#C81020", sub: "#F5F5F7", bg: "#09090B" },
    background: {
      glowOpacity: 18,
      gradAngle: 180,
      gradPosX: 50,
      gradPosY: 36,
      gradSpread: 78,
      vertLinesOpacity: 16,
      grainOpacity: 14,
    },
    image: {
      url: "/media/uploads/cinema_ph_subj_b.png",
      cropZoom: 1.0,
      panX: 0,
      panY: 0,
      shadow: 55,
      brightness: 0.92,
      contrast: 1.16,
      vignette: 32,
      driftOn: true,
      zoomAmount: 8,
      driftAmount: 3.5,
    },
    subHeading: {
      text: "HEARING IT",
      fontFamily: "Montserrat",
      fontSize: 1.0,
      fontWeight: 300,
      letterSpacing: 0.24,
      lineHeight: 1.1,
      opacity: 96,
      glow: 8,
      align: "center",
    },
    mainHeading: {
      text: "EVERYWHERE",
      fontFamily: "Bebas Neue",
      fontSize: 1.0,
      fontWeight: 700,
      letterSpacing: 0.02,
      lineHeight: 0.92,
      opacity: 100,
      glow: 12,
      align: "center",
      behindSubject: true,
    },
    mask: {
      on: true,
      heightPct: 12,
    },
    animation: {
      bgFadeDur: 0.60,
      stageDelay: 0.12,
      subWordDur: 0.38,
      subStagger: 0.15,
      mainLetterDur: 0.32,
      mainStagger: 0.045,
      maskInDur: 0.40,
      holdDur: 0.85,
      exitDur: 0.60,
      slideDist: 1.08,
      exitReverse: false,
      easing: "easeOutCubic",
      loop: false,
      manualDuration: 0,
    },
    layout: getScarletLayoutForKey(aspectKey),
  };
}
