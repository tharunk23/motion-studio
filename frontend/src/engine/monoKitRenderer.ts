import type { MonoKitConfig, MonoKitElement } from "../types/scene";
import { computeMonoKitTimeline, getBulletLines, resolveKitColor } from "./monoKitDefaults";

type RasterSource = HTMLImageElement | HTMLCanvasElement;

function getDim(src: RasterSource): [number, number] {
  if (src instanceof HTMLImageElement) return [src.naturalWidth || src.width, src.naturalHeight || src.height];
  return [src.width, src.height];
}

function easeVal(t: number, mode: MonoKitConfig["timing"]["easing"]): number {
  const x = Math.max(0, Math.min(1, t));
  switch (mode) {
    case "easeInOut":
    case "easeInOutCubic":
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case "easeOutExpo":
      return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
    case "spring": {
      const c4 = (2 * Math.PI) / 3.5;
      return x === 0 ? 0 : x >= 1 ? 1 : Math.pow(2, -8.5 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
    }
    case "easeOutCubic":
    default:
      return 1 - Math.pow(1 - x, 3);
  }
}

export interface MonoKitCaches {
  processed: Map<string, HTMLCanvasElement>;
  scratch?: HTMLCanvasElement;
  texTile?: HTMLCanvasElement;
}

function getPaperTexTile(caches: MonoKitCaches): HTMLCanvasElement {
  if (caches.texTile) return caches.texTile;
  const sz = 160;
  const c = document.createElement("canvas");
  c.width = sz; c.height = sz;
  const ctx = c.getContext("2d")!;
  const id = ctx.createImageData(sz, sz);
  const d = id.data;
  let s = 8191;
  for (let i = 0; i < d.length; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const v = 160 + ((s >>> 25) & 79);
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  caches.texTile = c;
  return c;
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (cur && ctx.measureText(test).width > maxW) {
      lines.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function resolveCameraAtTime(
  cfg: MonoKitConfig,
  t: number
): { cx: number; cy: number; zoom: number } {
  const cam = cfg.camera;
  if (!cam?.followPath || !cam.keyframes?.length) return { cx: 0.5, cy: 0.5, zoom: 1.0 };

  const resolveFocus = (focus: string): [number, number] => {
    if (focus === "center") return [0.5, 0.5];
    const m = /^stop(\d+)$/.exec(focus);
    if (m) {
      const idx = Number(m[1]);
      const dot = cfg.elements.find((e) => e.kind === "dot" && e.stopIndex === idx);
      if (dot) return [dot.layout.x, dot.layout.y];
    }
    return [0.5, 0.5];
  };

  const kfs = [...cam.keyframes].sort((a, b) => a.t - b.t);
  if (t <= kfs[0].t) {
    const [fx, fy] = resolveFocus(kfs[0].focus);
    return { cx: fx, cy: fy, zoom: kfs[0].zoom || cam.closeupZoom || 1.0 };
  }
  const last = kfs[kfs.length - 1];
  if (t >= last.t) {
    const [fx, fy] = resolveFocus(last.focus);
    return { cx: fx, cy: fy, zoom: last.zoom || cam.overviewZoom || 1.0 };
  }
  for (let i = 0; i < kfs.length - 1; i++) {
    const k0 = kfs[i], k1 = kfs[i + 1];
    if (t >= k0.t && t <= k1.t) {
      const p = easeVal((t - k0.t) / Math.max(0.01, k1.t - k0.t), cam.easing || cfg.timing.easing);
      const [x0, y0] = resolveFocus(k0.focus);
      const [x1, y1] = resolveFocus(k1.focus);
      return {
        cx: x0 + (x1 - x0) * p,
        cy: y0 + (y1 - y0) * p,
        zoom: k0.zoom + (k1.zoom - k0.zoom) * p,
      };
    }
  }
  return { cx: 0.5, cy: 0.5, zoom: 1.0 };
}

export function createMonoKitCaches(): MonoKitCaches {
  return { processed: new Map() };
}

function getProcessedRaster(
  img: RasterSource,
  url: string,
  caches: MonoKitCaches,
  opts: {
    grayscale: number;
    contrast: number;
    brightness: number;
    cropZoom: number;
    panX: number;
    panY: number;
    feather?: number;
    tintHex?: string;
    tintStrength?: number;
  }
): HTMLCanvasElement {
  const key = [
    url, opts.grayscale, opts.contrast.toFixed(2), opts.brightness.toFixed(2),
    opts.cropZoom.toFixed(2), opts.panX.toFixed(2), opts.panY.toFixed(2),
    opts.feather ?? 0, opts.tintHex ?? "", opts.tintStrength ?? 0,
  ].join("|");
  const hit = caches.processed.get(key);
  if (hit) return hit;

  const [iw, ih] = getDim(img);
  const maxSide = 1280;
  const s = Math.min(1, maxSide / Math.max(1, iw || 300, ih || 300));
  const cw = Math.max(24, Math.round((iw || 300) * s));
  const ch = Math.max(24, Math.round((ih || 300) * s));
  const c = document.createElement("canvas");
  c.width = cw; c.height = ch;
  const ctx = c.getContext("2d")!;

  const z = Math.max(1, opts.cropZoom || 1);
  const sw = cw * z;
  const sh = ch * z;
  const dx = (cw - sw) / 2 - opts.panX * cw * 0.5;
  const dy = (ch - sh) / 2 - opts.panY * ch * 0.5;

  const filters = [
    opts.grayscale > 0 ? `grayscale(${(opts.grayscale / 100).toFixed(2)})` : "",
    Math.abs(opts.contrast - 1) > 0.01 ? `contrast(${opts.contrast.toFixed(2)})` : "",
    Math.abs(opts.brightness - 1) > 0.01 ? `brightness(${opts.brightness.toFixed(2)})` : "",
  ].filter(Boolean).join(" ");
  if (filters) ctx.filter = filters;
  ctx.drawImage(img, dx, dy, sw, sh);

  if (opts.tintHex && opts.tintStrength && opts.tintStrength > 0) {
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.globalAlpha = Math.min(0.95, opts.tintStrength / 100);
    ctx.fillStyle = opts.tintHex;
    ctx.fillRect(0, 0, cw, ch);
    ctx.restore();
  }

  if (opts.feather && opts.feather > 0) {
    ctx.save();
    ctx.globalCompositeOperation = "destination-in";
    const fFrac = Math.min(0.45, (opts.feather / 100) * 0.45);
    const g = ctx.createLinearGradient(0, 0, 0, ch);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(Math.max(0.05, fFrac), "rgba(0,0,0,1)");
    g.addColorStop(Math.min(0.95, 1 - fFrac), "rgba(0,0,0,1)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cw, ch);
    ctx.restore();
  }

  if (caches.processed.size > 24) {
    const oldest = caches.processed.keys().next().value;
    if (oldest) caches.processed.delete(oldest);
  }
  caches.processed.set(key, c);
  return c;
}

function drawBulletMarker(
  ctx: CanvasRenderingContext2D,
  style: NonNullable<MonoKitElement["bullets"]>["markerStyle"],
  cx: number,
  cy: number,
  r: number,
  color: string
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  if (style === "dot") {
    ctx.beginPath(); ctx.arc(0, 0, r * 0.5, 0, Math.PI * 2); ctx.fill();
  } else if (style === "dash") {
    ctx.lineWidth = Math.max(2, r * 0.35);
    ctx.beginPath(); ctx.moveTo(-r * 0.9, 0); ctx.lineTo(r * 0.9, 0); ctx.stroke();
  } else if (style === "diamond") {
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.72); ctx.lineTo(r * 0.72, 0); ctx.lineTo(0, r * 0.72); ctx.lineTo(-r * 0.72, 0);
    ctx.closePath(); ctx.fill();
  } else if (style === "arrow") {
    ctx.lineWidth = Math.max(2, r * 0.25);
    ctx.beginPath(); ctx.moveTo(-r * 0.55, -r * 0.55); ctx.lineTo(r * 0.45, 0); ctx.lineTo(-r * 0.55, r * 0.55); ctx.stroke();
  } else {
    ctx.rotate(-0.18);
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.15);
    ctx.quadraticCurveTo(r * 0.14, -r * 0.14, r * 1.15, 0);
    ctx.quadraticCurveTo(r * 0.14, r * 0.14, 0, r * 1.15);
    ctx.quadraticCurveTo(-r * 0.14, r * 0.14, -r * 1.15, 0);
    ctx.quadraticCurveTo(-r * 0.14, -r * 0.14, 0, -r * 1.15);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

export interface MonoKitHitRect {
  id: string;
  label: string;
  kind: MonoKitElement["kind"];
  zIndex: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function getMonoKitHitBoxes(W: number, H: number, cfg: MonoKitConfig): MonoKitHitRect[] {
  const minSide = Math.min(W, H);
  return cfg.elements
    .filter((el) => el.visible && el.selectable)
    .sort((a, b) => a.zIndex - b.zIndex)
    .map((el) => {
      const sc = el.layout.scale || 1;
      let w = el.layout.w * sc * W;
      let h = el.layout.h * sc * H;
      if (el.kind === "icon" || el.kind === "dot") {
        const sz = Math.max(24, minSide * Math.min(el.layout.w, el.layout.h) * sc * (el.kind === "dot" ? 0.62 : 1));
        w = sz; h = sz;
      } else if (el.kind === "text") {
        w = Math.min(W * 0.88, Math.max(el.layout.w * W, minSide * 0.42) * sc);
        h = Math.max(48, el.layout.h * H * sc);
      } else if (el.kind === "bullets" && el.bullets) {
        const lines = getBulletLines(el.bullets.items);
        w = Math.min(W * 0.86, el.layout.w * W * sc);
        h = Math.max(80, Math.min(H * 0.60, Math.max(1, lines.length) * H * 0.085 * sc));
      }
      const align = el.kind === "text" ? el.text?.align : undefined;
      const rx = align === "left" ? el.layout.x * W - 6 : align === "right" ? el.layout.x * W - w + 6 : el.layout.x * W - w / 2;
      return {
        id: el.id,
        label: el.label,
        kind: el.kind,
        zIndex: el.zIndex,
        x: rx,
        y: el.layout.y * H - h / 2,
        w,
        h,
      };
    });
}

function drawDashedGrid(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  cfg: MonoKitConfig,
  unitScale: number,
  alphaMul: number,
  blurPx: number
) {
  const bg = cfg.background;
  if (!bg.gridOn || bg.gridOpacity <= 0 || alphaMul <= 0.004) return;
  const gw = Math.max(0.15, bg.gridWidth) * W;
  const gh = Math.max(0.15, bg.gridHeight) * H;
  const gx = W * 0.5 - gw / 2;
  const gy = H * 0.5 - gh / 2;
  const cols = Math.max(1, Math.round(bg.gridCols));
  const rows = Math.max(1, Math.round(bg.gridRows));
  const lw = Math.max(0.5, bg.gridLineWidth * unitScale);
  const dashLen = Math.max(4, 10 * unitScale);
  const gapLen = Math.max(3, 8 * unitScale);

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, (bg.gridOpacity / 100) * alphaMul));
  if (blurPx > 0.25) ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
  ctx.strokeStyle = cfg.colors.grid;
  ctx.lineWidth = lw;
  ctx.setLineDash([dashLen, gapLen]);
  ctx.beginPath();
  for (let c = 0; c <= cols; c++) {
    const x = gx + (gw * c) / cols;
    ctx.moveTo(x, gy); ctx.lineTo(x, gy + gh);
  }
  for (let r = 0; r <= rows; r++) {
    const y = gy + (gh * r) / rows;
    ctx.moveTo(gx, y); ctx.lineTo(gx + gw, y);
  }
  ctx.stroke();

  ctx.setLineDash([]);
  const tick = 5 * unitScale;
  ctx.beginPath();
  for (let c = 0; c <= cols; c++) {
    for (let r = 0; r <= rows; r++) {
      const ix = gx + (gw * c) / cols;
      const iy = gy + (gh * r) / rows;
      ctx.moveTo(ix - tick, iy); ctx.lineTo(ix + tick, iy);
      ctx.moveTo(ix, iy - tick); ctx.lineTo(ix, iy + tick);
    }
  }
  ctx.globalAlpha = Math.max(0, Math.min(1, (bg.gridOpacity / 100) * 1.15 * alphaMul));
  ctx.stroke();
  ctx.restore();
}

function drawElement(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  cfg: MonoKitConfig,
  el: MonoKitElement,
  t: number,
  unitScale: number,
  minSide: number,
  images: Map<string, RasterSource>,
  caches: MonoKitCaches,
  exitAlpha: number,
  exitBlur: number,
  inExitGroup: boolean
) {
  if (!el.visible) return;
  const a = el.anim;
  const easing = cfg.timing.easing;
  const p = easeVal((t - Math.max(0, a.delay)) / Math.max(0.05, a.dur), easing);

  const effExitAlpha = el.ignoreExit ? 1 : exitAlpha;
  const effExitBlur = inExitGroup || el.ignoreExit ? 0 : exitBlur;
  const baseOpacity = a.fromOpacity + (1 - a.fromOpacity) * p;
  const totalBlur = (1 - p) * Math.max(0, a.fromBlur) * unitScale + effExitBlur;
  const scIn = a.fromScale + (1 - a.fromScale) * p;
  const offX = (1 - p) * (a.fromOffsetX || 0) * W;
  const offY = (1 - p) * (a.fromOffsetY || 0) * H;
  const floatY = a.floatAmp ? Math.sin(t * 2.0 + (el.zIndex || 0) * 0.6) * a.floatAmp * unitScale * effExitAlpha : 0;
  const driftX = a.driftAmp ? Math.sin(t * 1.35 + (el.zIndex || 0) * 1.7) * a.driftAmp * unitScale : 0;
  const driftY = a.driftAmp ? Math.cos(t * 1.05 + (el.zIndex || 0) * 1.3) * a.driftAmp * unitScale * 0.7 : 0;
  const rotDeg =
    (el.layout.rotation || 0) +
    (1 - p) * (a.fromRotate || 0) +
    (a.spinSpeed ? t * a.spinSpeed : 0);

  if (el.kind === "ribbon" && el.ribbon) {
    if (p <= 0.004 || effExitAlpha <= 0.004 || el.ribbon.opacity <= 0) return;
    const rx = el.layout.x * W;
    const ry = el.layout.y * H;
    const len = W * Math.max(0.5, el.layout.w || 1.0);
    const amp = el.ribbon.curve * H;
    const thick = Math.max(1, el.ribbon.thickness * unitScale);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, (el.ribbon.opacity / 100) * baseOpacity * (inExitGroup ? 1 : effExitAlpha)));
    if (totalBlur > 0.25) ctx.filter = `blur(${totalBlur.toFixed(1)}px)`;
    ctx.translate(rx, ry);
    if (Math.abs(rotDeg) > 0.01) ctx.rotate((rotDeg * Math.PI) / 180);
    if (Math.abs(scIn - 1) > 0.005) ctx.scale(scIn, scIn);
    if (a.sweepIn && p < 0.999) {
      ctx.beginPath();
      ctx.rect(-len * 0.58, -H * 1.2, len * 1.16 * p, H * 2.4);
      ctx.clip();
    }
    ctx.strokeStyle = resolveKitColor(cfg.colors, el.ribbon.colorKey);
    ctx.lineWidth = thick;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-len * 0.58, amp * 0.25);
    ctx.bezierCurveTo(-len * 0.20, amp * 0.05, len * 0.22, amp * 0.42, len * 0.58, -amp * 0.92);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (el.kind === "shape" && el.shape) {
    if (baseOpacity <= 0.004 || effExitAlpha <= 0.004) return;
    const sh = el.shape;
    const sw = el.layout.w * el.layout.scale * W;
    const shH = el.layout.h * el.layout.scale * H;
    const fill = resolveKitColor(cfg.colors, sh.fillKey);
    const stroke = resolveKitColor(cfg.colors, sh.strokeKey);
    ctx.save();
    if (a.sweepIn && p < 0.999) {
      ctx.beginPath();
      ctx.rect(el.layout.x * W - sw / 2, el.layout.y * H - shH / 2 - 4, sw * p, shH + 8);
      ctx.clip();
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, (sh.opacity / 100) * baseOpacity * (inExitGroup ? 1 : effExitAlpha)));
    if (totalBlur > 0.25) ctx.filter = `blur(${totalBlur.toFixed(1)}px)`;
    ctx.translate(el.layout.x * W + offX + driftX, el.layout.y * H + offY + floatY + driftY);
    ctx.rotate((rotDeg * Math.PI) / 180);
    ctx.scale(scIn, scIn);
    if (sh.shapeKind === "circle" || sh.shapeKind === "ring") {
      const r = Math.min(sw, shH) / 2;
      ctx.beginPath();
      ctx.ellipse(0, 0, sh.shapeKind === "circle" ? sw / 2 : r, sh.shapeKind === "circle" ? shH / 2 : r, 0, 0, Math.PI * 2);
      if (sh.shapeKind === "circle" && fill !== "transparent") { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke !== "transparent") { ctx.strokeStyle = stroke; ctx.lineWidth = Math.max(1, sh.strokeWidth * unitScale); ctx.stroke(); }
    } else if (sh.shapeKind === "line") {
      ctx.strokeStyle = stroke !== "transparent" ? stroke : fill;
      ctx.lineWidth = Math.max(1, (sh.strokeWidth || 2) * unitScale);
      ctx.beginPath(); ctx.moveTo(-sw / 2, 0); ctx.lineTo(sw / 2, 0); ctx.stroke();
    } else {
      const rad = sh.shapeKind === "pill" ? Math.min(sw, shH) / 2 : sh.cornerRadius * unitScale;
      ctx.beginPath(); ctx.roundRect(-sw / 2, -shH / 2, sw, shH, rad);
      if (fill !== "transparent") { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke !== "transparent") { ctx.strokeStyle = stroke; ctx.lineWidth = Math.max(1, sh.strokeWidth * unitScale); ctx.stroke(); }
    }
    ctx.restore();
    return;
  }

  if ((el.kind === "image" || el.kind === "icon") && el.image) {
    const imgEl = images.get(el.image.url);
    if (!imgEl || getDim(imgEl)[0] <= 0 || baseOpacity <= 0.004 || effExitAlpha <= 0.004) return;
    const im = el.image;
    const tintHex = im.tintKey && im.tintKey !== "none" ? cfg.colors[im.tintKey] : undefined;
    const proc = getProcessedRaster(imgEl, im.url, caches, {
      grayscale: im.grayscale,
      contrast: im.contrast,
      brightness: im.brightness,
      cropZoom: im.cropZoom,
      panX: im.panX,
      panY: im.panY,
      feather: im.feather,
      tintHex,
      tintStrength: im.tintStrength,
    });
    const bw = el.kind === "icon" ? minSide * el.layout.w * el.layout.scale : el.layout.w * el.layout.scale * W;
    const bh = el.kind === "icon" ? bw : el.layout.h * el.layout.scale * H;
    const ir = proc.width / Math.max(1, proc.height);
    let dw = bw, dh = bw / ir;
    if (dh > bh) { dh = bh; dw = bh * ir; }
    const imgBlur = (im.blur || 0) * unitScale + totalBlur;

    ctx.save();
    ctx.globalCompositeOperation = (im.blendMode || "normal") as GlobalCompositeOperation;
    ctx.globalAlpha = Math.max(0, Math.min(1, (im.opacity / 100) * baseOpacity * (inExitGroup ? 1 : effExitAlpha)));
    if (imgBlur > 0.25) ctx.filter = `blur(${imgBlur.toFixed(1)}px)`;
    ctx.translate(el.layout.x * W + offX + driftX, el.layout.y * H + offY + floatY + driftY);
    if (Math.abs(rotDeg) > 0.01) ctx.rotate((rotDeg * Math.PI) / 180);
    ctx.scale(scIn, scIn);
    if (im.shadowOpacity > 0) {
      ctx.shadowColor = `rgba(0,0,0,${Math.min(0.65, (im.shadowOpacity / 100) * 0.62).toFixed(3)})`;
      ctx.shadowBlur = 24 * unitScale;
      ctx.shadowOffsetY = 14 * unitScale;
    }
    ctx.drawImage(proc, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
    return;
  }

  if (el.kind === "path" && el.path) {
    const pp = el.path;
    const pts = (pp.points || []).map(([px, py]) => [px * W, py * H] as [number, number]);
    if (pts.length < 2 || effExitAlpha <= 0.004) return;
    const lw = Math.max(1.5, pp.strokeWidth * W);
    const col = resolveKitColor(cfg.colors, pp.colorKey);
    const segTiming = pp.segments || [];
    const buildCurve = (x0: number, y0: number, x1: number, y1: number, frac: number) => {
      const bend = Math.max(0.05, Math.min(1, pp.cornerRadius));
      const mx = (x0 + x1) * 0.5;
      const cx1 = x0 + (mx - x0) * (1 - bend * 0.25);
      const cx2 = x1 - (x1 - mx) * (1 - bend * 0.25);
      const steps = 28;
      const endStep = Math.max(1, Math.round(steps * Math.max(0, Math.min(1, frac))));
      ctx.beginPath();
      for (let s = 0; s <= endStep; s++) {
        const u = s / steps;
        const omt = 1 - u;
        const bx = omt * omt * omt * x0 + 3 * omt * omt * u * cx1 + 3 * omt * u * u * cx2 + u * u * u * x1;
        const by = omt * omt * omt * y0 + 3 * omt * omt * u * y0 + 3 * omt * u * u * y1 + u * u * u * y1;
        if (s === 0) ctx.moveTo(bx, by); else ctx.lineTo(bx, by);
      }
      ctx.stroke();
    };

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, (pp.opacity / 100) * (inExitGroup ? 1 : effExitAlpha)));
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (pp.shadowOpacity && pp.shadowOpacity > 0) {
      ctx.shadowColor = `rgba(0,0,0,${Math.min(0.6, pp.shadowOpacity / 100).toFixed(3)})`;
      ctx.shadowBlur = (pp.shadowBlur || 0.01) * W;
      ctx.shadowOffsetX = (pp.shadowOffsetX || 0) * W;
      ctx.shadowOffsetY = (pp.shadowOffsetY || 0) * H;
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const segCfg = segTiming.find((s) => s.from === i + 1 && s.to === i + 2);
      let frac = 1;
      if (pp.drawOn && segCfg) {
        frac = easeVal((t - segCfg.start) / Math.max(0.05, segCfg.dur), easing);
      } else if (pp.drawOn) {
        frac = easeVal((t - Math.max(0, a.delay + i * 0.45)) / Math.max(0.05, a.dur), easing);
      }
      if (frac > 0.01) buildCurve(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], frac);
    }
    ctx.restore();
    return;
  }

  if (el.kind === "dot" && el.dot) {
    const dp = el.dot;
    if (t < a.delay || effExitAlpha <= 0.004) return;
    const rawP = Math.max(0, Math.min(1, (t - Math.max(0, a.delay)) / Math.max(0.05, a.dur)));
    let pop = easeVal(rawP, easing);
    if (a.overshoot && a.overshoot > 1 && rawP < 1) {
      pop = rawP < 0.72
        ? (rawP / 0.72) * a.overshoot
        : a.overshoot + (1 - a.overshoot) * ((rawP - 0.72) / 0.28);
    }
    const r = Math.max(10, (Math.min(el.layout.w * W, el.layout.h * H) * 0.28) * (el.layout.scale || 1));
    const col = resolveKitColor(cfg.colors, dp.colorKey);
    const style = dp.style || "solid";
    ctx.save();
    ctx.translate(el.layout.x * W, el.layout.y * H);
    ctx.scale(Math.max(0.01, pop), Math.max(0.01, pop));
    ctx.globalAlpha = Math.max(0, Math.min(1, (dp.opacity / 100) * Math.min(1, rawP * 2.2) * (inExitGroup ? 1 : effExitAlpha)));
    if (dp.shadowOpacity && dp.shadowOpacity > 0) {
      ctx.shadowColor = `rgba(0,0,0,${Math.min(0.65, dp.shadowOpacity / 100).toFixed(3)})`;
      ctx.shadowBlur = (dp.shadowBlur || 0.025) * minSide;
      ctx.shadowOffsetX = (dp.shadowOffsetX || 0) * W;
      ctx.shadowOffsetY = (dp.shadowOffsetY || 0) * H;
    }

    if (style === "glow") {
      const g = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 1.9);
      g.addColorStop(0, col);
      g.addColorStop(0.55, col);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.save(); ctx.shadowBlur = 0; ctx.globalAlpha *= 0.45; ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, r * 1.9, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2); ctx.fill();
    } else if (style === "ring") {
      ctx.fillStyle = cfg.colors.bg;
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(4, r * 0.34);
      ctx.beginPath(); ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    } else if (style === "diamond") {
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = col;
      ctx.fillRect(-r * 0.78, -r * 0.78, r * 1.56, r * 1.56);
      ctx.rotate(-Math.PI / 4);
    } else {
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    }

    const txt = dp.label?.trim() || (style === "numbered" && el.stopIndex ? String(el.stopIndex) : "");
    if (txt) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = style === "ring" ? col : cfg.colors.bg;
      ctx.font = `800 ${(r * 0.92).toFixed(1)}px "Montserrat", "Inter", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(txt.slice(0, 3), 0, 1);
    }
    ctx.restore();
    return;
  }

  if (el.kind === "text" && el.text && a.reveal === "word") {
    const tx = el.text;
    const l1 = (tx.line1 || "").trim();
    const l2 = (tx.line2 || "").trim();
    if (!l1 && !l2) return;
    const sc = el.layout.scale || 1;
    const boxW = Math.max(120, el.layout.w * W * sc);
    const mainPx = Math.max(14, (cfg.aspectKey === "9:16" ? H * 0.022 : H * 0.030) * sc * tx.line1Size);
    const subPx = Math.max(11, mainPx * tx.line2Size);
    const col = resolveKitColor(cfg.colors, tx.colorKey, tx.colorOverride);
    const lsCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
    const startX = tx.align === "center" ? el.layout.x * W - boxW / 2 : el.layout.x * W;
    const startOp = (a.wordStartOpacity ?? 30) / 100;
    const stag = Math.max(0.02, a.stagger || 0.08);

    ctx.save();
    ctx.font = `${tx.line1Weight} ${mainPx.toFixed(1)}px "${tx.fontFamily || "Inter"}", sans-serif`;
    if ("letterSpacing" in lsCtx) lsCtx.letterSpacing = `${tx.letterSpacing.toFixed(3)}em`;
    const mainLines = wrapTextLines(ctx, l1, boxW);
    const mainStep = mainPx * 1.18;

    ctx.font = `${tx.line2Weight} ${subPx.toFixed(1)}px "${tx.fontFamily || "Inter"}", sans-serif`;
    const subLines = l2 ? wrapTextLines(ctx, l2, boxW) : [];
    const subStep = subPx * 1.32;
    const gapPx = mainPx * Math.max(0.2, tx.lineGap);
    const totalH = mainLines.length * mainStep + (subLines.length ? gapPx + subLines.length * subStep : 0);
    let curY = el.layout.y * H - totalH / 2 + mainStep * 0.5;

    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.font = `${tx.line1Weight} ${mainPx.toFixed(1)}px "${tx.fontFamily || "Inter"}", sans-serif`;
    let wordIdx = 0;
    mainLines.forEach((ln) => {
      let wx = startX;
      const lineWords = ln.split(" ");
      lineWords.forEach((w) => {
        const wP = easeVal((t - (a.delay + wordIdx * stag)) / Math.max(0.05, a.dur), easing);
        wordIdx += 1;
        const finalA = Math.max(0, Math.min(1, (tx.opacity / 100) * (tx.line1Opacity / 100) * (startOp + (1 - startOp) * wP) * (inExitGroup ? 1 : effExitAlpha)));
        if (t >= a.delay - 0.05 && finalA > 0.004) {
          const wBlur = (1 - wP) * Math.max(0, a.fromBlur) * unitScale + effExitBlur;
          ctx.save();
          ctx.globalAlpha = finalA;
          if (wBlur > 0.25) ctx.filter = `blur(${wBlur.toFixed(1)}px)`;
          ctx.fillStyle = col;
          ctx.fillText(w, wx, curY + (1 - wP) * (a.fromOffsetY || 0.02) * H);
          ctx.restore();
        }
        wx += ctx.measureText(w + " ").width;
      });
      curY += mainStep;
    });

    if (subLines.length) {
      curY += gapPx;
      const subP = easeVal((t - (a.delay + (a.subDelay ?? 0.5))) / Math.max(0.05, a.subDur ?? 0.7), easing);
      if (subP > 0.005) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, (tx.opacity / 100) * (tx.line2Opacity / 100) * subP * (inExitGroup ? 1 : effExitAlpha)));
        const sBlur = (1 - subP) * Math.max(0, a.fromBlur * 0.6) * unitScale + effExitBlur;
        if (sBlur > 0.25) ctx.filter = `blur(${sBlur.toFixed(1)}px)`;
        ctx.fillStyle = col;
        ctx.font = `${tx.line2Weight} ${subPx.toFixed(1)}px "${tx.fontFamily || "Inter"}", sans-serif`;
        subLines.forEach((ln) => {
          ctx.fillText(ln, startX, curY + (1 - subP) * 10 * unitScale);
          curY += subStep;
        });
        ctx.restore();
      }
    }
    ctx.restore();
    return;
  }

  if (el.kind === "text" && el.text) {
    const tx = el.text;
    const l1 = (tx.line1 || "").trim();
    const l2 = (tx.line2 || "").trim();
    if (!l1 && !l2) return;
    const cx = el.layout.x * W;
    const cy = el.layout.y * H;
    const sc = el.layout.scale || 1;
    const basePx2 = cfg.aspectKey === "9:16" ? H * 0.052 : cfg.aspectKey === "4:5" ? H * 0.068 : H * 0.084;
    const px2 = Math.max(14, basePx2 * sc * tx.line2Size);
    const px1 = Math.max(10, px2 * 0.42 * tx.line1Size);
    const gap = px2 * Math.max(0.04, tx.lineGap);
    const hasBoth = Boolean(l1 && l2);
    const y1 = hasBoth ? cy - px2 * 0.46 - gap * 0.42 : cy;
    const y2 = hasBoth ? cy + px1 * 0.46 + gap * 0.35 : cy;
    const col = resolveKitColor(cfg.colors, tx.colorKey, tx.colorOverride);
    const lsCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
    const lineStag = Math.max(0, a.stagger || 0);

    const drawLine = (text: string, y: number, px: number, wt: number, lineAlpha: number, ls: number, delayOff: number) => {
      const lp = easeVal((t - Math.max(0, a.delay + delayOff)) / Math.max(0.05, a.dur), easing);
      const lBaseOp = a.fromOpacity + (1 - a.fromOpacity) * lp;
      const finalA = Math.max(0, Math.min(1, (tx.opacity / 100) * (lineAlpha / 100) * lBaseOp * (inExitGroup ? 1 : effExitAlpha)));
      if (finalA <= 0.004) return;
      const lBlur = (1 - lp) * Math.max(0, a.fromBlur) * unitScale + effExitBlur;
      const lOffY = (1 - lp) * (a.fromOffsetY || 0) * H;
      const lOffX = (1 - lp) * (a.fromOffsetX || 0) * W;
      const lRotDeg = (el.layout.rotation || 0) + (1 - lp) * (a.fromRotate || 0);
      const lScIn = a.fromScale + (1 - a.fromScale) * lp;
      ctx.save();
      ctx.globalAlpha = finalA;
      if (lBlur > 0.25) ctx.filter = `blur(${lBlur.toFixed(1)}px)`;
      ctx.fillStyle = col;
      ctx.textAlign = tx.align;
      ctx.textBaseline = "middle";
      ctx.font = `${wt} ${px.toFixed(1)}px "${tx.fontFamily || "Montserrat"}", "Inter", sans-serif`;
      if ("letterSpacing" in lsCtx) lsCtx.letterSpacing = `${ls.toFixed(3)}em`;
      ctx.translate(cx + lOffX, y + lOffY);
      if (Math.abs(lRotDeg) > 0.01) ctx.rotate((lRotDeg * Math.PI) / 180);
      if (Math.abs(lScIn - 1) > 0.005) ctx.scale(lScIn, lScIn);
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };

    if (l1) drawLine(l1, y1, px1, tx.line1Weight, tx.line1Opacity, tx.letterSpacing * 0.45, 0);
    if (l2) drawLine(l2, y2, px2, tx.line2Weight, tx.line2Opacity, tx.letterSpacing, hasBoth ? lineStag : 0);
    return;
  }

  if (el.kind === "bullets" && el.bullets) {
    const bl = el.bullets;
    const lines = getBulletLines(bl.items);
    if (!lines.length || effExitAlpha <= 0.004) return;
    const sc = el.layout.scale || 1;
    const basePx = cfg.aspectKey === "16:9" ? H * 0.052 : cfg.aspectKey === "9:16" ? H * 0.028 : H * 0.038;
    const fontPx = Math.max(13, basePx * sc * bl.fontSize);
    const stepY = fontPx * (1.2 + bl.lineGap);
    const totalH = (lines.length - 1) * stepY;
    const startY = el.layout.y * H - totalH / 2;
    const textCol = resolveKitColor(cfg.colors, bl.colorKey);
    const markerCol = resolveKitColor(cfg.colors, bl.colorKey, bl.markerColorOverride);
    const markerR = fontPx * 0.42;
    const markerGap = fontPx * 0.9;
    const lsCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string };

    ctx.font = `${bl.fontWeight} ${fontPx.toFixed(1)}px "${bl.fontFamily || "Montserrat"}", "Inter", sans-serif`;
    if ("letterSpacing" in lsCtx) lsCtx.letterSpacing = `${bl.letterSpacing.toFixed(3)}em`;
    ctx.textBaseline = "middle";

    const maxTextW = Math.max(...lines.map((ln) => ctx.measureText(ln).width), 40);
    const blockW = maxTextW + markerR * 2 + markerGap;
    const leftAnchorX = el.layout.x * W - blockW / 2;

    lines.forEach((ln, idx) => {
      const bStart = Math.max(0, a.delay) + idx * Math.max(0, a.stagger || 0);
      const bp = easeVal((t - bStart) / Math.max(0.05, a.dur), easing);
      if (bp <= 0.004) return;
      const ly = startY + idx * stepY + (1 - bp) * (a.fromOffsetY || 0.012) * H;
      const bBlur = (1 - bp) * Math.max(0, a.fromBlur) * unitScale + effExitBlur;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, (bl.opacity / 100) * bp * (inExitGroup ? 1 : effExitAlpha)));
      if (bBlur > 0.25) ctx.filter = `blur(${bBlur.toFixed(1)}px)`;

      let mX = leftAnchorX + markerR;
      let textX = leftAnchorX + markerR * 2 + markerGap;
      if (bl.align === "center") {
        const lw = ctx.measureText(ln).width;
        const rowW = lw + markerR * 2 + markerGap;
        mX = el.layout.x * W - rowW / 2 + markerR;
        textX = mX + markerR + markerGap;
      }
      drawBulletMarker(ctx, bl.markerStyle, mX, ly, markerR, markerCol);
      ctx.fillStyle = textCol;
      ctx.textAlign = "left";
      ctx.fillText(ln, textX, ly);
      ctx.restore();
    });
  }
}

export function renderMonoKitFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  cfg: MonoKitConfig,
  rawTimeSec: number,
  images: Map<string, RasterSource>,
  caches: MonoKitCaches
) {
  const tl = computeMonoKitTimeline(cfg);
  const clampedRaw = cfg.timing.loop ? rawTimeSec % tl.total : Math.max(0, Math.min(tl.total, rawTimeSec));
  // Auto-scale internal animation timeline whenever manualDuration differs from natural camera/stop length
  const camNaturalEnd = cfg.camera?.keyframes?.length
    ? Math.max(...cfg.camera.keyframes.map((k) => k.t)) + Math.max(0.2, cfg.timing.holdDur) + (cfg.timing.exit.on ? cfg.timing.exit.dur : 0)
    : tl.total;
  const timeScale = cfg.camera?.keyframes?.length && tl.total > 0.2 ? camNaturalEnd / tl.total : 1;
  const t = clampedRaw * timeScale;
  const effTotal = camNaturalEnd;
  const effExitStart = cfg.timing.exit.on ? Math.max(0.1, effTotal - Math.max(0.05, cfg.timing.exit.dur)) : effTotal;
  const minSide = Math.min(W, H);
  const unitScale = minSide / 1080;

  const ex = cfg.timing.exit;
  const pExit = ex.on && t > effExitStart
    ? easeVal((t - effExitStart) / Math.max(0.05, effTotal - effExitStart), cfg.timing.easing)
    : 0;
  const exitAlpha = ex.mode === "blurOut" ? Math.max(0, 1 - pExit * 0.94) : Math.max(0, 1 - pExit);
  const exitBlur = pExit * Math.max(0, ex.blur) * unitScale;

  // --- 1. BASE BACKDROP & RADIAL VIGNETTE ---
  ctx.save();
  ctx.fillStyle = cfg.colors.bg;
  ctx.fillRect(0, 0, W, H);

  if (cfg.background.vignetteOpacity > 0) {
    const vg = ctx.createRadialGradient(W * 0.5, H * 0.5, minSide * 0.24, W * 0.5, H * 0.5, Math.hypot(W, H) * 0.56);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, cfg.colors.grid);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, (cfg.background.vignetteOpacity / 100) * 0.85));
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // --- 1A. OPTIONAL MASTER-COLOR GRADIENT WASH ---
  if (cfg.background.gradOn && (cfg.background.gradOpacity ?? 0) > 0) {
    const gCol = resolveKitColor(cfg.colors, cfg.background.gradColorKey || "accent");
    const gStyle = cfg.background.gradStyle || "radial";
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, (cfg.background.gradOpacity ?? 0) / 100));
    let grad: CanvasGradient;
    if (gStyle === "bottom") {
      grad = ctx.createLinearGradient(0, H, 0, H * 0.06);
      grad.addColorStop(0, gCol);
      grad.addColorStop(1, "rgba(0,0,0,0)");
    } else if (gStyle === "topLeft") {
      grad = ctx.createRadialGradient(W * 0.14, H * 0.14, 0, W * 0.2, H * 0.2, Math.hypot(W, H) * 0.72);
      grad.addColorStop(0, gCol);
      grad.addColorStop(1, "rgba(0,0,0,0)");
    } else if (gStyle === "diagonal") {
      grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, gCol);
      grad.addColorStop(0.55, "rgba(0,0,0,0)");
      grad.addColorStop(1, gCol);
    } else {
      grad = ctx.createRadialGradient(W * 0.5, H * 0.48, minSide * 0.06, W * 0.5, H * 0.5, Math.hypot(W, H) * 0.58);
      grad.addColorStop(0, gCol);
      grad.addColorStop(1, "rgba(0,0,0,0)");
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // --- 1A.5. OPTIONAL PAPER / GRAIN TEXTURE ---
  if (cfg.background.textureOn && (cfg.background.textureOpacity ?? 0) > 0) {
    const pat = ctx.createPattern(getPaperTexTile(caches), "repeat");
    if (pat) {
      ctx.save();
      ctx.globalCompositeOperation = "multiply";
      ctx.globalAlpha = Math.max(0, Math.min(0.45, ((cfg.background.textureOpacity || 0) / 100) * 0.65));
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  // --- 1B. OPTIONAL BG-IMG SLOT ---
  const bgImg = images.get(cfg.background.bgImgUrl);
  if (cfg.background.bgImgOn && bgImg && getDim(bgImg)[0] > 0 && cfg.background.bgImgOpacity > 0) {
    const procBg = getProcessedRaster(bgImg, cfg.background.bgImgUrl, caches, {
      grayscale: cfg.background.bgImgGrayscale,
      contrast: 1.0,
      brightness: 1.0,
      cropZoom: 1.0,
      panX: 0,
      panY: 0,
    });
    const ir = procBg.width / Math.max(1, procBg.height);
    let dw = W, dh = W / ir;
    if (dh < H) { dh = H; dw = H * ir; }
    ctx.save();
    const bgExitA = ex.affectsGrid ? exitAlpha : 1;
    ctx.globalAlpha = Math.max(0, Math.min(1, (cfg.background.bgImgOpacity / 100) * bgExitA));
    const bBlur = cfg.background.bgImgBlur * unitScale + (ex.affectsGrid ? exitBlur : 0);
    if (bBlur > 0.25) ctx.filter = `blur(${bBlur.toFixed(1)}px)`;
    ctx.drawImage(procBg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();
  }

  // --- 1C. DASHED RECTANGLE GRID ---
  const gridExitA = cfg.background.gridFadeOnExit && ex.affectsGrid ? exitAlpha : 1;
  const gridExitB = cfg.background.gridFadeOnExit && ex.affectsGrid ? exitBlur : 0;
  drawDashedGrid(ctx, W, H, cfg, unitScale, gridExitA, gridExitB);

  // Split elements into exit-affected group vs always-sharp/ignored group (e.g. corner icons)
  const sorted = [...cfg.elements].sort((a, b) => a.zIndex - b.zIndex);
  const exitGroup = sorted.filter((el) => !el.ignoreExit && (el.kind !== "icon" || ex.affectsIcons));
  const staticGroup = sorted.filter((el) => el.ignoreExit || (el.kind === "icon" && !ex.affectsIcons));

  // Optional follow-path camera transform (e.g. Path Stops)
  const camState = resolveCameraAtTime(cfg, t);
  const hasCam = Boolean(cfg.camera?.followPath && cfg.camera.keyframes?.length);
  if (hasCam) {
    ctx.save();
    ctx.translate(W * 0.5, H * 0.5);
    ctx.scale(camState.zoom, camState.zoom);
    ctx.translate(-camState.cx * W, -camState.cy * H);
  }

  // --- 2. FOREGROUND EXIT GROUP ---
  if (pExit > 0.001 && ex.mode === "glitchFade") {
    if (!caches.scratch) caches.scratch = document.createElement("canvas");
    const sc = caches.scratch;
    if (sc.width !== W || sc.height !== H) { sc.width = W; sc.height = H; }
    const sctx = sc.getContext("2d")!;
    sctx.clearRect(0, 0, W, H);
    exitGroup.forEach((el) => drawElement(sctx, W, H, cfg, el, t, unitScale, minSide, images, caches, 1, 0, true));

    if (exitAlpha > 0.004) {
      const seed = Math.floor(t * 24) + 1;
      const hash = (n: number) => {
        const s = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453;
        return s - Math.floor(s);
      };
      const pulseZoom = 1 + Math.sin(pExit * Math.PI) * 0.09;
      const glitchAmt = Math.sin(Math.min(1, pExit * 1.15) * Math.PI) * (0.45 + 0.55 * pExit);

      ctx.save();
      ctx.globalAlpha = exitAlpha;
      ctx.translate(W * 0.5, H * 0.5);
      ctx.scale(pulseZoom, pulseZoom);
      ctx.translate(-W * 0.5, -H * 0.5);
      if (exitBlur > 0.25) ctx.filter = `blur(${(exitBlur * 0.65).toFixed(1)}px)`;

      const strips = 10;
      const stripH = Math.ceil(H / strips);
      for (let i = 0; i < strips; i++) {
        const sy = i * stripH;
        const sh = Math.min(stripH, H - sy);
        if (sh <= 0) continue;
        const jump = hash(i) > 0.52 ? (hash(i + 19) - 0.5) * 90 * unitScale * glitchAmt : 0;
        ctx.drawImage(sc, 0, sy, W, sh, jump, sy, W, sh);
      }

      ctx.filter = "none";
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = exitAlpha * 0.28 * glitchAmt;
      const shiftX = (hash(99) - 0.5) * 34 * unitScale;
      ctx.drawImage(sc, shiftX, 0);

      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = Math.min(0.68, pExit * 0.72);
      ctx.fillStyle = cfg.colors.bg;
      const step = Math.max(4, Math.round(6 * unitScale));
      const barH = Math.max(1, Math.round(step * 0.48));
      for (let y = 0; y < H; y += step) {
        ctx.fillRect(0, y, W, barH);
      }
      ctx.restore();
    }
  } else {
    const useGroupTransform = pExit > 0.001 && (ex.mode === "rotateFade" || ex.mode === "slideDown" || ex.mode === "slideLeft" || ex.mode === "zoomInFade");
    if (useGroupTransform) {
      if (exitAlpha > 0.004) {
        ctx.save();
        ctx.globalAlpha = exitAlpha;
        if (exitBlur > 0.25) ctx.filter = `blur(${exitBlur.toFixed(1)}px)`;
        if (ex.mode === "rotateFade") {
          ctx.translate(W * 0.5, H * 0.5);
          ctx.rotate((pExit * (ex.rotateDeg ?? 90) * Math.PI) / 180);
          ctx.scale(1 - pExit * 0.08, 1 - pExit * 0.08);
          ctx.translate(-W * 0.5, -H * 0.5);
        } else if (ex.mode === "slideDown") {
          ctx.translate(0, pExit * H * 0.35);
        } else if (ex.mode === "slideLeft") {
          ctx.translate(-pExit * W * 0.4, 0);
        } else if (ex.mode === "zoomInFade") {
          ctx.translate(W * 0.5, H * 0.5);
          ctx.scale(1 + pExit * 0.35, 1 + pExit * 0.35);
          ctx.translate(-W * 0.5, -H * 0.5);
        }
        exitGroup.forEach((el) => drawElement(ctx, W, H, cfg, el, t, unitScale, minSide, images, caches, 1, 0, true));
        ctx.restore();
      }
    } else {
      exitGroup.forEach((el) => drawElement(ctx, W, H, cfg, el, t, unitScale, minSide, images, caches, exitAlpha, exitBlur, false));
    }
  }

  // --- 3. ELEMENTS EXEMPT FROM EXIT (e.g. rotating corner icons) ---
  staticGroup.forEach((el) => drawElement(ctx, W, H, cfg, el, t, unitScale, minSide, images, caches, 1, 0, false));
  if (hasCam) ctx.restore();

  // --- 4. OPTIONAL OPENING / CLOSING MASK BARS ---
  if (cfg.maskBars?.on && cfg.maskBars.startHeight > 0) {
    const m = cfg.maskBars;
    let frac = 0;
    if (m.mode === "open") {
      const p = easeVal(t / Math.max(0.05, m.dur), cfg.timing.easing);
      frac = m.startHeight * (1 - p);
    } else {
      const pClose = t > effExitStart ? easeVal((t - effExitStart) / Math.max(0.05, m.dur), cfg.timing.easing) : 0;
      const pOpen = easeVal(t / Math.max(0.05, m.dur), cfg.timing.easing);
      frac = Math.max(m.startHeight * (1 - pOpen), m.startHeight * pClose);
    }
    if (frac > 0.001) {
      const barH = Math.round(H * frac);
      ctx.fillStyle = cfg.colors.text;
      ctx.fillRect(0, 0, W, barH);
      ctx.fillRect(0, H - barH, W, barH);
    }
  }
  ctx.restore();
}
