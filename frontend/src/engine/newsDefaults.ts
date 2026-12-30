import type { AspectConfig, NewsConfig } from "../types/scene";
import { detectPosterAspectKey } from "./posterDefaults";

export interface NewsThemePreset {
  id: string;
  label: string;
  colors: NewsConfig["colors"];
}

export const NEWS_THEME_PRESETS: NewsThemePreset[] = [
  { id: "red_news", label: "Red News", colors: { paper: "#CFCAC0", accent: "#D91E36", ink: "#141416" } },
  { id: "doom_green", label: "Doom Green", colors: { paper: "#CFD6CF", accent: "#16A34A", ink: "#0C140F" } },
  { id: "cobalt_blue", label: "Cobalt Blue", colors: { paper: "#CDD3DC", accent: "#1D5FD6", ink: "#0E141F" } },
  { id: "yellow_press", label: "Yellow Press", colors: { paper: "#E8E3D5", accent: "#EAB308", ink: "#141414" } },
];

export const NEWS_HEADING_FONTS = [
  "Archivo Black",
  "Anton",
  "Oswald",
  "Roboto Slab",
  "Bebas Neue",
  "Inter",
];

export const NEWS_BODY_FONTS = [
  "Playfair Display",
  "Roboto Slab",
  "Inter",
];

const FILLER_NAMES = ["Alex Mercer", "Dana Brooks", "Jordan Hayes", "Samir Patel", "Taylor Quinn", "Casey Lin"];
const FILLER_METAS = ["Public Brief · 2h ago", "Desk Update · Follow", "Field Note · 5h ago", "Bulletin · Verified"];
const FILLER_LINES = [
  "Analysts note a major shift in policy timelines across the upcoming quarter.",
  "Officials released updated figures ahead of the scheduled committee review.",
  "Early findings point to measurable changes in regional planning strategies.",
  "Reviewers flagged three key milestones expected before the end of the cycle.",
  "Briefing notes outline the revised assumptions behind the latest summary.",
];
const FILLER_PARAS = [
  "MOST REPORTS indicate that shifting conditions continue to reshape planning across multiple sectors this season. Independent reviewers highlighted several measurable trends that may define the next twelve months of public discussion and economic coordination.",
  "NEW ESTIMATES published this morning suggest a steady transition away from earlier forecasts. Observers tracking quarterly metrics emphasize that long-term outcomes depend heavily on coordination across teams and timely follow-through.",
  "FIELD SUMMARIES released over the weekend compare baseline projections against current indicators. Analysts cautioned against drawing premature conclusions while confirming that the headline gap remains notable across regions.",
];
const FILLER_STRIPS = [
  "BREAKING SUMMARY • INDEPENDENT BRIEFING • VERIFIED REPORT • FULL COVERAGE • UPDATE NOTES •",
  "ANALYSIS DESK • KEY FINDINGS • ARCHIVE EDITION • SPECIAL REPORT • TIMELINE BRIEF •",
  "EXPLAINER SERIES • CONTEXT NOTES • DATA SUMMARY • REVIEW PANEL • HEADLINE TRACKER •",
];

export function shuffleNewsFillerText(prev: NewsConfig["blurryFx"]): NewsConfig["blurryFx"] {
  const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];
  const n1 = pick(FILLER_NAMES);
  let n2 = pick(FILLER_NAMES);
  if (n2 === n1) n2 = FILLER_NAMES[(FILLER_NAMES.indexOf(n1) + 1) % FILLER_NAMES.length];
  return {
    ...prev,
    card1Name: n1,
    card1Meta: pick(FILLER_METAS),
    card1Text: pick(FILLER_LINES),
    card2Name: n2,
    card2Meta: pick(FILLER_METAS),
    card2Text: pick(FILLER_LINES),
    paragraph: pick(FILLER_PARAS),
    bottomStrip: pick(FILLER_STRIPS),
  };
}

/**
 * Balanced percentage layouts (4-6% safe margins, heading never overlaps portrait face area).
 */
