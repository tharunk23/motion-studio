export interface MagentaPhosphorOptions {
  /** Overdrive / gain intensity 0..1 (scales bloom halo 6..16px & white-pink highlight blowout) */
  intensity: number;
  /** Dot-matrix cell pitch in pixels (2..4 px) */
  dotPitch?: 2 | 3 | 4;
  /** Deterministic seed for scattered shadow stray hits */
  seed?: number;
}

/**
 * Single-channel hot fluorescent magenta-pink phosphor dot-matrix display:
 * - Absolute black background (0, 0, 0) — all original colour discarded, brightness alone mapped to ONE hue.
 * - Regular grid of round emitting cells (2..4px apart) with black gaps between dots in midtones.
 * - Faint horizontal scan structure (slightly darker row every 3 rows).
 * - Shadows crush completely to pure black with only sparse isolated stray dots surviving.
 * - Top ~15% highlights blow out to white-hot pink cores, spill a soft 6..16px magenta halo,
 *   and cast very slight vertical phosphor streaking.
 * - Subtle barrel curve & gentle corner darkening. Zero second hue, zero RGB split, zero bezel/text.
 */
export function applyMagentaPhosphorToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: MagentaPhosphorOptions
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
  const seedOffset = (opts.seed ?? 11) * 17.31;

  const pitch: 2 | 3 | 4 = opts.dotPitch === 2 || opts.dotPitch === 4 ? opts.dotPitch : 3;

  // Offscreen crisp round-dot matrix canvas
  const dotCvs = document.createElement("canvas");
  dotCvs.width = width;
  dotCvs.height = height;
  const dctx = dotCvs.getContext("2d");
  if (!dctx) return;

  // Offscreen hot highlight canvas (brightest ~15% for 6..16px magenta bloom + vertical smear)
  const hotCvs = document.createElement("canvas");
  hotCvs.width = width;
  hotCvs.height = height;
  const hctx = hotCvs.getContext("2d");
  if (!hctx) return;

  // Offscreen very slight vertical phosphor streaking canvas
  const streakCvs = document.createElement("canvas");
  streakCvs.width = width;
  streakCvs.height = height;
  const stctx = streakCvs.getContext("2d");
  if (!stctx) return;

  const halfW = width * 0.5;
  const halfH = height * 0.5;
  const barrelK = 0.036;
  const cols = Math.ceil(width / pitch);
  const rows = Math.ceil(height / pitch);

  // Hot blowout threshold (~top 15% of luminance range, pushed slightly harder as intensity rises)
  const hotStart = Math.max(0.68, 0.86 - 0.14 * intensity);
  const baseDotR = Math.max(0.7, pitch * 0.36);

  for (let gy = 0; gy < rows; gy++) {
    const sy = Math.min(height - 1, gy * pitch + (pitch >> 1));
    // Faint horizontal scan structure: slightly darker every 3rd row
    const scanGain = gy % 3 === 2 ? 0.78 : 1.0;

    for (let gx = 0; gx < cols; gx++) {
      const sx = Math.min(width - 1, gx * pitch + (pitch >> 1));
      const si = (sy * width + sx) * 4;

      const rawL = (0.299 * sd[si] + 0.587 * sd[si + 1] + 0.114 * sd[si + 2]) / 255;

      // Apply slight barrel distortion to emitting cell screen position
      let px = gx * pitch + pitch * 0.5;
      let py = gy * pitch + pitch * 0.5;
      const nx = (px - halfW) / halfW;
      const ny = (py - halfH) / halfH;
      const r2 = nx * nx + ny * ny;
      const warp = 1 + barrelK * r2;
      px = halfW + (px - halfW) * warp;
      py = halfH + (py - halfH) * warp;
      if (px < -pitch || px > width + pitch || py < -pitch || py > height + pitch) continue;

      // Gentle corner darkening toward absolute black
      const cornerFade = Math.max(0.16, 1 - Math.max(0, r2 - 0.42) * 0.5);

      // Push gain high for overdriven phosphor response
      const l = Math.max(0, Math.min(1, rawL * (0.86 + 0.38 * intensity) * scanGain * cornerFade));

      // Shadows crush completely to pure black — only sparse isolated stray dots survive!
      if (l < 0.21) {
        if (l < 0.11) continue;
        const hash = Math.sin(gx * 12.9898 + gy * 78.233 + seedOffset) * 43758.5453;
        const frac = hash - Math.floor(hash);
        if (frac > 0.085 * ((l - 0.11) / 0.10)) continue;
        const sr = Math.max(0.65, baseDotR * 0.78);
        dctx.fillStyle = `rgb(${Math.round(135 + l * 220)},0,${Math.round(86 + l * 140)})`;
        dctx.beginPath();
        dctx.arc(px, py, sr, 0, Math.PI * 2);
        dctx.fill();
        continue;
      }

      // Single hue strictly: hot fluorescent magenta-pink (R > B clearly, G stays minimal until white-hot core!)
      let r: number;
      let g: number;
      let b: number;
      let dotR = baseDotR;

      if (l < hotStart) {
        // Midtones: clearly dotted fluorescent magenta cells with black gaps
        const t = (l - 0.21) / Math.max(0.05, hotStart - 0.21);
        r = Math.round(92 + t * 163);
        g = Math.round(t * t * 28);
        b = Math.round(58 + t * 108);
        dotR = baseDotR * (0.88 + 0.22 * t);
      } else {
        // Top ~15% blown-out highlights: white-hot pink core + cells begin merging with glow
        const t = Math.min(1, (l - hotStart) / Math.max(0.04, 1 - hotStart));
        r = 255;
        g = Math.round(28 + t * 204);
        b = Math.round(166 + t * 79);
        dotR = baseDotR * (1.08 + 0.28 * t);

        // Add to bloom source (pure hot magenta-pink)
        hctx.fillStyle = `rgb(255,${Math.round(20 + t * 90)},${Math.round(162 + t * 35)})`;
        hctx.beginPath();
        hctx.arc(px, py, Math.max(1.2, dotR * 1.15), 0, Math.PI * 2);
        hctx.fill();

        // Very slight vertical phosphor smearing on the brightest cells only
        if (t > 0.42) {
          const streakLen = Math.round((4 + 10 * t) * intensity * (height / 540));
          if (streakLen >= 2) {
            const sg = stctx.createLinearGradient(px, py, px, py + streakLen);
            sg.addColorStop(0, `rgba(255,40,175,${(0.28 * t * intensity).toFixed(2)})`);
            sg.addColorStop(1, "rgba(255,40,175,0)");
            stctx.fillStyle = sg;
            stctx.fillRect(px - dotR * 0.55, py, Math.max(1, dotR * 1.1), streakLen);
          }
        }
      }

      dctx.fillStyle = `rgb(${r},${g},${b})`;
      dctx.beginPath();
      dctx.arc(px, py, dotR, 0, Math.PI * 2);
      dctx.fill();
    }
  }

  // Absolute black (0, 0, 0) canvas base — zero grey background!
  ctx.save();
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);

  // Soft magenta halo of 6..16px around blown-out highlights
  const wideBlur = Math.max(6, Math.min(16, Math.round(6 + 10 * intensity)));
  const tightBlur = Math.max(3, Math.round(wideBlur * 0.36));

  ctx.globalCompositeOperation = "lighter";
  ctx.filter = `blur(${wideBlur}px)`;
  ctx.globalAlpha = 0.72;
  ctx.drawImage(hotCvs, 0, 0);

  ctx.filter = `blur(${tightBlur}px)`;
  ctx.globalAlpha = 0.85;
  ctx.drawImage(hotCvs, 0, 0);

  // Very slight vertical phosphor smear
  ctx.filter = "blur(1px)";
  ctx.globalAlpha = 0.75;
  ctx.drawImage(streakCvs, 0, 0);

  // Crisp round emitting dot matrix on top
  ctx.filter = "none";
  ctx.globalAlpha = 1;
  ctx.drawImage(dotCvs, 0, 0);
  ctx.restore();
}
