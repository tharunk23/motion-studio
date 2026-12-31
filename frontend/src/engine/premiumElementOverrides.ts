import type {
  CinemaConfig,
  Keyframe,
  MonoKitConfig,
  NewsConfig,
  NewsReportConfig,
  PosterConfig,
  PrismConfig,
  ScarletConfig,
  Segment,
} from "../types/scene";
import { evaluateEasing } from "./easing";

export interface ExpandableTrackItem {
  key: string;
  label: string;
  kind: "image" | "video" | "text" | "shape" | "other";
  isPremium: boolean;
  start: number; // normalized 0..1 within segment
  end: number;   // normalized 0..1 within segment
  visible: boolean;
  locked: boolean;
  keyframes: Record<string, Keyframe[]>;
  color: string;
}

export interface PremiumElementDelta {
  dx: number;
  dy: number;
  scaleMul: number;
  rotDeg: number;
  opacityMul: number;
}

const IDENTITY_DELTA: PremiumElementDelta = {
  dx: 0,
  dy: 0,
  scaleMul: 1,
  rotDeg: 0,
  opacityMul: 1,
};

export function hasPremiumStageConfig(seg: Segment | undefined | null): boolean {
  if (!seg) return false;
  return Boolean(
    seg.posterConfig ||
    seg.newsConfig ||
    seg.cinemaConfig ||
    seg.scarletConfig ||
    seg.prismConfig ||
    seg.newsReportConfig ||
    seg.monoKitConfig
  );
}

/** True only for a premium template's internal locked full-screen background rectangle. */
export function isInternalPremiumBackdrop(seg: Segment, layer: Segment["layers"][number]): boolean {
  if (!hasPremiumStageConfig(seg)) return false;
  return (
    layer.type === "shape" &&
    Boolean(layer.locked) &&
    layer.zIndex === 0 &&
    (layer.shape?.width ?? 0) >= 0.95 &&
    (layer.shape?.height ?? 0) >= 0.95
  );
}

export function getElementTiming(seg: Segment, elKey: string): { start: number; end: number } {
  const ov = seg.premiumTimingOverrides?.[elKey];
  if (ov && Number.isFinite(ov.start) && Number.isFinite(ov.end)) {
    const start = Math.max(0, Math.min(0.98, ov.start));
    const end = Math.max(start + 0.02, Math.min(1, ov.end));
    return { start, end };
  }
  if (seg.monoKitConfig) {
    const el = seg.monoKitConfig.elements.find((e) => e.id === elKey);
    const segDur = Math.max(0.05, seg.end - seg.start);
    if (el?.anim) {
      const start = Math.max(0, Math.min(0.92, (el.anim.delay || 0) / segDur));
      return { start: Number(start.toFixed(3)), end: 1 };
    }
  }
  return { start: 0, end: 1 };
}

export function isPremiumElementVisible(seg: Segment, elKey: string): boolean {
  if (seg.premiumHiddenElements?.[elKey]) return false;
  if (seg.monoKitConfig) {
    const el = seg.monoKitConfig.elements.find((e) => e.id === elKey);
    if (el) return el.visible !== false;
  }
  return true;
}

export function evalKeyframeTrack(list: Keyframe[] | undefined, t: number, fallback: number): number {
  if (!list || list.length === 0) return fallback;
  if (list.length === 1) return list[0].value;
  const sorted = [...list].sort((a, b) => a.t - b.t);
  if (t <= sorted[0].t) return sorted[0].value;
  if (t >= sorted[sorted.length - 1].t) return sorted[sorted.length - 1].value;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (t >= a.t && t <= b.t) {
      const span = Math.max(1e-5, b.t - a.t);
      const u = evaluateEasing(b.easing || a.easing || "easeInOut", (t - a.t) / span);
      return a.value + (b.value - a.value) * u;
    }
  }
  return fallback;
}

