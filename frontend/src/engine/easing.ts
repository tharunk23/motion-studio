import type { EasingValue } from "../types/scene";

export const EASING_PRESETS: Record<string, [number, number, number, number]> = {
  linear: [0, 0, 1, 1],
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.42, 0, 0.58, 1],
  easeInOutCubic: [0.65, 0, 0.35, 1],
  back: [0.34, 1.56, 0.64, 1],
  snappy: [0.22, 1, 0.36, 1],
  whip: [0.76, 0, 0.24, 1],
  overshoot: [0.34, 1.56, 0.64, 1],
};

export const NAMED_EASINGS: Array<{ id: string; label: string }> = [
  { id: "linear", label: "Linear" },
  { id: "easeIn", label: "Ease In" },
  { id: "easeOut", label: "Ease Out" },
  { id: "easeInOut", label: "Ease In-Out" },
  { id: "back", label: "Back" },
  { id: "bounce", label: "Bounce" },
  { id: "elastic", label: "Elastic" },
  { id: "hold", label: "Hold" },
];

function sampleCurve(a1: number, a2: number, t: number): number {
  const c = 3 * a1;
  const b = 3 * (a2 - a1) - c;
  const a = 1 - c - b;
  return ((a * t + b) * t + c) * t;
}

function sampleCurveDerivative(a1: number, a2: number, t: number): number {
  const c = 3 * a1;
  const b = 3 * (a2 - a1) - c;
  const a = 1 - c - b;
  return (3 * a * t + 2 * b) * t + c;
}

export function cubicBezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x1 === y1 && x2 === y2) return x;
  let t = x;
  for (let i = 0; i < 6; i++) {
    const err = sampleCurve(x1, x2, t) - x;
    if (Math.abs(err) < 1e-4) break;
    const slope = sampleCurveDerivative(x1, x2, t);
    if (Math.abs(slope) < 1e-5) break;
    t -= err / slope;
  }
  t = Math.max(0, Math.min(1, t));
  return sampleCurve(y1, y2, t);
}

function bounceOut(t: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
  if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
  return n1 * (t -= 2.625 / d1) * t + 0.984375;
}

function elasticOut(t: number): number {
  if (t === 0) return 0;
  if (t === 1) return 1;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
}

export function evaluateEasing(easing: EasingValue, t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (Array.isArray(easing) && easing.length === 4) {
    return cubicBezier(easing[0], easing[1], easing[2], easing[3], clamped);
  }
  if (easing === "hold") return clamped >= 1 ? 1 : 0;
  if (easing === "bounce") return bounceOut(clamped);
  if (easing === "elastic") return elasticOut(clamped);
  const preset = EASING_PRESETS[easing] || EASING_PRESETS.easeInOut;
  return cubicBezier(preset[0], preset[1], preset[2], preset[3], clamped);
}

export function easingToBezier(easing: EasingValue): [number, number, number, number] {
  if (Array.isArray(easing) && easing.length === 4) return easing;
  return EASING_PRESETS[easing] || EASING_PRESETS.easeInOut;
}

export function easingLabel(easing: EasingValue): string {
  if (Array.isArray(easing) && easing.length === 4) {
    return `Bezier(${easing.map((v) => v.toFixed(2)).join(",")})`;
  }
  const found = NAMED_EASINGS.find((n) => n.id === easing);
  return found ? found.label : String(easing);
}
