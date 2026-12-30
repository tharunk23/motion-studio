import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown, ChevronUp, Copy, Diamond, Maximize2, Minimize2, Pause, Play,
  Plus, Scissors, SkipBack, Trash2, Volume2, VolumeX, ZoomIn, ZoomOut,
} from "lucide-react";
import { evaluateLayerAtTime, findLayerById } from "../engine/evaluator";
import { TRANSITION_OPTIONS } from "../engine/effects";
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
    selectedLayerIds, selectedAudioClipId, backendOnline,
    setCurrentTime, seekTo, setIsPlaying, selectSegment, selectLayer, selectAudioClip,
    swapSegmentTemplate, resizeSegment, splitSegmentAt, duplicateSegment, deleteSegment,
    splitVideoLayerAt, addImageLayerFromAsset, addVideoLayer,
    addAudioClip, updateAudioClip, removeAudioClip, splitAudioClipAt,
    toggleKeyframeAtCurrent, addAllTransformKeyframesAtCurrent, moveKeyframe,
    updateKeyframeValue, updateKeyframeEasing, deleteKeyframe, removeAllKeyframesForProp,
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
  const selectedLayer =
    activeSeg && selectedLayerIds.length === 1 ? findLayerById(activeSeg.layers, selectedLayerIds[0]) : null;
  const localT = activeSeg
    ? Math.max(0, Math.min(1, (currentTime - activeSeg.start) / Math.max(0.05, activeSeg.end - activeSeg.start)))
    : 0;
  const evaluated = selectedLayer ? evaluateLayerAtTime(selectedLayer, localT) : null;

  // All video layers across segments positioned on the Video Track
  const videoBars = useMemo(() => {
    const bars: Array<{ segId: string; layerId: string; name: string; start: number; end: number; isBg: boolean }> = [];
    for (const seg of project.segments) {
      const dur = Math.max(0.1, seg.end - seg.start);
      for (const l of seg.layers) {
        if (l.type === "video" && l.video && l.visible) {
          bars.push({
            segId: seg.id,
            layerId: l.id,
            name: l.name,
            start: seg.start + l.start * dur,
            end: seg.start + l.end * dur,
            isBg: Boolean(l.video.isBackground),
          });
        }
      }
    }
    return bars;
  }, [project.segments]);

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
          <div className="tl-grid">
            <div className="tl-headers">
              <div className="tl-hdr ruler">Time (s)</div>
              <div className="tl-hdr scenes">
                <span>Scenes</span>
                <span style={{ fontWeight: 400 }}>{project.segments.length}</span>
              </div>
              <div className="tl-hdr videos">
                <span>Video</span>
                <span style={{ fontWeight: 400 }}>{videoBars.length}</span>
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
                            {width >= 150 && (
                              <select
                                className="seg-swap"
                                style={{ maxWidth: 118 }}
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

                {/* Video Layers Lane */}
                <div className="tl-lane videos">
                  {videoBars.length === 0 ? (
                    <div className="hint" style={{ fontSize: 10, padding: "9px 10px" }}>
                      No video layers yet — add a Video or BG Video from Layers tab or Inspector.
                    </div>
                  ) : (
                    videoBars.map((vb) => (
                      <div
                        key={vb.layerId}
                        className={`vid-clip ${selectedLayerIds.includes(vb.layerId) ? "active" : ""}`}
                        style={{ left: vb.start * pxPerSec, width: Math.max(20, (vb.end - vb.start) * pxPerSec) }}
                        onClick={() => {
                          selectSegment(vb.segId);
                          selectLayer(vb.layerId);
                        }}
                      >
                        {vb.isBg ? "BG · " : ""}{vb.name}
                      </div>
                    ))
                  )}
                </div>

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

          {/* Easy Keyframe Dope Sheet */}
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
        </div>
      )}
    </section>
  );
};
