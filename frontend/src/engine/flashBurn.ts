export interface FlashBurnOptions {
  /** Flash intensity 0..1 (scales bloom width, ground wash & fringe slightly while silhouette stays pure 255 white) */
  intensity: number;
  /** Subtle cheap-sensor shadow drift (<=10% saturation in dark areas only) */
  shadowCast?: "teal" | "green" | "magenta";
  /** Optional explicit foreground alpha mask (e.g. from transparent PNG cutout layers) */
  seed?: number;
}

function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || 4099;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Direct on-camera hard flash burn processor.
 * Honors all constraints:
 * - Foreground person(s) / main subject clip completely to PURE WHITE (255,255,255) — zero face/hair/clothing detail.
 * - Soft outward bloom halo (~10-20% of body width), brightest at the edge and fading cleanly to nothing.
 * - Ground spill/wash below the feet (~half body height radius) lifting local brightness.
 * - Background keeps its exact original exposure, lighting, time of day, and detail (never blown out or darkened).
 * - Faint 1-2px cyan/magenta chromatic fringe right on the hard edge of the white silhouette.
 * - Mild snapshot sensor noise in dark areas + <=10% teal/green/magenta shadow drift.
 * - Zero lens flare, zero visible flash source, zero neon stroke, zero crop change.
 */
