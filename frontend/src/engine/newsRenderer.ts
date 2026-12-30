import type { NewsConfig } from "../types/scene";

type RasterSource = HTMLImageElement | HTMLCanvasElement;

function getDim(src: RasterSource): [number, number] {
  if (src instanceof HTMLImageElement) return [src.naturalWidth, src.naturalHeight];
  return [src.width, src.height];
}

function parseHex(hex: string): [number, number, number] {
  const clean = (hex || "#141416").replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "0");
  const n = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(n)) return [20, 20, 22];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function easeVal(t: number, mode: NewsConfig["animation"]["easing"]): number {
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

export interface NewsCaches {
  paperTile: HTMLCanvasElement | null;
  stickerMain: Map<string, HTMLCanvasElement>;
  stickerSec: Map<string, HTMLCanvasElement>;
  blurScratch: HTMLCanvasElement | null;
}

export function createNewsCaches(): NewsCaches {
  return { paperTile: null, stickerMain: new Map(), stickerSec: new Map(), blurScratch: null };
}

function getPaperTile(caches: NewsCaches): HTMLCanvasElement {
  if (caches.paperTile) return caches.paperTile;
  const sz = 220;
  const c = document.createElement("canvas");
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(sz, sz);
  const d = img.data;
  for (let i = 0; i < sz * sz; i++) {
    const v = 115 + Math.floor(hash01(i * 1.37 + 3.1) * 52);
    d[i * 4] = v;
    d[i * 4 + 1] = v - 2;
    d[i * 4 + 2] = v - 5;
    d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // Subtle paper fibers
  ctx.strokeStyle = "rgba(80,75,68,0.14)";
  ctx.lineWidth = 0.8;
  for (let i = 0; i < 40; i++) {
    const x = hash01(i * 5.7) * sz;
    const y = hash01(i * 9.1) * sz;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (hash01(i * 2.3) - 0.5) * 28, y + (hash01(i * 4.1) - 0.5) * 14);
    ctx.stroke();
  }
  caches.paperTile = c;
  return c;
}

/**
 * Generates a cached cutout canvas containing:
 * - monochrome / ink-mapped portrait OR accent-duotone tinted secondary portrait
 * - optional crisp thick radial silhouette sticker outline
 */
function buildStickerCanvas(
  img: RasterSource,
  url: string,
  cache: Map<string, HTMLCanvasElement>,
  opts: {
    mode: "bw_ink" | "duotone";
    inkHex: string;
    accentHex: string;
    paperHex: string;
    contrast: number;
    brightness: number;
    tint01: number;
    outlineColor: string | null;
    outlinePx: number;
    cropZoom: number;
    panX: number;
    panY: number;
  }
): HTMLCanvasElement {
  const key = [
    url, opts.mode, opts.inkHex, opts.accentHex, opts.contrast.toFixed(2), opts.brightness.toFixed(2),
    opts.tint01.toFixed(2), opts.outlineColor || "none", Math.round(opts.outlinePx),
    opts.cropZoom.toFixed(2), opts.panX.toFixed(2), opts.panY.toFixed(2),
  ].join("|");
  const hit = cache.get(key);
  if (hit) return hit;

  const [iw, ih] = getDim(img);
  const maxSide = 920;
  const s = Math.min(1, maxSide / Math.max(1, iw, ih));
  const cw = Math.max(24, Math.round(iw * s));
  const ch = Math.max(24, Math.round(ih * s));
  const pad = Math.ceil(Math.max(4, opts.outlinePx + 6));

  // 1. Render processed subject with crop/zoom/pan
  const subj = document.createElement("canvas");
  subj.width = cw;
  subj.height = ch;
  const sc = subj.getContext("2d")!;
  const z = Math.max(1, opts.cropZoom || 1);
  const sw = cw * z;
  const sh = ch * z;
  const dx = (cw - sw) / 2 - opts.panX * cw * 0.5;
  const dy = (ch - sh) / 2 - opts.panY * ch * 0.5;
  sc.drawImage(img, dx, dy, sw, sh);

  const id = sc.getImageData(0, 0, cw, ch);
  const px = id.data;
  const [ir, ig, ib] = parseHex(opts.inkHex);
  const [ar, ag, ab] = parseHex(opts.accentHex);
  const [pr, pg, pb] = parseHex("#F4F3EF");

  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 8) continue;
    const rawLum = (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) / 255;
    const adj = Math.max(0, Math.min(1, ((rawLum - 0.5) * opts.contrast + 0.5) * opts.brightness));
    if (opts.mode === "bw_ink") {
      // Dark tones map to ink color, highlights to crisp off-white paper highlight
      px[i] = Math.round(ir + (pr - ir) * adj);
      px[i + 1] = Math.round(ig + (pg - ig) * adj);
      px[i + 2] = Math.round(ib + (pb - ib) * adj);
    } else {
      // Duotone accent tint blended by tint01
      const cLum = Math.max(0, Math.min(1, (adj - 0.5) * 1.2 + 0.5));
      let mr: number, mg: number, mb: number;
      if (cLum < 0.6) {
        const k = cLum / 0.6;
        mr = ir + (ar - ir) * k;
        mg = ig + (ag - ig) * k;
        mb = ib + (ab - ib) * k;
      } else {
        const k = (cLum - 0.6) / 0.4;
        mr = ar + (255 - ar) * k * 0.45;
        mg = ag + (245 - ag) * k * 0.45;
        mb = ab + (245 - ab) * k * 0.45;
      }
      px[i] = Math.round(px[i] * (1 - opts.tint01) + mr * opts.tint01);
      px[i + 1] = Math.round(px[i + 1] * (1 - opts.tint01) + mg * opts.tint01);
      px[i + 2] = Math.round(px[i + 2] * (1 - opts.tint01) + mb * opts.tint01);
    }
  }
  sc.putImageData(id, 0, 0);

  // 2. Compose thick sticker silhouette outline + subject onto padded canvas
  const out = document.createElement("canvas");
  out.width = cw + pad * 2;
  out.height = ch + pad * 2;
  const oc = out.getContext("2d")!;

  if (opts.outlineColor && opts.outlinePx > 0.5) {
    const sil = document.createElement("canvas");
    sil.width = cw;
    sil.height = ch;
    const silC = sil.getContext("2d")!;
    silC.drawImage(subj, 0, 0);
    silC.globalCompositeOperation = "source-in";
    silC.fillStyle = opts.outlineColor;
    silC.fillRect(0, 0, cw, ch);

    const steps = 16;
    const r = opts.outlinePx;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      oc.drawImage(sil, pad + Math.cos(a) * r, pad + Math.sin(a) * r);
    }
  }
  oc.drawImage(subj, pad, pad);

  if (cache.size > 14) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, out);
  return out;
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = (text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines: string[] = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    const next = `${cur} ${words[i]}`;
    if (ctx.measureText(next).width <= maxW) cur = next;
    else { lines.push(cur); cur = words[i]; }
  }
  lines.push(cur);
  return lines;
}

