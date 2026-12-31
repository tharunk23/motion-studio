import React, { useEffect, useRef } from "react";
import { evaluateLayerAtTime } from "../engine/evaluator";
import type { Layer, Palette, TemplateDef } from "../types/scene";

interface Props {
  template: TemplateDef;
  palette: Palette;
  active?: boolean;
  hovered?: boolean;
}

function resolveColor(val: string | undefined | null, palette: Palette): string {
  if (!val || val === "none") return "transparent";
  if (val === "$ACCENT") return palette.accent;
  if (val === "$INK") return palette.ink;
  if (val === "$MUTED") return palette.muted;
  return val;
}

function drawThumbFrame(ctx: CanvasRenderingContext2D, W: number, H: number, tpl: TemplateDef, palette: Palette, tNorm: number) {
  // Special stylized miniature for Legacy Movie Poster premium template
  if (tpl.posterConfig) {
    const pc = tpl.posterConfig;
    ctx.fillStyle = pc.colors.bg;
    ctx.fillRect(0, 0, W, H);
    // Subtle dark glow behind center portrait
    const g = ctx.createRadialGradient(W * 0.5, H * 0.42, 4, W * 0.5, H * 0.42, H * 0.5);
    g.addColorStop(0, "rgba(255,255,255,0.22)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // Silhouette portrait
    ctx.fillStyle = "#d4d4d8";
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(W * 0.49, H * 0.34, H * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(W * 0.34, H * 0.72);
    ctx.quadraticCurveTo(W * 0.49, H * 0.46, W * 0.64, H * 0.72);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    // 3 accent duotone framed rectangles
    const rects: Array<[number, number, number, number]> = [
      [0.06, 0.49, 0.22, 0.23],
      [0.71, 0.13, 0.23, 0.23],
      [0.70, 0.50, 0.24, 0.23],
    ];
    rects.forEach(([x, y, w, h], idx) => {
      const slide = Math.max(0, 1 - Math.min(1, tNorm * 1.4 - idx * 0.15));
      const dx = (idx === 0 ? -1 : 1) * slide * W * 0.22;
      ctx.fillStyle = pc.colors.accent;
      ctx.strokeStyle = pc.colors.textAndBorder;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(x * W + dx, y * H, w * W, h * H, 2);
      ctx.fill();
      ctx.stroke();
    });
    // Heading bar
    ctx.fillStyle = pc.colors.textAndBorder;
    ctx.font = `900 ${Math.round(H * 0.19)}px "Anton", Impact, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((pc.text.heading || "POSTER").slice(0, 10).toUpperCase(), W * 0.5, H * 0.85);
    return;
  }

  // Stylized miniature for News Explainer Thumbnail premium template
  if (tpl.newsConfig) {
    const nc = tpl.newsConfig;
    ctx.fillStyle = nc.colors.paper;
    ctx.fillRect(0, 0, W, H);
    // Halftone dots hint
    ctx.fillStyle = nc.colors.ink;
    ctx.globalAlpha = 0.22;
    for (let y = 5; y < H; y += 8) {
      for (let x = 5; x < W; x += 8) {
        ctx.fillRect(x, y, 1.3, 1.3);
      }
    }
    ctx.globalAlpha = 1;
    // Torn corner accent
    ctx.fillStyle = nc.colors.accent;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W * 0.16, 0); ctx.lineTo(0, H * 0.26); ctx.closePath(); ctx.fill();
    // Secondary tinted silhouette
    ctx.fillStyle = nc.colors.accent;
    ctx.beginPath(); ctx.arc(W * 0.14, H * 0.48, H * 0.12, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(W * 0.06, H * 0.60, W * 0.16, H * 0.40);
    // Main cutout with accent outline
    ctx.fillStyle = nc.colors.accent;
    ctx.beginPath(); ctx.arc(W * 0.36, H * 0.36, H * 0.18, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(W * 0.19, H * 0.53, W * 0.34, H * 0.47);
    ctx.fillStyle = nc.colors.ink;
    ctx.beginPath(); ctx.arc(W * 0.36, H * 0.36, H * 0.145, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(W * 0.22, H * 0.54, W * 0.28, H * 0.46);
    // Stacked marker bars for heading
    [0.36, 0.54, 0.72].forEach((yy, idx) => {
      const wipe = Math.min(1, Math.max(0.2, tNorm * 1.6 - idx * 0.2));
      ctx.fillStyle = nc.colors.accent;
      ctx.fillRect(W * 0.58, yy * H, W * 0.34 * wipe, H * 0.13);
      ctx.fillStyle = nc.colors.ink;
      ctx.fillRect(W * 0.60, yy * H + 3, W * 0.28 * wipe, H * 0.05);
    });
    return;
  }

  // Stylized miniature for Cinema Key-Art Poster premium template
  if (tpl.cinemaConfig) {
    const cc = tpl.cinemaConfig;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#7a7974");
    g.addColorStop(0.68, "#2b2b2d");
    g.addColorStop(1, cc.colors.base);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // Horizontal distressed accent banner
    const wipe = Math.min(1, Math.max(0.25, tNorm * 1.4));
    ctx.fillStyle = cc.colors.banner;
    ctx.fillRect(0, H * 0.21, W * 0.90 * wipe, H * 0.36);
    // Stacked condensed title on left
    ctx.fillStyle = cc.colors.text;
    ctx.font = `900 ${Math.round(H * 0.17)}px "Bebas Neue", "Anton", sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const lines = (cc.text.heading || "SILENT\nLETTERS").split("\n");
    lines.slice(0, 2).forEach((ln, idx) => ctx.fillText(ln.slice(0, 9).toUpperCase(), W * 0.08, H * (0.32 + idx * 0.15)));
    // Overlapping silhouettes on right
    ctx.fillStyle = "#5f4c3d";
    ctx.beginPath(); ctx.arc(W * 0.61, H * 0.32, H * 0.10, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(W * 0.50, H * 0.42, W * 0.22, H * 0.58);
    ctx.fillStyle = "#1e2022";
    ctx.beginPath(); ctx.arc(W * 0.82, H * 0.29, H * 0.115, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(W * 0.68, H * 0.40, W * 0.28, H * 0.60);
    return;
  }

  // Stylized miniature for Scarlet Letterbox premium template
  if (tpl.scarletConfig) {
    const sc = tpl.scarletConfig;
    ctx.fillStyle = sc.colors.bg;
    ctx.fillRect(0, 0, W, H);
    const rg = ctx.createRadialGradient(W * 0.5, H * 0.36, 2, W * 0.5, H * 0.42, W * 0.65);
    rg.addColorStop(0, sc.colors.main);
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.save(); ctx.globalAlpha = Math.min(0.45, (sc.background.glowOpacity / 100) * 1.6); ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H); ctx.restore();
    // Main heading behind silhouette
    const sx = tNorm > 0.8 ? -((tNorm - 0.8) / 0.2) * W * 0.5 : 0;
    ctx.save(); ctx.translate(sx, 0);
    ctx.fillStyle = sc.colors.sub;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = `400 ${Math.round(H * 0.09)}px "Montserrat", sans-serif`;
    ctx.fillText((sc.subHeading.text || "HEARING IT").slice(0, 14), W * 0.5, H * 0.24);
    ctx.fillStyle = sc.colors.main;
    ctx.font = `900 ${Math.round(H * 0.24)}px "Bebas Neue", "Anton", sans-serif`;
    ctx.fillText((sc.mainHeading.text || "EVERYWHERE").slice(0, 12), W * 0.5, H * 0.39);
    // Cutout silhouette overlapping heading
    ctx.fillStyle = "#1c1c1e";
    ctx.beginPath(); ctx.arc(W * 0.5, H * 0.53, H * 0.14, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(W * 0.32, H); ctx.quadraticCurveTo(W * 0.5, H * 0.55, W * 0.68, H); ctx.closePath(); ctx.fill();
    ctx.restore();
    // Equal top & bottom letterbox mask bars
    if (sc.mask.on) {
      const barFrac = tNorm > 0.8 ? (1 - (tNorm - 0.8) / 0.2) : 1;
      const bh = H * (sc.mask.heightPct / 100) * barFrac;
      ctx.fillStyle = sc.colors.bg;
      ctx.fillRect(0, 0, W, bh);
      ctx.fillRect(0, H - bh, W, bh);
    }
    return;
  }

  // Stylized miniature for Prism Columns premium template
  if (tpl.prismConfig) {
    const pc = tpl.prismConfig;
    const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
    g.addColorStop(0, "#190306");
    g.addColorStop(1, pc.colors.main);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // Faint diagonal lines
    ctx.save(); ctx.strokeStyle = "rgba(255,255,255,0.22)"; ctx.lineWidth = 0.8;
    for (let i = -1; i <= 5; i++) {
      ctx.beginPath(); ctx.moveTo(i * W * 0.24, 0); ctx.lineTo(i * W * 0.24 - H * 0.6, H); ctx.stroke();
    }
    ctx.restore();
    // 3 vertical rectangles sliding down
    pc.rects.items.forEach((rc, idx) => {
      const slide = Math.max(0, 1 - Math.min(1, tNorm * 1.9 - idx * 0.14));
      ctx.save();
      ctx.globalAlpha = (rc.opacity / 100) * 0.9;
      ctx.fillStyle = rc.shade === "darker" ? "#0d0204" : rc.shade === "lighter" ? "#ffffff" : pc.colors.main;
      ctx.fillRect((rc.x - rc.w / 2) * W, -slide * H * 0.5, rc.w * W, rc.h * H * 0.9);
      ctx.restore();
    });
    // m_img placeholder + reflection hint
    ctx.fillStyle = "rgba(255,255,255,0.14)";
    ctx.strokeStyle = "rgba(255,255,255,0.58)";
    ctx.lineWidth = 1;
    ctx.strokeRect(W * 0.24, H * 0.46, W * 0.52, H * 0.30);
    ctx.fillRect(W * 0.24, H * 0.46, W * 0.52, H * 0.30);
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(W * 0.24, H * 0.78, W * 0.52, H * 0.14);
    ctx.fillStyle = pc.colors.second;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = `900 ${Math.round(H * 0.22)}px "Bebas Neue", "Anton", sans-serif`;
    ctx.fillText((pc.heading.text || "RED CAR").replace(/\n/g, " ").slice(0, 10), W * 0.5, H * 0.26);
    return;
  }

  // Stylized miniature for News Report Collection presets
  if (tpl.newsReportConfig) {
    const nr = tpl.newsReportConfig;
    ctx.fillStyle = nr.colors.paper;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = nr.colors.ink;
    ctx.globalAlpha = 0.2;
    for (let y = 5; y < H; y += 8) for (let x = 5; x < W; x += 8) ctx.fillRect(x, y, 1.3, 1.3);
    ctx.globalAlpha = 1;
    // Torn accent corner
    ctx.fillStyle = nr.colors.accent;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W * 0.16, 0); ctx.lineTo(0, H * 0.24); ctx.closePath(); ctx.fill();
    // Placeholder s_img & m_img boxes
    ctx.fillStyle = "rgba(255,255,255,0.65)";
    ctx.strokeStyle = nr.colors.accent;
    ctx.lineWidth = 1.6;
    ctx.fillRect(W * 0.08, H * 0.42, W * 0.14, H * 0.34);
    ctx.strokeRect(W * 0.08, H * 0.42, W * 0.14, H * 0.34);
    ctx.fillRect(W * 0.18, H * 0.30, W * 0.28, H * 0.64);
    ctx.strokeRect(W * 0.18, H * 0.30, W * 0.28, H * 0.64);
    // Swept marker heading bars
    [0.32, 0.48, 0.64].forEach((yy, idx) => {
      const wFrac = Math.max(0.25, Math.min(1, tNorm * 1.5 - idx * 0.16));
      ctx.fillStyle = nr.colors.accent;
      ctx.fillRect(W * 0.54, yy * H, W * 0.36 * wFrac, H * 0.11);
      ctx.fillStyle = nr.colors.ink;
      ctx.fillRect(W * 0.56, yy * H + 3, W * 0.28 * wFrac, H * 0.045);
    });
    // Tiny hand-drawn circle hint
    ctx.strokeStyle = nr.colors.ink; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.ellipse(W * 0.72, H * 0.37, W * 0.1, H * 0.075, -0.1, 0, Math.PI * 2); ctx.stroke();
    return;
  }

  // Universal miniature preview for any JSON-driven Minimalist Kit preset
  if (tpl.monoKitConfig) {
    const mk = tpl.monoKitConfig;
    const vg = ctx.createRadialGradient(W * 0.5, H * 0.5, W * 0.08, W * 0.5, H * 0.5, W * 0.72);
    vg.addColorStop(0, mk.colors.bg);
    vg.addColorStop(1, mk.colors.grid);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    if (mk.background.gridOn) {
      ctx.save();
      ctx.strokeStyle = mk.colors.grid;
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 0.8;
      ctx.setLineDash([3, 3]);
      const gx = W * 0.25, gy = H * 0.24, gw = W * 0.50, gh = H * 0.52;
      for (let i = 0; i <= 3; i++) {
        ctx.beginPath(); ctx.moveTo(gx + (gw * i) / 3, gy); ctx.lineTo(gx + (gw * i) / 3, gy + gh); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(gx, gy + (gh * i) / 3); ctx.lineTo(gx + gw, gy + (gh * i) / 3); ctx.stroke();
      }
      ctx.restore();
    }
    const ex = mk.timing.exit;
    const spinP = ex.on && ex.mode === "rotateFade" && tNorm > 0.82 ? (tNorm - 0.82) / 0.18 : 0;
    const fadeP = ex.on && tNorm > 0.85 ? (tNorm - 0.85) / 0.15 : 0;
    ctx.save();
    ctx.globalAlpha = Math.max(0.18, 1 - fadeP * 0.8);
    if (spinP > 0) {
      ctx.translate(W * 0.5, H * 0.5);
      ctx.rotate((spinP * (ex.rotateDeg || 90) * Math.PI) / 180);
      ctx.translate(-W * 0.5, -H * 0.5);
    }
    const hasPathStops = mk.elements.some((e) => e.kind === "path" || e.kind === "dot");
    if (hasPathStops) {
      const pathEl = mk.elements.find((e) => e.kind === "path" && e.path);
      const pts = pathEl?.path?.points || [[0.16, 0.32], [0.38, 0.68], [0.62, 0.32], [0.84, 0.68]];
      ctx.strokeStyle = mk.colors.text;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      pts.forEach(([px, py], i) => { if (i === 0) ctx.moveTo(px * W, py * H); else ctx.lineTo(px * W, py * H); });
      ctx.stroke();
      pts.forEach(([px, py], i) => {
        if (tNorm < i * 0.16) return;
        ctx.fillStyle = mk.colors.accent;
        ctx.beginPath(); ctx.arc(px * W, py * H, 4.5, 0, Math.PI * 2); ctx.fill();
      });
      ctx.restore();
      return;
    }
    [...mk.elements].sort((a, b) => a.zIndex - b.zIndex).forEach((el) => {
      if (!el.visible) return;
      const cx = el.layout.x * W;
      const cy = el.layout.y * H;
      if (el.kind === "ribbon" && el.ribbon) {
        ctx.strokeStyle = mk.colors[el.ribbon.colorKey] || mk.colors.ribbon;
        ctx.lineWidth = Math.max(5, H * 0.08);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-4, cy);
        ctx.bezierCurveTo(W * 0.3, cy - H * 0.04, W * 0.72, cy + H * 0.08, W + 4, cy - H * 0.22);
        ctx.stroke();
      } else if (el.kind === "image" && el.image) {
        const iw = Math.max(12, el.layout.w * W * 0.9);
        const ih = Math.max(12, el.layout.h * H * 0.9);
        ctx.fillStyle = el.image.slotTag === "S-IMG" ? "#ecece9" : "#dcdcd8";
        ctx.strokeStyle = "#8a8a86";
        ctx.lineWidth = 1;
        ctx.fillRect(cx - iw / 2, cy - ih / 2, iw, ih);
        ctx.strokeRect(cx - iw / 2, cy - ih / 2, iw, ih);
        ctx.fillStyle = "#3a3a38";
        ctx.font = `700 ${Math.max(7, Math.round(Math.min(iw, ih) * 0.24))}px "Montserrat", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(el.image.slotTag || "IMG", cx, cy);
      } else if (el.kind === "icon") {
        ctx.fillStyle = mk.colors.iconTint;
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(tNorm * 0.6 * ((el.anim.spinSpeed || 10) >= 0 ? 1 : -1));
        ctx.fillRect(-5, -2, 10, 4); ctx.fillRect(-2, -5, 4, 10); ctx.restore();
      } else if (el.kind === "text" && el.text) {
        ctx.save();
        ctx.globalAlpha *= el.text.opacity / 100;
        ctx.fillStyle = mk.colors.text;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `800 ${Math.round(H * 0.11)}px "Montserrat", sans-serif`;
        ctx.fillText((el.text.line2 || el.text.line1).slice(0, 12), cx, cy);
        ctx.restore();
      } else if (el.kind === "bullets" && el.bullets) {
        ctx.fillStyle = mk.colors.text;
        ctx.textAlign = "left";
        ctx.font = `700 ${Math.round(H * 0.075)}px "Montserrat", sans-serif`;
        ["✦ Posts", "✦ Budgets", "✦ Execution"].forEach((lbl, idx) => {
          if (tNorm >= idx * 0.2) ctx.fillText(lbl, Math.max(6, cx - W * 0.2), cy + (idx - 1) * H * 0.15);
        });
      }
    });
    ctx.restore();
    return;
  }

  // Standard template thumbnail preview (scaled 9:16 design frame centered inside W x H)
  const g = ctx.createRadialGradient(W * 0.5, H * 0.5, 4, W * 0.5, H * 0.5, W * 0.7);
  g.addColorStop(0, "#1c1f27");
  g.addColorStop(1, "#0b0c0f");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  const unitW = Math.min(W, H * (9 / 16));
  const unitH = H;
  const ox = (W - unitW) / 2;

  const drawLayer = (l: Layer, inComp = false) => {
    const ev = evaluateLayerAtTime(l, tNorm);
    if (!ev.active || ev.transform.opacity <= 0.02) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, ev.transform.opacity));
    const isBg =
      (l.type === "shape" && l.shape && l.shape.kind === "rect" && l.shape.width >= 0.98 && l.shape.height >= 0.98) ||
      (l.type === "image" && l.image && l.image.fit === "cover" && l.image.width >= 0.98);
    const px = inComp ? ev.transform.x * unitW : isBg ? ev.transform.x * W : ox + ev.transform.x * unitW;
    const py = inComp ? ev.transform.y * unitH : isBg ? ev.transform.y * H : ev.transform.y * unitH;
    ctx.translate(px, py);
    ctx.rotate((ev.transform.rotation * Math.PI) / 180);
    ctx.scale(ev.transform.scaleX, ev.transform.scaleY);

    if (l.type === "compound") {
      l.children.forEach((c) => drawLayer(c, true));
    } else if (l.type === "shape" && l.shape) {
      const sw = isBg ? l.shape.width * W : l.shape.width * unitW;
      const sh = isBg ? l.shape.height * H : l.shape.kind === "rect" && l.shape.height > 0.9 ? l.shape.height * H : l.shape.height * unitW;
      const fill = resolveColor(l.shape.fill, palette);
      const stroke = resolveColor(l.shape.stroke, palette);
      if (l.shape.kind === "circle") {
        ctx.beginPath();
        ctx.ellipse(0, 0, Math.max(1, sw / 2), Math.max(1, sh / 2), 0, 0, Math.PI * 2);
        if (fill !== "transparent") { ctx.fillStyle = fill; ctx.fill(); }
        if (stroke !== "transparent") { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
      } else {
        if (fill !== "transparent") { ctx.fillStyle = fill; ctx.fillRect(-sw / 2, -sh / 2, sw, sh); }
        if (stroke !== "transparent") { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.strokeRect(-sw / 2, -sh / 2, sw, sh); }
      }
    } else if (l.type === "image" && l.image) {
      const iw = isBg ? W : l.image.width * unitW;
      const ih = isBg ? H : l.image.height * unitH;
      ctx.fillStyle = "rgba(59,130,246,0.22)";
      ctx.strokeStyle = "rgba(96,165,250,0.6)";
      ctx.lineWidth = 1;
      ctx.fillRect(-iw / 2, -ih / 2, iw, ih);
      ctx.strokeRect(-iw / 2, -ih / 2, iw, ih);
    } else if (l.type === "text" && l.text) {
      const fp = Math.max(4, l.text.fontSize * unitW);
      ctx.fillStyle = resolveColor(l.text.color, palette);
      ctx.font = `700 ${fp}px Inter, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const sample = (l.text.content || "TEXT").slice(0, 14);
      ctx.fillText(sample, 0, 0);
    }
    ctx.restore();
  };

  [...tpl.layers].sort((a, b) => a.zIndex - b.zIndex).forEach((l) => drawLayer(l));
}

export const TemplateThumbnail: React.FC<Props> = ({ template, palette, hovered }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cvs = ref.current;
    if (!cvs) return;
    const ctx = cvs.getContext("2d");
    if (!ctx) return;

    if (!hovered) {
      drawThumbFrame(ctx, cvs.width, cvs.height, template, palette, 0.72);
      return;
    }

    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = ((now - t0) % 2200) / 2200;
      drawThumbFrame(ctx, cvs.width, cvs.height, template, palette, p);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [template, palette, hovered]);

  return (
    <canvas
      ref={ref}
      width={128}
      height={72}
      style={{
        width: 84,
        height: 48,
        borderRadius: 5,
        border: "1px solid var(--border)",
        flexShrink: 0,
        display: "block",
        background: "#090a0d",
      }}
    />
  );
};
