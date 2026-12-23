import type { AspectConfig, Keyframe, Layer, Segment, Transform } from "../types/scene";

// All starter templates are authored against a 9:16 vertical design frame.
// On any target aspect ratio (9:16, 4:5, 1:1, 4:3, 16:9, 21:9, or custom WxH),
// we embed the largest proportional 9:16 safe frame inside (W, H) for content
// alignment & typography scaling while full-bleed backdrops/ribbons span W x H.
export const REF_ASPECT = 9 / 16;

export interface ResponsiveMetrics {
  canvasW: number;
  canvasH: number;
  unitW: number;
  unitH: number;
  originX: number;
  originY: number;
}

export function getResponsiveMetrics(canvasW: number, canvasH: number): ResponsiveMetrics {
  const safeW = Math.max(1, canvasW);
  const safeH = Math.max(1, canvasH);
  const unitW = Math.min(safeW, safeH * REF_ASPECT);
  const unitH = Math.min(safeH, safeW / REF_ASPECT);
  return {
    canvasW: safeW,
    canvasH: safeH,
    unitW,
    unitH,
    originX: (safeW - unitW) / 2,
    originY: (safeH - unitH) / 2,
  };
}

export function isFullBleedBackdrop(layer: Layer, rotationDeg: number): boolean {
  if (layer.type === "shape" && layer.shape) {
    const s = layer.shape;
    return s.kind === "rect" && s.width >= 0.98 && s.height >= 0.98 && Math.abs(rotationDeg) < 1;
  }
  if (layer.type === "image" && layer.image) {
    const im = layer.image;
    return im.fit === "cover" && im.width >= 0.98 && im.height >= 0.98 && Math.abs(rotationDeg) < 1;
  }
  if (layer.type === "video" && layer.video) {
    const v = layer.video;
    return Boolean(v.isBackground) || (v.fit === "cover" && v.width >= 0.98 && v.height >= 0.98 && Math.abs(rotationDeg) < 1);
  }
  return false;
}

export function isFullWidthSpan(layer: Layer): boolean {
  if (layer.type !== "shape" || !layer.shape) return false;
  const s = layer.shape;
  return (s.kind === "line" && s.width >= 1.0) || (s.kind === "rect" && s.width >= 1.5 && s.height < 0.9);
}

export function isFullHeightColumn(layer: Layer): boolean {
  if (layer.type !== "shape" || !layer.shape) return false;
  const s = layer.shape;
  return s.kind === "rect" && s.height >= 0.98 && s.width < 0.98;
}

export function mapLayerPosPx(
  layer: Layer,
  evalT: Transform,
  metrics: ResponsiveMetrics,
  inCompound: boolean
): { x: number; y: number } {
  if (inCompound) {
    return {
      x: evalT.x * metrics.unitW,
      y: evalT.y * metrics.unitH,
    };
  }
  if (isFullBleedBackdrop(layer, evalT.rotation)) {
    return {
      x: evalT.x * metrics.canvasW,
      y: evalT.y * metrics.canvasH,
    };
  }
  if (layer.type === "shape" && layer.shape?.kind === "rect" && layer.shape.width >= 0.48 && layer.shape.height >= 0.98 && evalT.x < 0.35) {
    // Split-screen side panel hugs left canvas edge on wide ratios
    return {
      x: evalT.x * metrics.canvasW,
      y: evalT.y * metrics.canvasH,
    };
  }
  return {
    x: metrics.originX + evalT.x * metrics.unitW,
    y: metrics.originY + evalT.y * metrics.unitH,
  };
}

export function computeShapeSizePx(
  layer: Layer,
  rotationDeg: number,
  metrics: ResponsiveMetrics
): { w: number; h: number } {
  const s = layer.shape!;
  if (isFullBleedBackdrop(layer, rotationDeg)) {
    return { w: s.width * metrics.canvasW, h: s.height * metrics.canvasH };
  }
  if (isFullWidthSpan(layer)) {
    const spanBase = Math.max(metrics.canvasW, Math.hypot(metrics.canvasW, metrics.canvasH) * 0.72);
    return { w: s.width * spanBase, h: s.height * metrics.unitW };
  }
  if (isFullHeightColumn(layer)) {
    const isHairline = s.width <= 0.02;
    const isSplitPanel = s.width >= 0.48 && s.width < 0.56;
    const w = isSplitPanel ? s.width * metrics.canvasW : s.width * metrics.unitW;
    const h = isHairline ? s.height * metrics.canvasH : s.height * metrics.canvasH;
    return { w, h };
  }
  if (s.kind === "rect" && s.height > 0.9) {
    return { w: s.width * metrics.unitW, h: s.height * metrics.unitH };
  }
  return { w: s.width * metrics.unitW, h: s.height * metrics.unitW };
}

export function computeImageSizePx(
  layer: Layer,
  metrics: ResponsiveMetrics
): { w: number; h: number } {
  const im = layer.image!;
  if (im.fit === "cover" && im.width >= 0.98 && im.height >= 0.98 && Math.abs(layer.transform.rotation) < 1) {
    return {
      w: im.width * metrics.canvasW,
      h: im.height * metrics.canvasH,
    };
  }
  return {
    w: im.width * metrics.unitW,
    h: im.height * metrics.unitH,
  };
}

export function computeVideoSizePx(
  layer: Layer,
  metrics: ResponsiveMetrics
): { w: number; h: number } {
  const v = layer.video!;
  if (v.isBackground || (v.fit === "cover" && v.width >= 0.98 && v.height >= 0.98 && Math.abs(layer.transform.rotation) < 1)) {
    return {
      w: Math.max(1, v.width) * metrics.canvasW,
      h: Math.max(1, v.height) * metrics.canvasH,
    };
  }
  return {
    w: v.width * metrics.unitW,
    h: v.height * metrics.unitH,
  };
}

