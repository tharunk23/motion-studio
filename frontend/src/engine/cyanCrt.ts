export interface CyanCrtOptions {
  /** Overdrive / intensity 0..1 (scales displacement depth, dot brightness, and bloom halo radius 4..12px) */
  intensity: number;
  /** Vertical pitch between horizontal contour lines in pixels (3..6 px) */
  linePitch?: 3 | 4 | 5 | 6;
  /** Deterministic seed for horizontal tear bands & dot-break pattern */
  seed?: number;
}

function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || 2049;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Pure Rutt-Etra electric-cyan CRT monitor line redraw:
 * - Absolute black background (0, 0, 0) — ZERO continuous photographic tone, ZERO grey.
 * - Parallel horizontal dot-chain lines (pitch 3..6px, thickness 1..2px) that bend vertically
 *   around the subject's form & luminance like contour lines (never vertical strokes, never outline strokes).
 * - Strictly ONE hue family: deep electric blue -> bright cyan -> white-hot core with cyan bloom.
 * - Dark areas break into short dashes/isolated dots; black areas disappear completely.
 * - Overdriven phosphor bloom (4..12px halo) fuses dense bright lines cleanly into black.
 * - Subtle barrel curvature, faint darker row cadence, gentle corner darkening, and 1-2 narrow horizontal tear bands.
 */
