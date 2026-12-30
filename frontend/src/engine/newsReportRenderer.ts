import type { NewsReportAnnotation, NewsReportConfig, NewsReportElementKey, NewsReportImgSlot } from "../types/scene";
import { computeNewsReportTimeline } from "./newsReportDefaults";

type RasterSource = HTMLImageElement | HTMLCanvasElement;

function getDim(src: RasterSource): [number, number] {
  if (src instanceof HTMLImageElement) return [src.naturalWidth || src.width, src.naturalHeight || src.height];
  return [src.width, src.height];
}

function easeVal(t: number, mode: NewsReportConfig["animation"]["easing"]): number {
  const x = Math.max(0, Math.min(1, t));
  switch (mode) {
    case "easeInOut":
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

function hash(seed: number, n: number): number {
  const s = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function hexToRgb(hex: string): [number, number, number] {
  const h = (hex || "#D62828").replace("#", "").trim();
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0");
  const n = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(n)) return [214, 40, 40];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export interface NewsReportCaches {
  processed: Map<string, HTMLCanvasElement>;
  paperTile?: HTMLCanvasElement;
  htCanvas?: HTMLCanvasElement;
}

export function createNewsReportCaches(): NewsReportCaches {
  return { processed: new Map() };
}

function getPaperTile(caches: NewsReportCaches): HTMLCanvasElement {
  if (caches.paperTile) return caches.paperTile;
  const sz = 192;
  const c = document.createElement("canvas");
  c.width = sz; c.height = sz;
  const ctx = c.getContext("2d")!;
  const id = ctx.createImageData(sz, sz);
  const d = id.data;
  let s = 4219;
  for (let i = 0; i < d.length; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const v = 180 + ((s >>> 25) & 63);
    d[i] = v; d[i + 1] = v - 3; d[i + 2] = v - 10; d[i + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  // Tiny subtle paper fibers
  ctx.strokeStyle = "rgba(90,72,50,0.08)";
  ctx.lineWidth = 0.8;
  for (let i = 0; i < 42; i++) {
    const x = hash(7, i) * sz, y = hash(13, i) * sz;
    const ang = hash(19, i) * Math.PI * 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(ang) * 14, y + Math.sin(ang) * 14); ctx.stroke();
  }
  caches.paperTile = c;
  return c;
}

function drawPlaceholderCutout(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  label: string,
  outlineCol: string,
  inkCol: string,
  outlineW: number,
  unitScale: number
) {
  const rad = Math.min(w, h) * 0.06;
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,0.52)";
  ctx.strokeStyle = outlineW > 0 ? outlineCol : inkCol;
  ctx.lineWidth = Math.max(1.5, (outlineW || 2) * unitScale);
  ctx.setLineDash([Math.max(5, 9 * unitScale), Math.max(4, 7 * unitScale)]);
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, rad);
  ctx.fill();
  ctx.stroke();
  ctx.setLineDash([]);

  // Minimal geometric image icon
  const sz = Math.max(18, Math.min(w, h) * 0.24);
  const iy = -sz * 0.22;
  ctx.strokeStyle = inkCol;
  ctx.fillStyle = inkCol;
  ctx.globalAlpha = 0.72;
  ctx.lineWidth = Math.max(1.5, 2.2 * unitScale);
  ctx.beginPath();
  ctx.roundRect(-sz * 0.62, iy - sz * 0.42, sz * 1.24, sz * 0.84, sz * 0.12);
  ctx.stroke();
  ctx.beginPath(); ctx.arc(-sz * 0.24, iy - sz * 0.14, sz * 0.11, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-sz * 0.46, iy + sz * 0.30); ctx.lineTo(-sz * 0.08, iy - sz * 0.02);
  ctx.lineTo(sz * 0.14, iy + sz * 0.18); ctx.lineTo(sz * 0.32, iy + sz * 0.02);
  ctx.lineTo(sz * 0.48, iy + sz * 0.30); ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 0.92;
  ctx.font = `700 ${Math.max(11, Math.min(30, sz * 0.34)).toFixed(1)}px "JetBrains Mono", "Montserrat", sans-serif`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(label, 0, sz * 0.56);
  ctx.restore();
}

function drawPenTipCursor(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, unitScale: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.62);
  const s = Math.max(0.7, unitScale);
  ctx.fillStyle = "#1f2937";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.6 * s;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-8 * s, -20 * s);
  ctx.lineTo(8 * s, -20 * s);
  ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = color;
  ctx.fillRect(-7 * s, -48 * s, 14 * s, 28 * s);
  ctx.strokeRect(-7 * s, -48 * s, 14 * s, 28 * s);
  ctx.restore();
}

function drawMarkerBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  progress: number,
  color: string,
  cfg: NewsReportConfig,
  seed: number,
  unitScale: number
) {
  const p = Math.max(0, Math.min(1, progress));
  if (p <= 0.005) return;
  const m = cfg.marker;
  const rough = (m.roughness / 100) * 6 * unitScale;
  const wob = (m.wobble / 100) * 4 * unitScale;
  const segs = 12;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x - 10 * unitScale, y - 20 * unitScale, (w + 20 * unitScale) * p, h + 40 * unitScale);
  ctx.clip();

  const buildPath = (offSeed: number, dy: number) => {
    ctx.beginPath();
    for (let i = 0; i <= segs; i++) {
      const fx = i / segs;
      const px = x + w * fx + (i === 0 ? -4 * unitScale : i === segs ? 4 * unitScale : 0);
      const py = y + dy + (hash(offSeed, i) - 0.5) * (rough + wob);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    for (let i = segs; i >= 0; i--) {
      const fx = i / segs;
      const px = x + w * fx + (i === 0 ? -6 * unitScale : i === segs ? 2 * unitScale : 0);
      const py = y + h + dy + (hash(offSeed + 23, i) - 0.5) * (rough + wob);
      ctx.lineTo(px, py);
    }
    ctx.closePath();
  };

  ctx.globalAlpha = Math.max(0.15, Math.min(1, m.opacity / 100));
  if (m.feather > 0) {
    ctx.shadowColor = color;
    ctx.shadowBlur = (m.feather / 100) * 14 * unitScale;
  }
  ctx.fillStyle = color;
  buildPath(seed, 0);
  ctx.fill();

  // Darker second pass simulating overlapping marker strokes
  if (m.overlapDarken > 0) {
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = (m.overlapDarken / 100) * 0.28;
    buildPath(seed + 41, 1.5 * unitScale);
    ctx.fill();
  }

  // Dry-brush ink streaks inside bar
  if (m.inkTexture > 0) {
    ctx.globalCompositeOperation = "destination-out";
    ctx.globalAlpha = (m.inkTexture / 100) * 0.24;
    ctx.fillStyle = "#000";
    for (let i = 0; i < 6; i++) {
      const sy = y + hash(seed + 71, i) * h;
      const sx = x + hash(seed + 83, i) * w * 0.3;
      const sw = w * (0.35 + hash(seed + 97, i) * 0.65);
      ctx.fillRect(sx, sy, sw, Math.max(0.8, 1.4 * unitScale));
    }
  }
  ctx.restore();

  if (m.penCursorOn && p > 0.02 && p < 0.98) {
    drawPenTipCursor(ctx, x + w * p, y + h * 0.52, color, unitScale);
  }
}

function getProcessedImage(
  src: RasterSource,
  url: string,
  caches: NewsReportCaches,
  slot: NewsReportImgSlot,
  opts: { grayscale: number; tintHex?: string; tintStrength?: number; outlineW?: number; outlineCol?: string }
): HTMLCanvasElement {
  const key = [
    url, slot.cropZoom.toFixed(2), slot.panX.toFixed(2), slot.panY.toFixed(2),
    slot.brightness.toFixed(2), slot.contrast.toFixed(2),
    opts.grayscale, opts.tintHex || "", opts.tintStrength || 0, opts.outlineW || 0, opts.outlineCol || "",
  ].join("|");
  const hit = caches.processed.get(key);
  if (hit) return hit;

  const [iw, ih] = getDim(src);
  const maxSide = 1100;
  const s = Math.min(1, maxSide / Math.max(1, iw || 300, ih || 300));
  const cw = Math.max(24, Math.round((iw || 300) * s));
  const ch = Math.max(24, Math.round((ih || 300) * s));
  const pad = Math.ceil((opts.outlineW || 0) * 1.4);
  const c = document.createElement("canvas");
  c.width = cw + pad * 2; c.height = ch + pad * 2;
  const ctx = c.getContext("2d")!;
  const z = Math.max(1, slot.cropZoom || 1);
  const sw = cw * z, sh = ch * z;
  const dx = pad + (cw - sw) / 2 - slot.panX * cw * 0.5;
  const dy = pad + (ch - sh) / 2 - slot.panY * ch * 0.5;

  // Outline ring stamp around transparent silhouette
  if (opts.outlineW && opts.outlineW > 0 && opts.outlineCol) {
    const tmp = document.createElement("canvas");
    tmp.width = c.width; tmp.height = c.height;
    const tctx = tmp.getContext("2d")!;
    tctx.drawImage(src, dx, dy, sw, sh);
    tctx.globalCompositeOperation = "source-in";
    tctx.fillStyle = opts.outlineCol;
    tctx.fillRect(0, 0, tmp.width, tmp.height);
    const steps = 12;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      ctx.drawImage(tmp, Math.cos(a) * opts.outlineW, Math.sin(a) * opts.outlineW);
    }
  }

  // Main subject pass
  const subj = document.createElement("canvas");
  subj.width = c.width; subj.height = c.height;
  const sctx = subj.getContext("2d")!;
  const f = [
    opts.grayscale > 0 ? `grayscale(${(opts.grayscale / 100).toFixed(2)})` : "",
    `brightness(${slot.brightness.toFixed(2)})`,
    `contrast(${slot.contrast.toFixed(2)})`,
  ].filter(Boolean).join(" ");
  if (f) sctx.filter = f;
  sctx.drawImage(src, dx, dy, sw, sh);
  if (opts.tintHex && opts.tintStrength && opts.tintStrength > 0) {
    sctx.filter = "none";
    sctx.globalCompositeOperation = "source-atop";
    sctx.globalAlpha = Math.min(0.88, (opts.tintStrength / 100) * 0.72);
    sctx.fillStyle = opts.tintHex;
    sctx.fillRect(0, 0, subj.width, subj.height);
  }
  ctx.drawImage(subj, 0, 0);

  if (caches.processed.size > 18) {
    const oldest = caches.processed.keys().next().value;
    if (oldest) caches.processed.delete(oldest);
  }
  caches.processed.set(key, c);
  return c;
}

