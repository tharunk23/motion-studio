import type { PosterConfig } from "../types/scene";

function parseHex(hex: string): [number, number, number] {
  const clean = (hex || "#000000").replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "0");
  const n = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(n)) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function easeVal(t: number, mode: PosterConfig["animation"]["easing"]): number {
  const x = Math.max(0, Math.min(1, t));
  switch (mode) {
    case "easeInOut":
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case "easeOutExpo":
      return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
    case "spring": {
      const c4 = (2 * Math.PI) / 3.4;
      return x === 0 ? 0 : x >= 1 ? 1 : Math.pow(2, -8.5 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
    }
    case "easeOutCubic":
    default:
      return 1 - Math.pow(1 - x, 3);
  }
}

export interface PosterCaches {
  grainTile: HTMLCanvasElement | null;
  duotone: Map<string, HTMLCanvasElement>;
  mainProcessed: Map<string, HTMLCanvasElement>;
}

export function createPosterCaches(): PosterCaches {
  return { grainTile: null, duotone: new Map(), mainProcessed: new Map() };
}

function getGrainTile(caches: PosterCaches): HTMLCanvasElement {
  if (caches.grainTile) return caches.grainTile;
  const sz = 192;
  const c = document.createElement("canvas");
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(sz, sz);
  const d = img.data;
  for (let i = 0; i < sz * sz; i++) {
    const v = Math.floor(hash01(i * 1.13 + 7.7) * 255);
    d[i * 4] = v;
    d[i * 4 + 1] = v;
    d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  caches.grainTile = c;
  return c;
}

type RasterSource = HTMLImageElement | HTMLCanvasElement;

function getSrcDim(src: RasterSource): [number, number] {
  if (src instanceof HTMLImageElement) return [src.naturalWidth, src.naturalHeight];
  return [src.width, src.height];
}

function getDuotoneCanvas(
  url: string,
  img: RasterSource,
  bgHex: string,
  accentHex: string,
  intensity01: number,
  caches: PosterCaches
): HTMLCanvasElement {
  const qInt = Math.round(intensity01 * 20) / 20;
  const key = `${url}|${bgHex}|${accentHex}|${qInt}`;
  const hit = caches.duotone.get(key);
  if (hit) return hit;

  const [iw, ih] = getSrcDim(img);
  const maxSide = 720;
  const s = Math.min(1, maxSide / Math.max(1, iw, ih));
  const w = Math.max(16, Math.round(iw * s));
  const h = Math.max(16, Math.round(ih * s));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0, w, h);

  if (qInt > 0.01) {
    const id = ctx.getImageData(0, 0, w, h);
    const px = id.data;
    const [br, bg, bb] = parseHex(bgHex);
    const [ar, ag, ab] = parseHex(accentHex);
    const hr = Math.min(255, Math.round(ar * 1.15 + 48));
    const hg = Math.min(255, Math.round(ag * 1.15 + 26));
    const hb = Math.min(255, Math.round(ab * 1.15 + 26));
    for (let i = 0; i < px.length; i += 4) {
      const lum = (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) / 255;
      // Boost midtone contrast for rich movie-poster duotone punch
      const cLum = Math.max(0, Math.min(1, (lum - 0.5) * 1.28 + 0.5));
      let mr: number, mg: number, mb: number;
      if (cLum < 0.65) {
        const k = cLum / 0.65;
        mr = br + (ar - br) * k;
        mg = bg + (ag - bg) * k;
        mb = bb + (ab - bb) * k;
      } else {
        const k = (cLum - 0.65) / 0.35;
        mr = ar + (hr - ar) * k;
        mg = ag + (hg - ag) * k;
        mb = ab + (hb - ab) * k;
      }
      px[i] = Math.round(px[i] * (1 - qInt) + mr * qInt);
      px[i + 1] = Math.round(px[i + 1] * (1 - qInt) + mg * qInt);
      px[i + 2] = Math.round(px[i + 2] * (1 - qInt) + mb * qInt);
    }
    ctx.putImageData(id, 0, 0);
  }

  if (caches.duotone.size > 24) {
    const first = caches.duotone.keys().next().value;
    if (first) caches.duotone.delete(first);
  }
  caches.duotone.set(key, c);
  return c;
}

function getMainPortraitCanvas(
  url: string,
  img: RasterSource,
  contrast: number,
  brightness: number,
  edgeFade01: number,
  accentHex: string,
  tint01: number,
  caches: PosterCaches
): HTMLCanvasElement {
  const key = `${url}|${contrast.toFixed(2)}|${brightness.toFixed(2)}|${edgeFade01.toFixed(2)}|${accentHex}|${tint01.toFixed(2)}`;
  const hit = caches.mainProcessed.get(key);
  if (hit) return hit;

  const [iw, ih] = getSrcDim(img);
  const maxSide = 1280;
  const s = Math.min(1, maxSide / Math.max(1, iw, ih));
  const w = Math.max(32, Math.round(iw * s));
  const h = Math.max(32, Math.round(ih * s));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.filter = `grayscale(1) contrast(${contrast.toFixed(2)}) brightness(${brightness.toFixed(2)})`;
  ctx.drawImage(img, 0, 0, w, h);
  ctx.filter = "none";

  // Optional subtle accent tint over B&W portrait
  if (tint01 > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = accentHex;
    ctx.globalAlpha = Math.min(0.65, tint01 * 0.55);
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // Soft edge fade mask (blends bottom and outer sides smoothly into the dark poster background)
  if (edgeFade01 > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = "destination-in";
    // Bottom vertical dissolve
    const botGrad = ctx.createLinearGradient(0, h * (1 - 0.52 * edgeFade01), 0, h);
    botGrad.addColorStop(0, "rgba(0,0,0,1)");
    botGrad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle radial halo falloff around edges
    const rad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.43,
      Math.min(w, h) * (0.58 - 0.25 * edgeFade01),
      w * 0.5,
      h * 0.48,
      Math.max(w, h) * 0.64
    );
    rad.addColorStop(0, "rgba(0,0,0,1)");
    rad.addColorStop(1, `rgba(0,0,0,${Math.max(0, 1 - edgeFade01 * 1.15).toFixed(2)})`);
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  if (caches.mainProcessed.size > 16) {
    const first = caches.mainProcessed.keys().next().value;
    if (first) caches.mainProcessed.delete(first);
  }
  caches.mainProcessed.set(key, c);
  return c;
}

function drawEmblemIcon(
  ctx: CanvasRenderingContext2D,
  style: PosterConfig["text"]["iconStyle"],
  cx: number,
  cy: number,
  radius: number,
  color: string
) {
  if (style === "none") return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, radius * 0.11);

  if (style === "reactor") {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.68, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3 - Math.PI / 2;
      const px = Math.cos(a) * radius * 0.64;
      const py = Math.sin(a) * radius * 0.64;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.18, 0, Math.PI * 2);
    ctx.fill();
  } else if (style === "atom") {
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 3);
      ctx.beginPath();
      ctx.ellipse(0, 0, radius, radius * 0.36, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.18, 0, Math.PI * 2);
    ctx.fill();
  } else if (style === "diamond") {
    ctx.beginPath();
    ctx.moveTo(0, -radius);
    ctx.lineTo(radius * 0.72, 0);
    ctx.lineTo(0, radius);
    ctx.lineTo(-radius * 0.72, 0);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -radius * 0.42);
    ctx.lineTo(radius * 0.3, 0);
    ctx.lineTo(0, radius * 0.42);
    ctx.lineTo(-radius * 0.3, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

export interface PosterHitRect {
  key: "main" | "rectLeft" | "rectRightTop" | "rectRightBottom" | "heading" | "quote" | "icon";
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function getPosterHitBoxes(W: number, H: number, cfg: PosterConfig): PosterHitRect[] {
  const vis = cfg.visibility || {};
  const isOn = (k: keyof NonNullable<PosterConfig["visibility"]>) => vis[k] !== false;
  const L = cfg.layout;
  const makeBox = (key: PosterHitRect["key"], label: string, b: { x: number; y: number; w: number; h: number; scale: number }): PosterHitRect => {
    const bw = b.w * b.scale * W;
    const bh = b.h * b.scale * H;
    return { key, label, x: b.x * W - bw / 2, y: b.y * H - bh / 2, w: bw, h: bh };
  };
  const hW = W * 0.48;
  const hH = H * 0.11 * cfg.text.headingSize;
  const qW = W * 0.22;
  const qH = H * 0.10 * cfg.text.quoteSize;
  const icR = Math.min(W, H) * 0.085 * cfg.text.iconSize;
  const out: PosterHitRect[] = [];
  if (isOn("main")) out.push(makeBox("main", "Main Portrait", L.main));
  if (isOn("rectLeft")) out.push(makeBox("rectLeft", "Left Frame", L.rectLeft));
  if (isOn("rectRightTop")) out.push(makeBox("rectRightTop", "Right Top Frame", L.rectRightTop));
  if (isOn("rectRightBottom")) out.push(makeBox("rectRightBottom", "Right Bottom Frame", L.rectRightBottom));
  if (isOn("heading")) out.push({ key: "heading", label: "Heading", x: L.heading.x * W - hW / 2, y: L.heading.y * H - hH / 2, w: hW, h: hH });
  if (cfg.text.showQuote && isOn("quote")) {
    out.push({ key: "quote", label: "Quote", x: L.quote.x * W - qW / 2, y: L.quote.y * H - qH / 2, w: qW, h: qH });
  }
  if (cfg.text.showIcon && cfg.text.iconStyle !== "none" && isOn("icon")) {
    out.push({ key: "icon", label: "Icon", x: L.icon.x * W - icR, y: L.icon.y * H - icR, w: icR * 2, h: icR * 2 });
  }
  return out;
}

function drawCaptionLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  baseY: number,
  fontPx: number,
  color: string,
  align: CanvasTextAlign,
  baseline: CanvasTextBaseline,
  lineHeight = 1.18
) {
  if (!text.trim()) return;
  const lines = text.split("\n");
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillStyle = color;
  lines.forEach((line, idx) => {
    const offY = baseline === "bottom"
      ? (idx - (lines.length - 1)) * fontPx * lineHeight
      : idx * fontPx * lineHeight;
    ctx.fillText(line.toUpperCase(), cx, baseY + offY);
  });
}

export function renderLegacyPosterFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  cfg: PosterConfig,
  rawTimeSec: number,
  images: Map<string, RasterSource>,
  caches: PosterCaches
) {
  const anim = cfg.animation;
  const total = Math.max(0.5, anim.totalDuration || 6);
  let t = anim.loop ? rawTimeSec % total : Math.max(0, Math.min(total, rawTimeSec));

  // Reverse exit animation inside the trailing exit window when enabled
  const exitLen = anim.exitReverse ? Math.min(total * 0.35, Math.max(0.4, anim.rectSlideDur)) : 0;
  let exitFactor = 1; // 1 = visible, 0 = fully exited
  if (exitLen > 0 && t > total - exitLen) {
    exitFactor = Math.max(0, 1 - (t - (total - exitLen)) / exitLen);
  }

  // Stage 1: Main portrait fade + slight scale 104% -> 100%
  const s1Dur = Math.max(0.01, anim.stage1FadeDur);
  const s1Raw = anim.stage1FadeDur <= 0.01 ? 1 : Math.max(0, Math.min(1, t / s1Dur));
  const s1P = easeVal(s1Raw, anim.easing) * exitFactor;
  const s1Scale = (anim.stage1ScaleFrom || 1.04) + (1 - (anim.stage1ScaleFrom || 1.04)) * easeVal(s1Raw, anim.easing);
  const kbZoom = cfg.mainImage.kenBurns ? 1 + (t / total) * 0.065 : 1;

  // Stage 2: Starts after Stage 1 + delay
  const s2Start = anim.stage1FadeDur + (anim.stage2Delay || 0);
  const rectSlideDur = Math.max(0.01, anim.rectSlideDur);
  const textFadeDur = Math.max(0.01, anim.textFadeDur);
  const rectProgress = (idx: number) => {
    const start = s2Start + idx * (anim.rectStagger || 0);
    const raw = anim.rectSlideDur <= 0.01 ? (t >= start ? 1 : 0) : Math.max(0, Math.min(1, (t - start) / rectSlideDur));
    return easeVal(raw, anim.easing) * exitFactor;
  };
  const textRaw = anim.textFadeDur <= 0.01 ? (t >= s2Start ? 1 : 0) : Math.max(0, Math.min(1, (t - s2Start) / textFadeDur));
  const textP = easeVal(textRaw, anim.easing) * exitFactor;

  const minSide = Math.min(W, H);
  const unitScale = minSide / 1080;
  const vis = cfg.visibility || {};
  const isOn = (k: keyof NonNullable<PosterConfig["visibility"]>) => vis[k] !== false;

  // --- 1. BACKGROUND + FLICKER ---
  ctx.save();
  ctx.fillStyle = cfg.colors.bg;
  ctx.fillRect(0, 0, W, H);
  const frameSeed = Math.floor(rawTimeSec * 24);
  if (isOn("bg") && cfg.bgFx.flicker > 0) {
    const flick = (Math.sin(rawTimeSec * 27) * Math.sin(rawTimeSec * 11.3) + 1) * 0.5;
    ctx.fillStyle = `rgba(255,255,255,${(flick * (cfg.bgFx.flicker / 100) * 0.055).toFixed(4)})`;
    ctx.fillRect(0, 0, W, H);
  }

  // Subtle ambient film streaks / scratches on background
  if (isOn("bg") && cfg.bgFx.scratches > 0) {
    const sCount = Math.round((cfg.bgFx.scratches / 100) * 14);
    ctx.strokeStyle = `rgba(240,238,232,${(0.05 + (cfg.bgFx.scratches / 100) * 0.2).toFixed(3)})`;
    for (let i = 0; i < sCount; i++) {
      const life = Math.floor((frameSeed + i * 7) / 4);
      const x = hash01(life * 13.7 + i * 5.3) * W;
      const y0 = hash01(life * 3.1 + i * 9.7) * H * 0.4;
      const len = H * (0.28 + hash01(life * 7.9 + i) * 0.72);
      ctx.lineWidth = Math.max(0.7, (0.6 + hash01(i * 19.3 + life) * 1.4) * unitScale);
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x + (hash01(i + life * 2.1) - 0.5) * 14 * unitScale, y0 + len);
      ctx.stroke();
    }
  }

  // --- 2. MAIN B&W PORTRAIT CUTOUT WITH EDGE FADE ---
  const mainImg = images.get(cfg.images.main);
  if (isOn("main") && mainImg && getSrcDim(mainImg)[0] > 0 && s1P > 0.005) {
    const mBox = cfg.layout.main;
    const processed = getMainPortraitCanvas(
      cfg.images.main,
      mainImg,
      cfg.mainImage.contrast,
      cfg.mainImage.brightness,
      cfg.mainImage.edgeFade / 100,
      cfg.colors.accent,
      cfg.mainImage.tintStrength / 100,
      caches
    );
    const boxW = mBox.w * mBox.scale * W;
    const boxH = mBox.h * mBox.scale * H;
    const ir = processed.width / Math.max(1, processed.height);
    let dw = boxW, dh = boxW / ir;
    if (cfg.mainImage.fit === "contain" && dh > boxH) { dh = boxH; dw = boxH * ir; }
    if (cfg.mainImage.fit === "cover" && dh < boxH) { dh = boxH; dw = boxH * ir; }

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, s1P));
    ctx.translate(mBox.x * W, mBox.y * H);
    ctx.scale(s1Scale * kbZoom, s1Scale * kbZoom);
    ctx.drawImage(processed, -dw / 2, -dh / 2, dw, dh);
    if (cfg.mainImage.grain > 0) {
      const tile = getGrainTile(caches);
      ctx.globalCompositeOperation = "overlay";
      ctx.globalAlpha = Math.min(0.45, (cfg.mainImage.grain / 100) * 0.35) * s1P;
      ctx.drawImage(tile, (frameSeed * 37) % 64, (frameSeed * 23) % 64, 128, 128, -dw / 2, -dh / 2, dw, dh);
    }
    ctx.restore();
  }

  // --- 3. THREE DUOTONE FRAMED RECTANGLES + CAPTIONS ---
  const rectSpecs: Array<{
    key: "rectLeft" | "rectRightTop" | "rectRightBottom";
    box: PosterConfig["layout"]["rectLeft"];
    url: string;
    fromDir: -1 | 1;
    topCap: string;
    botCap: string;
    idx: number;
  }> = [
    { key: "rectLeft", box: cfg.layout.rectLeft, url: cfg.images.rectLeft, fromDir: -1, topCap: cfg.text.rectLeftTopCap, botCap: cfg.text.rectLeftBotCap, idx: 0 },
    { key: "rectRightTop", box: cfg.layout.rectRightTop, url: cfg.images.rectRightTop, fromDir: 1, topCap: cfg.text.rectRightTopTopCap, botCap: cfg.text.rectRightTopBotCap, idx: 1 },
    { key: "rectRightBottom", box: cfg.layout.rectRightBottom, url: cfg.images.rectRightBottom, fromDir: 1, topCap: cfg.text.rectRightBotTopCap, botCap: cfg.text.rectRightBotBotCap, idx: 2 },
  ];

  const capFontPx = Math.max(10, Math.round(H * 0.022 * cfg.text.captionSize));
  const bwPx = Math.max(0, cfg.rects.borderWidth * unitScale);
  const radPx = Math.max(0, cfg.rects.cornerRadius * unitScale);

  for (const spec of rectSpecs) {
    if (!isOn(spec.key)) continue;
    const p = rectProgress(spec.idx);
    if (p <= 0.005) continue;
    const bx = spec.box.x * W;
    const by = spec.box.y * H;
    const rw = spec.box.w * spec.box.scale * W;
    const rh = spec.box.h * spec.box.scale * H;
    const slideX = spec.fromDir * (1 - p) * (anim.rectSlideDist || 0.72) * W;

    ctx.save();
    ctx.translate(bx + slideX, by);
    ctx.globalAlpha = Math.max(0, Math.min(1, p * 1.15));

    // Subtle movie-poster drop shadow under frame
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.72)";
    ctx.shadowBlur = 24 * unitScale;
    ctx.shadowOffsetY = 8 * unitScale;
    ctx.fillStyle = cfg.colors.bg;
    ctx.beginPath();
    ctx.roundRect(-rw / 2, -rh / 2, rw, rh, Math.min(radPx, rw / 2, rh / 2));
    ctx.fill();
    ctx.restore();

    // Clipped duotone image
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-rw / 2, -rh / 2, rw, rh, Math.min(radPx, rw / 2, rh / 2));
    ctx.clip();
    const img = images.get(spec.url);
    if (img && getSrcDim(img)[0] > 0) {
      const duo = getDuotoneCanvas(spec.url, img, cfg.colors.bg, cfg.colors.accent, cfg.rects.duotoneIntensity / 100, caches);
      const ir = duo.width / Math.max(1, duo.height);
      let dw = rw, dh = rw / ir;
      if (dh < rh) { dh = rh; dw = rh * ir; }
      ctx.drawImage(duo, -dw / 2, -dh / 2, dw, dh);
    } else {
      ctx.fillStyle = cfg.colors.accent;
      ctx.globalAlpha = 0.25;
      ctx.fillRect(-rw / 2, -rh / 2, rw, rh);
    }
    ctx.restore();

    // Crisp border synced to textAndBorder color
    if (bwPx > 0.3) {
      ctx.strokeStyle = cfg.colors.textAndBorder;
      ctx.lineWidth = bwPx;
      ctx.beginPath();
      ctx.roundRect(-rw / 2, -rh / 2, rw, rh, Math.min(radPx, rw / 2, rh / 2));
      ctx.stroke();
    }
    ctx.restore();

    // Captions above & below each rectangle (fade & slide up with Stage 2 text)
    if (cfg.text.showCaptions && isOn("captions") && textP > 0.01) {
      const textUp = (1 - textP) * 18 * unitScale;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, textP));
      ctx.font = `700 ${capFontPx}px "Inter", sans-serif`;
      if (spec.topCap) {
        drawCaptionLines(ctx, spec.topCap, bx, by - rh / 2 - 10 * unitScale + textUp, capFontPx, cfg.colors.textAndBorder, "center", "bottom");
      }
      if (spec.botCap) {
        drawCaptionLines(ctx, spec.botCap, bx, by + rh / 2 + 10 * unitScale + textUp, capFontPx, cfg.colors.textAndBorder, "center", "top");
      }
      ctx.restore();
    }
  }

  // --- 4. TEXT LAYER (HEADER STRIP, EMBLEM ICON, QUOTE, HEADING, SUBHEADING) ---
  if (textP > 0.005) {
    const upY = (1 - textP) * 24 * unitScale;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, textP));

    // Optional thin header strip with small left & right micro-copy + hairline rule
    if (cfg.text.showHeaderStrip && isOn("header")) {
      const padX = W * 0.048;
      const topY = H * 0.044;
      const hFont = Math.max(9, Math.round(H * 0.017 * cfg.text.headerSize));
      ctx.font = `600 ${hFont}px "Inter", sans-serif`;
      ctx.fillStyle = cfg.colors.textAndBorder;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillText((cfg.text.headerLeft || "").toUpperCase(), padX, topY);
      ctx.textAlign = "right";
      ctx.fillText((cfg.text.headerRight || "").toUpperCase(), W - padX, topY);
      ctx.strokeStyle = cfg.colors.textAndBorder;
      ctx.globalAlpha = textP * 0.28;
      ctx.lineWidth = Math.max(1, unitScale);
      ctx.beginPath();
      ctx.moveTo(padX, topY + hFont * 1.15);
      ctx.lineTo(W - padX, topY + hFont * 1.15);
      ctx.stroke();
      ctx.globalAlpha = Math.max(0, Math.min(1, textP));
    }

    // Optional emblem icon (tinted with accent color)
    if (cfg.text.showIcon && isOn("icon") && cfg.text.iconStyle !== "none") {
      const icR = Math.min(W, H) * 0.068 * cfg.text.iconSize;
      drawEmblemIcon(ctx, cfg.text.iconStyle, cfg.layout.icon.x * W, cfg.layout.icon.y * H + upY * 0.4, icR, cfg.colors.accent);
    }

    // Optional quote block
    if (cfg.text.showQuote && isOn("quote") && cfg.text.quote.trim()) {
      const qFont = Math.max(10, Math.round(H * 0.025 * cfg.text.quoteSize));
      ctx.font = `700 ${qFont}px "Inter", sans-serif`;
      drawCaptionLines(
        ctx,
        cfg.text.quote,
        cfg.layout.quote.x * W,
        cfg.layout.quote.y * H + upY * 0.65,
        qFont,
        cfg.colors.textAndBorder,
        "center",
        "top",
        1.22
      );
    }

    // Main bold condensed heading below portrait (Anton by default)
    if (isOn("heading")) {
      const headBase = cfg.aspectKey === "9:16" ? H * 0.112 : H * 0.135;
      const headPx = Math.max(20, Math.round(headBase * cfg.text.headingSize));
      ctx.font = `900 ${headPx}px "${cfg.text.fontFamily || "Anton"}", "Bebas Neue", Impact, sans-serif`;
      const lsCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
      if ("letterSpacing" in lsCtx) {
        lsCtx.letterSpacing = `${cfg.text.letterSpacing}em`;
      }
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = cfg.colors.textAndBorder;
      ctx.shadowColor = "rgba(0,0,0,0.75)";
      ctx.shadowBlur = 18 * unitScale;
      ctx.fillText((cfg.text.heading || "").toUpperCase(), cfg.layout.heading.x * W, cfg.layout.heading.y * H + upY);
      ctx.shadowBlur = 0;
    }

    // Subheading right below heading
    if (isOn("subheading") && cfg.text.subheading.trim()) {
      const subPx = Math.max(10, Math.round(H * 0.028 * cfg.text.subheadingSize));
      ctx.font = `700 ${subPx}px "Inter", sans-serif`;
      const lsCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
      if ("letterSpacing" in lsCtx) lsCtx.letterSpacing = "0.08em";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = cfg.colors.textAndBorder;
      ctx.fillText((cfg.text.subheading || "").toUpperCase(), cfg.layout.subheading.x * W, cfg.layout.subheading.y * H + upY);
    }
    ctx.restore();
  }

  // --- 5. FILM GRAIN, DUST SPECKS & VIGNETTE ON TOP ---
  if (isOn("bg") && cfg.bgFx.grain > 0) {
    const tile = getGrainTile(caches);
    const ox = Math.floor(hash01(frameSeed * 1.9) * tile.width);
    const oy = Math.floor(hash01(frameSeed * 3.7) * tile.height);
    const pat = ctx.createPattern(tile, "repeat");
    if (pat) {
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = Math.min(0.26, (cfg.bgFx.grain / 100) * 0.22);
      ctx.translate(-ox, -oy);
      ctx.fillStyle = pat;
      ctx.fillRect(ox, oy, W, H);
      ctx.restore();
    }
  }

  if (isOn("bg") && cfg.bgFx.dust > 0) {
    const dCount = Math.round((cfg.bgFx.dust / 100) * 28);
    ctx.save();
    for (let i = 0; i < dCount; i++) {
      const seed = frameSeed * 19 + i * 31;
      const x = hash01(seed) * W;
      const y = hash01(seed + 7.1) * H;
      const r = (0.7 + hash01(seed + 13.3) * 2.1) * unitScale;
      ctx.fillStyle = hash01(seed + 3.3) > 0.35 ? "rgba(245,242,235,0.45)" : "rgba(0,0,0,0.55)";
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  if (isOn("bg") && cfg.bgFx.vignette > 0) {
    const v = Math.min(0.92, (cfg.bgFx.vignette / 100) * 0.88);
    const vg = ctx.createRadialGradient(W * 0.5, H * 0.48, minSide * 0.25, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, `rgba(0,0,0,${v.toFixed(2)})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}
