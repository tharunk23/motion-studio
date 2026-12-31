export interface ThermalReceiptOptions {
  /** Blend intensity 0..1 (1 = full thermal till receipt) */
  intensity: number;
  /** Center-to-center pitch between uniform binary thermal dots (3..5 px) */
  dotPitch?: 3 | 4 | 5;
  /** Print mode: auto-detect cutout vs full-width rectangular block */
  subjectMode?: "auto" | "cutout" | "block";
  /** Deterministic seed for item codes, creases, torn edge & burn patches */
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
 * Generates a realistic close-up thermal till receipt filling the entire frame:
 * - Paper covers ~94-98% of frame area, running off the top edge with a rough torn edge at the bottom
 *   (no hands, no table, no tape, no props, no floating drop shadow).
 * - Strictly achromatic: pale neutral off-white thermal paper with gentle curl/crease shading & fine grain,
 *   and single dark grey-black uneven thermal ink (ZERO colour anywhere).
 * - Picture reproduced inline purely via uniform-size binary dots (Atkinson error diffusion) at 3-5px pitch —
 *   no greys and no smooth gradients anywhere inside the picture.
 * - Monospace dot-matrix receipt lines above, overlapping edges, and below the picture + 1D barcode near bottom.
 */
export function applyThermalReceiptToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: ThermalReceiptOptions
): void {
  const intensity = Math.max(0, Math.min(1, opts.intensity));
  if (intensity <= 0.02 || width < 64 || height < 64) return;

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
  const rng = makeRng(Math.floor((opts.seed ?? 42) * 7919) + 19);

  // Build output receipt canvas so we can blend cleanly by `intensity`
  const outCvs = document.createElement("canvas");
  outCvs.width = width;
  outCvs.height = height;
  const octx = outCvs.getContext("2d");
  if (!octx) return;

  // Flat, plain, out-of-focus pale surface behind any tiny sliver of left/right/torn-bottom paper edge
  octx.fillStyle = "#c8c8c6";
  octx.fillRect(0, 0, width, height);

  // Receipt paper geometry: fills edge-to-edge (>=90% of frame area), runs off top edge
  const edgeMarginL = Math.round(width * (0.012 + rng() * 0.016));
  const edgeMarginR = Math.round(width * (0.012 + rng() * 0.016));
  const paperLeft = edgeMarginL;
  const paperRight = width - edgeMarginR;
  const paperW = paperRight - paperLeft;
  const tornBaseY = height - Math.max(6, Math.round(height * (0.018 + rng() * 0.022)));

  // Build paper polygon path: runs off top edge (-2), slight wavy vertical sides, rough torn bottom edge
  const tracePaperPath = (c: CanvasRenderingContext2D) => {
    c.beginPath();
    c.moveTo(paperLeft, -2);
    // Top edge runs cleanly off the top of the frame
    c.lineTo(paperRight, -2);
    const sideSteps = 12;
    for (let i = 1; i <= sideSteps; i++) {
      const t = i / sideSteps;
      const sway = Math.sin(t * Math.PI * 1.4 + rng() * 0.2) * (width * 0.004);
      c.lineTo(paperRight + sway, t * tornBaseY);
    }
    // Rough torn bottom edge with small jagged tears
    const tearSegs = Math.max(36, Math.round(paperW / 12));
    for (let i = tearSegs; i >= 0; i--) {
      const t = i / tearSegs;
      const x = paperLeft + t * paperW;
      const spike =
        (rng() - 0.5) * Math.max(4, height * 0.012) +
        Math.sin(t * Math.PI * 3.5) * Math.max(2, height * 0.006);
      const nick = rng() > 0.92 ? -Math.max(4, height * 0.012) * rng() : 0;
      c.lineTo(x, Math.min(height + 1, tornBaseY + spike + nick));
    }
    // Left edge back to top
    for (let i = sideSteps; i >= 0; i--) {
      const t = i / sideSteps;
      const sway = Math.sin(t * Math.PI * 1.3 + 1.2) * (width * 0.004);
      c.lineTo(paperLeft + sway, t * tornBaseY);
    }
    c.closePath();
  };

  // 1. Draw textured pale off-white/grey thermal paper with curl volume, soft creases, and fine paper grain
  octx.save();
  tracePaperPath(octx);
  octx.clip();

  // Base neutral off-white thermal paper (zero colour)
  octx.fillStyle = "#ececeb";
  octx.fillRect(0, 0, width, height);

  // Subtle vertical + horizontal paper curl volume shading
  const curlH = octx.createLinearGradient(paperLeft, 0, paperRight, 0);
  curlH.addColorStop(0, "rgba(0,0,0,0.085)");
  curlH.addColorStop(0.11, "rgba(255,255,255,0.06)");
  curlH.addColorStop(0.52, "rgba(255,255,255,0.02)");
  curlH.addColorStop(0.84, "rgba(0,0,0,0.045)");
  curlH.addColorStop(1, "rgba(0,0,0,0.11)");
  octx.fillStyle = curlH;
  octx.fillRect(0, 0, width, height);

  const curlV = octx.createLinearGradient(0, 0, 0, height);
  curlV.addColorStop(0, "rgba(0,0,0,0.05)");
  curlV.addColorStop(0.32, "rgba(255,255,255,0.05)");
  curlV.addColorStop(0.68, "rgba(0,0,0,0.035)");
  curlV.addColorStop(1, "rgba(0,0,0,0.075)");
  octx.fillStyle = curlV;
  octx.fillRect(0, 0, width, height);

  // 1-2 soft crease shadows across the surface where the paper buckles
  const creaseCount = rng() > 0.35 ? 2 : 1;
  for (let ci = 0; ci < creaseCount; ci++) {
    const cy = height * (ci === 0 ? 0.24 + rng() * 0.22 : 0.60 + rng() * 0.22);
    const tilt = (rng() - 0.5) * height * 0.06;
    const ch = Math.max(12, Math.round(height * 0.045));
    octx.save();
    octx.translate(width * 0.5, cy);
    octx.rotate(Math.atan2(tilt, width));
    const cg = octx.createLinearGradient(0, -ch, 0, ch);
    cg.addColorStop(0, "rgba(0,0,0,0)");
    cg.addColorStop(0.45, "rgba(0,0,0,0.065)");
    cg.addColorStop(0.52, "rgba(255,255,255,0.16)");
    cg.addColorStop(1, "rgba(0,0,0,0)");
    octx.fillStyle = cg;
    octx.fillRect(-width * 0.7, -ch, width * 1.4, ch * 2);
    octx.restore();
  }

  // Fine monochrome paper grain
  const paperImg = octx.getImageData(0, 0, width, height);
  const pd = paperImg.data;
  for (let i = 0; i < pd.length; i += 4) {
    const g = Math.round((rng() - 0.5) * 9);
    const v = Math.max(0, Math.min(255, pd[i] + g));
    pd[i] = v;
    pd[i + 1] = v;
    pd[i + 2] = v;
  }
  octx.putImageData(paperImg, 0, 0);
  octx.restore();

  // Very subtle crisp edge line for the torn white paper fibre lip
  octx.save();
  tracePaperPath(octx);
  octx.strokeStyle = "rgba(248,248,246,0.9)";
  octx.lineWidth = 1;
  octx.stroke();
  octx.restore();

  // 2. Render all printed ink (dots + monospace text + barcode) onto a dedicated monochrome ink canvas
  const inkCvs = document.createElement("canvas");
  inkCvs.width = width;
  inkCvs.height = height;
  const ictx = inkCvs.getContext("2d");
  if (!ictx) return;

  const inkColor = "#242424"; // single faded dark grey-black thermal ink
  ictx.fillStyle = inkColor;
  ictx.strokeStyle = inkColor;

  const padX = paperLeft + Math.max(10, Math.round(paperW * 0.065));
  const printW = Math.max(40, paperRight - Math.max(10, Math.round(paperW * 0.065)) - padX);

  // Typography sizing tuned to crisp narrow dot-matrix monospace look
  const baseFontPx = Math.max(8, Math.min(18, Math.round(width * 0.029)));
  const headerFontPx = Math.round(baseFontPx * 1.48);
  const lineH = Math.round(baseFontPx * 1.38);
  const fontMono = `"Courier New", "Lucida Console", Consolas, monospace`;

  const drawRowLR = (y: number, leftTxt: string, rightTxt: string, fontPx = baseFontPx, alpha = 0.92) => {
    ictx.save();
    ictx.globalAlpha = alpha;
    ictx.font = `700 ${fontPx}px ${fontMono}`;
    ictx.fillStyle = inkColor;
    ictx.textBaseline = "top";
    ictx.textAlign = "left";
    ictx.fillText(leftTxt, padX, y);
    if (rightTxt) {
      ictx.textAlign = "right";
      ictx.fillText(rightTxt, padX + printW, y);
    }
    ictx.restore();
  };

  const drawRowCenter = (y: number, txt: string, fontPx = baseFontPx, alpha = 0.92, scaleX = 0.9) => {
    ictx.save();
    ictx.globalAlpha = alpha;
    ictx.font = `700 ${fontPx}px ${fontMono}`;
    ictx.fillStyle = inkColor;
    ictx.textBaseline = "top";
    ictx.textAlign = "center";
    ictx.translate(padX + printW * 0.5, y);
    ictx.scale(scaleX, 1);
    ictx.fillText(txt, 0, 0);
    ictx.restore();
  };

  const dotsSep = ".".repeat(Math.max(14, Math.floor(printW / (baseFontPx * 0.62))));
  const starSep = "*".repeat(Math.max(14, Math.floor(printW / (baseFontPx * 0.62))));

  const shopNames = ["DEPOT 08 / TILL 2", "MARKET NO. 041", "STATION MART #12", "ARCADE SUPPLY 06"];
  const shopName = shopNames[Math.floor(rng() * shopNames.length)];
  const trnNum = String(100000 + Math.floor(rng() * 899999));

  // Header section (above inline picture)
  let cursorY = Math.round(height * 0.032);
  drawRowCenter(cursorY, shopName, headerFontPx, 0.95, 0.86);
  cursorY += Math.round(headerFontPx * 1.28);
  drawRowCenter(cursorY, dotsSep, baseFontPx, 0.82, 0.96);
  cursorY += lineH;
  drawRowLR(cursorY, "2026-12-31  11:47", `TRN:${trnNum}`, baseFontPx, 0.88);
  cursorY += lineH;

  // Reserve vertical space for bottom receipt lines + barcode
  const footerLinesCount = 10;
  const barcodeH = Math.max(24, Math.round(height * 0.078));
  const footerReserve = footerLinesCount * lineH + barcodeH + Math.round(height * 0.068);
  const picTop = cursorY + Math.round(lineH * 0.45);
  const picBottom = Math.max(picTop + 48, tornBaseY - footerReserve);
  const picMaxH = picBottom - picTop;

  // Compute inline picture box preserving exact subject aspect ratio/orientation (never cropped/rotated!)
  const srcAspect = width / height;
  let drawW = printW;
  let drawH = drawW / srcAspect;
  if (drawH > picMaxH) {
    drawH = picMaxH;
    drawW = drawH * srcAspect;
  }
  const picX = Math.round(padX + (printW - drawW) * 0.5);
  const picY = Math.round(picTop + (picMaxH - drawH) * 0.5);

  // 3. Detect separable subject mask when mode is "auto" or "cutout"
  const pitch: 3 | 4 | 5 = opts.dotPitch === 3 || opts.dotPitch === 5 ? opts.dotPitch : 4;
  const cols = Math.max(12, Math.floor(drawW / pitch));
  const rows = Math.max(12, Math.floor(drawH / pitch));

  // Sample border RGB & alpha transparency of source image
  let br = 0, bg = 0, bb = 0, bc = 0, transCount = 0;
  const bStep = Math.max(4, Math.round(Math.min(width, height) / 36));
  for (let x = 0; x < width; x += bStep) {
    for (const y of [2, Math.min(height - 3, Math.round(height * 0.04))]) {
      const i = (y * width + x) * 4;
      if (sd[i + 3] < 200) transCount++;
      br += sd[i]; bg += sd[i + 1]; bb += sd[i + 2]; bc++;
    }
  }
  for (let y = 0; y < height; y += bStep) {
    for (const x of [2, width - 3]) {
      const i = (y * width + x) * 4;
      if (sd[i + 3] < 200) transCount++;
      br += sd[i]; bg += sd[i + 1]; bb += sd[i + 2]; bc++;
    }
  }
  br /= Math.max(1, bc);
  bg /= Math.max(1, bc);
  bb /= Math.max(1, bc);
  const hasTransparentBg = transCount > bc * 0.14;

  // Build normalized luminance & subject score on dot grid
  const lumaGrid = new Float32Array(cols * rows);
  const subjGrid = new Float32Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) {
    const sy = Math.min(height - 1, Math.floor(((gy + 0.5) / rows) * height));
    const ny = (gy + 0.5) / rows;
    for (let gx = 0; gx < cols; gx++) {
      const sx = Math.min(width - 1, Math.floor(((gx + 0.5) / cols) * width));
      const nx = (gx + 0.5) / cols;
      const idx = (sy * width + sx) * 4;
      const a = sd[idx + 3] / 255;
      const lum = (0.299 * sd[idx] + 0.587 * sd[idx + 1] + 0.114 * sd[idx + 2]) / 255;
      // Enhance midtone punch slightly so thermal binary dots stay legible
      const boosted = Math.max(0, Math.min(1, (lum - 0.5) * 1.18 + 0.5));
      lumaGrid[gy * cols + gx] = hasTransparentBg && a < 0.4 ? 1.0 : boosted;

      if (hasTransparentBg) {
        subjGrid[gy * cols + gx] = a > 0.45 ? 1.0 : 0.0;
      } else {
        const dr = sd[idx] - br;
        const dg = sd[idx + 1] - bg;
        const db = sd[idx + 2] - bb;
        const cDist = Math.sqrt(dr * dr + dg * dg + db * db) / 441.67;
        const sxR = Math.min(width - 1, sx + Math.max(2, pitch));
        const syD = Math.min(height - 1, sy + Math.max(2, pitch));
        const iR = (sy * width + sxR) * 4;
        const iD = (syD * width + sx) * 4;
        const lR = (0.299 * sd[iR] + 0.587 * sd[iR + 1] + 0.114 * sd[iR + 2]) / 255;
        const lD = (0.299 * sd[iD] + 0.587 * sd[iD + 1] + 0.114 * sd[iD + 2]) / 255;
        const edge = Math.abs(lum - lR) + Math.abs(lum - lD);
        const prior = Math.exp(-(((nx - 0.5) ** 2) / 0.18 + ((ny - 0.52) ** 2) / 0.25));
        subjGrid[gy * cols + gx] = (cDist * 0.68 + edge * 0.62) * (0.4 + 0.78 * prior);
      }
    }
  }

  // Decide cutout vs full-width rectangular block
  let useCutout = false;
  const mode = opts.subjectMode || "auto";
  const maskGrid = new Uint8Array(cols * rows);
  if (mode !== "block") {
    const sm = new Float32Array(cols * rows);
    let maxS = 0;
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        let sum = 0, cnt = 0;
        for (let oy = -1; oy <= 1; oy++) {
          const y2 = gy + oy;
          if (y2 < 0 || y2 >= rows) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const x2 = gx + ox;
            if (x2 < 0 || x2 >= cols) continue;
            sum += subjGrid[y2 * cols + x2];
            cnt++;
          }
        }
        const v = sum / cnt;
        sm[gy * cols + gx] = v;
        if (v > maxS) maxS = v;
      }
    }
    const thr = hasTransparentBg ? 0.4 : Math.max(0.16, maxS * 0.30);
    let hits = 0;
    for (let k = 0; k < sm.length; k++) {
      if (sm[k] >= thr) {
        maskGrid[k] = 1;
        hits++;
      }
    }
    const frac = hits / sm.length;
    if (mode === "cutout" || hasTransparentBg || (frac > 0.11 && frac < 0.62)) {
      useCutout = hits > 20;
    }
  }

  // 4. Atkinson binary error diffusion -> uniform single-size dots (pitch 3..5 px), ZERO grey values!
  const buf = new Float32Array(lumaGrid);
  const dotR = Math.max(1.0, pitch * 0.42);
  ictx.fillStyle = inkColor;

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const k = gy * cols + gx;
      if (useCutout && maskGrid[k] === 0) continue; // blank thermal paper around cutout silhouette

      const oldVal = buf[k];
      const isBlack = oldVal < 0.5 ? 1 : 0;
      const quantVal = isBlack ? 0 : 1;
      const err = (oldVal - quantVal) / 8; // Atkinson diffuses 6/8 of error for crisp dot contrast

      if (gx + 1 < cols) buf[k + 1] += err;
      if (gx + 2 < cols) buf[k + 2] += err;
      if (gy + 1 < rows) {
        if (gx > 0) buf[k + cols - 1] += err;
        buf[k + cols] += err;
        if (gx + 1 < cols) buf[k + cols + 1] += err;
      }
      if (gy + 2 < rows) buf[k + cols * 2] += err;

      if (isBlack) {
        const dx = picX + gx * pitch + pitch * 0.5;
        const dy = picY + gy * pitch + pitch * 0.5;
        ictx.beginPath();
        ictx.arc(dx, dy, dotR, 0, Math.PI * 2);
        ictx.fill();
      }
    }
  }

  // Subtle inline monospace lines brushing / overlapping top and bottom edges of the printed picture
  drawRowLR(picY - Math.round(baseFontPx * 0.42), `IMG/DOT ${cols}X${rows}`, `P:${pitch}PX`, Math.max(7, baseFontPx - 1), 0.72);
  if (useCutout) {
    // Side/margin tokens wrapping beside cutout silhouette
    drawRowLR(picY + Math.round(drawH * 0.28), "001", "A*", Math.max(7, baseFontPx - 2), 0.6);
    drawRowLR(picY + Math.round(drawH * 0.62), "REF", "OK", Math.max(7, baseFontPx - 2), 0.58);
  }
  drawRowLR(picY + drawH - Math.round(baseFontPx * 0.58), "LINE FEED", "01", Math.max(7, baseFontPx - 1), 0.7);

  // 5. Receipt body below the picture: 4-5 items, subtotal, tax, total, payment, asterisks, closing, 1D barcode
  let fy = picBottom + Math.round(lineH * 0.45);
  const itemPool = [
    "ITEM 4082 A",
    "SKU 1190 B",
    "PART 0724",
    "UNIT 8831",
    "MISC 2045",
    "REF 5510",
  ];
  const itemCount = 4 + (rng() > 0.45 ? 1 : 0);
  let subtotal = 0;
  for (let i = 0; i < itemCount; i++) {
    const price = 1.5 + Math.floor(rng() * 1900) / 100;
    subtotal += price;
    drawRowLR(fy, itemPool[i % itemPool.length], price.toFixed(2), baseFontPx, 0.9);
    fy += lineH;
  }
  drawRowCenter(fy, dotsSep, baseFontPx, 0.8, 0.96);
  fy += lineH;
  const tax = subtotal * 0.0825;
  const total = subtotal + tax;
  drawRowLR(fy, "SUBTOTAL", subtotal.toFixed(2), baseFontPx, 0.88);
  fy += lineH;
  drawRowLR(fy, "TAX 8.25%", tax.toFixed(2), baseFontPx, 0.88);
  fy += lineH;
  drawRowLR(fy, "TOTAL", total.toFixed(2), Math.round(baseFontPx * 1.15), 0.96);
  fy += Math.round(lineH * 1.15);
  drawRowLR(fy, rng() > 0.35 ? "CARD **** 4912" : "CASH TENDERED", total.toFixed(2), baseFontPx, 0.88);
  fy += lineH;
  drawRowCenter(fy, starSep, baseFontPx, 0.82, 0.96);
  fy += lineH;
  drawRowCenter(fy, `TXN ${trnNum}  CLOSED`, baseFontPx, 0.82, 0.92);
  fy += Math.round(lineH * 1.12);

  // 1D Barcode near the bottom (never a QR code!)
  const maxBarH = Math.max(16, Math.min(barcodeH, tornBaseY - fy - baseFontPx - 10));
  if (maxBarH >= 14) {
    const barLeft = padX + Math.round(printW * 0.12);
    const barW = Math.round(printW * 0.76);
    let bx = barLeft;
    ictx.fillStyle = inkColor;
    while (bx < barLeft + barW) {
      const bw = Math.max(1, Math.floor((1 + rng() * 3) * (width / 540)));
      const gap = Math.max(1, Math.floor((1 + rng() * 2.5) * (width / 540)));
      if (bx + bw <= barLeft + barW) {
        ictx.fillRect(bx, fy, bw, maxBarH);
      }
      bx += bw + gap;
    }
    const barDigits = `${trnNum} 04${Math.floor(10 + rng() * 89)} ${Math.floor(1000 + rng() * 8999)}`;
    drawRowCenter(fy + maxBarH + 2, barDigits, Math.max(7, baseFontPx - 2), 0.82, 0.95);
  }

  // 6. Uneven thermal burn fade: a few lighter patches where the print head burned weaker
  ictx.save();
  ictx.globalCompositeOperation = "destination-out";
  for (let p = 0; p < 4; p++) {
    const px = paperLeft + rng() * paperW;
    const py = rng() * height;
    const pr = Math.max(36, width * (0.14 + rng() * 0.22));
    const fg = ictx.createRadialGradient(px, py, pr * 0.08, px, py, pr);
    fg.addColorStop(0, `rgba(0,0,0,${(0.16 + rng() * 0.20).toFixed(2)})`);
    fg.addColorStop(1, "rgba(0,0,0,0)");
    ictx.fillStyle = fg;
    ictx.beginPath();
    ictx.arc(px, py, pr, 0, Math.PI * 2);
    ictx.fill();
  }
  ictx.restore();

  // Clip ink cleanly inside the physical receipt paper silhouette and multiply onto textured paper
  octx.save();
  tracePaperPath(octx);
  octx.clip();
  octx.globalCompositeOperation = "multiply";
  octx.drawImage(inkCvs, 0, 0);
  octx.restore();

  // Final blend onto main canvas by `intensity` (at 100%, receipt fills entire frame!)
  ctx.save();
  ctx.globalAlpha = intensity;
  ctx.drawImage(outCvs, 0, 0);
  ctx.restore();
}