export function evalPremiumDelta(seg: Segment, elKey: string, localT: number): PremiumElementDelta {
  const elMap = seg.premiumKeyframes?.[elKey];
  if (!elMap) return IDENTITY_DELTA;
  const dx = evalKeyframeTrack(elMap.x, localT, 0);
  const dy = evalKeyframeTrack(elMap.y, localT, 0);
  const scaleMul = Math.max(0.05, evalKeyframeTrack(elMap.scale, localT, 1));
  const rotDeg = evalKeyframeTrack(elMap.rotation, localT, 0);
  const opacityMul = Math.max(0, Math.min(1, evalKeyframeTrack(elMap.opacity, localT, 1)));
  return { dx, dy, scaleMul, rotDeg, opacityMul };
}

/** Smoothly gates element visibility inside its trimmed [start, end] clip window without breaking animation. */
export function evalTimingWindowAlpha(
  seg: Segment,
  elKey: string,
  localT: number,
  segDur: number
): number {
  if (seg.premiumHiddenElements?.[elKey]) return 0;
  const { start, end } = getElementTiming(seg, elKey);
  if (localT < start - 0.0005 || localT > end + 0.0005) return 0;
  const fadeFrac = Math.min(0.12, Math.max(0.02, 0.22 / Math.max(0.5, segDur)));
  let a = 1;
  if (start > 0.002 && localT < start + fadeFrac) {
    a *= Math.max(0, (localT - start) / fadeFrac);
  }
  if (end < 0.998 && localT > end - fadeFrac) {
    a *= Math.max(0, (end - localT) / fadeFrac);
  }
  return a;
}

function hasAnyOverrides(seg: Segment): boolean {
  return Boolean(
    (seg.premiumHiddenElements && Object.keys(seg.premiumHiddenElements).length > 0) ||
    (seg.premiumTimingOverrides && Object.keys(seg.premiumTimingOverrides).length > 0) ||
    (seg.premiumKeyframes && Object.keys(seg.premiumKeyframes).length > 0)
  );
}

