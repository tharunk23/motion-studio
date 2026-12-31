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
import { cameraTransformForLayer, evaluateCameraAtTime } from "../engine/camera";
import { compositeWithMasksCanvas, drawSceneEffectOverlays } from "../engine/canvasFx";
import { drawCaptionOverlay } from "../engine/captions";
import { applyCvTrackerToCanvas } from "../engine/cvTracker";
import { applyDatamoshToCanvas } from "../engine/datamosh";
import { applyFlashBurnToCanvas } from "../engine/flashBurn";
import { applyThermalReceiptToCanvas } from "../engine/thermalReceipt";
import { applyCyanCrtToCanvas } from "../engine/cyanCrt";
import { applyOneBitDitherToCanvas, type OneBitPattern } from "../engine/oneBitDither";
import { applyMagentaPhosphorToCanvas } from "../engine/magentaPhosphor";
import {
  applyCinemaOverrides,
  applyMonoKitOverrides,
  applyNewsOverrides,
  applyNewsReportOverrides,
  applyPosterOverrides,
  applyPrismOverrides,
  applyScarletOverrides,
} from "../engine/premiumElementOverrides";
import { evaluateEffectStackStyle } from "../engine/presets";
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
  onOpenChecker?: (videoUrl: string) => void;
  onOpenCompare?: (videoUrl: string) => void;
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
    const eff = applyPosterOverrides(seg.posterConfig, seg, localT, segDur);
    renderLegacyPosterFrame(ctx, W, H, eff, remapPosterTime(rawSec, segDur, eff), posterImages, posterCaches);
  } else if (seg.newsConfig) {
    const eff = applyNewsOverrides(seg.newsConfig, seg, localT, segDur);
    renderNewsExplainerFrame(ctx, W, H, eff, remapNewsTime(rawSec, segDur, eff), posterImages, newsCaches);
  } else if (seg.cinemaConfig) {
    const eff = applyCinemaOverrides(seg.cinemaConfig, seg, localT, segDur);
    renderCinemaKeyArtFrame(ctx, W, H, eff, remapCinemaTime(rawSec, segDur, eff), posterImages, cinemaCaches);
  } else if (seg.scarletConfig) {
    const eff = applyScarletOverrides(seg.scarletConfig, seg, localT, segDur);
    renderScarletLetterboxFrame(ctx, W, H, eff, remapScarletTime(rawSec, segDur, eff), posterImages, scarletCaches);
  } else if (seg.prismConfig) {
    const eff = applyPrismOverrides(seg.prismConfig, seg, localT, segDur);
    renderPrismColumnsFrame(ctx, W, H, eff, remapPrismTime(rawSec, segDur, eff), posterImages, prismCaches);
  } else if (seg.newsReportConfig) {
    const eff = applyNewsReportOverrides(seg.newsReportConfig, seg, localT, segDur);
    renderNewsReportFrame(ctx, W, H, eff, remapNewsReportTime(rawSec, segDur, eff), posterImages, newsReportCaches);
  } else if (seg.monoKitConfig) {
    const eff = applyMonoKitOverrides(seg.monoKitConfig, seg, localT, segDur);
    renderMonoKitFrame(ctx, W, H, eff, remapMonoKitTime(rawSec, segDur, eff), posterImages, monoKitCaches);
  }
  if (!seg.layers || seg.layers.length === 0) return;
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

  const hasPremiumStage = Boolean(
    seg.posterConfig ||
    seg.newsConfig ||
    seg.cinemaConfig ||
    seg.scarletConfig ||
    seg.prismConfig ||
    seg.newsReportConfig ||
    seg.monoKitConfig
  );
  [...seg.layers]
    .filter((l) => {
      if (!hasPremiumStage) return true;
      if (l.type === "shape" && l.locked && l.zIndex === 0 && (l.shape?.width ?? 0) >= 0.95 && (l.shape?.height ?? 0) >= 0.95) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.zIndex - b.zIndex)
    .forEach((l) => drawLayer(l, false));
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

  // Export parity: apply Scene-level Filters/Effects, Masks, Camera 2.5D, and Overlays!
  const sceneFx = evaluateEffectStackStyle(seg.effects, localT, time);
  if (sceneFx.cssFilter || (seg.masks && seg.masks.length > 0)) {
    const snap = document.createElement("canvas");
    snap.width = W;
    snap.height = H;
    const sctx = snap.getContext("2d");
    if (sctx) {
      if (sceneFx.cssFilter) sctx.filter = sceneFx.cssFilter;
      sctx.drawImage(ctx.canvas, 0, 0);
      sctx.filter = "none";
      const masked = seg.masks && seg.masks.length > 0 ? compositeWithMasksCanvas(snap, seg.masks, localT) : snap;
      ctx.save();
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = project.palette.bgCenter;
      ctx.fillRect(0, 0, W, H);
      ctx.drawImage(masked, 0, 0);
      ctx.restore();
    }
  }
  if (seg.camera?.enabled && project.cameraView) {
    const camState = evaluateCameraAtTime(seg.camera, localT, time);
    const camInfo = cameraTransformForLayer(camState, 0, false);
    if (camInfo.transform || camInfo.blurPx > 0.2) {
      const snap = document.createElement("canvas");
      snap.width = W;
      snap.height = H;
      snap.getContext("2d")?.drawImage(ctx.canvas, 0, 0);
      ctx.save();
      ctx.clearRect(0, 0, W, H);
      ctx.translate(W * 0.5 + (0.5 - camState.x) * W, H * 0.5 + (0.5 - camState.y) * H);
      ctx.rotate((camState.rotation * Math.PI) / 180);
      ctx.scale(camState.zoom, camState.zoom);
      if (camInfo.blurPx > 0.2) ctx.filter = `blur(${camInfo.blurPx.toFixed(1)}px)`;
      ctx.drawImage(snap, -W * 0.5, -H * 0.5);
      ctx.restore();
    }
  }
  drawSceneEffectOverlays(ctx, seg.effects, W, H);

  // Authentic P-frame macroblock Datamosh (Effect OR In/Out Transition) — zero blur, zero RGB split, zero tint!
  const moshFx = (seg.effects || []).find((e) => e.enabled && e.type === "datamosh" && e.intensity > 2);
  const moshInActive = inActive && tIn?.type === "datamosh";
  const moshOutActive = outActive && tOut?.type === "datamosh";
  if (moshFx || moshInActive || moshOutActive) {
    const transStrength = moshInActive ? (1 - inProg) : moshOutActive ? outProg : 0;
    const strength = Math.max(moshFx ? moshFx.intensity / 100 : 0, transStrength);
    if (strength > 0.03) {
      const moshDir = (moshFx?.params?.direction as "right" | "left" | "both") || "right";
      const bs = Math.max(8, Math.min(16, Math.round((W / 1080) * 12)));
      // Keep seed deterministic per segment (or stepped during transition) so frame feels genuinely damaged
      const seed = moshInActive || moshOutActive ? Math.floor(time * 6) + segIdx * 13 : segIdx * 17 + 7;
      applyDatamoshToCanvas(ctx, W, H, { intensity: strength, blockSize: bs, direction: moshDir, seed });
    }
  }

  // Authentic Vision Tracker (CV) raw hairline annotation (Effect OR In/Out Transition)
  const cvFx = (seg.effects || []).find((e) => e.enabled && e.type === "cvTracker" && e.intensity > 2);
  const cvInActive = inActive && tIn?.type === "cvTracker";
  const cvOutActive = outActive && tOut?.type === "cvTracker";
  if (cvFx || cvInActive || cvOutActive) {
    const transStrength = cvInActive ? (1 - inProg) : cvOutActive ? outProg : 0;
    const strength = Math.max(cvFx ? cvFx.intensity / 100 : 0, transStrength);
    if (strength > 0.03) {
      const accent = (cvFx?.params?.accent as "red" | "orange") || "red";
      const seed = cvInActive || cvOutActive ? Math.floor(time * 4) + segIdx * 19 : segIdx * 23 + 11;
      applyCvTrackerToCanvas(ctx, W, H, { intensity: strength, accent, seed });
    }
  }

  // Authentic direct on-camera Flash Burn (Effect OR In/Out Transition) — pure white clipped subject + bloom
  const burnFx = (seg.effects || []).find((e) => e.enabled && e.type === "flashBurn" && e.intensity > 2);
  const burnInActive = inActive && tIn?.type === "flashBurn";
  const burnOutActive = outActive && tOut?.type === "flashBurn";
  if (burnFx || burnInActive || burnOutActive) {
    const transStrength = burnInActive ? (1 - inProg) : burnOutActive ? outProg : 0;
    const strength = Math.max(burnFx ? burnFx.intensity / 100 : 0, transStrength);
    if (strength > 0.03) {
      const shadowCast = (burnFx?.params?.shadowCast as "teal" | "green" | "magenta") || "teal";
      const seed = burnInActive || burnOutActive ? Math.floor(time * 5) + segIdx * 29 : segIdx * 31 + 13;
      applyFlashBurnToCanvas(ctx, W, H, { intensity: strength, shadowCast, seed });
    }
  }

  // Authentic full-frame Thermal Till Receipt (Effect OR In/Out Transition) — binary dots only, zero colour
  const rcptFx = (seg.effects || []).find((e) => e.enabled && e.type === "thermalReceipt" && e.intensity > 2);
  const rcptInActive = inActive && tIn?.type === "thermalReceipt";
  const rcptOutActive = outActive && tOut?.type === "thermalReceipt";
  if (rcptFx || rcptInActive || rcptOutActive) {
    const transStrength = rcptInActive ? (1 - inProg) : rcptOutActive ? outProg : 0;
    const strength = Math.max(rcptFx ? rcptFx.intensity / 100 : 0, transStrength);
    if (strength > 0.03) {
      const subjectMode = (rcptFx?.params?.subjectMode as "auto" | "cutout" | "block") || "auto";
      const rawPitch = Number(rcptFx?.params?.dotPitch);
      const dotPitch: 3 | 4 | 5 = rawPitch === 3 || rawPitch === 5 ? rawPitch : 4;
      const seed = segIdx * 37 + 19;
      applyThermalReceiptToCanvas(ctx, W, H, { intensity: strength, dotPitch, subjectMode, seed });
    }
  }

  // Authentic electric-cyan CRT contour-bending lines on absolute black (Effect OR In/Out Transition)
  const crtFx = (seg.effects || []).find((e) => e.enabled && e.type === "cyanCrt" && e.intensity > 2);
  const crtInActive = inActive && tIn?.type === "cyanCrt";
  const crtOutActive = outActive && tOut?.type === "cyanCrt";
  if (crtFx || crtInActive || crtOutActive) {
    const transStrength = crtInActive ? (1 - inProg) : crtOutActive ? outProg : 0;
    const strength = Math.max(crtFx ? crtFx.intensity / 100 : 0, transStrength);
    if (strength > 0.03) {
      const rawPitch = Number(crtFx?.params?.linePitch);
      const linePitch: 3 | 4 | 5 | 6 =
        rawPitch === 3 || rawPitch === 5 || rawPitch === 6 ? rawPitch : 4;
      const seed = crtInActive || crtOutActive ? Math.floor(time * 5) + segIdx * 41 : segIdx * 43 + 23;
      applyCyanCrtToCanvas(ctx, W, H, { intensity: strength, linePitch, seed });
    }
  }

  // Authentic pure 1-Bit ordered dither (Effect OR In/Out Transition) — strictly #000000 and #FFFFFF only
  const obFx = (seg.effects || []).find((e) => e.enabled && e.type === "oneBitDither" && e.intensity > 2);
  const obInActive = inActive && tIn?.type === "oneBitDither";
  const obOutActive = outActive && tOut?.type === "oneBitDither";
  if (obFx || obInActive || obOutActive) {
    const rawCell = Number(obFx?.params?.cellSize);
    const cellSize: 2 | 3 | 4 = rawCell === 2 || rawCell === 4 ? rawCell : 3;
    const pattern = (obFx?.params?.pattern as OneBitPattern) || "bayer4";
    const reveal = obFx ? 1 : obInActive ? (1 - inProg) : outProg;
    const strength = obFx ? obFx.intensity / 100 : 1;
    applyOneBitDitherToCanvas(ctx, W, H, { intensity: strength, cellSize, pattern, reveal });
  }

  // Authentic single-channel Magenta Phosphor dot-matrix display (Effect OR In/Out Transition)
  const magFx = (seg.effects || []).find((e) => e.enabled && e.type === "magentaPhosphor" && e.intensity > 2);
  const magInActive = inActive && tIn?.type === "magentaPhosphor";
  const magOutActive = outActive && tOut?.type === "magentaPhosphor";
  if (magFx || magInActive || magOutActive) {
    const transStrength = magInActive ? (1 - inProg) : magOutActive ? outProg : 0;
    const strength = Math.max(magFx ? magFx.intensity / 100 : 0, transStrength);
    if (strength > 0.03) {
      const rawPitch = Number(magFx?.params?.dotPitch);
      const dotPitch: 2 | 3 | 4 = rawPitch === 2 || rawPitch === 4 ? rawPitch : 3;
      const seed = magInActive || magOutActive ? Math.floor(time * 6) + segIdx * 47 : segIdx * 53 + 29;
      applyMagentaPhosphorToCanvas(ctx, W, H, { intensity: strength, dotPitch, seed });
    }
  }

  // Dedicated dynamic word-by-word captions overlay
  drawCaptionOverlay(ctx, project, time, W, H);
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

function collectVideoAudioClips(project: Project) {
  const out: Array<{
    url: string;
    start: number;
    end: number;
    sourceStart: number;
    sourceEnd: number | null;
    volume: number;
    muted: boolean;
    playbackRate: number;
  }> = [];
  for (const seg of project.segments) {
    const segDur = Math.max(0.05, seg.end - seg.start);
    const visit = (layers: Layer[]) => {
      for (const l of layers) {
        if (l.visible && l.type === "video" && l.video && l.video.url && !l.video.muted && (l.video.volume ?? 1) > 0.001) {
          out.push({
            url: l.video.url,
            start: Number((seg.start + l.start * segDur).toFixed(3)),
            end: Number((seg.start + l.end * segDur).toFixed(3)),
            sourceStart: Number(l.video.sourceStart || 0),
            sourceEnd: l.video.sourceEnd ?? null,
            volume: Number(l.video.volume ?? 1),
            muted: false,
            playbackRate: Number(l.video.playbackRate || 1),
          });
        }
        if (l.children?.length) visit(l.children);
      }
    };
    visit(seg.layers);
  }
  return out;
}

export const ExportModal: React.FC<Props> = ({ onClose, onOpenChecker, onOpenCompare }) => {
  const { project, backendOnline } = useProjectStore();
  const [progress, setProgress] = useState(0);
  const [stageLabel, setStageLabel] = useState("");
  const [running, setRunning] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [lastFilename, setLastFilename] = useState<string | null>(null);
  const [encoderUsed, setEncoderUsed] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [exportFps, setExportFps] = useState<number>(project.fps);
  const [resScale, setResScale] = useState<"full" | "720p" | "540p">("full");
  const [duckMusic, setDuckMusic] = useState(true);
  const [normalizeLoudness, setNormalizeLoudness] = useState(true);
  const [first5sOnly, setFirst5sOnly] = useState(false);
  const [batchExports, setBatchExports] = useState<Array<{ label: string; url: string; sizeMb: string }>>([]);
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

  const scaleH = resScale === "540p" ? 540 : resScale === "720p" ? 720 : project.aspect.height;
  const targetW =
    resScale === "full"
      ? project.aspect.width
      : Math.max(240, Math.round(((project.aspect.width / Math.max(1, project.aspect.height)) * scaleH) / 2) * 2);
  const targetH = scaleH;

  const handleCancel = async () => {
    cancelRef.current = true;
    setStageLabel("Canceling export...");
    if (activeJobRef.current) {
      await api.exportStreamCancel(activeJobRef.current);
      activeJobRef.current = null;
    }
  };

  const runExport = async (overrideAspect?: { width: number; height: number; label: string }) => {
    setRunning(true);
    cancelRef.current = false;
    setErr(null);
    setDownloadUrl(null);
    setProgress(0);
    let jobId: string | null = null;
    try {
      await document.fonts.ready;
      const runW = overrideAspect ? overrideAspect.width : targetW;
      const runH = overrideAspect ? overrideAspect.height : targetH;
      setStageLabel("Preloading & scaling media...");
      const [imgs, vids] = await Promise.all([
        preloadImages(project, runW, runH),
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
        aspect: { ...project.aspect, width: runW, height: runH },
      };

      const canvas = document.createElement("canvas");
      canvas.width = runW;
      canvas.height = runH;
      const scratch = document.createElement("canvas");
      scratch.width = runW;
      scratch.height = runH;
      const ctx = canvas.getContext("2d", { alpha: false })!;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "medium";

      const fps = exportFps;
      const runDuration = first5sOnly ? Math.min(5.0, project.duration) : project.duration;
      const totalFrames = Math.max(1, Math.ceil(runDuration * fps));
      const BATCH_SIZE = 24;

      // Auto-carve a 0.45s silence bed before any beat marked isMostPersonal
      const silenceRanges = project.segments
        .filter((s) => s.slots?.isMostPersonal === "true" && s.start > 0.2)
        .map((s) => ({ start: Math.max(0, s.start - 0.45), end: s.start }));

      setStageLabel("Starting live FFmpeg pipe...");
      const videoAudioClips = collectVideoAudioClips(project);
      const init = await api.exportStreamInit(
        fps,
        project.audioUrl,
        runDuration,
        project.audioClips,
        videoAudioClips,
        duckMusic,
        normalizeLoudness,
        silenceRanges
      );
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
      setLastFilename(result.downloadUrl.split("/").pop() || null);
      setStageLabel(`Done · ${result.framesWritten} frames · ${(result.sizeBytes / 1024 / 1024).toFixed(2)} MB`);
      setBatchExports((prev) => [
        { label: `${targetW}×${targetH} @ ${fps}fps`, url: result.downloadUrl, sizeMb: (result.sizeBytes / 1024 / 1024).toFixed(2) },
        ...prev.slice(0, 4),
      ]);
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
            <select disabled={running} value={resScale} onChange={(e) => setResScale(e.target.value as "full" | "720p" | "540p")}>
              <option value="full">Full ({project.aspect.width}×{project.aspect.height})</option>
              <option value="720p">Fast 720p ({Math.max(240, Math.round(((project.aspect.width / Math.max(1, project.aspect.height)) * 720) / 2) * 2)}×720)</option>
              <option value="540p">Draft 540p ({Math.max(240, Math.round(((project.aspect.width / Math.max(1, project.aspect.height)) * 540) / 2) * 2)}×540)</option>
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
        <label className="chk" style={{ fontSize: 11.5 }}>
          <input type="checkbox" checked={duckMusic} onChange={(e) => setDuckMusic(e.target.checked)} disabled={running} />
          Auto-duck background music under voiceover (includes unmuted video-layer audio)
        </label>
        <div className="field-row">
          <label className="chk" style={{ fontSize: 11.5 }}>
            <input type="checkbox" checked={normalizeLoudness} onChange={(e) => setNormalizeLoudness(e.target.checked)} disabled={running} />
            Normalize to −14 LUFS (peaks &lt; −1 dB)
          </label>
          <label className="chk" style={{ fontSize: 11.5 }}>
            <input type="checkbox" checked={first5sOnly} onChange={(e) => setFirst5sOnly(e.target.checked)} disabled={running} />
            Start Small: First 5s only
          </label>
        </div>
        {batchExports.length > 1 && (
          <div className="section" style={{ gap: 4 }}>
            <span className="hint">Recent renders this session:</span>
            {batchExports.map((b) => (
              <div key={b.url} style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
                <span>{b.label} ({b.sizeMb} MB)</span>
                <a href={b.url} download>Download</a>
              </div>
            ))}
          </div>
        )}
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
          <div className="section" style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            <span className="hint">Encoded with <strong>{encoderUsed}</strong></span>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {lastFilename && onOpenChecker && (
                <button onClick={() => onOpenChecker(`/media/exports/${lastFilename}`)}>Run Checker QA</button>
              )}
              {lastFilename && onOpenCompare && (
                <button onClick={() => onOpenCompare(`/media/exports/${lastFilename}`)}>RAW vs EDITED</button>
              )}
              <a href={downloadUrl} download>
                <button className="primary"><Download size={13} /> Download MP4</button>
              </a>
            </div>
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
          <button
            disabled={running || !backendOnline}
            title="Queue 9:16, 16:9, and 1:1 renders sequentially"
            onClick={async () => {
              const queue = [
                { label: "9:16", width: 1080, height: 1920 },
                { label: "16:9", width: 1920, height: 1080 },
                { label: "1:1", width: 1080, height: 1080 },
              ];
              for (const q of queue) {
                if (cancelRef.current) break;
                await runExport(q);
              }
            }}
          >
            Batch 3 Formats
          </button>
          <button className="primary" disabled={running || !backendOnline} onClick={() => runExport()}>
            {running ? "Streaming..." : "Start MP4 Render"}
          </button>
        </div>
      </div>
    </div>
  );
};
