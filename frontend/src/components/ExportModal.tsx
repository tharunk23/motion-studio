import React, { useEffect, useRef, useState } from "react";
import { Download, X } from "lucide-react";
import { computeArrowGeometry } from "../engine/arrows";
import {
  buildMediaFilterCss,
  evaluateTransition,
  isNeutralMediaFilter,
  normalizeMediaFilter,
  type NormalizedFilter,
  type TransitionFrameState,
} from "../engine/effects";
import { createCinemaCaches, renderCinemaKeyArtFrame, type CinemaCaches } from "../engine/cinemaRenderer";
import { createScarletCaches, renderScarletLetterboxFrame, type ScarletCaches } from "../engine/scarletRenderer";
import { createPrismCaches, renderPrismColumnsFrame, type PrismCaches } from "../engine/prismRenderer";
import { createNewsReportCaches, renderNewsReportFrame, type NewsReportCaches } from "../engine/newsReportRenderer";
import { collectMonoKitUrls } from "../engine/monoKitDefaults";
import { createMonoKitCaches, renderMonoKitFrame, type MonoKitCaches } from "../engine/monoKitRenderer";
import { evaluateLayerAtTime } from "../engine/evaluator";
import { createNewsCaches, renderNewsExplainerFrame, type NewsCaches } from "../engine/newsRenderer";
import { createPosterCaches, renderLegacyPosterFrame, type PosterCaches } from "../engine/posterRenderer";
import {
  remapCinemaTime,
  remapMonoKitTime,
  remapNewsReportTime,
  remapNewsTime,
  remapPosterTime,
  remapPrismTime,
  remapScarletTime,
} from "../engine/premiumTiming";
import {
  computeImageSizePx,
  computeShapeSizePx,
  computeTextMetricsPx,
  computeVideoSizePx,
  getResponsiveMetrics,
  mapLayerPosPx,
  wrapCanvasTextLines,
} from "../engine/responsive";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { Layer, Project } from "../types/scene";

interface Props {
  onClose: () => void;
}

interface LoadedImage {
  source: HTMLImageElement | HTMLCanvasElement;
  naturalWidth: number;
  naturalHeight: number;
}

interface BlurCache {
  map: Map<string, HTMLCanvasElement>;
  maxEntries: number;
}

async function preloadImages(
  project: Project,
  targetW: number,
  targetH: number
): Promise<Map<string, LoadedImage>> {
  const urls = new Set<string>();
  const collect = (layers: Layer[]) => {
    for (const l of layers) {
      if (l.type === "image" && l.image?.url) urls.add(l.image.url);
      if (l.children?.length) collect(l.children);
    }
  };
  project.segments.forEach((s) => {
    collect(s.layers);
    if (s.posterConfig) {
      const pi = s.posterConfig.images;
      [pi.main, pi.rectLeft, pi.rectRightTop, pi.rectRightBottom].forEach((u) => { if (u) urls.add(u); });
    }
    if (s.newsConfig) {
      [s.newsConfig.images.main, s.newsConfig.images.secondary].forEach((u) => { if (u) urls.add(u); });
    }
    if (s.cinemaConfig) {
      [s.cinemaConfig.background.url, s.cinemaConfig.subjects.urlA, s.cinemaConfig.subjects.urlB].forEach((u) => { if (u) urls.add(u); });
    }
    if (s.scarletConfig?.image.url) urls.add(s.scarletConfig.image.url);
    if (s.prismConfig) {
      [s.prismConfig.mImg.url, s.prismConfig.bImg.url, s.prismConfig.sImg.url].forEach((u) => { if (u) urls.add(u); });
    }
    if (s.newsReportConfig) {
      [s.newsReportConfig.mImg.url, s.newsReportConfig.sImg.url, s.newsReportConfig.bImg.url].forEach((u) => { if (u) urls.add(u); });
    }
    if (s.monoKitConfig) {
      collectMonoKitUrls(s.monoKitConfig).forEach((u) => { if (u) urls.add(u); });
    }
  });
  const maxDim = Math.max(targetW, targetH);
  const map = new Map<string, LoadedImage>();
  await Promise.all(
    Array.from(urls).map(
      (url) =>
        new Promise<void>((resolve) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => {
            const nw = Math.max(1, img.naturalWidth);
            const nh = Math.max(1, img.naturalHeight);
            // Pre-scale oversized assets once so drawSceneFrame never resamples them 20,000 times.
            if (Math.max(nw, nh) > maxDim * 1.1) {
              const s = maxDim / Math.max(nw, nh);
              const cw = Math.max(1, Math.round(nw * s));
              const ch = Math.max(1, Math.round(nh * s));
              const off = document.createElement("canvas");
              off.width = cw;
              off.height = ch;
              const octx = off.getContext("2d");
              if (octx) {
                octx.imageSmoothingEnabled = true;
                octx.imageSmoothingQuality = "high";
                octx.drawImage(img, 0, 0, cw, ch);
                map.set(url, { source: off, naturalWidth: cw, naturalHeight: ch });
                resolve();
                return;
              }
            }
            map.set(url, { source: img, naturalWidth: nw, naturalHeight: nh });
            resolve();
          };
          img.onerror = () => resolve();
          img.src = url;
        })
    )
  );
  return map;
}