function drawTornCorner(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  accent: string,
  intensity01: number,
  unitScale: number
) {
  ctx.save();
  const s = 0.72 + intensity01 * 0.48;
  // White fibrous jagged lip underneath
  ctx.fillStyle = "#f4f2ec";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(W * 0.145 * s, 0);
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const jx = (hash01(i * 11.7) - 0.5) * 14 * unitScale;
    const jy = (hash01(i * 7.3) - 0.5) * 14 * unitScale;
    ctx.lineTo(W * 0.145 * s * (1 - t) + jx, H * 0.22 * s * t + jy);
  }
  ctx.lineTo(0, H * 0.22 * s);
  ctx.closePath();
  ctx.fill();

  // Accent torn paper fill
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(W * 0.132 * s, 0);
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const jx = (hash01(i * 11.7) - 0.5) * 10 * unitScale - 5 * unitScale;
    const jy = (hash01(i * 7.3) - 0.5) * 10 * unitScale - 5 * unitScale;
    ctx.lineTo(W * 0.132 * s * (1 - t) + jx, H * 0.20 * s * t + jy);
  }
  ctx.lineTo(0, H * 0.20 * s);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawInkSplatter(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  accent: string,
  intensity01: number,
  unitScale: number
) {
  const count = Math.round(16 + intensity01 * 38);
  ctx.save();
  ctx.fillStyle = accent;
  ctx.globalAlpha = 0.72 * Math.max(0.25, intensity01);
  for (let i = 0; i < count; i++) {
    const clusterX = i % 3 === 0 ? 0.34 : i % 3 === 1 ? 0.16 : 0.62;
    const x = (clusterX + (hash01(i * 13.7 + 2) - 0.5) * 0.24) * W;
    const y = hash01(i * 9.3 + 5) * H * 0.36;
    const r = (1.2 + Math.pow(hash01(i * 5.1), 2) * 5.2) * unitScale;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    if (hash01(i * 3.7) > 0.78) {
      ctx.fillRect(x - r * 0.25, y, r * 0.5, (14 + hash01(i * 8.9) * 44) * unitScale);
    }
  }
  ctx.restore();
}