export function applyCyanCrtToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: CyanCrtOptions
): void {
  const intensity = Math.max(0, Math.min(1, opts.intensity));
  if (intensity <= 0.02 || width < 48 || height < 48) return;

  const srcCvs = document.createElement("canvas");
  srcCvs.width = width;
  srcCvs.height = height;
  const sctx = srcCvs.getContext("2d");
  if (!sctx) return;
  sctx.drawImage(ctx.canvas, 0, 0);

  let srcImg: ImageData;
  try {
    srcImg = sctx.getImageData(0, 0, width, height);
  } catch {
    return;
  }
  const sd = srcImg.data;
  const rng = makeRng(Math.floor((opts.seed ?? 7) * 4099) + 31);

  const pitch: 3 | 4 | 5 | 6 =
    opts.linePitch === 3 || opts.linePitch === 5 || opts.linePitch === 6 ? opts.linePitch : 4;

  // Precompute normalized luminance map
  const lumMap = new Float32Array(width * height);
  for (let i = 0, p = 0; i < sd.length; i += 4, p++) {
    lumMap[p] = (0.299 * sd[i] + 0.587 * sd[i + 1] + 0.114 * sd[i + 2]) / 255;
  }

  // Pick 1 or 2 narrow horizontal tear bands where scan lines shift sideways by a few pixels
  const tearCount = rng() > 0.38 ? 2 : 1;
  const tears: Array<{ y0: number; y1: number; shiftX: number }> = [];
  for (let t = 0; t < tearCount; t++) {
    const cy = Math.round(height * (t === 0 ? 0.22 + rng() * 0.28 : 0.58 + rng() * 0.26));
    const h = Math.max(6, Math.round(height * (0.014 + rng() * 0.02)));
    const shiftX = (rng() > 0.5 ? 1 : -1) * Math.max(3, Math.round((width / 540) * (4 + rng() * 6)));
    tears.push({ y0: cy - h, y1: cy + h, shiftX });
  }

  // Offscreen crisp lines canvas (pure cyan/blue/white dot-chains on transparent)
  const lineCvs = document.createElement("canvas");
  lineCvs.width = width;
  lineCvs.height = height;
  const lctx = lineCvs.getContext("2d");
  if (!lctx) return;

  // Offscreen hot-overdrive canvas (brightest segments only for authentic 4..12px phosphor bloom)
  const hotCvs = document.createElement("canvas");
  hotCvs.width = width;
  hotCvs.height = height;
  const hctx = hotCvs.getContext("2d");
  if (!hctx) return;

  const lineImg = lctx.createImageData(width, height);
  const ld = lineImg.data;
  const hotImg = hctx.createImageData(width, height);
  const hd = hotImg.data;

  // Vertical displacement amplitude scales with pitch & intensity (contour bending!)
  const bendAmp = Math.max(pitch * 1.4, (height / 210) * (2.6 + 3.8 * intensity));
  // Subtle CRT glass barrel curvature factor (preserves crop/framing)
  const barrelK = 0.042;
  const halfW = width * 0.5;
  const halfH = height * 0.5;
  const stepX = 2; // fine dot-chain cadence so lines visibly read as a CRT screen up close

  const putDot = (
    buf: Uint8ClampedArray,
    cx: number,
    cy: number,
    r: number,
    g: number,
    b: number,
    thick: number
  ) => {
    const ix = Math.round(cx);
    const iy = Math.round(cy);
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return;
    const wPixel = (px: number, py: number, mult: number) => {
      if (px < 0 || px >= width || py < 0 || py >= height) return;
      const o = (py * width + px) * 4;
      const nr = Math.min(255, Math.round(r * mult));
      const ng = Math.min(255, Math.round(g * mult));
      const nb = Math.min(255, Math.round(b * mult));
      if (nr > buf[o]) buf[o] = nr;
      if (ng > buf[o + 1]) buf[o + 1] = ng;
      if (nb > buf[o + 2]) buf[o + 2] = nb;
      buf[o + 3] = 255;
    };
    wPixel(ix, iy, 1);
    if (thick >= 1.55) {
      wPixel(ix, iy + 1, 0.85);
    }
    if (thick >= 1.95) {
      wPixel(ix + 1, iy, 0.72);
    }
  };

  let rowIdx = 0;
  for (let baseY = 1; baseY < height - 1; baseY += pitch, rowIdx++) {
    // Faint darker row every few lines (subtle cathode ray cadence)
    const rowGain = rowIdx % 4 === 3 ? 0.74 : 1.0;

    // Check if this horizontal line falls inside one of the 1-2 tear bands
    let tearShift = 0;
    for (const tr of tears) {
      if (baseY >= tr.y0 && baseY <= tr.y1) {
        tearShift = tr.shiftX;
        break;
      }
    }

    // Track slight vertical smoothing per line so contours flow naturally while preserving crisp features
    let smoothL = lumMap[baseY * width];

    for (let x = 0; x < width; x += stepX) {
      // Sample luminance at original pixel
      const rawL = lumMap[baseY * width + x];
      const rightL = lumMap[baseY * width + Math.min(width - 1, x + 2)];
      const downL = lumMap[Math.min(height - 1, baseY + 2) * width + x];
      const edge = Math.min(1, (Math.abs(rawL - rightL) + Math.abs(rawL - downL)) * 2.2);

      // Gentle low-pass along scan line + edge bunching punch
      smoothL = smoothL * 0.42 + rawL * 0.58;
      const effL = Math.max(0, Math.min(1, (rawL * 0.78 + edge * 0.34) * (0.72 + 0.52 * intensity)));

      // Absolute black where original is black
      if (effL < 0.085) continue;

      // Dark areas break cleanly into short dashes and isolated dots
      if (effL < 0.28) {
        const hash = Math.sin(x * 0.37 + rowIdx * 12.9898) * 43758.5453;
        const frac = hash - Math.floor(hash);
        const keepProb = (effL - 0.085) / 0.195;
        if (frac > keepProb * 0.85) continue;
      }

      // Contour bend: lines curve vertically around every volume & sharp turn
      const dy = -(smoothL - 0.42) * bendAmp + Math.sin(x * 0.018 + rowIdx * 0.1) * 0.4;
      let py = baseY + dy;
      let px = x + tearShift;

      // Subtle CRT glass barrel curvature
      const nx = (px - halfW) / halfW;
      const ny = (py - halfH) / halfH;
      const r2 = nx * nx + ny * ny;
      const warp = 1 + barrelK * r2;
      px = halfW + (px - halfW) * warp;
      py = halfH + (py - halfH) * warp;

      // Strictly gentle corner darkening (falls smoothly toward absolute black)
      const cornerFade = Math.max(0.18, 1 - Math.max(0, r2 - 0.45) * 0.48);
      const bVal = Math.min(1, effL * rowGain * cornerFade);

      // Single hue family strictly: electric blue -> bright cyan -> white-hot core
      let cr = 0;
      let cg = 0;
      let cb = 0;
      let thick = 1.0;

      if (bVal < 0.38) {
        // Dim lines: deep saturated electric blue
        const t = bVal / 0.38;
        cr = 0;
        cg = Math.round(62 + t * 92);
        cb = Math.round(165 + t * 90);
        thick = 1.0;
      } else if (bVal < 0.72) {
        // Medium lines: blazing electric cyan
        const t = (bVal - 0.38) / 0.34;
        cr = Math.round(t * 24);
        cg = Math.round(154 + t * 101);
        cb = 255;
        thick = 1.2 + t * 0.45;
      } else {
        // Brightest, densest lines: white core with cyan overdrive!
        const t = (bVal - 0.72) / 0.28;
        cr = Math.round(24 + t * 231);
        cg = 255;
        cb = 255;
        thick = 1.65 + t * 0.45;
      }

      putDot(ld, px, py, cr, cg, cb, thick);

      // Feed hot/overdriven segments to the bloom pass so bright lines spill 4..12px cyan halo
      if (bVal > 0.50) {
        const hk = Math.min(1, (bVal - 0.50) / 0.50);
        putDot(hd, px, py, Math.round(cr * hk * 0.6), Math.round(220 * hk), Math.round(255 * hk), Math.max(1.4, thick));
      }
    }
  }

  lctx.putImageData(lineImg, 0, 0);
  hctx.putImageData(hotImg, 0, 0);

  // Absolute black (0, 0, 0) canvas base — zero photo bleed, zero grey!
  ctx.save();
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);

  // Wide phosphor overdrive halo (4..12px spill into black around brightest lines)
  const wideBlur = Math.max(4, Math.min(12, Math.round(5 + 7 * intensity)));
  const tightBlur = Math.max(2, Math.round(wideBlur * 0.38));

  ctx.globalCompositeOperation = "lighter";
  ctx.filter = `blur(${wideBlur}px)`;
  ctx.globalAlpha = 0.78;
  ctx.drawImage(hotCvs, 0, 0);

  ctx.filter = `blur(${tightBlur}px)`;
  ctx.globalAlpha = 0.92;
  ctx.drawImage(hotCvs, 0, 0);

  // Crisp glowing dot-chain scan lines on top
  ctx.filter = "none";
  ctx.globalAlpha = 1;
  ctx.drawImage(lineCvs, 0, 0);
  ctx.restore();
}