/** Returns ALL editable tracks inside a segment (both premium elements AND standard/overlay layers). */
export function listExpandableTracks(seg: Segment): ExpandableTrackItem[] {
  const items: ExpandableTrackItem[] = [];
  const pk = seg.premiumKeyframes || {};

  if (seg.posterConfig) {
    const defs: Array<[string, string, ExpandableTrackItem["kind"], string]> = [
      ["main", "m_img · Main Portrait", "image", "#38bdf8"],
      ["rectLeft", "s_img · Left Frame", "image", "#22c55e"],
      ["rectRightTop", "s_img · Top-Right Frame", "image", "#22c55e"],
      ["rectRightBottom", "s_img · Bottom-Right", "image", "#22c55e"],
      ["heading", "Heading", "text", "#f59e0b"],
      ["subheading", "Subheading", "text", "#fbbf24"],
      ["quote", "Quote", "text", "#eab308"],
    ];
    for (const [key, label, kind, color] of defs) {
      const t = getElementTiming(seg, key);
      items.push({
        key, label, kind, isPremium: true,
        start: t.start, end: t.end,
        visible: isPremiumElementVisible(seg, key),
        locked: false, keyframes: pk[key] || {}, color,
      });
    }
  } else if (seg.newsReportConfig) {
    const defs: Array<[string, string, ExpandableTrackItem["kind"], string]> = [
      ["mImg", "m_img · Main Cutout", "image", "#38bdf8"],
      ["sImg", "s_img · Secondary", "image", "#22c55e"],
      ["bImg", "b_img · Background", "image", "#a78bfa"],
      ["heading", "Heading Bars", "text", "#f59e0b"],
      ["subheading", "Subheading", "text", "#fbbf24"],
    ];
    for (const [key, label, kind, color] of defs) {
      const t = getElementTiming(seg, key);
      items.push({
        key, label, kind, isPremium: true,
        start: t.start, end: t.end,
        visible: isPremiumElementVisible(seg, key),
        locked: false, keyframes: pk[key] || {}, color,
      });
    }
  } else if (seg.newsConfig) {
    const defs: Array<[string, string, ExpandableTrackItem["kind"], string]> = [
      ["main", "m_img · Main Cutout", "image", "#38bdf8"],
      ["secondary", "s_img · Secondary", "image", "#22c55e"],
      ["heading", "Heading", "text", "#f59e0b"],
      ["subheading", "Subheading", "text", "#fbbf24"],
    ];
    for (const [key, label, kind, color] of defs) {
      const t = getElementTiming(seg, key);
      items.push({
        key, label, kind, isPremium: true,
        start: t.start, end: t.end,
        visible: isPremiumElementVisible(seg, key),
        locked: false, keyframes: pk[key] || {}, color,
      });
    }
  } else if (seg.cinemaConfig) {
    const defs: Array<[string, string, ExpandableTrackItem["kind"], string]> = [
      ["background", "b_img · Background", "image", "#a78bfa"],
      ["subjectA", "m_img · Subject A", "image", "#38bdf8"],
      ["subjectB", "s_img · Subject B", "image", "#22c55e"],
      ["title", "Title Banner", "text", "#f59e0b"],
    ];
    for (const [key, label, kind, color] of defs) {
      const t = getElementTiming(seg, key);
      items.push({
        key, label, kind, isPremium: true,
        start: t.start, end: t.end,
        visible: isPremiumElementVisible(seg, key),
        locked: false, keyframes: pk[key] || {}, color,
      });
    }
  } else if (seg.scarletConfig) {
    const defs: Array<[string, string, ExpandableTrackItem["kind"], string]> = [
      ["image", "m_img · Portrait", "image", "#38bdf8"],
      ["mainHeading", "Main Heading", "text", "#f59e0b"],
      ["subHeading", "Sub Heading", "text", "#fbbf24"],
    ];
    for (const [key, label, kind, color] of defs) {
      const t = getElementTiming(seg, key);
      items.push({
        key, label, kind, isPremium: true,
        start: t.start, end: t.end,
        visible: isPremiumElementVisible(seg, key),
        locked: false, keyframes: pk[key] || {}, color,
      });
    }
  } else if (seg.prismConfig) {
    const defs: Array<[string, string, ExpandableTrackItem["kind"], string]> = [
      ["mImg", "m_img · Main", "image", "#38bdf8"],
      ["sImg", "s_img · Sub", "image", "#22c55e"],
      ["bImg", "b_img · Background", "image", "#a78bfa"],
      ["heading", "Heading", "text", "#f59e0b"],
      ["subHeading", "Subheading", "text", "#fbbf24"],
    ];
    for (const [key, label, kind, color] of defs) {
      const t = getElementTiming(seg, key);
      items.push({
        key, label, kind, isPremium: true,
        start: t.start, end: t.end,
        visible: isPremiumElementVisible(seg, key),
        locked: false, keyframes: pk[key] || {}, color,
      });
    }
  } else if (seg.monoKitConfig) {
    const segDur = Math.max(0.05, seg.end - seg.start);
    for (const el of seg.monoKitConfig.elements) {
      const ov = seg.premiumTimingOverrides?.[el.id];
      const start = ov ? Math.max(0, Math.min(0.98, ov.start)) : Math.max(0, Math.min(0.92, (el.anim?.delay || 0) / segDur));
      const end = ov ? Math.max(start + 0.02, Math.min(1, ov.end)) : 1;
      const kind: ExpandableTrackItem["kind"] =
        el.kind === "image" ? "image" : el.kind === "text" || el.kind === "bullets" ? "text" : "shape";
      const color = kind === "image" ? "#38bdf8" : kind === "text" ? "#f59e0b" : "#94a3b8";
      const builtInKf: Record<string, Keyframe[]> = pk[el.id] || {
        anim: [
          { t: Number(start.toFixed(3)), value: 0, easing: "easeOut" },
          { t: Number(Math.min(1, start + (el.anim?.dur || 0.45) / segDur).toFixed(3)), value: 1, easing: "easeOut" },
        ],
      };
      items.push({
        key: el.id,
        label: el.label || el.id,
        kind,
        isPremium: true,
        start: Number(start.toFixed(3)),
        end: Number(end.toFixed(3)),
        visible: el.visible !== false && !seg.premiumHiddenElements?.[el.id],
        locked: false,
        keyframes: builtInKf,
        color,
      });
    }
  }

  // Always include standard/overlay layers (m_video, added images, text, shapes, groups) excluding internal locked backdrop
  for (const layer of seg.layers || []) {
    if (isInternalPremiumBackdrop(seg, layer)) continue;
    const kind: ExpandableTrackItem["kind"] =
      layer.type === "image" ? "image"
        : layer.type === "video" ? "video"
          : layer.type === "text" ? "text"
            : layer.type === "shape" ? "shape" : "other";
    const color =
      kind === "video" ? "#ec4899"
        : kind === "image" ? "#22c55e"
          : kind === "text" ? "#ffe100"
            : "#60a5fa";
    items.push({
      key: layer.id,
      label: layer.name,
      kind,
      isPremium: false,
      start: layer.start,
      end: layer.end,
      visible: layer.visible !== false,
      locked: Boolean(layer.locked),
      keyframes: layer.keyframes || {},
      color,
    });
  }

  return items;
}