export interface NewsHitRect {
  key: "main" | "secondary" | "heading" | "subheading";
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function getNewsHitBoxes(W: number, H: number, cfg: NewsConfig): NewsHitRect[] {
  const vis = cfg.visibility || {};
  const isOn = (k: keyof NonNullable<NewsConfig["visibility"]>) => vis[k] !== false;
  const L = cfg.layout;
  const mk = (key: NewsHitRect["key"], label: string, b: { x: number; y: number; w: number; h: number; scale: number }): NewsHitRect => {
    const bw = b.w * b.scale * W;
    const bh = b.h * b.scale * H;
    return { key, label, x: b.x * W - bw / 2, y: b.y * H - bh / 2, w: bw, h: bh };
  };
  const out: NewsHitRect[] = [];
  if (isOn("secondary")) out.push(mk("secondary", "Secondary Cutout", L.secondary));
  if (isOn("main")) out.push(mk("main", "Main Sticker Portrait", L.main));
  if (isOn("heading")) {
    const hw = cfg.aspectKey === "9:16" ? W * 0.84 : W * 0.40;
    const hh = H * 0.30 * cfg.text.headingSize;
    out.push({ key: "heading", label: "Heading Bars", x: L.heading.x * W - hw / 2, y: L.heading.y * H - hh / 2, w: hw, h: hh });
  }
  if (cfg.text.showSubheading && isOn("subheading")) {
    const sw = cfg.aspectKey === "9:16" ? W * 0.78 : W * 0.36;
    const sh = H * 0.065 * cfg.text.subheadingSize;
    out.push({ key: "subheading", label: "Subheading", x: L.subheading.x * W - sw / 2, y: L.subheading.y * H - sh / 2, w: sw, h: sh });
  }
  return out;
}

function drawHighlightedInlineText(
  ctx: CanvasRenderingContext2D,
  fullText: string,
  highlight: string,
  cx: number,
  cy: number,
  fontPx: number,
  inkColor: string,
  accentColor: string,
  padX: number,
  padY: number
) {
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const lower = fullText.toLowerCase();
  const hLow = (highlight || "").trim().toLowerCase();
  const idx = hLow ? lower.indexOf(hLow) : -1;
  const totalW = ctx.measureText(fullText).width;
  const x0 = cx - totalW / 2;

  if (idx >= 0) {
    const before = fullText.slice(0, idx);
    const match = fullText.slice(idx, idx + hLow.length);
    const bw = ctx.measureText(before).width;
    const mw = ctx.measureText(match).width;
    ctx.fillStyle = accentColor;
    ctx.fillRect(x0 + bw - padX, cy - fontPx * 0.62 - padY, mw + padX * 2, fontPx * 1.24 + padY * 2);
  }
  ctx.fillStyle = inkColor;
  ctx.fillText(fullText, x0, cy);
}

export function renderNewsExplainerFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  cfg: NewsConfig,
  rawTimeSec: number,
  images: Map<string, RasterSource>,
  caches: NewsCaches
) {
  const anim = cfg.animation;
  const total = Math.max(0.5, anim.totalDuration || 6);
  const t = anim.loop ? rawTimeSec % total : Math.max(0, Math.min(total, rawTimeSec));

  const exitLen = anim.exitReverse ? Math.min(total * 0.32, Math.max(0.35, anim.slideDur)) : 0;
  let exitFactor = 1;
  if (exitLen > 0 && t > total - exitLen) {
    exitFactor = Math.max(0, 1 - (t - (total - exitLen)) / exitLen);
  }

  const fadeD = Math.max(0.01, anim.fadeDur);
  const slideD = Math.max(0.01, anim.slideDur);
  const gap = anim.stageDelay ?? 0.2;
  const stag = anim.stagger ?? 0.14;

  // Stage 1: Paper background + Main sticker slide up (104% -> 100%) + outline draw in
  const s1BgP = easeVal(t / fadeD, anim.easing) * exitFactor;
  const s1MainP = easeVal(t / slideD, anim.easing) * exitFactor;
  const s1OutlineP = easeVal((t - slideD * 0.35) / Math.max(0.15, fadeD * 0.65), anim.easing) * exitFactor;
  const kbZoom = cfg.mainImage.kenBurns ? 1 + (t / total) * 0.05 : 1;

  // Stage 2: Secondary cutout slides from left + Heading marker bars wipe + text fades + subheading
  const s2Start = slideD * 0.55 + gap;
  const s2SecP = easeVal((t - s2Start) / slideD, anim.easing) * exitFactor;
  const s2HeadStart = s2Start + stag;
  const s2SubP = easeVal((t - (s2HeadStart + stag * 2.2)) / fadeD, anim.easing) * exitFactor;

  // Stage 3: Blurry cards, newspaper paragraph, bottom strip, torn edges & ink splatter
  const s3Start = s2HeadStart + gap + slideD * 0.4;
  const s3P = easeVal((t - s3Start) / fadeD, anim.easing) * exitFactor;

  const minSide = Math.min(W, H);
  const unitScale = minSide / 1080;
  const vis = cfg.visibility || {};
  const isOn = (k: keyof NonNullable<NewsConfig["visibility"]>) => vis[k] !== false;

  // --- 1. PAPER BACKGROUND + HALFTONE DOTS ---
  ctx.save();
  ctx.fillStyle = cfg.colors.paper;
  ctx.fillRect(0, 0, W, H);

  if (isOn("bg")) {
    ctx.globalAlpha = Math.max(0.1, s1BgP);
    if (cfg.bgFx.paperTexture > 0) {
      const tile = getPaperTile(caches);
      const pat = ctx.createPattern(tile, "repeat");
      if (pat) {
        ctx.save();
        ctx.globalCompositeOperation = "multiply";
        ctx.globalAlpha = Math.min(0.42, (cfg.bgFx.paperTexture / 100) * 0.38) * Math.max(0.15, s1BgP);
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
    }
    // Halftone dot pattern
    if (cfg.bgFx.dotOpacity > 0 && cfg.bgFx.dotSize > 0) {
      const spacing = Math.max(8, cfg.bgFx.dotSpacing * unitScale);
      const r = Math.max(0.6, cfg.bgFx.dotSize * unitScale * 0.65);
      ctx.save();
      ctx.fillStyle = cfg.colors.ink;
      ctx.globalAlpha = (cfg.bgFx.dotOpacity / 100) * 0.45 * s1BgP;
      for (let y = spacing * 0.5; y < H; y += spacing) {
        const shift = Math.floor(y / spacing) % 2 === 0 ? 0 : spacing * 0.5;
        for (let x = shift; x < W; x += spacing) {
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
    // Subtle corner paper shading
    const vg = ctx.createRadialGradient(W * 0.5, H * 0.48, minSide * 0.3, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,0.22)");
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();

  // --- 2. BLURRY DECORATIVE JOURNALISM ELEMENTS (SINGLE SHARED BLUR PASS) ---
  if (isOn("blurryText") && s3P > 0.01) {
    const bf = cfg.blurryFx;
    if (!caches.blurScratch) caches.blurScratch = document.createElement("canvas");
    const sc = caches.blurScratch;
    if (sc.width !== W || sc.height !== H) { sc.width = W; sc.height = H; }
    const bctx = sc.getContext("2d")!;
    bctx.clearRect(0, 0, W, H);

    const isWide = W > H * 1.15;
    const baseColX = isWide ? W * 0.59 : W * 0.06;
    const baseColW = isWide ? W * 0.36 : W * 0.88;

    // (a) Two faux social-post cards
    if (bf.showSocialCards) {
      const drawCard = (cx: number, cy: number, cw: number, name: string, meta: string, body: string) => {
        bctx.save();
        bctx.fillStyle = "rgba(255,255,255,0.42)";
        bctx.strokeStyle = "rgba(0,0,0,0.12)";
        bctx.lineWidth = Math.max(1, unitScale);
        bctx.beginPath();
        bctx.roundRect(cx, cy, cw, Math.max(54, H * 0.095), 8 * unitScale);
        bctx.fill();
        bctx.stroke();

        // Avatar circle
        const ar = Math.max(8, H * 0.016);
        bctx.fillStyle = cfg.colors.ink;
        bctx.beginPath();
        bctx.arc(cx + ar + 10 * unitScale, cy + ar + 10 * unitScale, ar, 0, Math.PI * 2);
        bctx.fill();

        const tx = cx + ar * 2 + 18 * unitScale;
        bctx.fillStyle = cfg.colors.ink;
        bctx.font = `700 ${Math.max(9, Math.round(H * 0.018))}px "Inter", sans-serif`;
        bctx.textAlign = "left";
        bctx.textBaseline = "top";
        bctx.fillText(name, tx, cy + 9 * unitScale);

        bctx.globalAlpha = 0.65;
        bctx.font = `500 ${Math.max(8, Math.round(H * 0.013))}px "Inter", sans-serif`;
        bctx.fillText(meta, tx, cy + 9 * unitScale + H * 0.02);
        bctx.globalAlpha = 1;

        // Highlighted text bar inside card
        const barY = cy + H * 0.056;
        bctx.fillStyle = cfg.colors.accent;
        bctx.fillRect(cx + 10 * unitScale, barY, cw - 20 * unitScale, Math.max(12, H * 0.026));
        bctx.fillStyle = "#fff";
        bctx.font = `600 ${Math.max(8, Math.round(H * 0.014))}px "Inter", sans-serif`;
        bctx.fillText(body.slice(0, 48), cx + 15 * unitScale, barY + 4 * unitScale);
        bctx.restore();
      };
      drawCard(baseColX, isWide ? H * 0.07 : H * 0.44, baseColW * 0.86, bf.card1Name, bf.card1Meta, bf.card1Text);
      drawCard(baseColX + baseColW * 0.08, isWide ? H * 0.19 : H * 0.555, baseColW * 0.86, bf.card2Name, bf.card2Meta, bf.card2Text);
    }

    // (c) Blurry mini one-line subheading
    if (bf.showMiniSub && bf.miniSub.trim()) {
      bctx.save();
      const mf = Math.max(10, Math.round(H * 0.024));
      bctx.font = `700 ${mf}px "${cfg.text.bodyFont || "Playfair Display"}", serif`;
      drawHighlightedInlineText(
        bctx, bf.miniSub, bf.miniSubHighlight,
        baseColX + baseColW * 0.5, isWide ? H * 0.325 : H * 0.68, mf, cfg.colors.ink, cfg.colors.accent, 6 * unitScale, 2 * unitScale
      );
      bctx.restore();
    }

    // (b) Newspaper-style paragraph with drop cap
    if (bf.showParagraph && bf.paragraph.trim()) {
      bctx.save();
      const pf = Math.max(9, Math.round(H * 0.0185));
      bctx.font = `500 ${pf}px "${cfg.text.bodyFont || "Playfair Display"}", serif`;
      bctx.fillStyle = cfg.colors.ink;
      bctx.textAlign = "left";
      bctx.textBaseline = "top";
      const px = baseColX + (isWide ? baseColW * 0.06 : 0);
      const py = isWide ? H * 0.785 : H * 0.725;
      const lines = wrapLines(bctx, bf.paragraph.slice(1), baseColW * 0.82);
      // Drop cap letter
      bctx.font = `900 ${Math.round(pf * 2.55)}px "${cfg.text.bodyFont || "Playfair Display"}", serif`;
      bctx.fillText(bf.paragraph.slice(0, 1), px, py - 4 * unitScale);
      const dcW = bctx.measureText(bf.paragraph.slice(0, 1)).width + 8 * unitScale;
      bctx.font = `500 ${pf}px "${cfg.text.bodyFont || "Playfair Display"}", serif`;
      lines.slice(0, 5).forEach((ln, i) => {
        bctx.fillText(ln, px + (i < 2 ? dcW : 0), py + i * pf * 1.32);
      });
      bctx.restore();
    }

    // (d) Bottom ticker strip on tilted accent bar
    if (bf.showBottomStrip && bf.bottomStrip.trim()) {
      bctx.save();
      bctx.translate(W * 0.74, H * 0.965);
      bctx.rotate(-0.025);
      const bh = Math.max(18, H * 0.036);
      bctx.fillStyle = cfg.colors.accent;
      bctx.fillRect(-W * 0.55, -bh / 2, W * 1.1, bh);
      bctx.fillStyle = "#fff";
      bctx.font = `800 ${Math.max(9, Math.round(bh * 0.56))}px "Inter", sans-serif`;
      bctx.textAlign = "center";
      bctx.textBaseline = "middle";
      bctx.fillText(`${bf.bottomStrip} ${bf.bottomStrip}`, 0, 1);
      bctx.restore();
    }

    // Stamp onto main canvas with shared blur + slight drift
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(0.88, s3P * 0.85));
    const driftY = (1 - s3P) * 14 * unitScale;
    const blurPx = Math.max(0, cfg.blurryFx.blurAmount * unitScale);
    if (blurPx > 0.25) ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
    ctx.drawImage(sc, 0, driftY);
    ctx.restore();
  }

  // --- 3. TORN CORNERS & INK SPLATTER (Stage 3 pop in) ---
  if (isOn("bg") && s3P > 0.01) {
    if (cfg.bgFx.inkSplatter) {
      ctx.save();
      ctx.globalAlpha = s3P;
      drawInkSplatter(ctx, W, H, cfg.colors.accent, cfg.bgFx.splatterIntensity / 100, unitScale);
      ctx.restore();
    }
    if (cfg.bgFx.tornCorners) {
      ctx.save();
      const scPop = 0.82 + 0.18 * s3P;
      ctx.globalAlpha = Math.min(1, s3P * 1.1);
      ctx.scale(scPop, scPop);
      drawTornCorner(ctx, W, H, cfg.colors.accent, cfg.bgFx.tornIntensity / 100, unitScale);
      ctx.restore();
    }
  }

  // --- 4. SECONDARY TINTED CUTOUT (behind left) ---
  const secImg = images.get(cfg.images.secondary);
  if (isOn("secondary") && secImg && getDim(secImg)[0] > 0 && s2SecP > 0.005) {
    const sb = cfg.layout.secondary;
    const outlineColor =
      cfg.secondaryImage.outlineColorMode === "white"
        ? "#F6F5F1"
        : cfg.secondaryImage.outlineColorMode === "ink"
          ? cfg.colors.ink
          : null;
    const sticker = buildStickerCanvas(secImg, cfg.images.secondary, caches.stickerSec, {
      mode: "duotone",
      inkHex: cfg.colors.ink,
      accentHex: cfg.colors.accent,
      paperHex: cfg.colors.paper,
      contrast: 1.25,
      brightness: 1.0,
      tint01: cfg.secondaryImage.tintIntensity / 100,
      outlineColor,
      outlinePx: cfg.secondaryImage.outlineWidth * unitScale,
      cropZoom: cfg.secondaryImage.cropZoom,
      panX: cfg.secondaryImage.panX,
      panY: cfg.secondaryImage.panY,
    });
    const bw = sb.w * sb.scale * W;
    const bh = sb.h * sb.scale * H;
    const ir = sticker.width / Math.max(1, sticker.height);
    let dw = bw, dh = bw / ir;
    if (dh > bh) { dh = bh; dw = bh * ir; }
    const slideX = -(1 - s2SecP) * anim.slideDist * W;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, s2SecP));
    ctx.drawImage(sticker, sb.x * W + slideX - dw / 2, sb.y * H - dh / 2, dw, dh);
    ctx.restore();
  }

  // --- 5. MAIN B&W STICKER CUTOUT WITH THICK ACCENT OUTLINE ---
  const mainImg = images.get(cfg.images.main);
  if (isOn("main") && mainImg && getDim(mainImg)[0] > 0 && s1MainP > 0.005) {
    const mb = cfg.layout.main;
    const drawOutline = s1OutlineP > 0.05 && cfg.mainImage.outlineWidth > 0;
    const mainCanvas = buildStickerCanvas(mainImg, cfg.images.main, caches.stickerMain, {
      mode: "bw_ink",
      inkHex: cfg.colors.ink,
      accentHex: cfg.colors.accent,
      paperHex: cfg.colors.paper,
      contrast: cfg.mainImage.contrast,
      brightness: cfg.mainImage.brightness,
      tint01: 0,
      outlineColor: drawOutline ? cfg.colors.accent : null,
      outlinePx: cfg.mainImage.outlineWidth * unitScale * Math.max(0.2, s1OutlineP),
      cropZoom: cfg.mainImage.cropZoom,
      panX: cfg.mainImage.panX,
      panY: cfg.mainImage.panY,
    });
    const bw = mb.w * mb.scale * W;
    const bh = mb.h * mb.scale * H;
    const ir = mainCanvas.width / Math.max(1, mainCanvas.height);
    let dw = bw, dh = bw / ir;
    if (dh > bh) { dh = bh; dw = bh * ir; }

    const s1Scale = 1.04 - 0.04 * s1MainP;
    const slideY = (1 - s1MainP) * anim.slideDist * H * 0.7;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, s1MainP * 1.1));
    ctx.translate(mb.x * W, mb.y * H + slideY);
    ctx.scale(s1Scale * kbZoom, s1Scale * kbZoom);
    if (cfg.mainImage.dropShadow > 0) {
      ctx.shadowColor = "rgba(0,0,0,0.42)";
      ctx.shadowBlur = cfg.mainImage.dropShadow * unitScale;
      ctx.shadowOffsetY = 12 * unitScale;
    }
    ctx.drawImage(mainCanvas, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  }

  // --- 6. HEADING WITH STACKED ACCENT MARKER BARS ---
  if (isOn("heading") && cfg.text.heading.trim()) {
    const isWide = W > H * 1.15;
    const colW = isWide ? W * 0.40 : W * 0.86;
    const basePx = isWide ? H * 0.095 : H * 0.068;
    const fontPx = Math.max(20, Math.round(basePx * cfg.text.headingSize));
    const lsCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string };

    ctx.save();
    ctx.font = `900 ${fontPx}px "${cfg.text.headingFont || "Archivo Black"}", "Anton", Impact, sans-serif`;
    if ("letterSpacing" in lsCtx) lsCtx.letterSpacing = `${cfg.text.letterSpacing}em`;
    const lines = wrapLines(ctx, cfg.text.heading, colW - cfg.text.barPadX * 2 * unitScale);
    const padX = cfg.text.barPadX * unitScale;
    const padY = cfg.text.barPadY * unitScale;
    const lineStep = fontPx * 1.18 + padY * 1.65;
    const startY = cfg.layout.heading.y * H - ((lines.length - 1) * lineStep) / 2;

    lines.forEach((line, idx) => {
      const barStart = s2HeadStart + idx * stag;
      const barP = easeVal((t - barStart) / Math.max(0.18, slideD * 0.65), anim.easing) * exitFactor;
      const txtP = easeVal((t - (barStart + slideD * 0.25)) / Math.max(0.15, fadeD * 0.6), anim.easing) * exitFactor;
      if (barP <= 0.005) return;

      const tw = ctx.measureText(line).width;
      const barW = tw + padX * 2;
      const barH = fontPx * 1.06 + padY * 2;
      const offX = (hash01(idx * 17.3 + 4.1) - 0.5) * 2 * cfg.text.barOffsetRand * unitScale;
      const rot = ((hash01(idx * 9.1 + 1.7) - 0.5) * 2 * cfg.text.barRotRand * Math.PI) / 180;
      const cx = cfg.layout.heading.x * W + offX;
      const cy = startY + idx * lineStep;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      // Marker bar wipe left -> right
      ctx.fillStyle = cfg.colors.accent;
      ctx.fillRect(-barW / 2, -barH / 2, barW * barP, barH);
      // Heading ink text fades in cleanly over bar
      if (txtP > 0.01) {
        ctx.globalAlpha = Math.max(0, Math.min(1, txtP));
        ctx.fillStyle = cfg.colors.ink;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(line, 0, fontPx * 0.04);
      }
      ctx.restore();
    });
    if ("letterSpacing" in lsCtx) lsCtx.letterSpacing = "0em";
    ctx.restore();
  }

  // --- 7. SUBHEADING WITH HIGHLIGHTED WORDS ---
  if (isOn("subheading") && cfg.text.showSubheading && cfg.text.subheading.trim() && s2SubP > 0.01) {
    const sf = Math.max(12, Math.round(H * 0.03 * cfg.text.subheadingSize));
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, s2SubP));
    ctx.font = `700 ${sf}px "${cfg.text.bodyFont || "Playfair Display"}", serif`;
    drawHighlightedInlineText(
      ctx, cfg.text.subheading, cfg.text.subheadingHighlight,
      cfg.layout.subheading.x * W, cfg.layout.subheading.y * H + (1 - s2SubP) * 12 * unitScale,
      sf, cfg.colors.ink, cfg.colors.accent, 8 * unitScale, 3 * unitScale
    );
    ctx.restore();
  }
}
