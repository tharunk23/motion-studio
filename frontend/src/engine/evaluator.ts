import type { Keyframe, Layer, Transform } from "../types/scene";
import { evaluateEasing } from "./easing";

export function interpolateKeyframes(
  frames: Keyframe[] | undefined,
  localT: number,
  fallback: number
): number {
  if (!frames || frames.length === 0) return fallback;
  const sorted = [...frames].sort((a, b) => a.t - b.t);
  if (localT <= sorted[0].t) return sorted[0].value;
  if (localT >= sorted[sorted.length - 1].t) return sorted[sorted.length - 1].value;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (localT >= a.t && localT <= b.t) {
      const span = b.t - a.t;
      if (span <= 1e-6) return b.value;
      const eased = evaluateEasing(a.easing, (localT - a.t) / span);
      return a.value + (b.value - a.value) * eased;
    }
  }
  return fallback;
}

export interface EvaluatedLayerState {
  active: boolean;
  transform: Transform;
  blur: number;
  drawProgress: number;
}

export function evaluateLayerAtTime(layer: Layer, localT: number): EvaluatedLayerState {
  const active = layer.visible && localT >= layer.start && localT <= layer.end;
  const kf = layer.keyframes || {};
  const t: Transform = {
    x: interpolateKeyframes(kf.x, localT, layer.transform.x),
    y: interpolateKeyframes(kf.y, localT, layer.transform.y),
    scaleX: interpolateKeyframes(kf.scaleX, localT, layer.transform.scaleX),
    scaleY: interpolateKeyframes(kf.scaleY, localT, layer.transform.scaleY),
    rotation: interpolateKeyframes(kf.rotation, localT, layer.transform.rotation),
    opacity: Math.max(0, Math.min(1, interpolateKeyframes(kf.opacity, localT, layer.transform.opacity))),
    anchorX: layer.transform.anchorX,
    anchorY: layer.transform.anchorY,
  };
  const blur = Math.max(0, interpolateKeyframes(kf.blur, localT, layer.blur || 0));
  const drawProgress = Math.max(
    0,
    Math.min(1, interpolateKeyframes(kf.drawProgress, localT, layer.arrow?.drawProgress ?? 1))
  );
  return { active, transform: t, blur, drawProgress };
}

export function findLayerById(layers: Layer[], id: string): Layer | null {
  for (const l of layers) {
    if (l.id === id) return l;
    if (l.children?.length) {
      const found = findLayerById(l.children, id);
      if (found) return found;
    }
  }
  return null;
}

export function flattenLayers(layers: Layer[]): Layer[] {
  const out: Layer[] = [];
  for (const l of layers) {
    out.push(l);
    if (l.children?.length) out.push(...flattenLayers(l.children));
  }
  return out;
}
