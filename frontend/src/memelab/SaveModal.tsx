import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Crop,
  Download,
  Folder,
  FolderPlus,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { createSaveFolder, fetchFolders, saveMediaToFolder, triggerDownload } from "./api";
import type { CropRect, SaveFolderInfo, SaveMediaResponse, SaveModalTarget } from "./types";

const LAST_FOLDER_KEY = "memelab_last_save_folder_v1";

interface Props {
  target: SaveModalTarget;
  onClose: () => void;
}

const CROP_PRESETS: Array<{ id: string; label: string; ratio: number | null }> = [
  { id: "free", label: "Free", ratio: null },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
];

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const sWhole = Math.floor(s);
  const tenths = Math.floor((s - sWhole) * 10);
  const sPad = String(sWhole).padStart(2, "0");
  const tail = tenths > 0 ? `${sPad}.${tenths}` : sPad;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${tail}` : `${m}:${tail}`;
}

function parseTimeInput(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.max(0, parseFloat(s));
  const parts = s.split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function extractYouTubeId(urlOrId?: string): string {
  const s = (urlOrId || "").trim();
  if (!s) return "";
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  const m =
    s.match(/[?&]v=([a-zA-Z0-9_-]{11})/) ||
    s.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/) ||
    s.match(/\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : "";
}

function stripExt(name: string): string {
  return name.replace(/\.(mp4|webm|mov|mkv|m4v|avi|flv|wmv|ts|mpg|mpeg|3gp|ogv|jpg|jpeg|png|webp|gif|avif|bmp|mp3|m4a|opus|ogg|wav)$/i, "");
}

function fitRatioRect(mediaW: number, mediaH: number, ratio: number): { x: number; y: number; w: number; h: number } {
  const srcRatio = mediaW / Math.max(1, mediaH);
  let w = 1;
  let h = 1;
  if (srcRatio > ratio) {
    // Source is wider -> crop left/right
    h = 1;
    w = ratio / srcRatio;
  } else {
    // Source is taller -> crop top/bottom
    w = 1;
    h = srcRatio / ratio;
  }
  const x = (1 - w) * 0.5;
  const y = (1 - h) * 0.5;
  return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)), w: Number(w.toFixed(4)), h: Number(h.toFixed(4)) };
}

export const SaveModal: React.FC<Props> = ({ target, onClose }) => {
  const [folders, setFolders] = useState<SaveFolderInfo[]>([]);
  const [rootDir, setRootDir] = useState("C:\\Users\\tharu\\Downloads\\motion-studio");
  const [selectedFolder, setSelectedFolder] = useState<string>(() => {
    try {
      return window.localStorage.getItem(LAST_FOLDER_KEY) || "";
    } catch {
      return "";
    }
  });
  const [loadingFolders, setLoadingFolders] = useState(true);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [filename, setFilename] = useState(() => stripExt(target.defaultFilename));
  const [overwrite, setOverwrite] = useState(false);

  // Audio toggle for video saves — OFF by default as requested!
  const [includeAudio, setIncludeAudio] = useState(false);

  // Natural media dimensions (for accurate crop ratio & pixel readout)
  const [mediaSize, setMediaSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  // Interactive Crop state (video / image)
  const isCroppable = target.kind === "video" || target.kind === "image";
  const [cropEnabled, setCropEnabled] = useState(false);
  const [cropPreset, setCropPreset] = useState<string>("free");
  const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number }>({
    x: 0.1, y: 0.1, w: 0.8, h: 0.8,
  });

  // Trim state (video / audio)
  const isTrimmable = target.kind === "video" || target.kind === "audio";
  const [duration, setDuration] = useState<number>(target.durationHint && target.durationHint > 0 ? target.durationHint : 0);
  const [trimEnabled, setTrimEnabled] = useState(false);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState<number>(target.durationHint && target.durationHint > 0 ? target.durationHint : 0);
  const [startText, setStartText] = useState("0:00");
  const [endText, setEndText] = useState(target.durationHint ? fmtTime(target.durationHint) : "0:00");
  const [fastCopy, setFastCopy] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playingSelection, setPlayingSelection] = useState(false);
  const [isPlayingSimple, setIsPlayingSimple] = useState(false);
  const [activeVideoSrc, setActiveVideoSrc] = useState(target.previewSrc);
  const [triedFallback, setTriedFallback] = useState(Boolean(target.needsTranscode));
  const [transcodingPreview, setTranscodingPreview] = useState(Boolean(target.needsTranscode));
  const [ytIframeStart, setYtIframeStart] = useState(0);
  const [previewErr, setPreviewErr] = useState(false);

  const ytId =
    target.source === "youtube"
      ? target.youtubeVideoId || extractYouTubeId(target.youtubeUrl || target.rawUrl || target.embedUrl)
      : "";
  const isYtVideo = target.source === "youtube" && target.kind === "video" && Boolean(ytId);

  useEffect(() => {
    setActiveVideoSrc(target.previewSrc);
    setTriedFallback(Boolean(target.needsTranscode));
    setTranscodingPreview(Boolean(target.needsTranscode));
    setPreviewErr(false);
  }, [target.previewSrc, target.needsTranscode]);

  // Save state
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedResult, setSavedResult] = useState<SaveMediaResponse | null>(null);

  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const cropWrapRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<"start" | "end" | "playhead" | null>(null);
  const cropDragRef = useRef<{
    mode: "move" | "nw" | "ne" | "sw" | "se";
    startX: number;
    startY: number;
    orig: { x: number; y: number; w: number; h: number };
    ratio: number | null;
  } | null>(null);

  const loadFolders = async () => {
    setLoadingFolders(true);
    setError(null);
    try {
      const d = await fetchFolders();
      setRootDir(d.rootDir);
      setFolders(d.folders);
      setSelectedFolder((prev) => {
        if (prev && d.folders.some((f) => f.relPath === prev)) return prev;
        return d.folders[0]?.relPath || "";
      });
      if (d.folders.length === 0) setNewFolderOpen(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingFolders(false);
    }
  };

  useEffect(() => {
    loadFolders();
  }, []);

  // Global pointer listeners for trim slider + interactive crop dragging
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      // 1. Trim slider drag
      const mode = dragRef.current;
      const track = trackRef.current;
      if (mode && track && duration > 0) {
        const rect = track.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        const sec = Number((ratio * duration).toFixed(2));
        if (mode === "start") {
          const clamped = Math.min(sec, Math.max(0, trimEnd - 0.5));
          setTrimStart(clamped);
          setStartText(fmtTime(clamped));
          setTrimEnabled(true);
          if (mediaRef.current) mediaRef.current.currentTime = clamped;
        } else if (mode === "end") {
          const clamped = Math.max(sec, Math.min(duration, trimStart + 0.5));
          setTrimEnd(clamped);
          setEndText(fmtTime(clamped));
          setTrimEnabled(true);
          if (mediaRef.current) mediaRef.current.currentTime = clamped;
        } else if (mode === "playhead") {
          if (mediaRef.current) mediaRef.current.currentTime = sec;
          setCurrentTime(sec);
        }
        return;
      }

      // 2. Crop box drag / corner resize
      const cd = cropDragRef.current;
      const wrap = cropWrapRef.current;
      if (cd && wrap) {
        const rect = wrap.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const dx = (e.clientX - cd.startX) / rect.width;
        const dy = (e.clientY - cd.startY) / rect.height;
        const minSize = 0.08;
        let { x, y, w, h } = cd.orig;

        if (cd.mode === "move") {
          x = Math.max(0, Math.min(1 - w, x + dx));
          y = Math.max(0, Math.min(1 - h, y + dy));
        } else {
          // Determine raw resized box
          let left = x;
          let top = y;
          let right = x + w;
          let bottom = y + h;
          if (cd.mode === "nw" || cd.mode === "sw") left = Math.max(0, Math.min(right - minSize, left + dx));
          if (cd.mode === "ne" || cd.mode === "se") right = Math.min(1, Math.max(left + minSize, right + dx));
          if (cd.mode === "nw" || cd.mode === "ne") top = Math.max(0, Math.min(bottom - minSize, top + dy));
          if (cd.mode === "sw" || cd.mode === "se") bottom = Math.min(1, Math.max(top + minSize, bottom + dy));

          w = right - left;
          h = bottom - top;

          // Apply locked aspect ratio if selected (in display space == natural media space)
          if (cd.ratio && mediaSize.w > 0 && mediaSize.h > 0) {
            const targetNormRatio = cd.ratio / (mediaSize.w / mediaSize.h);
            // Adjust height to match width, clamping within bounds
            const newH = w / Math.max(0.05, targetNormRatio);
            if (cd.mode === "nw" || cd.mode === "ne") {
              if (bottom - newH < 0) {
                h = bottom;
                w = h * targetNormRatio;
                if (cd.mode === "nw") left = right - w;
              } else {
                h = newH;
              }
              top = bottom - h;
            } else {
              if (top + newH > 1) {
                h = 1 - top;
                w = h * targetNormRatio;
                if (cd.mode === "sw") left = right - w;
              } else {
                h = newH;
              }
            }
            // Final x bounds clamp
            if (left < 0) { left = 0; w = Math.min(w, right); }
            if (left + w > 1) { w = 1 - left; h = w / Math.max(0.05, targetNormRatio); }
          }
          x = Math.max(0, Math.min(1 - minSize, left));
          y = Math.max(0, Math.min(1 - minSize, top));
          w = Math.max(minSize, Math.min(1 - x, w));
          h = Math.max(minSize, Math.min(1 - y, h));
        }

        setCropRect({
          x: Number(x.toFixed(4)),
          y: Number(y.toFixed(4)),
          w: Number(w.toFixed(4)),
          h: Number(h.toFixed(4)),
        });
      }
    };
    const onUp = () => {
      dragRef.current = null;
      cropDragRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [duration, trimStart, trimEnd, mediaSize]);

  const handleLoadedMetadata = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (el instanceof HTMLVideoElement && el.videoWidth > 0 && el.videoHeight > 0) {
      setMediaSize({ w: el.videoWidth, h: el.videoHeight });
    }
    if (!Number.isFinite(el.duration) || el.duration <= 0) return;
    const d = Number(el.duration.toFixed(2));
    setDuration(d);
    if (!trimEnabled || trimEnd <= 0 || trimEnd > d) {
      setTrimEnd(d);
      setEndText(fmtTime(d));
    }
  };

  const handleTimeUpdate = () => {
    const el = mediaRef.current;
    if (!el) return;
    setCurrentTime(el.currentTime);
    if (playingSelection && el.currentTime >= trimEnd - 0.05) {
      el.currentTime = trimStart;
    }
  };

  const applyCropPreset = (presetId: string, ratio: number | null) => {
    setCropEnabled(true);
    setCropPreset(presetId);
    if (ratio && mediaSize.w > 0 && mediaSize.h > 0) {
      setCropRect(fitRatioRect(mediaSize.w, mediaSize.h, ratio));
    } else if (!ratio) {
      setCropRect({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
    }
  };

  const resetCrop = () => {
    setCropPreset("free");
    setCropRect({ x: 0, y: 0, w: 1, h: 1 });
    setCropEnabled(false);
  };

  const handleCreateFolder = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = newFolderName.trim();
    if (!cleaned) return;
    setCreatingFolder(true);
    setError(null);
    try {
      const resp = await createSaveFolder(cleaned);
      setFolders(resp.folders);
      setSelectedFolder(resp.created.relPath);
      try {
        window.localStorage.setItem(LAST_FOLDER_KEY, resp.created.relPath);
      } catch {
        /* ignore */
      }
      setNewFolderName("");
      setNewFolderOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingFolder(false);
    }
  };

  const togglePlaySimple = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
      setIsPlayingSimple(true);
    } else {
      el.pause();
      setIsPlayingSimple(false);
      setPlayingSelection(false);
    }
  };

  const togglePlaySelection = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (playingSelection) {
      el.pause();
      setPlayingSelection(false);
      setIsPlayingSimple(false);
    } else {
      el.currentTime = trimStart;
      el.play().catch(() => {});
      setPlayingSelection(true);
      setIsPlayingSimple(true);
    }
  };

  const resetTrim = () => {
    setTrimStart(0);
    setTrimEnd(duration);
    setStartText("0:00");
    setEndText(fmtTime(duration));
    setTrimEnabled(false);
    setPlayingSelection(false);
  };

  const setStartFromPlayhead = () => {
    const el = mediaRef.current;
    const t = Number((el?.currentTime ?? currentTime).toFixed(2));
    const clamped = Math.max(0, Math.min(t, Math.max(0, (trimEnd || duration || t + 1) - 0.2)));
    setTrimStart(clamped);
    setStartText(fmtTime(clamped));
    setTrimEnabled(true);
  };

  const setEndFromPlayhead = () => {
    const el = mediaRef.current;
    const t = Number((el?.currentTime ?? currentTime).toFixed(2));
    const maxD = duration > 0 ? duration : t;
    const clamped = Math.min(maxD, Math.max(t, trimStart + 0.2));
    setTrimEnd(clamped);
    setEndText(fmtTime(clamped));
    setTrimEnabled(true);
  };

  const cropPayload: CropRect | undefined =
    isCroppable && cropEnabled
      ? { enabled: true, x: cropRect.x, y: cropRect.y, w: cropRect.w, h: cropRect.h }
      : undefined;

  const handleSave = async () => {
    if (!selectedFolder) {
      setError("Create or select a folder inside motion-studio first.");
      return;
    }
    const parsedStart = trimEnabled ? parseTimeInput(startText) ?? trimStart : 0;
    const parsedEnd = trimEnabled ? parseTimeInput(endText) ?? trimEnd : duration;
    if (trimEnabled && (!Number.isFinite(parsedEnd) || parsedEnd <= parsedStart + 0.05)) {
      setError("Trim End time must be greater than Start time.");
      return;
    }

    setSaving(true);
    setError(null);
    setSavedResult(null);
    try {
      const resp = await saveMediaToFolder({
        folder: selectedFolder,
        filename: filename.trim() || stripExt(target.defaultFilename),
        overwrite,
        kind: target.kind,
        url: target.source === "local" ? undefined : target.rawUrl,
        source: target.source,
        localId: target.localId,
        youtubeUrl: target.youtubeUrl,
        formatId: target.formatId,
        height: target.height,
        mode: target.mode,
        title: target.title,
        tags: target.title.replace(/[^a-zA-Z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2).slice(0, 8),
        durationHint: duration || target.durationHint || null,
        includeAudio: target.kind === "video" ? includeAudio : undefined,
        crop: cropPayload,
        trim:
          isTrimmable && trimEnabled
            ? { enabled: true, start: parsedStart, end: parsedEnd, fastCopy: cropEnabled ? false : fastCopy }
            : undefined,
      });
      try {
        window.localStorage.setItem(LAST_FOLDER_KEY, selectedFolder);
      } catch {
        /* ignore */
      }
      setSavedResult(resp);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const startPct = duration > 0 ? Math.max(0, Math.min(100, (trimStart / duration) * 100)) : 0;
  const endPct = duration > 0 ? Math.max(startPct, Math.min(100, (trimEnd / duration) * 100)) : 100;
  const playPct = duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0;
  const selectedLen = useMemo(
    () => Math.max(0, (trimEnabled ? trimEnd : duration) - (trimEnabled ? trimStart : 0)),
    [trimEnabled, trimStart, trimEnd, duration]
  );

  const cropPxW = mediaSize.w > 0 ? Math.max(2, Math.floor((mediaSize.w * cropRect.w) / 2) * 2) : 0;
  const cropPxH = mediaSize.h > 0 ? Math.max(2, Math.floor((mediaSize.h * cropRect.h) / 2) * 2) : 0;
  const activeRatio = CROP_PRESETS.find((p) => p.id === cropPreset)?.ratio ?? null;

  const saveBtnTags: string[] = [];
  if (isTrimmable && trimEnabled) saveBtnTags.push(`Trim ${fmtTime(selectedLen)}`);
  if (isCroppable && cropEnabled) saveBtnTags.push("Crop");
  if (target.kind === "video") saveBtnTags.push(includeAudio ? "With Audio" : "No Audio");

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="ml-save-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ml-save-header">
          <div>
            <strong style={{ fontSize: 15 }}>
              {target.kind === "image"
                ? "Crop & Save Photo to Folder"
                : target.kind === "audio"
                ? "Trim & Save Audio to Folder"
                : target.source === "local"
                ? "Trim, Crop & Save Local Video"
                : "Trim, Crop & Save Video to Folder"}
            </strong>
            <div className="hint" style={{ marginTop: 2 }}>
              {target.title}
              {target.qualityLabel ? ` · ${target.qualityLabel}` : ""}
              {mediaSize.w > 0 && mediaSize.h > 0 ? ` · ${mediaSize.w}×${mediaSize.h}` : ""}
            </div>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        {/* ── Preview (+ Interactive Crop Overlay on Exact Media Bounds) ── */}
        <div className="ml-save-preview-box">
          {target.kind === "image" ? (
            <div ref={cropWrapRef} className="ml-crop-stage">
              <img
                src={target.previewSrc}
                alt={target.title}
                className="ml-save-img"
                draggable={false}
                onLoad={(e) => {
                  const im = e.currentTarget;
                  if (im.naturalWidth > 0 && im.naturalHeight > 0) {
                    setMediaSize({ w: im.naturalWidth, h: im.naturalHeight });
                  }
                }}
              />
              {cropEnabled && (
                <div
                  className="ml-crop-box"
                  style={{
                    left: `${cropRect.x * 100}%`,
                    top: `${cropRect.y * 100}%`,
                    width: `${cropRect.w * 100}%`,
                    height: `${cropRect.h * 100}%`,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    cropDragRef.current = { mode: "move", startX: e.clientX, startY: e.clientY, orig: { ...cropRect }, ratio: activeRatio };
                  }}
                >
                  <div className="ml-crop-thirds" />
                  {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                    <div
                      key={corner}
                      className={`ml-crop-handle ${corner}`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        cropDragRef.current = { mode: corner, startX: e.clientX, startY: e.clientY, orig: { ...cropRect }, ratio: activeRatio };
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : target.kind === "audio" ? (
            <div style={{ width: "100%", padding: 14 }}>
              <audio
                ref={mediaRef as React.RefObject<HTMLAudioElement>}
                controls
                preload="metadata"
                src={target.previewSrc}
                onLoadedMetadata={handleLoadedMetadata}
                onTimeUpdate={handleTimeUpdate}
                onPause={() => setPlayingSelection(false)}
                style={{ width: "100%" }}
              />
            </div>
          ) : isYtVideo ? (
            <div ref={cropWrapRef} className="ml-crop-stage" style={{ width: "min(540px, 100%)", aspectRatio: mediaSize.w > 0 && mediaSize.h > 0 ? `${mediaSize.w}/${mediaSize.h}` : "16/9" }}>
              <iframe
                key={`yt-${ytId}-${ytIframeStart}`}
                src={`https://www.youtube.com/embed/${ytId}?rel=0${ytIframeStart > 0 ? `&start=${Math.floor(ytIframeStart)}&autoplay=1` : ""}`}
                title={target.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                style={{ width: "100%", height: "100%", border: "none", display: "block" }}
                onLoad={() => {
                  if (mediaSize.w === 0) setMediaSize({ w: 1280, h: 720 });
                }}
              />
              {cropEnabled && (
                <div
                  className="ml-crop-box"
                  style={{
                    left: `${cropRect.x * 100}%`,
                    top: `${cropRect.y * 100}%`,
                    width: `${cropRect.w * 100}%`,
                    height: `${cropRect.h * 100}%`,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    cropDragRef.current = { mode: "move", startX: e.clientX, startY: e.clientY, orig: { ...cropRect }, ratio: activeRatio };
                  }}
                >
                  <div className="ml-crop-thirds" />
                  {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                    <div
                      key={corner}
                      className={`ml-crop-handle ${corner}`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        cropDragRef.current = { mode: corner, startX: e.clientX, startY: e.clientY, orig: { ...cropRect }, ratio: activeRatio };
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : previewErr ? (
            <div className="ml-save-fallback">
              {target.poster && <img src={target.poster} alt="" />}
              <span className="hint" style={{ color: "#e2e8f0" }}>
                Inline preview unavailable for this stream — you can still enter Start / End times, crop, toggle audio, and save.
              </span>
            </div>
          ) : (
            <div ref={cropWrapRef} className="ml-crop-stage">
              {transcodingPreview && (
                <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, background: "rgba(5,6,8,0.82)", zIndex: 10, color: "#bae6fd", fontSize: 12, padding: 14, textAlign: "center" }}>
                  <Loader2 size={20} className="ml-spin" />
                  <span>Converting format/codec for browser playback...<br /><span className="hint">(Final save still uses your original full-quality file.)</span></span>
                </div>
              )}
              <video
                key={activeVideoSrc}
                ref={mediaRef as React.RefObject<HTMLVideoElement>}
                controls={!cropEnabled}
                playsInline
                preload="auto"
                poster={target.poster}
                src={activeVideoSrc}
                className="ml-save-video"
                onLoadedMetadata={() => {
                  setTranscodingPreview(false);
                  handleLoadedMetadata();
                }}
                onCanPlay={() => setTranscodingPreview(false)}
                onTimeUpdate={handleTimeUpdate}
                onPlay={() => setIsPlayingSimple(true)}
                onPause={() => { setPlayingSelection(false); setIsPlayingSimple(false); }}
                onError={() => {
                  if (!triedFallback && target.fallbackPreviewSrc && activeVideoSrc !== target.fallbackPreviewSrc) {
                    setTriedFallback(true);
                    setTranscodingPreview(true);
                    setActiveVideoSrc(target.fallbackPreviewSrc);
                  } else {
                    setTranscodingPreview(false);
                    setPreviewErr(true);
                  }
                }}
              />
              {cropEnabled && (
                <div
                  className="ml-crop-box"
                  style={{
                    left: `${cropRect.x * 100}%`,
                    top: `${cropRect.y * 100}%`,
                    width: `${cropRect.w * 100}%`,
                    height: `${cropRect.h * 100}%`,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    cropDragRef.current = { mode: "move", startX: e.clientX, startY: e.clientY, orig: { ...cropRect }, ratio: activeRatio };
                  }}
                >
                  <div className="ml-crop-thirds" />
                  {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                    <div
                      key={corner}
                      className={`ml-crop-handle ${corner}`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        cropDragRef.current = { mode: corner, startX: e.clientX, startY: e.clientY, orig: { ...cropRect }, ratio: activeRatio };
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Crop & Audio Controls Bar ── */}
        {(isCroppable || target.kind === "video") && (
          <div className="ml-trim-box" style={{ gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
              {isCroppable && (isYtVideo || !previewErr) && (
                <label className="chk" style={{ fontWeight: 700, color: cropEnabled ? "#38bdf8" : "var(--text-1)" }}>
                  <input
                    type="checkbox"
                    checked={cropEnabled}
                    onChange={(e) => setCropEnabled(e.target.checked)}
                  />
                  <Crop size={13} />
                  Crop before saving
                </label>
              )}

              {target.kind === "video" && (
                <label
                  className="chk"
                  style={{
                    fontWeight: 700,
                    color: includeAudio ? "#86efac" : "#fca5a5",
                    padding: "3px 8px",
                    borderRadius: 6,
                    background: includeAudio ? "rgba(34,197,94,0.12)" : "rgba(239,68,68,0.12)",
                    border: `1px solid ${includeAudio ? "rgba(34,197,94,0.35)" : "rgba(239,68,68,0.35)"}`,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={includeAudio}
                    onChange={(e) => setIncludeAudio(e.target.checked)}
                  />
                  {includeAudio ? <Volume2 size={13} /> : <VolumeX size={13} />}
                  {includeAudio ? "Include audio (ON — saves WITH audio)" : "Include audio (OFF — saves WITHOUT audio)"}
                </label>
              )}
            </div>

            {cropEnabled && isCroppable && (isYtVideo || !previewErr) && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                  {CROP_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={cropPreset === p.id ? "ml-fmt-pill active" : "ml-fmt-pill"}
                      onClick={() => applyCropPreset(p.id, p.ratio)}
                    >
                      {p.label}
                    </button>
                  ))}
                  {target.kind === "video" && !isYtVideo && (
                    <button type="button" style={{ padding: "3px 8px", fontSize: 11 }} onClick={togglePlaySimple}>
                      {isPlayingSimple ? <Pause size={11} /> : <Play size={11} />}
                      {isPlayingSimple ? "Pause" : "Play"}
                    </button>
                  )}
                  <button type="button" className="icon-btn" onClick={resetCrop} title="Reset crop">
                    <RotateCcw size={13} />
                  </button>
                </div>
                <span className="hint" style={{ fontSize: 11 }}>
                  {cropPxW > 0 && cropPxH > 0 ? (
                    <>Output: <strong style={{ color: "var(--text-0)" }}>{cropPxW}×{cropPxH} px</strong></>
                  ) : (
                    "Drag box to move · corners to resize"
                  )}
                </span>
              </div>
            )}
          </div>
        )}

        {/* ── Interactive Trim Slider Timeline (Video / Audio) ── */}
        {isTrimmable && (
          <div className="ml-trim-box">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <label className="chk" style={{ fontWeight: 700, color: trimEnabled ? "#7dd3fc" : "var(--text-1)" }}>
                <input
                  type="checkbox"
                  checked={trimEnabled}
                  onChange={(e) => setTrimEnabled(e.target.checked)}
                />
                <Scissors size={13} />
                Trim clip before saving
              </label>
              <span className="hint">
                {duration > 0 ? (
                  <>
                    Selected: <strong style={{ color: "var(--text-0)" }}>{fmtTime(selectedLen)}</strong> of {fmtTime(duration)}
                  </>
                ) : (
                  "Enter start / end seconds (e.g. 0:30 to 1:15)"
                )}
              </span>
            </div>

            {duration > 0 && (
              <div
                ref={trackRef}
                className="ml-trim-track"
                onPointerDown={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                  const sec = Number((ratio * duration).toFixed(2));
                  if (mediaRef.current) mediaRef.current.currentTime = sec;
                  setCurrentTime(sec);
                  dragRef.current = "playhead";
                }}
              >
                <div
                  className="ml-trim-range"
                  style={{ left: `${startPct}%`, width: `${Math.max(0.5, endPct - startPct)}%` }}
                />
                <div className="ml-trim-playhead" style={{ left: `${playPct}%` }} />
                <div
                  className="ml-trim-handle start"
                  style={{ left: `${startPct}%` }}
                  title={`Start: ${fmtTime(trimStart)}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    dragRef.current = "start";
                  }}
                />
                <div
                  className="ml-trim-handle end"
                  style={{ left: `${endPct}%` }}
                  title={`End: ${fmtTime(trimEnd)}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    dragRef.current = "end";
                  }}
                />
              </div>
            )}

            <div className="ml-trim-controls">
              <div className="field" style={{ width: 96 }}>
                <span>Start</span>
                <input
                  type="text"
                  value={startText}
                  onChange={(e) => {
                    setStartText(e.target.value);
                    const v = parseTimeInput(e.target.value);
                    if (v !== null) {
                      setTrimStart(duration > 0 ? Math.min(v, duration) : v);
                      setTrimEnabled(true);
                    }
                  }}
                  placeholder="0:00"
                />
              </div>
              <div className="field" style={{ width: 96 }}>
                <span>End</span>
                <input
                  type="text"
                  value={endText}
                  onChange={(e) => {
                    setEndText(e.target.value);
                    const v = parseTimeInput(e.target.value);
                    if (v !== null) {
                      setTrimEnd(duration > 0 ? Math.min(v, duration) : v);
                      setTrimEnabled(true);
                    }
                  }}
                  placeholder="0:30"
                />
              </div>
              <button type="button" onClick={setStartFromPlayhead} title="Use current video time as Start">
                Set Start ({fmtTime(currentTime)})
              </button>
              <button type="button" onClick={setEndFromPlayhead} title="Use current video time as End">
                Set End ({fmtTime(currentTime)})
              </button>
              {duration > 0 && (
                <>
                  {isYtVideo ? (
                    <button
                      type="button"
                      onClick={() => {
                        const sec = parseTimeInput(startText) ?? trimStart;
                        setYtIframeStart(Math.max(0, Math.floor(sec)));
                      }}
                      title="Jump YouTube iframe player to Trim Start time"
                    >
                      <Play size={11} /> Jump to Start
                    </button>
                  ) : (
                    <button type="button" onClick={togglePlaySelection}>
                      {playingSelection ? <Square size={11} /> : <Play size={11} />}
                      {playingSelection ? "Stop" : "Preview Cut"}
                    </button>
                  )}
                  <button type="button" className="icon-btn" onClick={resetTrim} title="Reset to full video">
                    <RotateCcw size={13} />
                  </button>
                </>
              )}
            </div>

            {trimEnabled && target.kind === "video" && (
              <label className="chk" style={{ fontSize: 11.5, opacity: cropEnabled ? 0.55 : 1 }}>
                <input
                  type="checkbox"
                  checked={cropEnabled ? false : fastCopy}
                  disabled={cropEnabled}
                  onChange={(e) => setFastCopy(e.target.checked)}
                />
                {cropEnabled
                  ? "Exact frame encode active (stream copy unavailable while cropping)"
                  : "Fast cut (stream copy — instant, may snap 1–2s to nearest keyframe; unchecked = exact frame cut)"}
              </label>
            )}
          </div>
        )}

        {/* ── Folder Picker + Rename ── */}
        <div className="ml-save-fields">
          <div className="field">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span>Save Folder inside <code style={{ fontSize: 11 }}>{rootDir}</code></span>
              <div style={{ display: "flex", gap: 4 }}>
                <button type="button" style={{ padding: "2px 7px", fontSize: 11 }} onClick={loadFolders}>
                  <RefreshCw size={11} /> Refresh
                </button>
                <button
                  type="button"
                  style={{ padding: "2px 7px", fontSize: 11 }}
                  onClick={() => setNewFolderOpen((v) => !v)}
                >
                  <FolderPlus size={11} /> New Folder
                </button>
              </div>
            </div>

            {loadingFolders ? (
              <div className="hint" style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 0" }}>
                <Loader2 size={13} className="ml-spin" /> Loading folders...
              </div>
            ) : folders.length === 0 ? (
              <div className="hint" style={{ color: "#fcd34d", padding: "4px 0" }}>
                No custom folders in <code>motion-studio</code> yet (built-in folders are hidden). Create one below, e.g. <code>clips</code> or <code>reels</code>.
              </div>
            ) : (
              <div className="ml-folder-grid">
                {folders.map((f) => (
                  <button
                    type="button"
                    key={f.relPath}
                    className={`ml-folder-chip ${selectedFolder === f.relPath ? "active" : ""}`}
                    onClick={() => setSelectedFolder(f.relPath)}
                  >
                    <Folder size={13} />
                    <span>{f.relPath}</span>
                    <span className="hint" style={{ fontSize: 10 }}>({f.fileCount})</span>
                  </button>
                ))}
              </div>
            )}

            {newFolderOpen && (
              <form className="ml-new-folder-row" onSubmit={handleCreateFolder}>
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="New folder name (e.g. clips, photos, reels/marvel)"
                />
                <button type="submit" className="ml-btn-accent" disabled={creatingFolder || !newFolderName.trim()}>
                  {creatingFolder ? <Loader2 size={12} className="ml-spin" /> : <FolderPlus size={12} />}
                  Create
                </button>
              </form>
            )}
          </div>

          <div className="ml-rename-row">
            <div className="field" style={{ flex: 1 }}>
              <span>File Name (optional rename)</span>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="text"
                  value={filename}
                  onChange={(e) => setFilename(e.target.value)}
                  placeholder={stripExt(target.defaultFilename)}
                />
                <span className="ml-badge" style={{ padding: "6px 8px", fontSize: 11 }}>
                  .{target.extHint.replace(/^\./, "")}
                </span>
              </div>
            </div>
            <label className="chk" style={{ alignSelf: "flex-end", paddingBottom: 6 }}>
              <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
              Overwrite
            </label>
          </div>
        </div>

        {/* ── Feedback ── */}
        {error && (
          <div className="ml-alert" style={{ padding: "9px 12px", fontSize: 12 }}>
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ flex: 1 }}>{error}</div>
          </div>
        )}

        {savedResult && (
          <div className="ml-saved-ok">
            <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700 }}>
                Saved{" "}
                {[
                  savedResult.trimmed ? "trimmed" : "",
                  savedResult.cropped ? "cropped" : "",
                  target.kind === "video" ? (savedResult.hasAudio ? "with audio" : "no audio") : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}{" "}
                file ({savedResult.sizeH || `${savedResult.sizeBytes} B`}) ·{" "}
                <span className="hint" style={{ color: "#bbf7d0" }}>{savedResult.method}</span>
              </div>
              <code style={{ fontSize: 11, wordBreak: "break-all" }}>{savedResult.savedPath}</code>
              {savedResult.workspaceUrl && (
                <div className="hint" style={{ color: "#86efac", marginTop: 3 }}>
                  Ready in Motion Studio → Media Bin (with .meta.json tags)
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Footer Actions ── */}
        <div className="ml-save-footer">
          <button
            type="button"
            onClick={() =>
              triggerDownload(
                target.browserDownloadHref,
                `${filename.trim() || stripExt(target.defaultFilename)}.${target.extHint.replace(/^\./, "")}`
              )
            }
            title="Download original via browser instead of saving processed file into motion-studio"
          >
            <Download size={13} /> Browser Download
          </button>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" onClick={onClose}>
              {savedResult ? "Done" : "Cancel"}
            </button>
            <button
              type="button"
              className="ml-btn-accent"
              disabled={saving || !selectedFolder}
              onClick={handleSave}
              style={{ padding: "8px 18px" }}
            >
              {saving ? (
                <>
                  <Loader2 size={14} className="ml-spin" />
                  Processing &amp; Saving...
                </>
              ) : (
                <>
                  <Save size={14} />
                  {saveBtnTags.length ? `Save (${saveBtnTags.join(" · ")})` : "Save to Folder"}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
