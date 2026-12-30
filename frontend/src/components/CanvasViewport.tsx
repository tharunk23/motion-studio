import React, { useEffect, useMemo, useRef, useState } from "react";
import { computeArrowGeometry } from "../engine/arrows";
import {
  buildMediaFilterCss,
  evaluateTransition,
  normalizeMediaFilter,
  transitionToCss,
} from "../engine/effects";
import { evaluateLayerAtTime } from "../engine/evaluator";
import { computeCompoundBoundsPx, estimateLayerBoxPx } from "../engine/geometry";
import {
  createCinemaCaches,
  getCinemaHitBoxes,
  renderCinemaKeyArtFrame,
  type CinemaHitRect,
} from "../engine/cinemaRenderer";
import { collectMonoKitUrls } from "../engine/monoKitDefaults";
import {
  createMonoKitCaches,
  getMonoKitHitBoxes,
  renderMonoKitFrame,
  type MonoKitHitRect,
} from "../engine/monoKitRenderer";
import {
  createNewsCaches,
  getNewsHitBoxes,
  renderNewsExplainerFrame,
  type NewsHitRect,
} from "../engine/newsRenderer";
import {
  createPosterCaches,
  getPosterHitBoxes,
  renderLegacyPosterFrame,
  type PosterHitRect,
} from "../engine/posterRenderer";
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
  createNewsReportCaches,
  getNewsReportHitBoxes,
  renderNewsReportFrame,
  type NewsReportHitRect,
} from "../engine/newsReportRenderer";
import {
  createPrismCaches,
  getPrismHitBoxes,
  renderPrismColumnsFrame,
  type PrismHitRect,
} from "../engine/prismRenderer";
import {
  createScarletCaches,
  getScarletHitBoxes,
  renderScarletLetterboxFrame,
  type ScarletHitRect,
} from "../engine/scarletRenderer";
import {
  computeImageSizePx,
  computeShapeSizePx,
  computeTextMetricsPx,
  computeVideoSizePx,
  getResponsiveMetrics,
  mapLayerPosPx,
} from "../engine/responsive";
import { useProjectStore } from "../store/projectStore";
import type { Layer, Transform } from "../types/scene";

const SyncedVideo: React.FC<{
  layer: Layer;
  segStart: number;
  segEnd: number;
  currentTime: number;
  isPlaying: boolean;
}> = ({ layer, segStart, segEnd, currentTime, isPlaying }) => {
  const ref = useRef<HTMLVideoElement>(null);
  const v = layer.video!;
  const segDur = Math.max(0.05, segEnd - segStart);
  const layerStartAbs = segStart + layer.start * segDur;
  const rel = Math.max(0, currentTime - layerStartAbs) * (v.playbackRate || 1);
  const srcStart = Math.max(0, v.sourceStart || 0);
  const srcEnd = v.sourceEnd && v.sourceEnd > srcStart ? v.sourceEnd : null;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.muted = !isPlaying || v.muted;
    el.volume = Math.max(0, Math.min(1, v.volume ?? 1));
    el.playbackRate = Math.max(0.25, Math.min(4, v.playbackRate || 1));

    let target = srcStart + rel;
    if (srcEnd !== null) {
      const span = Math.max(0.05, srcEnd - srcStart);
      if (v.loop) target = srcStart + (rel % span);
      else target = Math.min(srcEnd, target);
    } else if (v.loop && Number.isFinite(el.duration) && el.duration > 0.1) {
      target = srcStart + (rel % Math.max(0.1, el.duration - srcStart));
    }

    if (el.readyState >= 1 && Math.abs(el.currentTime - target) > (isPlaying ? 0.35 : 0.04)) {
      try {
        el.currentTime = target;
      } catch {
        /* ignore while buffering */
      }
    }
    if (isPlaying && el.paused) {
      el.play().catch(() => { });
    } else if (!isPlaying && !el.paused) {
      el.pause();
    }
  }, [currentTime, isPlaying, rel, srcStart, srcEnd, v.loop, v.muted, v.volume, v.playbackRate, v.url]);

  const filters = buildMediaFilterCss(normalizeMediaFilter(v));

  return (
    <video
      ref={ref}
      src={v.url}
      playsInline
      preload="auto"
      muted={!isPlaying || v.muted}
      loop={v.loop}
      style={{
        width: "100%",
        height: "100%",
        objectFit: v.fit || "cover",
        filter: filters !== "none" ? filters : undefined,
        transform: v.flipX ? "scaleX(-1)" : undefined,
        pointerEvents: "none",
      }}
    />
  );
};

