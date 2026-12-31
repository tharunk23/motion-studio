import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Copy, Diamond, Eye, EyeOff, Flag, Layers, Lock,
  Maximize2, Minimize2, Pause, Play, Plus, Scissors, SkipBack, Trash2, Unlock, Volume2, VolumeX, ZoomIn, ZoomOut,
} from "lucide-react";
import { evaluateLayerAtTime, findLayerById } from "../engine/evaluator";
import { TRANSITION_OPTIONS } from "../engine/effects";
import { listExpandableTracks, type ExpandableTrackItem } from "../engine/premiumElementOverrides";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { AudioClip, LibraryAudioItem } from "../types/scene";
import { EasingEditor } from "./EasingEditor";

function fmtTimecode(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? "0" : ""}${r.toFixed(r % 1 === 0 ? 0 : 1)}`;
}

function fmtRuler(sec: number, showDecimal: boolean): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  if (showDecimal) return `${m}:${r < 10 ? "0" : ""}${r.toFixed(1)}`;
  return `${m}:${String(Math.round(r)).padStart(2, "0")}`;
}

function pickTickStep(pxPerSec: number): { major: number; minor: number; decimal: boolean } {
  if (pxPerSec >= 140) return { major: 0.5, minor: 0.1, decimal: true };
  if (pxPerSec >= 75) return { major: 1, minor: 0.25, decimal: false };
  if (pxPerSec >= 38) return { major: 2, minor: 0.5, decimal: false };
  if (pxPerSec >= 18) return { major: 5, minor: 1, decimal: false };
  if (pxPerSec >= 9) return { major: 10, minor: 2, decimal: false };
  if (pxPerSec >= 5) return { major: 30, minor: 5, decimal: false };
  return { major: 60, minor: 15, decimal: false };
}

const KF_PROPS = ["x", "y", "scaleX", "scaleY", "rotation", "opacity", "blur"];

export const Timeline: React.FC = () => {
  const {
    project, templates, currentTime, seekVersion, isPlaying, activeSegmentId,
    selectedLayerIds, selectedPremiumIds, selectedMonoKitElId, selectedNewsReportEl, selectedPosterEl, selectedNewsEl, selectedCinemaEl, selectedScarletEl, selectedPrismEl, selectedAudioClipId, backendOnline,
    setCurrentTime, seekTo, setIsPlaying, selectSegment, selectLayer, selectAudioClip,
    swapSegmentTemplate, resizeSegment, splitSegmentAt, duplicateSegment, deleteSegment,
    splitVideoLayerAt, addImageLayerFromAsset, addVideoLayer,
    addAudioClip, updateAudioClip, removeAudioClip, splitAudioClipAt,
    toggleKeyframeAtCurrent, addAllTransformKeyframesAtCurrent, moveKeyframe,
    updateKeyframeValue, updateKeyframeEasing, deleteKeyframe, removeAllKeyframesForProp,
    copyKeyframesFromLayer, pasteKeyframesToLayer, rippleDeleteLayerSection, splitLayerClipAt,
    addPremiumKeyframe, removePremiumKeyframeAt, movePremiumKeyframe, updatePremiumKeyframeEasing,
    setPremiumElementTiming, togglePremiumElementVisible, updateSegmentTransitionDuration, updateLayerTrim,
    selectPosterEl, selectNewsEl, selectCinemaEl, selectScarletEl, selectPrismEl, selectNewsReportEl, selectMonoKitEl,
    copyEasing, copiedEasing, copiedKeyframes, addTimelineMarker, removeTimelineMarker,
    autoKeyframe, setAutoKeyframe, updateLayer,
    setStatus,
  } = useProjectStore();

  const [tlHeight, setTlHeight] = useState(292);
  const [minimized, setMinimized] = useState(false);
  const [pxPerSec, setPxPerSec] = useState(44);
  const [ripple, setRipple] = useState(true);
  const [activeKf, setActiveKf] = useState<{ prop: string; t: number } | null>(null);
  const [dragKf, setDragKf] = useState<{ prop: string; origT: number; curT: number } | null>(null);
  const [kfDragTip, setKfDragTip] = useState<{ label: string; leftPct: number; prop: string } | null>(null);
  const [waveforms, setWaveforms] = useState<Record<string, number[]>>({});
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [libAudio, setLibAudio] = useState<LibraryAudioItem[]>([]);
  const [selectedKfTimes, setSelectedKfTimes] = useState<number[]>([]);
  const [dragTrackKf, setDragTrackKf] = useState<{ origT: number; curT: number } | null>(null);
  const [showDopeSheet, setShowDopeSheet] = useState(false);
  const [expandedSegIds, setExpandedSegIds] = useState<Record<string, boolean>>({});
  const [showFxLane, setShowFxLane] = useState(true);
  const [segmentEaseModal, setSegmentEaseModal] = useState<{ fromT: number; toT: number } | null>(null);
  const [copiedSelKfs, setCopiedSelKfs] = useState<Array<{ prop: string; t: number; value: number; easing: any }> | null>(null);

  const lanesScrollRef = useRef<HTMLDivElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const audioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const draggingRef = useRef<boolean>(false);

  // Sync dock height CSS variable
  useEffect(() => {
    document.documentElement.style.setProperty("--tl-height", `${minimized ? 44 : tlHeight}px`);
  }, [tlHeight, minimized]);

  // Normalize audio clips (backward compat for projects using only project.audioUrl)
  const audioClips: AudioClip[] = useMemo(() => {
    if (project.audioClips && project.audioClips.length > 0) return project.audioClips;
    if (project.audioUrl) {
      return [{
        id: "aud_main",
        name: project.audioName || project.audioUrl.split("/").pop() || "Main Audio",
        url: project.audioUrl,
        start: 0,
        end: project.duration,
        sourceStart: 0,
        sourceEnd: project.duration,
        sourceDuration: project.duration,
        volume: 1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
      }];
    }
    return [];
  }, [project.audioClips, project.audioUrl, project.audioName, project.duration]);

  // Load waveform peaks for any audio clip URL
  useEffect(() => {
    if (!backendOnline) return;
    const urls = new Set(audioClips.map((c) => c.url).filter((u) => u && u.startsWith("/media/audio/")));
    urls.forEach(async (u) => {
      if (waveforms[u]) return;
      try {
        const res = await api.getAudioWaveform(u, 160);
        if (res.peaks.length) {
          setWaveforms((prev) => ({ ...prev, [u]: res.peaks }));
        }
      } catch {
        /* ignore */
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioClips, backendOnline]);

  // Auto-sync <audio> pool elements on seek, scrub, and clip edits
  const syncAudioElements = (time: number, playing: boolean, forceSeek: boolean) => {
    const activeIds = new Set(audioClips.map((c) => c.id));
    audioElsRef.current.forEach((el, id) => {
      if (!activeIds.has(id)) {
        el.pause();
        el.src = "";
        audioElsRef.current.delete(id);
      }
    });

    for (const c of audioClips) {
      let el = audioElsRef.current.get(c.id);
      if (!el) {
        el = new Audio(c.url);
        el.preload = "auto";
        audioElsRef.current.set(c.id, el);
      } else if (el.getAttribute("src") !== c.url) {
        el.src = c.url;
      }

      const inside = time >= c.start && time < c.end;
      if (!inside || c.muted || !playing) {
        if (!el.paused) el.pause();
        if (forceSeek && inside) {
          const tgt = Math.max(0, c.sourceStart + (time - c.start));
          try { el.currentTime = tgt; } catch { /* metadata loading */ }
        }
        continue;
      }

      const rel = time - c.start;
      const dur = Math.max(0.05, c.end - c.start);
      let gain = Math.max(0, Math.min(2, c.volume));
      if (c.fadeIn > 0.02 && rel < c.fadeIn) gain *= rel / c.fadeIn;
      if (c.fadeOut > 0.02 && dur - rel < c.fadeOut) gain *= (dur - rel) / c.fadeOut;
      el.volume = Math.max(0, Math.min(1, gain));

      const tgtSrc = Math.max(0, c.sourceStart + rel);
      if (forceSeek || Math.abs(el.currentTime - tgtSrc) > 0.25) {
        try { el.currentTime = tgtSrc; } catch { /* ignore */ }
      }
      if (el.paused) el.play().catch(() => { });
    }
  };

  useEffect(() => {
    syncAudioElements(useProjectStore.getState().currentTime, useProjectStore.getState().isPlaying, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seekVersion, audioClips]);

  useEffect(() => {
    if (!isPlaying) {
      audioElsRef.current.forEach((el) => el.pause());
      return;
    }
    syncAudioElements(useProjectStore.getState().currentTime, true, true);
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const st = useProjectStore.getState();
      const next = st.currentTime + dt;
      if (next >= st.project.duration) {
        seekTo(0);
        setIsPlaying(false);
        return;
      }
      setCurrentTime(next);
      syncAudioElements(next, true, false);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying]);

  useEffect(() => {
    return () => {
      audioElsRef.current.forEach((el) => {
        el.pause();
        el.src = "";
      });
      audioElsRef.current.clear();
    };
  }, []);

  const totalDur = Math.max(1, project.duration);
  const trackWidthPx = Math.max(900, Math.ceil(totalDur * pxPerSec) + 80);
  const playheadPx = currentTime * pxPerSec;
  const tickStep = pickTickStep(pxPerSec);

  const ticks = useMemo(() => {
    const arr: Array<{ t: number; major: boolean }> = [];
    const maxT = Math.ceil(totalDur / tickStep.major) * tickStep.major;
    const step = tickStep.minor;
    const count = Math.min(2000, Math.floor(maxT / step));
    for (let i = 0; i <= count; i++) {
      const t = Number((i * step).toFixed(3));
      const isMajor = Math.abs(t / tickStep.major - Math.round(t / tickStep.major)) < 0.001;
      arr.push({ t, major: isMajor });
    }
    return arr;
  }, [totalDur, tickStep]);

  const activeSeg = project.segments.find((s) => s.id === activeSegmentId) || project.segments[0];
  const expandedSegs = useMemo(
    () => project.segments.filter((s) => Boolean(expandedSegIds[s.id])),
    [project.segments, expandedSegIds]
  );
  const toggleSegExpanded = (segId: string) => {
    setExpandedSegIds((prev) => ({ ...prev, [segId]: !prev[segId] }));
  };
  const allWordTicks = useMemo(() => {
    const out: Array<{ word: string; start: number; end: number }> = [];
    for (const s of project.segments) {
      if (!s.words?.length) continue;
      for (const w of s.words) out.push(w);
    }
    return out;
  }, [project.segments]);
  const snapTime = (rawSec: number, segStart: number, segEnd: number): number => {
    if (project.snapping === false) return rawSec;
    const threshold = Math.max(0.06, Math.min(0.22, 8 / Math.max(12, pxPerSec)));
    const targets: number[] = [currentTime, segStart, segEnd, ...(project.beatMarkers || [])];
    for (const mk of project.markers || []) targets.push(mk.t);
    for (const w of allWordTicks) {
      if (w.start >= segStart - 0.5 && w.start <= segEnd + 0.5) targets.push(w.start);
    }
    let best = rawSec;
    let bestD = threshold;
    for (const tg of targets) {
      const d = Math.abs(tg - rawSec);
      if (d < bestD) { bestD = d; best = tg; }
    }
    return best;
  };
  const selectExpandedTrack = (seg: typeof activeSeg, item: ExpandableTrackItem) => {
    if (!seg) return;
    selectSegment(seg.id);
    if (!item.isPremium) {
      selectLayer(item.key, false);
      return;
    }
    if (seg.posterConfig) selectPosterEl(item.key as any);
    else if (seg.newsReportConfig) selectNewsReportEl(item.key as any);
    else if (seg.newsConfig) selectNewsEl(item.key as any);
    else if (seg.cinemaConfig) selectCinemaEl(item.key as any);
    else if (seg.scarletConfig) selectScarletEl(item.key as any);
    else if (seg.prismConfig) selectPrismEl(item.key as any);
    else if (seg.monoKitConfig) selectMonoKitEl(item.key);
  };
  const startExpandedBarDrag = (
    e: React.PointerEvent,
    seg: NonNullable<typeof activeSeg>,
    item: ExpandableTrackItem,
    mode: "move" | "trimLeft" | "trimRight"
  ) => {
    e.stopPropagation();
    selectExpandedTrack(seg, item);
    const el = e.currentTarget as HTMLElement;
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const startX = e.clientX;
    const origS = item.start;
    const origE = item.end;
    const segDur = Math.max(0.05, seg.end - seg.start);
    const onMove = (ev: PointerEvent) => {
      const dt = (ev.clientX - startX) / Math.max(1, segDur * pxPerSec);
      let ns = origS;
      let ne = origE;
      if (mode === "move") {
        const span = origE - origS;
        const candAbsStart = snapTime(seg.start + Math.max(0, Math.min(1 - span, origS + dt)) * segDur, seg.start, seg.end);
        ns = Math.max(0, Math.min(1 - span, (candAbsStart - seg.start) / segDur));
        ne = ns + span;
      } else if (mode === "trimLeft") {
        const candAbs = snapTime(seg.start + Math.max(0, Math.min(origE - 0.02, origS + dt)) * segDur, seg.start, seg.end);
        ns = Math.max(0, Math.min(origE - 0.02, (candAbs - seg.start) / segDur));
      } else {
        const candAbs = snapTime(seg.start + Math.max(origS + 0.02, Math.min(1, origE + dt)) * segDur, seg.start, seg.end);
        ne = Math.max(origS + 0.02, Math.min(1, (candAbs - seg.start) / segDur));
      }
      if (item.isPremium) setPremiumElementTiming(seg.id, item.key, ns, ne, false);
      else updateLayerTrim(seg.id, item.key, ns, ne, false);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (item.isPremium) {
        const cur = useProjectStore.getState().project.segments.find((s) => s.id === seg.id)?.premiumTimingOverrides?.[item.key];
        if (cur) setPremiumElementTiming(seg.id, item.key, cur.start, cur.end, true);
      } else {
        const segNow = useProjectStore.getState().project.segments.find((s) => s.id === seg.id);
        const lNow = segNow ? findLayerById(segNow.layers, item.key) : null;
        if (lNow) updateLayerTrim(seg.id, item.key, lNow.start, lNow.end, true);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const startTransDrag = (e: React.PointerEvent, segId: string, which: "in" | "out", origDur: number) => {
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const startX = e.clientX;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const delta = (which === "in" ? dx : -dx) / Math.max(10, pxPerSec);
      updateSegmentTransitionDuration(segId, which, Math.max(0.05, Math.min(4.0, origDur + delta)), false);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const selectedLayer =
    activeSeg && selectedLayerIds.length === 1 ? findLayerById(activeSeg.layers, selectedLayerIds[0]) : null;
  const localT = activeSeg
    ? Math.max(0, Math.min(1, (currentTime - activeSeg.start) / Math.max(0.05, activeSeg.end - activeSeg.start)))
    : 0;
  const evaluated = selectedLayer ? evaluateLayerAtTime(selectedLayer, localT) : null;

  // Unified track target: works for BOTH standard layers AND ALL premium template layers/groups!
  const activeTrack = useMemo(() => {
    if (!activeSeg) return null;
    if (selectedLayer) {
      return {
        isPremium: false,
        key: selectedLayer.id,
        name: selectedLayer.name,
        start: selectedLayer.start,
        end: selectedLayer.end,
        keyframes: selectedLayer.keyframes || {},
      };
    }
    const segDur = Math.max(0.05, activeSeg.end - activeSeg.start);
    const getPremKfs = (k: string) => activeSeg.premiumKeyframes?.[k] || {};

    // Check selected premium group first
    if (selectedPremiumIds.length === 1) {
      const grp = (activeSeg.groups || []).find((g) => g.id === selectedPremiumIds[0]);
      if (grp) {
        return { isPremium: true, key: grp.id, name: `${grp.name} (${grp.memberIds.length})`, start: 0, end: 1, keyframes: getPremKfs(grp.id) };
      }
    }
    if (activeSeg.monoKitConfig) {
      const targetId = selectedMonoKitElId || (selectedPremiumIds.length ? selectedPremiumIds[0] : null);
      const el = targetId ? activeSeg.monoKitConfig.elements.find((e) => e.id === targetId) : null;
      if (el) {
        const s = Math.max(0, Math.min(0.85, (el.anim?.delay || 0) / segDur));
        const e = 1;
        const baseKfs = getPremKfs(el.id);
        // Show the element's built-in entrance timing as diamonds if user hasn't added custom ones yet
        const kfs = Object.keys(baseKfs).length
          ? baseKfs
          : { anim: [{ t: Number(s.toFixed(3)), value: 0, easing: "easeOut" }, { t: Number(Math.min(1, s + (el.anim?.dur || 0.5) / segDur).toFixed(3)), value: 1, easing: "linear" }] };
        return { isPremium: true, key: el.id, name: el.label, start: s, end: e, keyframes: kfs };
      }
    }
    const premId =
      (activeSeg.newsReportConfig && (selectedNewsReportEl || selectedPremiumIds[0])) ||
      (activeSeg.posterConfig && (selectedPosterEl || selectedPremiumIds[0])) ||
      (activeSeg.newsConfig && (selectedNewsEl || selectedPremiumIds[0])) ||
      (activeSeg.cinemaConfig && (selectedCinemaEl || selectedPremiumIds[0])) ||
      (activeSeg.scarletConfig && (selectedScarletEl || selectedPremiumIds[0])) ||
      (activeSeg.prismConfig && (selectedPrismEl || selectedPremiumIds[0])) ||
      null;
    if (premId) {
      const prettyMap: Record<string, string> = {
        mImg: "m_img (Main)", sImg: "s_img (Sub)", bImg: "b_img (BG)",
        heading: "Heading", subheading: "Subheading", subHeading: "Subheading",
        mainHeading: "Main Heading", main: "Main Image", secondary: "Secondary Image",
        subjectA: "Subject A", subjectB: "Subject B", title: "Title",
        banner: "Banner", icon: "Icon", quote: "Quote", rectLeft: "Left Frame",
        rectRightTop: "Right Top", rectRightBottom: "Right Bottom",
      };
      return {
        isPremium: true,
        key: String(premId),
        name: prettyMap[String(premId)] || String(premId),
        start: 0,
        end: 1,
        keyframes: getPremKfs(String(premId)),
      };
    }
    return null;
  }, [
    activeSeg, selectedLayer, selectedPremiumIds, selectedMonoKitElId,
    selectedNewsReportEl, selectedPosterEl, selectedNewsEl, selectedCinemaEl, selectedScarletEl, selectedPrismEl,
  ]);

  // All video layers across segments positioned on the Video Track
  const videoBars = useMemo(() => {
    const bars: Array<{ segId: string; segStart: number; segDur: number; layerId: string; name: string; start: number; end: number; relStart: number; relEnd: number; isBg: boolean }> = [];
    for (const seg of project.segments) {
      const dur = Math.max(0.1, seg.end - seg.start);
      for (const l of seg.layers) {
        if (l.type === "video" && l.video && l.visible) {
          bars.push({
            segId: seg.id,
            segStart: seg.start,
            segDur: dur,
            layerId: l.id,
            name: l.name,
            start: seg.start + l.start * dur,
            end: seg.start + l.end * dur,
            relStart: l.start,
            relEnd: l.end,
            isBg: Boolean(l.video.isBackground),
          });
        }
      }
    }
    return bars;
  }, [project.segments]);

  // All added/active image layers across ALL templates (standard, custom, AND premium!)
  const imageBars = useMemo(() => {
    const bars: Array<{ segId: string; segStart: number; segDur: number; layerId: string; name: string; start: number; end: number; relStart: number; relEnd: number; isBg: boolean }> = [];
    for (const seg of project.segments) {
      const dur = Math.max(0.1, seg.end - seg.start);
      for (const l of seg.layers) {
        if (l.type === "image" && l.image?.url && l.visible) {
          bars.push({
            segId: seg.id,
            segStart: seg.start,
            segDur: dur,
            layerId: l.id,
            name: l.name,
            start: seg.start + l.start * dur,
            end: seg.start + l.end * dur,
            relStart: l.start,
            relEnd: l.end,
            isBg: Boolean(l.image.fit === "cover" && l.image.width >= 0.98),
          });
        }
      }
    }
    return bars;
  }, [project.segments]);

  const startMediaLayerDrag = (
    e: React.PointerEvent,
    bar: { segId: string; segDur: number; layerId: string; name: string; relStart: number; relEnd: number },
    mode: "move" | "trimLeft" | "trimRight"
  ) => {
    e.stopPropagation();
    selectSegment(bar.segId);
    selectLayer(bar.layerId);
    const startX = e.clientX;
    const origS = bar.relStart;
    const origE = bar.relEnd;
    const span = Math.max(0.05, origE - origS);
    const targetEl = e.currentTarget as HTMLElement;
    try { targetEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    draggingRef.current = true;

    const onMove = (ev: PointerEvent) => {
      const dSec = (ev.clientX - startX) / Math.max(1, pxPerSec);
      const dRel = dSec / Math.max(0.1, bar.segDur);
      let ns = origS;
      let ne = origE;
      if (mode === "move") {
        ns = Math.max(0, Math.min(1 - span, origS + dRel));
        ne = ns + span;
      } else if (mode === "trimLeft") {
        ns = Math.max(0, Math.min(origE - 0.04, origS + dRel));
      } else {
        ne = Math.min(1, Math.max(origS + 0.04, origE + dRel));
      }
      updateLayer(bar.segId, bar.layerId, (l) => ({
        ...l,
        start: Number(ns.toFixed(4)),
        end: Number(ne.toFixed(4)),
      }), false);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      try { targetEl.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      draggingRef.current = false;
      setStatus(`Updated timing for "${bar.name}"`);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const fitZoom = () => {
    const el = lanesScrollRef.current;
    if (!el) return;
    const avail = Math.max(300, el.clientWidth - 40);
    setPxPerSec(Math.max(2, Math.min(200, Number((avail / totalDur).toFixed(2)))));
    el.scrollLeft = 0;
  };

  const adjustZoom = (factor: number) => {
    const nextZoom = Math.max(2, Math.min(240, Number((pxPerSec * factor).toFixed(2))));
    const el = lanesScrollRef.current;
    if (el) {
      const centerT = currentTime;
      setPxPerSec(nextZoom);
      requestAnimationFrame(() => {
        el.scrollLeft = Math.max(0, centerT * nextZoom - el.clientWidth * 0.4);
      });
    } else {
      setPxPerSec(nextZoom);
    }
  };

  // Drag top edge to resize timeline dock height
  const startDockResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = minimized ? 260 : tlHeight;
    setMinimized(false);
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(150, Math.min(Math.round(window.innerHeight * 0.65), startH + (startY - ev.clientY)));
      setTlHeight(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // Scrub ruler
  const onRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const scrub = (clientX: number) => {
      const rect = el.getBoundingClientRect();
      const t = Math.max(0, Math.min(totalDur, (clientX - rect.left) / pxPerSec));
      seekTo(t);
    };
    scrub(e.clientX);
    const onMove = (ev: PointerEvent) => scrub(ev.clientX);
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // Drag segment left/right edge to reduce or increase duration
  const startSegEdgeDrag = (e: React.PointerEvent, segId: string, edge: "left" | "right", origTime: number) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    draggingRef.current = true;
    const onMove = (ev: PointerEvent) => {
      const dt = (ev.clientX - startX) / pxPerSec;
      resizeSegment(segId, edge, origTime + dt, ripple, false);
    };
    const onUp = (ev: PointerEvent) => {
      draggingRef.current = false;
      const dt = (ev.clientX - startX) / pxPerSec;
      resizeSegment(segId, edge, origTime + dt, ripple, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // Drag audio clip body (move) or edge (trim)
  const startAudioDrag = (
    e: React.PointerEvent,
    clip: AudioClip,
    mode: "move" | "trimLeft" | "trimRight"
  ) => {
    e.stopPropagation();
    e.preventDefault();
    selectAudioClip(clip.id);
    const startX = e.clientX;
    const orig = { ...clip };
    const onMove = (ev: PointerEvent) => {
      const dt = (ev.clientX - startX) / pxPerSec;
      if (mode === "move") {
        const dur = orig.end - orig.start;
        const ns = Math.max(0, orig.start + dt);
        updateAudioClip(clip.id, { start: ns, end: ns + dur }, false);
      } else if (mode === "trimLeft") {
        const maxDt = orig.end - orig.start - 0.15;
        const clampedDt = Math.max(-orig.sourceStart, Math.min(maxDt, dt));
        updateAudioClip(clip.id, {
          start: orig.start + clampedDt,
          sourceStart: orig.sourceStart + clampedDt,
        }, false);
      } else {
        const maxEnd = orig.sourceDuration ? orig.start + (orig.sourceDuration - orig.sourceStart) : orig.end + 600;
        const ne = Math.max(orig.start + 0.15, Math.min(maxEnd, orig.end + dt));
        updateAudioClip(clip.id, {
          end: ne,
          sourceEnd: orig.sourceStart + (ne - orig.start),
        }, false);
      }
    };
    const onUp = () => {
      updateAudioClip(clip.id, {}, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // Smooth 60-120fps keyframe diamond drag (local visual state during drag, single store commit on release)
  const startKfDrag = (e: React.PointerEvent, prop: string, origT: number) => {
    if (!activeSeg || !selectedLayer) return;
    e.stopPropagation();
    e.preventDefault();
    const lane = e.currentTarget.parentElement;
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    let curT = origT;
    setActiveKf({ prop, t: origT });
    setDragKf({ prop, origT, curT: origT });
    const segDur = Math.max(0.1, activeSeg.end - activeSeg.start);

    const onMove = (ev: PointerEvent) => {
      let nt = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      // Gentle magnetic snap only right at edges/playhead so sliding feels buttery-smooth
      if (!ev.shiftKey) {
        const snaps = [0, 0.25, 0.5, 0.75, 1, localT];
        for (const s of snaps) {
          if (Math.abs(nt - s) < 0.008) { nt = s; break; }
        }
      }
      curT = Number(nt.toFixed(3));
      setDragKf({ prop, origT, curT });
      setActiveKf({ prop, t: curT });
      setKfDragTip({ prop, leftPct: curT * 100, label: `${(activeSeg.start + curT * segDur).toFixed(2)}s (t=${curT})` });
    };
    const onUp = () => {
      setDragKf(null);
      setKfDragTip(null);
      if (Math.abs(curT - origT) >= 0.001) {
        moveKeyframe(activeSeg.id, selectedLayer.id, prop, origT, curT, true);
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleSmartSplit = () => {
    if (selectedAudioClipId) {
      splitAudioClipAt(selectedAudioClipId, currentTime);
      return;
    }
    if (activeSeg && selectedLayer?.type === "video") {
      splitVideoLayerAt(activeSeg.id, selectedLayer.id, currentTime);
      return;
    }
    if (activeSeg) {
      splitSegmentAt(activeSeg.id, currentTime);
    }
  };

  const handleUploadAudio = async (file: File) => {
    setStatus("Uploading audio clip...");
    try {
      if (backendOnline) {
        const res = await api.uploadAudioClip(file);
        const dur = res.duration || 10;
        addAudioClip({
          name: res.name,
          url: res.url,
          start: Number(currentTime.toFixed(2)),
          end: Number((currentTime + dur).toFixed(2)),
          sourceStart: 0,
          sourceEnd: dur,
          sourceDuration: dur,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
        });
        if (res.peaks?.length) setWaveforms((prev) => ({ ...prev, [res.url]: res.peaks }));
      } else {
        const url = URL.createObjectURL(file);
        addAudioClip({
          name: file.name.replace(/\.[^.]+$/, ""),
          url,
          start: Number(currentTime.toFixed(2)),
          end: Number((currentTime + 15).toFixed(2)),
          sourceStart: 0,
          sourceEnd: 15,
          sourceDuration: null,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
        });
      }
      setAudioMenuOpen(false);
    } catch (e: unknown) {
      setStatus(`Audio upload error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const openAudioMenu = async () => {
    const next = !audioMenuOpen;
    setAudioMenuOpen(next);
    if (next && backendOnline) {
      try {
        setLibAudio(await api.listLibraryAudio());
      } catch {
        /* ignore */
      }
    }
  };

  const getEvalValue = (prop: string): number => {
    if (!evaluated || !selectedLayer) return 0;
    switch (prop) {
      case "x": return evaluated.transform.x;
      case "y": return evaluated.transform.y;
      case "scaleX": return evaluated.transform.scaleX;
      case "scaleY": return evaluated.transform.scaleY;
      case "rotation": return evaluated.transform.rotation;
      case "opacity": return evaluated.transform.opacity;
      case "blur": return evaluated.blur;
      case "drawProgress": return evaluated.drawProgress;
      default: return 0;
    }
  };

  const kfPropsToShow = useMemo(() => {
    if (!selectedLayer) return [];
    const base = selectedLayer.type === "arrow" ? ["drawProgress", "opacity"] : KF_PROPS;
    const extra = Object.keys(selectedLayer.keyframes || {}).filter((k) => !base.includes(k));
    return [...base, ...extra];
  }, [selectedLayer]);

  return (
    <section className="timeline">
      <div className="tl-resize-bar" title="Drag to resize timeline height" onPointerDown={startDockResize} />
      <input
        ref={audioInputRef}
        type="file"
        accept=".mp3,.wav,.m4a,.aac,.ogg,.flac,.webm"
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) handleUploadAudio(f);
        }}
      />

      <div className="tl-controls">
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button className="icon-btn" title="Jump to start" onClick={() => seekTo(0)}><SkipBack size={13} /></button>
          <button className="primary icon-btn" style={{ padding: "5px 10px" }} onClick={() => setIsPlaying(!isPlaying)}>
            {isPlaying ? <Pause size={13} /> : <Play size={13} />}
          </button>
          <span style={{ fontFamily: "JetBrains Mono, monospace", fontSize: 12, minWidth: 112 }}>
            {fmtTimecode(currentTime)} / {fmtTimecode(totalDur)}
          </span>
          <button title="Split active segment / video / audio clip at playhead" onClick={handleSmartSplit}>
            <Scissors size={12} /> Split
          </button>
          <label className="chk" style={{ fontSize: 11 }} title="When resizing a segment edge, shift following segments automatically">
            <input type="checkbox" checked={ripple} onChange={(e) => setRipple(e.target.checked)} />
            Ripple
          </label>
          <label className="chk" style={{ fontSize: 11 }} title="When dragging a keyframed layer on canvas, record a keyframe at the playhead automatically">
            <input type="checkbox" checked={autoKeyframe} onChange={(e) => setAutoKeyframe(e.target.checked)} />
            Auto-KF
          </label>
          {activeSeg && (
            <>
              <button className="icon-btn" title="Duplicate active segment" onClick={() => duplicateSegment(activeSeg.id)}>
                <Copy size={12} />
              </button>
              <button className="icon-btn danger" title="Delete active segment" onClick={() => deleteSegment(activeSeg.id)}>
                <Trash2 size={12} />
              </button>
            </>
          )}
          {activeTrack && activeSeg && (() => {
            const segDur = Math.max(0.05, activeSeg.end - activeSeg.start);
            const allTimes = Array.from(
              new Set(
                Object.values(activeTrack.keyframes || {})
                  .flatMap((list) => list.map((k) => Number(k.t.toFixed(3))))
              )
            ).sort((a, b) => a - b);
            const prevT = [...allTimes].reverse().find((t) => t < localT - 0.015);
            const nextT = allTimes.find((t) => t > localT + 0.015);
            const hasAtNow = allTimes.some((t) => Math.abs(t - localT) < 0.02);
            return (
              <div style={{ display: "flex", alignItems: "center", gap: 3, marginLeft: 6, paddingLeft: 8, borderLeft: "1px solid var(--border)" }}>
                <button
                  className="icon-btn"
                  disabled={prevT === undefined}
                  title="Previous keyframe"
                  onClick={() => prevT !== undefined && seekTo(activeSeg.start + prevT * segDur)}
                >
                  <ChevronLeft size={12} />
                </button>
                <button
                  className="icon-btn"
                  style={{ color: "#68f5a4" }}
                  title="Add keyframe (◆+) at playhead"
                  onClick={() => {
                    if (!activeTrack.isPremium && selectedLayer && evaluated) {
                      addAllTransformKeyframesAtCurrent(activeSeg.id, selectedLayer.id, evaluated.transform, evaluated.blur);
                    } else {
                      addPremiumKeyframe(activeSeg.id, activeTrack.key, localT);
                      setStatus(`Added keyframe on ${activeTrack.name}`);
                    }
                  }}
                >
                  <Diamond size={11} />+
                </button>
                <button
                  className="icon-btn"
                  style={{ color: "#fca5a5" }}
                  disabled={!hasAtNow && selectedKfTimes.length === 0}
                  title="Remove keyframe (◆−) at playhead"
                  onClick={() => {
                    const targets = selectedKfTimes.length > 0 ? selectedKfTimes : [localT];
                    if (!activeTrack.isPremium && selectedLayer) {
                      Object.keys(selectedLayer.keyframes || {}).forEach((prop) => {
                        (selectedLayer.keyframes[prop] || []).forEach((k) => {
                          if (targets.some((tt) => Math.abs(k.t - tt) < 0.025)) {
                            deleteKeyframe(activeSeg.id, selectedLayer.id, prop, k.t);
                          }
                        });
                      });
                    } else {
                      targets.forEach((tt) => removePremiumKeyframeAt(activeSeg.id, activeTrack.key, tt, activeTrack.keyframes));
                    }
                    setSelectedKfTimes([]);
                  }}
                >
                  <Diamond size={11} />−
                </button>
                <button
                  className="icon-btn"
                  disabled={nextT === undefined}
                  title="Next keyframe"
                  onClick={() => nextT !== undefined && seekTo(activeSeg.start + nextT * segDur)}
                >
                  <ChevronRight size={12} />
                </button>
                <button
                  className="icon-btn"
                  disabled={activeTrack.isPremium}
                  title="Split selected layer clip at playhead"
                  onClick={() => selectedLayer && splitLayerClipAt(activeSeg.id, selectedLayer.id, currentTime)}
                >
                  <Scissors size={11} />
                </button>
                <button
                  className="icon-btn danger"
                  disabled={activeTrack.isPremium}
                  title="Ripple delete selected section & shift following keyframes"
                  onClick={() => selectedLayer && rippleDeleteLayerSection(activeSeg.id, selectedLayer.id, currentTime)}
                >
                  <Trash2 size={11} />
                </button>
                <button
                  className="icon-btn"
                  title="Copy keyframes"
                  onClick={() => {
                    if (selectedKfTimes.length > 0) {
                      const bundle: Array<{ prop: string; t: number; value: number; easing: any }> = [];
                      Object.entries(activeTrack.keyframes || {}).forEach(([prop, list]) => {
                        list.forEach((k) => {
                          if (selectedKfTimes.some((tt) => Math.abs(k.t - tt) < 0.025)) {
                            bundle.push({ prop, t: k.t, value: k.value, easing: k.easing });
                          }
                        });
                      });
                      setCopiedSelKfs(bundle);
                      setStatus(`Copied ${bundle.length} keyframe(s)`);
                    } else if (selectedLayer) {
                      copyKeyframesFromLayer(activeSeg.id, selectedLayer.id);
                    }
                  }}
                >
                  <Copy size={11} />
                </button>
                {(copiedSelKfs?.length || copiedKeyframes) && (
                  <button
                    style={{ padding: "2px 6px", fontSize: 10 }}
                    title="Paste keyframes"
                    onClick={() => {
                      if (copiedSelKfs && copiedSelKfs.length) {
                        copiedSelKfs.forEach((item) => {
                          if (!activeTrack.isPremium && selectedLayer) {
                            toggleKeyframeAtCurrent(activeSeg.id, selectedLayer.id, item.prop, item.value, item.easing);
                          } else {
                            addPremiumKeyframe(activeSeg.id, activeTrack.key, localT, item.prop, item.value, item.easing);
                          }
                        });
                        setStatus(`Pasted ${copiedSelKfs.length} keyframe(s) at playhead`);
                      } else if (selectedLayer) {
                        pasteKeyframesToLayer(activeSeg.id, selectedLayer.id);
                      }
                    }}
                  >
                    Paste
                  </button>
                )}
              </div>
            );
          })()}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button className="icon-btn" title="Zoom out timeline" onClick={() => adjustZoom(0.65)}><ZoomOut size={13} /></button>
          <input
            type="range"
            min={2}
            max={240}
            step={1}
            value={Math.min(240, Math.round(pxPerSec))}
            style={{ width: 92 }}
            onChange={(e) => setPxPerSec(Number(e.target.value))}
          />
          <button className="icon-btn" title="Zoom in timeline" onClick={() => adjustZoom(1.45)}><ZoomIn size={13} /></button>
          <button style={{ padding: "4px 8px", fontSize: 11 }} onClick={fitZoom}>Fit</button>
          <button
            className="icon-btn"
            title="Add timeline marker at playhead"
            onClick={() => addTimelineMarker(`M${(project.markers?.length || 0) + 1}`)}
          >
            <Flag size={12} />
          </button>
          <span className="hint" style={{ fontSize: 10, minWidth: 42 }}>{Math.round(pxPerSec)}px/s</span>
          <button
            className="icon-btn"
            title={minimized ? "Restore timeline" : "Minimize timeline"}
            onClick={() => setMinimized(!minimized)}
          >
            {minimized ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
          <button
            className="icon-btn"
            title={tlHeight > 380 ? "Normal height" : "Maximize timeline"}
            onClick={() => {
              setMinimized(false);
              setTlHeight((h) => (h > 380 ? 292 : Math.round(window.innerHeight * 0.56)));
            }}
          >
            {tlHeight > 380 ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </div>

      {!minimized && (
        <div className="tl-body">
          {/* 1-Click Motion Chips + hint when a layer is selected */}
          {activeTrack && activeSeg && (
            <div className="motion-chips-bar">
              <span className="hint" style={{ fontSize: 10, marginRight: 4 }}>
                <strong style={{ color: "#ffe100" }}>{activeTrack.name}</strong> · Move playhead → drag on canvas:
              </span>
              {!activeTrack.isPremium && selectedLayer && (
                <>
                  {(
                    [
                      ["Fade In", (l: typeof selectedLayer) => ({ opacity: [{ t: 0, value: 0, easing: "easeOut" }, { t: 0.3, value: l.transform.opacity || 1, easing: "linear" }] })],
                      ["Pop", (l: typeof selectedLayer) => ({ scaleX: [{ t: 0, value: 0.3, easing: "back" }, { t: 0.35, value: l.transform.scaleX || 1, easing: "easeOut" }], scaleY: [{ t: 0, value: 0.3, easing: "back" }, { t: 0.35, value: l.transform.scaleY || 1, easing: "easeOut" }] })],
                      ["Slide ←", (l: typeof selectedLayer) => ({ x: [{ t: 0, value: l.transform.x + 0.35, easing: "easeOut" }, { t: 0.38, value: l.transform.x, easing: "easeOut" }], opacity: [{ t: 0, value: 0, easing: "easeOut" }, { t: 0.25, value: 1, easing: "linear" }] })],
                      ["Slide →", (l: typeof selectedLayer) => ({ x: [{ t: 0, value: l.transform.x - 0.35, easing: "easeOut" }, { t: 0.38, value: l.transform.x, easing: "easeOut" }], opacity: [{ t: 0, value: 0, easing: "easeOut" }, { t: 0.25, value: 1, easing: "linear" }] })],
                      ["Slide ↑", (l: typeof selectedLayer) => ({ y: [{ t: 0, value: l.transform.y + 0.16, easing: "easeOut" }, { t: 0.38, value: l.transform.y, easing: "easeOut" }], opacity: [{ t: 0, value: 0, easing: "easeOut" }, { t: 0.25, value: 1, easing: "linear" }] })],
                      ["Zoom In", (l: typeof selectedLayer) => ({ scaleX: [{ t: 0, value: 0.65, easing: "easeOut" }, { t: 1, value: (l.transform.scaleX || 1) * 1.15, easing: "linear" }], scaleY: [{ t: 0, value: 0.65, easing: "easeOut" }, { t: 1, value: (l.transform.scaleY || 1) * 1.15, easing: "linear" }] })],
                      ["Ken Burns", (l: typeof selectedLayer) => ({ scaleX: [{ t: 0, value: 1.0, easing: "linear" }, { t: 1, value: (l.transform.scaleX || 1) * 1.16, easing: "linear" }], scaleY: [{ t: 0, value: 1.0, easing: "linear" }, { t: 1, value: (l.transform.scaleY || 1) * 1.16, easing: "linear" }] })],
                      ["Bounce", (l: typeof selectedLayer) => ({ y: [{ t: 0, value: l.transform.y - 0.18, easing: "bounce" }, { t: 0.5, value: l.transform.y, easing: "easeOut" }] })],
                      ["Float", (l: typeof selectedLayer) => ({ y: [{ t: 0, value: l.transform.y, easing: "easeInOut" }, { t: 0.5, value: l.transform.y - 0.03, easing: "easeInOut" }, { t: 1, value: l.transform.y, easing: "easeInOut" }] })],
                    ] as Array<[string, (l: NonNullable<typeof selectedLayer>) => Record<string, any[]>]>
                  ).map(([lbl, makeKfs]) => (
                    <button
                      key={lbl}
                      style={{ padding: "2px 7px", fontSize: 10, flexShrink: 0 }}
                      onClick={() => {
                        updateLayer(activeSeg.id, selectedLayer.id, (l) => ({
                          ...l,
                          keyframes: { ...l.keyframes, ...makeKfs(l) },
                        }));
                        setStatus(`Applied "${lbl}" motion to ${selectedLayer.name}`);
                      }}
                    >
                      {lbl}
                    </button>
                  ))}
                </>
              )}
              <button
                style={{ marginLeft: "auto", padding: "2px 7px", fontSize: 10, flexShrink: 0 }}
                onClick={() => setShowDopeSheet((v) => !v)}
              >
                {showDopeSheet ? "Hide Property Tracks ▴" : "Property Tracks ▾"}
              </button>
            </div>
          )}
          <div className="tl-grid">
            <div className="tl-headers">
              <div className="tl-hdr ruler">Time (s)</div>
              <div className="tl-hdr scenes" style={{ gap: 4 }}>
                <span style={{ flex: 1 }}>Scenes</span>
                <button
                  className="icon-btn"
                  style={{ padding: "1px 5px", fontSize: 9.5, gap: 2, display: "inline-flex", alignItems: "center", borderColor: activeSeg && expandedSegIds[activeSeg.id] ? "#ffe100" : undefined, color: activeSeg && expandedSegIds[activeSeg.id] ? "#ffe100" : undefined }}
                  title="Expand / collapse all layers inside the active template on the timeline"
                  onClick={() => activeSeg && toggleSegExpanded(activeSeg.id)}
                >
                  <Layers size={10} />
                  {activeSeg && expandedSegIds[activeSeg.id] ? "▾" : "▸"}
                </button>
                <span style={{ fontWeight: 400 }}>{project.segments.length}</span>
              </div>
              {expandedSegs.map((eseg) => {
                const tracks = listExpandableTracks(eseg);
                return tracks.map((item) => {
                  const isSel =
                    activeSegmentId === eseg.id &&
                    (item.isPremium
                      ? (selectedPosterEl === item.key || selectedNewsReportEl === item.key || selectedNewsEl === item.key || selectedCinemaEl === item.key || selectedScarletEl === item.key || selectedPrismEl === item.key || selectedMonoKitElId === item.key)
                      : selectedLayerIds.includes(item.key));
                  const segDur = Math.max(0.05, eseg.end - eseg.start);
                  const playFrac = Math.max(0, Math.min(1, (currentTime - eseg.start) / segDur));
                  return (
                    <div
                      key={`exp_hdr_${eseg.id}_${item.key}`}
                      className="tl-hdr"
                      onClick={() => selectExpandedTrack(eseg, item)}
                      style={{
                        height: 28,
                        display: "flex",
                        alignItems: "center",
                        gap: 3,
                        padding: "0 5px 0 8px",
                        cursor: "pointer",
                        background: isSel ? "rgba(255,225,0,0.10)" : "rgba(15,23,42,0.55)",
                        borderLeft: `3px solid ${item.color}`,
                        fontSize: 9.5,
                      }}
                      title={`${item.label} — click to select, [ / ] to trim in/out to playhead`}
                    >
                      <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: isSel ? "#ffe100" : item.visible ? "#e2e8f0" : "#64748b", fontWeight: isSel ? 700 : 500 }}>
                        {item.label}
                      </span>
                      <button
                        className="icon-btn"
                        style={{ padding: "0 2px", fontSize: 9, lineHeight: 1 }}
                        title="Trim In to playhead ([)"
                        onClick={(e) => {
                          e.stopPropagation();
                          const ns = Math.min(item.end - 0.03, playFrac);
                          if (item.isPremium) setPremiumElementTiming(eseg.id, item.key, ns, item.end);
                          else updateLayerTrim(eseg.id, item.key, ns, item.end);
                          setStatus(`Trimmed ${item.label} IN → ${currentTime.toFixed(2)}s`);
                        }}
                      >
                        [
                      </button>
                      <button
                        className="icon-btn"
                        style={{ padding: "0 2px", fontSize: 9, lineHeight: 1 }}
                        title="Trim Out to playhead (])"
                        onClick={(e) => {
                          e.stopPropagation();
                          const ne = Math.max(item.start + 0.03, playFrac);
                          if (item.isPremium) setPremiumElementTiming(eseg.id, item.key, item.start, ne);
                          else updateLayerTrim(eseg.id, item.key, item.start, ne);
                          setStatus(`Trimmed ${item.label} OUT → ${currentTime.toFixed(2)}s`);
                        }}
                      >
                        ]
                      </button>
                      <button
                        className="icon-btn"
                        style={{ padding: "0 2px", opacity: item.visible ? 0.9 : 0.4 }}
                        title={item.visible ? "Hide layer" : "Show layer"}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (item.isPremium) togglePremiumElementVisible(eseg.id, item.key);
                          else updateLayer(eseg.id, item.key, (l) => ({ ...l, visible: !l.visible }));
                        }}
                      >
                        {item.visible ? <Eye size={10} /> : <EyeOff size={10} />}
                      </button>
                      {!item.isPremium && (
                        <button
                          className="icon-btn"
                          style={{ padding: "0 2px", opacity: item.locked ? 0.95 : 0.4 }}
                          title={item.locked ? "Unlock layer" : "Lock layer"}
                          onClick={(e) => {
                            e.stopPropagation();
                            updateLayer(eseg.id, item.key, (l) => ({ ...l, locked: !l.locked }));
                          }}
                        >
                          {item.locked ? <Lock size={9} /> : <Unlock size={9} />}
                        </button>
                      )}
                    </div>
                  );
                });
              })}
              {activeTrack && activeSeg && (() => {
                const allTimes = Array.from(
                  new Set(
                    Object.values(activeTrack.keyframes || {})
                      .flatMap((list) => list.map((k) => Number(k.t.toFixed(3))))
                  )
                ).sort((a, b) => a - b);
                return (
                  <div
                    className="tl-hdr"
                    style={{
                      height: 44, display: "flex", alignItems: "center", justifyContent: "space-between",
                      gap: 4, padding: "4px 8px", background: "rgba(255,225,0,0.06)", borderLeft: "2px solid var(--accent)",
                    }}
                  >
                    <span style={{ fontSize: 10.5, fontWeight: 700, color: "#ffe100", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {activeTrack.name}
                    </span>
                    <span className="hint" style={{ fontSize: 9.5, flexShrink: 0 }}>{allTimes.length}◆</span>
                  </div>
                );
              })()}
              <div className="tl-hdr videos">
                <span>Video</span>
                <span style={{ fontWeight: 400 }}>{videoBars.length}</span>
              </div>
              <div className="tl-hdr videos" style={{ background: "rgba(34,197,94,0.06)", borderLeft: "2px solid rgba(34,197,94,0.5)" }}>
                <span>Images</span>
                <span style={{ fontWeight: 400 }}>{imageBars.length}</span>
              </div>
              <div
                className="tl-hdr"
                style={{
                  height: showFxLane ? 28 : 20, display: "flex", alignItems: "center", justifyContent: "space-between",
                  padding: "0 8px", fontSize: 10, background: "rgba(168,85,247,0.08)", borderLeft: "2px solid rgba(168,85,247,0.6)",
                  cursor: "pointer",
                }}
                title="Toggle FX & Transitions duration lane"
                onClick={() => setShowFxLane((v) => !v)}
              >
                <span>FX / Trans</span>
                <span>{showFxLane ? "▾" : "▸"}</span>
              </div>
              <div className="tl-hdr audio" style={{ height: Math.max(42, audioClips.length * 42) }}>
                <span>Audio</span>
                <div style={{ position: "relative" }}>
                  <button className="icon-btn" style={{ padding: "2px 5px" }} title="Add audio clip" onClick={openAudioMenu}>
                    <Plus size={11} />
                  </button>
                  {audioMenuOpen && (
                    <div
                      style={{
                        position: "absolute", left: 0, bottom: 26, zIndex: 90, width: 220,
                        background: "var(--bg-2)", border: "1px solid var(--border)", borderRadius: 8,
                        padding: 8, display: "flex", flexDirection: "column", gap: 6, boxShadow: "0 12px 32px rgba(0,0,0,0.65)",
                        textTransform: "none", letterSpacing: 0,
                      }}
                    >
                      <button className="primary" style={{ justifyContent: "center" }} onClick={() => audioInputRef.current?.click()}>
                        <Plus size={12} /> Upload Audio File
                      </button>
                      {libAudio.length > 0 && (
                        <>
                          <span className="hint" style={{ fontSize: 10 }}>Or add from library:</span>
                          <div style={{ maxHeight: 150, overflowY: "auto", display: "flex", flexDirection: "column", gap: 3 }}>
                            {libAudio.map((a) => (
                              <button
                                key={a.url}
                                style={{ justifyContent: "space-between", fontSize: 11, padding: "4px 6px" }}
                                onClick={() => {
                                  const dur = a.duration || 10;
                                  addAudioClip({
                                    name: a.name,
                                    url: a.url,
                                    start: Number(currentTime.toFixed(2)),
                                    end: Number((currentTime + dur).toFixed(2)),
                                    sourceStart: 0,
                                    sourceEnd: dur,
                                    sourceDuration: dur,
                                    volume: 1,
                                    muted: false,
                                    fadeIn: 0,
                                    fadeOut: 0,
                                  });
                                  setAudioMenuOpen(false);
                                }}
                              >
                                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.name}</span>
                                <span className="hint">{a.duration ? fmtTimecode(a.duration) : ""}</span>
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div
              className="tl-lanes-scroll"
              ref={lanesScrollRef}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("application/x-motion-media")) e.preventDefault();
              }}
              onDrop={(e) => {
                const raw = e.dataTransfer.getData("application/x-motion-media");
                if (!raw || !activeSeg) return;
                e.preventDefault();
                try {
                  const item = JSON.parse(raw) as { kind: "image" | "video"; url: string; name: string; isCutout?: boolean; duration?: number };
                  if (item.kind === "video") {
                    addVideoLayer(activeSeg.id, { url: item.url, name: item.name, duration: item.duration, isBackground: false });
                  } else {
                    addImageLayerFromAsset(activeSeg.id, {
                      assetId: `tldrop_${Date.now()}`, name: item.name, url: item.url,
                      cutoutUrl: item.isCutout ? item.url : null, useAt: null, endAt: null, useCutout: Boolean(item.isCutout),
                    });
                  }
                  setStatus(`Added "${item.name}" to active segment`);
                } catch {
                  /* ignore */
                }
              }}
              onWheel={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  adjustZoom(e.deltaY < 0 ? 1.2 : 0.82);
                }
              }}
            >
              <div className="tl-lanes-inner" style={{ width: trackWidthPx }}>
                <div className="playhead-needle" style={{ left: playheadPx }} />
                <div className="playhead-line" style={{ left: playheadPx }} />

                {/* Time Ruler */}
                <div className="tl-ruler" onPointerDown={onRulerPointerDown}>
                  {ticks.map((tk) => (
                    <div
                      key={tk.t}
                      className={`tl-tick ${tk.major ? "major" : "minor"}`}
                      style={{ left: tk.t * pxPerSec }}
                    >
                      {tk.major && <span className="tl-tick-label">{fmtRuler(tk.t, tickStep.decimal)}</span>}
                    </div>
                  ))}
                  {(project.beatMarkers || []).map((bt, bi) => (
                    <div
                      key={`bt_${bi}`}
                      title={`Beat @ ${bt.toFixed(2)}s`}
                      style={{ position: "absolute", top: 0, bottom: 0, left: bt * pxPerSec, width: 1.5, background: "rgba(168,85,247,0.55)", pointerEvents: "none" }}
                    />
                  ))}
                  {pxPerSec >= 24 && allWordTicks.map((wt, wi) => (
                    <div
                      key={`wd_${wi}_${wt.start}`}
                      title={`"${wt.word}" @ ${wt.start.toFixed(2)}s — click to jump`}
                      onClick={(e) => { e.stopPropagation(); seekTo(wt.start); }}
                      style={{
                        position: "absolute", bottom: 0, left: wt.start * pxPerSec,
                        height: 6, width: Math.max(1.5, (wt.end - wt.start) * pxPerSec),
                        background: "rgba(56,189,248,0.45)", borderLeft: "1px solid rgba(125,211,252,0.85)",
                        cursor: "pointer", zIndex: 4,
                      }}
                    />
                  ))}
                  {(project.markers || []).map((mk) => (
                    <div
                      key={mk.id}
                      title={`${mk.label} (${mk.t.toFixed(2)}s) — click to jump, right-click to remove`}
                      onClick={(e) => { e.stopPropagation(); seekTo(mk.t); }}
                      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); removeTimelineMarker(mk.id); }}
                      style={{
                        position: "absolute", top: 1, left: mk.t * pxPerSec, transform: "translateX(-50%)",
                        background: mk.color || "#38bdf8", color: "#081018", fontSize: 8.5, fontWeight: 800,
                        padding: "0 4px", borderRadius: 3, cursor: "pointer", zIndex: 8, whiteSpace: "nowrap",
                      }}
                    >
                      {mk.label}
                    </div>
                  ))}
                </div>

                {/* Scenes / Template Segments Lane */}
                <div className="tl-lane scenes">
                  {project.segments.map((seg) => {
                    const left = seg.start * pxPerSec;
                    const width = Math.max(22, (seg.end - seg.start) * pxPerSec);
                    return (
                      <div
                        key={seg.id}
                        className={`seg-clip ${seg.id === activeSegmentId ? "active" : ""}`}
                        style={{ left, width }}
                        title={`${seg.text}\n${seg.start.toFixed(2)}s – ${seg.end.toFixed(2)}s (${(seg.end - seg.start).toFixed(2)}s)\nDrag edges to resize`}
                        onClick={() => { if (!draggingRef.current) selectSegment(seg.id); }}
                      >
                        <div className="clip-handle left" onPointerDown={(e) => startSegEdgeDrag(e, seg.id, "left", seg.start)} />
                        <div className="clip-handle right" onPointerDown={(e) => startSegEdgeDrag(e, seg.id, "right", seg.end)} />
                        <div className="seg-text" style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          {seg.transitionIn && seg.transitionIn.type !== "none" && (
                            <span style={{
                              fontSize: 8.5, padding: "0 4px", borderRadius: 3, flexShrink: 0,
                              background: "rgba(59,130,246,0.28)", color: "#93c5fd", border: "1px solid rgba(96,165,250,0.45)",
                            }}>
                              {TRANSITION_OPTIONS.find((o) => o.value === seg.transitionIn!.type)?.short || "FX"} {seg.transitionIn.duration}s
                            </span>
                          )}
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{seg.text}</span>
                        </div>
                        {width >= 96 && (
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                            <span className="hint" style={{ fontSize: 9.5, whiteSpace: "nowrap" }}>
                              {(seg.end - seg.start).toFixed(1)}s
                            </span>
                            <button
                              className="icon-btn"
                              style={{
                                padding: "1px 5px", fontSize: 8.5, lineHeight: 1.15, whiteSpace: "nowrap",
                                background: expandedSegIds[seg.id] ? "rgba(255,225,0,0.22)" : "rgba(15,23,42,0.55)",
                                borderColor: expandedSegIds[seg.id] ? "#ffe100" : "rgba(148,163,184,0.35)",
                                color: expandedSegIds[seg.id] ? "#ffe100" : "#e2e8f0",
                              }}
                              title="Show / hide all layers of this template right on the timeline (trim, move, keyframe against audio)"
                              onClick={(e) => {
                                e.stopPropagation();
                                selectSegment(seg.id);
                                toggleSegExpanded(seg.id);
                              }}
                            >
                              {expandedSegIds[seg.id] ? "Layers ▾" : "Layers ▸"}
                            </button>
                            {width >= 210 && (
                              <select
                                className="seg-swap"
                                style={{ maxWidth: 112 }}
                                value={seg.templateId}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => swapSegmentTemplate(seg.id, e.target.value)}
                              >
                                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                              </select>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Expanded Template Layers Stack (shows EVERY element & overlay layer aligned under audio/word ticks!) */}
                {expandedSegs.map((eseg) => {
                  const segDur = Math.max(0.05, eseg.end - eseg.start);
                  const tracks = listExpandableTracks(eseg);
                  return tracks.map((item) => {
                    const leftPx = (eseg.start + item.start * segDur) * pxPerSec;
                    const widthPx = Math.max(18, (item.end - item.start) * segDur * pxPerSec);
                    const isSel =
                      activeSegmentId === eseg.id &&
                      (item.isPremium
                        ? (selectedPosterEl === item.key || selectedNewsReportEl === item.key || selectedNewsEl === item.key || selectedCinemaEl === item.key || selectedScarletEl === item.key || selectedPrismEl === item.key || selectedMonoKitElId === item.key)
                        : selectedLayerIds.includes(item.key));
                    const kfTimes = Array.from(
                      new Set(
                        Object.values(item.keyframes || {})
                          .flatMap((list) => list.map((k) => Number(k.t.toFixed(3))))
                      )
                    ).sort((a, b) => a - b);
                    return (
                      <div
                        key={`exp_lane_${eseg.id}_${item.key}`}
                        className="tl-lane"
                        style={{
                          height: 28,
                          position: "relative",
                          background: isSel ? "rgba(255,225,0,0.04)" : "rgba(15,23,42,0.32)",
                          borderBottom: "1px solid rgba(148,163,184,0.12)",
                        }}
                        onClick={() => selectExpandedTrack(eseg, item)}
                      >
                        <div
                          title={`${item.label} · ${(eseg.start + item.start * segDur).toFixed(2)}s – ${(eseg.start + item.end * segDur).toFixed(2)}s\nDrag body to shift timing (animation moves intact) · Drag edges to trim`}
                          onPointerDown={(e) => startExpandedBarDrag(e, eseg, item, "move")}
                          style={{
                            position: "absolute",
                            left: leftPx,
                            width: widthPx,
                            top: 4,
                            height: 20,
                            borderRadius: 4,
                            cursor: "grab",
                            opacity: item.visible ? 1 : 0.35,
                            background: isSel ? `${item.color}55` : `${item.color}30`,
                            border: `1px solid ${isSel ? "#ffe100" : item.color}`,
                            display: "flex",
                            alignItems: "center",
                            overflow: "visible",
                          }}
                        >
                          <div className="clip-handle left" onPointerDown={(e) => startExpandedBarDrag(e, eseg, item, "trimLeft")} />
                          <div className="clip-handle right" onPointerDown={(e) => startExpandedBarDrag(e, eseg, item, "trimRight")} />
                          <span style={{ fontSize: 9, fontWeight: 600, color: "#f8fafc", padding: "0 6px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", pointerEvents: "none" }}>
                            {item.label}
                          </span>
                          {kfTimes.map((kt) => {
                            const relPct = Math.max(0, Math.min(100, ((kt - item.start) / Math.max(0.02, item.end - item.start)) * 100));
                            return (
                              <div
                                key={`ekf_${kt}`}
                                style={{
                                  position: "absolute",
                                  left: `${relPct}%`,
                                  top: "50%",
                                  width: 7,
                                  height: 7,
                                  transform: "translate(-50%, -50%) rotate(45deg)",
                                  background: "#ffe100",
                                  border: "1px solid #090d16",
                                  pointerEvents: "none",
                                }}
                              />
                            );
                          })}
                        </div>
                      </div>
                    );
                  });
                })}

                {/* Selected-Layer Keyframe Track (between Scenes and Video — works for ALL standard & premium layers!) */}
                {activeTrack && activeSeg && (() => {
                  const segDur = Math.max(0.05, activeSeg.end - activeSeg.start);
                  const clipLeft = (activeSeg.start + activeTrack.start * segDur) * pxPerSec;
                  const clipWidth = Math.max(20, (activeTrack.end - activeTrack.start) * segDur * pxPerSec);
                  const allTimes = Array.from(
                    new Set(
                      Object.values(activeTrack.keyframes || {})
                        .flatMap((list) => list.map((k) => Number(k.t.toFixed(3))))
                    )
                  ).sort((a, b) => a - b);
                  return (
                    <div className="tl-lane" style={{ height: 44, position: "relative", background: "rgba(255,225,0,0.03)", borderBottom: "1px solid rgba(255,225,0,0.18)" }}>
                      <div
                        style={{
                          position: "absolute", left: clipLeft, width: clipWidth, top: 8, height: 28,
                          borderRadius: 6, background: "linear-gradient(90deg, rgba(255,225,0,0.16), rgba(59,130,246,0.16))",
                          border: "1px solid rgba(255,225,0,0.45)",
                        }}
                      >
                        <span style={{ position: "absolute", left: 6, top: 2, fontSize: 9, color: "#ffe100", fontWeight: 700, pointerEvents: "none" }}>
                          {activeTrack.name}
                        </span>
                      </div>

                      {/* Clickable segments between diamonds -> open Easing Graph modal */}
                      {allTimes.map((tA, i) => {
                        if (i >= allTimes.length - 1) return null;
                        const tB = allTimes[i + 1];
                        const xA = (activeSeg.start + tA * segDur) * pxPerSec;
                        const xB = (activeSeg.start + tB * segDur) * pxPerSec;
                        if (xB - xA < 10) return null;
                        return (
                          <div
                            key={`seg_${tA}_${tB}`}
                            title="Click to edit easing curve between these keyframes"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSegmentEaseModal({ fromT: tA, toT: tB });
                            }}
                            style={{
                              position: "absolute", left: xA + 6, width: Math.max(4, xB - xA - 12), top: 24, height: 10,
                              cursor: "pointer", borderBottom: "2px solid rgba(56,189,248,0.6)", zIndex: 3,
                            }}
                          />
                        );
                      })}

                      {/* All existing keyframes as draggable / multi-selectable diamonds */}
                      {allTimes.map((kt) => {
                        const isDraggingThis = Boolean(dragTrackKf && Math.abs(dragTrackKf.origT - kt) < 0.005);
                        const renderKt = isDraggingThis && dragTrackKf ? dragTrackKf.curT : kt;
                        const xPx = (activeSeg.start + renderKt * segDur) * pxPerSec;
                        const isMultiSel = selectedKfTimes.some((st) => Math.abs(st - kt) < 0.02);
                        return (
                          <div
                            key={`trk_${kt}`}
                            title={`Keyframe @ ${(activeSeg.start + renderKt * segDur).toFixed(2)}s — drag to move, Ctrl/Shift+click to multi-select`}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              if (e.ctrlKey || e.metaKey || e.shiftKey) {
                                setSelectedKfTimes((prev) =>
                                  prev.some((x) => Math.abs(x - kt) < 0.02)
                                    ? prev.filter((x) => Math.abs(x - kt) >= 0.02)
                                    : [...prev, kt]
                                );
                                return;
                              }
                              setSelectedKfTimes([kt]);
                              setDragTrackKf({ origT: kt, curT: kt });
                              const targetEl = e.currentTarget as HTMLElement;
                              try { targetEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
                              const startX = e.clientX;
                              const origKt = kt;
                              let latestKt = kt;
                              const onMove = (ev: PointerEvent) => {
                                const dx = ev.clientX - startX;
                                const dt = dx / Math.max(1, segDur * pxPerSec);
                                latestKt = Number(Math.max(0, Math.min(1, origKt + dt)).toFixed(3));
                                setDragTrackKf({ origT: origKt, curT: latestKt });
                                seekTo(activeSeg.start + latestKt * segDur);
                              };
                              const onUp = () => {
                                window.removeEventListener("pointermove", onMove);
                                window.removeEventListener("pointerup", onUp);
                                try { targetEl.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
                                setDragTrackKf(null);
                                if (Math.abs(latestKt - origKt) > 0.004) {
                                  if (!activeTrack.isPremium && selectedLayer) {
                                    Object.keys(selectedLayer.keyframes || {}).forEach((prop) => {
                                      if ((selectedLayer.keyframes[prop] || []).some((k) => Math.abs(k.t - origKt) < 0.025)) {
                                        moveKeyframe(activeSeg.id, selectedLayer.id, prop, origKt, latestKt, true);
                                      }
                                    });
                                  } else {
                                    movePremiumKeyframe(activeSeg.id, activeTrack.key, origKt, latestKt, activeTrack.keyframes);
                                    setStatus(`Moved keyframe on ${activeTrack.name} → ${(activeSeg.start + latestKt * segDur).toFixed(2)}s`);
                                  }
                                  setSelectedKfTimes([latestKt]);
                                }
                              };
                              window.addEventListener("pointermove", onMove);
                              window.addEventListener("pointerup", onUp);
                            }}
                            style={{
                              position: "absolute", left: xPx, top: 22, width: 12, height: 12,
                              transform: "translate(-50%, -50%) rotate(45deg)",
                              background: isDraggingThis ? "#68f5a4" : isMultiSel ? "#38bdf8" : "#ffe100",
                              border: "1.5px solid #0c0d10",
                              cursor: isDraggingThis ? "grabbing" : "grab", zIndex: 6,
                              touchAction: "none",
                              boxShadow: isMultiSel || isDraggingThis ? "0 0 8px rgba(56,189,248,0.85)" : undefined,
                            }}
                          />
                        );
                      })}
                    </div>
                  );
                })()}

                {/* Video Layers Lane (drag body to move, drag edges to extend / shrink!) */}
                <div className="tl-lane videos">
                  {videoBars.length === 0 ? (
                    <div className="hint" style={{ fontSize: 10, padding: "9px 10px" }}>
                      No video layers yet — add a Video or BG Video from Media, Layers, or drag onto stage.
                    </div>
                  ) : (
                    videoBars.map((vb) => (
                      <div
                        key={vb.layerId}
                        className={`vid-clip ${selectedLayerIds.includes(vb.layerId) ? "active" : ""}`}
                        title={`${vb.name} (${vb.start.toFixed(2)}s – ${vb.end.toFixed(2)}s · ${(vb.end - vb.start).toFixed(2)}s) — drag to move, drag edges to extend/shrink`}
                        style={{ left: vb.start * pxPerSec, width: Math.max(24, (vb.end - vb.start) * pxPerSec), cursor: "grab" }}
                        onPointerDown={(e) => startMediaLayerDrag(e, vb, "move")}
                      >
                        <div className="clip-handle left" onPointerDown={(e) => startMediaLayerDrag(e, vb, "trimLeft")} />
                        <div className="clip-handle right" onPointerDown={(e) => startMediaLayerDrag(e, vb, "trimRight")} />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", padding: "0 4px 0 6px", flex: 1 }}>
                          {vb.isBg ? "BG · " : ""}{vb.name} ({(vb.end - vb.start).toFixed(1)}s)
                        </span>
                        <button
                          className="icon-btn"
                          style={{ padding: "1px 3px", marginRight: 4, flexShrink: 0 }}
                          title="Mute / unmute video clip audio"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            updateLayer(vb.segId, vb.layerId, (l) => (l.video ? { ...l, video: { ...l.video, muted: !l.video.muted } } : l));
                          }}
                        >
                          {(() => {
                            const s = project.segments.find((x) => x.id === vb.segId);
                            const l = s ? findLayerById(s.layers, vb.layerId) : null;
                            return l?.video?.muted === false ? <Volume2 size={10} /> : <VolumeX size={10} />;
                          })()}
                        </button>
                      </div>
                    ))
                  )}
                </div>

                {/* Images Lane (drag body to move, drag edges to extend / shrink on ALL templates!) */}
                <div className="tl-lane videos" style={{ background: "rgba(34,197,94,0.03)" }}>
                  {imageBars.length === 0 ? (
                    <div className="hint" style={{ fontSize: 10, padding: "9px 10px" }}>
                      No added images yet — click or drag any image from Media onto any template.
                    </div>
                  ) : (
                    imageBars.map((ib) => (
                      <div
                        key={ib.layerId}
                        className={`vid-clip ${selectedLayerIds.includes(ib.layerId) ? "active" : ""}`}
                        title={`${ib.name} (${ib.start.toFixed(2)}s – ${ib.end.toFixed(2)}s · ${(ib.end - ib.start).toFixed(2)}s) — drag to move, drag edges to extend/shrink`}
                        style={{
                          left: ib.start * pxPerSec,
                          width: Math.max(24, (ib.end - ib.start) * pxPerSec),
                          background: "linear-gradient(90deg, rgba(22,163,74,0.38), rgba(16,185,129,0.28))",
                          borderColor: selectedLayerIds.includes(ib.layerId) ? "#ffe100" : "rgba(74,222,128,0.55)",
                          cursor: "grab",
                        }}
                        onPointerDown={(e) => startMediaLayerDrag(e, ib, "move")}
                      >
                        <div className="clip-handle left" onPointerDown={(e) => startMediaLayerDrag(e, ib, "trimLeft")} />
                        <div className="clip-handle right" onPointerDown={(e) => startMediaLayerDrag(e, ib, "trimRight")} />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", padding: "0 6px" }}>
                          {ib.isBg ? "BG · " : ""}{ib.name} ({(ib.end - ib.start).toFixed(1)}s)
                        </span>
                      </div>
                    ))
                  )}
                </div>

                {/* FX & Transitions Lane (draggable In/Out transition durations + effect badges per scene) */}
                {showFxLane && (
                  <div className="tl-lane" style={{ height: 28, position: "relative", background: "rgba(168,85,247,0.04)", borderBottom: "1px solid rgba(168,85,247,0.18)" }}>
                    {project.segments.map((seg) => {
                      const sLeft = seg.start * pxPerSec;
                      const sWidth = Math.max(22, (seg.end - seg.start) * pxPerSec);
                      const activeFx = (seg.effects || []).filter((f) => f.enabled);
                      return (
                        <React.Fragment key={`fxl_${seg.id}`}>
                          {activeFx.length > 0 && sWidth > 48 && (
                            <div
                              onClick={() => selectSegment(seg.id)}
                              title={activeFx.map((f) => `${f.label} (${f.intensity}%)`).join(" · ")}
                              style={{
                                position: "absolute", left: sLeft + 4, width: Math.max(16, sWidth - 8), top: 5, height: 18,
                                borderRadius: 4, background: "rgba(168,85,247,0.16)", border: "1px solid rgba(192,132,252,0.35)",
                                fontSize: 8.5, color: "#e9d5ff", display: "flex", alignItems: "center", justifyContent: "center",
                                overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis", padding: "0 6px", cursor: "pointer",
                              }}
                            >
                              {activeFx.length} FX · {activeFx.map((f) => f.label).join(", ")}
                            </div>
                          )}
                          {seg.transitionIn && seg.transitionIn.type !== "none" && (
                            <div
                              title={`IN: ${seg.transitionIn.type} (${seg.transitionIn.duration.toFixed(2)}s) — drag right edge to resize`}
                              onPointerDown={(e) => startTransDrag(e, seg.id, "in", seg.transitionIn!.duration)}
                              style={{
                                position: "absolute", left: sLeft, width: Math.max(10, seg.transitionIn.duration * pxPerSec),
                                top: 2, height: 24, borderRadius: "4px 0 0 4px", cursor: "ew-resize", zIndex: 4,
                                background: "linear-gradient(90deg, rgba(56,189,248,0.68), rgba(56,189,248,0.18))",
                                borderRight: "2px solid #38bdf8",
                              }}
                            />
                          )}
                          {seg.transitionOut && seg.transitionOut.type !== "none" && (
                            <div
                              title={`OUT: ${seg.transitionOut.type} (${seg.transitionOut.duration.toFixed(2)}s) — drag left edge to resize`}
                              onPointerDown={(e) => startTransDrag(e, seg.id, "out", seg.transitionOut!.duration)}
                              style={{
                                position: "absolute", left: seg.end * pxPerSec - Math.max(10, seg.transitionOut.duration * pxPerSec),
                                width: Math.max(10, seg.transitionOut.duration * pxPerSec),
                                top: 2, height: 24, borderRadius: "0 4px 4px 0", cursor: "ew-resize", zIndex: 4,
                                background: "linear-gradient(270deg, rgba(244,63,94,0.68), rgba(244,63,94,0.18))",
                                borderLeft: "2px solid #fb7185",
                              }}
                            />
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>
                )}

                {/* Audio Clip Lanes */}
                {audioClips.length === 0 ? (
                  <div className="tl-lane audio">
                    <div className="hint" style={{ fontSize: 10, padding: "12px 10px" }}>
                      No audio track — click + in Audio header to upload or pick an audio file.
                    </div>
                  </div>
                ) : (
                  audioClips.map((clip) => {
                    const left = clip.start * pxPerSec;
                    const width = Math.max(18, (clip.end - clip.start) * pxPerSec);
                    const peaks = waveforms[clip.url] || [];
                    const isSel = selectedAudioClipId === clip.id;
                    const dur = Math.max(0.1, clip.sourceDuration || clip.end - clip.start);
                    const startFrac = Math.max(0, Math.min(0.99, clip.sourceStart / dur));
                    const endFrac = Math.max(startFrac + 0.01, Math.min(1, (clip.sourceEnd ?? clip.sourceStart + (clip.end - clip.start)) / dur));
                    const slicePeaks = peaks.length
                      ? peaks.slice(Math.floor(startFrac * peaks.length), Math.max(Math.floor(startFrac * peaks.length) + 1, Math.ceil(endFrac * peaks.length)))
                      : [];
                    const barsCount = Math.min(160, Math.max(8, Math.floor(width / 4)));
                    const sampled: number[] = [];
                    if (slicePeaks.length) {
                      for (let i = 0; i < barsCount; i++) {
                        sampled.push(slicePeaks[Math.min(slicePeaks.length - 1, Math.floor((i / barsCount) * slicePeaks.length))]);
                      }
                    }

                    return (
                      <div className="tl-lane audio" key={clip.id}>
                        <div
                          className={`aud-clip ${isSel ? "active" : ""} ${clip.muted ? "muted" : ""}`}
                          style={{ left, width }}
                          title={`${clip.name} (${clip.start.toFixed(2)}s – ${clip.end.toFixed(2)}s)\nDrag to move · Drag edges to trim`}
                          onPointerDown={(e) => startAudioDrag(e, clip, "move")}
                        >
                          <div className="clip-handle left" onPointerDown={(e) => startAudioDrag(e, clip, "trimLeft")} />
                          <div className="clip-handle right" onPointerDown={(e) => startAudioDrag(e, clip, "trimRight")} />
                          {sampled.length > 0 && (
                            <div className="aud-waveform">
                              {sampled.map((v, i) => (
                                <div key={i} className="aud-bar" style={{ height: `${Math.max(10, Math.round(v * 92))}%` }} />
                              ))}
                            </div>
                          )}
                          <span className="aud-label">{clip.name} ({(clip.end - clip.start).toFixed(1)}s)</span>
                          {isSel && width >= 90 && (
                            <div style={{ position: "relative", zIndex: 4, display: "flex", gap: 3, marginLeft: "auto", marginRight: 8 }}>
                              <button
                                className="icon-btn"
                                style={{ padding: 2, background: "rgba(0,0,0,0.65)" }}
                                title={clip.muted ? "Unmute" : "Mute"}
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={() => updateAudioClip(clip.id, { muted: !clip.muted }, true)}
                              >
                                {clip.muted ? <VolumeX size={10} /> : <Volume2 size={10} />}
                              </button>
                              <button
                                className="icon-btn danger"
                                style={{ padding: 2, background: "rgba(0,0,0,0.65)" }}
                                title="Delete clip"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={() => removeAudioClip(clip.id)}
                              >
                                <Trash2 size={10} />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Easy Keyframe Dope Sheet (collapsed by default to keep timeline uncluttered) */}
          {showDopeSheet && (
          <div className="kf-panel">
            {!selectedLayer || !activeSeg ? (
              <div className="hint">
                Select any layer on the canvas (or in the <strong>Layers</strong> tab) to add, move, and edit keyframes with one click.
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 270px", gap: 12, alignItems: "start" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 3 }}>
                    <span className="hint">
                      Keyframes for <strong>{selectedLayer.name}</strong> ({activeSeg.start.toFixed(2)}s – {activeSeg.end.toFixed(2)}s, playhead at <strong>{localT.toFixed(2)}</strong>) — click ◆ to add/remove, drag diamonds to move
                    </span>
                    <button
                      className="kf-btn"
                      onClick={() => evaluated && addAllTransformKeyframesAtCurrent(activeSeg.id, selectedLayer.id, evaluated.transform, evaluated.blur)}
                    >
                      <Diamond size={10} /> + Keyframe All
                    </button>
                  </div>

                  {/* Mini segment seconds scale */}
                  <div className="kf-track" style={{ height: 14 }}>
                    <span />
                    <div style={{ display: "flex", justifyContent: "space-between", fontFamily: "JetBrains Mono, monospace", fontSize: 9, color: "#768096" }}>
                      <span>{activeSeg.start.toFixed(2)}s</span>
                      <span>{((activeSeg.start + activeSeg.end) / 2).toFixed(2)}s</span>
                      <span>{activeSeg.end.toFixed(2)}s</span>
                    </div>
                  </div>

                  {kfPropsToShow.map((prop) => {
                    const list = selectedLayer.keyframes[prop] || [];
                    const hasAtNow = list.some((k) => Math.abs(k.t - localT) < 0.025);
                    return (
                      <div className="kf-track" key={prop}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                          <button
                            className={`kf-btn ${hasAtNow ? "on" : ""}`}
                            title={hasAtNow ? `Remove ${prop} keyframe at playhead` : `Add ${prop} keyframe at playhead`}
                            onClick={() => {
                              const act = toggleKeyframeAtCurrent(activeSeg.id, selectedLayer.id, prop, getEvalValue(prop));
                              setStatus(act === "added" ? `Added ${prop} keyframe at t=${localT.toFixed(2)}` : `Removed ${prop} keyframe`);
                            }}
                          >
                            <Diamond size={9} fill={hasAtNow ? "currentColor" : "none"} />
                          </button>
                          <span style={{ flex: 1, fontSize: 10.5, fontFamily: "JetBrains Mono, monospace", color: list.length ? "#e5e7eb" : "#6b7280" }}>
                            {prop}
                          </span>
                          {list.length > 0 && (
                            <button
                              className="icon-btn"
                              style={{ padding: 1, border: "none", background: "none", color: "#768096" }}
                              title={`Clear all ${prop} keyframes`}
                              onClick={() => removeAllKeyframesForProp(activeSeg.id, selectedLayer.id, prop)}
                            >
                              <Trash2 size={9} />
                            </button>
                          )}
                        </div>
                        <div
                          className="kf-lane"
                          onDoubleClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            const nt = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                            seekTo(activeSeg.start + nt * (activeSeg.end - activeSeg.start));
                          }}
                        >
                          {/* Playhead vertical marker inside active segment */}
                          <div style={{ position: "absolute", top: 0, bottom: 0, left: `${localT * 100}%`, width: 1.5, background: "rgba(239,68,68,0.8)", pointerEvents: "none" }} />
                          {kfDragTip?.prop === prop && (
                            <div
                              style={{
                                position: "absolute", top: -20, left: `${kfDragTip.leftPct}%`, transform: "translateX(-50%)",
                                background: "#111", border: "1px solid var(--accent)", color: "var(--accent)",
                                padding: "1px 5px", borderRadius: 4, fontSize: 9, whiteSpace: "nowrap", zIndex: 10, pointerEvents: "none",
                              }}
                            >
                              {kfDragTip.label}
                            </div>
                          )}
                          {list.map((k) => {
                            const isDraggingThis = Boolean(dragKf && dragKf.prop === prop && Math.abs(dragKf.origT - k.t) < 0.005);
                            const renderT = isDraggingThis && dragKf ? dragKf.curT : k.t;
                            const isSel = activeKf?.prop === prop && Math.abs(activeKf.t - renderT) < 0.005;
                            return (
                              <div
                                key={`${prop}-${k.t}`}
                                className={`kf-diamond ${isSel ? "active" : ""}`}
                                style={{ left: `${renderT * 100}%` }}
                                title={`${prop}=${k.value} @ ${(activeSeg.start + renderT * (activeSeg.end - activeSeg.start)).toFixed(2)}s — drag smoothly to move (hold Shift for free drag)`}
                                onPointerDown={(e) => startKfDrag(e, prop, k.t)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveKf({ prop, t: renderT });
                                  seekTo(activeSeg.start + renderT * (activeSeg.end - activeSeg.start));
                                }}
                              />
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {activeKf && (() => {
                  const target = (selectedLayer.keyframes[activeKf.prop] || []).find((k) => Math.abs(k.t - activeKf.t) < 0.005);
                  if (!target) return null;
                  return (
                    <div className="section" style={{ padding: 8 }}>
                      <div className="section-title">
                        <span>{activeKf.prop} @ t={target.t.toFixed(2)}</span>
                        <button
                          className="icon-btn danger"
                          title="Delete keyframe"
                          onClick={() => {
                            deleteKeyframe(activeSeg.id, selectedLayer.id, activeKf.prop, target.t);
                            setActiveKf(null);
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                      <div className="field">
                        <span>Value</span>
                        <input
                          type="number"
                          step={activeKf.prop === "rotation" ? 1 : activeKf.prop === "opacity" ? 0.05 : 0.01}
                          value={target.value}
                          onChange={(e) => updateKeyframeValue(activeSeg.id, selectedLayer.id, activeKf.prop, target.t, Number(e.target.value))}
                        />
                      </div>
                      <EasingEditor
                        value={target.easing}
                        onChange={(easing) => updateKeyframeEasing(activeSeg.id, selectedLayer.id, activeKf.prop, target.t, easing)}
                      />
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
          )}
        </div>
      )}
      {segmentEaseModal && activeTrack && activeSeg && (
        <div className="modal-backdrop" onClick={() => setSegmentEaseModal(null)}>
          <div className="modal-card" style={{ width: 390 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>Easing Curve ({segmentEaseModal.fromT.toFixed(2)} → {segmentEaseModal.toT.toFixed(2)})</strong>
              <button className="icon-btn" onClick={() => setSegmentEaseModal(null)}>✕</button>
            </div>
            <p className="hint">Applies to every property keyframe at t={segmentEaseModal.fromT.toFixed(2)} on <strong>{activeTrack.name}</strong>.</p>
            <EasingEditor
              value={(() => {
                for (const list of Object.values(activeTrack.keyframes || {})) {
                  const found = list.find((k) => Math.abs(k.t - segmentEaseModal.fromT) < 0.025);
                  if (found) return found.easing;
                }
                return "easeInOut";
              })()}
              onCopy={() => {
                for (const list of Object.values(activeTrack.keyframes || {})) {
                  const found = list.find((k) => Math.abs(k.t - segmentEaseModal.fromT) < 0.025);
                  if (found) { copyEasing(found.easing); return; }
                }
              }}
              canPaste={Boolean(copiedEasing)}
              onPaste={() => {
                if (!copiedEasing) return;
                if (!activeTrack.isPremium && selectedLayer) {
                  Object.keys(selectedLayer.keyframes || {}).forEach((prop) => {
                    const found = (selectedLayer.keyframes[prop] || []).find((k) => Math.abs(k.t - segmentEaseModal.fromT) < 0.025);
                    if (found) updateKeyframeEasing(activeSeg.id, selectedLayer.id, prop, found.t, copiedEasing);
                  });
                } else {
                  updatePremiumKeyframeEasing(activeSeg.id, activeTrack.key, segmentEaseModal.fromT, copiedEasing, activeTrack.keyframes);
                }
                setStatus("Pasted easing curve");
              }}
              onChange={(easing) => {
                if (!activeTrack.isPremium && selectedLayer) {
                  Object.keys(selectedLayer.keyframes || {}).forEach((prop) => {
                    const found = (selectedLayer.keyframes[prop] || []).find((k) => Math.abs(k.t - segmentEaseModal.fromT) < 0.025);
                    if (found) updateKeyframeEasing(activeSeg.id, selectedLayer.id, prop, found.t, easing);
                  });
                } else {
                  updatePremiumKeyframeEasing(activeSeg.id, activeTrack.key, segmentEaseModal.fromT, easing, activeTrack.keyframes);
                }
              }}
            />
          </div>
        </div>
      )}
    </section>
  );
};
