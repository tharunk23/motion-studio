import type { CinemaConfig } from "../types/scene";
import { computeCinemaTimeline } from "./cinemaDefaults";

type RasterSource = HTMLImageElement | HTMLCanvasElement;

function getDim(src: RasterSource): [number, number] {
  if (src instanceof HTMLImageElement) return [src.naturalWidth, src.naturalHeight];
  return [src.width, src.height];
}

function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function easeVal(t: number, mode: CinemaConfig["animation"]["easing"]): number {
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

export interface CinemaCaches {
  grainTile: HTMLCanvasElement | null;
  grungeTile: HTMLCanvasElement | null;
  portraits: Map<string, HTMLCanvasElement>;
  titleScratch: HTMLCanvasElement | null;
}

export function createCinemaCaches(): CinemaCaches {
  return { grainTile: null, grungeTile: null, portraits: new Map(), titleScratch: null };
}

function getGrainTile(caches: CinemaCaches): HTMLCanvasElement {
  if (caches.grainTile) return caches.grainTile;
  const sz = 200;
  const c = document.createElement("canvas");
  c.width = sz; c.height = sz;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(sz, sz);
  const d = img.data;
  for (let i = 0; i < sz * sz; i++) {
    const v = Math.floor(hash01(i * 1.37 + 9.2) * 255);
    d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  caches.grainTile = c;
  return c;
}

function getGrungeTile(caches: CinemaCaches): HTMLCanvasElement {
  if (caches.grungeTile) return caches.grungeTile;
  const sz = 320;
  const c = document.createElement("canvas");
  c.width = sz; c.height = sz;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, sz, sz);
  // Dark weathered scratches and worn paper blotches
  for (let i = 0; i < 420; i++) {
    const x = hash01(i * 7.3) * sz;
    const y = hash01(i * 13.1) * sz;
    const r = 0.6 + hash01(i * 5.9) * 3.8;
    ctx.fillStyle = hash01(i * 2.1) > 0.35 ? "rgba(0,0,0,0.42)" : "rgba(255,248,236,0.20)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = "rgba(0,0,0,0.34)";
  for (let i = 0; i < 75; i++) {
    const x = hash01(i * 11.1 + 3) * sz;
    const y = hash01(i * 4.7 + 9) * sz;
    ctx.lineWidth = 0.6 + hash01(i * 3.3) * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (hash01(i * 6.7) - 0.5) * 60, y + (hash01(i * 8.1) - 0.5) * 18);
    ctx.stroke();
  }
  caches.grungeTile = c;
  return c;
}

function getProcessedPortrait(
  img: RasterSource,
  url: string,
  caches: CinemaCaches,
  opts: {
    sat01: number;
    contrast: number;
    brightness: number;
    warmth: number;
    tintHex: string;
    tint01: number;
    feather01: number;
    cropZoom: number;
    panX: number;
    panY: number;
    flip: boolean;
  }
): HTMLCanvasElement {
  const key = [
    url, opts.sat01.toFixed(2), opts.contrast.toFixed(2), opts.brightness.toFixed(2),
    Math.round(opts.warmth), opts.tintHex, opts.tint01.toFixed(2), opts.feather01.toFixed(2),
    opts.cropZoom.toFixed(2), opts.panX.toFixed(2), opts.panY.toFixed(2), opts.flip ? 1 : 0,
  ].join("|");
  const hit = caches.portraits.get(key);
  if (hit) return hit;

  const [iw, ih] = getDim(img);
  const maxSide = 980;
  const s = Math.min(1, maxSide / Math.max(1, iw, ih));
  const cw = Math.max(24, Math.round(iw * s));
  const ch = Math.max(24, Math.round(ih * s));
  const c = document.createElement("canvas");
  c.width = cw; c.height = ch;
  const ctx = c.getContext("2d")!;

  const z = Math.max(1, opts.cropZoom || 1);
  const sw = cw * z;
  const sh = ch * z;
  const dx = (cw - sw) / 2 - opts.panX * cw * 0.5;
  const dy = (ch - sh) / 2 - opts.panY * ch * 0.5;

  const filters = [
    `saturate(${opts.sat01.toFixed(2)})`,
    `contrast(${opts.contrast.toFixed(2)})`,
    `brightness(${opts.brightness.toFixed(2)})`,
    opts.warmth > 1 ? `sepia(${Math.min(0.45, opts.warmth / 100).toFixed(2)})` : "",
    opts.warmth < -1 ? `hue-rotate(${Math.round(opts.warmth * 0.5)}deg)` : "",
  ].filter(Boolean).join(" ");

  ctx.save();
  if (opts.flip) {
    ctx.translate(cw, 0);
    ctx.scale(-1, 1);
  }
  ctx.filter = filters || "none";
  ctx.drawImage(img, dx, dy, sw, sh);
  ctx.restore();

  // Subtle theme tint wash (source-atop keeps alpha cutout intact)
  if (opts.tint01 > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = opts.tintHex;
    ctx.globalAlpha = Math.min(0.55, opts.tint01 * 0.45);
    ctx.fillRect(0, 0, cw, ch);
    ctx.restore();
  }

  // Soft bottom-edge feather gradient dissolving portrait seamlessly into darkness
  if (opts.feather01 > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = "destination-in";
    const grad = ctx.createLinearGradient(0, ch * (1 - 0.62 * opts.feather01), 0, ch);
    grad.addColorStop(0, "rgba(0,0,0,1)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cw, ch);
    ctx.restore();
  }

  if (caches.portraits.size > 16) {
    const oldest = caches.portraits.keys().next().value;
    if (oldest) caches.portraits.delete(oldest);
  }
  caches.portraits.set(key, c);
  return c;
}

export interface CinemaHitRect {
  key: "banner" | "title" | "subjectA" | "subjectB";
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function getCinemaHitBoxes(W: number, H: number, cfg: CinemaConfig): CinemaHitRect[] {
  const vis = cfg.visibility || {};
  const isOn = (k: keyof NonNullable<CinemaConfig["visibility"]>) => vis[k] !== false;
  const out: CinemaHitRect[] = [];
  if (isOn("banner")) {
    const bw = cfg.banner.width * W;
    const bh = cfg.banner.height * H;
    const bx = cfg.aspectKey === "16:9" || cfg.aspectKey === "21:9" ? 0 : (W - bw) / 2;
    out.push({ key: "banner", label: "Accent Banner", x: bx, y: cfg.banner.posY * H - bh / 2, w: bw, h: bh });
  }
  if (isOn("title")) {
    const tw = cfg.aspectKey === "16:9" || cfg.aspectKey === "21:9" ? W * 0.44 : W * 0.86;
    const th = cfg.banner.height * H * 0.88;
    out.push({ key: "title", label: "Main Title", x: cfg.layout.title.x * W - tw / 2, y: cfg.layout.title.y * H - th / 2, w: tw, h: th });
  }
  const boxA = cfg.subjects.swapPositions ? cfg.layout.subjectB : cfg.layout.subjectA;
  const boxB = cfg.subjects.swapPositions ? cfg.layout.subjectA : cfg.layout.subjectB;
  if (isOn("subjectA")) {
    const w = boxA.w * boxA.scale * W, h = boxA.h * boxA.scale * H;
    out.push({ key: "subjectA", label: "Subject A", x: boxA.x * W - w / 2, y: boxA.y * H - h / 2, w, h });
  }
  if (isOn("subjectB")) {
    const w = boxB.w * boxB.scale * W, h = boxB.h * boxB.scale * H;
    out.push({ key: "subjectB", label: "Subject B", x: boxB.x * W - w / 2, y: boxB.y * H - h / 2, w, h });
  }
  return out;
}

export function renderCinemaKeyArtFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  cfg: CinemaConfig,
  rawTimeSec: number,
  images: Map<string, RasterSource>,
  caches: CinemaCaches
) {
  const anim = cfg.animation;
  const tl = computeCinemaTimeline(anim);
  const t = anim.loop ? rawTimeSec % tl.total : Math.max(0, Math.min(tl.total, rawTimeSec));
  const exitFactor = anim.exitOn && t > tl.exitStart
    ? Math.max(0, 1 - (t - tl.exitStart) / Math.max(0.15, tl.total - tl.exitStart))
    : 1;

  const pBg = easeVal(t / Math.max(0.05, anim.bgFadeDur), anim.easing) * exitFactor;
  const pBan = easeVal((t - tl.s2Start) / Math.max(0.05, anim.bannerDur), anim.easing) * exitFactor;
  const minSide = Math.min(W, H);
  const unitScale = minSide / 1080;
  const frameSeed = Math.floor(rawTimeSec * 24);
  const vis = cfg.visibility || {};
  const isOn = (k: keyof NonNullable<CinemaConfig["visibility"]>) => vis[k] !== false;
  const driftPhase = anim.parallax ? Math.sin((t / Math.max(1, tl.total)) * Math.PI * 2) : 0;

  // --- 1. BASE COLOR & BACKGROUND PHOTO ---
  ctx.save();
  ctx.fillStyle = cfg.colors.base;
  ctx.fillRect(0, 0, W, H);

  const bgImg = images.get(cfg.background.url);
  if (isOn("bg") && bgImg && getDim(bgImg)[0] > 0 && pBg > 0.005) {
    const [iw, ih] = getDim(bgImg);
    const kb = cfg.background.kenBurns ? 1 + (t / Math.max(1, tl.total)) * 0.05 : 1;
    const z = Math.max(1, cfg.background.cropZoom || 1) * kb;
    const ir = iw / Math.max(1, ih);
    let dw = W * z, dh = dw / ir;
    if (dh < H * z) { dh = H * z; dw = dh * ir; }
    const dx = (W - dw) / 2 - cfg.background.panX * W * 0.35 + driftPhase * 6 * unitScale;
    const dy = (H - dh) / 2 - cfg.background.panY * H * 0.35;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, (cfg.background.opacity / 100) * pBg));
    ctx.globalCompositeOperation = cfg.background.blendMode as GlobalCompositeOperation;
    const bgFilters = [
      cfg.background.desaturate > 0 ? `grayscale(${(cfg.background.desaturate / 100).toFixed(2)})` : "",
      Math.abs(cfg.background.contrast - 1) > 0.01 ? `contrast(${cfg.background.contrast.toFixed(2)})` : "",
      Math.abs(cfg.background.brightness - 1) > 0.01 ? `brightness(${cfg.background.brightness.toFixed(2)})` : "",
      cfg.background.blur > 0.2 ? `blur(${(cfg.background.blur * unitScale).toFixed(1)}px)` : "",
    ].filter(Boolean).join(" ");
    if (bgFilters) ctx.filter = bgFilters;
    ctx.drawImage(bgImg, dx, dy, dw, dh);
    ctx.restore();

    // Optional theme tint harmony pull on background
    if (cfg.tintHarmony > 0) {
      ctx.save();
      ctx.globalCompositeOperation = "soft-light";
      ctx.fillStyle = cfg.colors.banner;
      ctx.globalAlpha = (cfg.tintHarmony / 100) * 0.32 * pBg;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  // Dual atmospheric fade gradients: upper mist wash + deep dark bottom vignette
  if (isOn("bg")) {
    if (cfg.background.mistOpacity > 0) {
      const mh = Math.max(0.15, cfg.background.mistHeight / 100) * H;
      const mg = ctx.createLinearGradient(0, 0, 0, mh);
      mg.addColorStop(0, `rgba(225,222,216,${((cfg.background.mistOpacity / 100) * 0.55).toFixed(3)})`);
      mg.addColorStop(1, "rgba(225,222,216,0)");
      ctx.fillStyle = mg;
      ctx.fillRect(0, 0, W, mh);
    }
    if (cfg.background.vignetteOpacity > 0) {
      const vh = Math.max(0.15, cfg.background.vignetteHeight / 100) * H;
      const soft = Math.max(0.1, cfg.background.vignetteSoftness / 100);
      const vg = ctx.createLinearGradient(0, H - vh * (1 + soft * 0.65), 0, H);
      vg.addColorStop(0, "rgba(0,0,0,0)");
      vg.addColorStop(Math.max(0.1, 1 - soft * 0.35), cfg.colors.base);
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, cfg.background.vignetteOpacity / 100));
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  // Helper to render the distressed horizontal accent banner
  const drawBanner = () => {
    if (!isOn("banner") || pBan <= 0.005) return;
    const bw = cfg.banner.width * W;
    const bh = cfg.banner.height * H;
    const bx = cfg.aspectKey === "16:9" || cfg.aspectKey === "21:9" ? 0 : (W - bw) / 2;
    const by = cfg.banner.posY * H - bh / 2;
    const rad = Math.max(0, cfg.banner.cornerRadius * unitScale);

    ctx.save();
    // Apply Stage 2 banner animation style
    if (anim.bannerStyle === "wipeLeft") {
      ctx.beginPath();
      ctx.rect(bx, by - 12, bw * pBan, bh + 24);
      ctx.clip();
    } else if (anim.bannerStyle === "wipeCenter") {
      const cw = bw * pBan;
      ctx.beginPath();
      ctx.rect(bx + (bw - cw) / 2, by - 12, cw, bh + 24);
      ctx.clip();
    } else if (anim.bannerStyle === "slideLeft") {
      ctx.translate(-(1 - pBan) * W * 1.05, 0);
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, (cfg.banner.opacity / 100) * (anim.bannerStyle === "fade" ? pBan : Math.min(1, pBan * 1.2))));

    // Banner shape (with optional rough brushed edges)
    ctx.beginPath();
    if (cfg.banner.roughEdge) {
      ctx.moveTo(bx, by);
      for (let i = 0; i <= 32; i++) {
        const px = bx + (bw * i) / 32;
        ctx.lineTo(px, by + (hash01(i * 11.7) - 0.5) * 7 * unitScale);
      }
      for (let i = 32; i >= 0; i--) {
        const px = bx + (bw * i) / 32;
        ctx.lineTo(px, by + bh + (hash01(i * 19.3 + 7) - 0.5) * 7 * unitScale);
      }
      ctx.closePath();
    } else {
      ctx.roundRect(bx, by, bw, bh, Math.min(rad, bw / 2, bh / 2));
    }
    ctx.fillStyle = cfg.colors.banner;
    ctx.fill();
    ctx.clip();

    // Inner subtle edge darkening vignette inside banner
    if (cfg.banner.innerVignette > 0) {
      const ig = ctx.createLinearGradient(bx, by, bx, by + bh);
      const a = ((cfg.banner.innerVignette / 100) * 0.42).toFixed(3);
      ig.addColorStop(0, `rgba(0,0,0,${a})`);
      ig.addColorStop(0.22, "rgba(0,0,0,0)");
      ig.addColorStop(0.78, "rgba(0,0,0,0)");
      ig.addColorStop(1, `rgba(0,0,0,${a})`);
      ctx.fillStyle = ig;
      ctx.fillRect(bx, by, bw, bh);
    }

    // Weathered grunge texture pass
    if (cfg.banner.grungeIntensity > 0) {
      const gt = getGrungeTile(caches);
      const pat = ctx.createPattern(gt, "repeat");
      if (pat) {
        ctx.save();
        ctx.globalAlpha = Math.min(0.85, (cfg.banner.grungeIntensity / 100) * 0.72);
        ctx.fillStyle = pat;
        ctx.fillRect(bx, by, bw, bh);
        ctx.restore();
      }
    }
    ctx.restore();
  };

  // Helper to render stacked condensed title text (+ optional secondary copy)
  const drawTitle = () => {
    if (!isOn("title")) return;
    const rawLines = (cfg.text.heading || "").split("\n").map((s) => s.trim()).filter(Boolean);
    if (!rawLines.length) return;
    const isWide = cfg.aspectKey === "16:9" || cfg.aspectKey === "21:9";
    const basePx = isWide ? H * 0.168 : H * 0.105;
    const fontPx = Math.max(22, Math.round(basePx * cfg.text.fontSize));
    const lineH = fontPx * (cfg.text.lineHeight || 0.88);
    const totalH = (rawLines.length - 1) * lineH;
    const textColor = cfg.text.colorOverride?.trim() || cfg.colors.text;

    const tw = Math.max(60, W);
    const th = Math.max(60, H);
    if (!caches.titleScratch) caches.titleScratch = document.createElement("canvas");
    const sc = caches.titleScratch;
    if (sc.width !== tw || sc.height !== th) { sc.width = tw; sc.height = th; }
    const tctx = sc.getContext("2d")!;
    tctx.clearRect(0, 0, tw, th);

    const lsCtx = tctx as CanvasRenderingContext2D & { letterSpacing?: string };
    tctx.font = `900 ${fontPx}px "${cfg.text.fontFamily || "Bebas Neue"}", "Oswald", "Anton", sans-serif`;
    tctx.textBaseline = "middle";
    tctx.textAlign = cfg.text.align;
    tctx.fillStyle = textColor;
    if (cfg.text.shadow > 0) {
      tctx.shadowColor = "rgba(0,0,0,0.6)";
      tctx.shadowBlur = cfg.text.shadow * unitScale;
      tctx.shadowOffsetY = 4 * unitScale;
    }

    const baseX = cfg.layout.title.x * W + (cfg.text.align === "left" ? -W * 0.21 : cfg.text.align === "right" ? W * 0.21 : 0);
    const vShift = cfg.text.vAlign === "top" ? -cfg.banner.height * H * 0.12 : cfg.text.vAlign === "bottom" ? cfg.banner.height * H * 0.12 : 0;
    const startY = cfg.layout.title.y * H + vShift - totalH / 2;

    rawLines.forEach((line, idx) => {
      const start = tl.s3Start + idx * Math.max(0, anim.titleStagger);
      const lp = easeVal((t - start) / Math.max(0.05, anim.titleDur), anim.easing) * exitFactor;
      if (lp <= 0.005) return;

      tctx.save();
      const ly = startY + idx * lineH;
      const trackExtra = anim.titleStyle === "fadeTrack" ? (1 - lp) * 0.22 : 0;
      if ("letterSpacing" in lsCtx) lsCtx.letterSpacing = `${(cfg.text.letterSpacing + trackExtra).toFixed(3)}em`;

      if (anim.titleStyle === "maskSlideUp") {
        tctx.beginPath();
        tctx.rect(0, ly - fontPx * 0.56, W, fontPx * 1.12);
        tctx.clip();
        tctx.globalAlpha = Math.min(1, lp * 1.15);
        tctx.fillText(line.toUpperCase(), baseX, ly + (1 - lp) * fontPx * 0.72);
      } else if (anim.titleStyle === "slideLeft") {
        tctx.globalAlpha = Math.min(1, lp * 1.2);
        tctx.fillText(line.toUpperCase(), baseX - (1 - lp) * W * 0.14, ly);
      } else if (anim.titleStyle === "wipeH") {
        tctx.beginPath();
        tctx.rect(0, ly - fontPx * 0.6, W * lp, fontPx * 1.2);
        tctx.clip();
        tctx.fillText(line.toUpperCase(), baseX, ly);
      } else {
        tctx.globalAlpha = lp;
        tctx.fillText(line.toUpperCase(), baseX, ly);
      }
      tctx.restore();
    });

    // Organic speckle distress wear punched through title so it blends into weathered banner
    if (cfg.text.distress > 0) {
      const gt = getGrungeTile(caches);
      const pat = tctx.createPattern(gt, "repeat");
      if (pat) {
        tctx.save();
        tctx.globalCompositeOperation = "destination-out";
        tctx.globalAlpha = Math.min(0.68, (cfg.text.distress / 100) * 0.58);
        tctx.fillStyle = pat;
        tctx.fillRect(0, 0, W, H);
        tctx.restore();
      }
    }

    ctx.save();
    ctx.drawImage(sc, 0, 0);
    // Optional secondary text fields (off by default)
    const pSecTxt = easeVal((t - (tl.s3Start + 0.3)) / Math.max(0.1, anim.titleDur), anim.easing) * exitFactor;
    if (pSecTxt > 0.01) {
      ctx.globalAlpha = pSecTxt * 0.9;
      ctx.fillStyle = textColor;
      ctx.textAlign = cfg.text.align;
      ctx.textBaseline = "middle";
      const sPx = Math.max(10, Math.round(H * 0.022));
      ctx.font = `700 ${sPx}px "Inter", sans-serif`;
      if (cfg.text.showCredit && cfg.text.credit.trim()) {
        ctx.fillText(cfg.text.credit.toUpperCase(), baseX, cfg.banner.posY * H - cfg.banner.height * H * 0.5 - sPx * 1.3);
      }
      if (cfg.text.showTagline && cfg.text.tagline.trim()) {
        ctx.fillText(cfg.text.tagline.toUpperCase(), baseX, cfg.banner.posY * H + cfg.banner.height * H * 0.5 + sPx * 1.45);
      }
      if (cfg.text.showYear && cfg.text.year.trim()) {
        ctx.textAlign = "right";
        ctx.fillText(cfg.text.year.toUpperCase(), W * 0.95, H * 0.06);
      }
    }
    ctx.restore();
  };

  // Helper to draw both hero cutout portraits
  const drawPortrait = (which: "A" | "B") => {
    const key = which === "A" ? "subjectA" : "subjectB";
    if (!isOn(key)) return;
    const url = which === "A" ? cfg.subjects.urlA : cfg.subjects.urlB;
    const img = images.get(url);
    if (!img || getDim(img)[0] <= 0) return;

    const slotBox =
      which === "A"
        ? (cfg.subjects.swapPositions ? cfg.layout.subjectB : cfg.layout.subjectA)
        : (cfg.subjects.swapPositions ? cfg.layout.subjectA : cfg.layout.subjectB);

    const delay = tl.s4Start + (which === "B" ? anim.subjStagger : 0);
    const p = easeVal((t - delay) / Math.max(0.05, anim.subjDur), anim.easing) * exitFactor;
    if (p <= 0.005) return;

    const tintMix = Math.min(1, (cfg.subjects.tintStrength + cfg.tintHarmony * 0.35) / 100);
    const proc = getProcessedPortrait(img, url, caches, {
      sat01: Math.max(0, Math.min(1.5, cfg.subjects.saturation / 100)),
      contrast: cfg.subjects.contrast,
      brightness: cfg.subjects.brightness,
      warmth: cfg.subjects.warmth,
      tintHex: cfg.colors.banner,
      tint01: tintMix,
      feather01: cfg.subjects.bottomFeather / 100,
      cropZoom: which === "A" ? cfg.subjects.cropZoomA : cfg.subjects.cropZoomB,
      panX: which === "A" ? cfg.subjects.panXA : cfg.subjects.panXB,
      panY: which === "A" ? cfg.subjects.panYA : cfg.subjects.panYB,
      flip: which === "A" ? cfg.subjects.flipA : cfg.subjects.flipB,
    });

    const bw = slotBox.w * slotBox.scale * W;
    const bh = slotBox.h * slotBox.scale * H;
    const ir = proc.width / Math.max(1, proc.height);
    let dw = bw, dh = bw / ir;
    if (dh > bh) { dh = bh; dw = bh * ir; }

    const dirX = which === "A" ? -0.45 : 0.65;
    const sx = (1 - p) * anim.subjSlideDist * W * dirX + driftPhase * (which === "B" ? -10 : -4) * unitScale;
    const sy = (1 - p) * anim.subjSlideDist * H * 0.55;
    const sc = 1.04 - 0.04 * p;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, p * 1.15));
    ctx.translate(slotBox.x * W + sx, slotBox.y * H + sy);
    ctx.scale(sc, sc);
    if (which === "B" && cfg.subjects.sepShadow > 0) {
      ctx.shadowColor = `rgba(0,0,0,${Math.min(0.85, (cfg.subjects.sepShadow / 100) * 0.78).toFixed(2)})`;
      ctx.shadowBlur = 32 * unitScale;
      ctx.shadowOffsetX = -12 * unitScale;
      ctx.shadowOffsetY = 8 * unitScale;
    }
    ctx.drawImage(proc, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  };

  // Layer order: banner behind subjects by default (or in front if toggled)
  if (!cfg.banner.inFront) {
    drawBanner();
    drawTitle();
  }

  if (cfg.subjects.swapOrder) {
    drawPortrait("B");
    drawPortrait("A");
  } else {
    drawPortrait("A");
    drawPortrait("B");
  }

  if (cfg.banner.inFront) {
    drawBanner();
    drawTitle();
  }

  // --- 5. TOP UNIFYING FILM FINISH (GRAIN, DUST, SCRATCHES, VIGNETTE, FLICKER) ---
  if (isOn("filmFx")) {
    const fx = cfg.filmFx;
    if (fx.grainOn && fx.grain > 0) {
      const gt = getGrainTile(caches);
      const ox = Math.floor(hash01(frameSeed * 1.7) * gt.width);
      const oy = Math.floor(hash01(frameSeed * 3.1) * gt.height);
      const pat = ctx.createPattern(gt, "repeat");
      if (pat) {
        ctx.save();
        ctx.globalCompositeOperation = "overlay";
        ctx.globalAlpha = Math.min(0.32, (fx.grain / 100) * 0.28);
        ctx.translate(-ox, -oy);
        ctx.fillStyle = pat;
        ctx.fillRect(ox, oy, W, H);
        ctx.restore();
      }
    }
    if (fx.dustOn && fx.dust > 0) {
      const count = Math.round(14 + (fx.dust / 100) * 58);
      ctx.save();
      for (let i = 0; i < count; i++) {
        const seed = Math.floor(frameSeed / 2) * 19 + i * 37;
        const inBot = i % 2 === 0;
        const x = hash01(seed) * W;
        const y = inBot ? H * (0.62 + hash01(seed + 4.3) * 0.38) : hash01(seed + 4.3) * H;
        const r = (0.6 + Math.pow(hash01(seed + 9.1), 2) * 2.2) * unitScale;
        ctx.fillStyle = `rgba(244,240,232,${(0.18 + hash01(seed + 2.7) * 0.45).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    if (fx.scratchesOn && fx.scratches > 0) {
      const sCount = Math.round((fx.scratches / 100) * 10);
      ctx.save();
      ctx.strokeStyle = `rgba(240,236,226,${(0.06 + (fx.scratches / 100) * 0.16).toFixed(3)})`;
      for (let i = 0; i < sCount; i++) {
        const life = Math.floor((frameSeed + i * 5) / 5);
        const y = hash01(life * 7.1 + i * 11.3) * H;
        const x0 = hash01(life * 3.7 + i * 13.1) * W * 0.45;
        const len = W * (0.25 + hash01(life * 2.3 + i) * 0.65);
        ctx.lineWidth = Math.max(0.6, unitScale * 0.9);
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x0 + len, y + (hash01(i + life) - 0.5) * 6 * unitScale);
        ctx.stroke();
      }
      ctx.restore();
    }
    if (fx.vignetteOn && fx.vignette > 0) {
      const vg = ctx.createRadialGradient(W * 0.5, H * 0.5, minSide * 0.34, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
      vg.addColorStop(0, "rgba(0,0,0,0)");
      vg.addColorStop(1, `rgba(0,0,0,${Math.min(0.82, (fx.vignette / 100) * 0.72).toFixed(2)})`);
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, W, H);
    }
    if (fx.flickerOn && fx.flicker > 0) {
      const f = (Math.sin(rawTimeSec * 29) * Math.sin(rawTimeSec * 12.7) + 1) * 0.5;
      ctx.fillStyle = `rgba(255,250,240,${(f * (fx.flicker / 100) * 0.045).toFixed(4)})`;
      ctx.fillRect(0, 0, W, H);
    }
  }
  ctx.restore();
}