/**
 * Smart 9:16 -> 16:9 / 1:1 / any-aspect adapter for template segments.
 * Scales, spreads horizontally, and widens text wrap so vertical templates
 * fill wide canvases cleanly instead of looking cramped in a center pillar.
 */
export function autoAdaptSegmentToAspect(seg: Segment, aspect: AspectConfig): Segment {
  const targetRatio = aspect.width / Math.max(1, aspect.height);
  // Ratio of canvas width vs embedded 9:16 safe-frame width
  const widthExpand = Math.max(0.75, Math.min(3.2, targetRatio / REF_ASPECT));
  const isWide = targetRatio > 1.15;
  const scaleBoost = isWide ? Math.min(1.36, 1 + (widthExpand - 1) * 0.19) : 1;
  const spreadX = isWide ? Math.min(1.75, 1 + (widthExpand - 1) * 0.34) : 1;

  const mapPosX = (x: number) => Number((0.5 + (x - 0.5) * spreadX).toFixed(4));
  const adaptLayer = (l: Layer, inCompound = false): Layer => {
    const next: Layer = JSON.parse(JSON.stringify(l));
    if (next.type === "arrow") return next;
    if (!inCompound && isFullBleedBackdrop(next, next.transform.rotation)) {
      next.transform.x = 0.5;
      next.transform.y = 0.5;
      if (next.type === "shape" && next.shape) {
        next.shape.width = Math.max(1, next.shape.width);
        next.shape.height = Math.max(1, next.shape.height);
      }
      if (next.type === "image" && next.image) {
        next.image.width = Math.max(1.02, next.image.width);
        next.image.height = Math.max(1.02, next.image.height);
      }
      if (next.type === "video" && next.video) {
        next.video.width = Math.max(1.02, next.video.width);
        next.video.height = Math.max(1.02, next.video.height);
      }
      return next;
    }

    if (!inCompound) {
      // Only shift X outward if the element already sits off-center or is part of a split layout
      const isLeftPanel = next.type === "shape" && next.shape && next.shape.width >= 0.48 && next.shape.height >= 0.98 && next.transform.x < 0.35;
      if (!isLeftPanel) {
        next.transform.x = mapPosX(next.transform.x);
        if (next.keyframes?.x?.length) {
          next.keyframes.x = next.keyframes.x.map((k: Keyframe) => ({ ...k, value: mapPosX(k.value) }));
        }
      }
    }

    if (next.type === "text" && next.text && isWide) {
      next.text.maxWidth = Number(Math.min(2.4, next.text.maxWidth * Math.min(1.85, 1 + (widthExpand - 1) * 0.42)).toFixed(3));
      next.text.fontSize = Number(Math.min(0.28, next.text.fontSize * Math.min(1.22, scaleBoost)).toFixed(4));
    } else if (next.type === "image" && next.image && isWide && next.image.fit === "contain") {
      next.image.width = Number(Math.min(1.8, next.image.width * Math.min(1.38, scaleBoost * 1.05)).toFixed(3));
      next.image.height = Number(Math.min(1.15, next.image.height * Math.min(1.2, scaleBoost * 0.96)).toFixed(3));
    } else if (next.type === "video" && next.video && isWide && !next.video.isBackground) {
      next.video.width = Number(Math.min(1.8, next.video.width * Math.min(1.38, scaleBoost * 1.05)).toFixed(3));
      next.video.height = Number(Math.min(1.15, next.video.height * Math.min(1.2, scaleBoost * 0.96)).toFixed(3));
    } else if (next.type === "shape" && next.shape && isWide) {
      if (!isFullWidthSpan(next) && !isFullHeightColumn(next)) {
        next.shape.width = Number((next.shape.width * scaleBoost).toFixed(3));
        next.shape.height = Number((next.shape.height * Math.min(1.22, scaleBoost)).toFixed(3));
      }
    }

    if (next.children?.length) {
      next.children = next.children.map((c) => adaptLayer(c, true));
    }
    return next;
  };

  return {
    ...seg,
    layers: seg.layers.map((l) => adaptLayer(l, false)),
  };
}

export function computeTextMetricsPx(
  layer: Layer,
  metrics: ResponsiveMetrics
): { fontPx: number; maxWidthPx: number; padXPx: number; padYPx: number; underlinePx: number } {
  const t = layer.text!;
  const isBgWatermark = layer.slotKey === "bgWord" && t.maxWidth >= 1.2;
  const isScriptCaption = layer.name === "Script Caption";
  if (isScriptCaption) {
    return {
      fontPx: Math.max(12, t.fontSize * Math.min(metrics.canvasW * 0.56, metrics.canvasH)),
      maxWidthPx: Math.min(metrics.canvasW * 0.84, t.maxWidth * metrics.canvasW),
      padXPx: t.paddingX * metrics.unitW,
      padYPx: t.paddingY * metrics.unitW,
      underlinePx: Math.max(1.5, t.underlineThickness * metrics.unitW),
    };
  }
  return {
    fontPx: Math.max(8, t.fontSize * metrics.unitW),
    maxWidthPx: isBgWatermark ? t.maxWidth * metrics.canvasW : t.maxWidth * metrics.unitW,
    padXPx: t.paddingX * metrics.unitW,
    padYPx: t.paddingY * metrics.unitW,
    underlinePx: Math.max(1.5, t.underlineThickness * metrics.unitW),
  };
}

export function wrapCanvasTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidthPx: number
): string[] {
  const paragraphs = text.split("\n");
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push("");
      continue;
    }
    const words = para.split(/\s+/);
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidthPx + 0.5) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}