export function getNewsLayoutForKey(key: NewsConfig["aspectKey"]): NewsConfig["layout"] {
  switch (key) {
    case "16:9":
      return {
        main: { x: 0.36, y: 0.56, w: 0.54, h: 0.96, scale: 1 },
        secondary: { x: 0.125, y: 0.58, w: 0.28, h: 0.62, scale: 1 },
        heading: { x: 0.77, y: 0.54 },
        subheading: { x: 0.77, y: 0.34 },
      };
    case "9:16":
      return {
        main: { x: 0.54, y: 0.74, w: 0.86, h: 0.58, scale: 1 },
        secondary: { x: 0.19, y: 0.76, w: 0.42, h: 0.36, scale: 1 },
        heading: { x: 0.50, y: 0.25 },
        subheading: { x: 0.50, y: 0.40 },
      };
    case "1:1":
      return {
        main: { x: 0.36, y: 0.68, w: 0.64, h: 0.76, scale: 1 },
        secondary: { x: 0.14, y: 0.70, w: 0.34, h: 0.48, scale: 1 },
        heading: { x: 0.58, y: 0.22 },
        subheading: { x: 0.58, y: 0.37 },
      };
    case "4:5":
      return {
        main: { x: 0.50, y: 0.72, w: 0.78, h: 0.66, scale: 1 },
        secondary: { x: 0.18, y: 0.74, w: 0.38, h: 0.42, scale: 1 },
        heading: { x: 0.50, y: 0.22 },
        subheading: { x: 0.50, y: 0.37 },
      };
    case "21:9":
      return {
        main: { x: 0.33, y: 0.56, w: 0.42, h: 0.96, scale: 1 },
        secondary: { x: 0.12, y: 0.59, w: 0.22, h: 0.64, scale: 1 },
        heading: { x: 0.74, y: 0.53 },
        subheading: { x: 0.74, y: 0.33 },
      };
  }
}

export function createDefaultNewsConfig(aspect?: AspectConfig): NewsConfig {
  const key = aspect ? detectPosterAspectKey(aspect.width, aspect.height) : "16:9";
  return {
    aspectKey: key,
    colors: { paper: "#CFCAC0", accent: "#D91E36", ink: "#141416" },
    bgFx: {
      paperTexture: 45,
      dotSize: 2.4,
      dotSpacing: 18,
      dotOpacity: 22,
      tornCorners: true,
      tornIntensity: 78,
      inkSplatter: true,
      splatterIntensity: 65,
    },
    blurryFx: {
      blurAmount: 4.2,
      showSocialCards: true,
      showParagraph: true,
      showMiniSub: true,
      showBottomStrip: true,
      card1Name: "Alex Mercer",
      card1Meta: "Public Brief · 2h ago",
      card1Text: "Analysts note a major shift in policy timelines across the upcoming quarter.",
      card2Name: "Dana Brooks",
      card2Meta: "Desk Update · Follow",
      card2Text: "Officials released updated figures ahead of the scheduled committee review.",
      miniSub: "Key updates outline the revised timeline for observers.",
      miniSubHighlight: "revised timeline",
      paragraph: "MOST REPORTS indicate that shifting conditions continue to reshape planning across multiple sectors this season. Independent reviewers highlighted several measurable trends that may define the next twelve months of public discussion and economic coordination.",
      bottomStrip: "BREAKING SUMMARY • INDEPENDENT BRIEFING • VERIFIED REPORT • FULL COVERAGE • UPDATE NOTES •",
    },
    images: {
      main: "/media/uploads/news_ph_main.png",
      secondary: "/media/uploads/news_ph_secondary.png",
    },
    mainImage: {
      contrast: 1.32,
      brightness: 1.04,
      outlineWidth: 10,
      dropShadow: 36,
      kenBurns: true,
      cropZoom: 1.0,
      panX: 0,
      panY: 0,
    },
    secondaryImage: {
      tintIntensity: 90,
      outlineColorMode: "white",
      outlineWidth: 3,
      cropZoom: 1.0,
      panX: 0,
      panY: 0,
    },
    text: {
      heading: "Your Heading Goes Here",
      headingFont: "Archivo Black",
      bodyFont: "Playfair Display",
      headingSize: 1.0,
      letterSpacing: -0.02,
      barPadX: 18,
      barPadY: 8,
      barOffsetRand: 10,
      barRotRand: 1.4,
      subheading: "Short context line with key words highlighted",
      subheadingHighlight: "key words",
      subheadingSize: 1.0,
      showSubheading: true,
    },
    animation: {
      fadeDur: 0.7,
      slideDur: 0.85,
      slideDist: 0.36,
      stagger: 0.14,
      stageDelay: 0.2,
      totalDuration: 6.0,
      holdAtEnd: 2.0,
      easing: "easeOutCubic",
      exitReverse: false,
      loop: false,
    },
    layout: getNewsLayoutForKey(key),
  };
}
