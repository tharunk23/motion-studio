import type { PrismConfig, PrismElementKey, PrismSlotImg } from "../types/scene";
import { computePrismTimeline, hexToRgb, shadeColor } from "./prismDefaults";

type RasterSource = HTMLImageElement | HTMLCanvasElement;

function getDim(src: RasterSource): [number, number] {
  if (src instanceof HTMLImageElement) return [src.naturalWidth || src.width, src.naturalHeight || src.height];
  return [src.width, src.height];
}

function easeVal(t: number, mode: PrismConfig["animation"]["easing"]): number {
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

export interface PrismCaches {
  processed: Map<string, HTMLCanvasElement>;
  refCanvas?: HTMLCanvasElement;
}

export function createPrismCaches(): PrismCaches {
  return { processed: new Map() };
}

function drawPlaceholderBox(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  label: string,
  accentHex: string,
  unitScale: number
) {
  const [r, g, b] = hexToRgb(accentHex);
  const rad = Math.min(w, h) * 0.08;
  ctx.save();
  ctx.fillStyle = `rgba(${r},${g},${b},0.10)`;
  ctx.strokeStyle = `rgba(255,255,255,0.48)`;
  ctx.lineWidth = Math.max(1.5, 2.2 * unitScale);
  ctx.setLineDash([Math.max(5, 9 * unitScale), Math.max(4, 7 * unitScale)]);
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, rad);
  ctx.fill();
  ctx.stroke();
  ctx.setLineDash([]);

  // Minimal geometric image icon (no cartoons/characters)
  const iconSz = Math.max(18, Math.min(w, h) * 0.28);
  const iy = -iconSz * 0.22;
  ctx.strokeStyle = "rgba(255,255,255,0.78)";
  ctx.fillStyle = "rgba(255,255,255,0.78)";
  ctx.lineWidth = Math.max(1.5, 2.2 * unitScale);
  ctx.beginPath();
  ctx.roundRect(-iconSz * 0.62, iy - iconSz * 0.42, iconSz * 1.24, iconSz * 0.84, iconSz * 0.12);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-iconSz * 0.25, iy - iconSz * 0.14, iconSz * 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-iconSz * 0.46, iy + iconSz * 0.30);
  ctx.lineTo(-iconSz * 0.08, iy - iconSz * 0.02);
  ctx.lineTo(iconSz * 0.14, iy + iconSz * 0.18);
  ctx.lineTo(iconSz * 0.32, iy + iconSz * 0.02);
  ctx.lineTo(iconSz * 0.48, iy + iconSz * 0.30);
  ctx.closePath();
  ctx.fill();

  const fontPx = Math.max(11, Math.min(34, Math.min(w, h) * 0.12));
  ctx.font = `700 ${fontPx.toFixed(1)}px "JetBrains Mono", "Montserrat", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fillText(label, 0, iconSz * 0.56);
  ctx.restore();
}

function getProcessedSlot(
  src: RasterSource,
  url: string,
  caches: PrismCaches,
  slot: PrismSlotImg,
  tint?: { on: boolean; color: string; intensity: number; mode: "duotone" | "hueShift" }
): HTMLCanvasElement {
  const key = [
    url, slot.cropZoom.toFixed(2), slot.panX.toFixed(2), slot.panY.toFixed(2),
    slot.brightness.toFixed(2), slot.contrast.toFixed(2),
    tint?.on ? `${tint.mode}:${tint.color}:${tint.intensity}` : "notint",
  ].join("|");
  const hit = caches.processed.get(key);
  if (hit) return hit;

  const [iw, ih] = getDim(src);
  const maxSide = 1280;
  const s = Math.min(1, maxSide / Math.max(1, iw || 300, ih || 300));
  const cw = Math.max(24, Math.round((iw || 300) * s));
  const ch = Math.max(24, Math.round((ih || 300) * s));
  const c = document.createElement("canvas");
  c.width = cw; c.height = ch;
  const ctx = c.getContext("2d")!;

  const z = Math.max(1, slot.cropZoom || 1);
  const sw = cw * z;
  const sh = ch * z;
  const dx = (cw - sw) / 2 - slot.panX * cw * 0.5;
  const dy = (ch - sh) / 2 - slot.panY * ch * 0.5;

  const filters = [
    `brightness(${slot.brightness.toFixed(2)})`,
    `contrast(${slot.contrast.toFixed(2)})`,
    tint?.on && tint.mode === "duotone" && tint.intensity > 0
      ? `grayscale(${Math.min(1, (tint.intensity / 100) * 0.92).toFixed(2)})`
      : "",
  ].filter(Boolean).join(" ");
  ctx.filter = filters;
  ctx.drawImage(src, dx, dy, sw, sh);
  ctx.filter = "none";

  if (tint?.on && tint.intensity > 0) {
    ctx.save();
    ctx.globalCompositeOperation = tint.mode === "duotone" ? "source-atop" : "source-atop";
    ctx.globalAlpha = Math.min(0.85, (tint.intensity / 100) * (tint.mode === "duotone" ? 0.65 : 0.42));
    ctx.fillStyle = tint.color;
    ctx.fillRect(0, 0, cw, ch);
    ctx.restore();
    if (tint.mode === "hueShift") {
      // Soft screen glaze preserves highlights & original depth
      ctx.save();
      ctx.globalCompositeOperation = "color";
      ctx.globalAlpha = Math.min(0.75, tint.intensity / 100);
      ctx.fillStyle = tint.color;
      ctx.fillRect(0, 0, cw, ch);
      ctx.restore();
      // Preserve alpha mask of cutout
      ctx.save();
      ctx.globalCompositeOperation = "destination-in";
      ctx.drawImage(src, dx, dy, sw, sh);
      ctx.restore();
    }
  }

  if (caches.processed.size > 20) {
    const oldest = caches.processed.keys().next().value;
    if (oldest) caches.processed.delete(oldest);
  }
  caches.processed.set(key, c);
  return c;
}

export interface PrismHitRect {
  key: Extract<PrismElementKey, "mImg" | "sImg" | "heading" | "subHeading">;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function getPrismHitBoxes(W: number, H: number, cfg: PrismConfig): PrismHitRect[] {
  const vis = cfg.visibility || {};
  const boxes: PrismHitRect[] = [];
  if (vis.mImg !== false) {
    const b = cfg.layout.mImg;
    const w = b.w * b.scale * W;
    const h = b.h * b.scale * H;
    boxes.push({ key: "mImg", label: "m_img (Main)", x: b.x * W - w / 2, y: b.y * H - h / 2, w, h });
  }
  if (cfg.sImg.on && vis.sImg !== false) {
    const s = cfg.sImg;
    const w = s.w * s.scale * W;
    const h = s.h * s.scale * H;
    boxes.push({ key: "sImg", label: "s_img (Sub)", x: s.x * W - w / 2, y: s.y * H - h / 2, w, h });
  }
  if (vis.heading !== false) {
    const hd = cfg.layout.heading;
    const lineCount = Math.max(1, (cfg.heading.text || "").split("\n").length);
    const w = Math.min(W * 0.90, W * (cfg.aspectKey === "9:16" ? 0.78 : 0.56) * hd.scale * cfg.heading.fontSize);
    const h = Math.max(52, H * (cfg.aspectKey === "9:16" ? 0.115 : 0.15) * lineCount * hd.scale * cfg.heading.fontSize);
    boxes.push({ key: "heading", label: "Heading", x: hd.x * W - w / 2, y: hd.y * H - h / 2, w, h });
  }
  if (cfg.subHeading.on && vis.subHeading !== false) {
    const sh = cfg.layout.subHeading;
    const w = Math.min(W * 0.80, W * 0.48 * sh.scale * cfg.subHeading.fontSize);
    const h = Math.max(30, H * 0.055 * sh.scale * cfg.subHeading.fontSize);
    boxes.push({ key: "subHeading", label: "Sub Heading", x: sh.x * W - w / 2, y: sh.y * H - h / 2, w, h });
  }
  return boxes;
}

export function renderPrismColumnsFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  cfg: PrismConfig,
  rawTimeSec: number,
  images: Map<string, RasterSource>,
  caches: PrismCaches
) {
  const tl = computePrismTimeline(cfg);
  const t = cfg.animation.loop ? ((rawTimeSec % tl.total) + tl.total) % tl.total : Math.max(0, Math.min(tl.total, rawTimeSec));
  const vis = cfg.visibility || {};
  const minSide = Math.min(W, H);
  const unitScale = minSide / 1080;
  const easing = cfg.animation.easing;

  const pBg = easeVal((t - tl.s1Start) / Math.max(0.05, tl.s1End - tl.s1Start), easing);
  const pExit = t > tl.exitStart ? easeVal((t - tl.exitStart) / Math.max(0.05, tl.total - tl.exitStart), easing) : 0;
  const exitStyle = cfg.animation.exitStyle;
  const exitDir = cfg.animation.exitReverse ? 1 : -1;

  // --- 1. GRADIENT BACKGROUND (derived from Main Color) ---
  ctx.save();
  const darkFactor = 0.06 + (1 - cfg.background.darkness / 100) * 0.55;
  const brightFactor = 0.45 + (cfg.background.brightness / 100) * 0.85;
  const darkCol = shadeColor(cfg.colors.main, darkFactor);
  const brightCol = shadeColor(cfg.colors.main, brightFactor);
  const rad = (cfg.background.angle * Math.PI) / 180;
  const spreadMul = Math.max(0.25, cfg.background.spread / 100);
  const gx = Math.cos(rad) * W * 0.52 * spreadMul;
  const gy = Math.sin(rad) * H * 0.52 * spreadMul;
  const bgGrad = ctx.createLinearGradient(W * 0.5 - gx, H * 0.5 - gy, W * 0.5 + gx, H * 0.5 + gy);
  bgGrad.addColorStop(0, darkCol);
  bgGrad.addColorStop(1, brightCol);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle center glow boost from main color
  const [mr, mg, mb] = hexToRgb(cfg.colors.main);
  const rg = ctx.createRadialGradient(W * 0.5, H * 0.52, minSide * 0.05, W * 0.5, H * 0.52, Math.hypot(W, H) * 0.55 * spreadMul);
  rg.addColorStop(0, `rgba(${mr},${mg},${mb},${(0.26 * (cfg.background.brightness / 100)).toFixed(3)})`);
  rg.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, W, H);

  // Optional b_img behind/layered onto gradient
  if (cfg.bImg.on && vis.bImg !== false && cfg.bImg.opacity > 0) {
    const bp = easeVal((t - tl.s1Start) / Math.max(0.05, tl.s1End - tl.s1Start), easing);
    const bSrc = cfg.bImg.url ? images.get(cfg.bImg.url) : null;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, (cfg.bImg.opacity / 100) * bp * (exitStyle === "fade" ? Math.max(0, 1 - pExit * 1.1) : 1)));
    const bScale = cfg.bImg.entrance === "zoomOut" ? 1.14 - 0.14 * bp : cfg.bImg.scale;
    const bOffY = cfg.bImg.entrance === "slideUp" ? (1 - bp) * H * 0.08 : 0;
    ctx.translate(cfg.bImg.x * W, cfg.bImg.y * H + bOffY);
    ctx.scale(bScale, bScale);
    if (bSrc && getDim(bSrc)[0] > 0) {
      const proc = getProcessedSlot(bSrc, cfg.bImg.url, caches, cfg.bImg);
      const ir = proc.width / Math.max(1, proc.height);
      let dw = W, dh = W / ir;
      if (dh < H) { dh = H; dw = H * ir; }
      ctx.drawImage(proc, -dw / 2, -dh / 2, dw, dh);
    } else {
      drawPlaceholderBox(ctx, W * 0.82, H * 0.82, "b_img", cfg.colors.main, unitScale);
    }
    ctx.restore();
  }

  // --- 2. DIAGONAL BACKGROUND LINES & CIRCLE OUTLINES ---
  if (cfg.lines.on && vis.lines !== false && pBg > 0.004) {
    const driftShift = cfg.lines.driftOn ? Math.sin(t * 0.9) * 28 * unitScale : 0;
    const linesAlpha = Math.max(0, Math.min(1, (cfg.lines.opacity / 100) * pBg * (exitStyle === "fade" ? Math.max(0, 1 - pExit * 1.2) : 1)));
    ctx.save();
    ctx.globalAlpha = linesAlpha;
    ctx.strokeStyle = shadeColor(cfg.colors.main, 1.48);
    ctx.lineWidth = Math.max(0.5, cfg.lines.thickness * unitScale);

    const cnt = Math.max(0, Math.round(cfg.lines.count));
    if (cnt > 0) {
      ctx.save();
      ctx.translate(W * 0.5 + driftShift, H * 0.5);
      ctx.rotate((cfg.lines.angle * Math.PI) / 180);
      const span = Math.hypot(W, H) * 1.2;
      const step = span / Math.max(1, cnt + 1);
      ctx.beginPath();
      for (let i = 1; i <= cnt; i++) {
        const y = -span / 2 + i * step;
        ctx.moveTo(-span, y);
        ctx.lineTo(span, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    if (cfg.lines.circleOn) {
      const cr = minSide * cfg.lines.circleSize * 0.45;
      const cx = cfg.lines.circleX * W + driftShift * 0.35;
      const cy = cfg.lines.circleY * H;
      ctx.beginPath();
      ctx.arc(cx, cy, cr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = linesAlpha * 0.55;
      ctx.beginPath();
      ctx.arc(cx, cy, cr * 1.26, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Exit composition wrapper for slideLeft / slideLeftMask
  const compShiftX = (exitStyle === "slideLeft" || exitStyle === "slideLeftMask") ? exitDir * pExit * W * 1.15 : 0;
  // For "fade" exit: heading & rectangles fade out first (pExit 0..0.62), then m_img fades out smoothly (pExit 0.38..1.0)
  const rectHeadExitA = exitStyle === "fade" ? Math.max(0, 1 - pExit / 0.62) : 1;
  const imgExitA = exitStyle === "fade" ? Math.max(0, 1 - Math.max(0, pExit - 0.38) / 0.62) : 1;

  ctx.save();
  ctx.translate(compShiftX, 0);

  // --- 3. THREE VERTICAL RECTANGLES ---
  if (cfg.rects.on && vis.rects !== false) {
    cfg.rects.items.forEach((rc, idx) => {
      const rStart = tl.rectStart + idx * Math.max(0, cfg.animation.rectStagger);
      const rp = easeVal((t - rStart) / Math.max(0.05, cfg.animation.rectSlideDur), easing);
      if (rp <= 0.004 || rectHeadExitA <= 0.004) return;
      const rw = rc.w * W;
      const rh = rc.h * H;
      let ox = 0, oy = 0;
      const dist = (1 - rp) * cfg.rects.slideDist;
      if (cfg.rects.slideDir === "top") oy = -dist * H;
      else if (cfg.rects.slideDir === "bottom") oy = dist * H;
      else if (cfg.rects.slideDir === "left") ox = -dist * W;
      else ox = dist * W;

      const fillCol = rc.shade === "darker" ? shadeColor(cfg.colors.main, 0.42) : rc.shade === "lighter" ? shadeColor(cfg.colors.main, 1.32) : cfg.colors.main;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, (rc.opacity / 100) * Math.min(1, rp * 1.3) * rectHeadExitA));
      ctx.fillStyle = fillCol;
      ctx.fillRect(rc.x * W - rw / 2 + ox, oy + (cfg.rects.slideDir === "bottom" ? H - rh : 0), rw, rh);
      ctx.restore();
    });
  }

  // --- 4 & 5. m_img & MIRRORED REFLECTION ---
  const pImg = easeVal((t - tl.imgStart) / Math.max(0.05, cfg.animation.imgInDur), easing);
  if (vis.mImg !== false && pImg > 0.004 && imgExitA > 0.004) {
    const b = cfg.layout.mImg;
    const bw = b.w * b.scale * W;
    const bh = b.h * b.scale * H;
    const mSrc = cfg.mImg.url ? images.get(cfg.mImg.url) : null;
    const hasRealImg = Boolean(mSrc && getDim(mSrc)[0] > 0);
    const clipFrac = Math.max(0, Math.min(1, t / Math.max(0.1, tl.total)));
    const zScale = (0.96 + 0.04 * pImg) * (cfg.mImg.driftOn ? 1 + (cfg.mImg.zoomAmount / 100) * clipFrac : 1);
    const driftY = cfg.mImg.driftOn ? (cfg.mImg.driftAmount / 100) * H * 0.16 * clipFrac : 0;
    const riseY = (1 - pImg) * 26 * unitScale;
    const cx = b.x * W;
    const cy = b.y * H + driftY + riseY;

    let drawW = bw, drawH = bh;
    let procCanvas: HTMLCanvasElement | null = null;
    if (hasRealImg && mSrc) {
      procCanvas = getProcessedSlot(mSrc, cfg.mImg.url, caches, cfg.mImg, {
        on: cfg.mImg.filterOn,
        color: cfg.colors.main,
        intensity: cfg.mImg.filterIntensity,
        mode: cfg.mImg.filterMode,
      });
      const ir = procCanvas.width / Math.max(1, procCanvas.height);
      drawW = bw; drawH = bw / ir;
      if (drawH > bh) { drawH = bh; drawW = bh * ir; }
    }

    // 4. Mirrored Reflection below m_img
    if (cfg.reflection.on && vis.reflection !== false && cfg.reflection.opacity > 0) {
      const refH = Math.max(12, drawH * zScale * cfg.reflection.squash);
      const refW = drawW * zScale;
      const refTop = cy + (drawH * zScale) / 2 + cfg.reflection.gap * unitScale;

      ctx.save();
      if (!caches.refCanvas) caches.refCanvas = document.createElement("canvas");
      const tmp = caches.refCanvas;
      const rwPx = Math.max(16, Math.round(refW));
      const rhPx = Math.max(16, Math.round(refH));
      if (tmp.width !== rwPx || tmp.height !== rhPx) { tmp.width = rwPx; tmp.height = rhPx; }
      const tctx = tmp.getContext("2d")!;
      tctx.clearRect(0, 0, rwPx, rhPx);
      tctx.save();
      tctx.translate(0, tmp.height);
      tctx.scale(1, -1);
      if (cfg.reflection.blur > 0.25) tctx.filter = `blur(${(cfg.reflection.blur * unitScale).toFixed(1)}px)`;
      if (procCanvas) {
        tctx.drawImage(procCanvas, 0, 0, tmp.width, tmp.height);
      } else {
        tctx.translate(tmp.width / 2, tmp.height / 2);
        drawPlaceholderBox(tctx, tmp.width, tmp.height, "m_img", cfg.colors.main, unitScale);
      }
      tctx.restore();

      // Fade mask on reflection
      tctx.globalCompositeOperation = "destination-in";
      const fg = tctx.createLinearGradient(0, 0, 0, tmp.height * Math.max(0.1, cfg.reflection.fadeLength / 100));
      fg.addColorStop(0, "rgba(0,0,0,1)");
      fg.addColorStop(1, "rgba(0,0,0,0)");
      tctx.fillStyle = fg;
      tctx.fillRect(0, 0, tmp.width, tmp.height);

      ctx.globalAlpha = Math.max(0, Math.min(1, (cfg.reflection.opacity / 100) * pImg * imgExitA));
      ctx.drawImage(tmp, cx - refW / 2, refTop, refW, refH);
      ctx.restore();
    }

    // 5. Main Image (or clean m_img placeholder)
    ctx.save();
    ctx.globalAlpha = pImg * imgExitA;
    ctx.translate(cx, cy);
    ctx.scale(zScale, zScale);
    if (cfg.mImg.shadow > 0) {
      ctx.shadowColor = `rgba(0,0,0,${Math.min(0.85, (cfg.mImg.shadow / 100) * 0.78).toFixed(3)})`;
      ctx.shadowBlur = 34 * unitScale;
      ctx.shadowOffsetY = 16 * unitScale;
    }
    if (procCanvas) {
      ctx.drawImage(procCanvas, -drawW / 2, -drawH / 2, drawW, drawH);
    } else {
      drawPlaceholderBox(ctx, drawW, drawH, "m_img", cfg.colors.main, unitScale);
    }
    ctx.restore();
  }

  // Optional s_img slot (hidden by default)
  if (cfg.sImg.on && vis.sImg !== false && pImg > 0.004 && imgExitA > 0.004) {
    const si = cfg.sImg;
    const sp = easeVal((t - tl.imgStart - 0.1) / Math.max(0.05, cfg.animation.imgInDur), easing);
    const sw = si.w * si.scale * W;
    const sh = si.h * si.scale * H;
    const sOx = si.entrance === "slideRight" ? (1 - sp) * W * 0.18 : 0;
    const sOy = si.entrance === "rise" ? (1 - sp) * H * 0.08 : 0;
    const sSc = si.entrance === "zoomIn" ? 0.78 + 0.22 * sp : 1;
    const sSrc = si.url ? images.get(si.url) : null;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, (si.opacity / 100) * sp * imgExitA));
    ctx.translate(si.x * W + sOx, si.y * H + sOy);
    ctx.scale(sSc, sSc);
    if (si.shadow > 0) {
      ctx.shadowColor = `rgba(0,0,0,${((si.shadow / 100) * 0.65).toFixed(3)})`;
      ctx.shadowBlur = 22 * unitScale;
      ctx.shadowOffsetY = 10 * unitScale;
    }
    if (sSrc && getDim(sSrc)[0] > 0) {
      const proc = getProcessedSlot(sSrc, si.url, caches, si);
      const ir = proc.width / Math.max(1, proc.height);
      let dw = sw, dh = sw / ir;
      if (dh > sh) { dh = sh; dw = sh * ir; }
      ctx.drawImage(proc, -dw / 2, -dh / 2, dw, dh);
    } else {
      drawPlaceholderBox(ctx, sw, sh, "s_img", cfg.colors.main, unitScale);
    }
    ctx.restore();
  }

  // --- 6. OPTIONAL SUB HEADING ---
  if (cfg.subHeading.on && vis.subHeading !== false && cfg.subHeading.text.trim() && rectHeadExitA > 0.004) {
    const sh = cfg.subHeading;
    const sl = cfg.layout.subHeading;
    const sp = easeVal((t - tl.headStart) / Math.max(0.1, 0.45), easing);
    const basePx = cfg.aspectKey === "9:16" ? H * 0.024 : H * 0.042;
    const px = Math.max(10, basePx * sl.scale * sh.fontSize);
    const lsCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, (sh.opacity / 100) * sp * rectHeadExitA));
    ctx.font = `${sh.fontWeight} ${px.toFixed(1)}px "${sh.fontFamily || "Montserrat"}", "Inter", sans-serif`;
    if ("letterSpacing" in lsCtx) lsCtx.letterSpacing = `${sh.letterSpacing.toFixed(3)}em`;
    ctx.fillStyle = sh.color || cfg.colors.second;
    ctx.textAlign = sh.align;
    ctx.textBaseline = "middle";
    if (sh.glow > 0) { ctx.shadowColor = sh.color || cfg.colors.second; ctx.shadowBlur = sh.glow * unitScale; }
    ctx.fillText(sh.text.toUpperCase(), sl.x * W, sl.y * H + (1 - sp) * 14 * unitScale);
    ctx.restore();
  }

  // --- 7. TWO-LINE LETTER-BY-LETTER HEADING ---
  if (vis.heading !== false && cfg.heading.text.trim() && rectHeadExitA > 0.004) {
    const hd = cfg.heading;
    const hl = cfg.layout.heading;
    const lines = hd.text.toUpperCase().split("\n").map((s) => s.trim()).filter(Boolean);
    const basePx = cfg.aspectKey === "9:16" ? H * 0.112 : cfg.aspectKey === "4:5" ? H * 0.125 : H * 0.165;
    const px = Math.max(22, basePx * hl.scale * hd.fontSize);
    const lineStep = px * Math.max(0.75, hd.lineHeight);
    const startY = hl.y * H - ((lines.length - 1) * lineStep) / 2;

    ctx.save();
    ctx.font = `${hd.fontWeight} ${px.toFixed(1)}px "${hd.fontFamily || "Bebas Neue"}", "Anton", sans-serif`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";

    let lineStart = tl.headStart;
    lines.forEach((line, li) => {
      const chars = Array.from(line);
      const widths = chars.map((ch) => (ch === " " ? px * 0.28 : ctx.measureText(ch).width));
      const track = px * hd.letterSpacing;
      const totalW = widths.reduce((s, w) => s + w, 0) + track * Math.max(0, chars.length - 1);
      const fit = totalW > W * 0.90 ? (W * 0.90) / totalW : 1;
      const drawPx = px * fit;
      ctx.font = `${hd.fontWeight} ${drawPx.toFixed(1)}px "${hd.fontFamily || "Bebas Neue"}", "Anton", sans-serif`;
      const fWidths = chars.map((ch) => (ch === " " ? drawPx * 0.28 : ctx.measureText(ch).width));
      const fTrack = drawPx * hd.letterSpacing;
      const fTotalW = fWidths.reduce((s, w) => s + w, 0) + fTrack * Math.max(0, chars.length - 1);

      let cx = hl.x * W - fTotalW / 2;
      if (hd.align === "left") cx = Math.max(W * 0.05, hl.x * W - fTotalW * 0.05);
      else if (hd.align === "right") cx = Math.min(W * 0.95 - fTotalW, hl.x * W - fTotalW * 0.95);

      let animIdx = 0;
      const ly = startY + li * lineStep;
      chars.forEach((ch, ci) => {
        const cw = fWidths[ci];
        if (ch !== " ") {
          const cs = lineStart + animIdx * Math.max(0, cfg.animation.letterStagger);
          const lp = easeVal((t - cs) / Math.max(0.05, cfg.animation.letterDur), easing);
          animIdx += 1;
          if (lp > 0.004) {
            const ry = hd.revealStyle === "fadeRise" ? (1 - lp) * 18 * unitScale : 0;
            const blur = hd.revealStyle === "fadeBlur" ? (1 - lp) * 10 * unitScale : 0;
            ctx.save();
            ctx.globalAlpha = Math.max(0, Math.min(1, (hd.opacity / 100) * (0.08 + 0.92 * lp) * rectHeadExitA));
            if (blur > 0.25) ctx.filter = `blur(${blur.toFixed(1)}px)`;
            if (hd.glow > 0 && lp > 0.3) {
              ctx.shadowColor = cfg.colors.second;
              ctx.shadowBlur = hd.glow * lp * unitScale;
            }
            ctx.fillStyle = cfg.colors.second;
            ctx.fillText(ch, cx + cw / 2, ly + ry);
            ctx.restore();
          }
        }
        cx += cw + fTrack;
      });
      lineStart += Math.max(0.05, cfg.animation.letterDur) + Math.max(0, animIdx - 1) * Math.max(0, cfg.animation.letterStagger) + Math.max(0, cfg.animation.lineDelay);
    });
    ctx.restore();
  }

  ctx.restore(); // end compShiftX

  // Optional slight vignette on m_img/scene
  if (cfg.mImg.vignette > 0) {
    const vg = ctx.createRadialGradient(W * 0.5, H * 0.5, minSide * 0.3, W * 0.5, H * 0.5, Math.hypot(W, H) * 0.56);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, darkCol);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(0.75, (cfg.mImg.vignette / 100) * 0.72));
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // Optional equal top/bottom mask bars when exitStyle === "slideLeftMask"
  if (exitStyle === "slideLeftMask" && pExit > 0.002) {
    const barH = Math.round(H * 0.12 * Math.sin(pExit * Math.PI));
    ctx.fillStyle = darkCol;
    ctx.fillRect(0, 0, W, barH);
    ctx.fillRect(0, H - barH, W, barH);
  }
  ctx.restore();
}
