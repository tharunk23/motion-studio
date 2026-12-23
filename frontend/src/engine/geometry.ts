import type { AnchorSide, AspectConfig, Layer, Transform } from "../types/scene";
import {
  computeImageSizePx,
  computeShapeSizePx,
  computeTextMetricsPx,
  computeVideoSizePx,
  getResponsiveMetrics,
  mapLayerPosPx,
} from "./responsive";

export const ASPECT_PRESETS: AspectConfig[] = [
  { label: "9:16 Vertical", width: 1080, height: 1920 },
  { label: "16:9 YouTube", width: 1920, height: 1080 },
  { label: "1:1 Square", width: 1080, height: 1080 },
  { label: "4:5 Portrait", width: 1080, height: 1350 },
  { label: "4:3 Classic", width: 1440, height: 1080 },
  { label: "21:9 Ultrawide", width: 2560, height: 1080 },
];

export interface BoxPx {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

export function estimateLayerBoxPx(
  layer: Layer,
  evalT: Transform,
  canvasW: number,
  canvasH: number,
  inCompound = false
): BoxPx {
  const metrics = getResponsiveMetrics(canvasW, canvasH);
  const pos = mapLayerPosPx(layer, evalT, metrics, inCompound);
  const cx = pos.x;
  const cy = pos.y;

  if (layer.type === "text" && layer.text) {
    const tm = computeTextMetricsPx(layer, metrics);
    const fontPx = tm.fontPx;
    const text =
      layer.text.textTransform === "uppercase"
        ? layer.text.content.toUpperCase()
        : layer.text.textTransform === "lowercase"
        ? layer.text.content.toLowerCase()
        : layer.text.content;
    const lines = Math.max(1, text.split("\n").length);
    const estCharW = fontPx * (0.56 + Math.max(-0.08, layer.text.letterSpacing));
    const maxW = tm.maxWidthPx;
    const rawW = Math.min(maxW, Math.max(fontPx * 2, text.length * estCharW));
    const wrappedLines = Math.max(lines, Math.ceil((text.length * estCharW) / Math.max(1, maxW)));
    const rawH = wrappedLines * fontPx * layer.text.lineHeight + fontPx * 0.25;
    return { cx, cy, w: rawW * Math.abs(evalT.scaleX), h: rawH * Math.abs(evalT.scaleY) };
  }

  if (layer.type === "shape" && layer.shape) {
    const sz = computeShapeSizePx(layer, evalT.rotation, metrics);
    return { cx, cy, w: sz.w * Math.abs(evalT.scaleX), h: sz.h * Math.abs(evalT.scaleY) };
  }

  if (layer.type === "image" && layer.image) {
    const sz = computeImageSizePx(layer, metrics);
    return {
      cx,
      cy,
      w: sz.w * Math.abs(evalT.scaleX),
      h: sz.h * Math.abs(evalT.scaleY),
    };
  }

  if (layer.type === "video" && layer.video) {
    const sz = computeVideoSizePx(layer, metrics);
    return {
      cx,
      cy,
      w: sz.w * Math.abs(evalT.scaleX),
      h: sz.h * Math.abs(evalT.scaleY),
    };
  }

  return { cx, cy, w: metrics.unitW * 0.36 * Math.abs(evalT.scaleX), h: metrics.unitW * 0.24 * Math.abs(evalT.scaleY) };
}

export function getAnchorPoint(box: BoxPx, side: AnchorSide): { x: number; y: number } {
  switch (side) {
    case "top":
      return { x: box.cx, y: box.cy - box.h / 2 };
    case "bottom":
      return { x: box.cx, y: box.cy + box.h / 2 };
    case "left":
      return { x: box.cx - box.w / 2, y: box.cy };
    case "right":
      return { x: box.cx + box.w / 2, y: box.cy };
    default:
      return { x: box.cx, y: box.cy };
  }
}

export function computeCompoundBoundsPx(
  childrenBoxes: BoxPx[],
  fallbackCx: number,
  fallbackCy: number
): BoxPx {
  if (childrenBoxes.length === 0) return { cx: fallbackCx, cy: fallbackCy, w: 220, h: 140 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of childrenBoxes) {
    minX = Math.min(minX, b.cx - b.w / 2);
    maxX = Math.max(maxX, b.cx + b.w / 2);
    minY = Math.min(minY, b.cy - b.h / 2);
    maxY = Math.max(maxY, b.cy + b.h / 2);
  }
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: Math.max(60, maxX - minX), h: Math.max(40, maxY - minY) };
}