export function applyFlashBurnToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: FlashBurnOptions
): void {
  const intensity = Math.max(0, Math.min(1, opts.intensity));
  if (intensity <= 0.02 || width < 48 || height < 48) return;

  const origCanvas = document.createElement("canvas");
  origCanvas.width = width;
  origCanvas.height = height;
  const octx = origCanvas.getContext("2d");
  if (!octx) return;
  octx.drawImage(ctx.canvas, 0, 0);

  let src: ImageData;
  try {
    src = octx.getImageData(0, 0, width, height);
  } catch {
    return;
  }
  const srcData = src.data;
  const rng = makeRng(Math.floor((opts.seed ?? 13) * 6151) + 7);

  // 1. Build a crisp foreground silhouette mask.
  //    a) First detect if frame already contains cutout transparency / strong uniform border color.
  //    b) Combine border color distance + high-detail saliency + mild foreground shape prior,
  //       then threshold cleanly to a SOLID mask so ZERO internal detail survives!
  const maskCvs = document.createElement("canvas");
  maskCvs.width = width;
  maskCvs.height = height;
  const mctx = maskCvs.getContext("2d");
  if (!mctx) return;

  const maskImg = mctx.createImageData(width, height);
  const md = maskImg.data;

  // Sample average edge/border RGB to estimate background tone (top/left/right margins)
  let br = 0, bg = 0, bb = 0, bc = 0;
  let alphaTransparentCount = 0;
  const stepB = Math.max(4, Math.round(Math.min(width, height) / 40));
  for (let x = 0; x < width; x += stepB) {
    for (const y of [2, Math.min(height - 3, Math.round(height * 0.04))]) {
      const i = (y * width + x) * 4;
      if (srcData[i + 3] < 200) alphaTransparentCount++;
      br += srcData[i]; bg += srcData[i + 1]; bb += srcData[i + 2]; bc++;
    }
  }
  for (let y = 0; y < height; y += stepB) {
    for (const x of [2, width - 3]) {
      const i = (y * width + x) * 4;
      if (srcData[i + 3] < 200) alphaTransparentCount++;
      br += srcData[i]; bg += srcData[i + 1]; bb += srcData[i + 2]; bc++;
    }
  }
  br /= Math.max(1, bc);
  bg /= Math.max(1, bc);
  bb /= Math.max(1, bc);

  const hasTransparentBg = alphaTransparentCount > bc * 0.15;

  // Compute solid binary-like subject bounds for bloom width & ground wash placement
  let minX = width, maxX = 0, minY = height, maxY = 0;
  let maskHits = 0;

  // Coarse pass for local contrast & background distance (fast & smooth!)
  const cell = Math.max(4, Math.round(Math.min(width, height) / 90));
  const cw = Math.ceil(width / cell);
  const ch = Math.ceil(height / cell);
  const scoreGrid = new Float32Array(cw * ch);

  for (let gy = 0; gy < ch; gy++) {
    const py = Math.min(height - 1, gy * cell + (cell >> 1));
    const ny = py / height;
    for (let gx = 0; gx < cw; gx++) {
      const px = Math.min(width - 1, gx * cell + (cell >> 1));
      const nx = px / width;
      const i = (py * width + px) * 4;
      if (hasTransparentBg) {
        scoreGrid[gy * cw + gx] = srcData[i + 3] > 120 ? 1.0 : 0.0;
      } else {
        const dr = srcData[i] - br;
        const dg = srcData[i + 1] - bg;
        const db = srcData[i + 2] - bb;
        const colorDist = Math.sqrt(dr * dr + dg * dg + db * db) / 441.67;

        const ir = Math.min(width - 1, px + cell) * 4 + py * width * 4;
        const id = px * 4 + Math.min(height - 1, py + cell) * width * 4;
        const l0 = srcData[i] * 0.299 + srcData[i + 1] * 0.587 + srcData[i + 2] * 0.114;
        const lr = srcData[ir] * 0.299 + srcData[ir + 1] * 0.587 + srcData[ir + 2] * 0.114;
        const ld = srcData[id] * 0.299 + srcData[id + 1] * 0.587 + srcData[id + 2] * 0.114;
        const edge = (Math.abs(l0 - lr) + Math.abs(l0 - ld)) / 255;

        // Vertical standing-subject / foreground center prior
        const centerPrior = Math.exp(-(((nx - 0.5) ** 2) / 0.11 + ((ny - 0.52) ** 2) / 0.20));
        scoreGrid[gy * cw + gx] = (colorDist * 0.62 + edge * 0.72) * (0.35 + 0.85 * centerPrior);
      }
    }
  }

  // Smooth the score grid once so figures form clean connected silhouettes without tiny noise specks
  const smooth = new Float32Array(cw * ch);
  for (let gy = 0; gy < ch; gy++) {
    for (let gx = 0; gx < cw; gx++) {
      let s = 0, c = 0;
      for (let oy = -1; oy <= 1; oy++) {
        const y2 = gy + oy;
        if (y2 < 0 || y2 >= ch) continue;
        for (let ox = -1; ox <= 1; ox++) {
          const x2 = gx + ox;
          if (x2 < 0 || x2 >= cw) continue;
          s += scoreGrid[y2 * cw + x2];
          c++;
        }
      }
      smooth[gy * cw + gx] = s / c;
    }
  }

  // Adaptive threshold keeps the main figure(s) solid without blowing out the background
  let maxScore = 0;
  for (let k = 0; k < smooth.length; k++) if (smooth[k] > maxScore) maxScore = smooth[k];
  const thr = hasTransparentBg ? 0.45 : Math.max(0.18, maxScore * 0.34);

  for (let y = 0; y < height; y++) {
    const gy = Math.min(ch - 1, Math.floor(y / cell));
    for (let x = 0; x < width; x++) {
      const gx = Math.min(cw - 1, Math.floor(x / cell));
      const idx = (y * width + x) * 4;
      const hit = smooth[gy * cw + gx] >= thr;
      if (hit) {
        md[idx] = 255;
        md[idx + 1] = 255;
        md[idx + 2] = 255;
        md[idx + 3] = 255;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        maskHits++;
      }
    }
  }
  mctx.putImageData(maskImg, 0, 0);

  // Fallback gracefully if frame was completely flat
  if (maskHits < (width * height) * 0.008) {
    minX = Math.round(width * 0.38);
    maxX = Math.round(width * 0.62);
    minY = Math.round(height * 0.24);
    maxY = Math.round(height * 0.80);
    mctx.fillStyle = "#ffffff";
    mctx.beginPath();
    mctx.ellipse(width * 0.5, height * 0.54, width * 0.12, height * 0.24, 0, 0, Math.PI * 2);
    mctx.fill();
  }

  const bodyW = Math.max(24, maxX - minX);
  const bodyH = Math.max(40, maxY - minY);
  const footX = (minX + maxX) * 0.5;
  const footY = Math.min(height - 2, maxY);

  // 2. Subtle cheap-sensor shadow colour drift (<=10% saturation) + mild dark-area snapshot noise on untouched bg
  const bgData = new Uint8ClampedArray(srcData);
  const cast = opts.shadowCast || "teal";
  for (let i = 0; i < bgData.length; i += 4) {
    const luma = (0.299 * bgData[i] + 0.587 * bgData[i + 1] + 0.114 * bgData[i + 2]) / 255;
    if (luma < 0.45) {
      const w = (1 - luma / 0.45) * 0.08 * intensity; // strictly <= 10% drift in shadows only
      if (cast === "green") {
        bgData[i + 1] = Math.min(255, bgData[i + 1] + 28 * w);
      } else if (cast === "magenta") {
        bgData[i] = Math.min(255, bgData[i] + 24 * w);
        bgData[i + 2] = Math.min(255, bgData[i + 2] + 22 * w);
      } else {
        // teal
        bgData[i + 1] = Math.min(255, bgData[i + 1] + 18 * w);
        bgData[i + 2] = Math.min(255, bgData[i + 2] + 24 * w);
      }
      // Mild snapshot sensor noise in darker regions
      const n = (rng() - 0.5) * 14 * (1 - luma * 1.4) * intensity;
      bgData[i] = Math.max(0, Math.min(255, bgData[i] + n));
      bgData[i + 1] = Math.max(0, Math.min(255, bgData[i + 1] + n));
      bgData[i + 2] = Math.max(0, Math.min(255, bgData[i + 2] + n));
    }
  }
  const bgImg = new ImageData(bgData, width, height);
  ctx.putImageData(bgImg, 0, 0);

  // 3. Ground spill / wash right around the feet (radius ~ half the body height)
  ctx.save();
  const spillR = Math.max(40, bodyH * 0.52);
  const spillGrad = ctx.createRadialGradient(footX, footY, spillR * 0.05, footX, footY, spillR);
  spillGrad.addColorStop(0, `rgba(255,255,255,${(0.46 * intensity).toFixed(2)})`);
  spillGrad.addColorStop(0.42, `rgba(255,255,255,${(0.18 * intensity).toFixed(2)})`);
  spillGrad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = spillGrad;
  ctx.beginPath();
  ctx.ellipse(footX, footY, spillR, spillR * 0.36, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 4. Faint 1-2px cyan/magenta chromatic fringe right on the hard edge of the white silhouette
  ctx.save();
  ctx.globalAlpha = 0.28 * intensity;
  ctx.filter = "blur(0.8px)";
  // Tint cyan left edge / magenta right edge cleanly via composite mask
  const fringeC = document.createElement("canvas");
  fringeC.width = width;
  fringeC.height = height;
  const fctx = fringeC.getContext("2d");
  if (fctx) {
    fctx.drawImage(maskCvs, -2, 0);
    fctx.globalCompositeOperation = "source-in";
    fctx.fillStyle = "#00f0ff";
    fctx.fillRect(0, 0, width, height);
    ctx.drawImage(fringeC, 0, 0);

    fctx.globalCompositeOperation = "source-over";
    fctx.clearRect(0, 0, width, height);
    fctx.drawImage(maskCvs, 2, 0);
    fctx.globalCompositeOperation = "source-in";
    fctx.fillStyle = "#ff2ae0";
    fctx.fillRect(0, 0, width, height);
    ctx.drawImage(fringeC, 0, 0);
  }
  ctx.restore();

  // 5. Soft outward bloom halo (~10-20% of body width), brightest at the edge, fading smoothly to nothing
  const bloomPx = Math.max(8, Math.min(48, Math.round(bodyW * (0.10 + 0.10 * intensity))));
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.filter = `blur(${bloomPx}px)`;
  ctx.globalAlpha = Math.min(0.88, 0.55 + 0.33 * intensity);
  ctx.drawImage(maskCvs, 0, 0);
  ctx.filter = `blur(${Math.max(3, Math.round(bloomPx * 0.35))}px)`;
  ctx.globalAlpha = 0.72;
  ctx.drawImage(maskCvs, 0, 0);
  ctx.restore();

  // 6. Solid PURE WHITE (255,255,255) silhouette edge-to-edge — zero internal detail, face, hair, or shading!
  ctx.save();
  ctx.filter = "blur(0.7px)"; // very slight soft photographic edge bleed
  ctx.drawImage(maskCvs, 0, 0);
  ctx.filter = "none";
  ctx.globalAlpha = 1;
  ctx.drawImage(maskCvs, 0, 0);
  ctx.restore();
}
