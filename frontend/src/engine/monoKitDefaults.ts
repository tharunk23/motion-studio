import type { MonoKitAspectKey, MonoKitConfig, MonoKitElement } from "../types/scene";

export interface MonoKitThemePreset {
  id: string;
  label: string;
  colors: MonoKitConfig["colors"];
}

export const MONO_KIT_THEME_PRESETS: MonoKitThemePreset[] = [
  {
    id: "editorial_light",
    label: "Editorial Light",
    colors: {
      bg: "#F2F2F0",
      grid: "#C8C8C6",
      text: "#1A1A1A",
      ribbon: "#C4C4C2",
      iconTint: "#B5B5B5",
      accent: "#3A3A38",
    },
  },
  {
    id: "dark_slate",
    label: "Dark Slate",
    colors: {
      bg: "#14161A",
      grid: "#39414E",
      text: "#F2F4F8",
      ribbon: "#2A303C",
      iconTint: "#8D99AE",
      accent: "#94A3B8",
    },
  },
  {
    id: "warm_sand",
    label: "Warm Sand",
    colors: {
      bg: "#EFE9DF",
      grid: "#C6B9A6",
      text: "#2A2118",
      ribbon: "#D4C6B4",
      iconTint: "#A6947E",
      accent: "#6B5642",
    },
  },
  {
    id: "warm_orange",
    label: "Warm Orange",
    colors: {
      bg: "#0B0906",
      grid: "#FF9A3C",
      text: "#FF9A3C",
      ribbon: "#FF9A3C",
      iconTint: "#FF9A3C",
      accent: "#FF9A3C",
    },
  },
  {
    id: "scarlet_cinema",
    label: "Scarlet Cinema",
    colors: {
      bg: "#0F0708",
      grid: "#FF424E",
      text: "#FF424E",
      ribbon: "#FF424E",
      iconTint: "#FF424E",
      accent: "#FF424E",
    },
  },
  {
    id: "doom_green",
    label: "Doom Green",
    colors: {
      bg: "#080E0A",
      grid: "#45D97D",
      text: "#45D97D",
      ribbon: "#45D97D",
      iconTint: "#45D97D",
      accent: "#45D97D",
    },
  },
  {
    id: "crimson_path",
    label: "Crimson Path",
    colors: {
      bg: "#E4E4E2",
      grid: "#C9C9C7",
      text: "#111111",
      ribbon: "#C4C4C2",
      iconTint: "#900102",
      accent: "#900102",
    },
  },
];

export const MONO_KIT_FONTS = [
  "Montserrat",
  "Inter",
  "Oswald",
  "Playfair Display",
  "Bebas Neue",
  "Archivo Black",
  "Anton",
  "JetBrains Mono",
];

export function detectMonoKitAspectKey(w: number, h: number): MonoKitAspectKey {
  const r = w / Math.max(1, h);
  if (r < 0.68) return "9:16";
  if (r < 0.90) return "4:5";
  if (r < 1.25) return "1:1";
  return "16:9";
}

