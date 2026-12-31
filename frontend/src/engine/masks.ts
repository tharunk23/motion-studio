import type { MaskItem, MaskShape } from "../types/scene";
import { interpolateKeyframes } from "./evaluator";

export const MASK_SHAPES: Array<{ id: MaskShape; label: string }> = [
  { id: "rect", label: "Rectangle" },
  { id: "roundedRect", label: "Rounded Rect" },
  { id: "circle", label: "Circle" },
  { id: "ellipse", label: "Ellipse" },
  { id: "triangle", label: "Triangle" },
  { id: "polygon", label: "Polygon" },
  { id: "star", label: "Star" },
  { id: "heart", label: "Heart" },
  { id: "line", label: "Line / Split" },
  { id: "pen", label: "Custom Pen" },
];

export function createDefaultMask(shape: MaskShape = "circle"): MaskItem {
  return {
    id: `msk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    name: `${MASK_SHAPES.find((s) => s.id === shape)?.label || "Mask"}`,
    shape,
    mode: "inner",
    combine: "add",
    x: 0.5,
    y: 0.5,
    w: 0.65,
    h: 0.65,
    rotation: 0,
    cornerRadius: shape === "roundedRect" ? 18 : 0,
    feather: 0,
    expansion: 0,
    opacity: 1,
    sides: 6,
    penPoints: [
      [0.2, 0.25],
      [0.8, 0.2],
      [0.85, 0.78],
      [0.22, 0.82],
    ],
    keyframes: {},
  };
}

export function evaluateMaskAtTime(mask: MaskItem, localT: number): MaskItem {
  const kf = mask.keyframes || {};
  return {
    ...mask,
    x: interpolateKeyframes(kf.x, localT, mask.x),
    y: interpolateKeyframes(kf.y, localT, mask.y),
    w: Math.max(0.02, interpolateKeyframes(kf.w, localT, mask.w)),
    h: Math.max(0.02, interpolateKeyframes(kf.h, localT, mask.h)),
    rotation: interpolateKeyframes(kf.rotation, localT, mask.rotation),
    cornerRadius: Math.max(0, interpolateKeyframes(kf.cornerRadius, localT, mask.cornerRadius)),
    feather: Math.max(0, interpolateKeyframes(kf.feather, localT, mask.feather)),
    expansion: interpolateKeyframes(kf.expansion, localT, mask.expansion),
    opacity: Math.max(0, Math.min(1, interpolateKeyframes(kf.opacity, localT, mask.opacity))),
  };
}

function buildPolygonPoints(sides: number, cx: number, cy: number, rx: number, ry: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const n = Math.max(3, Math.min(16, Math.round(sides || 6)));
  for (let i = 0; i < n; i++) {
    const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    pts.push([cx + Math.cos(ang) * rx, cy + Math.sin(ang) * ry]);
  }
  return pts;
}

function buildStarPoints(spikes: number, cx: number, cy: number, rx: number, ry: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const n = Math.max(4, Math.min(12, Math.round(spikes || 5)));
  for (let i = 0; i < n * 2; i++) {
    const rMul = i % 2 === 0 ? 1 : 0.45;
    const ang = -Math.PI / 2 + (i * Math.PI) / n;
    pts.push([cx + Math.cos(ang) * rx * rMul, cy + Math.sin(ang) * ry * rMul]);
  }
  return pts;
}

export function buildMaskSvgPathD(mask: MaskItem, boxW = 100, boxH = 100): string {
  const exp = (mask.expansion || 0) * 0.5;
  const cx = mask.x * boxW;
  const cy = mask.y * boxH;
  const rw = Math.max(2, mask.w * boxW + exp * 2);
  const rh = Math.max(2, mask.h * boxH + exp * 2);
  const rx = rw / 2;
  const ry = rh / 2;
  const x0 = cx - rx;
  const y0 = cy - ry;

  switch (mask.shape) {
    case "circle": {
      const r = Math.min(rx, ry);
      return `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;
    }
    case "ellipse":
      return `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`;
    case "roundedRect": {
      const cr = Math.min(rx, ry, Math.max(0, mask.cornerRadius || 16));
      return [
        `M ${x0 + cr} ${y0}`,
        `L ${x0 + rw - cr} ${y0}`,
        `Q ${x0 + rw} ${y0} ${x0 + rw} ${y0 + cr}`,
        `L ${x0 + rw} ${y0 + rh - cr}`,
        `Q ${x0 + rw} ${y0 + rh} ${x0 + rw - cr} ${y0 + rh}`,
        `L ${x0 + cr} ${y0 + rh}`,
        `Q ${x0} ${y0 + rh} ${x0} ${y0 + rh - cr}`,
        `L ${x0} ${y0 + cr}`,
        `Q ${x0} ${y0} ${x0 + cr} ${y0} Z`,
      ].join(" ");
    }
    case "triangle":
      return `M ${cx} ${y0} L ${x0 + rw} ${y0 + rh} L ${x0} ${y0 + rh} Z`;
    case "polygon": {
      const pts = buildPolygonPoints(mask.sides || 6, cx, cy, rx, ry);
      return pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(" ") + " Z";
    }
    case "star": {
      const pts = buildStarPoints(mask.sides || 5, cx, cy, rx, ry);
      return pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(" ") + " Z";
    }
    case "heart": {
      return [
        `M ${cx} ${y0 + rh * 0.92}`,
        `C ${x0 - rw * 0.08} ${y0 + rh * 0.56}, ${x0 + rw * 0.02} ${y0 + rh * 0.02}, ${cx} ${y0 + rh * 0.28}`,
        `C ${x0 + rw * 0.98} ${y0 + rh * 0.02}, ${x0 + rw * 1.08} ${y0 + rh * 0.56}, ${cx} ${y0 + rh * 0.92} Z`,
      ].join(" ");
    }
    case "line":
      return `M ${x0} 0 L ${cx} 0 L ${cx} ${boxH} L ${x0} ${boxH} Z`;
    case "pen": {
      const pts = (mask.penPoints && mask.penPoints.length >= 3
        ? mask.penPoints
        : [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]]
      ).map(([px, py]) => [px * boxW, py * boxH]);
      return pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(" ") + " Z";
    }
    case "rect":
    default:
      return `M ${x0} ${y0} L ${x0 + rw} ${y0} L ${x0 + rw} ${y0 + rh} L ${x0} ${y0 + rh} Z`;
  }
}

