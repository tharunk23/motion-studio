import type { CameraConfig, CameraPreset } from "../types/scene";
import { interpolateKeyframes } from "./evaluator";

export const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string; desc: string }> = [
  { id: "none", label: "Static", desc: "Fixed frame" },
  { id: "pushIn", label: "Push In", desc: "Smooth dolly zoom forward" },
  { id: "pullOut", label: "Pull Out", desc: "Reveal backward" },
  { id: "pan", label: "Pan", desc: "Horizontal sweep" },
  { id: "orbit", label: "Orbit", desc: "Subtle 2.5D arc" },
  { id: "handheld", label: "Handheld", desc: "Organic breathing drift" },
  { id: "shake", label: "Shake", desc: "Impact camera shake" },
  { id: "whipPan", label: "Whip Pan", desc: "Fast lateral snap" },
  { id: "dollyZoom", label: "Dolly Zoom", desc: "Vertigo counter-scale" },
];

export function createDefaultCamera(): CameraConfig {
  return {
    enabled: true,
    x: 0.5,
    y: 0.5,
    zoom: 1.0,
    rotation: 0,
    tilt: 0,
    focusDepth: 0,
    focusBlur: 0,
    preset: "none",
    keyframes: {},
  };
}

export function buildCameraPresetKeyframes(preset: CameraPreset): CameraConfig["keyframes"] {
  switch (preset) {
    case "pushIn":
      return { zoom: [{ t: 0, value: 1.0, easing: "easeInOut" }, { t: 1, value: 1.24, easing: "easeOut" }] };
    case "pullOut":
      return { zoom: [{ t: 0, value: 1.28, easing: "easeOut" }, { t: 1, value: 1.0, easing: "easeInOut" }] };
    case "pan":
      return {
        x: [{ t: 0, value: 0.42, easing: "easeInOut" }, { t: 1, value: 0.58, easing: "easeInOut" }],
        zoom: [{ t: 0, value: 1.15, easing: "linear" }, { t: 1, value: 1.15, easing: "linear" }],
      };
    case "orbit":
      return {
        x: [{ t: 0, value: 0.45, easing: "easeInOut" }, { t: 0.5, value: 0.55, easing: "easeInOut" }, { t: 1, value: 0.47, easing: "easeInOut" }],
        rotation: [{ t: 0, value: -2.2, easing: "easeInOut" }, { t: 0.5, value: 2.2, easing: "easeInOut" }, { t: 1, value: -1.0, easing: "easeInOut" }],
        zoom: [{ t: 0, value: 1.14, easing: "easeInOut" }, { t: 1, value: 1.18, easing: "easeInOut" }],
      };
    case "whipPan":
      return {
        x: [{ t: 0, value: 0.25, easing: "whip" }, { t: 0.22, value: 0.5, easing: "easeOut" }, { t: 1, value: 0.5, easing: "linear" }],
        zoom: [{ t: 0, value: 1.18, easing: "easeOut" }, { t: 0.22, value: 1.0, easing: "linear" }],
      };
    case "dollyZoom":
      return {
        zoom: [{ t: 0, value: 0.96, easing: "easeInOut" }, { t: 1, value: 1.26, easing: "easeInOut" }],
        focusDepth: [{ t: 0, value: -0.4, easing: "easeInOut" }, { t: 1, value: 0.6, easing: "easeInOut" }],
      };
    case "handheld":
    case "shake":
    case "none":
    default:
      return {};
  }
}

export interface EvaluatedCameraState {
  x: number;
  y: number;
  zoom: number;
  rotation: number;
  tilt: number;
  focusDepth: number;
  focusBlur: number;
}

export function evaluateCameraAtTime(cam: CameraConfig | null | undefined, localT: number, globalSec: number): EvaluatedCameraState {
  if (!cam || !cam.enabled) {
    return { x: 0.5, y: 0.5, zoom: 1, rotation: 0, tilt: 0, focusDepth: 0, focusBlur: 0 };
  }
  const kf = cam.keyframes || {};
  let x = interpolateKeyframes(kf.x, localT, cam.x);
  let y = interpolateKeyframes(kf.y, localT, cam.y);
  const zoom = Math.max(0.25, interpolateKeyframes(kf.zoom, localT, cam.zoom));
  let rotation = interpolateKeyframes(kf.rotation, localT, cam.rotation);
  const tilt = interpolateKeyframes(kf.tilt, localT, cam.tilt);
  const focusDepth = interpolateKeyframes(kf.focusDepth, localT, cam.focusDepth);
  const focusBlur = Math.max(0, interpolateKeyframes(kf.focusBlur, localT, cam.focusBlur));

  if (cam.preset === "handheld") {
    x += Math.sin(globalSec * 1.7) * 0.008 + Math.sin(globalSec * 3.1) * 0.003;
    y += Math.cos(globalSec * 1.4) * 0.006 + Math.sin(globalSec * 2.6) * 0.002;
    rotation += Math.sin(globalSec * 1.1) * 0.55;
  } else if (cam.preset === "shake") {
    const decay = Math.max(0.15, 1 - localT * 0.65);
    x += Math.sin(globalSec * 42) * 0.012 * decay;
    y += Math.cos(globalSec * 53) * 0.01 * decay;
    rotation += Math.sin(globalSec * 37) * 1.2 * decay;
  }

  return { x, y, zoom, rotation, tilt, focusDepth, focusBlur };
}

export function cameraTransformForLayer(
  cam: EvaluatedCameraState,
  depth = 0,
  lockToScreen = false
): { transform: string; blurPx: number } {
  if (lockToScreen) return { transform: "", blurPx: 0 };
  // 2.5D parallax factor: positive depth = closer to camera (moves faster), negative = background
  const parallax = Math.max(0.25, 1 + depth * 0.45);
  const dx = (0.5 - cam.x) * 100 * parallax;
  const dy = (0.5 - cam.y) * 100 * parallax;
  const effZoom = 1 + (cam.zoom - 1) * parallax;
  const parts: string[] = [];
  if (Math.abs(dx) > 0.02 || Math.abs(dy) > 0.02) {
    parts.push(`translate(${dx.toFixed(2)}%, ${dy.toFixed(2)}%)`);
  }
  if (Math.abs(effZoom - 1) > 0.002) {
    parts.push(`scale(${Math.max(0.2, effZoom).toFixed(4)})`);
  }
  if (Math.abs(cam.rotation) > 0.05) {
    parts.push(`rotate(${cam.rotation.toFixed(2)}deg)`);
  }
  if (Math.abs(cam.tilt) > 0.05) {
    parts.push(`perspective(900px) rotateX(${cam.tilt.toFixed(1)}deg)`);
  }
  const blurPx = cam.focusBlur > 0.05 ? Math.abs(depth - cam.focusDepth) * cam.focusBlur * 6 : 0;
  return { transform: parts.join(" "), blurPx };
}
