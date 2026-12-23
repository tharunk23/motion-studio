import type { ArrowProps, Layer } from "../types/scene";
import { evaluateLayerAtTime, flattenLayers } from "./evaluator";
import { estimateLayerBoxPx, getAnchorPoint } from "./geometry";

export interface ArrowGeometry {
  d: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  angleDeg: number;
  length: number;
}

export function computeArrowGeometry(
  arrow: ArrowProps,
  segmentLayers: Layer[],
  localT: number,
  canvasW: number,
  canvasH: number
): ArrowGeometry | null {
  const flat = flattenLayers(segmentLayers);
  const src = flat.find((l) => l.id === arrow.fromLayerId);
  const dst = flat.find((l) => l.id === arrow.toLayerId);
  if (!src || !dst) return null;

  const srcEval = evaluateLayerAtTime(src, localT);
  const dstEval = evaluateLayerAtTime(dst, localT);
  const srcBox = estimateLayerBoxPx(src, srcEval.transform, canvasW, canvasH);
  const dstBox = estimateLayerBoxPx(dst, dstEval.transform, canvasW, canvasH);

  const p1 = getAnchorPoint(srcBox, arrow.fromAnchor);
  const p2 = getAnchorPoint(dstBox, arrow.toAnchor);

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const short = Math.min(canvasW, canvasH);

  if (arrow.style === "straight") {
    return {
      d: `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`,
      startX: p1.x,
      startY: p1.y,
      endX: p2.x,
      endY: p2.y,
      angleDeg: (Math.atan2(dy, dx) * 180) / Math.PI,
      length: Math.max(1, Math.hypot(dx, dy)),
    };
  }

  if (arrow.style === "elbow") {
    const midY = (p1.y + p2.y) / 2;
    const len = Math.abs(midY - p1.y) + Math.abs(p2.x - p1.x) + Math.abs(p2.y - midY);
    return {
      d: `M ${p1.x} ${p1.y} L ${p1.x} ${midY} L ${p2.x} ${midY} L ${p2.x} ${p2.y}`,
      startX: p1.x,
      startY: p1.y,
      endX: p2.x,
      endY: p2.y,
      angleDeg: dy >= 0 ? 90 : -90,
      length: Math.max(1, len),
    };
  }

  // Smooth quadratic curved connector
  const dist = Math.hypot(dx, dy) || 1;
  const nx = -dy / dist;
  const ny = dx / dist;
  const curveAmt = arrow.curveOffset * short;
  const cx = (p1.x + p2.x) / 2 + nx * curveAmt;
  const cy = (p1.y + p2.y) / 2 + ny * curveAmt;
  let qLen = 0;
  let px = p1.x;
  let py = p1.y;
  const steps = 16;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const qx = inv * inv * p1.x + 2 * inv * t * cx + t * t * p2.x;
    const qy = inv * inv * p1.y + 2 * inv * t * cy + t * t * p2.y;
    qLen += Math.hypot(qx - px, qy - py);
    px = qx;
    py = qy;
  }
  const endAngle = (Math.atan2(p2.y - cy, p2.x - cx) * 180) / Math.PI;
  return {
    d: `M ${p1.x} ${p1.y} Q ${cx} ${cy} ${p2.x} ${p2.y}`,
    startX: p1.x,
    startY: p1.y,
    endX: p2.x,
    endY: p2.y,
    angleDeg: endAngle,
    length: Math.max(1, qLen),
  };
}
