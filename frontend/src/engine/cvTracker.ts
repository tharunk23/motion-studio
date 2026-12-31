export interface CvTrackerOptions {
  /** Strength 0..1 controlling underlay darkening, box/node count & edge scan density */
  intensity: number;
  /** Single accent colour (strictly <= 3 elements): red or orange */
  accent?: "red" | "orange";
  /** Deterministic seed so preview & MP4 export match frame-for-frame */
  seed?: number;
}

function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || 2027;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function generateDataLabel(rng: () => number): string {
  const kind = Math.floor(rng() * 6);
  switch (kind) {
    case 0:
      return (rng() * 999 - 250).toFixed(rng() < 0.5 ? 2 : 3);
    case 1:
      return `${Math.round(rng() * 1920)},${Math.round(rng() * 1080)}`;
    case 2:
      return `0.${String(Math.floor(rng() * 999999)).padStart(rng() < 0.5 ? 4 : 5, "0")}`;
    case 3:
      return `${rng() < 0.5 ? "f_" : "c_"}${String(Math.floor(rng() * 999)).padStart(3, "0")}.${rng() < 0.5 ? "png" : "jpeg"}`;
    case 4: {
      const tok = ["id", "obj", "frm", "vec", "trk", "roi"][Math.floor(rng() * 6)];
      return `${tok}:${String(Math.floor(rng() * 99)).padStart(2, "0")}`;
    }
    case 5:
    default:
      return `0x${Math.floor(rng() * 0xffff).toString(16).padStart(4, "0")}`;
  }
}

/**
 * Authentic machine-vision tracker frame overlay.
 * Honors all constraints:
 * - Main subject stays bright, sharp, and recognisable; surroundings darkened 70-85% & desaturated.
 * - Sparse 1px white scan points & fine contour pixels on real subject edges.
 * - Flat, 1px hairline white vector graphics (ZERO glow, drop shadow, rounded corners, gradients, or 3D).
 * - 15-40 imperfect square boxes (tiny 10px to 1/3 frame, duplicated/offset, background hits, open brackets).
 * - 20-60 small 2-3px nodes joined by straight crossing lines across the entire frame.
 * - 3-8 real square image crops (40-90px) pasted elsewhere with 1px white border + leader line back to origin.
 * - 1-2 faint large arcs/circles + long edge-to-edge alignment lines.
 * - 20-50 tiny 5-8px monospace data-only labels (some clipped by frame edge).
 * - Near-black / white palette + EXACTLY ONE accent colour (red or orange) on <= 3 elements ONLY.
 */
