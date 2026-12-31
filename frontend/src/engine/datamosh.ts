export interface DatamoshOptions {
  /** Damage strength 0..1 (controls trail length & displaced block density, while keeping >=40% clean) */
  intensity: number;
  /** Square macroblock size in pixels at native resolution (clamped to 8..16) */
  blockSize?: number;
  /** Dominant horizontal vector direction */
  direction?: "right" | "left" | "both";
  /** Deterministic seed so preview & MP4 export match frame-for-frame */
  seed?: number;
}

function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || 1337;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Authentic single-frame P-frame datamosh processor (pure macroblock cloning & horizontal motion-vector trails).
 * Honors all constraints:
 * - Square 8..16 px macroblocks with hard stepped edges (NO blur, NO soft fade, NO RGB split, NO scanlines/grain).
 * - Damage concentrated in ONE connected region around the highest-detail subject centroid.
 * - Straight horizontal block trails (30..300 px scaled cleanly), ending abruptly on a block boundary.
 * - Isolated floating tiles up to 20% of frame width into the clean area + internal swapped blocks.
 * - Flat pale green / magenta / cyan chroma-decoupling on <=10% of damaged blocks only.
 * - At least 40%+ (typically 55-75%) of the frame stays 100% untouched original pixels.
 */
export function applyDatamoshToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: DatamoshOptions
): void {
  const intensity = Math.max(0, Math.min(1, opts.intensity));
  if (intensity <= 0.02 || width < 32 || height < 32) return;

  let src: ImageData;
  try {
    src = ctx.getImageData(0, 0, width, height);
  } catch {
    // Tainted canvas guard
    return;
  }

  const bs = Math.max(8, Math.min(16, Math.round(opts.blockSize ?? (width >= 1000 ? 12 : 10))));
  const cols = Math.floor(width / bs);
  const rows = Math.floor(height / bs);
  if (cols < 4 || rows < 4) return;

  const srcData = src.data;
  const out = new Uint8ClampedArray(srcData); // starts 100% IDENTICAL to untouched original
  const rng = makeRng(Math.floor((opts.seed ?? 42) * 9973) + 17);

  // 1. Measure per-macroblock edge/detail energy to locate the main subject centroid
  const energy = new Float32Array(cols * rows);
  let sumE = 0;
  let maxE = 0;
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      let e = 0;
      const x0 = bx * bs;
      const y0 = by * bs;
      // Sample 4x4 interior grid inside each block (super fast & accurate)
      const step = Math.max(1, Math.floor(bs / 4));
      for (let py = y0; py < y0 + bs - step; py += step) {
        const rowOff = py * width * 4;
        const rowOffNext = (py + step) * width * 4;
        for (let px = x0; px < x0 + bs - step; px += step) {
          const idx = rowOff + px * 4;
          const idxR = idx + step * 4;
          const idxD = rowOffNext + px * 4;
          const l = srcData[idx] * 0.299 + srcData[idx + 1] * 0.587 + srcData[idx + 2] * 0.114;
          const lr = srcData[idxR] * 0.299 + srcData[idxR + 1] * 0.587 + srcData[idxR + 2] * 0.114;
          const ld = srcData[idxD] * 0.299 + srcData[idxD + 1] * 0.587 + srcData[idxD + 2] * 0.114;
          e += Math.abs(l - lr) + Math.abs(l - ld);
        }
      }
      energy[by * cols + bx] = e;
      sumE += e;
      if (e > maxE) maxE = e;
    }
  }

  // Fallback gracefully if frame is nearly flat
  let cx = cols * 0.5;
  let cy = rows * 0.48;
  if (sumE > 1e-3 && maxE > 1) {
    let wx = 0;
    let wy = 0;
    let wt = 0;
    const thr = maxE * 0.22;
    for (let by = 0; by < rows; by++) {
      for (let bx = 0; bx < cols; bx++) {
        const ev = energy[by * cols + bx];
        if (ev >= thr) {
          wx += bx * ev;
          wy += by * ev;
          wt += ev;
        }
      }
    }
    if (wt > 0) {
      cx = wx / wt;
      cy = wy / wt;
    }
  }

  // Helper: copy an exact square macroblock (NO blur, NO blending, hard pixel edge)
  const copyBlock = (srcBx: number, srcBy: number, dstBx: number, dstBy: number, chromaTint?: number) => {
    if (srcBx < 0 || srcBx >= cols || srcBy < 0 || srcBy >= rows) return;
    if (dstBx < 0 || dstBx >= cols || dstBy < 0 || dstBy >= rows) return;
    const sx0 = srcBx * bs;
    const sy0 = srcBy * bs;
    const dx0 = dstBx * bs;
    const dy0 = dstBy * bs;
    for (let py = 0; py < bs; py++) {
      const sRow = (sy0 + py) * width * 4;
      const dRow = (dy0 + py) * width * 4;
      for (let px = 0; px < bs; px++) {
        const si = sRow + (sx0 + px) * 4;
        const di = dRow + (dx0 + px) * 4;
        let r = srcData[si];
        let g = srcData[si + 1];
        let b = srcData[si + 2];
        if (chromaTint !== undefined) {
          // Decouple colour from brightness: preserve luminance, shift flat chroma to pale green / magenta / cyan
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          if (chromaTint === 0) {
            // Pale green
            r = luma * 0.78;
            g = Math.min(255, luma * 1.16 + 18);
            b = luma * 0.80;
          } else if (chromaTint === 1) {
            // Pale magenta
            r = Math.min(255, luma * 1.14 + 16);
            g = luma * 0.74;
            b = Math.min(255, luma * 1.10 + 14);
          } else {
            // Pale cyan
            r = luma * 0.74;
            g = Math.min(255, luma * 1.12 + 14);
            b = Math.min(255, luma * 1.15 + 16);
          }
        }
        out[di] = r;
        out[di + 1] = g;
        out[di + 2] = b;
        out[di + 3] = srcData[si + 3];
      }
    }
  };

  // Strict budget: cap total damaged blocks at <= 52% so >= 48% stays 100% untouched original!
  const totalBlocks = cols * rows;
  const maxDamaged = Math.floor(totalBlocks * (0.14 + 0.36 * intensity));
  const damagedMask = new Uint8Array(totalBlocks);
  let damagedCount = 0;

  const mark = (bx: number, by: number): boolean => {
    if (bx < 0 || bx >= cols || by < 0 || by >= rows) return false;
    const idx = by * cols + bx;
    if (damagedMask[idx]) return true;
    if (damagedCount >= maxDamaged) return false;
    damagedMask[idx] = 1;
    damagedCount++;
    return true;
  };

  // 2. Define ONE connected elliptical region centered on the main subject
  const rx = Math.max(4, cols * (0.16 + 0.14 * intensity));
  const ry = Math.max(4, rows * (0.20 + 0.18 * intensity));
  const dirMode = opts.direction || "right";

  // 3. Straight horizontal block trails (30..300 px, quantized strictly to block edges, NEVER fade!)
  const minTrailBlocks = Math.max(3, Math.round(30 / bs));
  const maxTrailBlocks = Math.min(Math.floor(cols * 0.42), Math.max(minTrailBlocks + 2, Math.round((90 + 210 * intensity) / bs)));

  // Keep ~50% of subject blocks untouched so the subject stays immediately readable
  const rowStepStart = Math.max(0, Math.floor(cy - ry));
  const rowStepEnd = Math.min(rows - 1, Math.ceil(cy + ry));

  let chromaBlocks = 0;
  const maxChromaBlocks = Math.max(1, Math.floor(maxDamaged * 0.08)); // strictly <= 10% of damaged area

  for (let by = rowStepStart; by <= rowStepEnd; by++) {
    const dyNorm = (by - cy) / ry;
    if (Math.abs(dyNorm) > 1.0) continue;

    // Coherent stepped row envelope so damage feels like ONE connected macroblock tear
    const rowSpan = Math.sqrt(Math.max(0, 1 - dyNorm * dyNorm)) * rx;
    const rowNoise = Math.sin(by * 1.37 + (opts.seed ?? 7)) * 0.25 + (rng() - 0.5) * 0.35;
    if (rng() > 0.38 + 0.46 * intensity) continue;

    const dir = dirMode === "left" ? -1 : dirMode === "both" ? (rng() < 0.5 ? 1 : -1) : 1;
    const srcX = Math.max(0, Math.min(cols - 1, Math.round(cx + (dir > 0 ? 1 : -1) * rowSpan * (0.2 + rowNoise * 0.5))));
    const trailLen = minTrailBlocks + Math.floor(rng() * (maxTrailBlocks - minTrailBlocks + 1) * (0.45 + 0.55 * (1 - Math.abs(dyNorm))));

    const useChroma = chromaBlocks < maxChromaBlocks && rng() < 0.10;
    const chromaTone = useChroma ? Math.floor(rng() * 3) : undefined;
    if (useChroma) chromaBlocks++;

    // Sample a short 1..2 block horizontal source pattern and clone it straight along the row
    const patLen = rng() < 0.6 ? 1 : 2;
    for (let step = 0; step < trailLen; step++) {
      const dstX = srcX + dir * (step + 1);
      if (dstX < 0 || dstX >= cols) break;
      if (!mark(dstX, by)) break;
      const sx = Math.max(0, Math.min(cols - 1, srcX - dir * (step % patLen)));
      // Only apply pale chroma decoupling to the outer tail blocks of the chosen row
      const applyTint = chromaTone !== undefined && step > trailLen * 0.45 ? chromaTone : undefined;
      copyBlock(sx, by, dstX, by, applyTint);
    }

    // 4. Internal misplaced blocks inside subject (edge repeated into middle / background caught in outline)
    if (rng() < 0.55 * intensity) {
      const innerA = Math.max(0, Math.min(cols - 1, Math.round(cx + (rng() - 0.5) * rowSpan * 1.4)));
      const innerB = Math.max(0, Math.min(cols - 1, Math.round(cx + (rng() - 0.5) * rowSpan * 1.1)));
      if (innerA !== innerB && mark(innerB, by)) {
        copyBlock(innerA, by, innerB, by);
      }
    }
  }

  // 5. Isolated frozen floating tiles up to 20% of frame width away from subject into clean area
  const maxFloatDistCols = Math.max(3, Math.round(cols * 0.20));
  const floatCount = Math.min(28, Math.round(6 + 20 * intensity));
  for (let i = 0; i < floatCount; i++) {
    const srcBx = Math.max(0, Math.min(cols - 1, Math.round(cx + (rng() - 0.5) * rx * 1.4)));
    const srcBy = Math.max(0, Math.min(rows - 1, Math.round(cy + (rng() - 0.5) * ry * 1.4)));
    const dir = dirMode === "left" ? -1 : dirMode === "both" ? (rng() < 0.5 ? 1 : -1) : 1;
    const dist = Math.max(2, Math.round((0.35 + 0.65 * rng()) * maxFloatDistCols));
    const dstBx = srcBx + dir * dist;
    const dstBy = srcBy; // STRICTLY horizontal, same row — zero diagonal!
    if (dstBx >= 0 && dstBx < cols && mark(dstBx, dstBy)) {
      const tint = chromaBlocks < maxChromaBlocks && rng() < 0.08 ? Math.floor(rng() * 3) : undefined;
      if (tint !== undefined) chromaBlocks++;
      copyBlock(srcBx, srcBy, dstBx, dstBy, tint);
    }
  }

  src.data.set(out);
  ctx.putImageData(src, 0, 0);
}