function getFilteredImage(
  url: string,
  img: LoadedImage,
  filter: NormalizedFilter,
  blurPx: number,
  cache: BlurCache
): HTMLCanvasElement | null {
  const qBlur = Math.round(blurPx * 2) / 2;
  const qCon = Math.round(filter.contrast * 20) / 20;
  const qBri = Math.round(filter.brightness * 20) / 20;
  const qSat = Math.round(filter.saturate * 20) / 20;
  const qHue = Math.round(filter.hueRotate);
  const qSep = Math.round(filter.sepia * 20) / 20;
  const qInv = Math.round(filter.invert * 20) / 20;
  const key = `${url}|${filter.grayscale ? 1 : 0}|${filter.halftone ? 1 : 0}|${qCon}|${qBri}|${qSat}|${qHue}|${qSep}|${qInv}|${qBlur}`;
  const hit = cache.map.get(key);
  if (hit) return hit;

  // Rasterize blurred images at 0.25x-0.5x scale (visually identical Gaussian blur, 4x-16x faster).
  const scale = qBlur > 4 ? 0.25 : qBlur > 0.5 ? 0.5 : 1;
  const cw = Math.max(8, Math.round(img.naturalWidth * scale));
  const ch = Math.max(8, Math.round(img.naturalHeight * scale));
  const pad = Math.ceil(qBlur * scale * 2);
  const off = document.createElement("canvas");
  off.width = cw + pad * 2;
  off.height = ch + pad * 2;
  const octx = off.getContext("2d");
  if (!octx) return null;

  octx.filter = buildMediaFilterCss(
    { ...filter, contrast: qCon, brightness: qBri, saturate: qSat, hueRotate: qHue, sepia: qSep, invert: qInv },
    qBlur * scale
  );
  octx.drawImage(img.source, pad, pad, cw, ch);

  if (cache.map.size >= cache.maxEntries) {
    const oldest = cache.map.keys().next().value;
    if (oldest !== undefined) cache.map.delete(oldest);
  }
  cache.map.set(key, off);
  return off;
}

function drawVignette(ctx: CanvasRenderingContext2D, w: number, h: number, strength: number) {
  if (strength <= 0.01) return;
  const r = Math.max(w, h) * 0.72;
  const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, r);
  vg.addColorStop(0, "rgba(0,0,0,0)");
  vg.addColorStop(1, `rgba(0,0,0,${Math.min(0.95, strength).toFixed(2)})`);
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);
}

async function preloadVideos(project: Project): Promise<Map<string, HTMLVideoElement>> {
  const urls = new Set<string>();
  const collect = (layers: Layer[]) => {
    for (const l of layers) {
      if (l.type === "video" && l.video?.url) urls.add(l.video.url);
      if (l.children?.length) collect(l.children);
    }
  };
  project.segments.forEach((s) => {
    collect(s.layers);
    if (s.posterConfig) {
      const pi = s.posterConfig.images;
      [pi.main, pi.rectLeft, pi.rectRightTop, pi.rectRightBottom].forEach((u) => { if (u) urls.add(u); });
    }
    if (s.newsConfig) {
      [s.newsConfig.images.main, s.newsConfig.images.secondary].forEach((u) => { if (u) urls.add(u); });
    }
    if (s.cinemaConfig) {
      [s.cinemaConfig.background.url, s.cinemaConfig.subjects.urlA, s.cinemaConfig.subjects.urlB].forEach((u) => { if (u) urls.add(u); });
    }
    if (s.scarletConfig?.image.url) urls.add(s.scarletConfig.image.url);
    if (s.prismConfig) {
      [s.prismConfig.mImg.url, s.prismConfig.bImg.url, s.prismConfig.sImg.url].forEach((u) => { if (u) urls.add(u); });
    }
    if (s.newsReportConfig) {
      [s.newsReportConfig.mImg.url, s.newsReportConfig.sImg.url, s.newsReportConfig.bImg.url].forEach((u) => { if (u) urls.add(u); });
    }
    if (s.monoKitConfig) {
      collectMonoKitUrls(s.monoKitConfig).forEach((u) => { if (u) urls.add(u); });
    }
  });
  const map = new Map<string, HTMLVideoElement>();
  await Promise.all(
    Array.from(urls).map(
      (url) =>
        new Promise<void>((resolve) => {
          const vid = document.createElement("video");
          vid.crossOrigin = "anonymous";
          vid.muted = true;
          vid.playsInline = true;
          vid.preload = "auto";
          const done = () => {
            vid.onloadeddata = null;
            vid.onerror = null;
            resolve();
          };
          vid.onloadeddata = () => {
            map.set(url, vid);
            done();
          };
          vid.onerror = () => done();
          vid.src = url;
          vid.load();
          window.setTimeout(done, 4000);
        })
    )
  );
  return map;
}

