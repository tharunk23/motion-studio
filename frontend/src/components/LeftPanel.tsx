import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter, AlignEndHorizontal, AlignHorizontalJustifyCenter, AlignLeft,
  AlignRight, AlignStartHorizontal, ArrowDown, ArrowRight, ArrowUp, ChevronDown, ChevronRight, Circle, ClipboardCopy, ClipboardPaste,
  Copy, Eye, EyeOff, FileAudio, Film, FolderKanban, GripVertical, ImagePlus, Layers,
  Lock, Play, Plus, RefreshCw, Save, Scissors, Search, Sparkles, Square, Trash2, Triangle,
  Type, Unlock, Upload,
} from "lucide-react";
import { buildLocalDraftSegments } from "../engine/templateEngine";
import { CAPTION_STYLE_OPTIONS } from "../engine/captions";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { CaptionStyleKind, CinemaElementKey, Layer, LibraryAudioItem, LibraryVideoItem, NewsElementKey, NewsReportElementKey, PosterElementKey, PrismElementKey, ScarletElementKey, SfxItem, ShotListItem, StockSearchResult, StylePackInfo, TemplateDef, TranscriptCue, VideoCueAsset } from "../types/scene";
import { LayerTabsPanel } from "./LayerTabsPanel";
import { ReferenceModal } from "./ReferenceModal";
import { TemplateThumbnail } from "./TemplateThumbnail";

type LeftTab = "generate" | "media" | "templates" | "layers" | "style";
type StyleSubTab = "filters" | "effects" | "transitions" | "masks" | "camera" | "essentials";