function drawAnnotation(
  ctx: CanvasRenderingContext2D,
  ann: NewsReportAnnotation,
  p: number,
  target: { x: number; y: number; w: number; h: number },
  mImgBox: { x: number; y: number; w: number; h: number },
  color: string,
  seed: number,
  boilAmt: number,
  penCursor: boolean,
  unitScale: number
) {
  if (!ann.on || p <= 0.005) return;
  const lw = Math.max(1.5, ann.strokeWidth * unitScale);
  const b = boilAmt * 4 * unitScale;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  let tipX = target.x, tipY = target.y;

  if (ann.kind === "circle") {
    const cx = target.x + target.w / 2;
    const cy = target.y + target.h / 2;
    const rx = target.w * 0.62;
    const ry = target.h * 0.64;
    const totalPts = 38;
    const drawPts = Math.max(2, Math.round(totalPts * p));
    ctx.beginPath();
    for (let i = 0; i <= drawPts; i++) {
      const ang = -Math.PI * 0.65 + (i / totalPts) * Math.PI * 2.15;
      const j = (hash(seed, i) - 0.5) * b;
      const px = cx + Math.cos(ang) * (rx + j);
      const py = cy + Math.sin(ang) * (ry + j);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      tipX = px; tipY = py;
    }
    ctx.stroke();
  } else if (ann.kind === "underline") {
    const y0 = target.y + target.h + 4 * unitScale;
    const segs = 16;
    const drawS = Math.max(1, Math.round(segs * p));
    ctx.beginPath();
    for (let i = 0; i <= drawS; i++) {
      const fx = i / segs;
      const px = target.x - 4 * unitScale + (target.w + 8 * unitScale) * fx;
      const py = y0 + Math.sin(fx * Math.PI) * 3 * unitScale + (hash(seed + 11, i) - 0.5) * b;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      tipX = px; tipY = py;
    }
    ctx.stroke();
  } else if (ann.kind === "arrow") {
    const x0 = target.x + target.w * 0.25;
    const y0 = target.y + target.h + 12 * unitScale;
    const x2 = mImgBox.x + mImgBox.w * 0.72;
    const y2 = mImgBox.y + mImgBox.h * 0.26;
    const cx = (x0 + x2) / 2 + (hash(seed + 3, 1) - 0.5) * 60 * unitScale;
    const cy = Math.min(y0, y2) - 42 * unitScale;
    const segs = 20;
    const drawS = Math.max(1, Math.round(segs * p));
    ctx.beginPath();
    let pxPrev = x0, pyPrev = y0;
    for (let i = 0; i <= drawS; i++) {
      const tt = i / segs;
      const omt = 1 - tt;
      const px = omt * omt * x0 + 2 * omt * tt * cx + tt * tt * x2 + (hash(seed + 5, i) - 0.5) * b * 0.6;
      const py = omt * omt * y0 + 2 * omt * tt * cy + tt * tt * y2 + (hash(seed + 9, i) - 0.5) * b * 0.6;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      pxPrev = tipX; pyPrev = tipY;
      tipX = px; tipY = py;
    }
    ctx.stroke();
    if (p > 0.85) {
      const ang = Math.atan2(tipY - pyPrev, tipX - pxPrev);
      const hl = 15 * unitScale;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX - Math.cos(ang - 0.55) * hl, tipY - Math.sin(ang - 0.55) * hl);
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX - Math.cos(ang + 0.55) * hl, tipY - Math.sin(ang + 0.55) * hl);
      ctx.stroke();
    }
  } else if (ann.kind === "bracket") {
    const bx = target.x - 10 * unitScale;
    const by0 = target.y;
    const by1 = target.y + target.h;
    ctx.beginPath();
    ctx.moveTo(bx + 10 * unitScale, by0);
    ctx.lineTo(bx, by0 + (by1 - by0) * Math.min(1, p * 1.1));
    if (p > 0.85) ctx.lineTo(bx + 10 * unitScale, by1);
    ctx.stroke();
    tipX = bx; tipY = by0 + (by1 - by0) * p;
  } else if (ann.kind === "star") {
    const cx = target.x + target.w + 18 * unitScale;
    const cy = target.y + target.h * 0.22;
    const r = 16 * unitScale;
    ctx.beginPath();
    for (let i = 0; i <= Math.round(10 * p); i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? r : r * 0.44;
      const px = cx + Math.cos(a) * rr + (hash(seed, i) - 0.5) * b * 0.6;
      const py = cy + Math.sin(a) * rr + (hash(seed + 7, i) - 0.5) * b * 0.6;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      tipX = px; tipY = py;
    }
    ctx.stroke();
  }
  ctx.restore();
  if (penCursor && p > 0.03 && p < 0.97) drawPenTipCursor(ctx, tipX, tipY, color, unitScale);
}

export interface NewsReportHitRect {
  key: Extract<NewsReportElementKey, "mImg" | "sImg" | "heading" | "subheading">;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function getNewsReportHitBoxes(W: number, H: number, cfg: NewsReportConfig): NewsReportHitRect[] {
  const vis = cfg.visibility || {};
  const boxes: NewsReportHitRect[] = [];
  if (vis.mImg !== false) {
    const b = cfg.layout.mImg;
    const w = b.w * b.scale * W, h = b.h * b.scale * H;
    boxes.push({ key: "mImg", label: "m_img (Main)", x: b.x * W - w / 2, y: b.y * H - h / 2, w, h });
  }
  if (cfg.sImg.on && vis.sImg !== false) {
    const s = cfg.layout.sImg;
    const w = s.w * s.scale * W, h = s.h * s.scale * H;
    boxes.push({ key: "sImg", label: "s_img (Secondary)", x: s.x * W - w / 2, y: s.y * H - h / 2, w, h });
  }
  if (vis.heading !== false) {
    const hd = cfg.layout.heading;
    const w = Math.min(W * 0.88, W * (cfg.aspectKey === "9:16" ? 0.84 : 0.46) * hd.scale * cfg.heading.fontSize);
    const h = Math.max(70, H * 0.24 * hd.scale * cfg.heading.fontSize);
    boxes.push({ key: "heading", label: "Heading Bars", x: hd.x * W - w / 2, y: hd.y * H - h / 2, w, h });
  }
  if (cfg.subheading.on && vis.subheading !== false) {
    const sh = cfg.layout.subheading;
    const w = Math.min(W * 0.80, W * (cfg.aspectKey === "9:16" ? 0.78 : 0.42) * sh.scale * cfg.subheading.fontSize);
    const h = Math.max(32, H * 0.065 * sh.scale * cfg.subheading.fontSize);
    boxes.push({ key: "subheading", label: "Subheading", x: sh.x * W - w / 2, y: sh.y * H - h / 2, w, h });
  }
  return boxes;
}

function drawScissorRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cutAmt: number,
  seed: number,
  unitScale: number
) {
  const amp = (cutAmt / 100) * 6 * unitScale;
  ctx.beginPath();
  if (amp < 0.4) {
    ctx.rect(x, y, w, h);
    return;
  }
  const step = Math.max(8, 16 * unitScale);
  const nx = Math.max(4, Math.round(w / step));
  const ny = Math.max(4, Math.round(h / step));
  ctx.moveTo(x, y);
  for (let i = 1; i <= nx; i++) ctx.lineTo(x + (w * i) / nx, y + (i % 2 ? amp : -amp) * (0.6 + 0.4 * hash(seed, i)));
  for (let i = 1; i <= ny; i++) ctx.lineTo(x + w + (i % 2 ? amp : -amp) * (0.6 + 0.4 * hash(seed + 13, i)), y + (h * i) / ny);
  for (let i = nx - 1; i >= 0; i--) ctx.lineTo(x + (w * i) / nx, y + h + (i % 2 ? amp : -amp) * (0.6 + 0.4 * hash(seed + 29, i)));
  for (let i = ny - 1; i >= 0; i--) ctx.lineTo(x + (i % 2 ? -amp : amp) * (0.6 + 0.4 * hash(seed + 47, i)), y + (h * i) / ny);
  ctx.closePath();
}

function drawTapeStrip(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  len: number,
  thick: number,
  rotDeg: number,
  color: string,
  opacity: number,
  seed: number,
  unitScale: number
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((rotDeg * Math.PI) / 180);
  ctx.globalAlpha = Math.max(0.08, Math.min(1, opacity / 100));
  ctx.shadowColor = "rgba(0,0,0,0.22)";
  ctx.shadowBlur = 4 * unitScale;
  ctx.shadowOffsetY = 2 * unitScale;
  ctx.fillStyle = color;
  drawScissorRect(ctx, -len / 2, -thick / 2, len, thick, 55, seed, unitScale);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = Math.max(0.6, unitScale);
  ctx.stroke();
  ctx.restore();
}

function formatBroadcastTimer(fmt: "clock" | "countUp" | "countdown", startSec: number, elapsed: number): string {
  const sec = fmt === "countdown" ? Math.max(0, Math.floor(startSec - elapsed)) : Math.floor(startSec + elapsed);
  const hh = Math.floor(sec / 3600) % 24;
  const mm = Math.floor(sec / 60) % 60;
  const ss = sec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return fmt === "clock" ? `${pad(hh)}:${pad(mm)}:${pad(ss)}` : `${pad(mm)}:${pad(ss)}`;
}