async function syncVideosForFrame(
  project: Project,
  time: number,
  videos: Map<string, HTMLVideoElement>
): Promise<void> {
  if (!videos.size) return;
  const seg = project.segments.find((s) => time >= s.start && time <= s.end) || project.segments[project.segments.length - 1];
  if (!seg) return;
  const segDur = Math.max(0.05, seg.end - seg.start);
  const localT = Math.max(0, Math.min(1, (time - seg.start) / segDur));
  const tasks: Promise<void>[] = [];

  const collect = (layers: Layer[]) => {
    for (const l of layers) {
      if (l.type === "video" && l.video?.url && l.visible && localT >= l.start && localT <= l.end) {
        const el = videos.get(l.video.url);
        if (el) {
          const v = l.video;
          const rel = Math.max(0, time - (seg.start + l.start * segDur)) * (v.playbackRate || 1);
          const srcStart = Math.max(0, v.sourceStart || 0);
          const srcEnd = v.sourceEnd && v.sourceEnd > srcStart ? v.sourceEnd : null;
          let target = srcStart + rel;
          if (srcEnd !== null) {
            const span = Math.max(0.05, srcEnd - srcStart);
            target = v.loop ? srcStart + (rel % span) : Math.min(srcEnd, target);
          } else if (v.loop && Number.isFinite(el.duration) && el.duration > 0.1) {
            target = srcStart + (rel % Math.max(0.1, el.duration - srcStart));
          }
          if (Math.abs(el.currentTime - target) > 0.03) {
            tasks.push(
              new Promise<void>((res) => {
                const timer = window.setTimeout(res, 220);
                const onSeeked = () => {
                  window.clearTimeout(timer);
                  el.removeEventListener("seeked", onSeeked);
                  res();
                };
                el.addEventListener("seeked", onSeeked);
                try { el.currentTime = target; } catch { onSeeked(); }
              })
            );
          }
        }
      }
      if (l.children?.length) collect(l.children);
    }
  };
  collect(seg.layers);
  if (tasks.length) await Promise.all(tasks);
}