export function applyCvTrackerToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: CvTrackerOptions
): void {
  const intensity = Math.max(0, Math.min(1, opts.intensity));
  if (intensity <= 0.02 || width < 64 || height < 64) return;

  // Snapshot the clean untouched frame FIRST (for square crops & bright subject!)
  const origCanvas = document.createElement("canvas");
  origCanvas.width = width;
  origCanvas.height = height;
  const octx = origCanvas.getContext("2d");
  if (!octx) return;
  octx.drawImage(ctx.canvas, 0, 0);

  let srcData: Uint8ClampedArray;
  try {
    srcData = octx.getImageData(0, 0, width, height).data;
  } catch {
    return;
  }

  const rng = makeRng(Math.floor((opts.seed ?? 91) * 7919) + 31);
  const accentHex = opts.accent === "orange" ? "#ff6a1a" : "#ef3b2d";

  // 1. Analyze edge energy on a coarse grid to locate real subject shape & high-detail features
  const grid = Math.max(12, Math.round(Math.min(width, height) / 28));
  const cols = Math.max(4, Math.floor(width / grid));
  const rows = Math.max(4, Math.floor(height / grid));
  const energy = new Float32Array(cols * rows);
  const featureCells: Array<{ bx: number; by: number; e: number }> = [];
  let maxE = 0;

  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      let e = 0;
      const x0 = bx * grid;
      const y0 = by * grid;
      const step = Math.max(2, Math.floor(grid / 3));
      for (let py = y0; py < y0 + grid - step; py += step) {
        for (let px = x0; px < x0 + grid - step; px += step) {
          const i = (py * width + px) * 4;
          const ir = i + step * 4;
          const id = i + step * width * 4;
          const l = srcData[i] * 0.299 + srcData[i + 1] * 0.587 + srcData[i + 2] * 0.114;
          const lr = srcData[ir] * 0.299 + srcData[ir + 1] * 0.587 + srcData[ir + 2] * 0.114;
          const ld = srcData[id] * 0.299 + srcData[id + 1] * 0.587 + srcData[id + 2] * 0.114;
          e += Math.abs(l - lr) + Math.abs(l - ld);
        }
      }
      energy[by * cols + bx] = e;
      if (e > maxE) maxE = e;
    }
  }

  let cx = width * 0.5;
  let cy = height * 0.48;
  if (maxE > 1) {
    let wx = 0, wy = 0, wt = 0;
    const thr = maxE * 0.28;
    for (let by = 0; by < rows; by++) {
      for (let bx = 0; bx < cols; bx++) {
        const e = energy[by * cols + bx];
        if (e >= thr) {
          wx += (bx + 0.5) * grid * e;
          wy += (by + 0.5) * grid * e;
          wt += e;
          featureCells.push({ bx, by, e });
        }
      }
    }
    if (wt > 0) {
      cx = wx / wt;
      cy = wy / wt;
    }
  }
  featureCells.sort((a, b) => b.e - a.e);

  // 2. Underlay grade: darken & desaturate surroundings 70-85% toward near-black while keeping subject bright & crisp
  const subjR = Math.min(width, height) * 0.34;
  ctx.save();
  // Darkened desaturated base layer
  ctx.fillStyle = "#040507";
  ctx.fillRect(0, 0, width, height);
  ctx.filter = `grayscale(${(0.75 + 0.2 * intensity).toFixed(2)}) brightness(${(0.28 - 0.10 * intensity).toFixed(2)}) contrast(1.12)`;
  ctx.drawImage(origCanvas, 0, 0);
  ctx.filter = "none";

  // Softly restore bright, sharp original photograph over the main subject region only
  const subjMask = document.createElement("canvas");
  subjMask.width = width;
  subjMask.height = height;
  const smCtx = subjMask.getContext("2d");
  if (smCtx) {
    smCtx.drawImage(origCanvas, 0, 0);
    smCtx.globalCompositeOperation = "destination-in";
    const mg = smCtx.createRadialGradient(cx, cy, subjR * 0.18, cx, cy, subjR * 1.15);
    mg.addColorStop(0, "rgba(255,255,255,1)");
    mg.addColorStop(0.55, "rgba(255,255,255,0.88)");
    mg.addColorStop(1, "rgba(255,255,255,0)");
    smCtx.fillStyle = mg;
    smCtx.fillRect(0, 0, width, height);
    ctx.drawImage(subjMask, 0, 0);
  }
  ctx.restore();

  // 3. Sparse 1px white scan contour points along real high-contrast edges on the subject
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,0.72)";
  const scanStep = Math.max(4, Math.round(Math.min(width, height) / 110));
  let scanPoints = 0;
  const maxScanPoints = Math.round(220 + 380 * intensity);
  for (let y = Math.max(2, Math.floor(cy - subjR)); y < Math.min(height - 2, Math.ceil(cy + subjR)); y += scanStep) {
    for (let x = Math.max(2, Math.floor(cx - subjR)); x < Math.min(width - 2, Math.ceil(cx + subjR)); x += scanStep) {
      if (scanPoints >= maxScanPoints) break;
      const i = (y * width + x) * 4;
      const ir = i + 4;
      const id = i + width * 4;
      const g0 = srcData[i] * 0.3 + srcData[i + 1] * 0.59 + srcData[i + 2] * 0.11;
      const gr = srcData[ir] * 0.3 + srcData[ir + 1] * 0.59 + srcData[ir + 2] * 0.11;
      const gd = srcData[id] * 0.3 + srcData[id + 1] * 0.59 + srcData[id + 2] * 0.11;
      if (Math.abs(g0 - gr) + Math.abs(g0 - gd) > 36 && rng() < 0.35) {
        ctx.fillRect(x, y, 1, 1);
        scanPoints++;
      }
    }
  }
  ctx.restore();

  // Helper to align coordinates cleanly onto crisp 0.5 pixel centers for true 1px hairline vector lines!
  const pxLine = (v: number) => Math.floor(v) + 0.5;

  // 4. Faint large circles / arcs + long edge-to-edge alignment lines (hairline 1px)
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.28)";
  const arcCount = rng() < 0.55 ? 1 : 2;
  for (let a = 0; a < arcCount; a++) {
    const r = Math.min(width, height) * (0.28 + rng() * 0.36);
    const acx = cx + (rng() - 0.5) * width * 0.4;
    const acy = cy + (rng() - 0.5) * height * 0.4;
    const sAng = rng() * Math.PI * 2;
    const eAng = sAng + Math.PI * (0.55 + rng() * 1.15);
    ctx.beginPath();
    ctx.arc(acx, acy, r, sAng, eAng);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  const alignCount = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < alignCount; i++) {
    ctx.beginPath();
    if (i % 2 === 0) {
      const yy = pxLine(height * (0.12 + rng() * 0.76));
      ctx.moveTo(0, yy);
      ctx.lineTo(width, yy);
    } else {
      const xx = pxLine(width * (0.12 + rng() * 0.76));
      ctx.moveTo(xx, 0);
      ctx.lineTo(xx, height);
    }
    ctx.stroke();
  }
  ctx.restore();

  // 5. Generate 20..60 small node points + irregular straight-line crossing network
  const nodeCount = Math.round(20 + 38 * intensity);
  const nodes: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < nodeCount; i++) {
    if (featureCells.length && i < nodeCount * 0.65) {
      const fc = featureCells[Math.floor(rng() * Math.min(featureCells.length, 40))];
      nodes.push({
        x: Math.round((fc.bx + rng()) * grid),
        y: Math.round((fc.by + rng()) * grid),
      });
    } else {
      nodes.push({
        x: Math.round(rng() * width),
        y: Math.round(rng() * height),
      });
    }
  }

  // Strictly count accent uses so AT MOST 3 elements use red/orange!
  let accentUsed = 0;

  // Draw irregular crossing network lines
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.42)";
  const edgeCount = Math.round(nodeCount * 1.15);
  for (let i = 0; i < edgeCount; i++) {
    const a = nodes[Math.floor(rng() * nodes.length)];
    const b = nodes[Math.floor(rng() * nodes.length)];
    if (a === b) continue;
    const isAccentLine = accentUsed === 0 && i === Math.floor(edgeCount * 0.45);
    if (isAccentLine) {
      ctx.strokeStyle = accentHex;
      accentUsed++;
    } else {
      ctx.strokeStyle = "rgba(255,255,255,0.38)";
    }
    ctx.beginPath();
    ctx.moveTo(pxLine(a.x), pxLine(a.y));
    ctx.lineTo(pxLine(b.x), pxLine(b.y));
    ctx.stroke();
  }
  ctx.restore();

  // Draw 2-3px node points
  ctx.save();
  nodes.forEach((n, idx) => {
    const sz = rng() < 0.5 ? 2 : 3;
    const isAccentNode = accentUsed === 1 && idx === Math.floor(nodes.length * 0.25);
    if (isAccentNode) {
      ctx.fillStyle = accentHex;
      accentUsed++;
    } else {
      ctx.fillStyle = "#ffffff";
    }
    ctx.fillRect(Math.round(n.x - sz / 2), Math.round(n.y - sz / 2), sz, sz);
  });
  ctx.restore();

  // 6. 15..40 imperfect square detection boxes (10px to 1/3 frame, duplicates/offsets, open brackets, background hits)
  const boxCount = Math.round(16 + 22 * intensity);
  const boxes: Array<{ x: number; y: number; w: number; h: number }> = [];
  const maxBoxDim = Math.max(48, Math.round(Math.min(width, height) * 0.33));

  for (let i = 0; i < boxCount; i++) {
    let bx = 0, by = 0, bw = 20, bh = 20;
    if (i > 2 && boxes.length > 0 && rng() < 0.24) {
      // Duplicate an existing detection 2-3x with slight imperfect offset
      const base = boxes[Math.floor(rng() * boxes.length)];
      const off = Math.round((rng() - 0.5) * 26);
      bw = Math.max(10, Math.round(base.w * (0.85 + rng() * 0.32)));
      bh = Math.max(10, Math.round(base.h * (0.85 + rng() * 0.32)));
      bx = base.x + off;
      by = base.y + Math.round((rng() - 0.5) * 22);
    } else if (featureCells.length && rng() < 0.68) {
      const fc = featureCells[Math.floor(rng() * Math.min(featureCells.length, 32))];
      bw = Math.round(10 + Math.pow(rng(), 1.8) * (maxBoxDim - 10));
      bh = Math.round(10 + Math.pow(rng(), 1.8) * (maxBoxDim - 10));
      bx = Math.round((fc.bx + 0.5) * grid - bw * (0.3 + rng() * 0.4));
      by = Math.round((fc.by + 0.5) * grid - bh * (0.3 + rng() * 0.4));
    } else {
      // Deliberate empty-background false positive box
      bw = Math.round(12 + Math.pow(rng(), 2) * (maxBoxDim * 0.7));
      bh = Math.round(12 + Math.pow(rng(), 2) * (maxBoxDim * 0.7));
      bx = Math.round(rng() * (width - bw * 0.5));
      by = Math.round(rng() * (height - bh * 0.5));
    }
    boxes.push({ x: bx, y: by, w: bw, h: bh });
  }

  ctx.save();
  ctx.lineWidth = 1;
  boxes.forEach((b, idx) => {
    const x = pxLine(b.x);
    const y = pxLine(b.y);
    const w = Math.max(8, Math.round(b.w));
    const h = Math.max(8, Math.round(b.h));
    const isAccentBox = accentUsed < 3 && idx === Math.floor(boxes.length * 0.18) && w <= 68 && h <= 68;
    if (isAccentBox) {
      ctx.fillStyle = accentHex;
      ctx.globalAlpha = 0.28;
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = accentHex;
      accentUsed++;
    } else {
      ctx.strokeStyle = rng() < 0.75 ? "rgba(255,255,255,0.88)" : "rgba(255,255,255,0.52)";
    }
    if (rng() < 0.36 && !isAccentBox) {
      // Open corner brackets only (square corners, hairline 1px)
      const bl = Math.max(4, Math.min(18, Math.round(Math.min(w, h) * 0.25)));
      ctx.beginPath();
      ctx.moveTo(x, y + bl); ctx.lineTo(x, y); ctx.lineTo(x + bl, y);
      ctx.moveTo(x + w - bl, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + bl);
      ctx.moveTo(x + w, y + h - bl); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - bl, y + h);
      ctx.moveTo(x + bl, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - bl);
      ctx.stroke();
    } else {
      ctx.strokeRect(x, y, w, h);
    }
  });
  ctx.restore();

  // 7. Three to eight tiny square crops (40..90 px wide), pasted elsewhere with 1px white border + leader line back
  const cropCount = Math.min(8, Math.max(3, Math.round(3 + 4.5 * intensity)));
  const scaleFactor = Math.max(0.55, Math.min(1.0, width / 960));
  ctx.save();
  ctx.lineWidth = 1;
  for (let i = 0; i < cropCount; i++) {
    const cw = Math.max(32, Math.min(90, Math.round((40 + rng() * 50) * scaleFactor)));
    const sx = Math.max(0, Math.min(width - cw, Math.round(cx + (rng() - 0.5) * subjR * 1.4 - cw / 2)));
    const sy = Math.max(0, Math.min(height - cw, Math.round(cy + (rng() - 0.5) * subjR * 1.4 - cw / 2)));
    // Paste into darkened outer band for unmistakable raw CV tool look
    const side = i % 2 === 0 ? 0.04 + rng() * 0.14 : 0.78 + rng() * 0.14;
    const dx = Math.max(6, Math.min(width - cw - 6, Math.round(width * side)));
    const dy = Math.max(12, Math.min(height - cw - 12, Math.round(height * (0.08 + (i / cropCount) * 0.8))));

    // Hairline leader line back to crop origin
    ctx.strokeStyle = "rgba(255,255,255,0.6)";
    ctx.beginPath();
    ctx.moveTo(pxLine(sx + cw * 0.5), pxLine(sy + cw * 0.5));
    ctx.lineTo(pxLine(dx + cw * 0.5), pxLine(dy + cw * 0.5));
    ctx.stroke();

    // Exact untouched pixel crop
    ctx.drawImage(origCanvas, sx, sy, cw, cw, dx, dy, cw, cw);
    ctx.strokeStyle = "#ffffff";
    ctx.strokeRect(pxLine(dx), pxLine(dy), cw, cw);
  }
  ctx.restore();

  // 8. Twenty to fifty tiny monospace data-only labels (5-8px tall, a few clipped by frame edges)
  const labelCount = Math.round(20 + 28 * intensity);
  const fontPx = Math.max(5, Math.min(8, Math.round(5.5 + (width / 1280) * 2)));
  ctx.save();
  ctx.font = `${fontPx}px "JetBrains Mono", ui-monospace, monospace`;
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.textBaseline = "top";
  for (let i = 0; i < labelCount; i++) {
    const txt = generateDataLabel(rng);
    let lx = 0;
    let ly = 0;
    if (i < 4) {
      // Deliberately clip a few labels at frame edges like a raw machine screenshot
      lx = i % 2 === 0 ? -4 : width - 16;
      ly = Math.round(rng() * height);
    } else if (i < boxes.length + 4) {
      const b = boxes[i - 4];
      lx = Math.round(b.x + 1);
      ly = Math.round(b.y - fontPx - 2);
      if (ly < 0) ly = Math.round(b.y + 2);
    } else {
      const n = nodes[i % nodes.length];
      lx = Math.round(n.x + 4);
      ly = Math.round(n.y - 3);
    }
    ctx.fillText(txt, lx, ly);
  }
  ctx.restore();
}
