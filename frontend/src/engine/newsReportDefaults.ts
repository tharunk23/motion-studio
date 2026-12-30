import type {
  AspectConfig,
  NewsReportAspectKey,
  NewsReportConfig,
  NewsReportStrokeStage,
} from "../types/scene";

export interface NewsReportThemePreset {
  id: string;
  label: string;
  colors: NewsReportConfig["colors"];
}

export const NEWS_REPORT_THEME_PRESETS: NewsReportThemePreset[] = [
  { id: "red_news", label: "Red News", colors: { paper: "#EBE3D2", accent: "#D62828", ink: "#161616" } },
  { id: "doom_green", label: "Doom Green", colors: { paper: "#E4ECE5", accent: "#15803D", ink: "#0F1D14" } },
  { id: "blue_press", label: "Blue Press", colors: { paper: "#E5EAF0", accent: "#1D4ED8", ink: "#0F172A" } },
  { id: "yellow_brief", label: "Yellow Brief", colors: { paper: "#F3EFE4", accent: "#EAB308", ink: "#171410" } },
];

export const NEWS_REPORT_HEADING_FONTS = [
  "Archivo Black",
  "Anton",
  "Oswald",
  "Bebas Neue",
  "Montserrat",
  "Inter",
];

export const NEWS_REPORT_BODY_FONTS = [
  "Playfair Display",
  "Montserrat",
  "Inter",
  "JetBrains Mono",
];

export const NEWS_REPORT_STAGE_LABELS: Record<NewsReportStrokeStage, string> = {
  bg: "Paper & Halftone",
  mImg: "m_img Cutout + Pen",
  sImg: "s_img Tint Wipe",
  heading: "Marker Bars & Text",
  annotations: "Hand Annotations",
  blurry: "Blurry Cards & FX",
};

const FILLER_SETS = [
  {
    card1Name: "Desk Dispatch",
    card1Meta: "2m ago · Briefing",
    card1Text: "Fresh filing confirms shift across regional supply hubs.",
    card2Name: "Market Wire",
    card2Meta: "9m ago · Digest",
    card2Text: "Analysts flag policy memo ahead of Friday morning call.",
    miniSub: "Officials review draft findings before release.",
    miniSubHighlight: "draft findings",
    paragraph: "Independent reviewers verified the timeline across three separate briefings early Tuesday. While exact figures remain under final embargo, internal notes suggest coordinated updates will publish in staged bulletins throughout the coming week with live commentary attached.",
    bottomStrip: "LIVE BRIEFING · ARCHIVE FILE 042 · BREAKING REPORT · VERIFIED SOURCE · PAGE A1 · ",
  },
  {
    card1Name: "Field Reporter",
    card1Meta: "4m ago · Update",
    card1Text: "New memo outlines revised schedule for next quarter.",
    card2Name: "Press Bureau",
    card2Meta: "12m ago · Note",
    card2Text: "Committee chairs signal bipartisan alignment on review.",
    miniSub: "Source notes highlight emerging consensus early.",
    miniSubHighlight: "emerging consensus",
    paragraph: "Multiple observers attending the morning session described an unusually candid exchange over long-range forecasts. Draft revisions circulated shortly after noon point to tighter accountability checkpoints and clearer public reporting milestones across every division.",
    bottomStrip: "SPECIAL EDITION · NEWSROOM SUMMARY · EDITION 19 · PUBLIC RECORD · DISPATCH · ",
  },
  {
    card1Name: "Data Desk",
    card1Meta: "1m ago · Alert",
    card1Text: "Updated index tracks fastest quarterly jump since 2021.",
    card2Name: "Editorial Note",
    card2Meta: "7m ago · Thread",
    card2Text: "Context matters: read the footnote beneath chart three.",
    miniSub: "Early indicators diverge across urban corridors.",
    miniSubHighlight: "Early indicators",
    paragraph: "Comparing this quarter against the five-year rolling baseline reveals a distinct break in seasonal momentum. Researchers caution that short-window volatility can amplify headline figures, yet underlying survey responses show steady directional persistence heading into autumn.",
    bottomStrip: "EXPLAINER SERIES · DATA BRIEFING · VERIFIED INDEX · SOURCE CHECK · NOTE 08 · ",
  },
];

export function getRandomFiller(seed?: number) {
  const idx = seed === undefined ? Math.floor(Math.random() * FILLER_SETS.length) : Math.abs(seed) % FILLER_SETS.length;
  return { ...FILLER_SETS[idx] };
}