export const LeftPanel: React.FC = () => {
  const [tab, setTab] = useState<LeftTab>("generate");
  const [styleSub, setStyleSub] = useState<StyleSubTab>("filters");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renameGroupDraft, setRenameGroupDraft] = useState("");
  const {
    project, templates, assets, fonts, activeSegmentId, selectedLayerIds, selectedPremiumIds, selectedPosterEl, selectedNewsEl, selectedCinemaEl, selectedScarletEl, selectedPrismEl, selectedNewsReportEl, selectedMonoKitElId, copiedStyle,
    backendOnline, geminiConfigured, setStatus, setProject, addTemplate, removeTemplate, addAsset, updateAsset,
    addFont, selectLayer, selectPosterEl, selectNewsEl, selectCinemaEl, selectScarletEl, selectPrismEl, selectNewsReportEl, selectMonoKitEl, updateLayer, updatePosterConfig, updateNewsConfig, updateCinemaConfig, updateScarletConfig, updatePrismConfig, updateNewsReportConfig, updateMonoKitConfig, deleteSelectedLayers,
    reorderLayerZ, reorderLayersByDrag, duplicateLayer, alignSelectedLayers, copyLayerStyle, pasteLayerStyle,
    addTextLayer, addShapeLayer, addArrowLayer, addImageLayerFromAsset, addVideoLayer, addAudioClip, setAudioClips, snapSegmentsToBeats,
    addNullLayer, updateSegmentCamera,
    setSegmentImage, clearSegmentImage,
    compoundSelectedLayers, ungroupLayer, swapSegmentTemplate,
    togglePremiumLayerSelect, groupSelectedPremiumLayers, ungroupPremiumGroup, renamePremiumGroup,
  } = useProjectStore();
  const [ungroupPrompt, setUngroupPrompt] = useState<{ segId: string; groupId: string; name: string } | null>(null);

  // Generator inputs
  const [transcript, setTranscript] = useState(
    "Editing is like storytelling.\nEvery cut is a decision.\nEvery frame tells a story.\nEditing is more than a skill.\nIt's a feeling."
  );
  const [cues, setCues] = useState<TranscriptCue[]>([]);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioName, setAudioName] = useState<string | null>(null);
  const [audioDur, setAudioDur] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  // Image cue inputs
  const [imgName, setImgName] = useState("");
  const [imgUseAt, setImgUseAt] = useState("");
  const [removeBg, setRemoveBg] = useState(true);
  const [cutoutModel, setCutoutModel] = useState("silueta");
  const tplImgInputRef = useRef<HTMLInputElement>(null);
  const pendingTplIdRef = useRef<string | null>(null);
  const [refPreviewTpl, setRefPreviewTpl] = useState<TemplateDef | null>(null);
  const [tplFilter, setTplFilter] = useState<string>("all");
  const [tplSearch, setTplSearch] = useState("");
  const [hoveredTplId, setHoveredTplId] = useState<string | null>(null);
  const vidInputRef = useRef<HTMLInputElement>(null);
  const vidIsBgRef = useRef(false);

  // Media library tab state
  const [libImages, setLibImages] = useState<Array<{ name: string; folder: string; url: string; cutoutUrl: string | null; tags?: string[]; platform?: string }>>([]);
  const [libVideos, setLibVideos] = useState<LibraryVideoItem[]>([]);
  const [libAudio, setLibAudio] = useState<LibraryAudioItem[]>([]);
  const [sfxList, setSfxList] = useState<SfxItem[]>([]);
  const [stylePacks, setStylePacks] = useState<StylePackInfo[]>([]);
  const [stylePack, setStylePack] = useState<string>("auto");
  const [includeCaptions, setIncludeCaptions] = useState(true);
  const [captionStyle, setCaptionStyle] = useState<CaptionStyleKind>("highlight");
  const [autoSfx, setAutoSfx] = useState(true);
  const [musicUrl, setMusicUrl] = useState<string>("");
  const [duckMusic, setDuckMusic] = useState(true);
  const [shotList, setShotList] = useState<ShotListItem[] | null>(null);
  const [videoCues, setVideoCues] = useState<VideoCueAsset[]>([]);
  const [stockQuery, setStockQuery] = useState("");
  const [stockResults, setStockResults] = useState<StockSearchResult[] | null>(null);
  const [stockProviders, setStockProviders] = useState<{ pexels: boolean; pixabay: boolean } | null>(null);
  const [mediaFilter, setMediaFilter] = useState<string>("all");
  const [mediaSearch, setMediaSearch] = useState("");

  // Layer panel search, inline rename, drag-to-reorder
  const [layerSearch, setLayerSearch] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [dragLayerId, setDragLayerId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  const refreshMediaBin = async () => {
    if (!backendOnline) return;
    try {
      const [imgs, vids, auds, sfx] = await Promise.all([
        api.listLibraryImages(),
        api.listLibraryVideos(),
        api.listLibraryAudio(),
        api.listSfx(),
      ]);
      setLibImages(imgs);
      setLibVideos(vids);
      setLibAudio(auds);
      setSfxList(sfx);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    if (!backendOnline) return;
    api.listTemplatesWithPacks().then((d) => setStylePacks(d.packs || [])).catch(() => {});
    api.listLibraryAudio().then(setLibAudio).catch(() => {});
  }, [backendOnline]);

  useEffect(() => {
    if (tab === "media") refreshMediaBin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, backendOnline]);

  const templateCategories = useMemo(() => {
    const cats = new Set<string>();
    templates.forEach((t) => {
      if (t.category && !["Premium", "Custom"].includes(t.category)) cats.add(t.category);
    });
    return Array.from(cats).slice(0, 6);
  }, [templates]);

  // Gemini optional planner
  const [useGemini, setUseGemini] = useState(false);
  const [geminiKey, setGeminiKey] = useState("");

  // Arrow builder
  const [arrowFrom, setArrowFrom] = useState("");
  const [arrowTo, setArrowTo] = useState("");

  const activeSeg = project.segments.find((s) => s.id === activeSegmentId) || project.segments[0];

  const handleAudioUpload = async (file: File) => {
    setBusy(true);
    setStatus("Transcribing locally with faster-whisper (int8)...");
    try {
      const res = await api.transcribeAudio(file);
      setAudioUrl(res.audioUrl);
      setAudioName(res.audioName);
      setAudioDur(res.duration);
      setTranscript(res.text);
      setCues(res.cues);
      setStatus(`Transcribed ${res.cues.length} beats (${res.duration.toFixed(1)}s)`);
    } catch (e: unknown) {
      setStatus(`Audio upload failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleTranscriptFile = async (file: File) => {
    setBusy(true);
    try {
      if (backendOnline) {
        const res = await api.parseTranscript(await file.text(), file);
        setCues(res.cues);
        setTranscript(res.text);
        setStatus(`Parsed ${res.cues.length} cues from ${file.name}`);
      } else {
        setTranscript(await file.text());
        setStatus(`Loaded ${file.name} locally`);
      }
    } catch (e: unknown) {
      setStatus(`Parse error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleImageUpload = async (file: File) => {
    setBusy(true);
    setStatus(removeBg && backendOnline ? `Uploading & cutting out (${cutoutModel})...` : "Adding image...");
    try {
      const useAtVal = imgUseAt.trim() !== "" ? Number(imgUseAt) : null;
      if (backendOnline) {
        const asset = await api.uploadImage(file, imgName || file.name.replace(/\.[^.]+$/, ""), removeBg, cutoutModel, useAtVal, null);
        addAsset(asset);
        setStatus(asset.cutoutUrl ? `Cutout ready: ${asset.name}` : `Added image: ${asset.name}`);
      } else {
        const localUrl = URL.createObjectURL(file);
        addAsset({
          assetId: `loc_${Date.now()}`,
          name: imgName || file.name.replace(/\.[^.]+$/, ""),
          url: localUrl,
          cutoutUrl: null,
          useAt: useAtVal,
          endAt: null,
          useCutout: false,
        });
        setStatus("Added image locally (start backend for rembg cutout)");
      }
      setImgName("");
      setImgUseAt("");
    } catch (e: unknown) {
      setStatus(`Image error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleTemplateImageUpload = async (file: File) => {
    if (!activeSeg) return;
    const targetTplId = pendingTplIdRef.current;
    pendingTplIdRef.current = null;
    if (targetTplId && activeSeg.templateId !== targetTplId) {
      swapSegmentTemplate(activeSeg.id, targetTplId);
    }
    setBusy(true);
    setStatus(
      removeBg && backendOnline
        ? `Uploading template image & removing BG (${cutoutModel})...`
        : "Adding image to template..."
    );
    try {
      const label = file.name.replace(/\.[^.]+$/, "");
      let asset;
      if (backendOnline) {
        asset = await api.uploadImage(file, label, removeBg, cutoutModel, null, null);
      } else {
        asset = {
          assetId: `loc_${Date.now()}`,
          name: label,
          url: URL.createObjectURL(file),
          cutoutUrl: null,
          useAt: null,
          endAt: null,
          useCutout: false,
        };
      }
      addAsset(asset);
      setSegmentImage(activeSeg.id, asset);
      setStatus(
        asset.cutoutUrl
          ? `Added cutout "${asset.name}" — resize on stage or Inspector`
          : `Added "${asset.name}" — resize on stage or Inspector`
      );
    } catch (e: unknown) {
      setStatus(`Template image error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleGenerate = async () => {
    setBusy(true);
    setStatus("Building kinetic draft...");
    try {
      if (backendOnline) {
        const built = await api.generateProject({
          title: project.title,
          transcriptText: transcript,
          cues,
          images: assets,
          videos: videoCues,
          audioUrl,
          audioName,
          audioDuration: audioDur,
          musicUrl: musicUrl || null,
          stylePack,
          includeCaptions,
          captionStyle,
          autoSfx,
          duckMusic,
          aspect: project.aspect,
          fps: project.fps,
          useGemini,
          geminiApiKey: geminiKey || undefined,
          palette: project.palette,
        });
        setProject(built, true);
        setStatus(`Generated ${built.segments.length} segments (${built.duration.toFixed(1)}s) · pack: ${stylePack}`);
      } else {
        const draft = buildLocalDraftSegments(transcript, templates, project.palette, assets);
        setProject({ ...project, segments: draft.segments, duration: draft.duration }, true);
        setStatus(`Generated local draft (${draft.segments.length} segments)`);
      }
      setTab("layers");
    } catch (e: unknown) {
      setStatus(`Generate error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleBuildShotList = async () => {
    if (!backendOnline) {
      setStatus("Start backend to analyze script shot list.");
      return;
    }
    setBusy(true);
    try {
      const res = await api.getShotList({
        transcriptText: transcript,
        cues,
        images: assets,
        videos: videoCues,
      });
      setShotList(res.items);
      setStatus(`Shot list ready: ${res.totalBeats} beats (${res.missingAssets} need assets)`);
    } catch (e: unknown) {
      setStatus(`Shot list error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRoughCut = async () => {
    const targetUrl = audioUrl || project.audioUrl || project.audioClips?.[0]?.url;
    if (!targetUrl || !backendOnline) {
      setStatus("Upload or load voiceover audio first.");
      return;
    }
    setBusy(true);
    setStatus("Detecting silence & filler words...");
    try {
      const words = cues.flatMap((c) => c.words || []);
      const res = await api.computeRoughCut({
        url: targetUrl,
        duration: audioDur || project.duration,
        words,
        minSilenceDur: 0.45,
        removeFillers: true,
      });
      if (res.keeps.length > 0) {
        const nextClips = res.keeps.map((k, idx) => ({
          id: `rc_${idx + 1}`,
          name: `Voiceover Cut #${idx + 1}`,
          url: targetUrl,
          role: "voiceover" as const,
          start: k.start,
          end: k.end,
          sourceStart: k.sourceStart,
          sourceEnd: k.sourceEnd,
          sourceDuration: res.originalDuration,
          volume: 1,
          muted: false,
          fadeIn: 0.02,
          fadeOut: 0.02,
        }));
        setAudioClips(nextClips);
        setStatus(`Rough-cut done: saved ${res.savedSeconds.toFixed(1)}s (${res.silenceCount} pauses, ${res.fillerCount} fillers)`);
      }
    } catch (e: unknown) {
      setStatus(`Rough-cut error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleBeatSync = async () => {
    const targetUrl = musicUrl || audioUrl || project.audioUrl || project.audioClips?.[0]?.url;
    if (!targetUrl || !backendOnline) {
      setStatus("Select a music or audio track first.");
      return;
    }
    setBusy(true);
    try {
      const res = await api.detectBeats(targetUrl);
      if (res.beats.length) {
        snapSegmentsToBeats(res.beats);
        setStatus(`Snapped cuts to beats (~${res.bpm} BPM, ${res.beats.length} beats)`);
      } else {
        setStatus("No strong beats detected in track.");
      }
    } catch (e: unknown) {
      setStatus(`Beat-sync error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleStockSearch = async (queryOverride?: string) => {
    const q = (queryOverride ?? stockQuery).trim();
    if (!q || !backendOnline) return;
    setBusy(true);
    try {
      const res = await api.searchAssets(q, "all");
      setStockResults(res.results);
      setStockProviders({ pexels: res.providers.pexels, pixabay: res.providers.pixabay });
      setStatus(`Found ${res.results.length} asset(s) for "${q}"`);
    } catch (e: unknown) {
      setStatus(`Search error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleTemplateImport = async (file: File) => {
    try {
      let tpl: TemplateDef;
      if (backendOnline) {
        tpl = await api.importTemplateFile(file);
      } else {
        tpl = JSON.parse(await file.text());
      }
      if (!tpl.id || !Array.isArray(tpl.layers)) throw new Error("Missing 'id' or 'layers'");
      addTemplate(tpl);
      setStatus(`Imported template "${tpl.name || tpl.id}"`);
    } catch (e: unknown) {
      setStatus(`Template import error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleSaveCustomTemplate = async () => {
    if (!activeSeg) return;
    const rawName = window.prompt("Name for this custom template (saved in backend/templates/custom/):", `${activeSeg.templateName} Custom`);
    if (!rawName || !rawName.trim()) return;
    const safeId = `custom_${rawName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 42)}_${Date.now().toString(36).slice(-3)}`;
    const tpl: TemplateDef = {
      id: safeId,
      name: rawName.trim(),
      category: "Custom",
      description: `Saved from "${activeSeg.text.slice(0, 50)}"`,
      isCustom: true,
      layers: JSON.parse(JSON.stringify(activeSeg.layers)),
    };
    try {
      if (backendOnline) {
        const res = await api.saveCustomTemplate(tpl);
        addTemplate(res.template);
        setStatus(`Saved custom template to backend/templates/custom/${safeId}.json`);
      } else {
        addTemplate(tpl);
        setStatus(`Added custom template "${tpl.name}" locally`);
      }
    } catch (e: unknown) {
      setStatus(`Save template error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleUploadVideoToLayer = async (file: File, isBg: boolean) => {
    if (!activeSeg) return;
    setBusy(true);
    setStatus(isBg ? "Uploading background video..." : "Uploading video layer...");
    try {
      if (backendOnline) {
        const res = await api.uploadVideo(file);
        addVideoLayer(activeSeg.id, { url: res.url, name: res.name, duration: res.duration, isBackground: isBg });
      } else {
        addVideoLayer(activeSeg.id, { url: URL.createObjectURL(file), name: file.name.replace(/\.[^.]+$/, ""), isBackground: isBg });
      }
      setStatus(isBg ? "Background video added" : "Video layer added");
    } catch (e: unknown) {
      setStatus(`Video error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleFontUpload = async (file: File) => {
    const baseName = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
    try {
      let fontUrl = URL.createObjectURL(file);
      let family = baseName;
      if (backendOnline) {
        const res = await api.uploadFont(file, baseName);
        fontUrl = res.url;
        family = res.family;
      }
      const face = new FontFace(family, `url(${fontUrl})`);
      await face.load();
      document.fonts.add(face);
      addFont({ family, url: fontUrl, filename: file.name });
      setStatus(`Loaded font "${family}"`);
    } catch (e: unknown) {
      setStatus(`Font load failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const renderLayerRow = (l: Layer, isChild = false, rowIdx = 0, totalRows = 1) => {
    const selected = selectedLayerIds.includes(l.id);
    const isRenaming = renamingId === l.id;
    return (
      <React.Fragment key={l.id}>
        <div
          draggable={!isChild && !isRenaming}
          onDragStart={(e) => {
            setDragLayerId(l.id);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragOver={(e) => {
            if (!isChild && dragLayerId && dragLayerId !== l.id) {
              e.preventDefault();
              setDropTargetId(l.id);
            }
          }}
          onDragLeave={() => setDropTargetId((cur) => (cur === l.id ? null : cur))}
          onDrop={(e) => {
            e.preventDefault();
            if (!isChild && dragLayerId && dragLayerId !== l.id && activeSeg) {
              reorderLayersByDrag(activeSeg.id, dragLayerId, l.id);
            }
            setDragLayerId(null);
            setDropTargetId(null);
          }}
          onDragEnd={() => { setDragLayerId(null); setDropTargetId(null); }}
          className={`layer-row ${selected ? "selected" : ""} ${isChild ? "child" : ""} ${dropTargetId === l.id ? "drop-target" : ""}`}
          onClick={(e) => selectLayer(l.id, e.shiftKey || e.ctrlKey)}
        >
          {!isChild && <GripVertical size={11} color="#586175" style={{ flexShrink: 0, cursor: "grab" }} />}
          <button
            className="icon-btn"
            style={{ background: "none", border: "none", padding: 2 }}
            onClick={(e) => {
              e.stopPropagation();
              if (activeSeg) updateLayer(activeSeg.id, l.id, (x) => ({ ...x, visible: !x.visible }), true);
            }}
          >
            {l.visible ? <Eye size={13} /> : <EyeOff size={13} color="#768096" />}
          </button>
          {isRenaming ? (
            <input
              type="text"
              autoFocus
              value={renameDraft}
              style={{ flex: 1, padding: "2px 5px", fontSize: 11.5 }}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={() => {
                if (activeSeg && renameDraft.trim()) {
                  updateLayer(activeSeg.id, l.id, (x) => ({ ...x, name: renameDraft.trim() }), true);
                }
                setRenamingId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                if (e.key === "Escape") setRenamingId(null);
              }}
            />
          ) : (
            <span
              className="layer-name"
              title="Double-click to rename · Drag grip to reorder"
              onDoubleClick={(e) => {
                e.stopPropagation();
                setRenamingId(l.id);
                setRenameDraft(l.name);
              }}
            >
              {l.name}
            </span>
          )}
          <span className="layer-badge">{l.type}</span>
          {!isChild && (
            <>
              <button
                className="icon-btn"
                title="Move layer up (bring forward)"
                disabled={rowIdx <= 0}
                style={{ background: "none", border: "none", padding: 2 }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (activeSeg) reorderLayerZ(activeSeg.id, l.id, 1);
                }}
              >
                <ArrowUp size={11} />
              </button>
              <button
                className="icon-btn"
                title="Move layer down (send backward)"
                disabled={rowIdx >= totalRows - 1}
                style={{ background: "none", border: "none", padding: 2 }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (activeSeg) reorderLayerZ(activeSeg.id, l.id, -1);
                }}
              >
                <ArrowDown size={11} />
              </button>
              <button
                className="icon-btn"
                title="Duplicate layer"
                style={{ background: "none", border: "none", padding: 2 }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (activeSeg) duplicateLayer(activeSeg.id, l.id);
                }}
              >
                <Copy size={11} color="#8b94a8" />
              </button>
            </>
          )}
          {l.type === "compound" && (
            <button
              className="icon-btn"
              title={(expandedGroups[l.id] ?? true) ? "Collapse group" : "Expand group"}
              style={{ background: "none", border: "none", padding: 1 }}
              onClick={(e) => {
                e.stopPropagation();
                setExpandedGroups((prev) => ({ ...prev, [l.id]: !(prev[l.id] ?? true) }));
              }}
            >
              {(expandedGroups[l.id] ?? true) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
          )}
          <button
            className="icon-btn"
            style={{ background: "none", border: "none", padding: 2 }}
            onClick={(e) => {
              e.stopPropagation();
              if (activeSeg) updateLayer(activeSeg.id, l.id, (x) => ({ ...x, locked: !x.locked }), true);
            }}
          >
            {l.locked ? <Lock size={12} color="#f59e0b" /> : <Unlock size={12} color="#768096" />}
          </button>
        </div>
        {l.type === "compound" && (expandedGroups[l.id] ?? true) && l.children?.map((c) => renderLayerRow(c, true))}
      </React.Fragment>
    );
  };

  const textLayersInSeg = activeSeg
    ? activeSeg.layers.flatMap((l) => (l.type === "compound" ? l.children : [l])).filter((l) => l.type === "text")
    : [];

  return (
    <aside className="panel">
      <div className="tab-bar" style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)" }}>
        {(
          [
            ["generate", "Create", <Sparkles key="i" size={11} />],
            ["media", "Media", <FolderKanban key="i" size={11} />],
            ["templates", "Tpls", <Scissors key="i" size={11} />],
            ["layers", "Layers", <Layers key="i" size={11} />],
            ["style", "Style", <RefreshCw key="i" size={11} />],
          ] as Array<[LeftTab, string, React.ReactNode]>
        ).map(([k, lbl, icon]) => (
          <button
            key={k}
            className={`tab-btn ${tab === k ? "active" : ""}`}
            style={{ whiteSpace: "nowrap", padding: "8px 4px", fontSize: 11 }}
            onClick={() => setTab(k)}
          >
            {icon} {lbl}
          </button>
        ))}
      </div>

      <div className="panel-scroll">
        {tab === "generate" && (
          <>
            <div className="section">
              <div className="section-title">1. Audio or YouTube Transcript</div>
              <div className="field-row">
                <label style={{ display: "contents" }}>
                  <input
                    type="file"
                    accept=".mp3,.wav,.m4a,.aac,.ogg,.flac,.webm"
                    style={{ display: "none" }}
                    onChange={(e) => e.target.files?.[0] && handleAudioUpload(e.target.files[0])}
                  />
                  <button disabled={busy || !backendOnline} onClick={(e) => (e.currentTarget.previousSibling as HTMLInputElement).click()}>
                    <FileAudio size={13} /> Audio
                  </button>
                </label>
                <label style={{ display: "contents" }}>
                  <input
                    type="file"
                    accept=".txt,.srt,.vtt,.json"
                    style={{ display: "none" }}
                    onChange={(e) => e.target.files?.[0] && handleTranscriptFile(e.target.files[0])}
                  />
                  <button disabled={busy} onClick={(e) => (e.currentTarget.previousSibling as HTMLInputElement).click()}>
                    <Upload size={13} /> SRT/VTT/TXT
                  </button>
                </label>
              </div>
              {audioName && <div className="hint">Audio: {audioName} ({audioDur?.toFixed(1)}s)</div>}
              <textarea
                rows={5}
                value={transcript}
                onChange={(e) => {
                  setTranscript(e.target.value);
                  setCues([]);
                }}
                placeholder="Paste English script, SRT, VTT, or YouTube timestamped lines..."
              />
            </div>

            <div className="section">
              <div className="section-title">2. Named & Timed Images</div>
              <div className="field-row">
                <div className="field">
                  <span>Label / cue word</span>
                  <input type="text" placeholder="e.g. statue" value={imgName} onChange={(e) => setImgName(e.target.value)} />
                </div>
                <div className="field">
                  <span>Use at (sec)</span>
                  <input type="number" step="0.1" placeholder="auto" value={imgUseAt} onChange={(e) => setImgUseAt(e.target.value)} />
                </div>
              </div>
              <div className="field-row" style={{ alignItems: "center" }}>
                <label className="chk">
                  <input type="checkbox" checked={removeBg} onChange={(e) => setRemoveBg(e.target.checked)} />
                  Remove BG
                </label>
                <select value={cutoutModel} onChange={(e) => setCutoutModel(e.target.value)}>
                  <option value="silueta">silueta (fast, 43MB)</option>
                  <option value="u2netp">u2netp (tiny, 4MB)</option>
                  <option value="isnet-general-use">isnet (detailed)</option>
                </select>
              </div>
              <label style={{ display: "contents" }}>
                <input
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp,.svg,.bmp,.gif"
                  style={{ display: "none" }}
                  onChange={(e) => e.target.files?.[0] && handleImageUpload(e.target.files[0])}
                />
                <button disabled={busy} onClick={(e) => (e.currentTarget.previousSibling as HTMLInputElement).click()}>
                  <ImagePlus size={13} /> Upload Image
                </button>
              </label>
              {assets.map((a) => (
                <div className="asset-row" key={a.assetId}>
                  <img className="asset-thumb" src={a.useCutout && a.cutoutUrl ? a.cutoutUrl : a.url} alt={a.name} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 12, overflow: "hidden", textOverflow: "ellipsis" }}>{a.name}</div>
                    <div className="hint">{a.useAt !== null ? `at ${a.useAt}s` : "keyword match"} {a.cutoutUrl ? "• cutout" : ""}</div>
                    {a.cutoutUrl && (
                      <label className="chk" style={{ fontSize: 10 }}>
                        <input type="checkbox" checked={a.useCutout} onChange={(e) => updateAsset(a.assetId, { useCutout: e.target.checked })} />
                        Use cutout
                      </label>
                    )}
                  </div>
                  <button className="icon-btn" title="Drop into active segment" onClick={() => activeSeg && addImageLayerFromAsset(activeSeg.id, a)}>
                    <Plus size={13} />
                  </button>
                </div>
              ))}
            </div>

            <div className="section">
              <div className="section-title">3. Automation & Style Pack</div>
              <div className="field">
                <span>Style Pack (cohesive templates)</span>
                <select value={stylePack} onChange={(e) => setStylePack(e.target.value)}>
                  <option value="auto">Auto (best cohesive pack)</option>
                  <option value="all">All Packs (mixed)</option>
                  {stylePacks.map((pk) => (
                    <option key={pk.id} value={pk.id}>{pk.label} ({pk.count})</option>
                  ))}
                </select>
              </div>
              <div className="field-row">
                <label className="chk" style={{ flex: 1 }}>
                  <input type="checkbox" checked={includeCaptions} onChange={(e) => setIncludeCaptions(e.target.checked)} />
                  Auto-Captions
                </label>
                <select value={captionStyle} disabled={!includeCaptions} onChange={(e) => setCaptionStyle(e.target.value as CaptionStyleKind)}>
                  {CAPTION_STYLE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>{opt.label}</option>
                  ))}
                </select>
              </div>
              <div className="field-row">
                <label className="chk">
                  <input type="checkbox" checked={autoSfx} onChange={(e) => setAutoSfx(e.target.checked)} />
                  Auto-SFX
                </label>
                <label className="chk">
                  <input type="checkbox" checked={duckMusic} onChange={(e) => setDuckMusic(e.target.checked)} />
                  Duck Music
                </label>
              </div>
              <div className="field">
                <span>Background Music (optional)</span>
                <select value={musicUrl} onChange={(e) => setMusicUrl(e.target.value)}>
                  <option value="">None</option>
                  {libAudio.map((a) => (
                    <option key={a.url} value={a.url}>{a.name} ({a.folder || "audio"})</option>
                  ))}
                </select>
              </div>
              <div className="field-row">
                <button disabled={busy || !backendOnline} onClick={handleRoughCut} title="Auto-trim silence & filler words on voiceover">
                  <Scissors size={12} /> Rough-Cut
                </button>
                <button disabled={busy || !backendOnline} onClick={handleBeatSync} title="Snap scene cuts to audio beats">
                  <RefreshCw size={12} /> Beat-Sync
                </button>
              </div>
              <button disabled={busy || !backendOnline} onClick={handleBuildShotList}>
                <Search size={12} /> Script → Asset Checklist
              </button>
              {shotList && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 160, overflowY: "auto" }}>
                  {shotList.map((it) => (
                    <div key={it.index} className="asset-row" style={{ padding: "4px 6px", fontSize: 10.5 }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 600, color: it.status === "ready" ? "#68f5a4" : "#fcd34d" }}>
                          #{it.index + 1} [{it.role}] {it.status === "ready" ? "✓" : `needs ${it.suggestedAssetType}`}
                        </div>
                        <div className="hint" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {it.text}
                        </div>
                      </div>
                      {it.status === "missing" && (
                        <button
                          style={{ padding: "2px 6px", fontSize: 9.5 }}
                          onClick={() => {
                            setStockQuery(it.searchQuery);
                            setTab("media");
                            handleStockSearch(it.searchQuery);
                          }}
                        >
                          Find
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <label className="chk">
                <input type="checkbox" checked={useGemini} onChange={(e) => setUseGemini(e.target.checked)} />
                Use Gemini API to pick templates & arrows
              </label>
              {useGemini && !geminiConfigured && (
                <input
                  type="password"
                  placeholder="Paste GEMINI_API_KEY (or set in backend/.env)"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                />
              )}
              <button className="primary" disabled={busy} onClick={handleGenerate} style={{ justifyContent: "center" }}>
                <Sparkles size={14} /> Generate Video Draft
              </button>
            </div>
          </>
        )}

        {tab === "media" && (() => {
          const q = mediaSearch.trim().toLowerCase();
          const dynamicFolders = Array.from(new Set([...libImages.map((i) => i.folder), ...libVideos.map((v) => v.folder)]));
          const showImgs = mediaFilter !== "videos"
            ? libImages.filter((i) =>
              (mediaFilter === "all" || i.folder === mediaFilter) &&
              (!q || i.name.toLowerCase().includes(q) || i.folder.toLowerCase().includes(q) || (i.tags || []).some((tg) => tg.toLowerCase().includes(q)))
            )
            : [];
          const showVids = mediaFilter === "all" || mediaFilter === "videos" || dynamicFolders.includes(mediaFilter)
            ? libVideos.filter((v) =>
              (mediaFilter === "all" || mediaFilter === "videos" || v.folder === mediaFilter) &&
              (!q || v.name.toLowerCase().includes(q) || v.folder.toLowerCase().includes(q) || (v.tags || []).some((tg) => tg.toLowerCase().includes(q)))
            )
            : [];
          return (
            <div className="section">
              <div className="section-title">
                <span>Media Bin ({showImgs.length + showVids.length})</span>
                <div style={{ display: "flex", gap: 3 }}>
                  <button
                    className="icon-btn"
                    title="Batch remove background on up to 8 visible images"
                    disabled={busy || !backendOnline}
                    onClick={async () => {
                      const targets = showImgs.filter((i) => i.folder !== "cutouts" && !i.cutoutUrl).slice(0, 8).map((i) => i.url);
                      if (!targets.length) {
                        setStatus("No un-cutout images in view.");
                        return;
                      }
                      setBusy(true);
                      setStatus(`Batch cutting out ${targets.length} images...`);
                      try {
                        await api.batchCutout(targets, cutoutModel);
                        await refreshMediaBin();
                        setStatus(`Batch cutout finished (${targets.length} images)`);
                      } catch (e: unknown) {
                        setStatus(String(e));
                      } finally {
                        setBusy(false);
                      }
                    }}
                    style={{ fontSize: 9, padding: "1px 4px" }}
                  >
                    BG×
                  </button>
                  <button className="icon-btn" title="Refresh folders (includes MemeLab saves!)" onClick={refreshMediaBin}><RefreshCw size={11} /></button>
                </div>
              </div>
              {/* Stock & Workspace Keyword Search */}
              <div style={{ display: "flex", gap: 4 }}>
                <input
                  type="text"
                  placeholder="Find B-roll / photos (local + Pexels/Pixabay)..."
                  value={stockQuery}
                  onChange={(e) => setStockQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleStockSearch()}
                />
                <button disabled={busy || !backendOnline} onClick={() => handleStockSearch()} style={{ padding: "4px 8px" }}>
                  <Search size={12} />
                </button>
              </div>
              {stockResults && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 150, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 6, padding: 5 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10 }}>
                    <span className="hint">
                      Search results ({stockResults.length})
                      {stockProviders && !stockProviders.pexels && !stockProviders.pixabay ? " · add PEXELS_API_KEY/PIXABAY_API_KEY in .env for stock" : ""}
                    </span>
                    <button className="icon-btn" onClick={() => setStockResults(null)}>✕</button>
                  </div>
                  {stockResults.map((sr, i) => (
                    <div key={`${sr.source}-${i}`} className="asset-row" style={{ padding: 4, fontSize: 10 }}>
                      {sr.thumb && <img src={sr.thumb} alt="" style={{ width: 32, height: 24, objectFit: "cover", borderRadius: 3 }} />}
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sr.title}</div>
                        <div className="hint">{sr.source} · {sr.kind}</div>
                      </div>
                      <button
                        style={{ padding: "2px 6px", fontSize: 9.5 }}
                        onClick={async () => {
                          if (sr.source === "local") {
                            if (sr.kind === "video" && activeSeg) addVideoLayer(activeSeg.id, { url: sr.url, name: sr.title, duration: sr.duration || undefined });
                            else if (activeSeg) addImageLayerFromAsset(activeSeg.id, { assetId: `loc_${i}`, name: sr.title, url: sr.url, cutoutUrl: sr.cutoutUrl || null, useAt: null, endAt: null, useCutout: Boolean(sr.cutoutUrl) });
                          } else {
                            setBusy(true);
                            try {
                              const dl = await api.fetchStockAsset({ url: sr.url, kind: sr.kind, title: sr.title, source: sr.source, removeBg: false });
                              if (sr.kind === "video") {
                                setVideoCues((prev) => [...prev, { assetId: `stk_${Date.now()}`, name: dl.title, url: dl.url, useAt: null, endAt: null, asBackground: true }]);
                              }
                              refreshMediaBin();
                              setStatus(`Saved "${dl.filename}" to ${dl.folder}`);
                            } catch (e: unknown) {
                              setStatus(String(e));
                            } finally {
                              setBusy(false);
                            }
                          }
                        }}
                      >
                        {sr.source === "local" ? "Use" : "Save"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {/* Built-in Royalty-Free SFX Pack */}
              {sfxList.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 3, alignItems: "center" }}>
                  <span className="hint" style={{ fontSize: 9.5, marginRight: 2 }}>SFX:</span>
                  {sfxList.map((s) => (
                    <button
                      key={s.id}
                      style={{ padding: "2px 6px", fontSize: 9.5 }}
                      title={`${s.name} (${s.bestFor}) — add at playhead`}
                      onClick={() => {
                        const t = useProjectStore.getState().currentTime;
                        addAudioClip({
                          name: `SFX: ${s.name}`,
                          url: s.url,
                          role: "sfx",
                          start: t,
                          end: t + s.duration,
                          sourceStart: 0,
                          sourceEnd: s.duration,
                          sourceDuration: s.duration,
                          volume: 0.4,
                          muted: false,
                          fadeIn: 0,
                          fadeOut: 0.04,
                        });
                        setStatus(`Added ${s.name} at ${t.toFixed(1)}s`);
                      }}
                    >
                      + {s.id}
                    </button>
                  ))}
                </div>
              )}
              <div style={{ position: "relative" }}>
                <Search size={12} style={{ position: "absolute", left: 8, top: 8, color: "var(--text-2)" }} />
                <input
                  type="text"
                  placeholder="Filter images, cutouts, MemeLab folders..."
                  value={mediaSearch}
                  onChange={(e) => setMediaSearch(e.target.value)}
                  style={{ paddingLeft: 26 }}
                />
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {(["all", "cutouts", "videos", ...dynamicFolders.filter((f) => f !== "cutouts" && f !== "videos").slice(0, 6)] as string[]).map((k) => (
                  <button
                    key={k}
                    className={mediaFilter === k ? "active" : ""}
                    style={{ padding: "2px 6px", fontSize: 10 }}
                    onClick={() => setMediaFilter(k)}
                  >
                    {k}
                  </button>
                ))}
              </div>
              <p className="hint" style={{ fontSize: 10 }}>Click or drag any card directly onto the stage or timeline.</p>
              <div className="media-grid">
                {showVids.map((v) => (
                  <div
                    key={v.url}
                    className="media-card"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(
                        "application/x-motion-media",
                        JSON.stringify({ kind: "video", url: v.url, name: v.name, duration: v.duration })
                      );
                    }}
                    onClick={() => activeSeg && addVideoLayer(activeSeg.id, { url: v.url, name: v.name, duration: v.duration, isBackground: false })}
                    title={`${v.name} (${v.duration.toFixed(1)}s) — click or drag onto stage`}
                  >
                    <video src={v.url} preload="metadata" muted className="media-card-thumb" />
                    <span className="media-badge video">VIDEO {v.duration > 0 ? `${Math.round(v.duration)}s` : ""}</span>
                    <div style={{ padding: "4px 5px", fontSize: 10, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {v.name}
                    </div>
                  </div>
                ))}
                {showImgs.map((i) => {
                  const isCut = i.folder === "cutouts";
                  return (
                    <div
                      key={`${i.folder}-${i.url}`}
                      className="media-card"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData(
                          "application/x-motion-media",
                          JSON.stringify({ kind: "image", url: i.url, name: i.name, isCutout: isCut })
                        );
                      }}
                      onClick={() =>
                        activeSeg &&
                        addImageLayerFromAsset(activeSeg.id, {
                          assetId: `bin_${i.name}`,
                          name: i.name,
                          url: i.url,
                          cutoutUrl: isCut ? i.url : i.cutoutUrl,
                          useAt: null,
                          endAt: null,
                          useCutout: Boolean(isCut || i.cutoutUrl),
                        })
                      }
                      title={`${i.name} — click or drag onto stage`}
                    >
                      <img src={i.url} loading="lazy" alt={i.name} className={`media-card-thumb ${isCut ? "cutout" : ""}`} />
                      {isCut && <span className="media-badge">CUTOUT</span>}
                      <div style={{ padding: "3px 5px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 3 }}>
                        <span style={{ fontSize: 10, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{i.name}</span>
                        {!isCut && backendOnline && (
                          <button
                            className="icon-btn"
                            title="Remove background (cutout)"
                            style={{ padding: "1px 3px", fontSize: 9 }}
                            onClick={async (e) => {
                              e.stopPropagation();
                              try {
                                setStatus(`Removing BG on ${i.name}...`);
                                await api.removeBgLibrary(i.url, "u2net_human_seg");
                                refreshMediaBin();
                                setStatus(`Cutout created for ${i.name}`);
                              } catch (err: unknown) {
                                setStatus(String(err));
                              }
                            }}
                          >
                            BG
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {showImgs.length === 0 && showVids.length === 0 && (
                <div className="hint">{backendOnline ? "No matching media files found." : "Start backend to browse media library folders."}</div>
              )}
            </div>
          );
        })()}

        {tab === "templates" && (
          <>
            <div className="section">
              <div className="section-title">
                <span>Custom Templates Folder</span>
                <span className="hint" style={{ fontSize: 10 }}>backend/templates/custom/</span>
              </div>
              <p className="hint">Save any edited segment right into the custom templates folder, or drop template JSONs inside <code>backend/templates/custom/</code>.</p>
              <button className="primary" disabled={!activeSeg} style={{ justifyContent: "center" }} onClick={handleSaveCustomTemplate}>
                <Save size={13} /> Save Active as Custom Template
              </button>
              <label style={{ display: "contents" }}>
                <input
                  type="file"
                  accept=".json"
                  style={{ display: "none" }}
                  onChange={(e) => e.target.files?.[0] && handleTemplateImport(e.target.files[0])}
                />
                <button onClick={(e) => (e.currentTarget.previousSibling as HTMLInputElement).click()}>
                  <Upload size={13} /> Import Template .json
                </button>
              </label>
            </div>

            <div className="section">
              <div className="section-title">Optional Template Image</div>
              <p className="hint">Images are optional on every template. Click <strong>Add Image</strong> on any template card to upload, remove BG, and resize right on the stage.</p>
              <div className="field-row" style={{ alignItems: "center" }}>
                <label className="chk">
                  <input type="checkbox" checked={removeBg} onChange={(e) => setRemoveBg(e.target.checked)} />
                  Remove BG
                </label>
                <select value={cutoutModel} onChange={(e) => setCutoutModel(e.target.value)}>
                  <option value="silueta">silueta (fast, 43MB)</option>
                  <option value="u2netp">u2netp (tiny, 4MB)</option>
                  <option value="isnet-general-use">isnet (detailed)</option>
                </select>
              </div>
              <input
                ref={tplImgInputRef}
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.svg,.bmp,.gif"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) handleTemplateImageUpload(f);
                }}
              />
            </div>

            <div className="section">
              <div className="section-title">
                <span>Library ({templates.length})</span>
              </div>
              <div style={{ position: "relative" }}>
                <Search size={12} style={{ position: "absolute", left: 8, top: 8, color: "var(--text-2)" }} />
                <input
                  type="text"
                  placeholder={`Search ${templates.length} templates...`}
                  value={tplSearch}
                  onChange={(e) => setTplSearch(e.target.value)}
                  style={{ paddingLeft: 26 }}
                />
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
                {(["all", "premium", "news report", "custom", "builtin", ...templateCategories] as string[]).map((k) => (
                  <button
                    key={k}
                    className={tplFilter === k ? "active" : ""}
                    style={{ padding: "2px 6px", fontSize: 9.5, textTransform: "capitalize" }}
                    onClick={() => setTplFilter(k)}
                  >
                    {k}
                  </button>
                ))}
              </div>
              {templates
                .filter((t) => {
                  if (tplFilter === "premium" && !t.isPremium) return false;
                  if (tplFilter === "news report" && t.collection !== "News Report" && !t.newsReportConfig) return false;
                  if (tplFilter === "custom" && !t.isCustom) return false;
                  if (tplFilter === "builtin" && (t.isCustom || t.isPremium)) return false;
                  if (!["all", "premium", "news report", "custom", "builtin"].includes(tplFilter) && t.category !== tplFilter) return false;
                  const q = tplSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    t.name.toLowerCase().includes(q) ||
                    (t.description || "").toLowerCase().includes(q) ||
                    (t.category || "").toLowerCase().includes(q) ||
                    (t.collection || "").toLowerCase().includes(q) ||
                    t.id.toLowerCase().includes(q)
                  );
                })
                .map((t) => {
                  const isCurrent = activeSeg?.templateId === t.id;
                  const hasImageSlot = t.layers.some((l) => l.type === "image");
                  const filledImgLayer = isCurrent
                    ? activeSeg?.layers.find((l) => l.type === "image" && l.visible && l.image?.url)
                    : null;
                  return (
                    <div
                      className={`tpl-card ${isCurrent ? "current" : ""}`}
                      key={t.id}
                      onMouseEnter={() => setHoveredTplId(t.id)}
                      onMouseLeave={() => setHoveredTplId((cur) => (cur === t.id ? null : cur))}
                      style={t.isPremium ? { borderColor: isCurrent ? "var(--accent)" : "rgba(225,29,46,0.55)", background: "linear-gradient(180deg, rgba(225,29,46,0.08), var(--bg-0))" } : undefined}
                    >
                      <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                        <TemplateThumbnail template={t} palette={project.palette} active={isCurrent} hovered={hoveredTplId === t.id} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="tpl-name" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.name}</span>
                            {t.isPremium && (
                              <span style={{ fontSize: 8.5, padding: "1px 4px", borderRadius: 3, background: t.collection === "News Report" ? "rgba(214,40,40,0.22)" : "rgba(225,29,46,0.22)", border: "1px solid #e11d2e", color: "#fda4af", fontWeight: 800, flexShrink: 0 }}>
                                {t.collection === "News Report" ? "NEWS" : "★ PRO"}
                              </span>
                            )}
                            {t.isCustom && !t.isPremium && (
                              <span style={{ fontSize: 8.5, padding: "1px 4px", borderRadius: 3, background: "#2a2815", border: "1px solid var(--accent)", color: "var(--accent)", flexShrink: 0 }}>
                                CUSTOM
                              </span>
                            )}
                          </div>
                          {t.description && (
                            <div className="tpl-desc" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                              {t.description}
                            </div>
                          )}
                        </div>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, marginTop: 3 }}>
                        <span className="hint" style={{ fontSize: 9.5 }}>
                          {t.pack ? `${t.pack} • ` : t.category ? `${t.category} • ` : ""}
                          {t.role ? `${t.role} • ` : ""}
                          {t.requiredSlots
                            ? `${t.requiredSlots.textCount}T${t.requiredSlots.imageCount ? ` · ${t.requiredSlots.imageCount}I${t.requiredSlots.needsCutout ? " cut" : ""}` : ""}${t.requiredSlots.supportsVideo ? " · vid" : ""}`
                            : `${t.layers.length}L${hasImageSlot ? " • img" : ""}`}
                        </span>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                          {t.isCustom && (
                            <button
                              className="icon-btn danger"
                              title="Delete custom template"
                              onClick={async () => {
                                try {
                                  if (backendOnline) await api.deleteCustomTemplate(t.id);
                                  removeTemplate(t.id);
                                  setStatus(`Deleted custom template "${t.name}"`);
                                } catch (e: unknown) {
                                  setStatus(String(e));
                                }
                              }}
                            >
                              <Trash2 size={11} />
                            </button>
                          )}
                          {t.reference?.videoUrl && (
                            <button
                              title={`Watch reference video (${t.reference.start.toFixed(1)}s–${t.reference.end.toFixed(1)}s)`}
                              onClick={() => setRefPreviewTpl(t)}
                            >
                              <Play size={11} /> Ref
                            </button>
                          )}
                          <button
                            disabled={busy || !activeSeg}
                            title={hasImageSlot ? "Optional: upload image into this template slot" : "Optional: add an image onto this template"}
                            onClick={() => {
                              pendingTplIdRef.current = t.id;
                              tplImgInputRef.current?.click();
                            }}
                          >
                            <ImagePlus size={12} /> {filledImgLayer ? "Replace" : "Add Image"}
                          </button>
                          {filledImgLayer && activeSeg && (
                            <button
                              className="icon-btn danger"
                              title="Remove optional image"
                              onClick={() => clearSegmentImage(activeSeg.id, filledImgLayer.id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                          <button
                            className={isCurrent ? "active" : ""}
                            onClick={() => activeSeg && swapSegmentTemplate(activeSeg.id, t.id)}
                          >
                            {isCurrent ? "Active" : "Apply"}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          </>
        )}

        {tab === "layers" && (
          <>
            <div className="section">
              <div className="section-title">Add Elements</div>
              <input
                ref={vidInputRef}
                type="file"
                accept=".mp4,.webm,.mov,.m4v,.mkv"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) handleUploadVideoToLayer(f, vidIsBgRef.current);
                }}
              />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                <button onClick={() => activeSeg && addTextLayer(activeSeg.id)}><Type size={12} /> Text</button>
                <button onClick={() => activeSeg && addShapeLayer(activeSeg.id, "rect")}><Square size={12} /> Rect</button>
                <button onClick={() => activeSeg && addShapeLayer(activeSeg.id, "circle")}><Circle size={12} /> Circle</button>
                <button onClick={() => activeSeg && addShapeLayer(activeSeg.id, "triangle")}><Triangle size={12} /> Tri</button>
                <button onClick={() => activeSeg && addShapeLayer(activeSeg.id, "zigzag")}>Zigzag</button>
                <button onClick={() => activeSeg && addShapeLayer(activeSeg.id, "line")}>Line</button>
                <button disabled={busy || !activeSeg} onClick={() => { vidIsBgRef.current = false; vidInputRef.current?.click(); }}>
                  <Film size={12} /> Video
                </button>
                <button disabled={busy || !activeSeg} onClick={() => { vidIsBgRef.current = true; vidInputRef.current?.click(); }}>
                  <Film size={12} /> BG Video
                </button>
              </div>
              {textLayersInSeg.length >= 2 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 5, marginTop: 4 }}>
                  <span className="hint">Connect Text → Text Arrow:</span>
                  <div className="field-row">
                    <select value={arrowFrom || textLayersInSeg[0].id} onChange={(e) => setArrowFrom(e.target.value)}>
                      {textLayersInSeg.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                    <select value={arrowTo || textLayersInSeg[1].id} onChange={(e) => setArrowTo(e.target.value)}>
                      {textLayersInSeg.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </div>
                  <button
                    onClick={() =>
                      activeSeg &&
                      addArrowLayer(
                        activeSeg.id,
                        arrowFrom || textLayersInSeg[0].id,
                        arrowTo || textLayersInSeg[1].id
                      )
                    }
                  >
                    <ArrowRight size={13} /> Link Arrow
                  </button>
                </div>
              )}
            </div>

            <div className="section">
              {/* Universal Compound / Ungroup bar + Expandable Group Dropdowns for ALL Premium Templates */}
              {activeSeg && (activeSeg.posterConfig || activeSeg.newsConfig || activeSeg.cinemaConfig || activeSeg.scarletConfig || activeSeg.prismConfig || activeSeg.newsReportConfig || activeSeg.monoKitConfig) && (
                <>
                  <div className="field-row">
                    <button
                      disabled={selectedPremiumIds.length < 2}
                      onClick={() => groupSelectedPremiumLayers(activeSeg.id)}
                      title="Hold Ctrl/Shift and click 2+ layers below to group them"
                    >
                      Compound ({selectedPremiumIds.length})
                    </button>
                    <button
                      disabled={
                        selectedPremiumIds.length !== 1 ||
                        !(activeSeg.groups || []).some((g) => g.id === selectedPremiumIds[0])
                      }
                      onClick={() => ungroupPremiumGroup(activeSeg.id, selectedPremiumIds[0])}
                      title="Ungroup selected group"
                    >
                      Ungroup
                    </button>
                  </div>
                  {(activeSeg.groups || []).length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      {(activeSeg.groups || []).map((grp) => {
                        const isOpen = expandedGroups[grp.id] ?? true;
                        const isSelGrp = selectedPremiumIds.includes(grp.id);
                        return (
                          <div key={grp.id} style={{ border: `1px solid ${isSelGrp ? "var(--accent)" : "var(--border)"}`, borderRadius: 5, padding: 3 }}>
                            <div
                              className={`layer-row ${isSelGrp ? "selected" : ""}`}
                              style={{ padding: "3px 5px" }}
                              onClick={(e) => togglePremiumLayerSelect(grp.id, e.ctrlKey || e.metaKey || e.shiftKey)}
                            >
                              <button
                                className="icon-btn"
                                style={{ background: "none", border: "none", padding: 1 }}
                                title={isOpen ? "Collapse group" : "Expand group"}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedGroups((prev) => ({ ...prev, [grp.id]: !isOpen }));
                                }}
                              >
                                {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                              </button>
                              {renamingGroupId === grp.id ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={renameGroupDraft}
                                  style={{ flex: 1, fontSize: 11, padding: "1px 4px" }}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => setRenameGroupDraft(e.target.value)}
                                  onBlur={() => {
                                    if (renameGroupDraft.trim()) renamePremiumGroup(activeSeg.id, grp.id, renameGroupDraft.trim());
                                    setRenamingGroupId(null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                                    if (e.key === "Escape") setRenamingGroupId(null);
                                  }}
                                />
                              ) : (
                                <span
                                  className="layer-name"
                                  title="Double-click to rename group"
                                  onDoubleClick={(e) => {
                                    e.stopPropagation();
                                    setRenamingGroupId(grp.id);
                                    setRenameGroupDraft(grp.name);
                                  }}
                                >
                                  {grp.name} ({grp.memberIds.length})
                                </span>
                              )}
                              <span className="layer-badge">group</span>
                            </div>
                            {isOpen && (
                              <div style={{ paddingLeft: 18, display: "flex", flexDirection: "column", gap: 2, marginTop: 2 }}>
                                {grp.memberIds.map((mid) => (
                                  <div
                                    key={mid}
                                    className={`layer-row child ${selectedPremiumIds.includes(mid) ? "selected" : ""}`}
                                    style={{ fontSize: 10.5, padding: "2px 6px", cursor: "pointer" }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      togglePremiumLayerSelect(mid, e.ctrlKey || e.metaKey || e.shiftKey);
                                      if (activeSeg.monoKitConfig) selectMonoKitEl(mid);
                                    }}
                                  >
                                    <span className="layer-name">{mid}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
              {activeSeg?.posterConfig ? (() => {
                const pCfg = activeSeg.posterConfig!;
                const vis = pCfg.visibility || {};
                const posterLayers: Array<{ key: PosterElementKey; label: string; badge: string; selectable: boolean }> = [
                  { key: "header", label: "Header Strip", badge: "text", selectable: false },
                  { key: "icon", label: `Emblem Icon (${pCfg.text.iconStyle})`, badge: "icon", selectable: true },
                  { key: "quote", label: "Quote Block", badge: "text", selectable: true },
                  { key: "subheading", label: `Subheading`, badge: "text", selectable: false },
                  { key: "heading", label: `Heading · ${pCfg.text.heading || "Title"}`, badge: "text", selectable: true },
                  { key: "captions", label: "Rectangle Captions", badge: "text", selectable: false },
                  { key: "rectRightBottom", label: "Right-Bottom Frame", badge: "image", selectable: true },
                  { key: "rectRightTop", label: "Right-Top Frame", badge: "image", selectable: true },
                  { key: "rectLeft", label: "Left Frame", badge: "image", selectable: true },
                  { key: "main", label: "Main Portrait (B&W)", badge: "image", selectable: true },
                  { key: "bg", label: "Film Background & FX", badge: "bg", selectable: false },
                ];
                return (
                  <>
                    <div className="section-title">
                      <span>Poster Layers ({posterLayers.length})</span>
                      <span className="hint" style={{ fontSize: 10 }}>Click to select & resize</span>
                    </div>
                    <div className="hint">Toggle 👁 to show/hide any layer. Select a layer to drag or resize directly on the stage, or adjust everything in the right panel.</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      {posterLayers.map((pl) => {
                        const isVisible = vis[pl.key] !== false;
                        const isSel = selectedPosterEl === pl.key || selectedPremiumIds.includes(pl.key);
                        return (
                          <div
                            key={pl.key}
                            className={`layer-row ${isSel ? "selected" : ""}`}
                            onClick={(e) => {
                              togglePremiumLayerSelect(pl.key, e.ctrlKey || e.metaKey || e.shiftKey);
                              if (pl.selectable) selectPosterEl(pl.key);
                            }}
                            style={{ cursor: "pointer", opacity: isVisible ? 1 : 0.52 }}
                          >
                            <button
                              className="icon-btn"
                              title={isVisible ? "Hide layer" : "Show layer"}
                              style={{ background: "none", border: "none", padding: 2 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                updatePosterConfig(activeSeg.id, (c) => {
                                  c.visibility = { ...(c.visibility || {}), [pl.key]: !isVisible };
                                  return c;
                                }, true);
                              }}
                            >
                              {isVisible ? <Eye size={13} /> : <EyeOff size={13} color="#768096" />}
                            </button>
                            <span className="layer-name">{pl.label}</span>
                            <span className="layer-badge">{pl.badge}</span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                );
              })() : activeSeg?.newsConfig ? (() => {
                const nCfg = activeSeg.newsConfig!;
                const vis = nCfg.visibility || {};
                const newsLayers: Array<{ key: NewsElementKey; label: string; badge: string; selectable: boolean }> = [
                  { key: "subheading", label: "Subheading", badge: "text", selectable: true },
                  { key: "heading", label: `Heading · ${nCfg.text.heading.slice(0, 20)}`, badge: "bars", selectable: true },
                  { key: "main", label: "Main Sticker Portrait (B&W)", badge: "image", selectable: true },
                  { key: "secondary", label: "Secondary Tinted Cutout", badge: "image", selectable: true },
                  { key: "blurryText", label: "Blurry Cards & News Text", badge: "fx", selectable: false },
                  { key: "bg", label: "Paper, Halftone & Splatter", badge: "bg", selectable: false },
                ];
                return (
                  <>
                    <div className="section-title">
                      <span>News Layers ({newsLayers.length})</span>
                      <span className="hint" style={{ fontSize: 10 }}>Click to select & resize</span>
                    </div>
                    <div className="hint">Toggle 👁 to show/hide any layer in both live preview and MP4 export.</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      {newsLayers.map((nl) => {
                        const isVisible = vis[nl.key] !== false;
                        const isSel = selectedNewsEl === nl.key;
                        return (
                          <div
                            key={nl.key}
                            className={`layer-row ${selectedNewsEl === nl.key || selectedPremiumIds.includes(nl.key) ? "selected" : ""}`}
                            onClick={(e) => {
                              togglePremiumLayerSelect(nl.key, e.ctrlKey || e.metaKey || e.shiftKey);
                              if (nl.selectable) selectNewsEl(nl.key);
                            }}
                            style={{ cursor: nl.selectable ? "pointer" : "default", opacity: isVisible ? 1 : 0.52 }}
                          >
                            <button
                              className="icon-btn"
                              title={isVisible ? "Hide layer" : "Show layer"}
                              style={{ background: "none", border: "none", padding: 2 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                updateNewsConfig(activeSeg.id, (c) => {
                                  c.visibility = { ...(c.visibility || {}), [nl.key]: !isVisible };
                                  return c;
                                }, true);
                              }}
                            >
                              {isVisible ? <Eye size={13} /> : <EyeOff size={13} color="#768096" />}
                            </button>
                            <span className="layer-name">{nl.label}</span>
                            <span className="layer-badge">{nl.badge}</span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                );
              })() : activeSeg?.cinemaConfig ? (() => {
                const cCfg = activeSeg.cinemaConfig!;
                const vis = cCfg.visibility || {};
                const cinemaLayers: Array<{ key: CinemaElementKey; label: string; badge: string; selectable: boolean }> = [
                  { key: "filmFx", label: "Film Grain, Dust & Vignette", badge: "fx", selectable: false },
                  { key: "subjectB", label: "Subject B (Front / Right)", badge: "image", selectable: true },
                  { key: "subjectA", label: "Subject A (Rear / Left)", badge: "image", selectable: true },
                  { key: "title", label: `Title · ${cCfg.text.heading.replace(/\n/g, " ").slice(0, 18)}`, badge: "text", selectable: true },
                  { key: "banner", label: "Weathered Accent Banner", badge: "banner", selectable: true },
                  { key: "bg", label: "Hazy BG & Bottom Vignette", badge: "bg", selectable: false },
                ];
                return (
                  <>
                    <div className="section-title">
                      <span>Cinema Layers ({cinemaLayers.length})</span>
                      <span className="hint" style={{ fontSize: 10 }}>Click to select & resize</span>
                    </div>
                    <div className="hint">Toggle 👁 to show/hide any layer. Select any portrait, banner, or title to drag or resize directly on the stage.</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      {cinemaLayers.map((cl) => {
                        const isVisible = vis[cl.key] !== false;
                        const isSel = selectedCinemaEl === cl.key;
                        return (
                          <div
                            key={cl.key}
                            className={`layer-row ${selectedCinemaEl === cl.key || selectedPremiumIds.includes(cl.key) ? "selected" : ""}`}
                            onClick={(e) => {
                              togglePremiumLayerSelect(cl.key, e.ctrlKey || e.metaKey || e.shiftKey);
                              if (cl.selectable) selectCinemaEl(cl.key);
                            }}
                            style={{ cursor: cl.selectable ? "pointer" : "default", opacity: isVisible ? 1 : 0.52 }}
                          >
                            <button
                              className="icon-btn"
                              title={isVisible ? "Hide layer" : "Show layer"}
                              style={{ background: "none", border: "none", padding: 2 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                updateCinemaConfig(activeSeg.id, (c) => {
                                  c.visibility = { ...(c.visibility || {}), [cl.key]: !isVisible };
                                  return c;
                                }, true);
                              }}
                            >
                              {isVisible ? <Eye size={13} /> : <EyeOff size={13} color="#768096" />}
                            </button>
                            <span className="layer-name">{cl.label}</span>
                            <span className="layer-badge">{cl.badge}</span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                );
              })() : activeSeg?.scarletConfig ? (() => {
                const sCfg = activeSeg.scarletConfig!;
                const vis = sCfg.visibility || {};
                const scarletLayers: Array<{ key: ScarletElementKey; label: string; badge: string; selectable: boolean }> = [
                  { key: "mask", label: `Letterbox Mask (${sCfg.mask.heightPct}% × 2)`, badge: "mask", selectable: false },
                  { key: "subHeading", label: `Sub Heading · ${sCfg.subHeading.text.slice(0, 16)}`, badge: "text", selectable: true },
                  ...(sCfg.mainHeading.behindSubject
                    ? [
                      { key: "image" as ScarletElementKey, label: "Cutout Portrait (Front)", badge: "image", selectable: true },
                      { key: "mainHeading" as ScarletElementKey, label: `Main Heading · ${sCfg.mainHeading.text.slice(0, 14)}`, badge: "text", selectable: true },
                    ]
                    : [
                      { key: "mainHeading" as ScarletElementKey, label: `Main Heading · ${sCfg.mainHeading.text.slice(0, 14)}`, badge: "text", selectable: true },
                      { key: "image" as ScarletElementKey, label: "Cutout Portrait (Behind)", badge: "image", selectable: true },
                    ]),
                  { key: "bg", label: "Gradient Glow, Lines & Grain", badge: "bg", selectable: false },
                ];
                return (
                  <>
                    <div className="section-title">
                      <span>Scarlet Layers ({scarletLayers.length})</span>
                      <span className="hint" style={{ fontSize: 10 }}>Click to select & resize</span>
                    </div>
                    <div className="hint">Toggle 👁 to show/hide any layer. Select the cutout or either heading to drag or resize directly on the stage.</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      {scarletLayers.map((sl) => {
                        const isVisible = sl.key === "mask" ? sCfg.mask.on && vis.mask !== false : vis[sl.key] !== false;
                        const isSel = selectedScarletEl === sl.key;
                        return (
                          <div
                            key={sl.key}
                            className={`layer-row ${selectedScarletEl === sl.key || selectedPremiumIds.includes(sl.key) ? "selected" : ""}`}
                            onClick={(e) => {
                              togglePremiumLayerSelect(sl.key, e.ctrlKey || e.metaKey || e.shiftKey);
                              if (sl.selectable) selectScarletEl(sl.key);
                            }}
                            style={{ cursor: sl.selectable ? "pointer" : "default", opacity: isVisible ? 1 : 0.52 }}
                          >
                            <button
                              className="icon-btn"
                              title={isVisible ? "Hide layer" : "Show layer"}
                              style={{ background: "none", border: "none", padding: 2 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                updateScarletConfig(activeSeg.id, (c) => {
                                  if (sl.key === "mask") {
                                    c.mask.on = !c.mask.on;
                                  } else {
                                    c.visibility = { ...(c.visibility || {}), [sl.key]: !isVisible };
                                  }
                                  return c;
                                }, true);
                              }}
                            >
                              {isVisible ? <Eye size={13} /> : <EyeOff size={13} color="#768096" />}
                            </button>
                            <span className="layer-name">{sl.label}</span>
                            <span className="layer-badge">{sl.badge}</span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                );
              })() : activeSeg?.prismConfig ? (() => {
                const pCfg = activeSeg.prismConfig!;
                const vis = pCfg.visibility || {};
                const prismLayers: Array<{ key: PrismElementKey; label: string; badge: string; selectable: boolean }> = [
                  { key: "heading", label: `Heading · ${pCfg.heading.text.replace(/\n/g, " ").slice(0, 14)}`, badge: "text", selectable: true },
                  { key: "subHeading", label: "Sub Heading (Optional)", badge: "text", selectable: true },
                  { key: "sImg", label: "s_img (Sub Placeholder)", badge: "s_img", selectable: true },
                  { key: "mImg", label: "m_img (Main Placeholder)", badge: "m_img", selectable: true },
                  { key: "reflection", label: "Mirrored Reflection", badge: "fx", selectable: false },
                  { key: "rects", label: "3 Vertical Rectangles", badge: "shape", selectable: false },
                  { key: "lines", label: "Diagonal Lines & Circles", badge: "lines", selectable: false },
                  { key: "bImg", label: "b_img (BG Placeholder)", badge: "b_img", selectable: false },
                  { key: "bg", label: "Single-Color Gradient BG", badge: "bg", selectable: false },
                ];
                return (
                  <>
                    <div className="section-title">
                      <span>Prism Layers ({prismLayers.length})</span>
                      <span className="hint" style={{ fontSize: 10 }}>Click to select & resize</span>
                    </div>
                    <div className="hint">Toggle 👁 to show/hide any layer. Select m_img, s_img, or headings to drag and resize directly on the stage.</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      {prismLayers.map((pl) => {
                        const isVisible =
                          pl.key === "rects" ? pCfg.rects.on && vis.rects !== false :
                          pl.key === "lines" ? pCfg.lines.on && vis.lines !== false :
                          pl.key === "reflection" ? pCfg.reflection.on && vis.reflection !== false :
                          pl.key === "bImg" ? pCfg.bImg.on && vis.bImg !== false :
                          pl.key === "sImg" ? pCfg.sImg.on && vis.sImg !== false :
                          pl.key === "subHeading" ? pCfg.subHeading.on && vis.subHeading !== false :
                          vis[pl.key] !== false;
                        const isSel = selectedPrismEl === pl.key;
                        return (
                          <div
                            key={pl.key}
                            className={`layer-row ${selectedPrismEl === pl.key || selectedPremiumIds.includes(pl.key) ? "selected" : ""}`}
                            onClick={(e) => {
                              togglePremiumLayerSelect(pl.key, e.ctrlKey || e.metaKey || e.shiftKey);
                              if (pl.selectable) selectPrismEl(pl.key);
                            }}
                            style={{ cursor: pl.selectable ? "pointer" : "default", opacity: isVisible ? 1 : 0.52 }}
                          >
                            <button
                              className="icon-btn"
                              style={{ background: "none", border: "none", padding: 2 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                updatePrismConfig(activeSeg.id, (c) => {
                                  if (pl.key === "rects") c.rects.on = !c.rects.on;
                                  else if (pl.key === "lines") c.lines.on = !c.lines.on;
                                  else if (pl.key === "reflection") c.reflection.on = !c.reflection.on;
                                  else if (pl.key === "bImg") c.bImg.on = !c.bImg.on;
                                  else if (pl.key === "sImg") c.sImg.on = !c.sImg.on;
                                  else if (pl.key === "subHeading") c.subHeading.on = !c.subHeading.on;
                                  else c.visibility = { ...(c.visibility || {}), [pl.key]: !isVisible };
                                  return c;
                                }, true);
                              }}
                            >
                              {isVisible ? <Eye size={13} /> : <EyeOff size={13} color="#768096" />}
                            </button>
                            <span className="layer-name">{pl.label}</span>
                            <span className="layer-badge">{pl.badge}</span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                );
              })() : activeSeg?.newsReportConfig ? (() => {
                const nr = activeSeg.newsReportConfig!;
                const vis = nr.visibility || {};
                const nrLayers: Array<{ key: NewsReportElementKey; label: string; badge: string; selectable: boolean }> = [
                  { key: "annotations", label: `Annotations (${nr.annotations.filter((a) => a.on).length})`, badge: "pen", selectable: false },
                  { key: "subheading", label: "Subheading & Highlights", badge: "text", selectable: true },
                  { key: "heading", label: `Heading · ${nr.heading.text.slice(0, 18)}`, badge: "bars", selectable: true },
                  { key: "mImg", label: "m_img (Main Placeholder)", badge: "m_img", selectable: true },
                  { key: "sImg", label: "s_img (Secondary Tint)", badge: "s_img", selectable: true },
                  { key: "blurryText", label: "Blurry Cards & News FX", badge: "fx", selectable: false },
                  { key: "bImg", label: "b_img (BG Placeholder)", badge: "b_img", selectable: false },
                  { key: "bg", label: "Paper & Halftone Dots", badge: "bg", selectable: false },
                ];
                return (
                  <>
                    <div className="section-title">
                      <span>News Report Layers ({nrLayers.length})</span>
                      <span className="hint" style={{ fontSize: 10 }}>Click to select & resize</span>
                    </div>
                    <div className="hint">Toggle 👁 to show/hide any layer. Select m_img, s_img, heading, or subheading to drag/resize directly on the stage.</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      {nrLayers.map((nl) => {
                        const isVisible =
                          nl.key === "sImg" ? nr.sImg.on && vis.sImg !== false :
                          nl.key === "bImg" ? nr.bImg.on && vis.bImg !== false :
                          nl.key === "subheading" ? nr.subheading.on && vis.subheading !== false :
                          vis[nl.key] !== false;
                        const isSel = selectedNewsReportEl === nl.key || selectedPremiumIds.includes(nl.key);
                        return (
                          <div
                            key={nl.key}
                            className={`layer-row ${isSel ? "selected" : ""}`}
                            onClick={(e) => {
                              togglePremiumLayerSelect(nl.key, e.ctrlKey || e.metaKey || e.shiftKey);
                              if (nl.selectable) selectNewsReportEl(nl.key);
                            }}
                            style={{ cursor: "pointer", opacity: isVisible ? 1 : 0.52 }}
                          >
                            <button
                              className="icon-btn"
                              style={{ background: "none", border: "none", padding: 2 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                updateNewsReportConfig(activeSeg.id, (c) => {
                                  if (nl.key === "sImg") c.sImg.on = !c.sImg.on;
                                  else if (nl.key === "bImg") c.bImg.on = !c.bImg.on;
                                  else if (nl.key === "subheading") c.subheading.on = !c.subheading.on;
                                  else c.visibility = { ...(c.visibility || {}), [nl.key]: !isVisible };
                                  return c;
                                }, true);
                              }}
                            >
                              {isVisible ? <Eye size={13} /> : <EyeOff size={13} color="#768096" />}
                            </button>
                            <span className="layer-name">{nl.label}</span>
                            <span className="layer-badge">{nl.badge}</span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                );
              })() : activeSeg?.monoKitConfig ? (() => {
                const mk = activeSeg.monoKitConfig!;
                const ordered = [...mk.elements].sort((a, b) => b.zIndex - a.zIndex);
                const moveMonoEl = (elId: string, dir: 1 | -1) => {
                  updateMonoKitConfig(activeSeg.id, (c) => {
                    const list = [...c.elements].sort((a, b) => b.zIndex - a.zIndex);
                    const idx = list.findIndex((x) => x.id === elId);
                    const nextIdx = dir > 0 ? idx - 1 : idx + 1;
                    if (idx === -1 || nextIdx < 0 || nextIdx >= list.length) return c;
                    const [moved] = list.splice(idx, 1);
                    list.splice(nextIdx, 0, moved);
                    const topZ = list.length;
                    list.forEach((item, i) => {
                      const orig = c.elements.find((e) => e.id === item.id);
                      if (orig) orig.zIndex = topZ - i;
                    });
                    return c;
                  }, true);
                };
                return (
                  <>
                    <div className="section-title">
                      <span>{mk.badge || "Mono"} Layers ({ordered.length + 2})</span>
                      <div style={{ display: "flex", gap: 3 }}>
                        <button
                          className="icon-btn"
                          title="Move selected layer up (bring forward)"
                          disabled={!selectedMonoKitElId || ordered.findIndex((x) => x.id === selectedMonoKitElId) <= 0}
                          onClick={() => selectedMonoKitElId && moveMonoEl(selectedMonoKitElId, 1)}
                        >
                          <ArrowUp size={11} />
                        </button>
                        <button
                          className="icon-btn"
                          title="Move selected layer down (send backward)"
                          disabled={!selectedMonoKitElId || ordered.findIndex((x) => x.id === selectedMonoKitElId) >= ordered.length - 1}
                          onClick={() => selectedMonoKitElId && moveMonoEl(selectedMonoKitElId, -1)}
                        >
                          <ArrowDown size={11} />
                        </button>
                      </div>
                    </div>
                    <div className="hint">Toggle 👁 to show/hide, or use ↑ / ↓ arrows to move any layer forward or back. Select any editable element to drag or resize on the stage.</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      {ordered.map((el, idx) => {
                        const isSel = selectedMonoKitElId === el.id || selectedPremiumIds.includes(el.id);
                        return (
                          <div
                            key={el.id}
                            className={`layer-row ${isSel ? "selected" : ""}`}
                            onClick={(e) => {
                              togglePremiumLayerSelect(el.id, e.ctrlKey || e.metaKey || e.shiftKey);
                              if (el.selectable) selectMonoKitEl(el.id);
                            }}
                            style={{ cursor: "pointer", opacity: el.visible ? 1 : 0.52 }}
                          >
                            <button
                              className="icon-btn"
                              title={el.visible ? "Hide layer" : "Show layer"}
                              style={{ background: "none", border: "none", padding: 2 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                updateMonoKitConfig(activeSeg.id, (c) => {
                                  const t = c.elements.find((x) => x.id === el.id);
                                  if (t) t.visible = !t.visible;
                                  return c;
                                }, true);
                              }}
                            >
                              {el.visible ? <Eye size={13} /> : <EyeOff size={13} color="#768096" />}
                            </button>
                            <span className="layer-name">{el.label}</span>
                            <span className="layer-badge">{el.image?.slotTag?.toLowerCase() || el.kind}</span>
                            <button
                              className="icon-btn"
                              title="Move layer up (bring forward)"
                              disabled={idx <= 0}
                              style={{ background: "none", border: "none", padding: 2 }}
                              onClick={(e) => { e.stopPropagation(); moveMonoEl(el.id, 1); }}
                            >
                              <ArrowUp size={11} />
                            </button>
                            <button
                              className="icon-btn"
                              title="Move layer down (send backward)"
                              disabled={idx >= ordered.length - 1}
                              style={{ background: "none", border: "none", padding: 2 }}
                              onClick={(e) => { e.stopPropagation(); moveMonoEl(el.id, -1); }}
                            >
                              <ArrowDown size={11} />
                            </button>
                          </div>
                        );
                      })}
                      <div className="layer-row" style={{ cursor: "default", opacity: mk.background.gridOn ? 1 : 0.52 }}>
                        <button
                          className="icon-btn"
                          style={{ background: "none", border: "none", padding: 2 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            updateMonoKitConfig(activeSeg.id, (c) => { c.background.gridOn = !c.background.gridOn; return c; }, true);
                          }}
                        >
                          {mk.background.gridOn ? <Eye size={13} /> : <EyeOff size={13} color="#768096" />}
                        </button>
                        <span className="layer-name">Dashed Rectangle Grid</span>
                        <span className="layer-badge">grid</span>
                      </div>
                      <div className="layer-row" style={{ cursor: "default", opacity: mk.background.bgImgOn ? 1 : 0.52 }}>
                        <button
                          className="icon-btn"
                          style={{ background: "none", border: "none", padding: 2 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            updateMonoKitConfig(activeSeg.id, (c) => { c.background.bgImgOn = !c.background.bgImgOn; return c; }, true);
                          }}
                        >
                          {mk.background.bgImgOn ? <Eye size={13} /> : <EyeOff size={13} color="#768096" />}
                        </button>
                        <span className="layer-name">BG-IMG (Backdrop Slot)</span>
                        <span className="layer-badge">bg-img</span>
                      </div>
                    </div>
                  </>
                );
              })() : (
                <>
                  <div className="section-title">
                    <span>Layer Stack ({activeSeg?.layers.length || 0})</span>
                    <div style={{ display: "flex", gap: 3 }}>
                      <button
                        className="icon-btn"
                        title="Move selected layer up (bring forward)"
                        disabled={!activeSeg || selectedLayerIds.length !== 1}
                        onClick={() => activeSeg && selectedLayerIds.length === 1 && reorderLayerZ(activeSeg.id, selectedLayerIds[0], 1)}
                      >
                        <ArrowUp size={11} />
                      </button>
                      <button
                        className="icon-btn"
                        title="Move selected layer down (send backward)"
                        disabled={!activeSeg || selectedLayerIds.length !== 1}
                        onClick={() => activeSeg && selectedLayerIds.length === 1 && reorderLayerZ(activeSeg.id, selectedLayerIds[0], -1)}
                      >
                        <ArrowDown size={11} />
                      </button>
                      <button
                        className="icon-btn"
                        title="Copy style from selected layer"
                        disabled={!activeSeg || selectedLayerIds.length !== 1}
                        onClick={() => activeSeg && copyLayerStyle(activeSeg.id, selectedLayerIds[0])}
                      >
                        <ClipboardCopy size={11} />
                      </button>
                      <button
                        className="icon-btn"
                        title="Paste copied style onto selected layer(s)"
                        disabled={!activeSeg || !copiedStyle || !selectedLayerIds.length}
                        onClick={() => activeSeg && pasteLayerStyle(activeSeg.id, selectedLayerIds)}
                      >
                        <ClipboardPaste size={11} />
                      </button>
                      <button className="icon-btn danger" disabled={!selectedLayerIds.length} onClick={deleteSelectedLayers}>
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                  {(activeSeg?.layers.length || 0) >= 8 && (
                    <div style={{ position: "relative" }}>
                      <Search size={11} style={{ position: "absolute", left: 7, top: 8, color: "var(--text-2)" }} />
                      <input
                        type="text"
                        placeholder="Filter layers..."
                        value={layerSearch}
                        onChange={(e) => setLayerSearch(e.target.value)}
                        style={{ paddingLeft: 24, fontSize: 11 }}
                      />
                    </div>
                  )}
                  {selectedLayerIds.length >= 1 && activeSeg && (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 3 }}>
                      <button className="icon-btn" title="Align Left" onClick={() => alignSelectedLayers(activeSeg.id, "left")} style={{ justifyContent: "center" }}><AlignLeft size={11} /></button>
                      <button className="icon-btn" title="Align Center X" onClick={() => alignSelectedLayers(activeSeg.id, "centerX")} style={{ justifyContent: "center" }}><AlignHorizontalJustifyCenter size={11} /></button>
                      <button className="icon-btn" title="Align Right" onClick={() => alignSelectedLayers(activeSeg.id, "right")} style={{ justifyContent: "center" }}><AlignRight size={11} /></button>
                      <button className="icon-btn" title="Align Top" onClick={() => alignSelectedLayers(activeSeg.id, "top")} style={{ justifyContent: "center" }}><AlignStartHorizontal size={11} /></button>
                      <button className="icon-btn" title="Align Middle Y" onClick={() => alignSelectedLayers(activeSeg.id, "centerY")} style={{ justifyContent: "center" }}><AlignCenter size={11} /></button>
                      <button className="icon-btn" title="Align Bottom" onClick={() => alignSelectedLayers(activeSeg.id, "bottom")} style={{ justifyContent: "center" }}><AlignEndHorizontal size={11} /></button>
                    </div>
                  )}
                  <div className="field-row">
                    <button
                      disabled={!activeSeg || selectedLayerIds.length < 2}
                      onClick={() => activeSeg && compoundSelectedLayers(activeSeg.id)}
                    >
                      Compound ({selectedLayerIds.length})
                    </button>
                    <button
                      disabled={
                        !activeSeg ||
                        selectedLayerIds.length !== 1 ||
                        (() => {
                          const find = (ls: Layer[]): Layer | null => {
                            for (const l of ls) {
                              if (l.id === selectedLayerIds[0]) return l;
                              const r = find(l.children || []);
                              if (r) return r;
                            }
                            return null;
                          };
                          return find(activeSeg.layers)?.type !== "compound";
                        })()
                      }
                      onClick={() => {
                        if (!activeSeg) return;
                        const find = (ls: Layer[]): Layer | null => {
                          for (const l of ls) {
                            if (l.id === selectedLayerIds[0]) return l;
                            const r = find(l.children || []);
                            if (r) return r;
                          }
                          return null;
                        };
                        const grp = find(activeSeg.layers);
                        if (!grp) return;
                        const hasMotion = Object.values(grp.keyframes || {}).some((list) => list && list.length > 0);
                        if (hasMotion) setUngroupPrompt({ segId: activeSeg.id, groupId: grp.id, name: grp.name });
                        else ungroupLayer(activeSeg.id, grp.id, false);
                      }}
                    >
                      Ungroup
                    </button>
                  </div>
                  <div className="field-row">
                    <button disabled={!activeSeg} style={{ fontSize: 10.5 }} onClick={() => activeSeg && addNullLayer(activeSeg.id)}>
                      + Null Layer
                    </button>
                    <button disabled={!activeSeg} style={{ fontSize: 10.5 }} onClick={() => activeSeg && updateSegmentCamera(activeSeg.id, { enabled: !activeSeg.camera?.enabled })}>
                      {activeSeg?.camera?.enabled ? "Camera ON" : "+ Camera"}
                    </button>
                  </div>
                  <div className="hint">Use ↑ / ↓ arrows or drag grip to reorder · Double-click name to rename · Shift+Click to multi-select.</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    {(() => {
                      const list = [...(activeSeg?.layers || [])]
                        .filter((l) => !layerSearch.trim() || l.name.toLowerCase().includes(layerSearch.trim().toLowerCase()) || l.type.includes(layerSearch.trim().toLowerCase()))
                        .sort((a, b) => b.zIndex - a.zIndex);
                      return list.map((l, idx) => renderLayerRow(l, false, idx, list.length));
                    })()}
                  </div>
                </>
              )}
            </div>

            <div className="section">
              <div className="section-title">Custom Fonts (.ttf / .otf / .woff / .woff2)</div>
              <label style={{ display: "contents" }}>
                <input
                  type="file"
                  accept=".ttf,.otf,.woff,.woff2"
                  style={{ display: "none" }}
                  onChange={(e) => e.target.files?.[0] && handleFontUpload(e.target.files[0])}
                />
                <button onClick={(e) => (e.currentTarget.previousSibling as HTMLInputElement).click()}>
                  <Upload size={13} /> Upload Font ({fonts.length} loaded)
                </button>
              </label>
            </div>
          </>
        )}
        {tab === "style" && activeSeg && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4 }}>
              {(
                [
                  ["filters", "Filters"],
                  ["effects", "Effects"],
                  ["transitions", "Trans"],
                  ["masks", "Masks"],
                  ["camera", "Camera"],
                  ["essentials", "Presets"],
                ] as Array<[StyleSubTab, string]>
              ).map(([sk, slbl]) => (
                <button
                  key={sk}
                  className={styleSub === sk ? "active" : ""}
                  style={{ padding: "5px 4px", fontSize: 10.5, justifyContent: "center" }}
                  onClick={() => setStyleSub(sk)}
                >
                  {slbl}
                </button>
              ))}
            </div>
            <LayerTabsPanel
              activeSeg={activeSeg}
              selected={selectedLayerIds.length === 1 ? activeSeg.layers.find((l) => l.id === selectedLayerIds[0]) || null : null}
              forcedTab={styleSub}
            />
          </div>
        )}
      </div>
      {ungroupPrompt && (
        <div className="modal-backdrop" onClick={() => setUngroupPrompt(null)}>
          <div className="modal-card" style={{ width: 370 }} onClick={(e) => e.stopPropagation()}>
            <strong>Ungroup "{ungroupPrompt.name}"</strong>
            <p className="hint">This group has its own keyframe motion. How should children handle it?</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <button
                className="primary"
                style={{ justifyContent: "center" }}
                onClick={() => {
                  ungroupLayer(ungroupPrompt.segId, ungroupPrompt.groupId, false);
                  setUngroupPrompt(null);
                }}
              >
                Discard group motion (default)
              </button>
              <button
                style={{ justifyContent: "center" }}
                onClick={() => {
                  ungroupLayer(ungroupPrompt.segId, ungroupPrompt.groupId, true);
                  setUngroupPrompt(null);
                }}
              >
                Apply it to each layer
              </button>
              <button onClick={() => setUngroupPrompt(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
      {refPreviewTpl && (
        <ReferenceModal
          template={refPreviewTpl}
          isActive={activeSeg?.templateId === refPreviewTpl.id}
          onApply={() => activeSeg && swapSegmentTemplate(activeSeg.id, refPreviewTpl.id)}
          onClose={() => setRefPreviewTpl(null)}
        />
      )}
    </aside>
  );
};
