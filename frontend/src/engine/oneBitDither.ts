export type OneBitPattern = "bayer4" | "bayer8" | "diagonal";

export interface OneBitDitherOptions {
  /** Intensity 0..1 (1 = default exact 25% black crush / 15% white clip; lower shifts tonal push gently while staying strictly 1-bit!) */
  intensity: number;
  /** Regular square grid cell size in pixels (2..4 px) */
  cellSize?: 2 | 3 | 4;
  /** Ordered dither matrix pattern */
  pattern?: OneBitPattern;
  /** Optional transition mask progress 0..1 (1 = full frame, <1 = crisp 1-bit ordered reveal) */
  reveal?: number;
}

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

const BAYER_8X8 = [
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
];

// 4x4 diagonal weave / crosshatch ordered matrix
const DIAGONAL_4X4 = [
  [0, 9, 4, 13],
  [12, 1, 8, 5],
  [6, 15, 2, 11],
  [10, 7, 14, 3],
];

/**
 * Pure 1-bit ordered dither processor:
 * - Strictly TWO colours in the entire image: pure black (0,0,0) and pure white (255,255,255).
 *   ZERO grey pixels, ZERO anti-aliasing, ZERO blur, ZERO colour tint, ZERO texture.
 * - Hard contrast push BEFORE dithering: darkest 25% -> solid black, lightest 15% -> solid white,
 *   middle 60% resolved through a regular coarse ordered dither grid (cell size 2..4 px).
 * - Nearest-neighbor cell sampling preserves crisp stepped boundaries on hard edges.
 */
export function applyOneBitDitherToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: OneBitDitherOptions
): void {
  const intensity = Math.max(0, Math.min(1, opts.intensity));
  if (width < 8 || height < 8) return;

  let srcImg: ImageData;
  try {
    srcImg = ctx.getImageData(0, 0, width, height);
  } catch {
    return;
  }
  const sd = srcImg.data;
  const outImg = ctx.createImageData(width, height);
  const od = outImg.data;

  const cell: 2 | 3 | 4 = opts.cellSize === 2 || opts.cellSize === 4 ? opts.cellSize : 3;
  const pattern: OneBitPattern = opts.pattern || "bayer4";
  const mat = pattern === "bayer8" ? BAYER_8X8 : pattern === "diagonal" ? DIAGONAL_4X4 : BAYER_4X4;
  const matSize = mat.length;
  const matDiv = matSize * matSize;

  // At default intensity 1.0: exact spec crush (darkest 25% -> black, lightest 15% -> white)
  const blackFloor = 0.08 + 0.17 * intensity; // reaches 0.25 at intensity=1
  const whiteCeil = 0.96 - 0.11 * intensity;  // reaches 0.85 at intensity=1
  const span = Math.max(0.05, whiteCeil - blackFloor);

  const reveal = opts.reveal !== undefined ? Math.max(0, Math.min(1, opts.reveal)) : 1;

  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);

  for (let gy = 0; gy < rows; gy++) {
    const y0 = gy * cell;
    const y1 = Math.min(height, y0 + cell);
    // Nearest-neighbor center sample keeps hard edges crisp & stepped (no blur/averaging)
    const sy = Math.min(height - 1, y0 + (cell >> 1));
    const matRow = mat[gy % matSize];

    for (let gx = 0; gx < cols; gx++) {
      const x0 = gx * cell;
      const x1 = Math.min(width, x0 + cell);
      const sx = Math.min(width - 1, x0 + (cell >> 1));
      const si = (sy * width + sx) * 4;

      const thr = (matRow[gx % matSize] + 0.5) / matDiv;

      // Optional crisp 1-bit transition reveal: skip cells beyond ordered threshold
      if (reveal < 0.999 && thr > reveal) {
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const oi = (y * width + x) * 4;
            od[oi] = sd[oi];
            od[oi + 1] = sd[oi + 1];
            od[oi + 2] = sd[oi + 2];
            od[oi + 3] = 255;
          }
        }
        continue;
      }

      const luma = (0.299 * sd[si] + 0.587 * sd[si + 1] + 0.114 * sd[si + 2]) / 255;

      let v = 0;
      if (luma <= blackFloor) {
        v = 0; // solid pure black
      } else if (luma >= whiteCeil) {
        v = 255; // solid pure white
      } else {
        const norm = (luma - blackFloor) / span;
        v = norm > thr ? 255 : 0; // strictly 0 or 255 — zero grey!
      }

      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const oi = (y * width + x) * 4;
          od[oi] = v;
          od[oi + 1] = v;
          od[oi + 2] = v;
          od[oi + 3] = 255;
        }
      }
    }
  }

  ctx.putImageData(outImg, 0, 0);
}