export function buildMaskCssClipPath(masks: MaskItem[] | undefined, localT: number): {
  clipPath?: string;
  maskImage?: string;
  maskOpacity?: number;
} {
  if (!masks || masks.length === 0) return {};
  const active = masks.filter((m) => m.opacity > 0.01).map((m) => evaluateMaskAtTime(m, localT));
  if (!active.length) return {};

  // Build crisp composite SVG data-URI mask supporting inner/outer, multiple masks (add/subtract/intersect), feather & rotation
  const defs: string[] = [];
  const shapes: string[] = [];
  const baseOuter = active[0].mode === "outer";
  if (baseOuter) {
    shapes.push(`<rect x="0" y="0" width="100" height="100" fill="white"/>`);
  }

  active.forEach((m, idx) => {
    const d = buildMaskSvgPathD(m, 100, 100);
    const cx = m.x * 100;
    const cy = m.y * 100;
    const rot = m.rotation ? ` transform="rotate(${m.rotation.toFixed(1)} ${cx.toFixed(1)} ${cy.toFixed(1)})"` : "";
    const filterId = `f${idx}`;
    let filterAttr = "";
    if (m.feather > 0.3) {
      defs.push(`<filter id="${filterId}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${(m.feather * 0.25).toFixed(2)}"/></filter>`);
      filterAttr = ` filter="url(#${filterId})"`;
    }
    const isPunchOut = m.mode === "outer" || m.combine === "subtract";
    const fill = isPunchOut ? "black" : "white";
    const op = Math.max(0, Math.min(1, m.opacity));
    if (m.combine === "intersect" && idx > 0) {
      defs.push(`<clipPath id="cp${idx}"><path d="${d}"${rot}/></clipPath>`);
      shapes.splice(0, shapes.length, `<g clip-path="url(#cp${idx})">${shapes.join("")}</g>`);
    } else {
      shapes.push(`<path d="${d}" fill="${fill}" fill-opacity="${op.toFixed(2)}"${rot}${filterAttr}/>`);
    }
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><defs>${defs.join("")}</defs>${shapes.join("")}</svg>`;
  const encoded = `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
  return { maskImage: encoded };
}
