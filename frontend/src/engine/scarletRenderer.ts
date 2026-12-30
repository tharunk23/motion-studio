import type { ScarletConfig, ScarletElementKey } from "../types/scene";
import { computeScarletTimeline } from "./scarletDefaults";

type RasterSource = HTMLImageElement | HTMLCanvasElement;

function getDim(src: RasterSource): [number, number] {
  if (src instanceof HTMLImageElement) return [src.naturalWidth || src.width, src.naturalHeight || src.height];
  return [src.width, src.height];
}

function easeVal(t: number, mode: ScarletConfig["animation"]["easing"]): number {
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

export interface ScarletCaches {
  processed: Map<string, HTMLCanvasElement>;
  grainTiles: HTMLCanvasElement[];
}

export function createScarletCaches(): ScarletCaches {
  return { processed: new Map(), grainTiles: [] };
}

function getGrainTile(caches: ScarletCaches, variant: number): HTMLCanvasElement {
  const idx = ((variant % 4) + 4) % 4;
  if (caches.grainTiles[idx]) return caches.grainTiles[idx];
  const sz = 160;
  const c = document.createElement("canvas");
  c.width = sz; c.height = sz;
  const ctx = c.getContext("2d")!;
  const id = ctx.createImageData(sz, sz);
  const d = id.data;
  let s = (idx + 1) * 9137;
  for (let i = 0; i < d.length; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const v = (s >>> 24) & 255;
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  caches.grainTiles[idx] = c;
  return c;
}

function getProcessedSubject(
  src: RasterSource,
  url: string,
  caches: ScarletCaches,
  opts: { brightness: number; contrast: number; cropZoom: number; panX: number; panY: number }
): HTMLCanvasElement {
  const key = [url, opts.brightness.toFixed(2), opts.contrast.toFixed(2), opts.cropZoom.toFixed(2), opts.panX.toFixed(2), opts.panY.toFixed(2)].join("|");
  const hit = caches.processed.get(key);
  if (hit) return hit;

  const [iw, ih] = getDim(src);
  const maxSide = 1400;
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
  ctx.filter = `brightness(${opts.brightness.toFixed(2)}) contrast(${opts.contrast.toFixed(2)})`;
  ctx.drawImage(src, dx, dy, sw, sh);

  if (caches.processed.size > 16) {
    const oldest = caches.processed.keys().next().value;
    if (oldest) caches.processed.delete(oldest);
  }
  caches.processed.set(key, c);
  return c;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = (hex || "#C81020").replace("#", "").trim();
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0");
  const n = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(n)) return [200, 16, 32];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export interface ScarletHitRect {
  key: Extract<ScarletElementKey, "image" | "subHeading" | "mainHeading">;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function getScarletHitBoxes(W: number, H: number, cfg: ScarletConfig): ScarletHitRect[] {
  const vis = cfg.visibility || {};
  const boxes: ScarletHitRect[] = [];
  if (vis.image !== false) {
    const b = cfg.layout.image;
    const w = b.w * b.scale * W;
    const h = b.h * b.scale * H;
    boxes.push({ key: "image", label: "Cutout Image", x: b.x * W - w / 2, y: b.y * H - h / 2, w, h });
  }
  if (vis.mainHeading !== false) {
    const m = cfg.layout.mainHeading;
    const w = Math.min(W * 0.90, W * (cfg.aspectKey === "9:16" ? 0.88 : 0.62) * m.scale * cfg.mainHeading.fontSize);
    const h = Math.max(48, H * (cfg.aspectKey === "9:16" ? 0.12 : 0.18) * m.scale * cfg.mainHeading.fontSize);
    boxes.push({ key: "mainHeading", label: "Main Heading", x: m.x * W - w / 2, y: m.y * H - h / 2, w, h });
  }
  if (vis.subHeading !== false) {
    const s = cfg.layout.subHeading;
    const w = Math.min(W * 0.80, W * (cfg.aspectKey === "9:16" ? 0.68 : 0.42) * s.scale * cfg.subHeading.fontSize);
    const h = Math.max(30, H * 0.055 * s.scale * cfg.subHeading.fontSize);
    boxes.push({ key: "subHeading", label: "Sub Heading", x: s.x * W - w / 2, y: s.y * H - h / 2, w, h });
  }
  return boxes;
}

export function renderScarletLetterboxFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  cfg: ScarletConfig,
  rawTimeSec: number,
  images: Map<string, RasterSource>,
  caches: ScarletCaches
) {
  const tl = computeScarletTimeline(cfg);
  const t = cfg.animation.loop ? ((rawTimeSec % tl.total) + tl.total) % tl.total : Math.max(0, Math.min(tl.total, rawTimeSec));
  const vis = cfg.visibility || {};
  const minSide = Math.min(W, H);
  const unitScale = minSide / 1080;
  const easing = cfg.animation.easing;

  // Deterministic stage progress
  const pBg = easeVal((t - tl.s1Start) / Math.max(0.05, tl.s1End - tl.s1Start), easing);
  const pMaskIn = cfg.mask.on ? easeVal((t - tl.maskStart) / Math.max(0.05, tl.maskEnd - tl.maskStart), easing) : 0;
  const pExit = t > tl.exitStart ? easeVal((t - tl.exitStart) / Math.max(0.05, tl.total - tl.exitStart), easing) : 0;
  const exitDir = cfg.animation.exitReverse ? 1 : -1;
  const compShiftX = exitDir * pExit * cfg.animation.slideDist * W;
  // Mask bars always equal height; retract smoothly together with composition slide-out
  const maskFrac = cfg.mask.on && vis.mask !== false ? (cfg.mask.heightPct / 100) * pMaskIn * (1 - pExit) : 0;

  // --- 1. BASE BACKGROUND & GLOW (from Main Text Color) ---
  ctx.save();
  ctx.fillStyle = cfg.colors.bg;
  ctx.fillRect(0, 0, W, H);

  if (vis.bg !== false && pBg > 0.002) {
    const bg = cfg.background;
    const [mr, mg, mb] = hexToRgb(cfg.colors.main);
    const glowAlpha = Math.max(0, Math.min(0.85, (bg.glowOpacity / 100) * pBg * (1 - pExit)));

    if (glowAlpha > 0.002) {
      // Soft radial glow anchored at gradPosX / gradPosY
      const gx = (bg.gradPosX / 100) * W;
      const gy = (bg.gradPosY / 100) * H;
      const spreadR = Math.max(W, H) * Math.max(0.2, bg.gradSpread / 100) * 0.72;
      const rg = ctx.createRadialGradient(gx, gy, 0, gx, gy, spreadR);
      rg.addColorStop(0, `rgba(${mr},${mg},${mb},${glowAlpha.toFixed(3)})`);
      rg.addColorStop(0.55, `rgba(${mr},${mg},${mb},${(glowAlpha * 0.35).toFixed(3)})`);
      rg.addColorStop(1, `rgba(${mr},${mg},${mb},0)`);
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, W, H);

      // Matching directional linear wash at gradAngle
      const rad = (bg.gradAngle * Math.PI) / 180;
      const lx = Math.cos(rad) * W * 0.5;
      const ly = Math.sin(rad) * H * 0.5;
      const lg = ctx.createLinearGradient(W * 0.5 - lx, H * 0.5 - ly, W * 0.5 + lx, H * 0.5 + ly);
      lg.addColorStop(0, `rgba(${mr},${mg},${mb},${(glowAlpha * 0.55).toFixed(3)})`);
      lg.addColorStop(1, `rgba(${mr},${mg},${mb},0)`);
      ctx.fillStyle = lg;
      ctx.fillRect(0, 0, W, H);
    }

    // Subtle faint vertical-line texture (matching Scarlet Cinema reference)
    if (bg.vertLinesOpacity > 0) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(0.45, (bg.vertLinesOpacity / 100) * 0.22 * pBg * (1 - pExit)));
      ctx.fillStyle = "rgba(255,255,255,0.22)";
      const spacing = Math.max(4, Math.round(7 * unitScale));
      for (let x = 0; x < W; x += spacing) {
        ctx.fillRect(x, 0, 1, H);
      }
      ctx.restore();
    }
  }

  // Helper: Draw Sub Heading (word-by-word rise + blur clear)
  const drawSubHeading = () => {
    if (vis.subHeading === false || !cfg.subHeading.text.trim()) return;
    const sh = cfg.subHeading;
    const lay = cfg.layout.subHeading;
    const words = sh.text.toUpperCase().trim().split(/\s+/).filter(Boolean);
    if (!words.length) return;
    const basePx = cfg.aspectKey === "9:16" ? H * 0.025 : H * 0.044;
    const px = Math.max(10, basePx * lay.scale * sh.fontSize);
    const lsCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
    ctx.save();
    ctx.font = `${sh.fontWeight} ${px.toFixed(1)}px "${sh.fontFamily || "Montserrat"}", "Inter", sans-serif`;
    if ("letterSpacing" in lsCtx) lsCtx.letterSpacing = `${sh.letterSpacing.toFixed(3)}em`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";

    const spaceW = ctx.measureText(" ").width + px * Math.max(0.18, sh.letterSpacing * 0.85);
    const wordWidths = words.map((w) => ctx.measureText(w).width);
    const totalW = wordWidths.reduce((s, w) => s + w, 0) + spaceW * Math.max(0, words.length - 1);
    let cursorX = lay.x * W - totalW / 2;
    if (sh.align === "left") cursorX = lay.x * W - totalW * 0.05;
    else if (sh.align === "right") cursorX = lay.x * W - totalW * 0.95;

    const baseY = lay.y * H;
    words.forEach((word, i) => {
      const wStart = tl.subStart + i * Math.max(0, cfg.animation.subStagger);
      const wp = easeVal((t - wStart) / Math.max(0.05, cfg.animation.subWordDur), easing);
      if (wp > 0.004) {
        const wy = baseY + (1 - wp) * 14 * unitScale;
        const blur = (1 - wp) * 7 * unitScale;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, (sh.opacity / 100) * wp));
        if (blur > 0.25) ctx.filter = `blur(${blur.toFixed(1)}px)`;
        if (sh.glow > 0) {
          ctx.shadowColor = cfg.colors.sub;
          ctx.shadowBlur = sh.glow * unitScale;
        }
        ctx.fillStyle = cfg.colors.sub;
        ctx.fillText(word, cursorX, wy);
        ctx.restore();
      }
      cursorX += wordWidths[i] + spaceW;
    });
    ctx.restore();
  };

  // Helper: Draw Main Heading (letter-by-letter brightening + slight tracking-in)
  const drawMainHeading = () => {
    if (vis.mainHeading === false || !cfg.mainHeading.text.trim()) return;
    const mh = cfg.mainHeading;
    const lay = cfg.layout.mainHeading;
    const text = mh.text.toUpperCase().trim();
    const chars = Array.from(text);
    const basePx = cfg.aspectKey === "9:16" ? H * 0.118 : cfg.aspectKey === "4:5" ? H * 0.135 : H * 0.205;
    const px = Math.max(20, basePx * lay.scale * mh.fontSize);
    const safeMaxW = W * 0.90;

    ctx.save();
    ctx.font = `${mh.fontWeight} ${px.toFixed(1)}px "${mh.fontFamily || "Bebas Neue"}", "Oswald", "Anton", sans-serif`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";

    // Fit tightly within 5% horizontal safe margins if user types a very long word
    const baseCharWidths = chars.map((ch) => Math.max(ch === " " ? px * 0.25 : px * 0.18, ctx.measureText(ch).width));
    const baseTrack = px * mh.letterSpacing;
    const estWidth = baseCharWidths.reduce((s, w) => s + w, 0) + baseTrack * Math.max(0, chars.length - 1);
    const fitScale = estWidth > safeMaxW ? safeMaxW / estWidth : 1;

    const scaledPx = px * fitScale;
    ctx.font = `${mh.fontWeight} ${scaledPx.toFixed(1)}px "${mh.fontFamily || "Bebas Neue"}", "Oswald", "Anton", sans-serif`;
    const charWidths = chars.map((ch) => (ch === " " ? scaledPx * 0.28 : ctx.measureText(ch).width));
    const finalTrack = scaledPx * mh.letterSpacing;
    const totalTrackExtra = (1 - easeVal((t - tl.mainStart) / Math.max(0.15, tl.mainEnd - tl.mainStart), easing)) * scaledPx * 0.08;
    const stepTrack = finalTrack + totalTrackExtra;
    const totalW = charWidths.reduce((s, w) => s + w, 0) + stepTrack * Math.max(0, chars.length - 1);

    let cx = lay.x * W - totalW / 2;
    if (mh.align === "left") cx = Math.max(W * 0.05, lay.x * W - totalW * 0.05);
    else if (mh.align === "right") cx = Math.min(W * 0.95 - totalW, lay.x * W - totalW * 0.95);

    const [mr, mg, mb] = hexToRgb(cfg.colors.main);
    let animIdx = 0;
    chars.forEach((ch, i) => {
      const cw = charWidths[i];
      if (ch !== " ") {
        const lStart = tl.mainStart + animIdx * Math.max(0, cfg.animation.mainStagger);
        const lp = easeVal((t - lStart) / Math.max(0.05, cfg.animation.mainLetterDur), easing);
        animIdx += 1;
        if (lp > 0.004) {
          // Starts dark & low-opacity, brightens cleanly to full main color
          const shade = 0.22 + 0.78 * lp;
          const cr = Math.round(mr * shade);
          const cg = Math.round(mg * shade);
          const cb = Math.round(mb * shade);
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, (mh.opacity / 100) * (0.14 + 0.86 * lp)));
          if (mh.glow > 0 && lp > 0.35) {
            ctx.shadowColor = `rgba(${mr},${mg},${mb},0.75)`;
            ctx.shadowBlur = mh.glow * lp * unitScale;
          }
          ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
          ctx.fillText(ch, cx + cw / 2, lay.y * H);
          ctx.restore();
        }
      }
      cx += cw + stepTrack;
    });
    ctx.restore();
  };

  // Helper: Draw Cutout Subject Image (slow zoom-in + downward drift)
  const drawSubject = () => {
    if (vis.image === false) return;
    const im = cfg.image;
    const src = images.get(im.url);
    if (!src || getDim(src)[0] <= 0) return;

    const proc = getProcessedSubject(src, im.url, caches, {
      brightness: im.brightness,
      contrast: im.contrast,
      cropZoom: im.cropZoom,
      panX: im.panX,
      panY: im.panY,
    });
    const b = cfg.layout.image;
    const bw = b.w * b.scale * W;
    const bh = b.h * b.scale * H;
    const ir = proc.width / Math.max(1, proc.height);
    let dw = bw, dh = bw / ir;
    if (dh > bh) { dh = bh; dw = bh * ir; }

    const clipFrac = Math.max(0, Math.min(1, t / Math.max(0.1, tl.total)));
    const zScale = im.driftOn ? 1 + (im.zoomAmount / 100) * clipFrac : 1;
    const driftY = im.driftOn ? (im.driftAmount / 100) * H * 0.25 * clipFrac : 0;

    ctx.save();
    ctx.globalAlpha = pBg;
    ctx.translate(b.x * W, b.y * H + driftY);
    ctx.scale(zScale, zScale);
    if (im.shadow > 0) {
      ctx.shadowColor = `rgba(0,0,0,${Math.min(0.85, (im.shadow / 100) * 0.85).toFixed(3)})`;
      ctx.shadowBlur = 42 * unitScale;
      ctx.shadowOffsetY = 20 * unitScale;
    }
    ctx.drawImage(proc, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  };

  // --- 2. COMPOSITION GROUP (slides out to the left on exit) ---
  ctx.save();
  ctx.translate(compShiftX, 0);
  if (cfg.mainHeading.behindSubject) {
    drawMainHeading();
    drawSubject();
  } else {
    drawSubject();
    drawMainHeading();
  }
  drawSubHeading();
  ctx.restore();

  // Optional slight vignette over scene
  if (cfg.image.vignette > 0) {
    const vg = ctx.createRadialGradient(W * 0.5, H * 0.48, minSide * 0.28, W * 0.5, H * 0.5, Math.hypot(W, H) * 0.56);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, cfg.colors.bg);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(0.85, (cfg.image.vignette / 100) * 0.72));
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // Deterministic film grain overlay
  if (vis.bg !== false && cfg.background.grainOpacity > 0 && pBg > 0.01) {
    const tile = getGrainTile(caches, Math.floor(t * 24));
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(0.28, (cfg.background.grainOpacity / 100) * 0.22 * pBg * (1 - pExit)));
    ctx.globalCompositeOperation = "overlay";
    const pat = ctx.createPattern(tile, "repeat");
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }

  // --- 3. EQUAL TOP & BOTTOM LETTERBOX MASK BARS ---
  if (maskFrac > 0.0005) {
    const barH = Math.round(H * maskFrac);
    ctx.fillStyle = cfg.colors.bg;
    ctx.fillRect(0, 0, W, barH);
    ctx.fillRect(0, H - barH, W, barH);
  }
  ctx.restore();
}