function drawHalftoneRevealMask(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  p: number,
  ht: NonNullable<NewsReportConfig["halftone"]>,
  tintColor: string | null,
  unitScale: number
) {
  if (p >= 0.985) return; // fully revealed — keep crisp source
  const step = Math.max(8, ht.dotGridSize * unitScale);
  const soft = 0.25 + (ht.softness / 100) * 0.55;
  ctx.save();
  if (tintColor) {
    ctx.fillStyle = tintColor;
    ctx.globalAlpha = 0.85;
  } else {
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = "#000000";
  }
  const cx = w / 2, cy = h / 2;
  const maxDist = Math.hypot(w, h) * 0.65;
  ctx.translate(cx, cy);
  ctx.rotate((ht.dotAngle * Math.PI) / 180);
  const span = Math.hypot(w, h) * 0.72;
  for (let y = -span; y <= span; y += step) {
    for (let x = -span; x <= span; x += step) {
      let f = 0;
      if (ht.revealDir === "radial") f = Math.hypot(x, y) / maxDist;
      else if (ht.revealDir === "leftToRight") f = (x + span) / (span * 2);
      else f = (x + y + span * 2) / (span * 4);
      const localP = Math.max(0, Math.min(1, (p * (1 + soft) - f) / soft));
      if (localP <= 0.04) continue;
      const r = step * 0.78 * localP;
      if (ht.dotShape === "square") {
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      } else if (ht.dotShape === "line") {
        ctx.fillRect(x - step * 0.52, y - r * 0.75, step * 1.04, r * 1.5);
      } else {
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  ctx.restore();
}

function drawPagePeelCorner(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  p: number,
  paperColor: string,
  ht: NonNullable<NewsReportConfig["halftone"]>
) {
  if (p <= 0.005) return;
  const size = Math.hypot(W, H) * p * (0.65 + ht.peelRadius * 0.65);
  const flipX = ht.peelCorner.endsWith("l") ? 1 : -1;
  const flipY = ht.peelCorner.startsWith("t") ? 1 : -1;
  const ox = flipX === -1 ? W : 0;
  const oy = flipY === -1 ? H : 0;
  const ax = ox + flipX * Math.min(W * 1.4, size);
  const ay = oy + flipY * Math.min(H * 1.4, size);

  ctx.save();
  // Revealed blank underside paper
  ctx.fillStyle = paperColor;
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ax, oy);
  ctx.lineTo(ox, ay);
  ctx.closePath();
  ctx.fill();

  // Folded curl flap with shadow
  ctx.shadowColor = `rgba(0,0,0,${(0.32 * Math.sin(p * Math.PI)).toFixed(3)})`;
  ctx.shadowBlur = 32;
  const shade = Math.round(235 - (ht.peelBackShade / 100) * 145);
  ctx.fillStyle = `rgb(${shade},${Math.max(0, shade - 6)},${Math.max(0, shade - 16)})`;
  const midX = (ax + ox) * 0.5;
  const midY = (ay + oy) * 0.5;
  ctx.beginPath();
  ctx.moveTo(ax, oy);
  ctx.lineTo(ox, ay);
  ctx.quadraticCurveTo(midX - flipX * size * 0.22, midY - flipY * size * 0.22, ax - flipX * size * 0.35, ay - flipY * size * 0.35);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function renderNewsReportFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  cfg: NewsReportConfig,
  rawTimeSec: number,
  images: Map<string, RasterSource>,
  caches: NewsReportCaches
) {
  const tl = computeNewsReportTimeline(cfg);
  const rawT = cfg.animation.loop ? ((rawTimeSec % tl.total) + tl.total) % tl.total : Math.max(0, Math.min(tl.total, rawTimeSec));
  const col = cfg.collage;
  const brk = cfg.breaking;
  const dly = cfg.dolly;
  const inv = cfg.investigate;
  const ht = cfg.halftone;
  const isCollage = Boolean(col);
  // Stop-motion cadence: step ALL motion time to low fps
  const t = col ? Math.floor(rawT * Math.max(4, col.cadenceFps || 12)) / Math.max(4, col.cadenceFps || 12) : rawT;
  const vis = cfg.visibility || {};
  const minSide = Math.min(W, H);
  const unitScale = minSide / 1080;
  const easing = cfg.animation.easing;
  const stRaw = (k: keyof typeof tl.windows) => easeVal((t - tl.windows[k].start) / Math.max(0.05, tl.windows[k].end - tl.windows[k].start), easing);
  const pExit = t > tl.exitStart ? easeVal((t - tl.exitStart) / Math.max(0.05, tl.total - tl.exitStart), easing) : 0;
  // Reverse peel-off exit when collage.peelExit is enabled and exitStyle === "fade"
  const order = cfg.strokeOrder.length ? cfg.strokeOrder : (["bg", "mImg", "sImg", "heading", "annotations", "blurry"] as const);
  const peelProg = (k: keyof typeof tl.windows) => {
    if (!col?.peelExit || cfg.animation.exitStyle !== "fade" || pExit <= 0.002) return 1;
    const revIdx = order.length - 1 - order.indexOf(k);
    const segSpan = 1 / Math.max(1, order.length);
    const start = Math.max(0, revIdx) * segSpan * 0.72;
    return Math.max(0, 1 - Math.max(0, (pExit - start) / (segSpan * 0.7)));
  };
  const st = (k: keyof typeof tl.windows) => stRaw(k) * peelProg(k);

  const pBg = col ? (rawT < 0.14 ? (Math.floor(rawT * 30) % 2 === 0 ? 1 : 0.78) : 1) : st("bg");
  const pM = st("mImg");
  const pS = st("sImg");
  const pH = st("heading");
  const pAnn = isCollage || Boolean(brk) || Boolean(dly) || Boolean(inv) || Boolean(ht) ? 0 : st("annotations");
  const pBlur = st("blurry");
  const exitDir = cfg.animation.exitReverse ? 1 : -1;
  const exitStyle = cfg.animation.exitStyle;
  const boilSeed = col
    ? Math.floor(t * Math.max(4, col.cadenceFps || 12)) + 1
    : cfg.boil.on ? Math.floor(t * Math.max(2, cfg.boil.fps || 12)) + 1 : 1;
  const boilAmt = cfg.boil.on ? cfg.boil.amount / 100 : 0;
  const jPos = col ? col.posJitter * unitScale : 0;
  const jRot = col ? (col.rotJitter * Math.PI) / 180 : 0;
  const paperShadow = (heightFrac: number) => {
    if (!col || col.shadowDarkness <= 0) return;
    const lift = 1 + Math.max(0, heightFrac) * 1.4;
    ctx.shadowColor = `rgba(0,0,0,${Math.min(0.85, (col.shadowDarkness / 100) * 0.72).toFixed(3)})`;
    ctx.shadowBlur = col.shadowBlur * lift * unitScale;
    ctx.shadowOffsetX = col.shadowOffset * 0.55 * lift * unitScale;
    ctx.shadowOffsetY = col.shadowOffset * lift * unitScale;
  };

  // Deterministic camera shake for Breaking News impacts (flash & bar slams)
  let shakeX = 0, shakeY = 0, flashAmt = 0;
  if (brk) {
    const decay = Math.max(0.06, brk.shakeDecay);
    const triggers: number[] = [];
    if (brk.shakeOnFlash) triggers.push(tl.windows.bg.start);
    if (brk.shakeOnBars) {
      const hStart = tl.windows.heading.start;
      const hLen = tl.windows.heading.end - hStart;
      triggers.push(hStart + hLen * 0.16, hStart + hLen * 0.42, hStart + hLen * 0.68);
    }
    let energy = 0;
    for (const trig of triggers) {
      const dt = rawT - trig;
      if (dt >= 0 && dt < decay) energy = Math.max(energy, 1 - dt / decay);
    }
    if (energy > 0.01 && brk.shakeIntensity > 0) {
      const fSeed = Math.floor(rawT * 60) + 1;
      shakeX = (hash(fSeed, 91) - 0.5) * 2 * brk.shakeIntensity * unitScale * energy;
      shakeY = (hash(fSeed, 97) - 0.5) * 2 * brk.shakeIntensity * unitScale * energy;
    }
    const fDur = Math.max(0.04, brk.flashDur);
    if (rawT < fDur) flashAmt = (1 - rawT / fDur) * (brk.flashOpacity / 100);
    else if (energy > 0.65 && brk.shakeOnBars) flashAmt = (energy - 0.65) * 0.5 * (brk.flashOpacity / 100);
  }

  // Parallax dolly camera transform & depth-of-field helper
  const clipFracAll = Math.max(0, Math.min(1, rawT / Math.max(0.1, tl.total)));
  const dlyEase = easeVal(clipFracAll, easing);
  const dlyStr = dly ? dly.parallaxStrength / 100 : 0;
  const dlySwayX = dly ? Math.sin(rawT * dly.swaySpeed * Math.PI) * dly.swayAmp * unitScale : 0;
  const dlySwayY = dly?.orbitOn ? Math.cos(rawT * dly.swaySpeed * Math.PI * 0.85) * dly.swayAmp * 0.45 * unitScale : 0;
  // Auto focus pull: mImg -> heading -> subheading during hold/settle
  let focalZ = dly ? dly.focalPlane : 0.8;
  if (dly?.focusPullOn) {
    if (clipFracAll < 0.45) focalZ = dly.depths.mImg;
    else if (clipFracAll < 0.68) {
      const f = (clipFracAll - 0.45) / 0.23;
      focalZ = dly.depths.mImg + (dly.depths.heading - dly.depths.mImg) * easeVal(f, "easeInOut");
    } else {
      const f = Math.min(1, (clipFracAll - 0.68) / 0.18);
      focalZ = dly.depths.heading + (dly.depths.subheading - dly.depths.heading) * easeVal(f, "easeInOut");
    }
  }
  const depthBlur = (z: number) => (dly ? Math.min(dly.dofBlur, Math.abs(z - focalZ) * dly.dofBlur * 2.1) * unitScale : 0);
  const applyDepthLayer = (z: number) => {
    if (!dly) return;
    const zScale = 1 + (dly.startScale - 1 + (dly.endScale - dly.startScale) * dlyEase) * (0.35 + z * dlyStr * 0.9);
    const px = dlySwayX * (z - 0.35) * (0.5 + dlyStr);
    const py = dlySwayY * (z - 0.35) * (0.5 + dlyStr);
    ctx.translate(W * 0.5 + px, H * 0.5 + py);
    ctx.scale(zScale, zScale);
    ctx.translate(-W * 0.5, -H * 0.5);
  };
  const applyDepthShadow = (z: number) => {
    if (!dly || dly.shadowLength <= 0) return;
    const f = 0.25 + z * 0.85;
    ctx.shadowColor = `rgba(0,0,0,${(0.18 + z * 0.24).toFixed(3)})`;
    ctx.shadowBlur = dly.shadowSoftness * f * unitScale;
    ctx.shadowOffsetX = dly.shadowLength * 0.4 * f * unitScale;
    ctx.shadowOffsetY = dly.shadowLength * f * unitScale;
  };

  ctx.save();
  // --- 1. PAPER BASE + OPTIONAL b_img + TEXTURE + HALFTONE ---
  ctx.fillStyle = cfg.colors.paper;
  ctx.fillRect(0, 0, W, H);
  // Investigation stamp impact shake
  let stampShakeX = 0, stampShakeY = 0;
  if (inv?.stampOn && inv.stampShake > 0) {
    const sTrig = tl.windows.annotations.start + 0.12;
    const sdt = rawT - sTrig;
    if (sdt >= 0 && sdt < 0.25) {
      const e = 1 - sdt / 0.25;
      const fs = Math.floor(rawT * 60) + 1;
      stampShakeX = (hash(fs, 31) - 0.5) * 2 * inv.stampShake * unitScale * e;
      stampShakeY = (hash(fs, 37) - 0.5) * 2 * inv.stampShake * unitScale * e;
    }
  }
  if (shakeX !== 0 || shakeY !== 0 || stampShakeX !== 0 || stampShakeY !== 0) {
    ctx.translate(shakeX + stampShakeX, shakeY + stampShakeY);
  }
  if (dly && Math.abs(dly.tiltAmount) > 0.05) {
    ctx.translate(W * 0.5, H * 0.5);
    ctx.transform(1, Math.sin((dly.tiltAmount * Math.PI) / 180) * 0.04, 0, 1, 0, 0);
    ctx.rotate((dly.tiltAmount * 0.35 * Math.PI) / 180);
    ctx.translate(-W * 0.5, -H * 0.5);
  }

  // Collage idle wiggle (low-fps hand nudge during hold)
  if (col && col.wiggleAmount > 0 && rawT >= tl.inEnd * 0.65 && pExit < 0.05) {
    const wSeed = Math.floor(rawT * Math.max(2, col.wiggleFps || 8)) + 3;
    const wAmp = (col.wiggleAmount / 100) * 4.5 * unitScale;
    ctx.translate((hash(wSeed, 1) - 0.5) * wAmp * 2, (hash(wSeed, 2) - 0.5) * wAmp * 2);
  }

  // Optional camera stops-and-path gentle drift
  if (cfg.extras.cameraStopsPathOn) {
    const camX = Math.sin(t * 0.7) * 18 * unitScale;
    const camY = Math.cos(t * 0.5) * 10 * unitScale;
    const camZ = 1 + Math.sin((t / Math.max(1, tl.total)) * Math.PI) * 0.04;
    ctx.translate(W * 0.5 + camX, H * 0.5 + camY);
    ctx.scale(camZ, camZ);
    ctx.translate(-W * 0.5, -H * 0.5);
  }

  // Exit transform wrapper (for Dolly fade exit, zoom softly through heading!)
  const shiftX = exitStyle === "slideLeft" || exitStyle === "slideLeftMask" ? exitDir * pExit * W * 1.15 : 0;
  const fadeAlpha = exitStyle === "fade" && !col?.peelExit && !ht?.peelOn ? Math.max(0, 1 - pExit) : 1;
  ctx.globalAlpha = fadeAlpha;
  ctx.translate(shiftX, 0);
  if (dly && exitStyle === "fade" && pExit > 0.002) {
    const passZ = 1 + pExit * 0.55;
    ctx.translate(W * 0.5, H * 0.5);
    ctx.scale(passZ, passZ);
    ctx.translate(-W * 0.5, -H * 0.5);
  }

  if (cfg.bImg.on && vis.bImg !== false && cfg.bImg.url && images.get(cfg.bImg.url)) {
    const bSrc = images.get(cfg.bImg.url)!;
    ctx.save();
    ctx.globalAlpha *= (cfg.bImg.opacity / 100) * pBg;
    const ir = getDim(bSrc)[0] / Math.max(1, getDim(bSrc)[1]);
    let dw = W, dh = W / ir;
    if (dh < H) { dh = H; dw = H * ir; }
    ctx.drawImage(bSrc, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();
  }

  if (vis.bg !== false && pBg > 0.004) {
    if (cfg.bgFx.paperTexture > 0) {
      const pat = ctx.createPattern(getPaperTile(caches), "repeat");
      if (pat) {
        ctx.save();
        ctx.globalCompositeOperation = "multiply";
        ctx.globalAlpha *= (cfg.bgFx.paperTexture / 100) * 0.42 * pBg;
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
    }
    // Halftone dots spreading outward from center
    if (cfg.bgFx.dotOpacity > 0 && cfg.bgFx.dotSize > 0.2) {
      const step = Math.max(10, cfg.bgFx.dotSpacing * unitScale);
      const maxDist = Math.hypot(W, H) * 0.52;
      const baseR = cfg.bgFx.dotSize * unitScale * 0.65;
      ctx.save();
      ctx.fillStyle = cfg.colors.ink;
      ctx.globalAlpha *= (cfg.bgFx.dotOpacity / 100) * 0.52;
      for (let y = step * 0.5; y < H; y += step) {
        for (let x = step * 0.5; x < W; x += step) {
          const distFrac = Math.hypot(x - W * 0.5, y - H * 0.5) / maxDist;
          const dp = Math.max(0, Math.min(1, pBg * 1.45 - distFrac * 0.65));
          if (dp > 0.05) {
            ctx.beginPath();
            ctx.arc(x, y, baseR * dp * (0.6 + 0.5 * distFrac), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      ctx.restore();
    }
  }

  // --- 1B. HALFTONE WIPE VERTICAL PAPER PANELS (Stage 1) ---
  if (ht && ht.panelCount >= 2) {
    const cnt = Math.min(5, Math.max(2, Math.round(ht.panelCount)));
    const gapPx = ht.panelGap * unitScale;
    const pw = (W - gapPx * (cnt - 1)) / cnt;
    ctx.save();
    for (let i = 0; i < cnt; i++) {
      const pStart = tl.windows.bg.start + i * Math.max(0, ht.panelStagger);
      const pp = easeVal((rawT - pStart) / Math.max(0.18, tl.windows.bg.end - tl.windows.bg.start), easing);
      const dir = ht.panelDir === "alternating" ? (i % 2 === 0 ? -1 : 1) : ht.panelDir === "top" ? -1 : ht.panelDir === "bottom" ? 1 : 0;
      const dx = ht.panelDir === "left" ? -(1 - pp) * W : ht.panelDir === "right" ? (1 - pp) * W : 0;
      const dy = dir * (1 - pp) * H;
      const px = i * (pw + gapPx) + dx;
      ctx.fillStyle = cfg.colors.paper;
      ctx.globalAlpha = Math.max(0.12, pp * 0.92);
      ctx.fillRect(px, dy, pw, H);
      if (ht.panelDividers && i > 0) {
        ctx.strokeStyle = cfg.colors.ink;
        ctx.globalAlpha = 0.14 * pp;
        ctx.lineWidth = Math.max(1, 1.5 * unitScale);
        ctx.beginPath(); ctx.moveTo(px - gapPx / 2, 0); ctx.lineTo(px - gapPx / 2, H); ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Optional extra: subtle diagonal background lines
  if (cfg.extras.bgLinesOn) {
    ctx.save();
    ctx.strokeStyle = cfg.colors.ink;
    ctx.globalAlpha *= 0.08 * pBg;
    ctx.lineWidth = Math.max(1, 1.4 * unitScale);
    for (let i = -3; i < 12; i++) {
      ctx.beginPath(); ctx.moveTo(i * W * 0.14, 0); ctx.lineTo(i * W * 0.14 - H * 0.5, H); ctx.stroke();
    }
    ctx.restore();
  }

  // Optional extra: 3 translucent vertical accent rectangles
  if (cfg.extras.verticalRectsOn) {
    ctx.save();
    ctx.fillStyle = cfg.colors.accent;
    [0.2, 0.5, 0.8].forEach((fx, i) => {
      ctx.globalAlpha = 0.08 * pBg * fadeAlpha;
      ctx.fillRect(fx * W - W * 0.08, 0, W * 0.16, H * (0.7 + i * 0.1));
    });
    ctx.restore();
  }

  // --- 2. BLURRY DECORATIVE TEXT (reusable helper for sharp magnifier lens!) ---
  const drawBlurryContent = (blurPxOverride: number, alphaMul: number) => {
    const bf = cfg.blurryFx;
    const drift = (1 - pBlur) * 16 * unitScale;
    ctx.save();
    if (dly) applyDepthLayer(dly.depths.blurry);
    ctx.globalAlpha *= pBlur * alphaMul;
    if (blurPxOverride > 0.25) ctx.filter = `blur(${blurPxOverride.toFixed(1)}px)`;
    const bodyFont = cfg.subheading.bodyFont || "Playfair Display";

    if (dly?.bokehOn) {
      ctx.save();
      ctx.fillStyle = cfg.colors.accent;
      ctx.globalAlpha *= 0.22;
      for (let i = 0; i < 6; i++) {
        const bx = (0.12 + hash(61, i) * 0.76) * W;
        const by = (0.16 + hash(67, i) * 0.68) * H;
        ctx.beginPath(); ctx.arc(bx, by, (28 + hash(73, i) * 54) * unitScale, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    if (bf.showSocialCards) {
      const drawCard = (cx: number, cy: number, name: string, meta: string, text: string, idx: number) => {
        const cw = Math.min(W * 0.34, 340 * unitScale), ch = 78 * unitScale;
        ctx.save();
        ctx.fillStyle = "rgba(255,255,255,0.68)";
        ctx.fillRect(cx, cy + drift, cw, ch);
        ctx.fillStyle = cfg.colors.ink;
        ctx.beginPath(); ctx.arc(cx + 22 * unitScale, cy + 24 * unitScale + drift, 12 * unitScale, 0, Math.PI * 2); ctx.fill();
        ctx.font = `700 ${(12 * unitScale).toFixed(1)}px "${bodyFont}", serif`;
        ctx.textAlign = "left"; ctx.textBaseline = "top";
        ctx.fillText(name, cx + 42 * unitScale, cy + 12 * unitScale + drift);
        ctx.globalAlpha *= 0.6;
        ctx.font = `400 ${(10 * unitScale).toFixed(1)}px Inter, sans-serif`;
        ctx.fillText(meta, cx + 42 * unitScale, cy + 27 * unitScale + drift);
        ctx.globalAlpha /= 0.6;
        ctx.fillStyle = cfg.colors.accent;
        ctx.fillRect(cx + 12 * unitScale, cy + 48 * unitScale + drift, cw * 0.72, 16 * unitScale);
        ctx.fillStyle = cfg.colors.ink;
        ctx.fillText(text.slice(0, 42), cx + 16 * unitScale, cy + 50 * unitScale + drift);
        if (inv?.clipsOn) {
          // Small paperclip / masking tape corner accent
          if (idx === 0) {
            ctx.strokeStyle = "#64748b";
            ctx.lineWidth = Math.max(1.4, 2.2 * unitScale);
            ctx.beginPath();
            ctx.roundRect(cx + 14 * unitScale, cy - 10 * unitScale + drift, 10 * unitScale, 26 * unitScale, 5 * unitScale);
            ctx.stroke();
          } else {
            drawTapeStrip(ctx, cx + cw - 18 * unitScale, cy + drift, 48 * unitScale, 14 * unitScale, 24, "#EDE3C6", 78, 55, unitScale);
          }
        }
        ctx.restore();
      };
      drawCard(W * 0.05, H * 0.08, bf.card1Name, bf.card1Meta, bf.card1Text, 0);
      drawCard(W * 0.61, H * 0.09, bf.card2Name, bf.card2Meta, bf.card2Text, 1);
    }

    if (bf.showParagraph) {
      const px = cfg.aspectKey === "9:16" ? W * 0.08 : W * 0.56;
      const py = cfg.aspectKey === "9:16" ? H * 0.44 : H * 0.78;
      const maxW = cfg.aspectKey === "9:16" ? W * 0.84 : W * 0.36;
      ctx.fillStyle = cfg.colors.ink;
      ctx.font = `700 ${(32 * unitScale).toFixed(1)}px "${bodyFont}", serif`;
      ctx.textAlign = "left"; ctx.textBaseline = "top";
      ctx.fillText(bf.paragraph[0] || "N", px, py + drift);
      ctx.font = `400 ${(12 * unitScale).toFixed(1)}px "${bodyFont}", serif`;
      const words = bf.paragraph.slice(1).split(" ");
      let line = "", ly = py + drift;
      const step = 15 * unitScale;
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (ctx.measureText(test).width > maxW - 30 * unitScale) {
          ctx.fillText(line, px + 26 * unitScale, ly);
          line = w; ly += step;
          if (ly > py + step * 5) break;
        } else line = test;
      }
      if (line) ctx.fillText(line, px + 26 * unitScale, ly);
    }

    if (bf.showMiniSub) {
      ctx.fillStyle = cfg.colors.ink;
      ctx.font = `700 ${(13 * unitScale).toFixed(1)}px Inter, sans-serif`;
      ctx.fillText(bf.miniSub, W * 0.055, H * 0.87 + drift);
    }

    if (bf.showBottomStrip && !brk?.tickerOn) {
      ctx.fillStyle = cfg.colors.accent;
      ctx.fillRect(0, H - 30 * unitScale, W, 30 * unitScale);
      ctx.fillStyle = cfg.colors.paper;
      ctx.font = `700 ${(11 * unitScale).toFixed(1)}px "JetBrains Mono", monospace`;
      ctx.textBaseline = "middle";
      ctx.fillText(bf.bottomStrip.repeat(3), 12 * unitScale, H - 15 * unitScale);
    }
    ctx.restore();
  };

  if (vis.blurryText !== false && pBlur > 0.004) {
    const baseBlur = dly ? cfg.blurryFx.blurAmount * unitScale + depthBlur(dly.depths.blurry) : cfg.blurryFx.blurAmount * unitScale;
    drawBlurryContent(baseBlur, 0.62);

    // Torn paper corners & ink splatter pop in with blurry stage
    if (cfg.bgFx.tornCorners && cfg.bgFx.tornIntensity > 0) {
      ctx.save();
      ctx.fillStyle = cfg.colors.accent;
      ctx.globalAlpha *= (cfg.bgFx.tornIntensity / 100) * pBlur;
      const sz = 95 * unitScale;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(sz, 0); ctx.lineTo(sz * 0.65, sz * 0.32); ctx.lineTo(sz * 0.25, sz * 0.58); ctx.lineTo(0, sz); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(W, 0); ctx.lineTo(W - sz * 0.85, 0); ctx.lineTo(W - sz * 0.4, sz * 0.42); ctx.lineTo(W, sz * 0.72); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    if (cfg.bgFx.inkSplatter && cfg.bgFx.splatterIntensity > 0) {
      ctx.save();
      ctx.fillStyle = cfg.colors.accent;
      ctx.globalAlpha *= (cfg.bgFx.splatterIntensity / 100) * 0.65 * pBlur;
      for (let i = 0; i < 18; i++) {
        const sx = hash(31, i) * W, sy = hash(37, i) * H;
        if (Math.hypot(sx - W * 0.5, sy - H * 0.5) < minSide * 0.22) continue;
        ctx.beginPath(); ctx.arc(sx, sy, (2 + hash(43, i) * 7) * unitScale, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
  }

  // --- 3. s_img (SECONDARY CUTOUT WITH MARKER TINT WIPE) ---
  if (cfg.sImg.on && vis.sImg !== false && pS > 0.004) {
    const sb = cfg.layout.sImg;
    const sw = sb.w * sb.scale * W, sh = sb.h * sb.scale * H;
    const sx = sb.x * W - (1 - pS) * cfg.animation.slideDist * W;
    const sy = sb.y * H;
    const sSrc = cfg.sImg.url ? images.get(cfg.sImg.url) : null;
    ctx.save();
    if (dly) {
      applyDepthLayer(dly.depths.sImg);
      const sbBlur = depthBlur(dly.depths.sImg);
      if (sbBlur > 0.3) ctx.filter = `blur(${sbBlur.toFixed(1)}px)`;
      applyDepthShadow(dly.depths.sImg);
    }
    ctx.globalAlpha *= Math.min(1, pS * 1.3);
    ctx.translate(sx, sy);
    if (sSrc && getDim(sSrc)[0] > 0) {
      const proc = getProcessedImage(sSrc, cfg.sImg.url, caches, cfg.sImg, {
        grayscale: 100, tintHex: cfg.colors.accent, tintStrength: cfg.sImg.tintIntensity,
        outlineW: cfg.sImg.outlineWidth * unitScale, outlineCol: cfg.colors.paper,
      });
      const ir = proc.width / Math.max(1, proc.height);
      let dw = sw, dh = sw / ir;
      if (dh > sh) { dh = sh; dw = sh * ir; }
      ctx.beginPath(); ctx.rect(-dw / 2, -dh / 2, dw * Math.min(1, pS * 1.25), dh); ctx.clip();
      ctx.drawImage(proc, -dw / 2, -dh / 2, dw, dh);
      if (ht && pS < 0.96) drawHalftoneRevealMask(ctx, dw, dh, pS, ht, cfg.colors.accent, unitScale);
    } else {
      drawPlaceholderCutout(ctx, sw, sh, "s_img", cfg.colors.accent, cfg.colors.ink, cfg.sImg.outlineWidth, unitScale);
      if (ht && pS < 0.96) drawHalftoneRevealMask(ctx, sw, sh, pS, ht, cfg.colors.accent, unitScale);
    }
    ctx.restore();
  }

  // Optional extra: dashed rotating ring behind m_img
  const mb = cfg.layout.mImg;
  const mw = mb.w * mb.scale * W, mh = mb.h * mb.scale * H;
  if (cfg.extras.dashedRingOn) {
    ctx.save();
    ctx.translate(mb.x * W, mb.y * H);
    ctx.rotate(t * 0.25);
    ctx.strokeStyle = cfg.colors.accent;
    ctx.globalAlpha *= 0.45 * pM;
    ctx.lineWidth = 3 * unitScale;
    ctx.setLineDash([12 * unitScale, 10 * unitScale]);
    ctx.beginPath(); ctx.arc(0, 0, Math.min(mw, mh) * 0.56, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  // --- 4. m_img (MAIN CUTOUT + HAND-DRAWN PEN OUTLINE TRACE OR COLLAGE DROP) ---
  const mBoxRect = { x: mb.x * W - mw / 2, y: mb.y * H - mh / 2, w: mw, h: mh };
  if (vis.mImg !== false && pM > 0.004) {
    const clipFrac = Math.max(0, Math.min(1, t / Math.max(0.1, tl.total)));
    const zMul = cfg.mImg.slowZoom ? 1 + 0.06 * clipFrac : 1;
    const kfMul = cfg.extras.imageZoomKfOn ? 1 + 0.1 * Math.sin(clipFrac * Math.PI) : 1;
    const scIn = (col ? 1.10 - 0.10 * pM : 1.04 - 0.04 * pM) * zMul * kfMul;
    const whipSign = brk ? (brk.whipDir === "right" ? 1 : -1) : 0;
    const offX = brk ? (1 - pM) * whipSign * W * 0.85 : 0;
    const offY = col ? (1 - pM) * -32 * unitScale : brk ? 0 : (1 - pM) * cfg.animation.slideDist * H * 0.85;
    const mBlur = brk ? (1 - pM) * brk.whipBlur * unitScale : dly ? depthBlur(dly.depths.mImg) : 0;
    const mPopOutline = dly && clipFracAll > 0.72 ? 1 + Math.sin(Math.min(1, (clipFracAll - 0.72) / 0.22) * Math.PI) * 0.35 : 1;
    const mSrc = cfg.mImg.url ? images.get(cfg.mImg.url) : null;

    ctx.save();
    if (dly) applyDepthLayer(dly.depths.mImg);
    if (mBlur > 0.3) ctx.filter = `blur(${mBlur.toFixed(1)}px)`;
    ctx.translate(mb.x * W + offX + (hash(boilSeed, 3) - 0.5) * jPos, mb.y * H + offY + (hash(boilSeed, 4) - 0.5) * jPos);
    if (col) ctx.rotate((1 - pM) * 0.08 + (hash(boilSeed, 5) - 0.5) * jRot);
    ctx.scale(scIn * (dly && clipFracAll > 0.72 ? 1.03 : 1), scIn * (dly && clipFracAll > 0.72 ? 1.03 : 1));

    if (cfg.extras.reflectionOn) {
      ctx.save();
      ctx.globalAlpha *= 0.22 * pM;
      ctx.translate(0, mh * 0.92);
      ctx.scale(1, -0.45);
      if (mSrc && getDim(mSrc)[0] > 0) ctx.drawImage(mSrc, -mw / 2, -mh / 2, mw, mh);
      ctx.restore();
    }

    if (col) paperShadow(1 - pM);
    else if (dly) applyDepthShadow(dly.depths.mImg);
    else if (cfg.mImg.dropShadow > 0) {
      ctx.shadowColor = `rgba(0,0,0,${Math.min(0.65, (cfg.mImg.dropShadow / 100) * 0.6).toFixed(3)})`;
      ctx.shadowBlur = 28 * unitScale;
      ctx.shadowOffsetY = 12 * unitScale;
    }
    if (mSrc && getDim(mSrc)[0] > 0) {
      const proc = getProcessedImage(mSrc, cfg.mImg.url, caches, cfg.mImg, {
        grayscale: cfg.mImg.grayscale, outlineW: cfg.mImg.outlineWidth * mPopOutline * unitScale * Math.min(1, pM * 1.15),
        outlineCol: cfg.colors.accent,
      });
      const ir = proc.width / Math.max(1, proc.height);
      let dw = mw, dh = mw / ir;
      if (dh > mh) { dh = mh; dw = mh * ir; }
      if (ht && pM < 0.98) {
        if (!caches.htCanvas) caches.htCanvas = document.createElement("canvas");
        const hc = caches.htCanvas;
        const cw = Math.max(24, Math.round(dw)), ch = Math.max(24, Math.round(dh));
        if (hc.width !== cw || hc.height !== ch) { hc.width = cw; hc.height = ch; }
        const hctx = hc.getContext("2d")!;
        hctx.clearRect(0, 0, cw, ch);
        hctx.drawImage(proc, 0, 0, cw, ch);
        drawHalftoneRevealMask(hctx, cw, ch, pM, ht, null, unitScale);
        ctx.drawImage(hc, -dw / 2, -dh / 2, dw, dh);
      } else {
        ctx.drawImage(proc, -dw / 2, -dh / 2, dw, dh);
      }
    } else {
      if (col && col.cutEdge > 0) {
        ctx.save();
        ctx.fillStyle = "rgba(255,255,255,0.82)";
        drawScissorRect(ctx, -mw / 2, -mh / 2, mw, mh, col.cutEdge, boilSeed + 17, unitScale);
        ctx.fill();
        ctx.restore();
      }
      if (ht && pM < 0.98) {
        if (!caches.htCanvas) caches.htCanvas = document.createElement("canvas");
        const hc = caches.htCanvas;
        const cw = Math.max(24, Math.round(mw)), ch = Math.max(24, Math.round(mh));
        if (hc.width !== cw || hc.height !== ch) { hc.width = cw; hc.height = ch; }
        const hctx = hc.getContext("2d")!;
        hctx.clearRect(0, 0, cw, ch);
        hctx.save(); hctx.translate(cw / 2, ch / 2);
        drawPlaceholderCutout(hctx, cw, ch, "m_img", cfg.colors.accent, cfg.colors.ink, cfg.mImg.outlineWidth, unitScale);
        hctx.restore();
        drawHalftoneRevealMask(hctx, cw, ch, pM, ht, null, unitScale);
        ctx.drawImage(hc, -mw / 2, -mh / 2, mw, mh);
      } else {
        drawPlaceholderCutout(ctx, mw, mh, "m_img", cfg.colors.accent, cfg.colors.ink, cfg.mImg.outlineWidth, unitScale);
      }
    }
    ctx.restore();
  }

  // --- 5. HEADING (MARKER PEN BARS + TEXT) & WORD BOXES FOR ANNOTATIONS ---
  const wordBoxes = new Map<string, { x: number; y: number; w: number; h: number }>();
  let fallbackWordBox = { x: cfg.layout.heading.x * W - 80 * unitScale, y: cfg.layout.heading.y * H - 30 * unitScale, w: 160 * unitScale, h: 60 * unitScale };

  if (vis.heading !== false && cfg.heading.text.trim()) {
    const hd = cfg.heading;
    const hl = cfg.layout.heading;
    const basePx = cfg.aspectKey === "9:16" ? H * 0.044 : H * 0.068;
    const px = Math.max(18, basePx * hl.scale * hd.fontSize);
    const maxW = Math.min(W * 0.86, W * (cfg.aspectKey === "9:16" ? 0.82 : 0.45) * hl.scale);
    const lsCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string };

    ctx.save();
    if (dly) {
      applyDepthLayer(dly.depths.heading);
      const hb = depthBlur(dly.depths.heading);
      if (hb > 0.3) ctx.filter = `blur(${hb.toFixed(1)}px)`;
      applyDepthShadow(dly.depths.heading);
    }
    ctx.font = `${hd.fontWeight} ${px.toFixed(1)}px "${hd.fontFamily || "Archivo Black"}", "Oswald", sans-serif`;
    if ("letterSpacing" in lsCtx) lsCtx.letterSpacing = `${hd.letterSpacing.toFixed(3)}em`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";

    // Auto-wrap heading into lines
    const rawWords = hd.text.trim().split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let cur = "";
    for (const w of rawWords) {
      const test = cur ? `${cur} ${w}` : w;
      if (cur && ctx.measureText(test).width > maxW) { lines.push(cur); cur = w; }
      else cur = test;
    }
    if (cur) lines.push(cur);

    const padX = hd.barPadX * unitScale;
    const padY = hd.barPadY * unitScale;
    const lineH = px * Math.max(0.95, hd.lineHeight) + padY * 2;
    const totalH = lines.length * lineH;
    const startY = hl.y * H - totalH / 2 + lineH / 2;

    if (cfg.extras.glassBoxOn) {
      ctx.save();
      ctx.fillStyle = "rgba(255,255,255,0.38)";
      ctx.strokeStyle = "rgba(255,255,255,0.72)";
      ctx.lineWidth = 1.5 * unitScale;
      ctx.beginPath();
      ctx.roundRect(hl.x * W - maxW / 2 - 22 * unitScale, startY - lineH / 2 - 18 * unitScale, maxW + 44 * unitScale, totalH + 36 * unitScale, 14 * unitScale);
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    lines.forEach((ln, li) => {
      const lw = ctx.measureText(ln).width;
      const offX = (hash(17, li) - 0.5) * hd.barOffsetRand * 2 * unitScale;
      const rot = ((hash(29, li) - 0.5) * hd.barRotRand * 2 * Math.PI) / 180;
      const bx = (hd.align === "center" ? hl.x * W - lw / 2 : hd.align === "right" ? hl.x * W + maxW / 2 - lw : hl.x * W - maxW / 2) + offX;
      const by = startY + li * lineH;

      const lineSpan = 1 / Math.max(1, lines.length);
      const barP = easeVal((pH - li * lineSpan * 0.65) / (lineSpan * 0.9), easing);
      const txtP = easeVal((barP - 0.25) / 0.75, easing);

      const slamOff = brk || ht ? (li % 2 === 0 ? -1 : 1) * (1 - barP) * W * (brk ? 0.72 : 0.45) : 0;
      ctx.save();
      ctx.translate(bx + lw / 2 + slamOff + (hash(boilSeed + li, 6) - 0.5) * jPos, by + (hash(boilSeed + li, 7) - 0.5) * jPos);
      ctx.rotate(rot + (col ? (1 - barP) * -0.06 + (hash(boilSeed + li, 8) - 0.5) * jRot : 0));
      if (ht?.misregOn && barP < 0.99) {
        const mo = (1 - barP) * ht.misregOffset * unitScale;
        ctx.save();
        ctx.globalAlpha *= 0.28 * (1 - barP);
        ctx.fillStyle = "#06b6d4"; ctx.fillRect(-lw / 2 - padX - mo, -px * 0.56 - padY, lw + padX * 2, px * 1.12 + padY * 2);
        ctx.fillStyle = "#ec4899"; ctx.fillRect(-lw / 2 - padX + mo, -px * 0.56 - padY + mo * 0.4, lw + padX * 2, px * 1.12 + padY * 2);
        ctx.fillStyle = "#facc15"; ctx.fillRect(-lw / 2 - padX, -px * 0.56 - padY - mo * 0.5, lw + padX * 2, px * 1.12 + padY * 2);
        ctx.restore();
      }
      if (col) {
        const dropSc = 1.10 - 0.10 * barP;
        ctx.scale(dropSc, dropSc);
        ctx.save();
        paperShadow(1 - barP);
        ctx.fillStyle = cfg.colors.accent;
        ctx.globalAlpha *= Math.min(1, barP * 2);
        drawScissorRect(ctx, -lw / 2 - padX, -px * 0.56 - padY, lw + padX * 2, px * 1.12 + padY * 2, col.cutEdge, boilSeed + li * 31, unitScale);
        ctx.fill();
        ctx.restore();
      } else if (brk) {
        const slamSc = 1 + Math.max(0, 1 - barP) * 0.12;
        ctx.scale(slamSc, slamSc);
        ctx.fillStyle = cfg.colors.accent;
        ctx.fillRect(-lw / 2 - padX, -px * 0.56 - padY, lw + padX * 2, px * 1.12 + padY * 2);
      } else if (ht) {
        ctx.save();
        if (ht.inkBleed > 0) {
          ctx.shadowColor = cfg.colors.accent;
          ctx.shadowBlur = (ht.inkBleed / 100) * 16 * unitScale;
        }
        ctx.fillStyle = cfg.colors.accent;
        ctx.fillRect(-lw / 2 - padX, -px * 0.56 - padY, lw + padX * 2, px * 1.12 + padY * 2);
        ctx.restore();
      } else {
        drawMarkerBar(ctx, -lw / 2 - padX, -px * 0.56 - padY, lw + padX * 2, px * 1.12 + padY * 2, barP, cfg.colors.accent, cfg, boilSeed + li * 31, unitScale);
      }

      if (txtP > 0.01) {
        if (inv) {
          // Typewriter character-by-character reveal beneath sliding redaction block
          const elapsed = Math.max(0, rawT - tl.windows.heading.start - li * 0.16);
          const charsShown = Math.min(ln.length, Math.max(0, Math.floor(elapsed * Math.max(4, inv.cps))));
          const typed = ln.slice(0, charsShown);
          const jitterY = charsShown < ln.length ? (hash(Math.floor(rawT * 30), li + 3) - 0.5) * inv.keyJitter * unitScale : 0;
          ctx.globalAlpha *= hd.opacity / 100;
          ctx.fillStyle = cfg.colors.ink;
          ctx.fillText(typed, -lw / 2, jitterY);
          // Cursor
          const blink = Math.sin(rawT * inv.cursorBlink * Math.PI * 2) > -0.1;
          if (inv.cursorStyle !== "none" && blink && (charsShown < ln.length || rawT < tl.windows.heading.end + 0.35)) {
            const cw = ctx.measureText(typed).width;
            const cxPos = -lw / 2 + cw + 3 * unitScale;
            ctx.fillStyle = cfg.colors.ink;
            if (inv.cursorStyle === "block") ctx.fillRect(cxPos, -px * 0.44, 12 * unitScale, px * 0.88);
            else if (inv.cursorStyle === "bar") ctx.fillRect(cxPos, -px * 0.46, 3 * unitScale, px * 0.92);
            else ctx.fillRect(cxPos, px * 0.36, 16 * unitScale, 3.5 * unitScale);
          }
          // Redaction block sliding away (and returning on exit when redactReturnExit is true)
          if (inv.redactOn) {
            const openStart = tl.windows.heading.start + 0.38 + li * Math.max(0, inv.redactStagger);
            let slideAway = easeVal((rawT - openStart) / 0.42, easing);
            if (inv.redactReturnExit && exitStyle === "fade" && pExit > 0.02) {
              slideAway *= Math.max(0, 1 - pExit * 1.4);
            }
            if (slideAway < 0.995) {
              const rx = -lw / 2 - padX;
              const ry = -px * 0.54 - padY * 0.8;
              const rw = lw + padX * 2;
              const rh = px * 1.08 + padY * 1.6;
              let dx = 0, dy = 0, clipFrac = 1 - slideAway;
              if (inv.redactDir === "left") dx = -rw * slideAway;
              else if (inv.redactDir === "right") dx = rw * slideAway;
              else if (inv.redactDir === "up") dy = -rh * slideAway;
              else dy = rh * slideAway;
              ctx.save();
              ctx.beginPath(); ctx.rect(rx, ry, rw, rh); ctx.clip();
              ctx.fillStyle = inv.redactColor || cfg.colors.ink;
              if (inv.redactStyle === "scribble") {
                for (let s = 0; s < 5; s++) {
                  const sy = ry + (s + 0.5) * (rh / 5);
                  ctx.fillRect(rx + dx, sy - rh * 0.12 + dy, rw * clipFrac, rh * 0.22);
                }
              } else if (inv.redactStyle === "pixelate") {
                const cell = Math.max(8, 14 * unitScale);
                for (let yy = ry; yy < ry + rh; yy += cell) {
                  for (let xx = rx; xx < rx + rw; xx += cell) {
                    if (xx + dx >= rx && xx + dx < rx + rw) {
                      ctx.globalAlpha = 0.68 + hash(xx, yy) * 0.32;
                      ctx.fillRect(xx + dx, yy + dy, cell - 1, cell - 1);
                    }
                  }
                }
              } else {
                ctx.fillRect(rx + dx, ry + dy, rw, rh);
              }
              ctx.restore();
            }
          }
        } else if (col?.ransomOn) {
          // Ransom-note individual cut-out letter tiles
          let lx = -lw / 2;
          Array.from(ln).forEach((ch, ci) => {
            const cw = ctx.measureText(ch).width;
            if (ch !== " ") {
              const lTilt = ((hash(19 + li * 17, ci) - 0.5) * 9 * Math.PI) / 180;
              const isInv = hash(43 + li, ci) > 0.62;
              ctx.save();
              ctx.translate(lx + cw / 2, (hash(31 + li, ci) - 0.5) * 5 * unitScale);
              ctx.rotate(lTilt);
              ctx.fillStyle = isInv ? cfg.colors.ink : cfg.colors.paper;
              ctx.globalAlpha *= Math.min(1, txtP * 1.5);
              ctx.fillRect(-cw * 0.56, -px * 0.52, cw * 1.12, px * 1.04);
              ctx.fillStyle = isInv ? cfg.colors.paper : cfg.colors.ink;
              ctx.textAlign = "center";
              ctx.fillText(ch, 0, 0);
              ctx.restore();
            }
            lx += cw;
          });
        } else {
          ctx.globalAlpha *= (hd.opacity / 100) * txtP;
          if (hd.glow > 0) { ctx.shadowColor = cfg.colors.ink; ctx.shadowBlur = hd.glow * unitScale; }
          ctx.fillStyle = cfg.colors.ink;
          ctx.fillText(ln, -lw / 2, 0);
        }
      }
      ctx.restore();

      // Record approximate screen-space word boxes for hand-drawn annotations
      let wx = bx;
      ln.split(" ").forEach((w) => {
        const ww = ctx.measureText(w).width;
        const clean = w.toLowerCase().replace(/[^a-z0-9]/g, "");
        const box = { x: wx, y: by - px * 0.52, w: ww, h: px * 1.04 };
        if (clean) wordBoxes.set(clean, box);
        fallbackWordBox = box;
        wx += ww + ctx.measureText(" ").width;
      });
    });
    ctx.restore();
  }

  // Subheading with highlighted words
  if (cfg.subheading.on && vis.subheading !== false && cfg.subheading.text.trim() && pH > 0.35) {
    const sh = cfg.subheading;
    const sl = cfg.layout.subheading;
    const sp = easeVal((pH - 0.35) / 0.65, easing);
    const px = Math.max(12, (cfg.aspectKey === "9:16" ? H * 0.021 : H * 0.030) * sl.scale * sh.fontSize);
    const hlSet = new Set((sh.highlightWords || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean));
    ctx.save();
    if (dly) {
      applyDepthLayer(dly.depths.subheading);
      const sb = depthBlur(dly.depths.subheading);
      if (sb > 0.3) ctx.filter = `blur(${sb.toFixed(1)}px)`;
    }
    ctx.font = `${sh.fontWeight} ${px.toFixed(1)}px "${sh.fontFamily || "Montserrat"}", sans-serif`;
    const words = sh.text.trim().split(/\s+/);
    const totalW = ctx.measureText(sh.text.trim()).width;
    let cx = sh.align === "center" ? sl.x * W - totalW / 2 : sh.align === "right" ? sl.x * W + totalW * 0.1 - totalW : sl.x * W - W * 0.21;
    if (cfg.aspectKey === "9:16" && sh.align === "left") cx = Math.max(W * 0.06, sl.x * W - totalW / 2);
    const cy = sl.y * H;
    ctx.textBaseline = "middle"; ctx.textAlign = "left";

    // Draw marker highlight strokes behind matched highlight phrase words
    const fullLower = sh.text.toLowerCase();
    hlSet.forEach((phrase) => {
      const idx = fullLower.indexOf(phrase);
      if (idx >= 0) {
        const preW = ctx.measureText(sh.text.slice(0, idx)).width;
        const pW = ctx.measureText(sh.text.slice(idx, idx + phrase.length)).width;
        drawMarkerBar(ctx, cx + preW - 4 * unitScale, cy - px * 0.62, pW + 8 * unitScale, px * 1.24, sp, cfg.colors.accent, cfg, boilSeed + 109, unitScale);
      }
    });
    ctx.globalAlpha *= (sh.opacity / 100) * sp;
    ctx.fillStyle = cfg.colors.ink;
    if (brk) {
      // Typewriter reveal for Breaking News subheading
      const full = sh.text.trim();
      const showCount = Math.max(0, Math.min(full.length, Math.round(full.length * sp)));
      ctx.fillText(full.slice(0, showCount), cx, cy);
    } else {
      words.forEach((w) => {
        ctx.fillText(w, cx, cy);
        cx += ctx.measureText(w + " ").width;
      });
    }
    ctx.restore();
  }

  // --- 6. HAND-DRAWN ANNOTATIONS ---
  if (vis.annotations !== false && pAnn > 0.004) {
    const active = cfg.annotations.filter((a) => a.on);
    const span = 1 / Math.max(1, active.length);
    active.forEach((ann, i) => {
      const ap = easeVal((pAnn - i * span * 0.72) / (span * 0.85), easing);
      const cleanKey = (ann.targetWord || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const box = (cleanKey && wordBoxes.get(cleanKey)) || fallbackWordBox;
      const col = ann.colorKey === "ink" ? cfg.colors.ink : cfg.colors.accent;
      drawAnnotation(ctx, ann, ap, box, mBoxRect, col, boilSeed + i * 53, boilAmt, cfg.marker.penCursorOn, unitScale);
    });
  }

  // --- 6B. STOP-MOTION MASKING TAPE STRIPS (stick on last in Stage 4) ---
  if (col?.tapeOn && col.tapeCount > 0 && pBlur > 0.15) {
    const anchors: Array<[number, number, number]> = [
      [mb.x * W - mw * 0.42, mb.y * H - mh * 0.44, col.tapeRot],
      [mb.x * W + mw * 0.42, mb.y * H - mh * 0.44, -col.tapeRot],
      [W * 0.09, H * 0.09, -28],
      [W * 0.91, H * 0.10, 24],
      [cfg.layout.sImg.x * W - cfg.layout.sImg.w * W * 0.42, cfg.layout.sImg.y * H - cfg.layout.sImg.h * H * 0.46, 18],
      [cfg.layout.heading.x * W + W * 0.18, cfg.layout.heading.y * H - H * 0.11, -14],
    ];
    anchors.slice(0, Math.min(6, Math.round(col.tapeCount))).forEach(([tx, ty, tr], idx) => {
      const tp = Math.min(1, Math.max(0, (pBlur - idx * 0.06) / 0.45));
      if (tp > 0.05) {
        drawTapeStrip(
          ctx, tx, ty,
          92 * col.tapeSize * unitScale,
          24 * col.tapeSize * unitScale,
          tr, col.tapeColor, col.tapeOpacity * tp, 77 + idx * 19, unitScale
        );
      }
    });
  }

  // --- 6C. BREAKING NEWS ALERT SWEEP, LIVE BADGE, CLOCK & SCROLLING TICKER ---
  if (brk) {
    // Stage 1 alert sweep bar
    if (rawT < tl.windows.bg.end + 0.1) {
      const sp = Math.min(1, rawT / Math.max(0.15, tl.windows.bg.end - tl.windows.bg.start));
      ctx.save();
      ctx.fillStyle = cfg.colors.accent;
      ctx.globalAlpha *= (1 - sp * 0.85) * 0.9;
      ctx.fillRect(-W * 0.1 + sp * W * 1.2, H * 0.44, W * 0.42, 48 * unitScale);
      ctx.restore();
    }
    const badgeP = Math.min(1, Math.max(0, (rawT - tl.windows.heading.end * 0.72) / 0.32));
    if (brk.liveOn && badgeP > 0.02) {
      const bW = (brk.timerOn ? 205 : 108) * unitScale;
      const bH = 38 * unitScale;
      const pad = 34 * unitScale;
      const bx = brk.livePos.endsWith("r") ? W - bW - pad : pad;
      const by = brk.livePos.startsWith("b") ? H - bH - pad - (brk.tickerOn ? 48 * unitScale : 0) : pad;
      const liveBg = brk.liveColorKey === "ink" ? cfg.colors.ink : cfg.colors.accent;
      const blinkOn = Math.sin(rawT * brk.liveBlinkRate * Math.PI * 2) > -0.15;
      ctx.save();
      ctx.globalAlpha *= badgeP;
      ctx.fillStyle = liveBg;
      ctx.fillRect(bx, by, 108 * unitScale, bH);
      if (blinkOn) {
        ctx.fillStyle = "#ffffff";
        ctx.beginPath(); ctx.arc(bx + 20 * unitScale, by + bH / 2, 6 * unitScale, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = "#ffffff";
      ctx.font = `800 ${(16 * unitScale).toFixed(1)}px "Montserrat", sans-serif`;
      ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillText((brk.liveText || "LIVE").toUpperCase().slice(0, 8), bx + 34 * unitScale, by + bH / 2 + 1);
      if (brk.timerOn) {
        ctx.fillStyle = cfg.colors.ink;
        ctx.fillRect(bx + 108 * unitScale, by, 97 * unitScale, bH);
        ctx.fillStyle = cfg.colors.paper;
        ctx.font = `700 ${(14 * unitScale).toFixed(1)}px "JetBrains Mono", monospace`;
        ctx.textAlign = "center";
        ctx.fillText(formatBroadcastTimer(brk.timerFormat, brk.timerStartSec, rawT), bx + 156 * unitScale, by + bH / 2 + 1);
      }
      ctx.restore();
    }
    if (brk.tickerOn) {
      const th = 42 * unitScale;
      const tP = Math.min(1, Math.max(0, (rawT - tl.windows.blurry.start * 0.65) / 0.35));
      const lines = (brk.tickerHeadlines || "BREAKING NEWS").split("\n").map((s) => s.trim()).filter(Boolean);
      const sep = brk.tickerSeparator || "  ●  ";
      const strip = (lines.join(sep) + sep).toUpperCase();
      ctx.save();
      ctx.globalAlpha *= Math.max(0, tP * fadeAlpha);
      // Glitch bar wipe on exit
      if (exitStyle === "fade" && pExit > 0.05) {
        const gSeed = Math.floor(rawT * 30);
        ctx.translate((hash(gSeed, 17) - 0.5) * 32 * unitScale * pExit, 0);
      }
      ctx.fillStyle = cfg.colors.accent;
      ctx.fillRect(0, H - th, W, th);
      ctx.fillStyle = cfg.colors.ink;
      ctx.fillRect(0, H - th, 118 * unitScale, th);
      ctx.fillStyle = cfg.colors.paper;
      ctx.font = `800 ${(14 * unitScale).toFixed(1)}px "Montserrat", sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("BREAKING", 59 * unitScale, H - th / 2 + 1);

      ctx.beginPath(); ctx.rect(118 * unitScale, H - th, W - 118 * unitScale, th); ctx.clip();
      const fPx = Math.max(12, 18 * brk.tickerFontSize * unitScale);
      ctx.font = `700 ${fPx.toFixed(1)}px "Montserrat", sans-serif`;
      ctx.textAlign = "left";
      ctx.fillStyle = "#ffffff";
      const stripW = Math.max(200, ctx.measureText(strip).width);
      const speed = Math.max(20, brk.tickerSpeed * unitScale);
      const dist = brk.tickerPauseAtEnd ? Math.min(stripW, rawT * speed) : (rawT * speed) % stripW;
      const startX = brk.tickerDir === "right" ? 118 * unitScale - stripW + dist : 118 * unitScale - dist;
      for (let rep = 0; rep < 3; rep++) {
        ctx.fillText(strip, startX + rep * stripW, H - th / 2 + 1);
      }
      ctx.restore();
    }
    if (flashAmt > 0.01) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.85, flashAmt);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(-40, -40, W + 80, H + 80);
      ctx.restore();
    }
  }

  // --- 6D. PARALLAX DOLLY LIGHT SWEEP (crosses paper once during hold) ---
  if (dly?.sweepOn && dly.sweepOpacity > 0 && clipFracAll > 0.32 && clipFracAll < 0.88) {
    const sp = (clipFracAll - 0.32) / 0.56;
    const sw = W * (dly.sweepWidth / 100);
    const sx = -sw + (W + sw * 2) * sp;
    ctx.save();
    ctx.translate(W * 0.5, H * 0.5);
    ctx.rotate((dly.sweepAngle * Math.PI) / 180);
    ctx.translate(-W * 0.5, -H * 0.5);
    const lg = ctx.createLinearGradient(sx, 0, sx + sw, 0);
    lg.addColorStop(0, "rgba(255,255,255,0)");
    lg.addColorStop(0.5, `rgba(255,255,255,${(dly.sweepOpacity / 100).toFixed(3)})`);
    lg.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = lg;
    ctx.fillRect(sx, -H, sw, H * 3);
    ctx.restore();
  }

  // --- 6E. INVESTIGATION MAGNIFIER LENS & STAMP ---
  if (inv) {
    if (inv.lensOn && pBlur > 0.05 && vis.blurryText !== false) {
      const lpStart = tl.windows.annotations.start * 0.72;
      const lpDur = Math.max(0.5, (tl.exitStart - lpStart) * 0.75) / Math.max(0.3, inv.lensSpeed);
      const lp = Math.max(0, Math.min(1, (rawT - lpStart) / lpDur));
      if (lp > 0.005 && lp < 1.0) {
        const lx = (inv.lensStartX + (inv.lensEndX - inv.lensStartX) * lp) * W;
        const ly = (inv.lensStartY + (inv.lensEndY - inv.lensStartY) * lp) * H + Math.sin(lp * Math.PI * 2) * 28 * unitScale;
        const r = Math.max(40, inv.lensSize * unitScale);

        ctx.save();
        ctx.beginPath();
        ctx.arc(lx, ly, r, 0, Math.PI * 2);
        ctx.clip();
        // Paper tint under lens + magnified SHARP decorative text
        ctx.fillStyle = cfg.colors.paper;
        ctx.fillRect(lx - r, ly - r, r * 2, r * 2);
        ctx.translate(lx, ly);
        ctx.scale(inv.lensZoom, inv.lensZoom);
        ctx.translate(-lx, -ly);
        drawBlurryContent(0.2, 0.96);
        ctx.restore();

        // Glare, handle, and rim circle
        ctx.save();
        ctx.strokeStyle = inv.lensRimColor || cfg.colors.ink;
        ctx.lineWidth = Math.max(4, inv.lensRimWidth * 1.4 * unitScale);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(lx + r * 0.72, ly + r * 0.72);
        ctx.lineTo(lx + r * 1.42, ly + r * 1.42);
        ctx.stroke();

        ctx.shadowColor = "rgba(0,0,0,0.28)";
        ctx.shadowBlur = 18 * unitScale;
        ctx.lineWidth = Math.max(2, inv.lensRimWidth * unitScale);
        ctx.beginPath();
        ctx.arc(lx, ly, r, 0, Math.PI * 2);
        ctx.stroke();
        if (inv.lensGlare > 0) {
          ctx.shadowBlur = 0;
          ctx.globalAlpha = (inv.lensGlare / 100) * 0.35;
          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.ellipse(lx - r * 0.32, ly - r * 0.32, r * 0.38, r * 0.14, -0.7, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    if (inv.stampOn && inv.stampText.trim()) {
      const sStart = tl.windows.annotations.start;
      const sp = easeVal((rawT - sStart) / 0.22, "easeOutExpo");
      if (sp > 0.02) {
        const sc = (2.1 - 1.1 * sp) * inv.stampScale;
        const sx = cfg.layout.heading.x * W + (cfg.aspectKey === "9:16" ? W * 0.2 : W * 0.14);
        const sy = cfg.layout.subheading.y * H + 46 * unitScale;
        const sCol = inv.stampColorKey === "ink" ? cfg.colors.ink : cfg.colors.accent;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate((inv.stampRot * Math.PI) / 180);
        ctx.scale(sc, sc);
        ctx.globalAlpha *= (inv.stampOpacity / 100) * sp * fadeAlpha;
        ctx.strokeStyle = sCol;
        ctx.fillStyle = sCol;
        ctx.lineWidth = Math.max(3, 5 * unitScale);
        ctx.font = `900 ${(32 * unitScale).toFixed(1)}px "Archivo Black", "Anton", sans-serif`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        const tw = ctx.measureText(inv.stampText.toUpperCase()).width;
        ctx.beginPath();
        ctx.roundRect(-tw / 2 - 18 * unitScale, -24 * unitScale, tw + 36 * unitScale, 48 * unitScale, 6 * unitScale);
        ctx.stroke();
        ctx.fillText(inv.stampText.toUpperCase(), 0, 2 * unitScale);
        ctx.restore();
      }
    }
  }

  // --- 6F. HALFTONE PAGE-PEEL CORNER EXIT ---
  if (ht?.peelOn && exitStyle === "fade" && pExit > 0.004) {
    drawPagePeelCorner(ctx, W, H, pExit, cfg.colors.paper, ht);
  }

  // Optional extra: subtle film scratches overlay
  if (cfg.extras.scratchesOn) {
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.32)";
    ctx.lineWidth = Math.max(0.8, 1.1 * unitScale);
    for (let i = 0; i < 6; i++) {
      const sx = hash(boilSeed + 5, i) * W;
      ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx + (hash(boilSeed, i) - 0.5) * 14, H); ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore(); // end shiftX

  // Equal top & bottom mask bars (when extras.maskBarsOn OR slideLeftMask exit)
  const wantMask = cfg.extras.maskBarsOn || (exitStyle === "slideLeftMask" && pExit > 0.002);
  if (wantMask) {
    const pctFrac = cfg.extras.maskBarsOn
      ? cfg.extras.maskHeightPct / 100
      : (cfg.extras.maskHeightPct / 100) * Math.sin(pExit * Math.PI);
    const barH = Math.round(H * pctFrac);
    ctx.fillStyle = cfg.colors.ink;
    ctx.fillRect(0, 0, W, barH);
    ctx.fillRect(0, H - barH, W, barH);
  }
}