export function detectNewsReportAspectKey(w: number, h: number): NewsReportAspectKey {
  const r = w / Math.max(1, h);
  if (r < 0.68) return "9:16";
  if (r < 0.90) return "4:5";
  if (r < 1.25) return "1:1";
  if (r > 2.0) return "21:9";
  return "16:9";
}

export function getNewsReportAspectDimensions(key: NewsReportAspectKey): AspectConfig {
  switch (key) {
    case "16:9": return { label: "16:9 YouTube", width: 1920, height: 1080 };
    case "9:16": return { label: "9:16 Vertical", width: 1080, height: 1920 };
    case "1:1": return { label: "1:1 Square", width: 1080, height: 1080 };
    case "4:5": return { label: "4:5 Portrait", width: 1080, height: 1350 };
    case "21:9": return { label: "21:9 Ultrawide", width: 2560, height: 1080 };
  }
}

export function getNewsReportLayoutForKey(key: NewsReportAspectKey): NewsReportConfig["layout"] {
  switch (key) {
    case "16:9":
      return {
        mImg: { x: 0.30, y: 0.63, w: 0.36, h: 0.80, scale: 1 },
        sImg: { x: 0.11, y: 0.56, w: 0.17, h: 0.44, scale: 1 },
        heading: { x: 0.72, y: 0.47, scale: 1 },
        subheading: { x: 0.72, y: 0.71, scale: 1 },
      };
    case "9:16":
      return {
        mImg: { x: 0.54, y: 0.74, w: 0.72, h: 0.52, scale: 1 },
        sImg: { x: 0.18, y: 0.62, w: 0.30, h: 0.24, scale: 1 },
        heading: { x: 0.50, y: 0.24, scale: 1 },
        subheading: { x: 0.50, y: 0.39, scale: 1 },
      };
    case "4:5":
      return {
        mImg: { x: 0.54, y: 0.72, w: 0.62, h: 0.56, scale: 1 },
        sImg: { x: 0.17, y: 0.60, w: 0.26, h: 0.28, scale: 1 },
        heading: { x: 0.50, y: 0.22, scale: 1 },
        subheading: { x: 0.50, y: 0.36, scale: 1 },
      };
    case "1:1":
      return {
        mImg: { x: 0.34, y: 0.71, w: 0.48, h: 0.60, scale: 1 },
        sImg: { x: 0.12, y: 0.60, w: 0.21, h: 0.32, scale: 1 },
        heading: { x: 0.69, y: 0.34, scale: 0.92 },
        subheading: { x: 0.69, y: 0.54, scale: 0.92 },
      };
    case "21:9":
      return {
        mImg: { x: 0.28, y: 0.63, w: 0.26, h: 0.80, scale: 1 },
        sImg: { x: 0.11, y: 0.56, w: 0.13, h: 0.44, scale: 1 },
        heading: { x: 0.68, y: 0.47, scale: 1 },
        subheading: { x: 0.68, y: 0.71, scale: 1 },
      };
  }
}

export interface StageWindowMap {
  windows: Record<NewsReportStrokeStage, { start: number; end: number }>;
  inEnd: number;
  holdEnd: number;
  exitStart: number;
  total: number;
}

/**
 * Computes proportional In stages ordered by cfg.strokeOrder,
 * followed by Hold and Out, always scaling smoothly to cfg.animation.totalDuration.
 */
