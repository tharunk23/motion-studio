import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clipboard,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Film,
  Heart,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  MessageCircle,
  Music,
  Play,
  RefreshCw,
  Repeat2,
  Search,
  Trash2,
  Upload,
  Volume2,
  X,
  Eye,
  Clock,
} from "lucide-react";
import {
  detectPlatformClient,
  extractMedia,
  fetchHealth,
  formatCount,
  hlsDownloadUrl,
  proxyDownloadUrl,
  proxyUrl,
  remotePreviewUrl,
  safeName,
  triggerDownload,
  uploadLocalMedia,
  ytMuxUrl,
  ytStreamUrl,
} from "./api";
import type {
  ExtractResponse,
  HistoryEntry,
  MediaItem,
  MemeLabHealth,
  MemeLabPlatform,
  ResolutionOption,
  YouTubeAudioFormat,
  YouTubeVideoFormat,
  SaveModalTarget,
} from "./types";
import { SaveModal } from "./SaveModal";
import "./memelab.css";

interface Props {
  onBack: () => void;
}

const HISTORY_KEY = "memelab_recent_history_v1";

const PLATFORMS: Array<{
  id: MemeLabPlatform;
  label: string;
  placeholder: string;
  caps: string[];
}> = [
  {
    id: "auto",
    label: "Auto-Detect",
    placeholder: "Paste any Instagram, Snapchat, YouTube, Twitter/X, or Pinterest URL...",
    caps: ["Instagram", "Snapchat", "YouTube", "Twitter / X", "Pinterest", "Direct MP4/JPG"],
  },
  {
    id: "instagram",
    label: "Instagram",
    placeholder: "https://www.instagram.com/reel/... or /p/... or /stories/...",
    caps: ["Posts", "Carousels (Mixed)", "Reels & Video", "All Photo Sizes", "Stories", "Highlights", "Profile Pic"],
  },
  {
    id: "snapchat",
    label: "Snapchat",
    placeholder: "https://www.snapchat.com/t/... or /@user/highlight/... or /spotlight/...",
    caps: ["All Stories", "Highlights", "Spotlight (Snap Reels)", "Profile Avatar"],
  },
  {
    id: "youtube",
    label: "YouTube",
    placeholder: "https://www.youtube.com/watch?v=... or /shorts/... or youtu.be/...",
    caps: ["Videos", "Shorts", "All Qualities (4K–144p)", "Auto-Merged MP4", "Audio & MP3", "Thumbnails"],
  },
  {
    id: "twitter",
    label: "Twitter / X",
    placeholder: "https://x.com/user/status/...",
    caps: ["Videos", "GIFs", "Photos (All Sizes)", "Mixed Tweets"],
  },
  {
    id: "pinterest",
    label: "Pinterest",
    placeholder: "https://www.pinterest.com/pin/... or https://pin.it/...",
    caps: ["Video Pins", "Photo Pins (All Sizes)", "Idea / Story Pins", "Carousels", "pin.it Links"],
  },
];

function loadHistory(): HistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

function saveHistory(items: HistoryEntry[]): void {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 12)));
  } catch {
    /* ignore quota */
  }
}

