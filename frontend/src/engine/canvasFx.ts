import type { ChromaKeyConfig, EffectStackItem, MaskItem } from "../types/scene";
import { buildMaskSvgPathD, evaluateMaskAtTime } from "./masks";

function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || "#00ff00").replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return [0, 255, 0];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function applyChromaKeyToCanvas(
  source: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement,
  width: number,
  height: number,
  cfg: ChromaKeyConfig
): HTMLCanvasElement {
  const off = document.createElement("canvas");
  off.width = Math.max(1, Math.round(width));
  off.height = Math.max(1, Math.round(height));
  const ctx = off.getContext("2d");
  if (!ctx) return off;
  ctx.drawImage(source, 0, 0, off.width, off.height);
  if (!cfg?.enabled) return off;

  try {
    const img = ctx.getImageData(0, 0, off.width, off.height);
    const data = img.data;
    const [kr, kg, kb] = hexToRgb(cfg.color || "#00ff00");
    const tol = Math.max(0.05, Math.min(0.95, cfg.threshold ?? 0.35)) * 441.67;
    const soft = Math.max(0.01, Math.min(0.5, cfg.softness ?? 0.15)) * 441.67;

    for (let i = 0; i < data.length; i += 4) {
      const dr = data[i] - kr;
      const dg = data[i + 1] - kg;
      const db = data[i + 2] - kb;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      if (dist < tol) {
        data[i + 3] = 0;
      } else if (dist < tol + soft) {
        const alpha = (dist - tol) / soft;
        data[i + 3] = Math.round(data[i + 3] * Math.max(0, Math.min(1, alpha)));
      }
    }
    ctx.putImageData(img, 0, 0);
  } catch {
    /* ignore tainted canvas */
  }
  return off;
}

export function buildCanvasMaskPath(
  ctx: CanvasRenderingContext2D,
  mask: MaskItem,
  w: number,
  h: number
): void {
  const d = buildMaskSvgPathD(mask, w, h);
  try {
    const p2d = new Path2D(d);
    ctx.fill(p2d);
  } catch {
    ctx.fillRect(0, 0, w, h);
  }
}

export function compositeWithMasksCanvas(
  sourceCanvas: HTMLCanvasElement,
  masks: MaskItem[] | undefined,
  localT: number
): HTMLCanvasElement {
  if (!masks || !masks.length) return sourceCanvas;
  const active = masks.filter((m) => m.opacity > 0.01).map((m) => evaluateMaskAtTime(m, localT));
  if (!active.length) return sourceCanvas;

  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const maskCvs = document.createElement("canvas");
  maskCvs.width = w;
  maskCvs.height = h;
  const mctx = maskCvs.getContext("2d");
  if (!mctx) return sourceCanvas;

  if (active[0].mode === "outer") {
    mctx.fillStyle = "#ffffff";
    mctx.fillRect(0, 0, w, h);
  }

  for (const m of active) {
    mctx.save();
    if (m.feather > 0.5) {
      mctx.filter = `blur(${(m.feather * (Math.min(w, h) / 400)).toFixed(1)}px)`;
    }
    const cx = m.x * w;
    const cy = m.y * h;
    if (m.rotation) {
      mctx.translate(cx, cy);
      mctx.rotate((m.rotation * Math.PI) / 180);
      mctx.translate(-cx, -cy);
    }
    const isPunch = m.mode === "outer" || m.combine === "subtract";
    mctx.globalCompositeOperation = isPunch ? "destination-out" : m.combine === "intersect" ? "destination-in" : "source-over";
    mctx.globalAlpha = Math.max(0, Math.min(1, m.opacity));
    mctx.fillStyle = "#ffffff";
    buildCanvasMaskPath(mctx, m, w, h);
    mctx.restore();
  }

  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const octx = out.getContext("2d");
  if (!octx) return sourceCanvas;
  octx.drawImage(sourceCanvas, 0, 0);
  octx.globalCompositeOperation = "destination-in";
  octx.drawImage(maskCvs, 0, 0);
  octx.globalCompositeOperation = "source-over";
  return out;
}

export function drawSceneEffectOverlays(
  ctx: CanvasRenderingContext2D,
  effects: EffectStackItem[] | undefined,
  width: number,
  height: number
): void {
  if (!effects || !effects.length) return;
  for (const fx of effects) {
    if (!fx.enabled) continue;
    const k = Math.max(0, Math.min(1, (fx.intensity ?? 100) / 100));
    if (k <= 0.01) continue;
    if (fx.type === "vignette") {
      ctx.save();
      const grad = ctx.createRadialGradient(
        width * 0.5, height * 0.5, Math.min(width, height) * 0.28,
        width * 0.5, height * 0.5, Math.max(width, height) * 0.68
      );
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, `rgba(0,0,0,${(0.75 * k).toFixed(2)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    } else if (fx.type === "lightLeak") {
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, `rgba(255,140,40,${(0.42 * k).toFixed(2)})`);
      grad.addColorStop(0.48, "rgba(255,140,40,0)");
      grad.addColorStop(1, `rgba(255,50,120,${(0.28 * k).toFixed(2)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    } else if (fx.type === "grain") {
      ctx.save();
      ctx.globalAlpha = Math.min(0.22, 0.22 * k);
      ctx.fillStyle = "#ffffff";
      const count = Math.min(1800, Math.round((width * height) / 1400));
      let seed = Math.floor(k * 997);
      for (let i = 0; i < count; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const gx = seed % width;
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const gy = seed % height;
        ctx.fillRect(gx, gy, 2, 2);
      }
      ctx.restore();
    }
  }
}