export function computeNewsReportTimeline(cfg: NewsReportConfig): StageWindowMap {
  const a = cfg.animation;
  const total = Math.max(1.5, Math.min(20, a.totalDuration || 6.0));
  const rawLens: Record<NewsReportStrokeStage, number> = {
    bg: Math.max(0.2, a.fadeDur || 0.8),
    mImg: Math.max(0.25, a.slideDur || 1.0),
    sImg: Math.max(0.2, a.slideDur * 0.72),
    heading: Math.max(0.35, a.fadeDur * 0.95 + a.stagger * 3),
    annotations: Math.max(
      0.25,
      cfg.annotations.filter((x) => x.on).reduce((s, x) => s + Math.max(0.1, x.dur * 0.6), 0.25)
    ),
    blurry: Math.max(0.2, a.fadeDur * 0.75),
  };

  const order = cfg.strokeOrder.length
    ? cfg.strokeOrder
    : (["bg", "mImg", "sImg", "heading", "annotations", "blurry"] as NewsReportStrokeStage[]);
  const gap = Math.max(0, a.stageDelay);
  const rawInSum = order.reduce((s, k) => s + rawLens[k], 0) + Math.max(0, order.length - 1) * gap;
  const wantHold = Math.max(0.3, a.holdAtEnd || 1.0);
  const wantExit = Math.max(0.2, a.exitDur || 0.55);
  const rawGrand = rawInSum + wantHold + wantExit;
  const kScale = total / Math.max(0.5, rawGrand);

  const windows = {} as Record<NewsReportStrokeStage, { start: number; end: number }>;
  let cursor = 0;
  order.forEach((st, idx) => {
    const start = cursor;
    const len = rawLens[st] * kScale;
    const end = start + len;
    windows[st] = { start, end };
    cursor = end + (idx < order.length - 1 ? gap * kScale : 0);
  });

  const inEnd = cursor;
  const exitLen = wantExit * kScale;
  const exitStart = Math.max(inEnd, total - exitLen);
  return { windows, inEnd, holdEnd: exitStart, exitStart, total };
}

export function createDefaultCollageProps(): NonNullable<NewsReportConfig["collage"]> {
  return {
    cadenceFps: 12,
    posJitter: 4,
    rotJitter: 2.2,
    shadowOffset: 10,
    shadowBlur: 14,
    shadowDarkness: 46,
    tapeOn: true,
    tapeCount: 4,
    tapeColor: "#EDE3C6",
    tapeSize: 1.0,
    tapeRot: -18,
    tapeOpacity: 78,
    cutEdge: 42,
    ransomOn: true,
    wiggleAmount: 36,
    wiggleFps: 8,
    peelExit: true,
  };
}

export function createDefaultBreakingProps(): NonNullable<NewsReportConfig["breaking"]> {
  return {
    tickerOn: true,
    tickerSpeed: 185,
    tickerDir: "left",
    tickerSeparator: "  ●  ",
    tickerFontSize: 1.0,
    tickerHeadlines: "DEVELOPING STORY: Officials confirm revised briefing schedule\nMARKETS WATCH: Regional indices steady ahead of policy release\nLIVE DESK: Independent review memo expected later today",
    tickerPauseAtEnd: false,
    liveOn: true,
    liveText: "LIVE",
    livePos: "tl",
    liveBlinkRate: 1.6,
    liveColorKey: "accent",
    timerOn: true,
    timerFormat: "clock",
    timerStartSec: 46530, // 12:55:30
    shakeIntensity: 11,
    shakeDecay: 0.22,
    shakeOnFlash: true,
    shakeOnBars: true,
    flashOpacity: 62,
    flashDur: 0.16,
    whipBlur: 18,
    whipDir: "left",
    beatMarkers: [0.5, 1.4, 2.5, 3.6],
  };
}

export function createDefaultDollyProps(): NonNullable<NewsReportConfig["dolly"]> {
  return {
    parallaxStrength: 68,
    startScale: 0.94,
    endScale: 1.16,
    swayAmp: 18,
    swaySpeed: 0.75,
    orbitOn: true,
    focalPlane: 0.78,
    dofBlur: 11,
    focusPullOn: true,
    bokehOn: true,
    sweepOn: true,
    sweepAngle: -24,
    sweepWidth: 28,
    sweepOpacity: 36,
    shadowLength: 16,
    shadowSoftness: 20,
    tiltAmount: 2.2,
    depths: { bg: 0.05, blurry: 0.25, sImg: 0.50, mImg: 0.74, heading: 0.90, subheading: 0.98 },
  };
}

export function createDefaultInvestigateProps(): NonNullable<NewsReportConfig["investigate"]> {
  return {
    cps: 22,
    cursorStyle: "block",
    cursorBlink: 2.2,
    keyJitter: 1.5,
    redactOn: true,
    redactColor: "#161616",
    redactStyle: "solid",
    redactDir: "right",
    redactStagger: 0.16,
    redactReturnExit: true,
    lensOn: true,
    lensSize: 118,
    lensRimWidth: 9,
    lensRimColor: "#161616",
    lensZoom: 1.32,
    lensGlare: 48,
    lensStartX: 0.18,
    lensStartY: 0.18,
    lensEndX: 0.78,
    lensEndY: 0.80,
    lensSpeed: 1.0,
    stampOn: true,
    stampText: "CLASSIFIED",
    stampRot: -14,
    stampColorKey: "accent",
    stampScale: 1.0,
    stampOpacity: 88,
    stampShake: 9,
    clipsOn: true,
  };
}