const MediaCard: React.FC<{
  item: MediaItem;
  index: number;
  baseFileName: string;
  platform: string;
  globalFormatLabel: string;
  onExpand: (media: { type: "video" | "image"; src: string; poster?: string; title: string; downloadHref: string; rawUrl: string; saveTarget: SaveModalTarget }) => void;
  onOpenSave: (target: SaveModalTarget) => void;
}> = ({ item, index, baseFileName, platform, globalFormatLabel, onExpand, onOpenSave }) => {
  const resolutions: ResolutionOption[] = useMemo(() => {
    if (Array.isArray(item.available_resolutions) && item.available_resolutions.length > 0) {
      return item.available_resolutions;
    }
    if (item.type === "image" && item.url) {
      return [{ width: item.dimensions?.width || null, height: item.dimensions?.height || null, label: "Original", url: item.url }];
    }
    return [];
  }, [item]);

  const [selectedResIdx, setSelectedResIdx] = useState(0);
  const [selectedVidIdx, setSelectedVidIdx] = useState(0);
  const [useTranscodePreview, setUseTranscodePreview] = useState(false);

  // Sync card preview & download format whenever user picks a global image format
  useEffect(() => {
    setUseTranscodePreview(false);
  }, [selectedVidIdx, item.url]);
  useEffect(() => {
    if (item.type !== "image" || resolutions.length === 0) return;
    if (globalFormatLabel === "__best__") {
      setSelectedResIdx(0);
      return;
    }
    const foundIdx = resolutions.findIndex((r) => r.label === globalFormatLabel);
    if (foundIdx >= 0) setSelectedResIdx(foundIdx);
    else setSelectedResIdx(0);
  }, [globalFormatLabel, item.type, resolutions]);

  const activeImgUrl = item.type === "image" ? resolutions[selectedResIdx]?.url || item.url : item.thumb || "";
  const activeVidVariant =
    item.type === "video" && item.video_formats && item.video_formats.length > 0
      ? item.video_formats[selectedVidIdx] || item.video_formats[0]
      : null;
  const activeVidUrl = item.type === "video" ? activeVidVariant?.url || item.url : "";
  const isHls = item.type === "video" && (Boolean(activeVidVariant?.isHls) || /\.m3u8(\?|$)/i.test(activeVidUrl));
  const isLandscape =
    item.dimensions && item.dimensions.width && item.dimensions.height
      ? item.dimensions.width > item.dimensions.height * 1.1
      : false;

  const itemSlug = `${baseFileName}-${index + 1}`;
  const activeDownloadHref =
    item.type === "video"
      ? isHls
        ? hlsDownloadUrl(activeVidUrl, `${itemSlug}.mp4`)
        : proxyDownloadUrl(activeVidUrl, `${itemSlug}.mp4`)
      : proxyDownloadUrl(activeImgUrl, `${itemSlug}-${safeName(resolutions[selectedResIdx]?.label || "orig")}`);

  const buildPrimarySaveTarget = (): SaveModalTarget => {
    if (item.type === "video") {
      return {
        kind: "video",
        title: `${platform.toUpperCase()} · ${item.label}`,
        defaultFilename: itemSlug,
        extHint: "mp4",
        previewSrc: isHls ? remotePreviewUrl(activeVidUrl) : proxyUrl(activeVidUrl),
        fallbackPreviewSrc: remotePreviewUrl(activeVidUrl),
        poster: item.thumb ? proxyUrl(item.thumb) : undefined,
        isHls,
        rawUrl: activeVidUrl,
        browserDownloadHref: activeDownloadHref,
        source: isHls ? "hls" : "direct",
        durationHint: item.duration || null,
        qualityLabel: activeVidVariant?.label || undefined,
      };
    }
    const resLabel = resolutions[selectedResIdx]?.label || "Original";
    const extGuess = activeImgUrl.split("?")[0].match(/\.(png|webp|gif|avif|jpe?g)$/i)?.[1]?.toLowerCase().replace("jpeg", "jpg") || "jpg";
    return {
      kind: "image",
      title: `${platform.toUpperCase()} · ${item.label}`,
      defaultFilename: `${itemSlug}-${safeName(resLabel)}`,
      extHint: extGuess,
      previewSrc: proxyUrl(activeImgUrl),
      rawUrl: activeImgUrl,
      browserDownloadHref: activeDownloadHref,
      source: "direct",
      qualityLabel: resLabel,
    };
  };

  return (
    <div className="ml-media-card">
      <div className={`ml-media-preview ${isLandscape ? "landscape" : ""}`}>
        {item.type === "video" ? (
          isHls && !useTranscodePreview ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, padding: 14, textAlign: "center" }}>
              {item.thumb && (
                <img
                  src={proxyUrl(item.thumb)}
                  alt={item.label}
                  style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: 0.45 }}
                />
              )}
              <button
                className="ml-btn-accent"
                style={{ position: "relative" }}
                onClick={() => setUseTranscodePreview(true)}
              >
                <Play size={13} /> Play Stream Preview (MP4)
              </button>
            </div>
          ) : (
            <video
              key={useTranscodePreview ? `tp-${activeVidUrl}` : `px-${activeVidUrl}`}
              controls
              playsInline
              preload="metadata"
              poster={item.thumb ? proxyUrl(item.thumb) : undefined}
              src={useTranscodePreview ? remotePreviewUrl(activeVidUrl) : proxyUrl(activeVidUrl)}
              onError={() => {
                if (!useTranscodePreview) setUseTranscodePreview(true);
              }}
            />
          )
        ) : (
          <img
            src={proxyUrl(activeImgUrl)}
            alt={item.label}
            loading="lazy"
            style={{ cursor: "zoom-in" }}
            onClick={() =>
              onExpand({
                type: "image",
                src: proxyUrl(activeImgUrl),
                title: `${item.label} (${resolutions[selectedResIdx]?.label || "Original"})`,
                downloadHref: activeDownloadHref,
                rawUrl: activeImgUrl,
                saveTarget: buildPrimarySaveTarget(),
              })
            }
          />
        )}

        <span className="ml-media-tag">
          {item.type === "video" ? "VIDEO" : "PHOTO"} · {item.label}
          {item.dimensions?.width && item.dimensions?.height ? ` · ${item.dimensions.width}×${item.dimensions.height}` : ""}
        </span>

        {!isHls && (
          <button
            className="ml-expand-btn"
            title="Open theater preview"
            onClick={() =>
              onExpand({
                type: item.type === "video" ? "video" : "image",
                src: proxyUrl(item.type === "video" ? activeVidUrl : activeImgUrl),
                poster: item.thumb ? proxyUrl(item.thumb) : undefined,
                title: `${platform.toUpperCase()} · ${item.label}`,
                downloadHref: activeDownloadHref,
                rawUrl: item.type === "video" ? activeVidUrl : activeImgUrl,
                saveTarget: buildPrimarySaveTarget(),
              })
            }
          >
            <Maximize2 size={13} />
          </button>
        )}
      </div>

      <div className="ml-media-body">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <strong style={{ fontSize: 13 }}>{item.label}</strong>
          <div style={{ display: "flex", gap: 8, fontSize: 11, color: "var(--text-2)" }}>
            {item.video_view_count ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                <Eye size={11} /> {formatCount(item.video_view_count)}
              </span>
            ) : null}
            {item.duration ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                <Clock size={11} /> {item.duration}s
              </span>
            ) : null}
          </div>
        </div>

        {/* Video quality picker (if multiple variants exist) */}
        {item.type === "video" && item.video_formats && item.video_formats.length > 1 && (
          <div className="ml-res-list">
            <span className="hint" style={{ fontWeight: 600 }}>Video Qualities</span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
              {item.video_formats.map((vf, vi) => (
                <button
                  key={`${vf.label}-${vi}`}
                  className={vi === selectedVidIdx ? "active" : ""}
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => setSelectedVidIdx(vi)}
                >
                  {vf.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Primary download / trim & save row */}
        <div style={{ display: "flex", gap: 6 }}>
          <button
            className="ml-btn-accent"
            style={{ flex: 1, justifyContent: "center" }}
            onClick={() => onOpenSave(buildPrimarySaveTarget())}
          >
            <Download size={14} />
            {item.type === "video"
              ? isHls
                ? "Trim & Save MP4"
                : "Save / Trim Video"
              : `Save ${resolutions[selectedResIdx]?.label || "Photo"}`}
          </button>
          <a
            href={item.type === "video" ? activeVidUrl : activeImgUrl}
            target="_blank"
            rel="noreferrer"
            title="Open original CDN URL"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "0 10px",
              borderRadius: 6,
              border: "1px solid var(--border)",
              background: "var(--bg-2)",
              color: "var(--text-1)",
              textDecoration: "none",
            }}
          >
            <ExternalLink size={13} />
          </a>
        </div>

        {/* All available photo / cover sizes */}
        {resolutions.length > 0 && (
          <div className="ml-res-list">
            <span className="hint" style={{ fontWeight: 600 }}>
              {item.type === "video" ? "Cover / Thumbnail Sizes" : "All Available Photo Sizes"} ({resolutions.length})
            </span>
            {resolutions.map((r, ri) => {
              const rHref = proxyDownloadUrl(
                r.url,
                `${itemSlug}-${item.type === "video" ? "cover-" : ""}${safeName(r.label)}`
              );
              const isSelected = item.type === "image" && ri === selectedResIdx;
  return (
                <div
                  key={`${r.label}-${ri}`}
                  className={`ml-res-row ${isSelected ? "selected" : ""}`}
                >
                  <button
                    style={{
                      background: "transparent",
                      border: "none",
                      padding: 0,
                      color: isSelected ? "#7dd3fc" : "var(--text-1)",
                      fontWeight: isSelected ? 700 : 500,
                      flex: 1,
                      justifyContent: "flex-start",
                    }}
                    onClick={() => {
                      if (item.type === "image") {
                        setSelectedResIdx(ri);
                      } else {
                        onExpand({
                          type: "image",
                          src: proxyUrl(r.url),
                          title: `${item.label} Cover (${r.label})`,
                          downloadHref: rHref,
                          rawUrl: r.url,
                          saveTarget: {
                            kind: "image",
                            title: `${item.label} Cover (${r.label})`,
                            defaultFilename: `${itemSlug}-cover-${safeName(r.label)}`,
                            extHint: "jpg",
                            previewSrc: proxyUrl(r.url),
                            rawUrl: r.url,
                            browserDownloadHref: rHref,
                            source: "direct",
                            qualityLabel: r.label,
                          },
                        });
                      }
                    }}
                  >
                    <ImageIcon size={12} />
                    <span>{r.label}</span>
                  </button>
                  <button
                    style={{ padding: "3px 8px", fontSize: 11 }}
                    onClick={() => {
                      const extGuess = r.url.split("?")[0].match(/\.(png|webp|gif|avif|jpe?g)$/i)?.[1]?.toLowerCase().replace("jpeg", "jpg") || "jpg";
                      onOpenSave({
                        kind: "image",
                        title: `${platform.toUpperCase()} · ${item.label}${item.type === "video" ? " Cover" : ""}`,
                        defaultFilename: `${itemSlug}-${item.type === "video" ? "cover-" : ""}${safeName(r.label)}`,
                        extHint: extGuess,
                        previewSrc: proxyUrl(r.url),
                        rawUrl: r.url,
                        browserDownloadHref: rHref,
                        source: "direct",
                        qualityLabel: r.label,
                      });
                    }}
                  >
                    <Download size={11} /> Save
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

const YouTubeView: React.FC<{ data: ExtractResponse; onOpenSave: (target: SaveModalTarget) => void }> = ({ data, onOpenSave }) => {
  const [tab, setTab] = useState<"combined" | "video" | "audio" | "thumbs">(
    data.combinedFormats && data.combinedFormats.length > 0 ? "combined" : "video"
  );
  const [playerMode, setPlayerMode] = useState<"direct" | "embed">("embed");
  const [activeFormatId, setActiveFormatId] = useState<string>(
    data.combinedFormats?.[0]?.formatId || ""
  );
  const [audioPreviewId, setAudioPreviewId] = useState<string | null>(null);
  const [videoErr, setVideoErr] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [dlError, setDlError] = useState<string | null>(null);

  const vid = data.id || "";
  const permalink = data.permalink || `https://www.youtube.com/watch?v=${vid}`;
  const baseName = safeName(data.title || vid, "youtube-video");

  const videoSrc = activeFormatId && vid ? ytStreamUrl(vid, activeFormatId) : "";

  const handlePlayFormat = (f: YouTubeVideoFormat) => {
    setVideoErr(false);
    setActiveFormatId(f.formatId);
    setPlayerMode("direct");
  };

  const downloadMuxed = async (key: string, href: string, downloadName: string) => {
    setBusyKey(key);
    setDlError(null);
    try {
      const resp = await fetch(href);
      if (!resp.ok) {
        let msg = `Download failed (HTTP ${resp.status})`;
        try {
          const j = await resp.json();
          if (j?.error) msg = j.error;
        } catch {
          /* ignore */
        }
        throw new Error(msg);
      }
      const blob = await resp.blob();
      const objUrl = URL.createObjectURL(blob);
      triggerDownload(objUrl, downloadName);
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    } catch (e: unknown) {
      setDlError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyKey(null);
    }
  };

  const previewCombinedId = data.combinedFormats?.[0]?.formatId || "";
  const previewVideoSrc = previewCombinedId && vid ? ytStreamUrl(vid, previewCombinedId) : "";

  const openYtVideoSave = (f?: YouTubeVideoFormat, isBest = false) => {
    const label = isBest ? "Best HD" : f ? `${f.quality}${f.fps && f.fps >= 50 ? " 60fps" : ""}` : "HD";
    const fid = isBest ? "" : f?.formatId || "";
    const browserHref =
      f && f.hasAudio
        ? ytStreamUrl(vid, f.formatId, true, `${baseName}-${f.quality}.${f.ext}`)
        : ytMuxUrl(permalink, fid, "video", `${baseName}-${safeName(label)}.mp4`, f?.height);
    onOpenSave({
      kind: "video",
      title: data.title || "YouTube Video",
      defaultFilename: `${baseName}-${safeName(label)}`,
      extHint: "mp4",
      previewSrc: f && f.hasAudio ? ytStreamUrl(vid, f.formatId) : previewVideoSrc,
      poster: data.thumbnail ? proxyUrl(data.thumbnail) : undefined,
      rawUrl: permalink,
      browserDownloadHref: browserHref,
      source: "youtube",
      youtubeUrl: permalink,
      youtubeVideoId: vid,
      embedUrl: data.embedUrl || (vid ? `https://www.youtube.com/embed/${vid}` : undefined),
      formatId: fid,
      height: f?.height ?? null,
      mode: "video",
      durationHint: data.duration || null,
      qualityLabel: label,
    });
  };

  return (
    <div className="ml-yt-layout">
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              className={playerMode === "direct" ? "active" : ""}
              disabled={!activeFormatId}
              onClick={() => {
                setVideoErr(false);
                setPlayerMode("direct");
              }}
            >
              <Play size={12} /> Direct Player
            </button>
            <button
              className={playerMode === "embed" ? "active" : ""}
              onClick={() => setPlayerMode("embed")}
            >
              <Film size={12} /> YouTube Embed
            </button>
          </div>
          {data.durationH && <span className="hint">{data.durationH}</span>}
        </div>

        <div className={`ml-yt-player ${data.isShort ? "short" : ""}`}>
          {playerMode === "direct" && videoSrc && !videoErr ? (
            <video
              key={videoSrc}
              controls
              playsInline
              poster={data.thumbnail ? proxyUrl(data.thumbnail) : undefined}
              src={videoSrc}
              onError={() => setVideoErr(true)}
            />
          ) : (
            <iframe
              src={data.embedUrl || `https://www.youtube.com/embed/${vid}`}
              title={data.title || "YouTube Player"}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          )}
        </div>

        {videoErr && playerMode === "direct" && (
          <div className="hint" style={{ color: "#fcd34d" }}>
            Direct playback switched to YouTube Embed (browser couldn&apos;t decode that stream). You can still download any format on the right.
          </div>
        )}

        {audioPreviewId && (
          <div style={{ background: "var(--bg-0)", border: "1px solid var(--border)", borderRadius: 10, padding: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <span className="hint" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <Volume2 size={12} /> Audio Preview (Format {audioPreviewId})
              </span>
              <button className="icon-btn" onClick={() => setAudioPreviewId(null)}>
                <X size={12} />
              </button>
            </div>
            <audio
              key={audioPreviewId}
              controls
              autoPlay
              style={{ width: "100%", height: 34 }}
              src={ytStreamUrl(vid, audioPreviewId)}
            />
          </div>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
        <div className="ml-format-tabs">
          <button className={tab === "combined" ? "active" : ""} onClick={() => setTab("combined")}>
            Combined ({data.combinedFormats?.length || 0})
          </button>
          <button className={tab === "video" ? "active" : ""} onClick={() => setTab("video")}>
            All Video ({data.videoFormats?.length || 0})
          </button>
          <button className={tab === "audio" ? "active" : ""} onClick={() => setTab("audio")}>
            Audio ({data.audioFormats?.length || 0})
          </button>
          <button className={tab === "thumbs" ? "active" : ""} onClick={() => setTab("thumbs")}>
            Thumbnails ({data.thumbnails?.length || 0})
          </button>
        </div>

        {dlError && (
          <div className="ml-alert" style={{ padding: "8px 12px", fontSize: 12 }}>
            <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ flex: 1 }}>{dlError}</div>
            <button className="icon-btn" onClick={() => setDlError(null)}>
              <X size={12} />
            </button>
          </div>
        )}

        <div className="ml-format-list">
          {tab === "combined" && (
            (data.combinedFormats || []).length === 0 ? (
              <div className="hint">No single-file combined formats available — use the &quot;All Video&quot; tab (auto-merges with FFmpeg).</div>
            ) : (
              (data.combinedFormats || []).map((f: YouTubeVideoFormat) => (
                <div className="ml-format-row" key={`c-${f.formatId}`}>
                  <div>
                    <div className="ml-format-quality">
                      <span>{f.quality}</span>
                      {f.fps && f.fps >= 50 ? <span className="ml-badge">{f.fps}fps</span> : null}
                      <span className="ml-badge">{f.ext}</span>
                      {f.codecLabel && <span className="ml-badge">{f.codecLabel}</span>}
                      <span className="ml-chip ok" style={{ padding: "1px 6px", fontSize: 10 }}>Video + Audio</span>
                    </div>
                    <div className="ml-format-sub">
                      {f.fps ? `${f.fps} fps · ` : ""}
                      {f.filesizeH ? `${f.filesizeH} · ` : ""}
                      format {f.formatId}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 5 }}>
                    <button onClick={() => handlePlayFormat(f)} title="Play in player">
                      <Play size={12} /> Play
                    </button>
                    <button
                      className="ml-btn-accent"
                      onClick={() => openYtVideoSave(f)}
                    >
                      <Download size={12} /> Save / Trim
                    </button>
                  </div>
                </div>
              ))
            )
          )}

          {tab === "video" && (
            <>
              <div className="ml-format-row" style={{ borderColor: "rgba(14,165,233,0.4)" }}>
                <div>
                  <div className="ml-format-quality">
                    <span>Best HD (Auto-Merge)</span>
                    <span className="ml-badge">MP4</span>
                  </div>
                  <div className="ml-format-sub">Highest video + best audio merged locally via FFmpeg</div>
                </div>
                <button
                  className="ml-btn-accent"
                  onClick={() => openYtVideoSave(undefined, true)}
                >
                  <Download size={12} /> Save / Trim Best
                </button>
              </div>
              {(data.videoFormats || []).map((f: YouTubeVideoFormat) => {
                const rowKey = `mux-${f.formatId}`;
                const isBusy = busyKey === rowKey;
  return (
                  <div className="ml-format-row" key={`v-${f.formatId}`}>
                    <div>
                      <div className="ml-format-quality">
                        <span>{f.quality}</span>
                        {f.fps && f.fps >= 50 ? <span className="ml-badge">{f.fps}fps</span> : null}
                        <span className="ml-badge">{f.ext}</span>
                        {f.codecLabel && <span className="ml-badge">{f.codecLabel}</span>}
                        {f.hasAudio ? (
                          <span className="ml-chip ok" style={{ padding: "1px 6px", fontSize: 10 }}>+Audio</span>
                        ) : (
                          <span className="ml-chip warn" style={{ padding: "1px 6px", fontSize: 10 }}>Auto-Merge MP4</span>
                        )}
                      </div>
                      <div className="ml-format-sub">
                        {f.width && f.height ? `${f.width}×${f.height}` : f.vcodec?.split(".")[0] || ""}
                        {f.filesizeH ? ` · ${f.filesizeH}` : ""}
                        {` · id ${f.formatId}`}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 5 }}>
                      {f.hasAudio && (
                        <button onClick={() => handlePlayFormat(f)}>
                          <Play size={12} /> Play
                        </button>
                      )}
                      <button
                        className="ml-btn-accent"
                        onClick={() => openYtVideoSave(f)}
                      >
                        <Download size={12} /> {f.hasAudio ? "Save / Trim" : "Trim / Merge MP4"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </>
          )}

          {tab === "audio" && (
            <>
              <div className="ml-format-row" style={{ borderColor: "rgba(14,165,233,0.4)" }}>
                <div>
                  <div className="ml-format-quality">
                    <span>Best Audio → MP3</span>
                    <span className="ml-badge">MP3</span>
                  </div>
                  <div className="ml-format-sub">Converted locally with FFmpeg (highest VBR quality)</div>
                </div>
                <button
                  className="ml-btn-accent"
                  onClick={() =>
                    onOpenSave({
                      kind: "audio",
                      title: `${data.title || "YouTube Audio"} (MP3)`,
                      defaultFilename: baseName,
                      extHint: "mp3",
                      previewSrc: data.audioFormats?.[0] ? ytStreamUrl(vid, data.audioFormats[0].formatId) : previewVideoSrc,
                      rawUrl: permalink,
                      browserDownloadHref: ytMuxUrl(permalink, "", "mp3", `${baseName}.mp3`),
                      source: "youtube",
                      youtubeUrl: permalink,
                      formatId: "",
                      mode: "mp3",
                      durationHint: data.duration || null,
                      qualityLabel: "Best MP3",
                    })
                  }
                >
                  <Download size={12} /> Save MP3
                </button>
              </div>
              {(data.audioFormats || []).map((a: YouTubeAudioFormat) => (
                <div className="ml-format-row" key={`a-${a.formatId}`}>
                  <div>
                    <div className="ml-format-quality">
                      <span>{a.quality}</span>
                      <span className="ml-badge">{a.ext}</span>
                      {a.codecLabel && <span className="ml-badge">{a.codecLabel}</span>}
                    </div>
                    <div className="ml-format-sub">
                      {a.acodec || ""} {a.filesizeH ? `· ${a.filesizeH}` : ""} · id {a.formatId}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 5 }}>
                    <button onClick={() => setAudioPreviewId(a.formatId)}>
                      <Play size={12} /> Play
                    </button>
                    <button
                      onClick={() =>
                        onOpenSave({
                          kind: "audio",
                          title: `${data.title || "YouTube Audio"} (${a.quality})`,
                          defaultFilename: `${baseName}-${safeName(a.quality)}`,
                          extHint: a.ext,
                          previewSrc: ytStreamUrl(vid, a.formatId),
                          rawUrl: permalink,
                          browserDownloadHref: ytStreamUrl(vid, a.formatId, true, `${baseName}-${safeName(a.quality)}.${a.ext}`),
                          source: "youtube",
                          youtubeUrl: permalink,
                          formatId: a.formatId,
                          mode: "audio",
                          durationHint: data.duration || null,
                          qualityLabel: a.quality,
                        })
                      }
                    >
                      <Download size={12} /> {a.ext.toUpperCase()}
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}

          {tab === "thumbs" && (
            (data.thumbnails || []).map((t, i) => (
              <div className="ml-format-row" key={`t-${i}`}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <img
                    src={proxyUrl(t.url)}
                    alt={t.label}
                    style={{ width: 64, height: 36, objectFit: "cover", borderRadius: 5, background: "#000" }}
                  />
                  <div>
                    <div className="ml-format-quality">{t.label}</div>
                    <div className="ml-format-sub">
                      {t.width && t.height ? `${t.width}×${t.height} JPG` : "Thumbnail"}
                    </div>
                  </div>
                </div>
                <button
                  className="ml-btn-accent"
                  onClick={() =>
                    onOpenSave({
                      kind: "image",
                      title: `${data.title || "YouTube"} Thumbnail (${t.label})`,
                      defaultFilename: `${baseName}-thumb-${safeName(t.label)}`,
                      extHint: "jpg",
                      previewSrc: proxyUrl(t.url),
                      rawUrl: t.url,
                      browserDownloadHref: proxyDownloadUrl(t.url, `${baseName}-thumb-${safeName(t.label)}.jpg`),
                      source: "direct",
                      qualityLabel: t.label,
                    })
                  }
                >
                  <Download size={12} /> Save
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export const MemeLabPage: React.FC<Props> = ({ onBack }) => {
  const [platform, setPlatform] = useState<MemeLabPlatform>("auto");
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExtractResponse | null>(null);
  const [health, setHealth] = useState<MemeLabHealth | null>(null);
  const [healthErr, setHealthErr] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [selectedFormat, setSelectedFormat] = useState<string>("__best__");
  const [mediaFilter, setMediaFilter] = useState<"all" | "image" | "video">("all");
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [saveTarget, setSaveTarget] = useState<SaveModalTarget | null>(null);
  const [localUploading, setLocalUploading] = useState(false);
  const localFileRef = useRef<HTMLInputElement>(null);
  const [modalMedia, setModalMedia] = useState<{
    type: "video" | "image";
    src: string;
    poster?: string;
    title: string;
    downloadHref: string;
    rawUrl: string;
    saveTarget: SaveModalTarget;
  } | null>(null);

  const timerRef = useRef<number | null>(null);

  const checkHealth = async () => {
    try {
      const h = await fetchHealth();
      setHealth(h);
      setHealthErr(false);
    } catch {
      setHealth(null);
      setHealthErr(true);
    }
  };

  useEffect(() => {
    checkHealth();
    document.title = "MemeLab — Social Media Downloader";
    return () => {
      document.title = "Motion Studio — Kinetic Video Editor";
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  const detectedPlatform = useMemo(() => detectPlatformClient(url), [url]);
  const activeMeta = PLATFORMS.find((p) => p.id === platform) || PLATFORMS[0];

  const handleExtract = async (overrideUrl?: string, overridePlatform?: MemeLabPlatform) => {
    const target = (overrideUrl ?? url).trim();
    if (!target) {
      setError("Paste a link first.");
      return;
    }
    const plat = overridePlatform ?? platform;
    setLoading(true);
    setError(null);
    setResult(null);
    setShowJson(false);
    setCaptionExpanded(false);
    setSelectedFormat("__best__");
    setMediaFilter("all");
    setElapsed(0);
    const start = Date.now();
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000));
    }, 250);

    try {
      const data = await extractMedia(target, plat);
      setResult(data);
      const entry: HistoryEntry = {
        url: target,
        platform: data.platform,
        label: data.title || data.owner?.username || data.caption?.slice(0, 50) || target.slice(0, 48),
        thumb: data.thumbnail || data.items?.[0]?.thumb || (data.items?.[0]?.type === "image" ? data.items[0].url : null),
        ts: Date.now(),
      };
      setHistory((prev) => {
        const next = [entry, ...prev.filter((x) => x.url !== target)].slice(0, 12);
        saveHistory(next);
        return next;
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }
  };

  const handleLocalUpload = async (file: File) => {
    setLocalUploading(true);
    setError(null);
    try {
      const res = await uploadLocalMedia(file);
      setSaveTarget({
        kind: res.kind,
        title: `LOCAL · ${res.originalName}`,
        defaultFilename: safeName(res.filename, "local-media"),
        extHint: res.kind === "video" ? "mp4" : res.ext,
        previewSrc: res.previewUrl,
        fallbackPreviewSrc: res.fallbackPreviewUrl,
        rawUrl: res.previewUrl,
        browserDownloadHref: res.downloadUrl,
        source: "local",
        localId: res.localId,
        durationHint: res.durationHint || null,
        needsTranscode: Boolean(res.needsTranscode),
        qualityLabel: [res.ext?.toUpperCase(), res.sizeH].filter(Boolean).join(" · ") || undefined,
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLocalUploading(false);
      if (localFileRef.current) localFileRef.current.value = "";
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrl(text);
        const det = detectPlatformClient(text);
        if (det !== "auto") setPlatform(det);
      }
    } catch {
      setError("Clipboard access denied — paste with Ctrl+V inside the box.");
    }
  };

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      /* ignore */
    }
  };

  const imageFormatOptions = useMemo(() => {
    if (!result?.items?.length) return [] as Array<{ label: string; count: number; area: number }>;
    const map = new Map<string, { label: string; count: number; area: number }>();
    for (const it of result.items) {
      if (it.type !== "image") continue;
      const seenLabels = new Set<string>();
      for (const r of it.available_resolutions || []) {
        if (!r.label || seenLabels.has(r.label)) continue;
        seenLabels.add(r.label);
        const area = (r.width || 0) * (r.height || 0);
        const prev = map.get(r.label);
        if (prev) {
          prev.count += 1;
          if (area > prev.area) prev.area = area;
        } else {
          map.set(r.label, { label: r.label, count: 1, area });
        }
      }
    }
    return [...map.values()].sort((a, b) => b.area - a.area);
  }, [result]);

  const photoCount = useMemo(
    () => (result?.items || []).filter((i) => i.type === "image").length,
    [result]
  );
  const videoCount = useMemo(
    () => (result?.items || []).filter((i) => i.type === "video").length,
    [result]
  );

  const displayedItems = useMemo(() => {
    if (!result?.items) return [];
    if (mediaFilter === "all") return result.items;
    return result.items.filter((it) => it.type === mediaFilter);
  }, [result, mediaFilter]);

  const resolveImageForFormat = (it: MediaItem): { url: string; label: string } => {
    const resList = it.available_resolutions || [];
    if (selectedFormat !== "__best__") {
      const hit = resList.find((r) => r.label === selectedFormat);
      if (hit) return { url: hit.url, label: hit.label };
    }
    return { url: resList[0]?.url || it.url, label: resList[0]?.label || "orig" };
  };

  const handleDownloadAll = () => {
    if (!displayedItems.length) return;
    const base = safeName(result?.owner?.username || result?.shortcode || result?.title || result?.platform || "memelab");
    displayedItems.forEach((it, idx) => {
      window.setTimeout(() => {
        const isHls = it.type === "video" && (it.isHls || /\.m3u8(\?|$)/i.test(it.url));
        if (it.type === "video") {
          const href = isHls
            ? hlsDownloadUrl(it.url, `${base}-${idx + 1}.mp4`)
            : proxyDownloadUrl(it.url, `${base}-${idx + 1}.mp4`);
          triggerDownload(href);
        } else {
          const chosen = resolveImageForFormat(it);
          const href = proxyDownloadUrl(chosen.url, `${base}-${idx + 1}-${safeName(chosen.label)}`);
          triggerDownload(href);
        }
      }, idx * 350);
    });
  };

  const baseFileName = safeName(
    result?.owner?.username || result?.shortcode || result?.title || result?.platform || "memelab"
  );

  return (
    <div className="ml-page">
      {/* ── Sticky Header ── */}
      <header className="ml-header">
        <div className="ml-brand">
          <button onClick={onBack} title="Back to Motion Studio">
            <ArrowLeft size={14} /> Studio
          </button>
          <div className="ml-brand-icon">ML</div>
          <div>
            <div className="ml-brand-title">MemeLab Downloader</div>
            <div className="ml-brand-sub">Instagram · Snapchat · YouTube · Twitter/X · Pinterest</div>
          </div>
        </div>

        <div className="ml-health-bar">
          {health ? (
            <>
              <span className="ml-chip ok">
                <span className="status-dot on" /> Localhost :5050
              </span>
              <span className={`ml-chip ${health.tools.chrome.available ? "ok" : "warn"}`} title={health.tools.chrome.executablePath || "Not found"}>
                Chrome {health.tools.chrome.available ? "OK" : "Missing"}
              </span>
              <span className={`ml-chip ${health.tools.ytdlp ? "ok" : "warn"}`} title={health.tools.ytdlp || "Not found"}>
                yt-dlp {health.tools.ytdlp ? "OK" : "Missing"}
              </span>
              <span className={`ml-chip ${health.tools.ffmpeg ? "ok" : "warn"}`} title={health.tools.ffmpeg || "Not found"}>
                FFmpeg {health.tools.ffmpeg ? "OK" : "Missing"}
              </span>
            </>
          ) : (
            <span className="ml-chip err">
              <span className="status-dot off" /> {healthErr ? "Server Offline (:5050)" : "Checking..."}
            </span>
          )}
          <button className="icon-btn" onClick={checkHealth} title="Refresh server health">
            <RefreshCw size={13} />
          </button>
        </div>
      </header>

      <main className="ml-container">
        {healthErr && (
          <div className="ml-offline-box">
            <strong>MemeLab localhost server isn&apos;t running yet.</strong> Start it in a terminal with:{" "}
            <code>cd memelab-server; npm start</code> (runs on <code>http://localhost:5050</code>). Then click refresh above.
          </div>
        )}

        {/* ── Search / Extract Hero ── */}
        <section className="ml-hero">
          <div className="ml-hero-top">
            <h1 className="ml-hero-title">Download Social Media in Every Format</h1>
            {detectedPlatform !== "auto" && (
              <span className={`ml-badge ${detectedPlatform}`}>Detected: {detectedPlatform}</span>
            )}
          </div>

          <div className="ml-platform-tabs">
            {PLATFORMS.map((p) => (
              <button
                key={p.id}
                data-p={p.id}
                className={`ml-ptab ${platform === p.id ? "active" : ""}`}
                onClick={() => setPlatform(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>

          <form
            className="ml-url-form"
            onSubmit={(e) => {
              e.preventDefault();
              handleExtract();
            }}
          >
            <div className="ml-url-input-wrap">
              <input
                type="text"
                className="ml-url-input"
                value={url}
                placeholder={activeMeta.placeholder}
                onChange={(e) => setUrl(e.target.value)}
              />
              <div className="ml-url-actions">
                {url && (
                  <button type="button" onClick={() => setUrl("")} title="Clear">
                    <X size={12} />
                  </button>
                )}
                <button type="button" onClick={handlePaste} title="Paste from clipboard">
                  <Clipboard size={12} /> Paste
                </button>
              </div>
            </div>
            <button type="submit" className="ml-extract-btn" disabled={loading}>
              {loading ? (
                <>
                  <Loader2 size={15} className="ml-spin" /> Extracting ({elapsed}s)...
                </>
              ) : (
                <>
                  <Search size={15} /> Extract Media
                </>
              )}
            </button>
            <input
              ref={localFileRef}
              type="file"
              accept=".mp4,.mov,.webm,.mkv,.m4v,.avi,.flv,.wmv,.ts,.mpg,.mpeg,.3gp,.ogv,.jpg,.jpeg,.png,.webp,.gif,.avif,.bmp"
              style={{ display: "none" }}
              onChange={(e) => e.target.files?.[0] && handleLocalUpload(e.target.files[0])}
            />
            <button
              type="button"
              className="ml-upload-btn"
              disabled={localUploading}
              onClick={() => localFileRef.current?.click()}
              title="Upload a local video or image to trim, crop, toggle audio, and save into a folder"
            >
              {localUploading ? (
                <>
                  <Loader2 size={15} className="ml-spin" /> Uploading...
                </>
              ) : (
                <>
                  <Upload size={15} /> Upload Local
                </>
              )}
            </button>
          </form>

          <div className="ml-caps">
            <span>Supports:</span>
            {activeMeta.caps.map((c) => (
              <span key={c} className="ml-cap-pill">
                {c}
              </span>
            ))}
          </div>
        </section>

        {/* ── Error Banner ── */}
        {error && (
          <div className="ml-alert">
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ flex: 1 }}>{error}</div>
            <button className="icon-btn" onClick={() => setError(null)}>
              <X size={13} />
            </button>
          </div>
        )}

        {/* ── Extracted Result ── */}
        {result && (
          <section className="ml-result-card">
            <div className="ml-meta-header">
              <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, flex: 1 }}>
                <div className="ml-badges">
                  <span className={`ml-badge ${result.platform}`}>{result.platform}</span>
                  {result.contentType && <span className="ml-badge">{result.contentType}</span>}
                  {result.type && <span className="ml-badge">{result.type}</span>}
                  {result.source && <span className="ml-chip" style={{ fontSize: 10 }}>via {result.source}</span>}
                  {result.board && <span className="ml-chip" style={{ fontSize: 10 }}>Board: {result.board}</span>}
                </div>

                {result.title && (
                  <h2 style={{ fontSize: 17, fontWeight: 800, lineHeight: 1.3 }}>{result.title}</h2>
                )}

                {result.owner && (result.owner.username || result.owner.displayName) && (
                  <div className="ml-owner">
                    {result.owner.profile_pic_url && (
                      <img src={proxyUrl(result.owner.profile_pic_url)} alt="avatar" className="ml-avatar" />
                    )}
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>
                        {result.owner.displayName || result.owner.username}
                        {result.owner.is_verified ? " ✓" : ""}
                      </div>
                      <div className="hint">
                        {result.owner.username ? `@${result.owner.username}` : ""}
                        {result.owner.followers_count ? ` · ${formatCount(result.owner.followers_count)} followers` : ""}
                        {result.owner.posts_count ? ` · ${formatCount(result.owner.posts_count)} posts` : ""}
                      </div>
                    </div>
                  </div>
                )}

                <div className="ml-stats">
                  {result.likes_count !== null && result.likes_count !== undefined && (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <Heart size={12} /> {formatCount(result.likes_count)}
                    </span>
                  )}
                  {result.comments_count !== null && result.comments_count !== undefined && (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <MessageCircle size={12} /> {formatCount(result.comments_count)}
                    </span>
                  )}
                  {result.retweet_count !== null && result.retweet_count !== undefined && (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <Repeat2 size={12} /> {formatCount(result.retweet_count)}
                    </span>
                  )}
                  {(result.video_view_count || result.viewCount) ? (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <Eye size={12} /> {result.viewCountH || formatCount(result.video_view_count || result.viewCount)}
                    </span>
                  ) : null}
                  {result.music?.song_name && (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <Music size={12} /> {result.music.song_name}
                      {result.music.artist_name ? ` — ${result.music.artist_name}` : ""}
                    </span>
                  )}
                  {result.totalItems ? <span>{result.totalItems} item(s)</span> : null}
                </div>
              </div>

              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {result.platform !== "youtube" && displayedItems.length > 1 && (
                  <button className="ml-btn-accent" onClick={handleDownloadAll}>
                    <Download size={13} /> Download All ({displayedItems.length}
                    {selectedFormat !== "__best__" && mediaFilter !== "video" ? ` · ${selectedFormat}` : ""})
                  </button>
                )}
                <button onClick={() => setShowJson((v) => !v)}>
                  <Code2 size={13} /> {showJson ? "Hide JSON" : "View JSON"}
                </button>
                {result.permalink && (
                  <a
                    href={result.permalink}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      padding: "6px 10px",
                      borderRadius: 6,
                      border: "1px solid var(--border)",
                      background: "var(--bg-3)",
                      color: "var(--text-0)",
                      textDecoration: "none",
                      fontSize: 12,
                    }}
                  >
                    <ExternalLink size={13} /> Source
                  </a>
                )}
              </div>
            </div>

            {result.caption && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div className={`ml-caption ${captionExpanded ? "expanded" : ""}`}>{result.caption}</div>
                <div style={{ display: "flex", gap: 6 }}>
                  {result.caption.length > 180 && (
                    <button style={{ padding: "3px 8px", fontSize: 11 }} onClick={() => setCaptionExpanded((v) => !v)}>
                      {captionExpanded ? "Show less" : "Expand caption"}
                    </button>
                  )}
                  <button
                    style={{ padding: "3px 8px", fontSize: 11 }}
                    onClick={() => copyText(result.caption || "", "caption")}
                  >
                    {copiedKey === "caption" ? <Check size={11} /> : <Copy size={11} />}
                    {copiedKey === "caption" ? "Copied" : "Copy caption"}
                  </button>
                </div>
              </div>
            )}

            {showJson && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span className="hint" style={{ fontWeight: 700 }}>Full Extraction JSON</span>
                  <button
                    style={{ padding: "3px 8px", fontSize: 11 }}
                    onClick={() => copyText(JSON.stringify(result, null, 2), "json")}
                  >
                    {copiedKey === "json" ? <Check size={11} /> : <Copy size={11} />}
                    {copiedKey === "json" ? "Copied JSON" : "Copy JSON"}
                  </button>
                </div>
                <pre className="ml-json-pre">{JSON.stringify(result, null, 2)}</pre>
              </div>
            )}

            {result.platform === "youtube" ? (
              <YouTubeView data={result} onOpenSave={setSaveTarget} />
            ) : (
              <>
                {/* Summary counts + Global Image Format Selector */}
                {(result.items.length > 1 || imageFormatOptions.length > 1) && (
                  <div className="ml-format-bar">
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <button
                        className={mediaFilter === "all" ? "ml-ptab active" : "ml-ptab"}
                        onClick={() => setMediaFilter("all")}
                      >
                        All ({result.items.length})
                      </button>
                      {photoCount > 0 && (
                        <button
                          className={mediaFilter === "image" ? "ml-ptab active" : "ml-ptab"}
                          onClick={() => setMediaFilter("image")}
                        >
                          Photos ({photoCount})
                        </button>
                      )}
                      {videoCount > 0 && (
                        <button
                          className={mediaFilter === "video" ? "ml-ptab active" : "ml-ptab"}
                          onClick={() => setMediaFilter("video")}
                        >
                          Videos ({videoCount})
                        </button>
                      )}
                    </div>

                    {photoCount > 0 && imageFormatOptions.length > 0 && mediaFilter !== "video" && (
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <span className="hint" style={{ fontWeight: 700 }}>Image Format:</span>
                        <button
                          className={selectedFormat === "__best__" ? "ml-fmt-pill active" : "ml-fmt-pill"}
                          onClick={() => setSelectedFormat("__best__")}
                        >
                          Best / Original
                        </button>
                        {imageFormatOptions.map((opt) => (
                          <button
                            key={opt.label}
                            className={selectedFormat === opt.label ? "ml-fmt-pill active" : "ml-fmt-pill"}
                            onClick={() => setSelectedFormat(opt.label)}
                          >
                            {opt.label} ({opt.count})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="ml-media-grid">
                  {displayedItems.map((item, idx) => (
                    <MediaCard
                      key={`${item.url}-${idx}`}
                      item={item}
                      index={idx}
                      baseFileName={baseFileName}
                      platform={result.platform}
                      globalFormatLabel={selectedFormat}
                      onExpand={setModalMedia}
                      onOpenSave={setSaveTarget}
                    />
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {/* ── Recent History ── */}
        {history.length > 0 && (
          <section className="ml-history">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="section-title">Recent Extractions</span>
              <button
                style={{ padding: "3px 8px", fontSize: 11 }}
                onClick={() => {
                  setHistory([]);
                  saveHistory([]);
                }}
              >
                <Trash2 size={11} /> Clear
              </button>
            </div>
            <div className="ml-history-grid">
              {history.map((h) => (
                <button
                  key={h.url}
                  className="ml-history-item"
                  onClick={() => {
                    setUrl(h.url);
                    const p = detectPlatformClient(h.url);
                    setPlatform(p);
                    handleExtract(h.url, p);
                  }}
                >
                  {h.thumb ? (
                    <img src={proxyUrl(h.thumb)} alt="" />
                  ) : (
                    <div
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: 5,
                        background: "var(--bg-2)",
                        display: "grid",
                        placeItems: "center",
                        flexShrink: 0,
                      }}
                    >
                      <Film size={14} />
                    </div>
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {h.label}
                    </div>
                    <div className="hint" style={{ fontSize: 10, textTransform: "uppercase" }}>
                      {h.platform}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}
      </main>

      {/* ── Fullscreen Lightbox / Video Theater Modal ── */}
      {modalMedia && (
        <div className="modal-backdrop" onClick={() => setModalMedia(null)}>
          <div className="ml-modal-media" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <strong style={{ fontSize: 13 }}>{modalMedia.title}</strong>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  className="ml-btn-accent"
                  onClick={() => {
                    const st = modalMedia.saveTarget;
                    setModalMedia(null);
                    setSaveTarget(st);
                  }}
                >
                  <Download size={13} /> {modalMedia.type === "video" ? "Save / Trim" : "Save"}
                </button>
                <a
                  href={modalMedia.rawUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    padding: "5px 10px",
                    borderRadius: 6,
                    border: "1px solid var(--border)",
                    background: "var(--bg-2)",
                    color: "var(--text-0)",
                    textDecoration: "none",
                    fontSize: 12,
                  }}
                >
                  <ExternalLink size={12} /> Raw
                </a>
                <button className="icon-btn" onClick={() => setModalMedia(null)}>
                  <X size={14} />
                </button>
              </div>
            </div>
            {modalMedia.type === "video" ? (
              <video controls autoPlay playsInline poster={modalMedia.poster} src={modalMedia.src} />
            ) : (
              <img src={modalMedia.src} alt={modalMedia.title} />
            )}
          </div>
        </div>
      )}
      {/* ── Save to Folder / Trim Video Modal ── */}
      {saveTarget && <SaveModal target={saveTarget} onClose={() => setSaveTarget(null)} />}
    </div>
  );
};