export function getBulletLines(items?: string): string[] {
  return (items || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function generatePathStopPoints(
  count: number,
  layoutMode: string,
  aspectKey: MonoKitAspectKey
): Array<[number, number]> {
  const n = Math.max(1, Math.min(8, Math.round(count)));
  if (n === 1) return [[0.5, 0.5]];
  const isVert = aspectKey === "9:16" || aspectKey === "4:5";
  const span = (i: number, a: number, b: number) => Number((a + ((b - a) * i) / (n - 1)).toFixed(3));
  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    switch (layoutMode) {
      case "verticalSnake":
        out.push([i % 2 === 0 ? 0.24 : 0.76, span(i, 0.12, 0.88)]);
        break;
      case "horizontalLine":
        out.push([span(i, 0.10, 0.90), 0.50]);
        break;
      case "verticalLine":
        out.push([0.26, span(i, 0.12, 0.88)]);
        break;
      case "arc":
        if (isVert) {
          const y = span(i, 0.14, 0.86);
          const x = Number((0.24 + Math.sin((i / (n - 1)) * Math.PI) * 0.48).toFixed(3));
          out.push([x, y]);
        } else {
          const x = span(i, 0.10, 0.90);
          const y = Number((0.68 - Math.sin((i / (n - 1)) * Math.PI) * 0.40).toFixed(3));
          out.push([x, y]);
        }
        break;
      case "zigzag":
        if (isVert) out.push([i % 2 === 0 ? 0.20 : 0.80, span(i, 0.12, 0.88)]);
        else out.push([span(i, 0.10, 0.90), i % 2 === 0 ? 0.72 : 0.26]);
        break;
      case "horizontalSnake":
      default:
        out.push([span(i, 0.12, 0.88), i % 2 === 0 ? 0.30 : 0.68]);
        break;
    }
  }
  return out;
}

const DEFAULT_STOP_COPY: Array<[string, string]> = [
  ["The first time someone sees your brand they forget it.", "Your brand flickers past. No hook. No hold. It lands in a place the brain doesn't file."],
  ["The second time they notice.", "Something familiar. They can't name it yet but the pattern starts forming in the dark."],
  ["The third time they think they discovered you themselves.", "They didn't find you. You built a path they walked into."],
  ["The fourth time they take action.", "Trust is already built. Every earlier moment made this step feel effortless."],
  ["Step five deepens the connection.", "Consistency turns casual interest into a habit they return to."],
  ["Step six builds advocacy.", "People start quoting your idea in rooms you have never entered."],
  ["Step seven compounds momentum.", "Small impressions stack silently until the breakthrough looks sudden."],
  ["The final stop closes the loop.", "Every stop along the path led directly to this outcome."],
];

export function applyPathStopLayout(
  cfg: MonoKitConfig,
  count: number,
  layoutMode: string
): MonoKitConfig {
  const n = Math.max(1, Math.min(8, Math.round(count)));
  const pts = generatePathStopPoints(n, layoutMode, cfg.aspectKey);
  const isVert = cfg.aspectKey === "9:16" || cfg.aspectKey === "4:5";
  const next: MonoKitConfig = JSON.parse(JSON.stringify(cfg));
  if (!next.stops) next.stops = { count: n, textGroups: n, assignments: {} };
  next.stops.count = n;
  next.stops.textGroups = n;

  // Ensure path element updated
  const pathEl = next.elements.find((e) => e.kind === "path" && e.path);
  const perStop = n === 1 ? 2.2 : 1.9;
  const travel = Math.min(0.55, perStop * 0.28);
  const introOffset = next.maskBars?.on ? Math.min(0.25, (next.maskBars.dur || 0.3) * 0.5) : 0.1;

  if (pathEl?.path) {
    pathEl.path.layoutMode = layoutMode;
    pathEl.path.points = pts;
    pathEl.layout.layoutMode = layoutMode;
    pathEl.layout.points = pts;
    pathEl.path.segments = pts.slice(0, -1).map((_, i) => ({
      from: i + 1,
      to: i + 2,
      start: Number((introOffset + (i + 1) * perStop - travel).toFixed(2)),
      dur: Number(travel.toFixed(2)),
    }));
  }

  // Ensure dot1..dot{n} and textGroup1..textGroup{n} exist and position cleanly
  const sampleDot = next.elements.find((e) => e.kind === "dot");
  const sampleText = next.elements.find((e) => e.kind === "text" && e.stopIndex);

  const placeText = (tg: MonoKitElement, pt: [number, number]) => {
    const isHLine = layoutMode === "horizontalLine" || layoutMode === "arc" || layoutMode === "zigzag";
    const isV = isVert || layoutMode === "verticalSnake" || layoutMode === "verticalLine";
    if (n === 1) {
      tg.layout.x = 0.5;
      tg.layout.y = 0.72;
      tg.layout.w = isV ? 0.68 : 0.34;
    } else if (isHLine && !isV) {
      tg.layout.x = Math.min(0.82, Math.max(0.06, pt[0] - 0.08));
      tg.layout.y = pt[1] > 0.52 ? pt[1] - 0.22 : pt[1] + 0.22;
      tg.layout.w = Math.max(0.13, Math.min(0.22, 0.78 / n));
    } else if (isV) {
      tg.layout.x = pt[0] < 0.5 ? Math.min(0.46, pt[0] + 0.14) : Math.max(0.08, pt[0] - 0.50);
      tg.layout.y = pt[1];
      tg.layout.w = 0.42;
    } else {
      tg.layout.x = pt[0] < 0.68 ? pt[0] + 0.065 : Math.max(0.06, pt[0] - 0.24);
      tg.layout.y = pt[1];
      tg.layout.w = Math.max(0.14, Math.min(0.20, 0.76 / Math.max(3, n)));
    }
  };

  for (let i = 1; i <= Math.max(8, n); i++) {
    let dotEl = next.elements.find((e) => e.id === `dot${i}`);
    if (!dotEl && i <= n) {
      dotEl = {
        id: `dot${i}`,
        label: `Dot ${i}`,
        kind: "dot",
        stopIndex: i,
        visible: true,
        selectable: true,
        zIndex: 2,
        layout: { x: 0.5, y: 0.5, w: sampleDot?.layout.w ?? (isVert ? 0.19 : 0.1125), h: sampleDot?.layout.h ?? (isVert ? 0.108 : 0.2), scale: sampleDot?.layout.scale ?? 1 },
        anim: { delay: 0.1, dur: 0.4, fromOpacity: 0, fromBlur: 0, fromScale: 0, fromOffsetX: 0, fromOffsetY: 0, fromRotate: 0, overshoot: 1.12 },
        dot: {
          colorKey: sampleDot?.dot?.colorKey ?? "accent",
          style: sampleDot?.dot?.style ?? "solid",
          opacity: sampleDot?.dot?.opacity ?? 100,
          shadowOpacity: sampleDot?.dot?.shadowOpacity ?? 28,
          shadowBlur: sampleDot?.dot?.shadowBlur ?? 0.03,
          shadowOffsetX: sampleDot?.dot?.shadowOffsetX ?? 0.008,
          shadowOffsetY: sampleDot?.dot?.shadowOffsetY ?? 0.012,
          label: "",
          imageSlot: null,
        },
      };
      next.elements.push(dotEl);
    }
    if (dotEl) {
      dotEl.visible = i <= n;
      dotEl.stopIndex = i;
      const stopStart = introOffset + (i - 1) * perStop;
      dotEl.anim.delay = Number(stopStart.toFixed(2));
      dotEl.anim.dur = 0.4;
      if (pts[i - 1]) {
        dotEl.layout.x = pts[i - 1][0];
        dotEl.layout.y = pts[i - 1][1];
      }
    }

    let tg = next.elements.find((e) => e.id === `textGroup${i}`);
    if (!tg && i <= n) {
      const [defL1, defL2] = DEFAULT_STOP_COPY[(i - 1) % DEFAULT_STOP_COPY.length];
      tg = {
        id: `textGroup${i}`,
        label: `Text ${i} · Stop ${i}`,
        kind: "text",
        stopIndex: i,
        visible: true,
        selectable: true,
        zIndex: 3,
        layout: { x: 0.25, y: 0.30, w: 0.17, h: 0.20, scale: 1 },
        anim: {
          delay: 0.3, dur: 0.5, fromOpacity: 0, fromBlur: 6, fromScale: 1,
          fromOffsetX: 0, fromOffsetY: 0.02, fromRotate: 0,
          stagger: 0.08, reveal: "word", wordStartOpacity: 30, subDelay: 0.5, subDur: 0.7,
        },
        text: {
          line1: defL1, line2: defL2,
          fontFamily: sampleText?.text?.fontFamily || "Inter",
          line1Size: sampleText?.text?.line1Size ?? 1.0,
          line2Size: sampleText?.text?.line2Size ?? 0.62,
          line1Weight: sampleText?.text?.line1Weight ?? 700,
          line2Weight: sampleText?.text?.line2Weight ?? 400,
          letterSpacing: sampleText?.text?.letterSpacing ?? -0.02,
          lineGap: sampleText?.text?.lineGap ?? 0.35,
          opacity: sampleText?.text?.opacity ?? 100,
          line1Opacity: sampleText?.text?.line1Opacity ?? 100,
          line2Opacity: sampleText?.text?.line2Opacity ?? 60,
          align: sampleText?.text?.align ?? "left",
          colorKey: sampleText?.text?.colorKey ?? "text",
        },
      };
      next.elements.push(tg);
    }
    if (tg) {
      tg.stopIndex = i;
      tg.visible = i <= n;
      next.stops.assignments[tg.id] = i;
      const stopStart = introOffset + (i - 1) * perStop;
      tg.anim.delay = Number((stopStart + 0.2).toFixed(2));
      if (pts[i - 1]) placeText(tg, pts[i - 1]);
    }
  }

  // Rebuild camera keyframes dynamically for all active stops -> final overview zoom-out
  if (next.camera) {
    const cu = next.camera.closeupZoom || 1.65;
    const ov = next.camera.overviewZoom || 1.0;
    const kfs: Array<{ t: number; focus: string; zoom: number }> = [];
    for (let i = 0; i < n; i++) {
      const sStart = introOffset + i * perStop;
      const sHoldEnd = sStart + perStop - travel;
      kfs.push({ t: Number(sStart.toFixed(2)), focus: `stop${i + 1}`, zoom: cu });
      kfs.push({ t: Number(sHoldEnd.toFixed(2)), focus: `stop${i + 1}`, zoom: cu });
    }
    const overviewEnd = introOffset + n * perStop + 0.55;
    kfs.push({ t: Number(overviewEnd.toFixed(2)), focus: "center", zoom: ov });
    next.camera.keyframes = kfs;
  }

  return next;
}

export function applyMonoKitPreset(cfg: MonoKitConfig, key: MonoKitAspectKey): MonoKitConfig {
  const preset = cfg.presets?.[key];
  const next: MonoKitConfig = {
    ...cfg,
    aspectKey: key,
    background: {
      ...cfg.background,
      gridWidth: preset?.gridWidth ?? cfg.background.gridWidth,
      gridHeight: preset?.gridHeight ?? cfg.background.gridHeight,
    },
    elements: cfg.elements.map((el) => {
      const ov = preset?.elements?.[el.id];
      if (!ov) return el;
      const merged = { ...el, layout: { ...el.layout, ...ov } };
      if (merged.kind === "path" && merged.path && ov.points) {
        merged.path = {
          ...merged.path,
          points: ov.points,
          layoutMode: ov.layoutMode || merged.path.layoutMode,
        };
      }
      return merged;
    }),
  };
  return next;
}

export function collectMonoKitUrls(cfg: MonoKitConfig): string[] {
  const out: string[] = [];
  if (cfg.background.bgImgUrl) out.push(cfg.background.bgImgUrl);
  for (const el of cfg.elements) {
    if ((el.kind === "image" || el.kind === "icon") && el.image?.url) {
      out.push(el.image.url);
    }
  }
  return out;
}

export function computeMonoKitTimeline(cfg: MonoKitConfig): {
  inEnd: number;
  holdStart: number;
  holdEnd: number;
  exitStart: number;
  total: number;
} {
  let maxIn = 0.05;
  for (const el of cfg.elements) {
    if (!el.visible) continue;
    if (el.kind === "bullets" && el.bullets) {
      const n = Math.max(1, getBulletLines(el.bullets.items).length);
      const end = Math.max(0, el.anim.delay) + (n - 1) * Math.max(0, el.anim.stagger || 0) + Math.max(0.05, el.anim.dur);
      if (end > maxIn) maxIn = end;
    } else if (el.kind === "text" && el.text && el.anim.reveal === "word") {
      const words = Math.max(1, el.text.line1.trim().split(/\s+/).filter(Boolean).length);
      const mainEnd = Math.max(0, el.anim.delay) + (words - 1) * Math.max(0, el.anim.stagger || 0) + Math.max(0.05, el.anim.dur);
      const subEnd = el.text.line2 ? Math.max(0, el.anim.delay) + (el.anim.subDelay ?? 0.5) + (el.anim.subDur ?? 0.7) : mainEnd;
      const end = Math.max(mainEnd, subEnd);
      if (end > maxIn) maxIn = end;
    } else if (el.kind === "text" && el.text && (el.anim.stagger || 0) > 0 && el.text.line1 && el.text.line2) {
      const end = Math.max(0, el.anim.delay) + Math.max(0, el.anim.stagger || 0) + Math.max(0.05, el.anim.dur);
      if (end > maxIn) maxIn = end;
    } else {
      const end = Math.max(0, el.anim.delay) + Math.max(0.05, el.anim.dur);
      if (end > maxIn) maxIn = end;
    }
  }
  if (cfg.camera?.keyframes?.length) {
    const camLast = Math.max(...cfg.camera.keyframes.map((k) => k.t));
    if (camLast > maxIn) maxIn = camLast;
  }
  const exitDur = cfg.timing.exit.on ? Math.max(0.05, cfg.timing.exit.dur) : 0;
  const autoTotal = maxIn + Math.max(0.2, cfg.timing.holdDur) + exitDur;
  const total =
    cfg.timing.manualDuration && cfg.timing.manualDuration >= 1.2
      ? Math.min(30, cfg.timing.manualDuration)
      : Math.min(30, autoTotal);
  const exitStart = cfg.timing.exit.on ? Math.max(maxIn, total - exitDur) : total;
  return {
    inEnd: Number(maxIn.toFixed(2)),
    holdStart: Number(maxIn.toFixed(2)),
    holdEnd: Number(exitStart.toFixed(2)),
    exitStart: Number(exitStart.toFixed(2)),
    total: Number(total.toFixed(2)),
  };
}

export function resolveKitColor(
  colors: MonoKitConfig["colors"],
  key: keyof MonoKitConfig["colors"] | "none",
  override?: string
): string {
  if (override && override.trim()) return override.trim();
  if (key === "none") return "transparent";
  return colors[key] || colors.text;
}

export function findKitElement(cfg: MonoKitConfig, id: string): MonoKitElement | undefined {
  return cfg.elements.find((e) => e.id === id);
}