function drawSingleSegment(
  ctx: CanvasRenderingContext2D,
  project: Project,
  seg: Project["segments"][number],
  localT: number,
  images: Map<string, LoadedImage>,
  videos: Map<string, HTMLVideoElement>,
  blurCache: BlurCache,
  posterImages: Map<string, HTMLImageElement | HTMLCanvasElement>,
  posterCaches: PosterCaches,
  newsCaches: NewsCaches,
  cinemaCaches: CinemaCaches,
  scarletCaches: ScarletCaches,
  prismCaches: PrismCaches,
  newsReportCaches: NewsReportCaches,
  monoKitCaches: MonoKitCaches
) {
  const W = project.aspect.width;
  const H = project.aspect.height;
  const segDur = Math.max(0.05, seg.end - seg.start);
  const rawSec = localT * segDur;
  if (seg.posterConfig) {
    renderLegacyPosterFrame(ctx, W, H, seg.posterConfig, remapPosterTime(rawSec, segDur, seg.posterConfig), posterImages, posterCaches);
    return;
  }
  if (seg.newsConfig) {
    renderNewsExplainerFrame(ctx, W, H, seg.newsConfig, remapNewsTime(rawSec, segDur, seg.newsConfig), posterImages, newsCaches);
    return;
  }
  if (seg.cinemaConfig) {
    renderCinemaKeyArtFrame(ctx, W, H, seg.cinemaConfig, remapCinemaTime(rawSec, segDur, seg.cinemaConfig), posterImages, cinemaCaches);
    return;
  }
  if (seg.scarletConfig) {
    renderScarletLetterboxFrame(ctx, W, H, seg.scarletConfig, remapScarletTime(rawSec, segDur, seg.scarletConfig), posterImages, scarletCaches);
    return;
  }
  if (seg.prismConfig) {
    renderPrismColumnsFrame(ctx, W, H, seg.prismConfig, remapPrismTime(rawSec, segDur, seg.prismConfig), posterImages, prismCaches);
    return;
  }
  if (seg.newsReportConfig) {
    renderNewsReportFrame(ctx, W, H, seg.newsReportConfig, remapNewsReportTime(rawSec, segDur, seg.newsReportConfig), posterImages, newsReportCaches);
    return;
  }
  if (seg.monoKitConfig) {
    renderMonoKitFrame(ctx, W, H, seg.monoKitConfig, remapMonoKitTime(rawSec, segDur, seg.monoKitConfig), posterImages, monoKitCaches);
    return;
  }
  const metrics = getResponsiveMetrics(W, H);
  const unitScale = metrics.unitW / 1080;
  const short = metrics.unitW;

  const drawLayer = (layer: Layer, inCompound = false) => {
    const ev = evaluateLayerAtTime(layer, localT);
    if (!ev.active || ev.transform.opacity <= 0.005) return;

    ctx.save();
    ctx.globalAlpha *= ev.transform.opacity;
    if (
      layer.shadow?.enabled &&
      (layer.shadow.blur > 0.5 || layer.shadow.offsetX !== 0 || layer.shadow.offsetY !== 0)
    ) {
      ctx.shadowColor = layer.shadow.color;
      ctx.shadowBlur = layer.shadow.blur * unitScale;
      ctx.shadowOffsetX = layer.shadow.offsetX * unitScale;
      ctx.shadowOffsetY = layer.shadow.offsetY * unitScale;
    }
    const blurPx = ev.blur * unitScale;
    if (layer.type !== "image" && layer.type !== "video" && blurPx > 0.25) {
      ctx.filter = `blur(${(Math.round(blurPx * 2) / 2).toFixed(1)}px)`;
    }

    if (layer.type === "arrow" && layer.arrow) {
      const geom = computeArrowGeometry(layer.arrow, seg.layers, localT, W, H);
      if (geom && ev.drawProgress > 0.005) {
        const sw = Math.max(2, layer.arrow.strokeWidth * short);
        ctx.strokeStyle = layer.arrow.color;
        ctx.lineWidth = sw;
        ctx.lineCap = "round";
        if (layer.arrow.dashed) {
          ctx.setLineDash([sw * 2.5, sw * 1.8]);
        } else if (ev.drawProgress < 0.999) {
          ctx.setLineDash([geom.length, geom.length]);
          ctx.lineDashOffset = geom.length * (1 - ev.drawProgress);
        }
        const path = new Path2D(geom.d);
        ctx.stroke(path);
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
        if (ev.drawProgress > 0.85 && layer.arrow.head === "triangle") {
          ctx.save();
          ctx.translate(geom.endX, geom.endY);
          ctx.rotate((geom.angleDeg * Math.PI) / 180);
          ctx.fillStyle = layer.arrow.color;
          ctx.beginPath();
          ctx.moveTo(sw * 1.4, 0);
          ctx.lineTo(-sw * 2.4, -sw * 1.6);
          ctx.lineTo(-sw * 2.4, sw * 1.6);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        } else if (ev.drawProgress > 0.85 && layer.arrow.head === "dot") {
          ctx.fillStyle = layer.arrow.color;
          ctx.beginPath();
          ctx.arc(geom.endX, geom.endY, sw * 1.6, 0, Math.PI * 2);
          ctx.fill();
        } else if (ev.drawProgress > 0.85 && layer.arrow.head === "open") {
          ctx.save();
          ctx.translate(geom.endX, geom.endY);
          ctx.rotate((geom.angleDeg * Math.PI) / 180);
          ctx.beginPath();
          ctx.moveTo(-sw * 2.2, -sw * 1.5);
          ctx.lineTo(0, 0);
          ctx.lineTo(-sw * 2.2, sw * 1.5);
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.restore();
      return;
    }

    const pos = mapLayerPosPx(layer, ev.transform, metrics, inCompound);
    ctx.translate(pos.x, pos.y);
    ctx.rotate((ev.transform.rotation * Math.PI) / 180);
    ctx.scale(ev.transform.scaleX, ev.transform.scaleY);

    if (layer.type === "compound") {
      [...layer.children].sort((a, b) => a.zIndex - b.zIndex).forEach((c) => drawLayer(c, true));
      ctx.restore();
      return;
    }

    if (layer.type === "shape" && layer.shape) {
      const s = layer.shape;
      const sz = computeShapeSizePx(layer, ev.transform.rotation, metrics);
      const w = sz.w;
      const h = sz.h;
      ctx.fillStyle = s.fill;
      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = Math.max(1.5, s.strokeWidth * short);
      if (s.kind === "circle") {
        ctx.beginPath();
        ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
        if (s.fill !== "none") ctx.fill();
        if (s.stroke !== "none") ctx.stroke();
      } else if (s.kind === "triangle") {
        ctx.beginPath();
        ctx.moveTo(0, -h / 2);
        ctx.lineTo(w / 2, h / 2);
        ctx.lineTo(-w / 2, h / 2);
        ctx.closePath();
        if (s.fill !== "none") ctx.fill();
        if (s.stroke !== "none" && s.strokeWidth > 0) ctx.stroke();
      } else if (s.kind === "line") {
        if (s.fill !== "none") ctx.fillRect(-w / 2, -h / 2, w, Math.max(2, h));
      } else if (s.kind === "zigzag") {
        ctx.beginPath();
        ctx.moveTo(-w * 0.5, h * 0.2);
        ctx.lineTo(-w * 0.3, -h * 0.35);
        ctx.lineTo(-w * 0.1, h * 0.35);
        ctx.lineTo(w * 0.1, -h * 0.35);
        ctx.lineTo(w * 0.3, h * 0.35);
        ctx.lineTo(w * 0.5, -h * 0.25);
        ctx.strokeStyle = s.stroke !== "none" ? s.stroke : s.fill;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();
      } else if (s.kind === "bracket") {
        ctx.beginPath();
        ctx.moveTo(-w / 2, h / 2);
        ctx.lineTo(-w / 2, -h / 2);
        ctx.lineTo(w / 2, -h / 2);
        ctx.stroke();
      } else {
        const r = Math.min(w / 2, h / 2, s.cornerRadius * short);
        ctx.beginPath();
        ctx.roundRect(-w / 2, -h / 2, w, h, r);
        if (s.fill !== "none") ctx.fill();
        if (s.stroke !== "none" && s.strokeWidth > 0) ctx.stroke();
      }
    } else if (layer.type === "image" && layer.image?.url) {
      const img = images.get(layer.image.url);
      if (img) {
        const sz = computeImageSizePx(layer, metrics);
        const bw = sz.w;
        const bh = sz.h;
        const ir = img.naturalWidth / Math.max(1, img.naturalHeight);
        let dw = bw, dh = bw / ir;
        if (layer.image.fit === "contain" && dh > bh) { dh = bh; dw = bh * ir; }
        if (layer.image.fit === "cover" && dh < bh) { dh = bh; dw = bh * ir; }
        if (layer.image.flipX) ctx.scale(-1, 1);

        const nf = normalizeMediaFilter(layer.image);
        const needsFilter = !isNeutralMediaFilter(nf, blurPx);

        if (layer.image.fit === "cover") {
          ctx.beginPath();
          ctx.rect(-bw / 2, -bh / 2, bw, bh);
          ctx.clip();
        }
        if (needsFilter) {
          const cached = getFilteredImage(layer.image.url, img, nf, blurPx, blurCache);
          if (cached) {
            const qBlur = Math.round(blurPx * 2) / 2;
            const scale = qBlur > 4 ? 0.25 : qBlur > 0.5 ? 0.5 : 1;
            const padSrc = Math.ceil(qBlur * scale * 2);
            const padW = (padSrc / Math.max(1, img.naturalWidth * scale)) * dw;
            const padH = (padSrc / Math.max(1, img.naturalHeight * scale)) * dh;
            ctx.drawImage(cached, -dw / 2 - padW, -dh / 2 - padH, dw + padW * 2, dh + padH * 2);
          } else {
            ctx.drawImage(img.source, -dw / 2, -dh / 2, dw, dh);
          }
        } else {
          // Fast direct drawImage path — zero ctx.filter overhead when contrast/brightness are neutral.
          ctx.drawImage(img.source, -dw / 2, -dh / 2, dw, dh);
        }
        if (nf.vignette > 0.01) {
          ctx.save();
          ctx.translate(-dw / 2, -dh / 2);
          drawVignette(ctx, dw, dh, nf.vignette);
          ctx.restore();
        }
      }
    } else if (layer.type === "video" && layer.video?.url) {
      const vid = videos.get(layer.video.url);
      if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
        const sz = computeVideoSizePx(layer, metrics);
        const bw = sz.w;
        const bh = sz.h;
        const vr = vid.videoWidth / Math.max(1, vid.videoHeight);
        let dw = bw, dh = bw / vr;
        if (layer.video.fit === "contain" && dh > bh) { dh = bh; dw = bh * vr; }
        if (layer.video.fit === "cover" && dh < bh) { dh = bh; dw = bh * vr; }
        if (layer.video.flipX) ctx.scale(-1, 1);

        const vf = normalizeMediaFilter(layer.video);
        const filterStr = buildMediaFilterCss(vf, blurPx);
        if (filterStr !== "none") ctx.filter = filterStr;

        if (layer.video.fit === "cover") {
          ctx.beginPath();
          ctx.rect(-bw / 2, -bh / 2, bw, bh);
          ctx.clip();
        }
        ctx.drawImage(vid, -dw / 2, -dh / 2, dw, dh);
        if (vf.vignette > 0.01) {
          ctx.save();
          ctx.filter = "none";
          ctx.translate(-dw / 2, -dh / 2);
          drawVignette(ctx, dw, dh, vf.vignette);
          ctx.restore();
        }
      }
    } else if (layer.type === "text" && layer.text) {
      const t = layer.text;
      const tm = computeTextMetricsPx(layer, metrics);
      const fontPx = tm.fontPx;
      ctx.font = `${t.fontStyle} ${t.fontWeight} ${fontPx}px "${t.fontFamily}", Inter, sans-serif`;
      const lsCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
      if ("letterSpacing" in lsCtx) {
        lsCtx.letterSpacing = `${t.letterSpacing}em`;
      }
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const str =
        t.textTransform === "uppercase" ? t.content.toUpperCase()
          : t.textTransform === "lowercase" ? t.content.toLowerCase()
            : t.content;
      const lines = wrapCanvasTextLines(ctx, str, tm.maxWidthPx);
      const lh = fontPx * t.lineHeight;
      const startY = -((lines.length - 1) * lh) / 2;
      let maxLineW = 0;
      for (const line of lines) {
        const lw = ctx.measureText(line).width;
        if (lw > maxLineW) maxLineW = lw;
      }
      if (t.backgroundColor) {
        const boxH = lines.length * lh + tm.padYPx * 2;
        ctx.fillStyle = t.backgroundColor;
        ctx.fillRect(-maxLineW / 2 - tm.padXPx, -boxH / 2, maxLineW + tm.padXPx * 2, boxH);
      }
      ctx.fillStyle = t.color;
      lines.forEach((line, idx) => {
        ctx.fillText(line, 0, startY + idx * lh);
      });
      if (t.underline) {
        ctx.fillStyle = t.underlineColor;
        ctx.fillRect(-maxLineW / 2, startY + (lines.length - 1) * lh + fontPx * 0.52, maxLineW, tm.underlinePx);
      }
    }

    ctx.restore();
  };

  [...seg.layers].sort((a, b) => a.zIndex - b.zIndex).forEach((l) => drawLayer(l, false));
}

function drawWithTransition(
  ctx: CanvasRenderingContext2D,
  project: Project,
  seg: Project["segments"][number],
  localT: number,
  images: Map<string, LoadedImage>,
  videos: Map<string, HTMLVideoElement>,
  blurCache: BlurCache,
  posterImages: Map<string, HTMLImageElement | HTMLCanvasElement>,
  posterCaches: PosterCaches,
  newsCaches: NewsCaches,
  cinemaCaches: CinemaCaches,
  scarletCaches: ScarletCaches,
  prismCaches: PrismCaches,
  newsReportCaches: NewsReportCaches,
  monoKitCaches: MonoKitCaches,
  trans: TransitionFrameState | null,
  scratch: HTMLCanvasElement
) {
  const W = project.aspect.width;
  const H = project.aspect.height;
  const unitScale = getResponsiveMetrics(W, H).unitW / 1080;
  if (!trans || (
    Math.abs(trans.opacity - 1) < 0.002 &&
    Math.abs(trans.txFrac) < 0.0005 &&
    Math.abs(trans.tyFrac) < 0.0005 &&
    Math.abs(trans.scale - 1) < 0.0005 &&
    Math.abs(trans.rotateDeg) < 0.05 &&
    trans.blurPx <= 0.25 &&
    !trans.clipInset
  )) {
    drawSingleSegment(ctx, project, seg, localT, images, videos, blurCache, posterImages, posterCaches, newsCaches, cinemaCaches, scarletCaches, prismCaches, newsReportCaches, monoKitCaches);
    return;
  }

  if (scratch.width !== W || scratch.height !== H) {
    scratch.width = W;
    scratch.height = H;
  }
  const sctx = scratch.getContext("2d")!;
  sctx.clearRect(0, 0, W, H);
  drawSingleSegment(sctx, project, seg, localT, images, videos, blurCache, posterImages, posterCaches, newsCaches, cinemaCaches, scarletCaches, prismCaches, newsReportCaches, monoKitCaches);

  ctx.save();
  if (trans.clipInset) {
    const [t, r, b, l] = trans.clipInset;
    ctx.beginPath();
    ctx.rect(l * W, t * H, (1 - l - r) * W, (1 - t - b) * H);
    ctx.clip();
  }
  ctx.globalAlpha = Math.max(0, Math.min(1, trans.opacity));
  if (trans.blurPx > 0.25) {
    ctx.filter = `blur(${(trans.blurPx * unitScale).toFixed(1)}px)`;
  }
  ctx.translate(W / 2 + trans.txFrac * W, H / 2 + trans.tyFrac * H);
  if (Math.abs(trans.rotateDeg) > 0.05) ctx.rotate((trans.rotateDeg * Math.PI) / 180);
  if (Math.abs(trans.scale - 1) > 0.0005) ctx.scale(trans.scale, trans.scale);
  ctx.drawImage(scratch, -W / 2, -H / 2, W, H);
  ctx.restore();
}

function drawSceneFrame(
  ctx: CanvasRenderingContext2D,
  project: Project,
  time: number,
  images: Map<string, LoadedImage>,
  videos: Map<string, HTMLVideoElement>,
  blurCache: BlurCache,
  posterImages: Map<string, HTMLImageElement | HTMLCanvasElement>,
  posterCaches: PosterCaches,
  newsCaches: NewsCaches,
  cinemaCaches: CinemaCaches,
  scarletCaches: ScarletCaches,
  prismCaches: PrismCaches,
  newsReportCaches: NewsReportCaches,
  monoKitCaches: MonoKitCaches,
  scratch: HTMLCanvasElement
) {
  const W = project.aspect.width;
  const H = project.aspect.height;
  const short = getResponsiveMetrics(W, H).unitW;

  const grad = ctx.createRadialGradient(W * 0.5, H * 0.48, short * 0.05, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
  grad.addColorStop(0, project.palette.bgCenter);
  grad.addColorStop(1, project.palette.bgEdge);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  const idx = project.segments.findIndex((s) => time >= s.start && time <= s.end);
  const segIdx = idx >= 0 ? idx : Math.max(0, project.segments.length - 1);
  const seg = project.segments[segIdx];
  if (!seg) return;
  const segDur = Math.max(0.05, seg.end - seg.start);
  const localT = Math.max(0, Math.min(1, (time - seg.start) / segDur));

  const tIn = seg.transitionIn;
  const tInDur = tIn && tIn.type !== "none" ? Math.min(segDur, Math.max(0, Math.min(5, tIn.duration || 0))) : 0;
  const inActive = Boolean(tIn && tIn.type !== "none" && tInDur > 0.01 && time - seg.start < tInDur);
  const inProg = inActive ? (time - seg.start) / tInDur : 1;

  const tOut = seg.transitionOut;
  const tOutDur = tOut && tOut.type !== "none" ? Math.min(segDur, Math.max(0, Math.min(5, tOut.duration || 0))) : 0;
  const outActive = Boolean(tOut && tOut.type !== "none" && tOutDur > 0.01 && seg.end - time < tOutDur);
  const outProg = outActive ? 1 - (seg.end - time) / tOutDur : 0;

  if (inActive && segIdx > 0) {
    const prev = project.segments[segIdx - 1];
    const under = tIn!.type.startsWith("slide") ? evaluateTransition(tIn!.type, inProg, "out", tIn!.easing) : null;
    drawWithTransition(ctx, project, prev, 1, images, videos, blurCache, posterImages, posterCaches, newsCaches, cinemaCaches, scarletCaches, prismCaches, newsReportCaches, monoKitCaches, under, scratch);
  } else if (outActive && segIdx < project.segments.length - 1) {
    drawSingleSegment(ctx, project, project.segments[segIdx + 1], 0, images, videos, blurCache, posterImages, posterCaches, newsCaches, cinemaCaches, scarletCaches, prismCaches, newsReportCaches, monoKitCaches);
  }

  const trans = inActive
    ? evaluateTransition(tIn!.type, inProg, "in", tIn!.easing)
    : outActive
      ? evaluateTransition(tOut!.type, outProg, "out", tOut!.easing)
      : null;
  drawWithTransition(ctx, project, seg, localT, images, videos, blurCache, posterImages, posterCaches, newsCaches, cinemaCaches, scarletCaches, prismCaches, newsReportCaches, monoKitCaches, trans, scratch);

  if (trans?.overlayColor && (trans.overlayAlpha || 0) > 0.005) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, trans.overlayAlpha!));
    ctx.fillStyle = trans.overlayColor;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function fmtEta(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "--";
  const s = Math.round(secs);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}m ${String(r).padStart(2, "0")}s` : `${r}s`;
}

export const ExportModal: React.FC<Props> = ({ onClose }) => {
  const { project, backendOnline } = useProjectStore();
  const [progress, setProgress] = useState(0);
  const [stageLabel, setStageLabel] = useState("");
  const [running, setRunning] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [encoderUsed, setEncoderUsed] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [exportFps, setExportFps] = useState<number>(project.fps);
  const [resScale, setResScale] = useState<"full" | "720p">("full");
  const [tabHidden, setTabHidden] = useState<boolean>(document.hidden);
  const cancelRef = useRef(false);
  const activeJobRef = useRef<string | null>(null);

  useEffect(() => {
    const onVis = () => setTabHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    if (!running) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "An MP4 export is currently running. Leaving now will interrupt it.";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [running]);

  const targetW =
    resScale === "720p"
      ? Math.max(240, Math.round(((project.aspect.width / Math.max(1, project.aspect.height)) * 720) / 2) * 2)
      : project.aspect.width;
  const targetH =
    resScale === "720p"
      ? 720
      : project.aspect.height;

  const handleCancel = async () => {
    cancelRef.current = true;
    setStageLabel("Canceling export...");
    if (activeJobRef.current) {
      await api.exportStreamCancel(activeJobRef.current);
      activeJobRef.current = null;
    }
  };

  const runExport = async () => {
    setRunning(true);
    cancelRef.current = false;
    setErr(null);
    setDownloadUrl(null);
    setProgress(0);
    let jobId: string | null = null;
    try {
      await document.fonts.ready;
      setStageLabel("Preloading & scaling media...");
      const [imgs, vids] = await Promise.all([
        preloadImages(project, targetW, targetH),
        preloadVideos(project),
      ]);
      const blurCache: BlurCache = { map: new Map(), maxEntries: 64 };
      const posterCaches = createPosterCaches();
      const newsCaches = createNewsCaches();
      const cinemaCaches = createCinemaCaches();
      const scarletCaches = createScarletCaches();
      const prismCaches = createPrismCaches();
      const newsReportCaches = createNewsReportCaches();
      const monoKitCaches = createMonoKitCaches();
      const posterImages = new Map<string, HTMLImageElement | HTMLCanvasElement>();
      imgs.forEach((v, k) => posterImages.set(k, v.source));

      const scaledProject: Project = {
        ...project,
        aspect: { ...project.aspect, width: targetW, height: targetH },
      };

      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const scratch = document.createElement("canvas");
      scratch.width = targetW;
      scratch.height = targetH;
      const ctx = canvas.getContext("2d", { alpha: false })!;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "medium";

      const fps = exportFps;
      const totalFrames = Math.max(1, Math.ceil(project.duration * fps));
      const BATCH_SIZE = 24;

      setStageLabel("Starting live FFmpeg pipe...");
      const init = await api.exportStreamInit(fps, project.audioUrl, project.duration, project.audioClips);
      jobId = init.jobId;
      activeJobRef.current = jobId;
      setEncoderUsed(init.encoder);

      const tStart = performance.now();
      let drawMsSum = 0;
      let jpgMsSum = 0;
      let batchChunks: Uint8Array[] = [];
      let batchIndex = 0;
      let pendingUpload: Promise<void> | null = null;

      for (let i = 0; i < totalFrames; i++) {
        if (cancelRef.current) {
          throw new Error("Export canceled.");
        }
        const td = performance.now();
        if (vids.size > 0) await syncVideosForFrame(scaledProject, i / fps, vids);
        drawSceneFrame(ctx, scaledProject, i / fps, imgs, vids, blurCache, posterImages, posterCaches, newsCaches, cinemaCaches, scarletCaches, prismCaches, newsReportCaches, monoKitCaches, scratch);
        const tj = performance.now();
        drawMsSum += tj - td;
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Canvas JPEG encode failed"))), "image/jpeg", 0.84)
        );
        jpgMsSum += performance.now() - tj;
        batchChunks.push(new Uint8Array(await blob.arrayBuffer()));

        const isFullBatch = batchChunks.length >= BATCH_SIZE;
        const isLast = i === totalFrames - 1;
        if (isFullBatch || isLast) {
          if (pendingUpload) await pendingUpload;
          const payload = concatChunks(batchChunks);
          const count = batchChunks.length;
          const idx = batchIndex++;
          batchChunks = [];
          pendingUpload = api.exportStreamBatch(jobId, idx, count, payload);
        }

        if (i === 0 || (i + 1) % 8 === 0 || isLast) {
          const elapsed = Math.max(0.05, (performance.now() - tStart) / 1000);
          const n = i + 1;
          const rate = n / elapsed;
          const eta = (totalFrames - n) / Math.max(0.1, rate);
          const avgDraw = drawMsSum / n;
          const avgJpg = jpgMsSum / n;
          setProgress(Math.round((n / totalFrames) * 95));
          setStageLabel(
            `Streaming ${n} / ${totalFrames} · ${rate.toFixed(1)} fps · draw ${avgDraw.toFixed(0)}ms · jpg ${avgJpg.toFixed(0)}ms · ETA ${fmtEta(eta)} (${init.encoder})`
          );
        }
      }

      if (pendingUpload) await pendingUpload;
      if (cancelRef.current) throw new Error("Export canceled.");

      setStageLabel("Finalizing playable MP4 (faststart remux)...");
      const result = await api.exportStreamFinalize(jobId);
      activeJobRef.current = null;
      setProgress(100);
      setEncoderUsed(result.encoder);
      setDownloadUrl(result.downloadUrl);
      setStageLabel(`Done · ${result.framesWritten} frames · ${(result.sizeBytes / 1024 / 1024).toFixed(2)} MB`);
    } catch (e: unknown) {
      if (jobId) {
        await api.exportStreamCancel(jobId);
        activeJobRef.current = null;
      }
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => !running && onClose()}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong>Export Video ({targetW}×{targetH} @ {exportFps}fps)</strong>
          <button className="icon-btn" disabled={running} onClick={onClose}><X size={14} /></button>
        </div>
        <p className="hint">
          Streams batched JPEG frames into local FFmpeg (`h264_qsv` / `libx264`) as a crash-proof MKV recording, then fast-remuxes to a playable faststart MP4 with zero re-encode. Keep this tab open until done.
        </p>
        <div className="field-row">
          <div className="field">
            <span>Resolution</span>
            <select disabled={running} value={resScale} onChange={(e) => setResScale(e.target.value as "full" | "720p")}>
              <option value="full">Full ({project.aspect.width}×{project.aspect.height})</option>
              <option value="720p">Fast 720p ({Math.max(240, Math.round(((project.aspect.width / Math.max(1, project.aspect.height)) * 720) / 2) * 2)}×720)</option>
            </select>
          </div>
          <div className="field">
            <span>Frame Rate</span>
            <select disabled={running} value={exportFps} onChange={(e) => setExportFps(Number(e.target.value))}>
              <option value={30}>30 fps (Smooth)</option>
              <option value={24}>24 fps (Cinema · Faster)</option>
              <option value={15}>15 fps (Draft · 2× Faster)</option>
            </select>
          </div>
        </div>
        {!backendOnline && (
          <p className="hint" style={{ color: "#f59e0b" }}>
            Backend offline — start FastAPI + FFmpeg to export MP4, or download the Project JSON below.
          </p>
        )}
        {(running || progress > 0) && (
          <>
            <div className="progress-bar"><div className="progress-fill" style={{ width: `${progress}%` }} /></div>
            <div className="hint">{stageLabel}</div>
            {running && tabHidden && (
              <div className="hint" style={{ color: "#f59e0b" }}>
                Tab is hidden — Chrome throttles background tabs to Idle priority (10×+ slower). Keep this tab visible for full export speed.
              </div>
            )}
          </>
        )}
        {err && <div className="hint" style={{ color: "#fca5a5" }}>{err}</div>}
        {downloadUrl && (
          <div className="section" style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <span className="hint">Encoded with <strong>{encoderUsed}</strong></span>
            <a href={downloadUrl} download>
              <button className="primary"><Download size={13} /> Download MP4</button>
            </a>
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          {running ? (
            <button className="danger" onClick={handleCancel}>Cancel Export</button>
          ) : (
            <button
              onClick={() => {
                const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = `${project.id}.json`;
                a.click();
              }}
            >
              Export JSON
            </button>
          )}
          <button className="primary" disabled={running || !backendOnline} onClick={runExport}>
            {running ? "Streaming..." : "Start MP4 Render"}
          </button>
        </div>
      </div>
    </div>
  );
};
