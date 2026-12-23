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
  createPosterCaches,
  getPosterHitBoxes,
  renderLegacyPosterFrame,
  type PosterHitRect,
} from "../engine/posterRenderer";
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
      el.play().catch(() => {});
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
    project, currentTime, isPlaying, activeSegmentId, selectedLayerIds, selectedPosterEl,
    selectLayer, selectPosterEl, updateLayer, updatePosterConfig,
  } = useProjectStore();
  const posterCanvasRef = useRef<HTMLCanvasElement>(null);
  const posterImgsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const posterCachesRef = useRef(createPosterCaches());
  const [posterImgTick, setPosterImgTick] = useState(0);
  const [hoverPosterEl, setHoverPosterEl] = useState<PosterHitRect["key"] | null>(null);
  const [posterDragBadge, setPosterDragBadge] = useState<string | null>(null);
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

  const scale = useMemo(() => {
    return Math.min(boxSize.w / project.aspect.width, boxSize.h / project.aspect.height);
  }, [boxSize, project.aspect]);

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

  // Draw live Legacy Movie Poster canvas frame
  useEffect(() => {
    if (!pCfg || !activeSeg || !posterCanvasRef.current) return;
    const cvs = posterCanvasRef.current;
    if (cvs.width !== stageW || cvs.height !== stageH) {
      cvs.width = stageW;
      cvs.height = stageH;
    }
    const ctx = cvs.getContext("2d");
    if (!ctx) return;
    const localSec = Math.max(0, currentTime - activeSeg.start);
    document.fonts.ready.then(() => {
      renderLegacyPosterFrame(ctx, stageW, stageH, pCfg, localSec, posterImgsRef.current, posterCachesRef.current);
    });
    renderLegacyPosterFrame(ctx, stageW, stageH, pCfg, localSec, posterImgsRef.current, posterCachesRef.current);
  }, [pCfg, activeSeg, stageW, stageH, currentTime, posterImgTick]);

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

  const onPointerMove = (e: React.PointerEvent) => {
    if (handlePosterPointerMove(e)) return;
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
          onPointerDown={(e) => startDrag(e, "move", layer, ev.transform)}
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

  return (
    <main className="viewport-wrap" ref={wrapRef} onPointerDown={() => selectLayer(null)}>
      <div
        className="stage-frame"
        style={{
          width: stageW,
          height: stageH,
          background: `radial-gradient(circle at 50% 48%, ${project.palette.bgCenter} 0%, ${project.palette.bgEdge} 100%)`,
        }}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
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
      </div>
      <div className="stage-meta">
        {project.aspect.width}×{project.aspect.height} • {activeSeg ? `${activeSeg.templateName} (${activeSeg.start.toFixed(1)}–${activeSeg.end.toFixed(1)}s)` : "No segment"}
      </div>
    </main>
  );
};