/** Non-mutating override wrapper for PosterConfig (keeps native animation intact when trimming/moving!). */
export function applyPosterOverrides(cfg: PosterConfig, seg: Segment, localT: number, segDur: number): PosterConfig {
  if (!hasAnyOverrides(seg)) return cfg;
  const visibility: NonNullable<PosterConfig["visibility"]> = { ...(cfg.visibility || {}) };
  const layout = { ...cfg.layout };
  const text = { ...cfg.text };
  const keys = [
    "main", "rectLeft", "rectRightTop", "rectRightBottom", "heading", "subheading", "quote",
  ] as const;
  for (const k of keys) {
    const winA = evalTimingWindowAlpha(seg, k, localT, segDur);
    if (winA <= 0.01) {
      visibility[k] = false;
      continue;
    }
    const d = evalPremiumDelta(seg, k, localT);
    const box = layout[k];
    if ("scale" in box) {
      layout[k] = { ...box, x: box.x + d.dx, y: box.y + d.dy, scale: box.scale * d.scaleMul } as never;
    } else {
      layout[k] = { ...box, x: box.x + d.dx, y: box.y + d.dy } as never;
    }
    if (k === "heading" && Math.abs(d.scaleMul - 1) > 0.001) text.headingSize *= d.scaleMul;
    if (k === "subheading" && Math.abs(d.scaleMul - 1) > 0.001) text.subheadingSize *= d.scaleMul;
    if (k === "quote" && Math.abs(d.scaleMul - 1) > 0.001) text.quoteSize *= d.scaleMul;
  }
  return { ...cfg, layout, text, visibility };
}

/** Non-mutating override wrapper for NewsReportConfig. */
export function applyNewsReportOverrides(cfg: NewsReportConfig, seg: Segment, localT: number, segDur: number): NewsReportConfig {
  if (!hasAnyOverrides(seg)) return cfg;
  const layout = { ...cfg.layout };
  const bImg = { ...cfg.bImg };
  const sImg = { ...cfg.sImg };
  const heading = { ...cfg.heading };
  const subheading = { ...cfg.subheading };
  const vis: Record<string, boolean> = { ...(cfg.visibility || {}) };

  const mA = evalTimingWindowAlpha(seg, "mImg", localT, segDur);
  const sA = evalTimingWindowAlpha(seg, "sImg", localT, segDur);
  const bA = evalTimingWindowAlpha(seg, "bImg", localT, segDur);
  const hA = evalTimingWindowAlpha(seg, "heading", localT, segDur);
  const subA = evalTimingWindowAlpha(seg, "subheading", localT, segDur);

  if (mA <= 0.01) vis.mImg = false;
  if (sA <= 0.01) { vis.sImg = false; sImg.on = false; }
  if (bA <= 0.01) { vis.bImg = false; bImg.on = false; } else bImg.opacity = Math.round(bImg.opacity * bA);
  if (hA <= 0.01) vis.heading = false; else heading.opacity = Math.round(heading.opacity * hA);
  if (subA <= 0.01) { vis.subheading = false; subheading.on = false; } else subheading.opacity = Math.round(subheading.opacity * subA);

  for (const k of ["mImg", "sImg", "heading", "subheading"] as const) {
    const d = evalPremiumDelta(seg, k, localT);
    if (d.dx !== 0 || d.dy !== 0 || d.scaleMul !== 1) {
      layout[k] = { ...layout[k], x: layout[k].x + d.dx, y: layout[k].y + d.dy, scale: layout[k].scale * d.scaleMul } as never;
    }
    if (k === "heading") heading.opacity = Math.round(heading.opacity * d.opacityMul);
    if (k === "subheading") subheading.opacity = Math.round(subheading.opacity * d.opacityMul);
  }
  return { ...cfg, layout, bImg, sImg, heading, subheading, visibility: vis };
}

