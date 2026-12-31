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

export function remapLayerSpeedTime(layer: Layer, localT: number): number {
  const sp = layer.speed;
  if (!sp) return localT;
  if (sp.freezeFrame) {
    return Math.max(0, Math.min(1, sp.freezeAt ?? 0.5));
  }
  const span = Math.max(0.001, layer.end - layer.start);
  let rel = Math.max(0, Math.min(1, (localT - layer.start) / span));
  if (sp.reverse) rel = 1 - rel;
  const rate = Math.max(0.1, Math.min(4, sp.rate || 1));
  if (sp.rampPoints && sp.rampPoints.length >= 2) {
    const pts = [...sp.rampPoints].sort((a, b) => a.t - b.t);
    let r = pts[pts.length - 1].rate;
    for (let i = 0; i < pts.length - 1; i++) {
      if (rel >= pts[i].t && rel <= pts[i + 1].t) {
        const f = (rel - pts[i].t) / Math.max(1e-5, pts[i + 1].t - pts[i].t);
        r = pts[i].rate + (pts[i + 1].rate - pts[i].rate) * f;
        break;
      }
    }
    rel = Math.max(0, Math.min(1, rel * r));
  } else {
    rel = Math.max(0, Math.min(1, rel * rate));
  }
  return layer.start + rel * span;
}

export interface EvaluatedLayerState {
  active: boolean;
  transform: Transform;
  blur: number;
  drawProgress: number;
}

export function evaluateLayerAtTime(layer: Layer, localT: number, allLayers?: Layer[]): EvaluatedLayerState {
  const active = layer.visible && localT >= layer.start && localT <= layer.end;
  const sampleT = remapLayerSpeedTime(layer, localT);
  const kf = layer.keyframes || {};
  const t: Transform = {
    x: interpolateKeyframes(kf.x, sampleT, layer.transform.x),
    y: interpolateKeyframes(kf.y, sampleT, layer.transform.y),
    scaleX: interpolateKeyframes(kf.scaleX, sampleT, layer.transform.scaleX),
    scaleY: interpolateKeyframes(kf.scaleY, sampleT, layer.transform.scaleY),
    rotation: interpolateKeyframes(kf.rotation, sampleT, layer.transform.rotation),
    opacity: Math.max(0, Math.min(1, interpolateKeyframes(kf.opacity, sampleT, layer.transform.opacity))),
    anchorX: layer.transform.anchorX,
    anchorY: layer.transform.anchorY,
  };

  // Optional parent-child linking (e.g. Null layer or hero layer driver)
  if (layer.parentId && allLayers && allLayers.length) {
    const parent = findLayerById(allLayers, layer.parentId);
    if (parent && parent.id !== layer.id) {
      const pEval = evaluateLayerAtTime(parent, localT);
      t.x += pEval.transform.x - parent.transform.x;
      t.y += pEval.transform.y - parent.transform.y;
      t.scaleX *= pEval.transform.scaleX / Math.max(0.01, parent.transform.scaleX);
      t.scaleY *= pEval.transform.scaleY / Math.max(0.01, parent.transform.scaleY);
      t.rotation += pEval.transform.rotation - parent.transform.rotation;
      t.opacity *= pEval.transform.opacity;
    }
  }

  const blur = Math.max(0, interpolateKeyframes(kf.blur, sampleT, layer.blur || 0));
  const drawProgress = Math.max(
    0,
    Math.min(1, interpolateKeyframes(kf.drawProgress, sampleT, layer.arrow?.drawProgress ?? 1))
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