export const CanvasViewport: React.FC = () => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState({ w: 420, h: 680 });
  const {
    project, currentTime, isPlaying, activeSegmentId, selectedLayerIds, selectedPosterEl, selectedNewsEl, selectedCinemaEl, selectedScarletEl, selectedPrismEl, selectedNewsReportEl, selectedMonoKitElId,
    selectLayer, selectPosterEl, selectNewsEl, selectCinemaEl, selectScarletEl, selectPrismEl, selectNewsReportEl, selectMonoKitEl, updateLayer, updatePosterConfig, updateNewsConfig, updateCinemaConfig, updateScarletConfig, updatePrismConfig, updateNewsReportConfig, updateMonoKitConfig,
    addImageLayerFromAsset, addVideoLayer, setStatus,
  } = useProjectStore();
  const posterCanvasRef = useRef<HTMLCanvasElement>(null);
  const posterImgsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const posterCachesRef = useRef(createPosterCaches());
  const newsCanvasRef = useRef<HTMLCanvasElement>(null);
  const newsImgsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const newsCachesRef = useRef(createNewsCaches());
  const cinemaCanvasRef = useRef<HTMLCanvasElement>(null);
  const cinemaImgsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const cinemaCachesRef = useRef(createCinemaCaches());
  const scarletCanvasRef = useRef<HTMLCanvasElement>(null);
  const scarletImgsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const scarletCachesRef = useRef(createScarletCaches());
  const prismCanvasRef = useRef<HTMLCanvasElement>(null);
  const prismImgsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const prismCachesRef = useRef(createPrismCaches());
  const nrCanvasRef = useRef<HTMLCanvasElement>(null);
  const nrImgsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const nrCachesRef = useRef(createNewsReportCaches());
  const monoKitCanvasRef = useRef<HTMLCanvasElement>(null);
  const monoKitImgsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const monoKitCachesRef = useRef(createMonoKitCaches());
  const [posterImgTick, setPosterImgTick] = useState(0);
  const [hoverPosterEl, setHoverPosterEl] = useState<PosterHitRect["key"] | null>(null);
  const [hoverNewsEl, setHoverNewsEl] = useState<NewsHitRect["key"] | null>(null);
  const [hoverCinemaEl, setHoverCinemaEl] = useState<CinemaHitRect["key"] | null>(null);
  const [hoverScarletEl, setHoverScarletEl] = useState<ScarletHitRect["key"] | null>(null);
  const [hoverPrismEl, setHoverPrismEl] = useState<PrismHitRect["key"] | null>(null);
  const [hoverNrEl, setHoverNrEl] = useState<NewsReportHitRect["key"] | null>(null);
  const [hoverMonoKitEl, setHoverMonoKitEl] = useState<string | null>(null);
  const [posterDragBadge, setPosterDragBadge] = useState<string | null>(null);
  const nrDragRef = useRef<{
    key: NewsReportHitRect["key"];
    mode: "move" | "resize" | "resizeW" | "resizeH";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origScale: number;
    segId: string;
  } | null>(null);
  const prismDragRef = useRef<{
    key: PrismHitRect["key"];
    mode: "move" | "resize" | "resizeW" | "resizeH";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origScale: number;
    segId: string;
  } | null>(null);
  const scarletDragRef = useRef<{
    key: ScarletHitRect["key"];
    mode: "move" | "resize" | "resizeW" | "resizeH";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origScale: number;
    segId: string;
  } | null>(null);
  const monoKitDragRef = useRef<{
    id: string;
    kind: MonoKitHitRect["kind"];
    mode: "move" | "resize" | "resizeW" | "resizeH";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origScale: number;
    segId: string;
  } | null>(null);
  const cinemaDragRef = useRef<{
    key: CinemaHitRect["key"];
    mode: "move" | "resize" | "resizeW" | "resizeH";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origScale: number;
    segId: string;
  } | null>(null);
  const newsDragRef = useRef<{
    key: NewsHitRect["key"];
    mode: "move" | "resize" | "resizeW" | "resizeH";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origScale: number;
    segId: string;
  } | null>(null);
  const [showSafeArea, setShowSafeArea] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [stageZoom, setStageZoom] = useState<"fit" | 0.5 | 1 | 1.5 | 2>("fit");
  const [previewQual, setPreviewQual] = useState<1 | 0.5>(1);
  const [inlineEdit, setInlineEdit] = useState<{ kind: "layer" | "posterHeading" | "posterQuote" | "newsHeading" | "newsSub" | "cinemaTitle" | "scarletMain" | "scarletSub" | "prismHeading" | "prismSub" | "nrHeading" | "nrSub" | "monoKitText" | "monoKitBullets"; id: string; value: string; x: number; y: number; w: number; fontPx: number; color: string } | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const posterDragRef = useRef<{
    key: PosterHitRect["key"];
    mode: "move" | "resize" | "resizeW" | "resizeH";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origScale: number;
    segId: string;
  } | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setBoxSize({ w: Math.max(180, r.width - 36), h: Math.max(180, r.height - 52) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitScale = useMemo(() => {
    return Math.min(boxSize.w / project.aspect.width, boxSize.h / project.aspect.height);
  }, [boxSize, project.aspect]);
  const scale = stageZoom === "fit" ? fitScale : stageZoom * Math.min(1, fitScale * 1.15);

  const stageW = Math.round(project.aspect.width * scale);
  const stageH = Math.round(project.aspect.height * scale);
  const metrics = useMemo(() => getResponsiveMetrics(stageW, stageH), [stageW, stageH]);
  const unitScale = metrics.unitW / 1080;

  const activeIdx = project.segments.findIndex((s) => currentTime >= s.start && currentTime <= s.end);
  const fallbackIdx = project.segments.findIndex((s) => s.id === activeSegmentId);
  const segIdx = activeIdx >= 0 ? activeIdx : fallbackIdx >= 0 ? fallbackIdx : 0;
  const activeSeg = project.segments[segIdx];
  const prevSeg = segIdx > 0 ? project.segments[segIdx - 1] : null;
  const nextSeg = segIdx >= 0 && segIdx < project.segments.length - 1 ? project.segments[segIdx + 1] : null;

  const localT = activeSeg
    ? Math.max(0, Math.min(1, (currentTime - activeSeg.start) / Math.max(0.05, activeSeg.end - activeSeg.start)))
    : 0;

  // Compute live transition state (0..5s clamped safely to segment duration)
  const segDur = activeSeg ? Math.max(0.1, activeSeg.end - activeSeg.start) : 1;
  const tIn = activeSeg?.transitionIn;
  const tInDur = tIn && tIn.type !== "none" ? Math.min(segDur, Math.max(0, Math.min(5, tIn.duration || 0))) : 0;
  const inTransitionActive = Boolean(activeSeg && tIn && tIn.type !== "none" && tInDur > 0.01 && currentTime - activeSeg.start < tInDur);
  const inProgress = inTransitionActive && activeSeg ? (currentTime - activeSeg.start) / tInDur : 1;

  const tOut = activeSeg?.transitionOut;
  const tOutDur = tOut && tOut.type !== "none" ? Math.min(segDur, Math.max(0, Math.min(5, tOut.duration || 0))) : 0;
  const outTransitionActive = Boolean(activeSeg && tOut && tOut.type !== "none" && tOutDur > 0.01 && activeSeg.end - currentTime < tOutDur);
  const outProgress = outTransitionActive && activeSeg ? 1 - (activeSeg.end - currentTime) / tOutDur : 0;

  const activeTrans = inTransitionActive
    ? evaluateTransition(tIn!.type, inProgress, "in", tIn!.easing)
    : outTransitionActive
      ? evaluateTransition(tOut!.type, outProgress, "out", tOut!.easing)
      : null;
  const isPushSlide = inTransitionActive && Boolean(tIn?.type?.startsWith("slide"));
  const underTrans = isPushSlide && tIn ? evaluateTransition(tIn.type, inProgress, "out", tIn.easing) : null;

  // Preload poster images whenever URLs change
  const pCfg = activeSeg?.posterConfig || null;
  const posterUrlsKey = pCfg
    ? `${pCfg.images.main}|${pCfg.images.rectLeft}|${pCfg.images.rectRightTop}|${pCfg.images.rectRightBottom}`
    : "";
  useEffect(() => {
    if (!pCfg) return;
    const urls = [pCfg.images.main, pCfg.images.rectLeft, pCfg.images.rectRightTop, pCfg.images.rectRightBottom].filter(Boolean);
    let alive = true;
    urls.forEach((url) => {
      if (posterImgsRef.current.has(url)) return;
      const im = new Image();
      im.crossOrigin = "anonymous";
      im.onload = () => {
        if (!alive) return;
        posterImgsRef.current.set(url, im);
        setPosterImgTick((n) => n + 1);
      };
      im.src = url;
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posterUrlsKey]);

  // Draw live Legacy Movie Poster canvas frame (respects previewQual Full / 1/2)
  useEffect(() => {
    if (!pCfg || !activeSeg || !posterCanvasRef.current) return;
    const cvs = posterCanvasRef.current;
    const rw = Math.max(160, Math.round(stageW * previewQual));
    const rh = Math.max(160, Math.round(stageH * previewQual));
    if (cvs.width !== rw || cvs.height !== rh) {
      cvs.width = rw;
      cvs.height = rh;
    }
    const ctx = cvs.getContext("2d");
    if (!ctx) return;
    const rawSec = Math.max(0, currentTime - activeSeg.start);
    const segDur = Math.max(0.05, activeSeg.end - activeSeg.start);
    const localSec = remapPosterTime(rawSec, segDur, pCfg);
    document.fonts.ready.then(() => {
      renderLegacyPosterFrame(ctx, rw, rh, pCfg, localSec, posterImgsRef.current, posterCachesRef.current);
    });
    renderLegacyPosterFrame(ctx, rw, rh, pCfg, localSec, posterImgsRef.current, posterCachesRef.current);
  }, [pCfg, activeSeg, stageW, stageH, currentTime, posterImgTick, previewQual]);

  const startPosterDrag = (e: React.PointerEvent, box: PosterHitRect, mode: "move" | "resize" | "resizeW" | "resizeH") => {
    if (!activeSeg || !pCfg) return;
    e.stopPropagation();
    selectPosterEl(box.key);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    let origX = 0.5, origY = 0.5, origW = 0.25, origH = 0.25, origScale = 1;
    if (box.key === "main" || box.key === "rectLeft" || box.key === "rectRightTop" || box.key === "rectRightBottom") {
      origX = pCfg.layout[box.key].x;
      origY = pCfg.layout[box.key].y;
      origW = pCfg.layout[box.key].w;
      origH = pCfg.layout[box.key].h;
      origScale = pCfg.layout[box.key].scale;
    } else if (box.key === "heading") {
      origX = pCfg.layout.heading.x; origY = pCfg.layout.heading.y; origScale = pCfg.text.headingSize;
    } else if (box.key === "quote") {
      origX = pCfg.layout.quote.x; origY = pCfg.layout.quote.y; origScale = pCfg.text.quoteSize;
    } else if (box.key === "icon") {
      origX = pCfg.layout.icon.x; origY = pCfg.layout.icon.y; origScale = pCfg.text.iconSize;
    }
    posterDragRef.current = {
      key: box.key, mode, startX: e.clientX, startY: e.clientY, origX, origY, origW, origH, origScale, segId: activeSeg.id,
    };
  };

  const handlePosterPointerMove = (e: React.PointerEvent) => {
    const pd = posterDragRef.current;
    if (!pd) return false;
    const dx = e.clientX - pd.startX;
    const dy = e.clientY - pd.startY;
    updatePosterConfig(pd.segId, (cfg) => {
      if (pd.mode === "move") {
        const nx = Number(Math.max(0.03, Math.min(0.97, pd.origX + dx / Math.max(1, stageW))).toFixed(4));
        const ny = Number(Math.max(0.03, Math.min(0.97, pd.origY + dy / Math.max(1, stageH))).toFixed(4));
        if (pd.key === "main" || pd.key === "rectLeft" || pd.key === "rectRightTop" || pd.key === "rectRightBottom") {
          cfg.layout[pd.key] = { ...cfg.layout[pd.key], x: nx, y: ny };
        } else {
          cfg.layout[pd.key] = { x: nx, y: ny };
        }
        setPosterDragBadge(`${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%`);
      } else if (pd.mode === "resizeW" && (pd.key === "main" || pd.key === "rectLeft" || pd.key === "rectRightTop" || pd.key === "rectRightBottom")) {
        const nw = Number(Math.max(0.06, Math.min(0.95, pd.origW + (dx * 2) / Math.max(1, stageW * pd.origScale))).toFixed(3));
        cfg.layout[pd.key] = { ...cfg.layout[pd.key], w: nw };
        setPosterDragBadge(`W ${Math.round(nw * pd.origScale * 100)}%`);
      } else if (pd.mode === "resizeH" && (pd.key === "main" || pd.key === "rectLeft" || pd.key === "rectRightTop" || pd.key === "rectRightBottom")) {
        const nh = Number(Math.max(0.06, Math.min(0.98, pd.origH + (dy * 2) / Math.max(1, stageH * pd.origScale))).toFixed(3));
        cfg.layout[pd.key] = { ...cfg.layout[pd.key], h: nh };
        setPosterDragBadge(`H ${Math.round(nh * pd.origScale * 100)}%`);
      } else {
        const ns = Number(Math.max(0.3, Math.min(2.6, pd.origScale * (1 + (dx + dy) / 200))).toFixed(3));
        if (pd.key === "main" || pd.key === "rectLeft" || pd.key === "rectRightTop" || pd.key === "rectRightBottom") {
          cfg.layout[pd.key] = { ...cfg.layout[pd.key], scale: ns };
        } else if (pd.key === "heading") {
          cfg.text.headingSize = ns;
        } else if (pd.key === "quote") {
          cfg.text.quoteSize = ns;
        } else if (pd.key === "icon") {
          cfg.text.iconSize = ns;
        }
        setPosterDragBadge(`Size ${Math.round(ns * 100)}%`);
      }
      return cfg;
    }, false);
    return true;
  };

  const dragState = useRef<{
    mode: "move" | "resize" | "resizeX" | "resizeY" | "rotate";
    segId: string;
    layerId: string;
    startX: number;
    startY: number;
    orig: Transform;
    origKf: Layer["keyframes"];
    origShape?: Layer["shape"];
    origImage?: Layer["image"];
    origVideo?: Layer["video"];
    origText?: Layer["text"];
    cxPx: number;
    cyPx: number;
  } | null>(null);

  const startDrag = (
    e: React.PointerEvent,
    mode: "move" | "resize" | "resizeX" | "resizeY" | "rotate",
    layer: Layer,
    evalT: Transform
  ) => {
    if (!activeSeg || layer.locked) return;
    e.stopPropagation();
    selectLayer(layer.id, e.shiftKey);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragState.current = {
      mode,
      segId: activeSeg.id,
      layerId: layer.id,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...layer.transform },
      origKf: JSON.parse(JSON.stringify(layer.keyframes || {})),
      origShape: layer.shape ? { ...layer.shape } : undefined,
      origImage: layer.image ? { ...layer.image } : undefined,
      origVideo: layer.video ? { ...layer.video } : undefined,
      origText: layer.text ? { ...layer.text } : undefined,
      cxPx: evalT.x * stageW,
      cyPx: evalT.y * stageH,
    };
  };

  // Preload News Explainer images whenever URLs change
  const nCfg = activeSeg?.newsConfig || null;
  const newsUrlsKey = nCfg ? `${nCfg.images.main}|${nCfg.images.secondary}` : "";
  useEffect(() => {
    if (!nCfg) return;
    [nCfg.images.main, nCfg.images.secondary].filter(Boolean).forEach((url) => {
      if (newsImgsRef.current.has(url)) return;
      const im = new Image();
      im.crossOrigin = "anonymous";
      im.onload = () => {
        newsImgsRef.current.set(url, im);
        setPosterImgTick((n) => n + 1);
      };
      im.src = url;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newsUrlsKey]);

  // Draw live News Explainer canvas frame (respects previewQual Full / 1/2)
  useEffect(() => {
    if (!nCfg || !activeSeg || !newsCanvasRef.current) return;
    const cvs = newsCanvasRef.current;
    const rw = Math.max(160, Math.round(stageW * previewQual));
    const rh = Math.max(160, Math.round(stageH * previewQual));
    if (cvs.width !== rw || cvs.height !== rh) { cvs.width = rw; cvs.height = rh; }
    const ctx = cvs.getContext("2d");
    if (!ctx) return;
    const rawSec = Math.max(0, currentTime - activeSeg.start);
    const segDur = Math.max(0.05, activeSeg.end - activeSeg.start);
    const localSec = remapNewsTime(rawSec, segDur, nCfg);
    document.fonts.ready.then(() => {
      renderNewsExplainerFrame(ctx, rw, rh, nCfg, localSec, newsImgsRef.current, newsCachesRef.current);
    });
    renderNewsExplainerFrame(ctx, rw, rh, nCfg, localSec, newsImgsRef.current, newsCachesRef.current);
  }, [nCfg, activeSeg, stageW, stageH, currentTime, posterImgTick, previewQual]);

  const startNewsDrag = (e: React.PointerEvent, box: NewsHitRect, mode: "move" | "resize" | "resizeW" | "resizeH") => {
    if (!activeSeg || !nCfg) return;
    e.stopPropagation();
    selectNewsEl(box.key);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    let origX = 0.5, origY = 0.5, origW = 0.3, origH = 0.3, origScale = 1;
    if (box.key === "main" || box.key === "secondary") {
      origX = nCfg.layout[box.key].x; origY = nCfg.layout[box.key].y;
      origW = nCfg.layout[box.key].w; origH = nCfg.layout[box.key].h; origScale = nCfg.layout[box.key].scale;
    } else if (box.key === "heading") {
      origX = nCfg.layout.heading.x; origY = nCfg.layout.heading.y; origScale = nCfg.text.headingSize;
    } else {
      origX = nCfg.layout.subheading.x; origY = nCfg.layout.subheading.y; origScale = nCfg.text.subheadingSize;
    }
    newsDragRef.current = { key: box.key, mode, startX: e.clientX, startY: e.clientY, origX, origY, origW, origH, origScale, segId: activeSeg.id };
  };

  const handleNewsPointerMove = (e: React.PointerEvent) => {
    const nd = newsDragRef.current;
    if (!nd) return false;
    const dx = e.clientX - nd.startX;
    const dy = e.clientY - nd.startY;
    updateNewsConfig(nd.segId, (cfg) => {
      if (nd.mode === "move") {
        const nx = Number(Math.max(0.03, Math.min(0.97, nd.origX + dx / Math.max(1, stageW))).toFixed(4));
        const ny = Number(Math.max(0.03, Math.min(0.97, nd.origY + dy / Math.max(1, stageH))).toFixed(4));
        if (nd.key === "main" || nd.key === "secondary") cfg.layout[nd.key] = { ...cfg.layout[nd.key], x: nx, y: ny };
        else cfg.layout[nd.key] = { x: nx, y: ny };
        setPosterDragBadge(`${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%`);
      } else if (nd.mode === "resizeW" && (nd.key === "main" || nd.key === "secondary")) {
        const nw = Number(Math.max(0.08, Math.min(1.1, nd.origW + (dx * 2) / Math.max(1, stageW * nd.origScale))).toFixed(3));
        cfg.layout[nd.key] = { ...cfg.layout[nd.key], w: nw };
        setPosterDragBadge(`W ${Math.round(nw * nd.origScale * 100)}%`);
      } else if (nd.mode === "resizeH" && (nd.key === "main" || nd.key === "secondary")) {
        const nh = Number(Math.max(0.1, Math.min(1.25, nd.origH + (dy * 2) / Math.max(1, stageH * nd.origScale))).toFixed(3));
        cfg.layout[nd.key] = { ...cfg.layout[nd.key], h: nh };
        setPosterDragBadge(`H ${Math.round(nh * nd.origScale * 100)}%`);
      } else {
        const ns = Number(Math.max(0.35, Math.min(2.4, nd.origScale * (1 + (dx + dy) / 200))).toFixed(3));
        if (nd.key === "main" || nd.key === "secondary") cfg.layout[nd.key] = { ...cfg.layout[nd.key], scale: ns };
        else if (nd.key === "heading") cfg.text.headingSize = ns;
        else cfg.text.subheadingSize = ns;
        setPosterDragBadge(`Size ${Math.round(ns * 100)}%`);
      }
      return cfg;
    }, false);
    return true;
  };

  // Preload Cinema Key-Art images
  const cCfg = activeSeg?.cinemaConfig || null;
  const cinemaUrlsKey = cCfg ? `${cCfg.background.url}|${cCfg.subjects.urlA}|${cCfg.subjects.urlB}` : "";
  useEffect(() => {
    if (!cCfg) return;
    [cCfg.background.url, cCfg.subjects.urlA, cCfg.subjects.urlB].filter(Boolean).forEach((url) => {
      if (cinemaImgsRef.current.has(url)) return;
      const im = new Image();
      im.crossOrigin = "anonymous";
      im.onload = () => {
        cinemaImgsRef.current.set(url, im);
        setPosterImgTick((n) => n + 1);
      };
      im.src = url;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cinemaUrlsKey]);

  // Draw live Cinema Key-Art canvas frame (respects previewQual Full / 1/2)
  useEffect(() => {
    if (!cCfg || !activeSeg || !cinemaCanvasRef.current) return;
    const cvs = cinemaCanvasRef.current;
    const rw = Math.max(160, Math.round(stageW * previewQual));
    const rh = Math.max(160, Math.round(stageH * previewQual));
    if (cvs.width !== rw || cvs.height !== rh) { cvs.width = rw; cvs.height = rh; }
    const ctx = cvs.getContext("2d");
    if (!ctx) return;
    const rawSec = Math.max(0, currentTime - activeSeg.start);
    const segDur = Math.max(0.05, activeSeg.end - activeSeg.start);
    const localSec = remapCinemaTime(rawSec, segDur, cCfg);
    document.fonts.ready.then(() => {
      renderCinemaKeyArtFrame(ctx, rw, rh, cCfg, localSec, cinemaImgsRef.current, cinemaCachesRef.current);
    });
    renderCinemaKeyArtFrame(ctx, rw, rh, cCfg, localSec, cinemaImgsRef.current, cinemaCachesRef.current);
  }, [cCfg, activeSeg, stageW, stageH, currentTime, posterImgTick, previewQual]);

  const startCinemaDrag = (e: React.PointerEvent, box: CinemaHitRect, mode: "move" | "resize" | "resizeW" | "resizeH") => {
    if (!activeSeg || !cCfg) return;
    e.stopPropagation();
    selectCinemaEl(box.key);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    let origX = 0.5, origY = 0.5, origW = 0.3, origH = 0.3, origScale = 1;
    if (box.key === "subjectA" || box.key === "subjectB") {
      const slotKey = cCfg.subjects.swapPositions ? (box.key === "subjectA" ? "subjectB" : "subjectA") : box.key;
      origX = cCfg.layout[slotKey].x; origY = cCfg.layout[slotKey].y;
      origW = cCfg.layout[slotKey].w; origH = cCfg.layout[slotKey].h; origScale = cCfg.layout[slotKey].scale;
    } else if (box.key === "banner") {
      origX = 0.5; origY = cCfg.banner.posY; origW = cCfg.banner.width; origH = cCfg.banner.height;
    } else {
      origX = cCfg.layout.title.x; origY = cCfg.layout.title.y; origScale = cCfg.text.fontSize;
    }
    cinemaDragRef.current = { key: box.key, mode, startX: e.clientX, startY: e.clientY, origX, origY, origW, origH, origScale, segId: activeSeg.id };
  };

  const handleCinemaPointerMove = (e: React.PointerEvent) => {
    const cd = cinemaDragRef.current;
    if (!cd) return false;
    const dx = e.clientX - cd.startX;
    const dy = e.clientY - cd.startY;
    updateCinemaConfig(cd.segId, (cfg) => {
      if (cd.mode === "move") {
        let nx = Number(Math.max(0.03, Math.min(0.97, cd.origX + dx / Math.max(1, stageW))).toFixed(4));
        let ny = Number(Math.max(0.03, Math.min(0.97, cd.origY + dy / Math.max(1, stageH))).toFixed(4));
        if (Math.abs(nx - 0.5) < 0.012) nx = 0.5;
        if (Math.abs(ny - 0.5) < 0.012) ny = 0.5;
        if (cd.key === "subjectA" || cd.key === "subjectB") {
          const slotKey = cfg.subjects.swapPositions ? (cd.key === "subjectA" ? "subjectB" : "subjectA") : cd.key;
          cfg.layout[slotKey] = { ...cfg.layout[slotKey], x: nx, y: ny };
        } else if (cd.key === "banner") {
          cfg.banner.posY = ny;
        } else {
          cfg.layout.title = { x: nx, y: ny };
        }
        setPosterDragBadge(`${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%`);
      } else if (cd.mode === "resizeW") {
        const nw = Number(Math.max(0.1, Math.min(1.05, cd.origW + (dx * 2) / Math.max(1, stageW * cd.origScale))).toFixed(3));
        if (cd.key === "banner") cfg.banner.width = nw;
        else if (cd.key === "subjectA" || cd.key === "subjectB") {
          const slotKey = cfg.subjects.swapPositions ? (cd.key === "subjectA" ? "subjectB" : "subjectA") : cd.key;
          cfg.layout[slotKey] = { ...cfg.layout[slotKey], w: nw };
        }
        setPosterDragBadge(`W ${Math.round(nw * cd.origScale * 100)}%`);
      } else if (cd.mode === "resizeH") {
        const nh = Number(Math.max(0.1, Math.min(1.2, cd.origH + (dy * 2) / Math.max(1, stageH * cd.origScale))).toFixed(3));
        if (cd.key === "banner") cfg.banner.height = nh;
        else if (cd.key === "subjectA" || cd.key === "subjectB") {
          const slotKey = cfg.subjects.swapPositions ? (cd.key === "subjectA" ? "subjectB" : "subjectA") : cd.key;
          cfg.layout[slotKey] = { ...cfg.layout[slotKey], h: nh };
        }
        setPosterDragBadge(`H ${Math.round(nh * cd.origScale * 100)}%`);
      } else {
        const ns = Number(Math.max(0.35, Math.min(2.4, cd.origScale * (1 + (dx + dy) / 200))).toFixed(3));
        if (cd.key === "subjectA" || cd.key === "subjectB") {
          const slotKey = cfg.subjects.swapPositions ? (cd.key === "subjectA" ? "subjectB" : "subjectA") : cd.key;
          cfg.layout[slotKey] = { ...cfg.layout[slotKey], scale: ns };
        } else if (cd.key === "title") {
          cfg.text.fontSize = ns;
        } else if (cd.key === "banner") {
          cfg.banner.height = Number(Math.max(0.14, Math.min(0.65, cd.origH * (ns / cd.origScale))).toFixed(3));
        }
        setPosterDragBadge(`Size ${Math.round(ns * 100)}%`);
      }
      return cfg;
    }, false);
    return true;
  };

  // Preload universal JSON-driven Minimalist Kit assets
  const mkCfg = activeSeg?.monoKitConfig || null;
  const monoKitUrlsKey = mkCfg ? collectMonoKitUrls(mkCfg).join("|") : "";
  useEffect(() => {
    if (!mkCfg) return;
    collectMonoKitUrls(mkCfg).filter(Boolean).forEach((url) => {
      if (monoKitImgsRef.current.has(url)) return;
      const im = new Image();
      im.crossOrigin = "anonymous";
      im.onload = () => {
        monoKitImgsRef.current.set(url, im);
        setPosterImgTick((n) => n + 1);
      };
      im.src = url;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monoKitUrlsKey]);

  // Draw live Minimalist Kit canvas frame (with lossless In/Hold/Out auto-fit)
  useEffect(() => {
    if (!mkCfg || !activeSeg || !monoKitCanvasRef.current) return;
    const cvs = monoKitCanvasRef.current;
    const rw = Math.max(160, Math.round(stageW * previewQual));
    const rh = Math.max(160, Math.round(stageH * previewQual));
    if (cvs.width !== rw || cvs.height !== rh) { cvs.width = rw; cvs.height = rh; }
    const ctx = cvs.getContext("2d");
    if (!ctx) return;
    const rawSec = Math.max(0, currentTime - activeSeg.start);
    const segDur = Math.max(0.05, activeSeg.end - activeSeg.start);
    const localSec = remapMonoKitTime(rawSec, segDur, mkCfg);
    document.fonts.ready.then(() => {
      renderMonoKitFrame(ctx, rw, rh, mkCfg, localSec, monoKitImgsRef.current, monoKitCachesRef.current);
    });
    renderMonoKitFrame(ctx, rw, rh, mkCfg, localSec, monoKitImgsRef.current, monoKitCachesRef.current);
  }, [mkCfg, activeSeg, stageW, stageH, currentTime, posterImgTick, previewQual]);

  const startMonoKitDrag = (e: React.PointerEvent, box: MonoKitHitRect, mode: "move" | "resize" | "resizeW" | "resizeH") => {
    if (!activeSeg || !mkCfg) return;
    const el = mkCfg.elements.find((x) => x.id === box.id);
    if (!el) return;
    e.stopPropagation();
    selectMonoKitEl(box.id);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    monoKitDragRef.current = {
      id: box.id, kind: box.kind, mode, startX: e.clientX, startY: e.clientY,
      origX: el.layout.x, origY: el.layout.y, origW: el.layout.w, origH: el.layout.h, origScale: el.layout.scale || 1, segId: activeSeg.id,
    };
  };

  const handleMonoKitPointerMove = (e: React.PointerEvent) => {
    const md = monoKitDragRef.current;
    if (!md) return false;
    const dx = e.clientX - md.startX;
    const dy = e.clientY - md.startY;
    updateMonoKitConfig(md.segId, (cfg) => {
      const target = cfg.elements.find((x) => x.id === md.id);
      if (!target) return cfg;
      if (md.mode === "move") {
        let nx = Number(Math.max(0.03, Math.min(0.97, md.origX + dx / Math.max(1, stageW))).toFixed(4));
        let ny = Number(Math.max(0.03, Math.min(0.97, md.origY + dy / Math.max(1, stageH))).toFixed(4));
        if (Math.abs(nx - 0.5) < 0.012) nx = 0.5;
        if (Math.abs(ny - 0.5) < 0.012) ny = 0.5;
        target.layout.x = nx;
        target.layout.y = ny;
        setPosterDragBadge(`${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%`);
      } else if (md.mode === "resizeW" && (md.kind === "image" || md.kind === "shape")) {
        const nw = Number(Math.max(0.1, Math.min(0.96, md.origW + (dx * 2) / Math.max(1, stageW * md.origScale))).toFixed(3));
        target.layout.w = nw;
        setPosterDragBadge(`W ${Math.round(nw * md.origScale * 100)}%`);
      } else if (md.mode === "resizeH" && (md.kind === "image" || md.kind === "shape")) {
        const nh = Number(Math.max(0.08, Math.min(0.96, md.origH + (dy * 2) / Math.max(1, stageH * md.origScale))).toFixed(3));
        target.layout.h = nh;
        setPosterDragBadge(`H ${Math.round(nh * md.origScale * 100)}%`);
      } else {
        const ns = Number(Math.max(0.35, Math.min(2.4, md.origScale * (1 + (dx + dy) / 200))).toFixed(3));
        target.layout.scale = ns;
        setPosterDragBadge(`Size ${Math.round(ns * 100)}%`);
      }
      return cfg;
    }, false);
    return true;
  };

  // Preload Scarlet Letterbox image
  const sCfg = activeSeg?.scarletConfig || null;
  const scarletUrl = sCfg?.image.url || "";
  useEffect(() => {
    if (!sCfg || !scarletUrl || scarletImgsRef.current.has(scarletUrl)) return;
    const im = new Image();
    im.crossOrigin = "anonymous";
    im.onload = () => {
      scarletImgsRef.current.set(scarletUrl, im);
      setPosterImgTick((n) => n + 1);
    };
    im.src = scarletUrl;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scarletUrl]);

  // Draw live Scarlet Letterbox canvas frame
  useEffect(() => {
    if (!sCfg || !activeSeg || !scarletCanvasRef.current) return;
    const cvs = scarletCanvasRef.current;
    const rw = Math.max(160, Math.round(stageW * previewQual));
    const rh = Math.max(160, Math.round(stageH * previewQual));
    if (cvs.width !== rw || cvs.height !== rh) { cvs.width = rw; cvs.height = rh; }
    const ctx = cvs.getContext("2d");
    if (!ctx) return;
    const rawSec = Math.max(0, currentTime - activeSeg.start);
    const segDur = Math.max(0.05, activeSeg.end - activeSeg.start);
    const localSec = remapScarletTime(rawSec, segDur, sCfg);
    document.fonts.ready.then(() => {
      renderScarletLetterboxFrame(ctx, rw, rh, sCfg, localSec, scarletImgsRef.current, scarletCachesRef.current);
    });
    renderScarletLetterboxFrame(ctx, rw, rh, sCfg, localSec, scarletImgsRef.current, scarletCachesRef.current);
  }, [sCfg, activeSeg, stageW, stageH, currentTime, posterImgTick, previewQual]);

  const startScarletDrag = (e: React.PointerEvent, box: ScarletHitRect, mode: "move" | "resize" | "resizeW" | "resizeH") => {
    if (!activeSeg || !sCfg) return;
    e.stopPropagation();
    selectScarletEl(box.key);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    let origX = 0.5, origY = 0.5, origW = 0.5, origH = 0.5, origScale = 1;
    if (box.key === "image") {
      origX = sCfg.layout.image.x; origY = sCfg.layout.image.y; origW = sCfg.layout.image.w; origH = sCfg.layout.image.h; origScale = sCfg.layout.image.scale;
    } else if (box.key === "mainHeading") {
      origX = sCfg.layout.mainHeading.x; origY = sCfg.layout.mainHeading.y; origScale = sCfg.layout.mainHeading.scale;
    } else {
      origX = sCfg.layout.subHeading.x; origY = sCfg.layout.subHeading.y; origScale = sCfg.layout.subHeading.scale;
    }
    scarletDragRef.current = { key: box.key, mode, startX: e.clientX, startY: e.clientY, origX, origY, origW, origH, origScale, segId: activeSeg.id };
  };

  const handleScarletPointerMove = (e: React.PointerEvent) => {
    const sd = scarletDragRef.current;
    if (!sd) return false;
    const dx = e.clientX - sd.startX;
    const dy = e.clientY - sd.startY;
    updateScarletConfig(sd.segId, (cfg) => {
      if (sd.mode === "move") {
        let nx = Number(Math.max(0.05, Math.min(0.95, sd.origX + dx / Math.max(1, stageW))).toFixed(4));
        let ny = Number(Math.max(0.05, Math.min(0.95, sd.origY + dy / Math.max(1, stageH))).toFixed(4));
        if (Math.abs(nx - 0.5) < 0.014) nx = 0.5;
        if (sd.key === "image") cfg.layout.image = { ...cfg.layout.image, x: nx, y: ny };
        else if (sd.key === "mainHeading") cfg.layout.mainHeading = { ...cfg.layout.mainHeading, x: nx, y: ny };
        else cfg.layout.subHeading = { ...cfg.layout.subHeading, x: nx, y: ny };
        setPosterDragBadge(`${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%`);
      } else if (sd.mode === "resizeW" && sd.key === "image") {
        const nw = Number(Math.max(0.15, Math.min(1.4, sd.origW + (dx * 2) / Math.max(1, stageW * sd.origScale))).toFixed(3));
        cfg.layout.image.w = nw;
        setPosterDragBadge(`W ${Math.round(nw * sd.origScale * 100)}%`);
      } else if (sd.mode === "resizeH" && sd.key === "image") {
        const nh = Number(Math.max(0.15, Math.min(1.3, sd.origH + (dy * 2) / Math.max(1, stageH * sd.origScale))).toFixed(3));
        cfg.layout.image.h = nh;
        setPosterDragBadge(`H ${Math.round(nh * sd.origScale * 100)}%`);
      } else {
        const ns = Number(Math.max(0.35, Math.min(2.4, sd.origScale * (1 + (dx + dy) / 200))).toFixed(3));
        if (sd.key === "image") cfg.layout.image.scale = ns;
        else if (sd.key === "mainHeading") cfg.layout.mainHeading.scale = ns;
        else cfg.layout.subHeading.scale = ns;
        setPosterDragBadge(`Size ${Math.round(ns * 100)}%`);
      }
      return cfg;
    }, false);
    return true;
  };

  // Preload Prism Columns images
  const pCfgCol = activeSeg?.prismConfig || null;
  const prismUrlsKey = pCfgCol ? `${pCfgCol.mImg.url}|${pCfgCol.bImg.url}|${pCfgCol.sImg.url}` : "";
  useEffect(() => {
    if (!pCfgCol) return;
    [pCfgCol.mImg.url, pCfgCol.bImg.url, pCfgCol.sImg.url].filter(Boolean).forEach((url) => {
      if (prismImgsRef.current.has(url)) return;
      const im = new Image();
      im.crossOrigin = "anonymous";
      im.onload = () => {
        prismImgsRef.current.set(url, im);
        setPosterImgTick((n) => n + 1);
      };
      im.src = url;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prismUrlsKey]);

  // Draw live Prism Columns canvas frame
  useEffect(() => {
    if (!pCfgCol || !activeSeg || !prismCanvasRef.current) return;
    const cvs = prismCanvasRef.current;
    const rw = Math.max(160, Math.round(stageW * previewQual));
    const rh = Math.max(160, Math.round(stageH * previewQual));
    if (cvs.width !== rw || cvs.height !== rh) { cvs.width = rw; cvs.height = rh; }
    const ctx = cvs.getContext("2d");
    if (!ctx) return;
    const rawSec = Math.max(0, currentTime - activeSeg.start);
    const segDur = Math.max(0.05, activeSeg.end - activeSeg.start);
    const localSec = remapPrismTime(rawSec, segDur, pCfgCol);
    document.fonts.ready.then(() => {
      renderPrismColumnsFrame(ctx, rw, rh, pCfgCol, localSec, prismImgsRef.current, prismCachesRef.current);
    });
    renderPrismColumnsFrame(ctx, rw, rh, pCfgCol, localSec, prismImgsRef.current, prismCachesRef.current);
  }, [pCfgCol, activeSeg, stageW, stageH, currentTime, posterImgTick, previewQual]);

  const startPrismDrag = (e: React.PointerEvent, box: PrismHitRect, mode: "move" | "resize" | "resizeW" | "resizeH") => {
    if (!activeSeg || !pCfgCol) return;
    e.stopPropagation();
    selectPrismEl(box.key);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    let origX = 0.5, origY = 0.5, origW = 0.4, origH = 0.3, origScale = 1;
    if (box.key === "mImg") { origX = pCfgCol.layout.mImg.x; origY = pCfgCol.layout.mImg.y; origW = pCfgCol.layout.mImg.w; origH = pCfgCol.layout.mImg.h; origScale = pCfgCol.layout.mImg.scale; }
    else if (box.key === "sImg") { origX = pCfgCol.sImg.x; origY = pCfgCol.sImg.y; origW = pCfgCol.sImg.w; origH = pCfgCol.sImg.h; origScale = pCfgCol.sImg.scale; }
    else if (box.key === "heading") { origX = pCfgCol.layout.heading.x; origY = pCfgCol.layout.heading.y; origScale = pCfgCol.layout.heading.scale; }
    else { origX = pCfgCol.layout.subHeading.x; origY = pCfgCol.layout.subHeading.y; origScale = pCfgCol.layout.subHeading.scale; }
    prismDragRef.current = { key: box.key, mode, startX: e.clientX, startY: e.clientY, origX, origY, origW, origH, origScale, segId: activeSeg.id };
  };

  const handlePrismPointerMove = (e: React.PointerEvent) => {
    const pd = prismDragRef.current;
    if (!pd) return false;
    const dx = e.clientX - pd.startX;
    const dy = e.clientY - pd.startY;
    updatePrismConfig(pd.segId, (cfg) => {
      if (pd.mode === "move") {
        let nx = Number(Math.max(0.05, Math.min(0.95, pd.origX + dx / Math.max(1, stageW))).toFixed(4));
        let ny = Number(Math.max(0.05, Math.min(0.95, pd.origY + dy / Math.max(1, stageH))).toFixed(4));
        if (Math.abs(nx - 0.5) < 0.014) nx = 0.5;
        if (pd.key === "mImg") cfg.layout.mImg = { ...cfg.layout.mImg, x: nx, y: ny };
        else if (pd.key === "sImg") { cfg.sImg.x = nx; cfg.sImg.y = ny; }
        else if (pd.key === "heading") cfg.layout.heading = { ...cfg.layout.heading, x: nx, y: ny };
        else cfg.layout.subHeading = { ...cfg.layout.subHeading, x: nx, y: ny };
        setPosterDragBadge(`${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%`);
      } else if (pd.mode === "resizeW" && (pd.key === "mImg" || pd.key === "sImg")) {
        const nw = Number(Math.max(0.12, Math.min(1.2, pd.origW + (dx * 2) / Math.max(1, stageW * pd.origScale))).toFixed(3));
        if (pd.key === "mImg") cfg.layout.mImg.w = nw; else cfg.sImg.w = nw;
        setPosterDragBadge(`W ${Math.round(nw * pd.origScale * 100)}%`);
      } else if (pd.mode === "resizeH" && (pd.key === "mImg" || pd.key === "sImg")) {
        const nh = Number(Math.max(0.10, Math.min(1.0, pd.origH + (dy * 2) / Math.max(1, stageH * pd.origScale))).toFixed(3));
        if (pd.key === "mImg") cfg.layout.mImg.h = nh; else cfg.sImg.h = nh;
        setPosterDragBadge(`H ${Math.round(nh * pd.origScale * 100)}%`);
      } else {
        const ns = Number(Math.max(0.35, Math.min(2.4, pd.origScale * (1 + (dx + dy) / 200))).toFixed(3));
        if (pd.key === "mImg") cfg.layout.mImg.scale = ns;
        else if (pd.key === "sImg") cfg.sImg.scale = ns;
        else if (pd.key === "heading") cfg.layout.heading.scale = ns;
        else cfg.layout.subHeading.scale = ns;
        setPosterDragBadge(`Size ${Math.round(ns * 100)}%`);
      }
      return cfg;
    }, false);
    return true;
  };

  // Preload News Report images
  const nrCfg = activeSeg?.newsReportConfig || null;
  const nrUrlsKey = nrCfg ? `${nrCfg.mImg.url}|${nrCfg.sImg.url}|${nrCfg.bImg.url}` : "";
  useEffect(() => {
    if (!nrCfg) return;
    [nrCfg.mImg.url, nrCfg.sImg.url, nrCfg.bImg.url].filter(Boolean).forEach((url) => {
      if (nrImgsRef.current.has(url)) return;
      const im = new Image();
      im.crossOrigin = "anonymous";
      im.onload = () => { nrImgsRef.current.set(url, im); setPosterImgTick((n) => n + 1); };
      im.src = url;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nrUrlsKey]);

  // Draw live News Report canvas frame
  useEffect(() => {
    if (!nrCfg || !activeSeg || !nrCanvasRef.current) return;
    const cvs = nrCanvasRef.current;
    const rw = Math.max(160, Math.round(stageW * previewQual));
    const rh = Math.max(160, Math.round(stageH * previewQual));
    if (cvs.width !== rw || cvs.height !== rh) { cvs.width = rw; cvs.height = rh; }
    const ctx = cvs.getContext("2d");
    if (!ctx) return;
    const rawSec = Math.max(0, currentTime - activeSeg.start);
    const segDur = Math.max(0.05, activeSeg.end - activeSeg.start);
    const localSec = remapNewsReportTime(rawSec, segDur, nrCfg);
    document.fonts.ready.then(() => {
      renderNewsReportFrame(ctx, rw, rh, nrCfg, localSec, nrImgsRef.current, nrCachesRef.current);
    });
    renderNewsReportFrame(ctx, rw, rh, nrCfg, localSec, nrImgsRef.current, nrCachesRef.current);
  }, [nrCfg, activeSeg, stageW, stageH, currentTime, posterImgTick, previewQual]);

  const startNrDrag = (e: React.PointerEvent, box: NewsReportHitRect, mode: "move" | "resize" | "resizeW" | "resizeH") => {
    if (!activeSeg || !nrCfg) return;
    e.stopPropagation();
    selectNewsReportEl(box.key);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    let origX = 0.5, origY = 0.5, origW = 0.35, origH = 0.35, origScale = 1;
    if (box.key === "mImg" || box.key === "sImg") {
      origX = nrCfg.layout[box.key].x; origY = nrCfg.layout[box.key].y; origW = nrCfg.layout[box.key].w; origH = nrCfg.layout[box.key].h; origScale = nrCfg.layout[box.key].scale;
    } else if (box.key === "heading") {
      origX = nrCfg.layout.heading.x; origY = nrCfg.layout.heading.y; origScale = nrCfg.layout.heading.scale;
    } else {
      origX = nrCfg.layout.subheading.x; origY = nrCfg.layout.subheading.y; origScale = nrCfg.layout.subheading.scale;
    }
    nrDragRef.current = { key: box.key, mode, startX: e.clientX, startY: e.clientY, origX, origY, origW, origH, origScale, segId: activeSeg.id };
  };

  const handleNrPointerMove = (e: React.PointerEvent) => {
    const nd = nrDragRef.current;
    if (!nd) return false;
    const dx = e.clientX - nd.startX;
    const dy = e.clientY - nd.startY;
    updateNewsReportConfig(nd.segId, (cfg) => {
      if (nd.mode === "move") {
        let nx = Number(Math.max(0.05, Math.min(0.95, nd.origX + dx / Math.max(1, stageW))).toFixed(4));
        let ny = Number(Math.max(0.05, Math.min(0.95, nd.origY + dy / Math.max(1, stageH))).toFixed(4));
        if (Math.abs(nx - 0.5) < 0.014) nx = 0.5;
        if (nd.key === "mImg" || nd.key === "sImg") cfg.layout[nd.key] = { ...cfg.layout[nd.key], x: nx, y: ny };
        else if (nd.key === "heading") cfg.layout.heading = { ...cfg.layout.heading, x: nx, y: ny };
        else cfg.layout.subheading = { ...cfg.layout.subheading, x: nx, y: ny };
        setPosterDragBadge(`${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%`);
      } else if (nd.mode === "resizeW" && (nd.key === "mImg" || nd.key === "sImg")) {
        const nw = Number(Math.max(0.10, Math.min(1.2, nd.origW + (dx * 2) / Math.max(1, stageW * nd.origScale))).toFixed(3));
        cfg.layout[nd.key].w = nw;
        setPosterDragBadge(`W ${Math.round(nw * nd.origScale * 100)}%`);
      } else if (nd.mode === "resizeH" && (nd.key === "mImg" || nd.key === "sImg")) {
        const nh = Number(Math.max(0.10, Math.min(1.2, nd.origH + (dy * 2) / Math.max(1, stageH * nd.origScale))).toFixed(3));
        cfg.layout[nd.key].h = nh;
        setPosterDragBadge(`H ${Math.round(nh * nd.origScale * 100)}%`);
      } else {
        const ns = Number(Math.max(0.35, Math.min(2.4, nd.origScale * (1 + (dx + dy) / 200))).toFixed(3));
        if (nd.key === "mImg" || nd.key === "sImg") cfg.layout[nd.key].scale = ns;
        else if (nd.key === "heading") cfg.layout.heading.scale = ns;
        else cfg.layout.subheading.scale = ns;
        setPosterDragBadge(`Size ${Math.round(ns * 100)}%`);
      }
      return cfg;
    }, false);
    return true;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (handlePosterPointerMove(e)) return;
    if (handleNewsPointerMove(e)) return;
    if (handleCinemaPointerMove(e)) return;
    if (handleScarletPointerMove(e)) return;
    if (handlePrismPointerMove(e)) return;
    if (handleNrPointerMove(e)) return;
    if (handleMonoKitPointerMove(e)) return;
    const ds = dragState.current;
    if (!ds) return;
    const dx = e.clientX - ds.startX;
    const dy = e.clientY - ds.startY;
    if (ds.mode === "move") {
      const dnx = dx / metrics.unitW;
      const dny = dy / metrics.unitH;
      updateLayer(ds.segId, ds.layerId, (l) => {
        const nextKf = { ...l.keyframes };
        if (ds.origKf.x?.length) {
          nextKf.x = ds.origKf.x.map((k) => ({ ...k, value: Number((k.value + dnx).toFixed(4)) }));
        }
        if (ds.origKf.y?.length) {
          nextKf.y = ds.origKf.y.map((k) => ({ ...k, value: Number((k.value + dny).toFixed(4)) }));
        }
        return {
          ...l,
          transform: {
            ...l.transform,
            x: Number((ds.orig.x + dnx).toFixed(4)),
            y: Number((ds.orig.y + dny).toFixed(4)),
          },
          keyframes: nextKf,
        };
      });
    } else if (ds.mode === "resize") {
      const factor = Math.max(0.15, 1 + (dx + dy) / 220);
      updateLayer(ds.segId, ds.layerId, (l) => {
        const nextKf = { ...l.keyframes };
        if (ds.origKf.scaleX?.length) {
          nextKf.scaleX = ds.origKf.scaleX.map((k) => ({ ...k, value: Number(Math.max(0.05, k.value * factor).toFixed(3)) }));
        }
        if (ds.origKf.scaleY?.length) {
          nextKf.scaleY = ds.origKf.scaleY.map((k) => ({ ...k, value: Number(Math.max(0.05, k.value * factor).toFixed(3)) }));
        }
        return {
          ...l,
          transform: {
            ...l.transform,
            scaleX: Number(Math.max(0.05, ds.orig.scaleX * factor).toFixed(3)),
            scaleY: Number(Math.max(0.05, ds.orig.scaleY * factor).toFixed(3)),
          },
          keyframes: nextKf,
        };
      });
    } else if (ds.mode === "resizeX") {
      const dnw = (dx * 2) / metrics.unitW;
      updateLayer(ds.segId, ds.layerId, (l) => {
        if (l.type === "shape" && l.shape && ds.origShape) {
          return { ...l, shape: { ...l.shape, width: Number(Math.max(0.02, ds.origShape.width + dnw).toFixed(3)) } };
        }
        if (l.type === "image" && l.image && ds.origImage) {
          return { ...l, image: { ...l.image, width: Number(Math.max(0.06, ds.origImage.width + dnw).toFixed(3)) } };
        }
        if (l.type === "video" && l.video && ds.origVideo) {
          return { ...l, video: { ...l.video, width: Number(Math.max(0.08, ds.origVideo.width + dnw).toFixed(3)) } };
        }
        if (l.type === "text" && l.text && ds.origText) {
          return { ...l, text: { ...l.text, maxWidth: Number(Math.max(0.15, Math.min(2.2, ds.origText.maxWidth + dnw)).toFixed(3)) } };
        }
        const factor = Math.max(0.15, 1 + dx / 180);
        const nextKf = { ...l.keyframes };
        if (ds.origKf.scaleX?.length) {
          nextKf.scaleX = ds.origKf.scaleX.map((k) => ({ ...k, value: Number(Math.max(0.05, k.value * factor).toFixed(3)) }));
        }
        return { ...l, transform: { ...l.transform, scaleX: Number(Math.max(0.05, ds.orig.scaleX * factor).toFixed(3)) }, keyframes: nextKf };
      });
    } else if (ds.mode === "resizeY") {
      const dnh = (dy * 2) / metrics.unitW;
      updateLayer(ds.segId, ds.layerId, (l) => {
        if (l.type === "shape" && l.shape && ds.origShape) {
          return { ...l, shape: { ...l.shape, height: Number(Math.max(0.004, ds.origShape.height + dnh).toFixed(3)) } };
        }
        if (l.type === "image" && l.image && ds.origImage) {
          return { ...l, image: { ...l.image, height: Number(Math.max(0.06, ds.origImage.height + dnh * (metrics.unitW / metrics.unitH)).toFixed(3)) } };
        }
        if (l.type === "video" && l.video && ds.origVideo) {
          return { ...l, video: { ...l.video, height: Number(Math.max(0.08, ds.origVideo.height + dnh * (metrics.unitW / metrics.unitH)).toFixed(3)) } };
        }
        if (l.type === "text" && l.text && ds.origText) {
          const factor = Math.max(0.25, 1 + dy / 140);
          return { ...l, text: { ...l.text, fontSize: Number(Math.max(0.015, Math.min(0.45, ds.origText.fontSize * factor)).toFixed(4)) } };
        }
        const factor = Math.max(0.15, 1 + dy / 180);
        const nextKf = { ...l.keyframes };
        if (ds.origKf.scaleY?.length) {
          nextKf.scaleY = ds.origKf.scaleY.map((k) => ({ ...k, value: Number(Math.max(0.05, k.value * factor).toFixed(3)) }));
        }
        return { ...l, transform: { ...l.transform, scaleY: Number(Math.max(0.05, ds.orig.scaleY * factor).toFixed(3)) }, keyframes: nextKf };
      });
    } else if (ds.mode === "rotate") {
      const dRot = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 90) * 0.6);
      updateLayer(ds.segId, ds.layerId, (l) => {
        const nextKf = { ...l.keyframes };
        if (ds.origKf.rotation?.length) {
          nextKf.rotation = ds.origKf.rotation.map((k) => ({ ...k, value: Math.round(k.value + dRot) }));
        }
        return { ...l, transform: { ...l.transform, rotation: Math.round(ds.orig.rotation + dRot) }, keyframes: nextKf };
      });
    }
  };

  const renderSelectionHandles = (layer: Layer, evalT: Transform, inset = -3) => (
    <div className="selection-box" style={{ inset, pointerEvents: "none" }}>
      <div className="rotate-handle" style={{ pointerEvents: "auto" }} title="Rotate" onPointerDown={(e) => startDrag(e, "rotate", layer, evalT)} />
      <div className="resize-handle" style={{ pointerEvents: "auto" }} title="Scale proportionally" onPointerDown={(e) => startDrag(e, "resize", layer, evalT)} />
      <div
        title={layer.type === "text" ? "Stretch wrap width" : "Extend width"}
        onPointerDown={(e) => startDrag(e, "resizeX", layer, evalT)}
        style={{
          position: "absolute", right: -5, top: "50%", transform: "translateY(-50%)",
          width: 8, height: 20, borderRadius: 4, background: "#22e574", border: "1px solid #041009",
          cursor: "ew-resize", pointerEvents: "auto",
        }}
      />
      <div
        title={layer.type === "text" ? "Scale font size" : "Extend height"}
        onPointerDown={(e) => startDrag(e, "resizeY", layer, evalT)}
        style={{
          position: "absolute", bottom: -5, left: "50%", transform: "translateX(-50%)",
          width: 20, height: 8, borderRadius: 4, background: "#22e574", border: "1px solid #041009",
          cursor: "ns-resize", pointerEvents: "auto",
        }}
      />
    </div>
  );

  const endDrag = () => {
    if (posterDragRef.current) {
      const pd = posterDragRef.current;
      posterDragRef.current = null;
      setPosterDragBadge(null);
      updatePosterConfig(pd.segId, (c) => c, true);
    }
    if (newsDragRef.current) {
      const nd = newsDragRef.current;
      newsDragRef.current = null;
      setPosterDragBadge(null);
      updateNewsConfig(nd.segId, (c) => c, true);
    }
    if (cinemaDragRef.current) {
      const cd = cinemaDragRef.current;
      cinemaDragRef.current = null;
      setPosterDragBadge(null);
      updateCinemaConfig(cd.segId, (c) => c, true);
    }
    if (scarletDragRef.current) {
      const sd = scarletDragRef.current;
      scarletDragRef.current = null;
      setPosterDragBadge(null);
      updateScarletConfig(sd.segId, (c) => c, true);
    }
    if (prismDragRef.current) {
      const pd = prismDragRef.current;
      prismDragRef.current = null;
      setPosterDragBadge(null);
      updatePrismConfig(pd.segId, (c) => c, true);
    }
    if (nrDragRef.current) {
      const nd = nrDragRef.current;
      nrDragRef.current = null;
      setPosterDragBadge(null);
      updateNewsReportConfig(nd.segId, (c) => c, true);
    }
    if (monoKitDragRef.current) {
      const md = monoKitDragRef.current;
      monoKitDragRef.current = null;
      setPosterDragBadge(null);
      updateMonoKitConfig(md.segId, (c) => c, true);
    }
    dragState.current = null;
  };

  const renderShapeSvg = (layer: Layer, w: number, h: number) => {
    const s = layer.shape!;
    const sw = s.strokeWidth * metrics.unitW;
    const fill = s.fill === "none" ? "none" : s.fill;
    const stroke = s.stroke === "none" ? "none" : s.stroke;
    if (s.kind === "circle") {
      return (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ overflow: "visible" }}>
          <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} fill={fill} stroke={stroke} strokeWidth={sw} />
        </svg>
      );
    }
    if (s.kind === "triangle") {
      return (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ overflow: "visible" }}>
          <polygon points={`${w / 2},0 ${w},${h} 0,${h}`} fill={fill} stroke={stroke} strokeWidth={sw} />
        </svg>
      );
    }
    if (s.kind === "line") {
      return <div style={{ width: w, height: Math.max(2, h), background: fill !== "none" ? fill : stroke }} />;
    }
    if (s.kind === "zigzag") {
      const pts = `0,${h * 0.7} ${w * 0.2},${h * 0.15} ${w * 0.4},${h * 0.85} ${w * 0.6},${h * 0.15} ${w * 0.8},${h * 0.85} ${w},${h * 0.25}`;
      return (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ overflow: "visible" }}>
          <polyline points={pts} fill="none" stroke={stroke !== "none" ? stroke : fill} strokeWidth={Math.max(3, sw)} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    }
    if (s.kind === "bracket") {
      const t = Math.max(2, sw);
      return (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ overflow: "visible" }}>
          <polyline points={`0,${h} 0,0 ${w},0`} fill="none" stroke={stroke !== "none" ? stroke : fill} strokeWidth={t} />
        </svg>
      );
    }
    return (
      <div
        style={{
          width: w,
          height: h,
          background: fill,
          border: stroke !== "none" && sw > 0 ? `${sw}px solid ${stroke}` : undefined,
          borderRadius: s.cornerRadius * metrics.unitW,
        }}
      />
    );
  };

  const renderLayerNode = (
    layer: Layer,
    segForRender = activeSeg,
    segLocalT = localT,
    allowSelect = true,
    parentOriginPx?: { x: number; y: number }
  ): React.ReactNode => {
    if (!segForRender) return null;
    const ev = evaluateLayerAtTime(layer, segLocalT);
    if (!ev.active) return null;
    const isSelected = allowSelect && selectedLayerIds.includes(layer.id);
    const short = metrics.unitW;

    if (layer.type === "arrow" && layer.arrow) {
      const geom = computeArrowGeometry(layer.arrow, segForRender.layers, segLocalT, stageW, stageH);
      if (!geom) return null;
      const strokeW = Math.max(2, layer.arrow.strokeWidth * short);
      const dashTotal = geom.length;
      const dashOffset = dashTotal * (1 - ev.drawProgress);
      return (
        <svg
          key={layer.id}
          width={stageW}
          height={stageH}
          style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: layer.zIndex, opacity: ev.transform.opacity }}
        >
          <path
            d={geom.d}
            fill="none"
            stroke={layer.arrow.color}
            strokeWidth={strokeW}
            strokeLinecap="round"
            strokeDasharray={layer.arrow.dashed ? `${strokeW * 2.6} ${strokeW * 1.8}` : `${dashTotal}`}
            strokeDashoffset={layer.arrow.dashed ? undefined : dashOffset}
            style={{ pointerEvents: allowSelect ? "stroke" : "none", cursor: "pointer" }}
            onPointerDown={(e) => { if (allowSelect) { e.stopPropagation(); selectLayer(layer.id, e.shiftKey); } }}
          />
          {ev.drawProgress > 0.85 && layer.arrow.head === "triangle" && (
            <polygon
              points={`${-strokeW * 2.4},${-strokeW * 1.6} ${strokeW * 1.4},0 ${-strokeW * 2.4},${strokeW * 1.6}`}
              fill={layer.arrow.color}
              transform={`translate(${geom.endX},${geom.endY}) rotate(${geom.angleDeg})`}
            />
          )}
          {ev.drawProgress > 0.85 && layer.arrow.head === "dot" && (
            <circle cx={geom.endX} cy={geom.endY} r={strokeW * 1.6} fill={layer.arrow.color} />
          )}
          {ev.drawProgress > 0.85 && layer.arrow.head === "open" && (
            <polyline
              points={`${-strokeW * 2.2},${-strokeW * 1.5} 0,0 ${-strokeW * 2.2},${strokeW * 1.5}`}
              fill="none"
              stroke={layer.arrow.color}
              strokeWidth={strokeW}
              transform={`translate(${geom.endX},${geom.endY}) rotate(${geom.angleDeg})`}
            />
          )}
        </svg>
      );
    }

    const mapped = mapLayerPosPx(layer, ev.transform, metrics, Boolean(parentOriginPx));
    const posX = parentOriginPx ? parentOriginPx.x + mapped.x : mapped.x;
    const posY = parentOriginPx ? parentOriginPx.y + mapped.y : mapped.y;
    const shadowFilter = layer.shadow?.enabled
      ? `drop-shadow(${layer.shadow.offsetX * unitScale}px ${layer.shadow.offsetY * unitScale}px ${layer.shadow.blur * unitScale}px ${layer.shadow.color})`
      : "";
    const blurFilter = ev.blur > 0.1 ? `blur(${ev.blur * unitScale}px)` : "";

    if (layer.type === "compound") {
      const childBoxes = layer.children.map((c) => {
        const cev = evaluateLayerAtTime(c, segLocalT);
        const cb = estimateLayerBoxPx(c, cev.transform, stageW, stageH, true);
        return { cx: cb.cx, cy: cb.cy, w: cb.w, h: cb.h };
      });
      const bounds = computeCompoundBoundsPx(childBoxes, 0, 0);
      return (
        <div
          key={layer.id}
          onPointerDown={(e) => allowSelect && startDrag(e, "move", layer, ev.transform)}
          style={{
            position: "absolute",
            left: posX,
            top: posY,
            width: 0,
            height: 0,
            transform: `rotate(${ev.transform.rotation}deg) scale(${ev.transform.scaleX}, ${ev.transform.scaleY})`,
            opacity: ev.transform.opacity,
            filter: [shadowFilter, blurFilter].filter(Boolean).join(" ") || undefined,
            zIndex: layer.zIndex,
            cursor: layer.locked ? "default" : "move",
          }}
        >
          {layer.children.map((child) => renderLayerNode(child, segForRender, segLocalT, allowSelect, { x: 0, y: 0 }))}
          {isSelected && (
            <div
              className="selection-box"
              style={{
                left: -bounds.w / 2,
                top: -bounds.h / 2,
                width: bounds.w,
                height: bounds.h,
                borderStyle: "dashed",
                borderColor: "#ffe100",
              }}
            >
              <div className="rotate-handle" onPointerDown={(e) => startDrag(e, "rotate", layer, ev.transform)} />
              <div className="resize-handle" onPointerDown={(e) => startDrag(e, "resize", layer, ev.transform)} />
            </div>
          )}
        </div>
      );
    }

    const baseStyle: React.CSSProperties = {
      position: "absolute",
      left: posX,
      top: posY,
      transform: `translate(-50%, -50%) rotate(${ev.transform.rotation}deg) scale(${ev.transform.scaleX}, ${ev.transform.scaleY})`,
      opacity: ev.transform.opacity,
      zIndex: layer.zIndex,
      filter: [shadowFilter, blurFilter].filter(Boolean).join(" ") || undefined,
      cursor: layer.locked ? "default" : "move",
    };

    if (layer.type === "shape" && layer.shape) {
      const sz = computeShapeSizePx(layer, ev.transform.rotation, metrics);
      return (
        <div key={layer.id} style={baseStyle} onPointerDown={(e) => startDrag(e, "move", layer, ev.transform)}>
          {renderShapeSvg(layer, sz.w, sz.h)}
          {isSelected && renderSelectionHandles(layer, ev.transform, -3)}
        </div>
      );
    }

    if (layer.type === "image" && layer.image && layer.image.url) {
      const sz = computeImageSizePx(layer, metrics);
      const nf = normalizeMediaFilter(layer.image);
      const imgFilters = buildMediaFilterCss(nf);
      return (
        <div key={layer.id} style={{ ...baseStyle, width: sz.w, height: sz.h }} onPointerDown={(e) => allowSelect && startDrag(e, "move", layer, ev.transform)}>
          <img
            src={layer.image.url}
            alt={layer.name}
            draggable={false}
            style={{
              width: "100%",
              height: "100%",
              objectFit: layer.image.fit,
              filter: imgFilters !== "none" ? imgFilters : undefined,
              transform: layer.image.flipX ? "scaleX(-1)" : undefined,
            }}
          />
          {nf.vignette > 0.01 && (
            <div style={{
              position: "absolute", inset: 0, pointerEvents: "none",
              background: `radial-gradient(circle, transparent 38%, rgba(0,0,0,${Math.min(0.95, nf.vignette).toFixed(2)}) 100%)`,
            }} />
          )}
          {isSelected && renderSelectionHandles(layer, ev.transform, -3)}
        </div>
      );
    }

    if (layer.type === "video" && layer.video && layer.video.url) {
      const sz = computeVideoSizePx(layer, metrics);
      const vf = layer.video.vignette || 0;
      return (
        <div key={layer.id} style={{ ...baseStyle, width: sz.w, height: sz.h }} onPointerDown={(e) => allowSelect && startDrag(e, "move", layer, ev.transform)}>
          <SyncedVideo
            layer={layer}
            segStart={segForRender.start}
            segEnd={segForRender.end}
            currentTime={segForRender.id === activeSeg?.id ? currentTime : segForRender.start + segLocalT * (segForRender.end - segForRender.start)}
            isPlaying={segForRender.id === activeSeg?.id && isPlaying}
          />
          {vf > 0.01 && (
            <div style={{
              position: "absolute", inset: 0, pointerEvents: "none",
              background: `radial-gradient(circle, transparent 38%, rgba(0,0,0,${Math.min(0.95, vf).toFixed(2)}) 100%)`,
            }} />
          )}
          {isSelected && renderSelectionHandles(layer, ev.transform, -3)}
        </div>
      );
    }

    if (layer.type === "text" && layer.text) {
      const tm = computeTextMetricsPx(layer, metrics);
      const t = layer.text;
      return (
        <div
          key={layer.id}
          style={{
            ...baseStyle,
            maxWidth: tm.maxWidthPx,
            width: "max-content",
            textAlign: t.align,
            fontFamily: `"${t.fontFamily}", Inter, sans-serif`,
            fontSize: tm.fontPx,
            fontWeight: t.fontWeight,
            fontStyle: t.fontStyle,
            color: t.color,
            letterSpacing: `${t.letterSpacing}em`,
            lineHeight: t.lineHeight,
            textTransform: t.textTransform,
            background: t.backgroundColor || undefined,
            padding: t.backgroundColor ? `${tm.padYPx}px ${tm.padXPx}px` : undefined,
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
          onPointerDown={(e) => allowSelect && startDrag(e, "move", layer, ev.transform)}
          onDoubleClick={(e) => {
            if (!allowSelect || !segForRender) return;
            e.stopPropagation();
            setInlineEdit({
              kind: "layer",
              id: layer.id,
              value: t.content,
              x: posX,
              y: posY,
              w: Math.max(160, Math.min(stageW * 0.86, tm.maxWidthPx)),
              fontPx: Math.max(14, Math.min(64, tm.fontPx)),
              color: t.color,
            });
          }}
        >
          {t.content}
          {t.underline && (
            <div
              style={{
                width: "100%",
                height: tm.underlinePx,
                background: t.underlineColor,
                marginTop: 2,
              }}
            />
          )}
          {isSelected && renderSelectionHandles(layer, ev.transform, -4)}
        </div>
      );
    }

    return null;
  };

  const handleStageDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDropActive(false);
    if (!activeSeg) return;
    const raw = e.dataTransfer.getData("application/x-motion-media");
    if (!raw) return;
    try {
      const item = JSON.parse(raw) as { kind: "image" | "video"; url: string; name: string; isCutout?: boolean; duration?: number };
      const rect = e.currentTarget.getBoundingClientRect();
      const nx = Number(Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / Math.max(1, rect.width))).toFixed(3));
      const ny = Number(Math.max(0.05, Math.min(0.95, (e.clientY - rect.top) / Math.max(1, rect.height))).toFixed(3));
      if (item.kind === "video") {
        const vidId = addVideoLayer(activeSeg.id, { url: item.url, name: item.name, duration: item.duration, isBackground: false });
        if (vidId) updateLayer(activeSeg.id, vidId, (l) => ({ ...l, transform: { ...l.transform, x: nx, y: ny } }));
      } else {
        addImageLayerFromAsset(activeSeg.id, {
          assetId: `drop_${Date.now()}`,
          name: item.name,
          url: item.url,
          cutoutUrl: item.isCutout ? item.url : null,
          useAt: null,
          endAt: null,
          useCutout: Boolean(item.isCutout),
        });
        const sel = useProjectStore.getState().selectedLayerIds[0];
        if (sel) updateLayer(activeSeg.id, sel, (l) => ({ ...l, transform: { ...l.transform, x: nx, y: ny } }));
      }
      setStatus(`Dropped "${item.name}" onto stage`);
    } catch {
      /* ignore invalid drop */
    }
  };

  const commitInlineEdit = () => {
    if (!inlineEdit || !activeSeg) { setInlineEdit(null); return; }
    if (inlineEdit.kind === "layer") {
      updateLayer(activeSeg.id, inlineEdit.id, (l) =>
        l.text ? { ...l, text: { ...l.text, content: inlineEdit.value } } : l, true
      );
    } else if (inlineEdit.kind === "posterHeading") {
      updatePosterConfig(activeSeg.id, (c) => { c.text.heading = inlineEdit.value; return c; }, true);
    } else if (inlineEdit.kind === "posterQuote") {
      updatePosterConfig(activeSeg.id, (c) => { c.text.quote = inlineEdit.value; return c; }, true);
    } else if (inlineEdit.kind === "newsHeading") {
      updateNewsConfig(activeSeg.id, (c) => { c.text.heading = inlineEdit.value; return c; }, true);
    } else if (inlineEdit.kind === "newsSub") {
      updateNewsConfig(activeSeg.id, (c) => { c.text.subheading = inlineEdit.value; return c; }, true);
    } else if (inlineEdit.kind === "cinemaTitle") {
      updateCinemaConfig(activeSeg.id, (c) => { c.text.heading = inlineEdit.value; return c; }, true);
    } else if (inlineEdit.kind === "scarletMain") {
      updateScarletConfig(activeSeg.id, (c) => { c.mainHeading.text = inlineEdit.value; return c; }, true);
    } else if (inlineEdit.kind === "scarletSub") {
      updateScarletConfig(activeSeg.id, (c) => { c.subHeading.text = inlineEdit.value; return c; }, true);
    } else if (inlineEdit.kind === "prismHeading") {
      updatePrismConfig(activeSeg.id, (c) => { c.heading.text = inlineEdit.value; return c; }, true);
    } else if (inlineEdit.kind === "prismSub") {
      updatePrismConfig(activeSeg.id, (c) => { c.subHeading.text = inlineEdit.value; return c; }, true);
    } else if (inlineEdit.kind === "nrHeading") {
      updateNewsReportConfig(activeSeg.id, (c) => { c.heading.text = inlineEdit.value; return c; }, true);
    } else if (inlineEdit.kind === "nrSub") {
      updateNewsReportConfig(activeSeg.id, (c) => { c.subheading.text = inlineEdit.value; return c; }, true);
    } else if (inlineEdit.kind === "monoKitText") {
      const parts = inlineEdit.value.split("\n");
      updateMonoKitConfig(activeSeg.id, (c) => {
        const t = c.elements.find((x) => x.id === inlineEdit.id);
        if (t?.text) {
          t.text.line1 = parts.length > 1 ? parts[0] : "";
          t.text.line2 = parts.length > 1 ? parts.slice(1).join(" ") : parts[0];
        }
        return c;
      }, true);
    } else if (inlineEdit.kind === "monoKitBullets") {
      updateMonoKitConfig(activeSeg.id, (c) => {
        const t = c.elements.find((x) => x.id === inlineEdit.id);
        if (t?.bullets) t.bullets.items = inlineEdit.value;
        return c;
      }, true);
    }
    setInlineEdit(null);
  };

  return (
    <main
      className="viewport-wrap"
      ref={wrapRef}
      style={{ overflow: stageZoom === "fit" ? "hidden" : "auto" }}
      onPointerDown={() => { selectLayer(null); selectPosterEl(null); selectNewsEl(null); selectCinemaEl(null); selectScarletEl(null); selectPrismEl(null); selectNewsReportEl(null); selectMonoKitEl(null); }}
    >
      <div
        className="stage-frame"
        style={{
          width: stageW,
          height: stageH,
          flexShrink: 0,
          background: `radial-gradient(circle at 50% 48%, ${project.palette.bgCenter} 0%, ${project.palette.bgEdge} 100%)`,
          outline: dropActive ? "3px dashed var(--accent)" : undefined,
        }}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("application/x-motion-media")) {
            e.preventDefault();
            setDropActive(true);
          }
        }}
        onDragLeave={() => setDropActive(false)}
        onDrop={handleStageDrop}
      >
        {inTransitionActive && prevSeg && (
          <div style={{
            position: "absolute", inset: 0, pointerEvents: "none",
            ...(underTrans ? transitionToCss(underTrans, unitScale) : {}),
          }}>
            {[...prevSeg.layers]
              .sort((a, b) => a.zIndex - b.zIndex)
              .map((layer) => renderLayerNode(layer, prevSeg, 1, false))}
          </div>
        )}
        {outTransitionActive && nextSeg && (
          <div style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
            {[...nextSeg.layers]
              .sort((a, b) => a.zIndex - b.zIndex)
              .map((layer) => renderLayerNode(layer, nextSeg, 0, false))}
          </div>
        )}
        <div style={{
          position: "absolute", inset: 0,
          ...(activeTrans ? transitionToCss(activeTrans, unitScale) : {}),
        }}>
          {pCfg && activeSeg ? (
            <>
              <canvas
                ref={posterCanvasRef}
                width={stageW}
                height={stageH}
                style={{ width: "100%", height: "100%", display: "block" }}
                onPointerDown={() => selectPosterEl(null)}
              />
              {getPosterHitBoxes(stageW, stageH, pCfg).map((box) => {
                const isSel = selectedPosterEl === box.key;
                const isHov = hoverPosterEl === box.key;
                const isResizableRect =
                  box.key === "main" || box.key === "rectLeft" || box.key === "rectRightTop" || box.key === "rectRightBottom";
                return (
                  <div
                    key={box.key}
                    title={`${box.label} — drag to move, corner to scale, green bars to resize W/H`}
                    onPointerEnter={() => setHoverPosterEl(box.key)}
                    onPointerLeave={() => setHoverPosterEl((cur) => (cur === box.key ? null : cur))}
                    onPointerDown={(e) => startPosterDrag(e, box, "move")}
                    onDoubleClick={(e) => {
                      if (box.key === "heading" || box.key === "quote") {
                        e.stopPropagation();
                        setInlineEdit({
                          kind: box.key === "heading" ? "posterHeading" : "posterQuote",
                          id: box.key,
                          value: box.key === "heading" ? pCfg.text.heading : pCfg.text.quote,
                          x: box.x + box.w / 2,
                          y: box.y + box.h / 2,
                          w: Math.max(200, box.w),
                          fontPx: box.key === "heading" ? 26 : 14,
                          color: pCfg.colors.textAndBorder,
                        });
                      }
                    }}
                    style={{
                      position: "absolute",
                      left: box.x,
                      top: box.y,
                      width: box.w,
                      height: box.h,
                      border: isSel
                        ? "1.5px solid #ffe100"
                        : isHov
                          ? "1px dashed rgba(255,225,0,0.65)"
                          : "1px solid transparent",
                      boxShadow: isSel ? "0 0 0 1px rgba(0,0,0,0.75)" : undefined,
                      cursor: "move",
                      zIndex: box.key === "main" ? 2 : 5,
                    }}
                  >
                    {(isSel || isHov) && (
                      <div
                        style={{
                          position: "absolute", top: -18, left: 0, fontSize: 9.5, fontWeight: 700,
                          background: isSel ? "#ffe100" : "rgba(0,0,0,0.78)",
                          color: isSel ? "#111" : "#f2f4f8",
                          padding: "1px 5px", borderRadius: 3, whiteSpace: "nowrap", pointerEvents: "none",
                        }}
                      >
                        {box.label}{isSel && posterDragBadge ? ` · ${posterDragBadge}` : ""}
                      </div>
                    )}
                    {isSel && (
                      <>
                        <div
                          className="resize-handle"
                          title="Scale proportionally"
                          onPointerDown={(e) => startPosterDrag(e, box, "resize")}
                        />
                        {isResizableRect && (
                          <>
                            <div
                              title="Resize width"
                              onPointerDown={(e) => startPosterDrag(e, box, "resizeW")}
                              style={{
                                position: "absolute", right: -5, top: "50%", transform: "translateY(-50%)",
                                width: 8, height: 22, borderRadius: 4, background: "#22e574",
                                border: "1px solid #041009", cursor: "ew-resize", pointerEvents: "auto",
                              }}
                            />
                            <div
                              title="Resize height"
                              onPointerDown={(e) => startPosterDrag(e, box, "resizeH")}
                              style={{
                                position: "absolute", bottom: -5, left: "50%", transform: "translateX(-50%)",
                                width: 22, height: 8, borderRadius: 4, background: "#22e574",
                                border: "1px solid #041009", cursor: "ns-resize", pointerEvents: "auto",
                              }}
                            />
                          </>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </>
          ) : nCfg && activeSeg ? (
            <>
              <canvas
                ref={newsCanvasRef}
                width={stageW}
                height={stageH}
                style={{ width: "100%", height: "100%", display: "block" }}
                onPointerDown={() => selectNewsEl(null)}
              />
              {getNewsHitBoxes(stageW, stageH, nCfg).map((box) => {
                const isSel = selectedNewsEl === box.key;
                const isHov = hoverNewsEl === box.key;
                const isResizableRect = box.key === "main" || box.key === "secondary";
                return (
                  <div
                    key={box.key}
                    title={`${box.label} — drag to move, corner to scale, green bars to resize W/H`}
                    onPointerEnter={() => setHoverNewsEl(box.key)}
                    onPointerLeave={() => setHoverNewsEl((cur) => (cur === box.key ? null : cur))}
                    onPointerDown={(e) => startNewsDrag(e, box, "move")}
                    onDoubleClick={(e) => {
                      if (box.key === "heading" || box.key === "subheading") {
                        e.stopPropagation();
                        setInlineEdit({
                          kind: box.key === "heading" ? "newsHeading" : "newsSub",
                          id: box.key,
                          value: box.key === "heading" ? nCfg.text.heading : nCfg.text.subheading,
                          x: box.x + box.w / 2,
                          y: box.y + box.h / 2,
                          w: Math.max(200, box.w),
                          fontPx: box.key === "heading" ? 24 : 15,
                          color: nCfg.colors.ink,
                        });
                      }
                    }}
                    style={{
                      position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h,
                      border: isSel ? "1.5px solid #d91e36" : isHov ? "1px dashed rgba(217,30,54,0.75)" : "1px solid transparent",
                      boxShadow: isSel ? "0 0 0 1px rgba(255,255,255,0.7)" : undefined,
                      cursor: "move", zIndex: box.key === "secondary" ? 3 : box.key === "main" ? 4 : 6,
                    }}
                  >
                    {(isSel || isHov) && (
                      <div style={{
                        position: "absolute", top: -18, left: 0, fontSize: 9.5, fontWeight: 700,
                        background: isSel ? "#d91e36" : "rgba(0,0,0,0.78)", color: "#fff",
                        padding: "1px 5px", borderRadius: 3, whiteSpace: "nowrap", pointerEvents: "none",
                      }}>
                        {box.label}{isSel && posterDragBadge ? ` · ${posterDragBadge}` : ""}
                      </div>
                    )}
                    {isSel && (
                      <>
                        <div className="resize-handle" title="Scale proportionally" onPointerDown={(e) => startNewsDrag(e, box, "resize")} />
                        {isResizableRect && (
                          <>
                            <div
                              title="Resize width"
                              onPointerDown={(e) => startNewsDrag(e, box, "resizeW")}
                              style={{ position: "absolute", right: -5, top: "50%", transform: "translateY(-50%)", width: 8, height: 22, borderRadius: 4, background: "#22e574", border: "1px solid #041009", cursor: "ew-resize", pointerEvents: "auto" }}
                            />
                            <div
                              title="Resize height"
                              onPointerDown={(e) => startNewsDrag(e, box, "resizeH")}
                              style={{ position: "absolute", bottom: -5, left: "50%", transform: "translateX(-50%)", width: 22, height: 8, borderRadius: 4, background: "#22e574", border: "1px solid #041009", cursor: "ns-resize", pointerEvents: "auto" }}
                            />
                          </>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </>
          ) : cCfg && activeSeg ? (
            <>
              <canvas
                ref={cinemaCanvasRef}
                width={stageW}
                height={stageH}
                style={{ width: "100%", height: "100%", display: "block" }}
                onPointerDown={() => selectCinemaEl(null)}
              />
              {getCinemaHitBoxes(stageW, stageH, cCfg).map((box) => {
                const isSel = selectedCinemaEl === box.key;
                const isHov = hoverCinemaEl === box.key;
                const isResizableRect = box.key === "banner" || box.key === "subjectA" || box.key === "subjectB";
                return (
                  <div
                    key={box.key}
                    title={`${box.label} — drag to move, corner to scale, green bars to resize W/H`}
                    onPointerEnter={() => setHoverCinemaEl(box.key)}
                    onPointerLeave={() => setHoverCinemaEl((cur) => (cur === box.key ? null : cur))}
                    onPointerDown={(e) => startCinemaDrag(e, box, "move")}
                    onDoubleClick={(e) => {
                      if (box.key === "title") {
                        e.stopPropagation();
                        setInlineEdit({
                          kind: "cinemaTitle",
                          id: "title",
                          value: cCfg.text.heading,
                          x: box.x + box.w / 2,
                          y: box.y + box.h / 2,
                          w: Math.max(220, box.w),
                          fontPx: 26,
                          color: cCfg.text.colorOverride || cCfg.colors.text,
                        });
                      }
                    }}
                    style={{
                      position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h,
                      border: isSel ? "1.5px solid #ffe100" : isHov ? "1px dashed rgba(255,225,0,0.65)" : "1px solid transparent",
                      boxShadow: isSel ? "0 0 0 1px rgba(0,0,0,0.75)" : undefined,
                      cursor: "move", zIndex: box.key === "banner" ? 2 : box.key === "title" ? 3 : box.key === "subjectA" ? 4 : 5,
                    }}
                  >
                    {(isSel || isHov) && (
                      <div style={{
                        position: "absolute", top: -18, left: 0, fontSize: 9.5, fontWeight: 700,
                        background: isSel ? "#ffe100" : "rgba(0,0,0,0.78)", color: isSel ? "#111" : "#fff",
                        padding: "1px 5px", borderRadius: 3, whiteSpace: "nowrap", pointerEvents: "none",
                      }}>
                        {box.label}{isSel && posterDragBadge ? ` · ${posterDragBadge}` : ""}
                      </div>
                    )}
                    {isSel && (
                      <>
                        <div className="resize-handle" title="Scale proportionally" onPointerDown={(e) => startCinemaDrag(e, box, "resize")} />
                        {isResizableRect && (
                          <>
                            <div
                              title="Resize width"
                              onPointerDown={(e) => startCinemaDrag(e, box, "resizeW")}
                              style={{ position: "absolute", right: -5, top: "50%", transform: "translateY(-50%)", width: 8, height: 22, borderRadius: 4, background: "#22e574", border: "1px solid #041009", cursor: "ew-resize", pointerEvents: "auto" }}
                            />
                            <div
                              title="Resize height"
                              onPointerDown={(e) => startCinemaDrag(e, box, "resizeH")}
                              style={{ position: "absolute", bottom: -5, left: "50%", transform: "translateX(-50%)", width: 22, height: 8, borderRadius: 4, background: "#22e574", border: "1px solid #041009", cursor: "ns-resize", pointerEvents: "auto" }}
                            />
                          </>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </>
          ) : sCfg && activeSeg ? (
            <>
              <canvas
                ref={scarletCanvasRef}
                width={stageW}
                height={stageH}
                style={{ width: "100%", height: "100%", display: "block" }}
                onPointerDown={() => selectScarletEl(null)}
              />
              {getScarletHitBoxes(stageW, stageH, sCfg).map((box) => {
                const isSel = selectedScarletEl === box.key;
                const isHov = hoverScarletEl === box.key;
                return (
                  <div
                    key={box.key}
                    title={`${box.label} — drag to move, corner to scale${box.key === "image" ? ", green bars to resize W/H" : ""}`}
                    onPointerEnter={() => setHoverScarletEl(box.key)}
                    onPointerLeave={() => setHoverScarletEl((cur) => (cur === box.key ? null : cur))}
                    onPointerDown={(e) => startScarletDrag(e, box, "move")}
                    onDoubleClick={(e) => {
                      if (box.key === "mainHeading" || box.key === "subHeading") {
                        e.stopPropagation();
                        setInlineEdit({
                          kind: box.key === "mainHeading" ? "scarletMain" : "scarletSub",
                          id: box.key,
                          value: box.key === "mainHeading" ? sCfg.mainHeading.text : sCfg.subHeading.text,
                          x: box.x + box.w / 2,
                          y: box.y + box.h / 2,
                          w: Math.max(200, box.w),
                          fontPx: box.key === "mainHeading" ? 26 : 16,
                          color: box.key === "mainHeading" ? sCfg.colors.main : sCfg.colors.sub,
                        });
                      }
                    }}
                    style={{
                      position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h,
                      border: isSel ? "1.5px solid #ffe100" : isHov ? "1px dashed rgba(255,225,0,0.65)" : "1px solid transparent",
                      boxShadow: isSel ? "0 0 0 1px rgba(0,0,0,0.75)" : undefined,
                      cursor: "move", zIndex: box.key === "mainHeading" ? (sCfg.mainHeading.behindSubject ? 2 : 4) : box.key === "image" ? 3 : 5,
                    }}
                  >
                    {(isSel || isHov) && (
                      <div style={{
                        position: "absolute", top: -18, left: 0, fontSize: 9.5, fontWeight: 700,
                        background: isSel ? "#ffe100" : "rgba(0,0,0,0.78)", color: isSel ? "#111" : "#fff",
                        padding: "1px 5px", borderRadius: 3, whiteSpace: "nowrap", pointerEvents: "none",
                      }}>
                        {box.label}{isSel && posterDragBadge ? ` · ${posterDragBadge}` : ""}
                      </div>
                    )}
                    {isSel && (
                      <>
                        <div className="resize-handle" title="Scale proportionally" onPointerDown={(e) => startScarletDrag(e, box, "resize")} />
                        {box.key === "image" && (
                          <>
                            <div
                              title="Resize width"
                              onPointerDown={(e) => startScarletDrag(e, box, "resizeW")}
                              style={{ position: "absolute", right: -5, top: "50%", transform: "translateY(-50%)", width: 8, height: 22, borderRadius: 4, background: "#22e574", border: "1px solid #041009", cursor: "ew-resize", pointerEvents: "auto" }}
                            />
                            <div
                              title="Resize height"
                              onPointerDown={(e) => startScarletDrag(e, box, "resizeH")}
                              style={{ position: "absolute", bottom: -5, left: "50%", transform: "translateX(-50%)", width: 22, height: 8, borderRadius: 4, background: "#22e574", border: "1px solid #041009", cursor: "ns-resize", pointerEvents: "auto" }}
                            />
                          </>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </>
          ) : pCfgCol && activeSeg ? (
            <>
              <canvas
                ref={prismCanvasRef}
                width={stageW}
                height={stageH}
                style={{ width: "100%", height: "100%", display: "block" }}
                onPointerDown={() => selectPrismEl(null)}
              />
              {getPrismHitBoxes(stageW, stageH, pCfgCol).map((box) => {
                const isSel = selectedPrismEl === box.key;
                const isHov = hoverPrismEl === box.key;
                const isRect = box.key === "mImg" || box.key === "sImg";
                return (
                  <div
                    key={box.key}
                    title={`${box.label} — drag to move, corner to scale${isRect ? ", green bars to resize W/H" : ""}`}
                    onPointerEnter={() => setHoverPrismEl(box.key)}
                    onPointerLeave={() => setHoverPrismEl((cur) => (cur === box.key ? null : cur))}
                    onPointerDown={(e) => startPrismDrag(e, box, "move")}
                    onDoubleClick={(e) => {
                      if (box.key === "heading" || box.key === "subHeading") {
                        e.stopPropagation();
                        setInlineEdit({
                          kind: box.key === "heading" ? "prismHeading" : "prismSub",
                          id: box.key,
                          value: box.key === "heading" ? pCfgCol.heading.text : pCfgCol.subHeading.text,
                          x: box.x + box.w / 2,
                          y: box.y + box.h / 2,
                          w: Math.max(200, box.w),
                          fontPx: box.key === "heading" ? 26 : 16,
                          color: box.key === "heading" ? pCfgCol.colors.second : pCfgCol.subHeading.color,
                        });
                      }
                    }}
                    style={{
                      position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h,
                      border: isSel ? "1.5px solid #ffe100" : isHov ? "1px dashed rgba(255,225,0,0.65)" : "1px solid transparent",
                      boxShadow: isSel ? "0 0 0 1px rgba(0,0,0,0.75)" : undefined,
                      cursor: "move", zIndex: box.key === "mImg" ? 3 : 4,
                    }}
                  >
                    {(isSel || isHov) && (
                      <div style={{
                        position: "absolute", top: -18, left: 0, fontSize: 9.5, fontWeight: 700,
                        background: isSel ? "#ffe100" : "rgba(0,0,0,0.78)", color: isSel ? "#111" : "#fff",
                        padding: "1px 5px", borderRadius: 3, whiteSpace: "nowrap", pointerEvents: "none",
                      }}>
                        {box.label}{isSel && posterDragBadge ? ` · ${posterDragBadge}` : ""}
                      </div>
                    )}
                    {isSel && (
                      <>
                        <div className="resize-handle" title="Scale proportionally" onPointerDown={(e) => startPrismDrag(e, box, "resize")} />
                        {isRect && (
                          <>
                            <div title="Resize width" onPointerDown={(e) => startPrismDrag(e, box, "resizeW")} style={{ position: "absolute", right: -5, top: "50%", transform: "translateY(-50%)", width: 8, height: 22, borderRadius: 4, background: "#22e574", border: "1px solid #041009", cursor: "ew-resize", pointerEvents: "auto" }} />
                            <div title="Resize height" onPointerDown={(e) => startPrismDrag(e, box, "resizeH")} style={{ position: "absolute", bottom: -5, left: "50%", transform: "translateX(-50%)", width: 22, height: 8, borderRadius: 4, background: "#22e574", border: "1px solid #041009", cursor: "ns-resize", pointerEvents: "auto" }} />
                          </>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </>
          ) : nrCfg && activeSeg ? (
            <>
              <canvas
                ref={nrCanvasRef}
                width={stageW}
                height={stageH}
                style={{ width: "100%", height: "100%", display: "block" }}
                onPointerDown={() => selectNewsReportEl(null)}
              />
              {getNewsReportHitBoxes(stageW, stageH, nrCfg).map((box) => {
                const isSel = selectedNewsReportEl === box.key;
                const isHov = hoverNrEl === box.key;
                const isRect = box.key === "mImg" || box.key === "sImg";
                return (
                  <div
                    key={box.key}
                    title={`${box.label} — drag to move, corner to scale${isRect ? ", green bars to resize W/H" : ""}`}
                    onPointerEnter={() => setHoverNrEl(box.key)}
                    onPointerLeave={() => setHoverNrEl((cur) => (cur === box.key ? null : cur))}
                    onPointerDown={(e) => startNrDrag(e, box, "move")}
                    onDoubleClick={(e) => {
                      if (box.key === "heading" || box.key === "subheading") {
                        e.stopPropagation();
                        setInlineEdit({
                          kind: box.key === "heading" ? "nrHeading" : "nrSub",
                          id: box.key,
                          value: box.key === "heading" ? nrCfg.heading.text : nrCfg.subheading.text,
                          x: box.x + box.w / 2,
                          y: box.y + box.h / 2,
                          w: Math.max(200, box.w),
                          fontPx: box.key === "heading" ? 24 : 15,
                          color: nrCfg.colors.ink,
                        });
                      }
                    }}
                    style={{
                      position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h,
                      border: isSel ? "1.5px solid #ffe100" : isHov ? "1px dashed rgba(255,225,0,0.65)" : "1px solid transparent",
                      boxShadow: isSel ? "0 0 0 1px rgba(0,0,0,0.75)" : undefined,
                      cursor: "move", zIndex: box.key === "sImg" ? 2 : box.key === "mImg" ? 3 : 4,
                    }}
                  >
                    {(isSel || isHov) && (
                      <div style={{
                        position: "absolute", top: -18, left: 0, fontSize: 9.5, fontWeight: 700,
                        background: isSel ? "#ffe100" : "rgba(0,0,0,0.78)", color: isSel ? "#111" : "#fff",
                        padding: "1px 5px", borderRadius: 3, whiteSpace: "nowrap", pointerEvents: "none",
                      }}>
                        {box.label}{isSel && posterDragBadge ? ` · ${posterDragBadge}` : ""}
                      </div>
                    )}
                    {isSel && (
                      <>
                        <div className="resize-handle" title="Scale proportionally" onPointerDown={(e) => startNrDrag(e, box, "resize")} />
                        {isRect && (
                          <>
                            <div title="Resize width" onPointerDown={(e) => startNrDrag(e, box, "resizeW")} style={{ position: "absolute", right: -5, top: "50%", transform: "translateY(-50%)", width: 8, height: 22, borderRadius: 4, background: "#22e574", border: "1px solid #041009", cursor: "ew-resize", pointerEvents: "auto" }} />
                            <div title="Resize height" onPointerDown={(e) => startNrDrag(e, box, "resizeH")} style={{ position: "absolute", bottom: -5, left: "50%", transform: "translateX(-50%)", width: 22, height: 8, borderRadius: 4, background: "#22e574", border: "1px solid #041009", cursor: "ns-resize", pointerEvents: "auto" }} />
                          </>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </>
          ) : mkCfg && activeSeg ? (
            <>
              <canvas
                ref={monoKitCanvasRef}
                width={stageW}
                height={stageH}
                style={{ width: "100%", height: "100%", display: "block" }}
                onPointerDown={() => selectMonoKitEl(null)}
              />
              {getMonoKitHitBoxes(stageW, stageH, mkCfg).map((box) => {
                const isSel = selectedMonoKitElId === box.id;
                const isHov = hoverMonoKitEl === box.id;
                const isRect = box.kind === "image" || box.kind === "shape";
                return (
                  <div
                    key={box.id}
                    title={`${box.label} — drag to move, corner to scale${isRect ? ", green bars to resize W/H" : ""}`}
                    onPointerEnter={() => setHoverMonoKitEl(box.id)}
                    onPointerLeave={() => setHoverMonoKitEl((cur) => (cur === box.id ? null : cur))}
                    onPointerDown={(e) => startMonoKitDrag(e, box, "move")}
                    onDoubleClick={(e) => {
                      const el = mkCfg.elements.find((x) => x.id === box.id);
                      if (el?.kind === "text" && el.text) {
                        e.stopPropagation();
                        setInlineEdit({
                          kind: "monoKitText",
                          id: el.id,
                          value: [el.text.line1, el.text.line2].filter(Boolean).join("\n"),
                          x: box.x + box.w / 2,
                          y: box.y + box.h / 2,
                          w: Math.max(200, box.w),
                          fontPx: 20,
                          color: el.text.colorOverride || mkCfg.colors.text,
                        });
                      } else if (el?.kind === "bullets" && el.bullets) {
                        e.stopPropagation();
                        setInlineEdit({
                          kind: "monoKitBullets",
                          id: el.id,
                          value: el.bullets.items,
                          x: box.x + box.w / 2,
                          y: box.y + box.h / 2,
                          w: Math.max(240, box.w),
                          fontPx: 18,
                          color: mkCfg.colors.text,
                        });
                      }
                    }}
                    style={{
                      position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h,
                      border: isSel ? "1.5px solid #ffe100" : isHov ? "1px dashed rgba(255,225,0,0.65)" : "1px solid transparent",
                      boxShadow: isSel ? "0 0 0 1px rgba(0,0,0,0.6)" : undefined,
                      cursor: "move", zIndex: Math.max(2, box.zIndex + 1),
                    }}
                  >
                    {(isSel || isHov) && (
                      <div style={{
                        position: "absolute", top: -18, left: 0, fontSize: 9.5, fontWeight: 700,
                        background: isSel ? "#ffe100" : "rgba(0,0,0,0.78)", color: isSel ? "#111" : "#fff",
                        padding: "1px 5px", borderRadius: 3, whiteSpace: "nowrap", pointerEvents: "none",
                      }}>
                        {box.label}{isSel && posterDragBadge ? ` · ${posterDragBadge}` : ""}
                      </div>
                    )}
                    {isSel && (
                      <>
                        <div className="resize-handle" title="Scale proportionally" onPointerDown={(e) => startMonoKitDrag(e, box, "resize")} />
                        {isRect && (
                          <>
                            <div
                              title="Resize width"
                              onPointerDown={(e) => startMonoKitDrag(e, box, "resizeW")}
                              style={{ position: "absolute", right: -5, top: "50%", transform: "translateY(-50%)", width: 8, height: 22, borderRadius: 4, background: "#22e574", border: "1px solid #041009", cursor: "ew-resize", pointerEvents: "auto" }}
                            />
                            <div
                              title="Resize height"
                              onPointerDown={(e) => startMonoKitDrag(e, box, "resizeH")}
                              style={{ position: "absolute", bottom: -5, left: "50%", transform: "translateX(-50%)", width: 22, height: 8, borderRadius: 4, background: "#22e574", border: "1px solid #041009", cursor: "ns-resize", pointerEvents: "auto" }}
                            />
                          </>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </>
          ) : (
            activeSeg &&
            [...activeSeg.layers]
              .sort((a, b) => a.zIndex - b.zIndex)
              .map((layer) => renderLayerNode(layer, activeSeg, localT, true))
          )}
        </div>
        {activeTrans?.overlayColor && (activeTrans.overlayAlpha || 0) > 0.005 && (
          <div style={{
            position: "absolute", inset: 0, pointerEvents: "none",
            background: activeTrans.overlayColor,
            opacity: activeTrans.overlayAlpha,
            zIndex: 999,
          }} />
        )}
        {/* Safe Area (5%) guide overlay */}
        {showSafeArea && (
          <div style={{
            position: "absolute", inset: "5%", pointerEvents: "none",
            border: "1px dashed rgba(255,225,0,0.65)", zIndex: 990,
          }} />
        )}
        {/* Rule of Thirds + Center Crosshair */}
        {showGrid && (
          <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 989 }}>
            <div style={{ position: "absolute", left: "33.33%", top: 0, bottom: 0, width: 1, background: "rgba(255,255,255,0.22)" }} />
            <div style={{ position: "absolute", left: "66.66%", top: 0, bottom: 0, width: 1, background: "rgba(255,255,255,0.22)" }} />
            <div style={{ position: "absolute", top: "33.33%", left: 0, right: 0, height: 1, background: "rgba(255,255,255,0.22)" }} />
            <div style={{ position: "absolute", top: "66.66%", left: 0, right: 0, height: 1, background: "rgba(255,255,255,0.22)" }} />
            <div style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 1, background: "rgba(59,130,246,0.38)" }} />
            <div style={{ position: "absolute", top: "50%", left: 0, right: 0, height: 1, background: "rgba(59,130,246,0.38)" }} />
          </div>
        )}
        {/* Inline Double-Click Text Editor */}
        {inlineEdit && (
          <textarea
            autoFocus
            value={inlineEdit.value}
            rows={inlineEdit.kind === "posterHeading" ? 1 : 2}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => setInlineEdit({ ...inlineEdit, value: e.target.value })}
            onBlur={commitInlineEdit}
            onKeyDown={(e) => {
              if (e.key === "Escape") { setInlineEdit(null); return; }
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commitInlineEdit(); }
            }}
            style={{
              position: "absolute",
              left: inlineEdit.x,
              top: inlineEdit.y,
              transform: "translate(-50%, -50%)",
              width: inlineEdit.w,
              fontSize: inlineEdit.fontPx,
              fontWeight: 700,
              color: inlineEdit.color,
              textAlign: "center",
              background:
                inlineEdit.color.startsWith("#") &&
                parseInt(inlineEdit.color.slice(1, 3) || "ff", 16) * 0.299 +
                  parseInt(inlineEdit.color.slice(3, 5) || "ff", 16) * 0.587 +
                  parseInt(inlineEdit.color.slice(5, 7) || "ff", 16) * 0.114 <
                  120
                  ? "rgba(245,245,242,0.94)"
                  : "rgba(10,12,16,0.88)",
              border: "2px solid var(--accent)",
              borderRadius: 6,
              padding: "4px 8px",
              zIndex: 1000,
              resize: "none",
            }}
          />
        )}
      </div>
      <div className="stage-toolbar" onPointerDown={(e) => e.stopPropagation()}>
        <span>{project.aspect.width}×{project.aspect.height}</span>
        <span style={{ color: "#4b5563" }}>|</span>
        <button className={showSafeArea ? "active" : ""} onClick={() => setShowSafeArea((v) => !v)} title="Toggle 5% safe-margin guide">Safe</button>
        <button className={showGrid ? "active" : ""} onClick={() => setShowGrid((v) => !v)} title="Toggle Rule-of-Thirds & center crosshair">Grid</button>
        <select
          value={String(stageZoom)}
          onChange={(e) => setStageZoom(e.target.value === "fit" ? "fit" : (Number(e.target.value) as 0.5 | 1 | 1.5 | 2))}
          style={{ width: 64, padding: "1px 4px", fontSize: 10, borderRadius: 99 }}
          title="Stage zoom"
        >
          <option value="fit">Fit</option>
          <option value="0.5">50%</option>
          <option value="1">100%</option>
          <option value="1.5">150%</option>
          <option value="2">200%</option>
        </select>
        <button
          className={previewQual === 0.5 ? "active" : ""}
          onClick={() => setPreviewQual((q) => (q === 1 ? 0.5 : 1))}
          title="Toggle preview resolution (Full / ½ for smoother scrubbing)"
        >
          {previewQual === 1 ? "Full" : "½ Res"}
        </button>
        <span style={{ color: "#4b5563" }}>|</span>
        <span style={{ maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis" }}>
          {activeSeg ? activeSeg.templateName : "No segment"}
        </span>
      </div>
    </main>
  );
};