/** Non-mutating override wrapper for NewsConfig. */
export function applyNewsOverrides(cfg: NewsConfig, seg: Segment, localT: number, segDur: number): NewsConfig {
  if (!hasAnyOverrides(seg)) return cfg;
  const visibility: NonNullable<NewsConfig["visibility"]> = { ...(cfg.visibility || {}) };
  const layout = { ...cfg.layout };
  const text = { ...cfg.text };
  for (const k of ["main", "secondary", "heading", "subheading"] as const) {
    if (evalTimingWindowAlpha(seg, k, localT, segDur) <= 0.01) {
      visibility[k] = false;
      continue;
    }
    const d = evalPremiumDelta(seg, k, localT);
    const box = layout[k];
    if ("scale" in box) {
      layout[k] = { ...box, x: box.x + d.dx, y: box.y + d.dy, scale: box.scale * d.scaleMul } as never;
    } else {
      layout[k] = { ...box, x: box.x + d.dx, y: box.y + d.dy } as never;
    }
    if (k === "heading" && Math.abs(d.scaleMul - 1) > 0.001) text.headingSize *= d.scaleMul;
    if (k === "subheading" && Math.abs(d.scaleMul - 1) > 0.001) text.subheadingSize *= d.scaleMul;
  }
  return { ...cfg, layout, text, visibility };
}

/** Non-mutating override wrapper for CinemaConfig. */
export function applyCinemaOverrides(cfg: CinemaConfig, seg: Segment, localT: number, segDur: number): CinemaConfig {
  if (!hasAnyOverrides(seg)) return cfg;
  const visibility: NonNullable<CinemaConfig["visibility"]> = { ...(cfg.visibility || {}) };
  const layout = { ...cfg.layout };
  const text = { ...cfg.text };
  for (const k of ["background", "subjectA", "subjectB", "title"] as const) {
    if (evalTimingWindowAlpha(seg, k, localT, segDur) <= 0.01) {
      (visibility as Record<string, boolean>)[k] = false;
      continue;
    }
    if (k === "background") continue;
    const d = evalPremiumDelta(seg, k, localT);
    const box = layout[k];
    if ("scale" in box) {
      layout[k] = { ...box, x: box.x + d.dx, y: box.y + d.dy, scale: box.scale * d.scaleMul } as never;
    } else {
      layout[k] = { ...box, x: box.x + d.dx, y: box.y + d.dy } as never;
    }
    if (k === "title" && Math.abs(d.scaleMul - 1) > 0.001) text.fontSize *= d.scaleMul;
  }
  return { ...cfg, layout, text, visibility };
}