export function createDefaultHalftoneProps(): NonNullable<NewsReportConfig["halftone"]> {
  return {
    panelCount: 3,
    panelDir: "alternating",
    panelStagger: 0.12,
    panelGap: 4,
    panelDividers: true,
    dotGridSize: 18,
    dotAngle: 30,
    dotShape: "round",
    revealDir: "diagonal",
    softness: 25,
    misregOn: true,
    misregOffset: 10,
    inkBleed: 38,
    peelOn: true,
    peelCorner: "br",
    peelRadius: 0.35,
    peelBackShade: 62,
  };
}

export function createDefaultNewsReportConfig(aspectKey: NewsReportAspectKey = "16:9"): NewsReportConfig {
  return {
    badge: "Marker",
    collection: "News Report",
    variant: "marker",
    aspectKey,
    lockAspect: false,
    colors: { paper: "#EBE3D2", accent: "#D62828", ink: "#161616" },
    bgFx: {
      paperTexture: 48,
      dotSize: 2.2,
      dotSpacing: 20,
      dotOpacity: 36,
      tornCorners: true,
      tornIntensity: 72,
      inkSplatter: true,
      splatterIntensity: 48,
    },
    bImg: { url: "", on: false, opacity: 24, cropZoom: 1, panX: 0, panY: 0, brightness: 1, contrast: 1 },
    sImg: { url: "", on: true, tintIntensity: 76, outlineWidth: 3, cropZoom: 1, panX: 0, panY: 0, brightness: 1, contrast: 1.1 },
    mImg: { url: "", grayscale: 100, outlineWidth: 11, dropShadow: 38, slowZoom: true, cropZoom: 1, panX: 0, panY: 0, brightness: 1.04, contrast: 1.16 },
    blurryFx: { blurAmount: 4.5, showSocialCards: true, showParagraph: true, showMiniSub: true, showBottomStrip: true, ...getRandomFiller(0) },
    heading: {
      text: "Your Heading Goes Here",
      fontFamily: "Archivo Black",
      fontSize: 1.0,
      fontWeight: 900,
      letterSpacing: -0.02,
      lineHeight: 1.06,
      opacity: 100,
      glow: 0,
      align: "left",
      barPadX: 16,
      barPadY: 8,
      barOffsetRand: 10,
      barRotRand: 1.6,
    },
    subheading: {
      on: true,
      text: "Key evidence reveals a major shift in policy",
      highlightWords: "major shift",
      fontFamily: "Montserrat",
      bodyFont: "Playfair Display",
      fontSize: 1.0,
      fontWeight: 600,
      letterSpacing: 0.0,
      lineHeight: 1.25,
      opacity: 96,
      glow: 0,
      align: "left",
    },
    marker: {
      roughness: 52,
      wobble: 38,
      feather: 18,
      inkTexture: 58,
      opacity: 94,
      overlapDarken: 42,
      penCursorOn: true,
    },
    annotations: [
      { id: "an_circle", on: true, kind: "circle", targetWord: "Heading", colorKey: "ink", strokeWidth: 4, dur: 0.55 },
      { id: "an_under", on: true, kind: "underline", targetWord: "Here", colorKey: "accent", strokeWidth: 5, dur: 0.45 },
      { id: "an_arrow", on: true, kind: "arrow", targetWord: "", colorKey: "ink", strokeWidth: 4, dur: 0.55 },
    ],
    boil: { on: true, fps: 12, amount: 35 },
    strokeOrder: ["bg", "mImg", "sImg", "heading", "annotations", "blurry"],
    animation: {
      fadeDur: 0.80,
      slideDur: 1.00,
      slideDist: 0.28,
      stagger: 0.16,
      stageDelay: 0.08,
      totalDuration: 6.5,
      holdAtEnd: 1.35,
      easing: "easeOutCubic",
      loop: false,
      exitStyle: "fade",
      exitReverse: false,
      exitDur: 0.55,
    },
    extras: {
      maskBarsOn: false,
      maskHeightPct: 10,
      verticalRectsOn: false,
      reflectionOn: false,
      bgLinesOn: false,
      scratchesOn: false,
      glassBoxOn: false,
      dashedRingOn: false,
      imageZoomKfOn: false,
      cameraStopsPathOn: false,
    },
    layout: getNewsReportLayoutForKey(aspectKey),
  };
}