/** Non-mutating override wrapper for ScarletConfig. */
export function applyScarletOverrides(cfg: ScarletConfig, seg: Segment, localT: number, segDur: number): ScarletConfig {
  if (!hasAnyOverrides(seg)) return cfg;
  const visibility: NonNullable<ScarletConfig["visibility"]> = { ...(cfg.visibility || {}) };
  const layout = { ...cfg.layout };
  const mainHeading = { ...cfg.mainHeading };
  const subHeading = { ...cfg.subHeading };
  for (const k of ["image", "mainHeading", "subHeading"] as const) {
    const a = evalTimingWindowAlpha(seg, k, localT, segDur);
    if (a <= 0.01) { visibility[k] = false; continue; }
    const d = evalPremiumDelta(seg, k, localT);
    layout[k] = { ...layout[k], x: layout[k].x + d.dx, y: layout[k].y + d.dy, scale: layout[k].scale * d.scaleMul } as never;
    if (k === "mainHeading") mainHeading.opacity = Math.round(mainHeading.opacity * a * d.opacityMul);
    if (k === "subHeading") subHeading.opacity = Math.round(subHeading.opacity * a * d.opacityMul);
  }
  return { ...cfg, layout, mainHeading, subHeading, visibility };
}

/** Non-mutating override wrapper for PrismConfig. */
export function applyPrismOverrides(cfg: PrismConfig, seg: Segment, localT: number, segDur: number): PrismConfig {
  if (!hasAnyOverrides(seg)) return cfg;
  const visibility: NonNullable<PrismConfig["visibility"]> = { ...(cfg.visibility || {}) };
  const layout = { ...cfg.layout };
  const bImg = { ...cfg.bImg };
  const sImg = { ...cfg.sImg };
  const heading = { ...cfg.heading };
  const subHeading = { ...cfg.subHeading };

  const bA = evalTimingWindowAlpha(seg, "bImg", localT, segDur);
  const sA = evalTimingWindowAlpha(seg, "sImg", localT, segDur);
  if (bA <= 0.01) { bImg.on = false; visibility.bImg = false; } else bImg.opacity = Math.round(bImg.opacity * bA);
  if (sA <= 0.01) { sImg.on = false; visibility.sImg = false; } else sImg.opacity = Math.round(sImg.opacity * sA);

  for (const k of ["mImg", "heading", "subHeading"] as const) {
    const a = evalTimingWindowAlpha(seg, k, localT, segDur);
    if (a <= 0.01) { visibility[k] = false; continue; }
    const d = evalPremiumDelta(seg, k, localT);
    layout[k] = { ...layout[k], x: layout[k].x + d.dx, y: layout[k].y + d.dy, scale: layout[k].scale * d.scaleMul } as never;
    if (k === "heading") heading.opacity = Math.round(heading.opacity * a * d.opacityMul);
    if (k === "subHeading") subHeading.opacity = Math.round(subHeading.opacity * a * d.opacityMul);
  }
  return { ...cfg, layout, bImg, sImg, heading, subHeading, visibility };
}

/** Non-mutating override wrapper for MonoKitConfig (Path Stops & Mono templates!). */
export function applyMonoKitOverrides(cfg: MonoKitConfig, seg: Segment, localT: number, segDur: number): MonoKitConfig {
  if (!hasAnyOverrides(seg)) return cfg;
  const elements = cfg.elements.map((el) => {
    const a = evalTimingWindowAlpha(seg, el.id, localT, segDur);
    if (a <= 0.01) return { ...el, visible: false };
    const d = evalPremiumDelta(seg, el.id, localT);
    if (d.dx === 0 && d.dy === 0 && d.scaleMul === 1 && a >= 0.995) return el;
    const nextLayout = {
      ...el.layout,
      x: el.layout.x + d.dx,
      y: el.layout.y + d.dy,
      scale: el.layout.scale * d.scaleMul,
    };
    const nextText = el.text ? { ...el.text, opacity: Math.round((el.text.opacity ?? 100) * a * d.opacityMul) } : el.text;
    const nextImage = el.image ? { ...el.image, opacity: Math.round((el.image.opacity ?? 100) * a * d.opacityMul) } : el.image;
    return { ...el, layout: nextLayout, text: nextText, image: nextImage };
  });
  return { ...cfg, elements };
}
