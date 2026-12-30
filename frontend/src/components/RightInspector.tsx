import React, { useEffect, useRef, useState } from "react";
import { ClipboardCopy, ClipboardPaste, Copy, Diamond, Film, ImagePlus, Pause, Play, RefreshCw, RotateCcw, Save, Scissors, Trash2, Volume2, VolumeX } from "lucide-react";
import { FILTER_PRESETS, TRANSITION_OPTIONS } from "../engine/effects";
import { evaluateLayerAtTime, findLayerById, flattenLayers } from "../engine/evaluator";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { AnchorSide, EasingValue, LibraryVideoItem, MediaFilterFields, ShapeKind, TemplateDef, TransitionType } from "../types/scene";
import { CinemaInspector } from "./CinemaInspector";
import { CollapsibleSection } from "./CollapsibleSection";
import { EasingEditor } from "./EasingEditor";
import { MonoKitInspector } from "./MonoKitInspector";
import { NewsInspector } from "./NewsInspector";
import { NewsReportInspector } from "./NewsReportInspector";
import { PosterInspector } from "./PosterInspector";
import { PrismInspector } from "./PrismInspector";
import { ReferenceModal } from "./ReferenceModal";
import { ScarletInspector } from "./ScarletInspector";

export const RightInspector: React.FC = () => {
  const {
    project, templates, activeSegmentId, selectedLayerIds, selectedAudioClipId, currentTime, isPlaying, copiedStyle,
    fonts, assets, backendOnline,
    updateLayer, transformSegmentAllLayers, adaptSegmentToAspect, adaptAllSegmentsToAspect,
    setSegmentDuration, splitSegmentAt, duplicateSegment,
    setSegmentTransition, applyTransitionToAllSegments, applyFilterPresetToAllMedia,
    copyLayerStyle, pasteLayerStyle, seekTo, setIsPlaying,
    addVideoLayer, replaceLayerWithVideo, replaceVideoWithImage, splitVideoLayerAt, toggleVideoBackground,
    updateAudioClip, removeAudioClip, splitAudioClipAt, duplicateAudioClip,
    setPalette, toggleKeyframeAtCurrent, addAllTransformKeyframesAtCurrent, setStatus,
    addAsset, updateAsset, addTemplate, setSegmentImage, clearSegmentImage, selectLayer,
  } = useProjectStore();
  const [cutoutModel, setCutoutModel] = useState("u2net_human_seg");
  const [removeBgOnUpload, setRemoveBgOnUpload] = useState(true);
  const [imgBusy, setImgBusy] = useState(false);
  const [vidBusy, setVidBusy] = useState(false);
  const [showRefModal, setShowRefModal] = useState(false);
  const [libImages, setLibImages] = useState<Array<{ name: string; folder: string; url: string; cutoutUrl: string | null }>>([]);
  const [libVideos, setLibVideos] = useState<LibraryVideoItem[]>([]);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const vidInputRef = useRef<HTMLInputElement>(null);
  const vidTargetRef = useRef<{ mode: "add" | "addBg" | "replace"; layerId?: string }>({ mode: "add" });

  const refreshLibrary = async () => {
    if (!backendOnline) return;
    try {
      const [imgs, vids] = await Promise.all([api.listLibraryImages(), api.listLibraryVideos()]);
      setLibImages(imgs);
      setLibVideos(vids);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    refreshLibrary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendOnline]);

  const activeSeg = project.segments.find((s) => s.id === activeSegmentId) || project.segments[0];
  const activeTpl = activeSeg ? templates.find((t) => t.id === activeSeg.templateId) || null : null;
  const selected =
    activeSeg && selectedLayerIds.length === 1 ? findLayerById(activeSeg.layers, selectedLayerIds[0]) : null;

  const handleUploadIntoBeat = async (file: File, targetLayerId?: string) => {
    if (!activeSeg) return;
    setImgBusy(true);
    setStatus(
      removeBgOnUpload && backendOnline
        ? `Uploading & removing BG (${cutoutModel})...`
        : "Adding image..."
    );
    try {
      const label = file.name.replace(/\.[^.]+$/, "");
      let asset;
      if (backendOnline) {
        asset = await api.uploadImage(file, label, removeBgOnUpload, cutoutModel, null, null);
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
      setSegmentImage(activeSeg.id, asset, targetLayerId);
      setStatus(asset.cutoutUrl ? `Cutout ready: ${asset.name}` : `Image placed: ${asset.name}`);
    } catch (e: unknown) {
      setStatus(`Image error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setImgBusy(false);
    }
  };

  const refModal =
    showRefModal && activeTpl ? (
      <ReferenceModal
        template={activeTpl}
        isActive={true}
        onApply={() => { }}
        onClose={() => setShowRefModal(false)}
      />
    ) : null;

  const handleVideoFile = async (file: File) => {
    if (!activeSeg) return;
    const tgt = vidTargetRef.current;
    setVidBusy(true);
    setStatus("Uploading video...");
    try {
      let url = URL.createObjectURL(file);
      let name = file.name.replace(/\.[^.]+$/, "");
      let duration: number | undefined;
      if (backendOnline) {
        const res = await api.uploadVideo(file);
        url = res.url;
        name = res.name;
        duration = res.duration;
        refreshLibrary();
      }
      if (tgt.mode === "replace" && tgt.layerId) {
        replaceLayerWithVideo(activeSeg.id, tgt.layerId, { url, name, duration });
      } else {
        addVideoLayer(activeSeg.id, { url, name, duration, isBackground: tgt.mode === "addBg" });
      }
    } catch (e: unknown) {
      setStatus(`Video error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setVidBusy(false);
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

  const stickyBar = (
    <div className="sticky-inspector-bar">
      <button className="primary" style={{ padding: "4px 9px", fontSize: 11 }} onClick={() => setIsPlaying(!isPlaying)}>
        {isPlaying ? <Pause size={11} /> : <Play size={11} />} {isPlaying ? "Pause" : "Play"}
      </button>
      <button
        style={{ padding: "4px 8px", fontSize: 11 }}
        title="Replay active scene from start (R)"
        onClick={() => { if (activeSeg) { seekTo(activeSeg.start); setIsPlaying(true); } }}
      >
        <RotateCcw size={11} /> Replay
      </button>
      {activeSeg && selected && (
        <>
          <button className="icon-btn" title="Copy style" onClick={() => copyLayerStyle(activeSeg.id, selected.id)}><ClipboardCopy size={11} /></button>
          <button className="icon-btn" title="Paste style" disabled={!copiedStyle} onClick={() => pasteLayerStyle(activeSeg.id, [selected.id])}><ClipboardPaste size={11} /></button>
        </>
      )}
    </div>
  );

  const renderFilterSection = (
    media: MediaFilterFields,
    onPatch: (patch: Partial<MediaFilterFields>) => void
  ) => {
    const presetVal = media.filterPreset || "none";
    return (
      <CollapsibleSection
        title="Color Filter & Grade"
        defaultOpen={false}
        onReset={() => onPatch({ ...FILTER_PRESETS[0].values, filterPreset: "none" })}
      >
        <div className="field">
          <span>Preset</span>
          <select
            value={presetVal}
            onChange={(e) => {
              const p = FILTER_PRESETS.find((x) => x.id === e.target.value) || FILTER_PRESETS[0];
              onPatch({ ...p.values, filterPreset: p.id });
            }}
          >
            {FILTER_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </div>
        <div className="field-row">
          <div className="field">
            <span>Brightness ({(media.brightness ?? 1).toFixed(2)})</span>
            <input type="range" min={0.2} max={2.0} step={0.05} value={media.brightness ?? 1} onChange={(e) => onPatch({ brightness: Number(e.target.value) })} />
          </div>
          <div className="field">
            <span>Contrast ({(media.contrast ?? 1).toFixed(2)})</span>
            <input type="range" min={0.4} max={2.2} step={0.05} value={media.contrast ?? 1} onChange={(e) => onPatch({ contrast: Number(e.target.value) })} />
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <span>Saturate ({(media.saturate ?? 1).toFixed(2)})</span>
            <input type="range" min={0} max={2.5} step={0.05} value={media.saturate ?? 1} onChange={(e) => onPatch({ saturate: Number(e.target.value) })} />
          </div>
          <div className="field">
            <span>Hue ({Math.round(media.hueRotate ?? 0)}°)</span>
            <input type="range" min={-180} max={180} step={2} value={media.hueRotate ?? 0} onChange={(e) => onPatch({ hueRotate: Number(e.target.value) })} />
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <span>Sepia ({Math.round((media.sepia ?? 0) * 100)}%)</span>
            <input type="range" min={0} max={1} step={0.05} value={media.sepia ?? 0} onChange={(e) => onPatch({ sepia: Number(e.target.value) })} />
          </div>
          <div className="field">
            <span>Vignette ({Math.round((media.vignette ?? 0) * 100)}%)</span>
            <input type="range" min={0} max={1} step={0.05} value={media.vignette ?? 0} onChange={(e) => onPatch({ vignette: Number(e.target.value) })} />
          </div>
        </div>
        <div className="field-row">
          <label className="chk"><input type="checkbox" checked={Boolean(media.grayscale)} onChange={(e) => onPatch({ grayscale: e.target.checked })} /> B&W Grayscale</label>
          <label className="chk"><input type="checkbox" checked={(media.invert ?? 0) > 0.5} onChange={(e) => onPatch({ invert: e.target.checked ? 1 : 0 })} /> Invert</label>
        </div>
        <button style={{ justifyContent: "center" }} onClick={() => applyFilterPresetToAllMedia(presetVal)}>
          Apply "{FILTER_PRESETS.find((p) => p.id === presetVal)?.label || "Preset"}" to All Media
        </button>
      </CollapsibleSection>
    );
  };

  const hiddenVideoInput = (
    <input
      ref={vidInputRef}
      type="file"
      accept=".mp4,.webm,.mov,.m4v,.mkv"
      style={{ display: "none" }}
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) handleVideoFile(f);
      }}
    />
  );

  // Audio clip inspector when an audio clip is selected on the timeline
  const selectedAudioClip = selectedAudioClipId
    ? (project.audioClips || []).find((c) => c.id === selectedAudioClipId) || null
    : null;
  if (selectedAudioClip) {
    const clipDur = Math.max(0.1, selectedAudioClip.end - selectedAudioClip.start);
    return (
      <aside className="panel right">
        <div className="panel-scroll">
          <div className="section">
            <div className="section-title">
              <span>Audio Clip</span>
              <div style={{ display: "flex", gap: 4 }}>
                <button className="icon-btn" title={selectedAudioClip.muted ? "Unmute" : "Mute"} onClick={() => updateAudioClip(selectedAudioClip.id, { muted: !selectedAudioClip.muted }, true)}>
                  {selectedAudioClip.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                </button>
                <button className="icon-btn danger" title="Delete clip" onClick={() => removeAudioClip(selectedAudioClip.id)}>
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
            <input
              type="text"
              value={selectedAudioClip.name}
              onChange={(e) => updateAudioClip(selectedAudioClip.id, { name: e.target.value }, false)}
            />
            <div className="field-row">
              <div className="field">
                <span>Start (s)</span>
                <input type="number" step="0.1" min={0} value={selectedAudioClip.start} onChange={(e) => updateAudioClip(selectedAudioClip.id, { start: Number(e.target.value) }, true)} />
              </div>
              <div className="field">
                <span>End (s)</span>
                <input type="number" step="0.1" min={selectedAudioClip.start + 0.1} value={selectedAudioClip.end} onChange={(e) => updateAudioClip(selectedAudioClip.id, { end: Number(e.target.value) }, true)} />
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <span>Trim In (src s)</span>
                <input type="number" step="0.1" min={0} value={selectedAudioClip.sourceStart} onChange={(e) => updateAudioClip(selectedAudioClip.id, { sourceStart: Number(e.target.value) }, true)} />
              </div>
              <div className="field">
                <span>Trim Out (src s)</span>
                <input type="number" step="0.1" min={selectedAudioClip.sourceStart + 0.1} value={selectedAudioClip.sourceEnd ?? selectedAudioClip.sourceStart + clipDur} onChange={(e) => updateAudioClip(selectedAudioClip.id, { sourceEnd: Number(e.target.value) }, true)} />
              </div>
            </div>
            <div className="field">
              <span style={{ display: "flex", justifyContent: "space-between" }}>
                Volume <span>{Math.round(selectedAudioClip.volume * 100)}%</span>
              </span>
              <input type="range" min={0} max={2} step={0.05} value={selectedAudioClip.volume} onChange={(e) => updateAudioClip(selectedAudioClip.id, { volume: Number(e.target.value) }, false)} />
            </div>
            <div className="field-row">
              <div className="field">
                <span>Fade In (s)</span>
                <input type="number" step="0.1" min={0} max={clipDur} value={selectedAudioClip.fadeIn} onChange={(e) => updateAudioClip(selectedAudioClip.id, { fadeIn: Math.max(0, Number(e.target.value)) }, true)} />
              </div>
              <div className="field">
                <span>Fade Out (s)</span>
                <input type="number" step="0.1" min={0} max={clipDur} value={selectedAudioClip.fadeOut} onChange={(e) => updateAudioClip(selectedAudioClip.id, { fadeOut: Math.max(0, Number(e.target.value)) }, true)} />
              </div>
            </div>
            <div className="field-row">
              <button onClick={() => splitAudioClipAt(selectedAudioClip.id, currentTime)}>
                <Scissors size={12} /> Split @ {currentTime.toFixed(1)}s
              </button>
              <button onClick={() => duplicateAudioClip(selectedAudioClip.id)}>
                <Copy size={12} /> Duplicate
              </button>
            </div>
            <p className="hint">Duration: {clipDur.toFixed(2)}s · Audio changes apply live during playback and MP4 export.</p>
          </div>
        </div>
        {hiddenVideoInput}
        {refModal}
      </aside>
    );
  }

  // Dedicated Scarlet Letterbox inspector when this premium template is active
  if (activeSeg?.scarletConfig && !selected) {
    return (
      <ScarletInspector
        segId={activeSeg.id}
        config={activeSeg.scarletConfig}
        libImages={libImages}
        onRefreshLibrary={refreshLibrary}
      />
    );
  }

  // Dedicated Prism Columns inspector when this premium template is active
  if (activeSeg?.prismConfig && !selected) {
    return (
      <PrismInspector
        segId={activeSeg.id}
        config={activeSeg.prismConfig}
        libImages={libImages}
        onRefreshLibrary={refreshLibrary}
      />
    );
  }

  // Dedicated News Report collection inspector when a News Report preset is active
  if (activeSeg?.newsReportConfig && !selected) {
    return (
      <NewsReportInspector
        segId={activeSeg.id}
        config={activeSeg.newsReportConfig}
        libImages={libImages}
        onRefreshLibrary={refreshLibrary}
      />
    );
  }

  // Dedicated universal JSON-driven Minimalist Kit inspector
  if (activeSeg?.monoKitConfig && !selected) {
    return (
      <MonoKitInspector
        segId={activeSeg.id}
        config={activeSeg.monoKitConfig}
        libImages={libImages}
        onRefreshLibrary={refreshLibrary}
      />
    );
  }

  // Dedicated Cinema Key-Art Poster inspector when this premium template is active
  if (activeSeg?.cinemaConfig && !selected) {
    return (
      <CinemaInspector
        segId={activeSeg.id}
        config={activeSeg.cinemaConfig}
        libImages={libImages}
        onRefreshLibrary={refreshLibrary}
      />
    );
  }

  // Dedicated News Explainer inspector when this premium template is active
  if (activeSeg?.newsConfig && !selected) {
    return (
      <NewsInspector
        segId={activeSeg.id}
        config={activeSeg.newsConfig}
        libImages={libImages}
        onRefreshLibrary={refreshLibrary}
      />
    );
  }

  // Dedicated Legacy Movie Poster inspector when this premium template is active
  if (activeSeg?.posterConfig && !selected) {
    return (
      <PosterInspector
        segId={activeSeg.id}
        config={activeSeg.posterConfig}
        libImages={libImages}
        onRefreshLibrary={refreshLibrary}
      />
    );
  }

  if (!activeSeg || !selected) {
    const allSegLayers = activeSeg ? flattenLayers(activeSeg.layers) : [];
    const segImgLayer = allSegLayers.find(
      (l) => l.type === "image" && l.visible && l.image?.url && !(l.image.fit === "cover" && l.image.width >= 0.98)
    );
    const scenePlateLayer = allSegLayers.find(
      (l) => l.type === "image" && l.image && l.image.fit === "cover" && l.image.width >= 0.98
    );
    const segDur = activeSeg ? Math.max(0.4, activeSeg.end - activeSeg.start) : 0;
    const applyLibToTarget = async (url: string, target: "scene" | "cutout") => {
      if (!activeSeg || !url) return;
      if (target === "scene") {
        if (scenePlateLayer) {
          updateLayer(activeSeg.id, scenePlateLayer.id, (l) => ({
            ...l, visible: true, image: { ...l.image!, url, fit: "cover", width: 1.04, height: 1.04 },
          }), true);
          setStatus("Scene backdrop replaced");
        } else {
          const id = `${activeSeg.id}_plate_bg`;
          addAsset({ assetId: `lib_${Date.now()}`, name: url.split("/").pop() || "Scene", url, cutoutUrl: null, useAt: null, endAt: null, useCutout: false });
          useProjectStore.setState((s) => {
            const next = JSON.parse(JSON.stringify(s.project));
            const sg = next.segments.find((x: { id: string }) => x.id === activeSeg.id);
            if (sg) {
              sg.layers.push({
                id, name: "Scene Backdrop", type: "image", slotKey: null, start: 0, end: 1,
                visible: true, locked: true, blur: 0, zIndex: 1,
                transform: { x: 0.5, y: 0.5, scaleX: 1.02, scaleY: 1.02, rotation: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
                shadow: { enabled: false, color: "rgba(0,0,0,0)", blur: 0, offsetX: 0, offsetY: 0 },
                image: { assetId: null, url, width: 1.04, height: 1.04, fit: "cover", grayscale: false, contrast: 1.1, brightness: 0.72, halftone: false, flipX: false },
                keyframes: {}, children: [],
              });
            }
            return { project: next, saveVersion: s.saveVersion + 1 };
          });
          setStatus("Scene backdrop added");
        }
        return;
      }
      const chosen = libImages.find((i) => i.url === url);
      setSegmentImage(activeSeg.id, {
        assetId: `lib_${chosen?.name || Date.now()}`,
        name: chosen?.name || "Image",
        url,
        cutoutUrl: chosen?.cutoutUrl || null,
        useAt: null,
        endAt: null,
        useCutout: Boolean(chosen?.cutoutUrl),
      }, segImgLayer?.id);
      setStatus(`Template image set: ${chosen?.name || "image"}`);
    };

    return (
      <aside className="panel right">
        {stickyBar}
        <div className="panel-scroll">
          {activeSeg && (
            <CollapsibleSection title="Segment Duration & Actions" defaultOpen={true}>
              <div className="field-row">
                <div className="field">
                  <span>Duration (s)</span>
                  <input
                    type="number"
                    step="0.2"
                    min={0.4}
                    value={Number(segDur.toFixed(2))}
                    onChange={(e) => setSegmentDuration(activeSeg.id, Number(e.target.value), true)}
                  />
                </div>
                <div className="field">
                  <span>Quick Adjust</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button style={{ flex: 1, justifyContent: "center" }} onClick={() => setSegmentDuration(activeSeg.id, Math.max(0.4, segDur - 0.5), true)}>−0.5s</button>
                    <button style={{ flex: 1, justifyContent: "center" }} onClick={() => setSegmentDuration(activeSeg.id, segDur + 0.5, true)}>+0.5s</button>
                  </div>
                </div>
              </div>
              <div className="field-row">
                <button onClick={() => splitSegmentAt(activeSeg.id, currentTime)}>
                  <Scissors size={12} /> Split @ {currentTime.toFixed(1)}s
                </button>
                <button onClick={() => duplicateSegment(activeSeg.id)}>
                  <Copy size={12} /> Duplicate
                </button>
              </div>
              <button style={{ justifyContent: "center" }} onClick={handleSaveCustomTemplate}>
                <Save size={12} /> Save as Custom Template
              </button>
            </CollapsibleSection>
          )}

          {activeSeg && (
            <CollapsibleSection title="Scene Transitions (0 – 5s)" defaultOpen={false}>
              <div className="field">
                <span>Transition In</span>
                <select
                  value={activeSeg.transitionIn?.type || "none"}
                  onChange={(e) =>
                    setSegmentTransition(activeSeg.id, "in", {
                      type: e.target.value as TransitionType,
                      duration: activeSeg.transitionIn?.duration ?? 0.6,
                      easing: activeSeg.transitionIn?.easing ?? "easeInOut",
                    })
                  }
                >
                  {TRANSITION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div className="field">
                <span style={{ display: "flex", justifyContent: "space-between" }}>
                  In Duration <span>{(activeSeg.transitionIn?.duration ?? 0.6).toFixed(2)}s</span>
                </span>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    type="range" min={0} max={5} step={0.1}
                    value={activeSeg.transitionIn?.duration ?? 0.6}
                    onChange={(e) =>
                      setSegmentTransition(activeSeg.id, "in", {
                        type: activeSeg.transitionIn?.type || "fade",
                        duration: Number(e.target.value),
                        easing: activeSeg.transitionIn?.easing ?? "easeInOut",
                      })
                    }
                  />
                  <input
                    type="number" min={0} max={5} step={0.1} style={{ width: 58 }}
                    value={activeSeg.transitionIn?.duration ?? 0.6}
                    onChange={(e) =>
                      setSegmentTransition(activeSeg.id, "in", {
                        type: activeSeg.transitionIn?.type || "fade",
                        duration: Number(e.target.value),
                        easing: activeSeg.transitionIn?.easing ?? "easeInOut",
                      })
                    }
                  />
                </div>
              </div>
              <button
                style={{ justifyContent: "center" }}
                onClick={() =>
                  applyTransitionToAllSegments("in", {
                    type: activeSeg.transitionIn?.type || "fade",
                    duration: activeSeg.transitionIn?.duration ?? 0.6,
                    easing: activeSeg.transitionIn?.easing ?? "easeInOut",
                  })
                }
              >
                Apply In Transition to All Scenes
              </button>

              <div className="field" style={{ marginTop: 4 }}>
                <span>Transition Out</span>
                <select
                  value={activeSeg.transitionOut?.type || "none"}
                  onChange={(e) =>
                    setSegmentTransition(activeSeg.id, "out", {
                      type: e.target.value as TransitionType,
                      duration: activeSeg.transitionOut?.duration ?? 0.6,
                      easing: activeSeg.transitionOut?.easing ?? "easeInOut",
                    })
                  }
                >
                  {TRANSITION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div className="field">
                <span style={{ display: "flex", justifyContent: "space-between" }}>
                  Out Duration <span>{(activeSeg.transitionOut?.duration ?? 0.6).toFixed(2)}s</span>
                </span>
                <input
                  type="range" min={0} max={5} step={0.1}
                  value={activeSeg.transitionOut?.duration ?? 0.6}
                  onChange={(e) =>
                    setSegmentTransition(activeSeg.id, "out", {
                      type: activeSeg.transitionOut?.type || "fade",
                      duration: Number(e.target.value),
                      easing: activeSeg.transitionOut?.easing ?? "easeInOut",
                    })
                  }
                />
              </div>
            </CollapsibleSection>
          )}

          {activeSeg && (
            <CollapsibleSection title="Scale & Adapt (9:16 → 16:9)" defaultOpen={false}>
              <div className="field-row">
                <button className="primary" style={{ justifyContent: "center" }} onClick={() => adaptSegmentToAspect(activeSeg.id)}>
                  Auto-Adapt Scene
                </button>
                <button style={{ justifyContent: "center" }} onClick={adaptAllSegmentsToAspect}>
                  Adapt All Scenes
                </button>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 5 }}>
                <button onClick={() => transformSegmentAllLayers(activeSeg.id, { scaleFactor: 0.88 })}>−12%</button>
                <button onClick={() => transformSegmentAllLayers(activeSeg.id, { scaleFactor: 1.12 })}>+12%</button>
                <button onClick={() => transformSegmentAllLayers(activeSeg.id, { scaleFactor: 1.25, spreadX: 1.2 })}>Fit 16:9</button>
                <button onClick={() => transformSegmentAllLayers(activeSeg.id, { spreadX: 1.15 })}>Wider →</button>
                <button onClick={() => transformSegmentAllLayers(activeSeg.id, { spreadX: 0.87 })}>Narrow ←</button>
                <button onClick={() => transformSegmentAllLayers(activeSeg.id, { offsetY: -0.04 })}>↑ Up</button>
                <button onClick={() => transformSegmentAllLayers(activeSeg.id, { offsetY: 0.04 })}>↓ Down</button>
                <button onClick={() => transformSegmentAllLayers(activeSeg.id, { offsetX: -0.05 })}>← Left</button>
                <button onClick={() => transformSegmentAllLayers(activeSeg.id, { offsetX: 0.05 })}>→ Right</button>
              </div>
            </CollapsibleSection>
          )}

          {activeSeg && (
            <div className="section">
              <div className="section-title">
                <span>Video Layer / Background</span>
                <button className="icon-btn" title="Refresh media library" onClick={refreshLibrary}><RefreshCw size={11} /></button>
              </div>
              <div className="field-row">
                <button disabled={vidBusy} style={{ justifyContent: "center" }} onClick={() => { vidTargetRef.current = { mode: "add" }; vidInputRef.current?.click(); }}>
                  <Film size={12} /> Add Video
                </button>
                <button disabled={vidBusy} style={{ justifyContent: "center" }} onClick={() => { vidTargetRef.current = { mode: "addBg" }; vidInputRef.current?.click(); }}>
                  <Film size={12} /> BG Video
                </button>
              </div>
              {libVideos.length > 0 && (
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const v = libVideos.find((x) => x.url === e.target.value);
                    e.target.value = "";
                    if (v) addVideoLayer(activeSeg.id, { url: v.url, name: v.name, duration: v.duration, isBackground: true });
                  }}
                >
                  <option value="">— Use library video as BG —</option>
                  {libVideos.map((v) => <option key={v.url} value={v.url}>{v.folder}/{v.name} ({v.duration.toFixed(1)}s)</option>)}
                </select>
              )}
            </div>
          )}

          {activeSeg && (
            <div className="section">
              <div className="section-title">
                <span>Scene & Template Images</span>
                <button className="icon-btn" title="Refresh doomsday_images folder" onClick={refreshLibrary}><RefreshCw size={11} /></button>
              </div>
              <div className="field">
                <span>Scene Backdrop (from folder)</span>
                <select value={scenePlateLayer?.image?.url || ""} onChange={(e) => applyLibToTarget(e.target.value, "scene")}>
                  <option value="">— Pick scene image —</option>
                  {["doomsday_images", "uploads", "cutouts"].map((grp) => {
                    const list = libImages.filter((i) => i.folder === grp);
                    if (!list.length) return null;
                    return (
                      <optgroup key={grp} label={grp}>
                        {list.map((i) => <option key={`${grp}-${i.url}`} value={i.url}>{i.name}</option>)}
                      </optgroup>
                    );
                  })}
                </select>
              </div>
              <div className="field">
                <span>Template Cutout / Hero Image</span>
                <select value={segImgLayer?.image?.url || ""} onChange={(e) => applyLibToTarget(e.target.value, "cutout")}>
                  <option value="">— Pick cutout / image —</option>
                  {["cutouts", "doomsday_images", "uploads"].map((grp) => {
                    const list = libImages.filter((i) => i.folder === grp);
                    if (!list.length) return null;
                    return (
                      <optgroup key={grp} label={grp}>
                        {list.map((i) => <option key={`${grp}-${i.url}`} value={i.url}>{i.name}{i.cutoutUrl && grp !== "cutouts" ? " (cutout ready)" : ""}</option>)}
                      </optgroup>
                    );
                  })}
                </select>
              </div>
              <div className="field-row" style={{ alignItems: "center" }}>
                <label className="chk">
                  <input type="checkbox" checked={removeBgOnUpload} onChange={(e) => setRemoveBgOnUpload(e.target.checked)} />
                  Remove BG
                </label>
                <select value={cutoutModel} onChange={(e) => setCutoutModel(e.target.value)}>
                  <option value="u2net_human_seg">human (best)</option>
                  <option value="silueta">silueta (fast)</option>
                  <option value="u2netp">u2netp (tiny)</option>
                  <option value="isnet-general-use">isnet (detail)</option>
                </select>
              </div>
              <input
                ref={imgInputRef}
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.svg,.bmp,.gif"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) handleUploadIntoBeat(f);
                }}
              />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <button disabled={imgBusy} style={{ flex: 1, justifyContent: "center" }} onClick={() => imgInputRef.current?.click()}>
                  <ImagePlus size={13} /> {segImgLayer ? "Upload New" : "Upload Image"}
                </button>
                {segImgLayer && (
                  <button onClick={() => selectLayer(segImgLayer.id)}>Edit / Resize</button>
                )}
                {scenePlateLayer && (
                  <button onClick={() => selectLayer(scenePlateLayer.id)}>Edit Scene</button>
                )}
              </div>
              {activeTpl?.reference?.videoUrl && (
                <button style={{ justifyContent: "center" }} onClick={() => setShowRefModal(true)}>
                  <Film size={13} /> Watch Reference ({activeTpl.reference.start.toFixed(1)}–{activeTpl.reference.end.toFixed(1)}s)
                </button>
              )}
            </div>
          )}
          <div className="section">
            <div className="section-title">Canvas Palette</div>
            <div className="field-row">
              <div className="field"><span>BG Center</span><input type="color" value={project.palette.bgCenter} onChange={(e) => setPalette({ bgCenter: e.target.value })} /></div>
              <div className="field"><span>BG Edge</span><input type="color" value={project.palette.bgEdge} onChange={(e) => setPalette({ bgEdge: e.target.value })} /></div>
              <div className="field"><span>Accent</span><input type="color" value={project.palette.accent} onChange={(e) => setPalette({ accent: e.target.value })} /></div>
              <div className="field"><span>Ink</span><input type="color" value={project.palette.ink} onChange={(e) => setPalette({ ink: e.target.value })} /></div>
            </div>
          </div>
          <div className="section">
            <div className="section-title">Tips</div>
            <p className="hint">• Click any text, shape, image, or arrow on the stage to edit it.</p>
            <p className="hint">• Drag to move, corner square to resize, yellow dot to rotate.</p>
            <p className="hint">• Shift+Click multiple layers in the Layers tab → Compound to move & animate together.</p>
            <p className="hint">• Use the ◆ buttons inside the Inspector to drop keyframes at the current playhead time.</p>
          </div>
        </div>
        {hiddenVideoInput}
        {refModal}
      </aside>
    );
  }

  const upd = (fn: Parameters<typeof updateLayer>[2]) => updateLayer(activeSeg.id, selected.id, fn, false);
  const localT = Math.max(0, Math.min(1, (currentTime - activeSeg.start) / Math.max(0.05, activeSeg.end - activeSeg.start)));
  const evaluated = evaluateLayerAtTime(selected, localT);
  const hasKf = (prop: string) => (selected.keyframes[prop] || []).some((k) => Math.abs(k.t - localT) < 0.025);
  const kf = (prop: string, val: number) => {
    const act = toggleKeyframeAtCurrent(activeSeg.id, selected.id, prop, val, "snappy");
    setStatus(act === "added" ? `Added ${prop} keyframe at t=${localT.toFixed(2)}` : `Removed ${prop} keyframe`);
  };

  const otherLayers = flattenLayers(activeSeg.layers).filter((l) => l.id !== selected.id && l.type !== "arrow");

  return (
    <aside className="panel right">
      {stickyBar}
      <div className="panel-scroll">
        <CollapsibleSection
          title={`${selected.type.toUpperCase()} Layer (z:${selected.zIndex})`}
          defaultOpen={true}
          onReset={() => upd((l) => ({ ...l, blur: 0, transform: { ...l.transform, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 } }))}
        >
          <button
            className="kf-btn"
            style={{ justifyContent: "center" }}
            onClick={() => addAllTransformKeyframesAtCurrent(activeSeg.id, selected.id, evaluated.transform, evaluated.blur)}
          >
            <Diamond size={10} /> + Keyframe All @ {localT.toFixed(2)}
          </button>
          {activeTpl?.reference?.videoUrl && (
            <button style={{ justifyContent: "center" }} onClick={() => setShowRefModal(true)}>
              <Film size={12} /> Watch Reference ({activeTpl.reference.start.toFixed(1)}–{activeTpl.reference.end.toFixed(1)}s)
            </button>
          )}
          <input type="text" value={selected.name} onChange={(e) => upd((l) => ({ ...l, name: e.target.value }))} />
          <div className="field-row">
            <div className="field">
              <span style={{ display: "flex", justifyContent: "space-between" }}>
                X <button className={`kf-btn ${hasKf("x") ? "on" : ""}`} title="Add/remove X keyframe at playhead" onClick={() => kf("x", evaluated.transform.x)}><Diamond size={9} fill={hasKf("x") ? "currentColor" : "none"} /></button>
              </span>
              <input type="number" step="0.01" value={selected.transform.x} onChange={(e) => {
                const nv = Number(e.target.value);
                upd((l) => {
                  const dx = nv - l.transform.x;
                  const nextKf = { ...l.keyframes };
                  if (nextKf.x?.length) nextKf.x = nextKf.x.map((k) => ({ ...k, value: Number((k.value + dx).toFixed(4)) }));
                  return { ...l, transform: { ...l.transform, x: nv }, keyframes: nextKf };
                });
              }} />
            </div>
            <div className="field">
              <span style={{ display: "flex", justifyContent: "space-between" }}>
                Y <button className={`kf-btn ${hasKf("y") ? "on" : ""}`} title="Add/remove Y keyframe at playhead" onClick={() => kf("y", evaluated.transform.y)}><Diamond size={9} fill={hasKf("y") ? "currentColor" : "none"} /></button>
              </span>
              <input type="number" step="0.01" value={selected.transform.y} onChange={(e) => {
                const nv = Number(e.target.value);
                upd((l) => {
                  const dy = nv - l.transform.y;
                  const nextKf = { ...l.keyframes };
                  if (nextKf.y?.length) nextKf.y = nextKf.y.map((k) => ({ ...k, value: Number((k.value + dy).toFixed(4)) }));
                  return { ...l, transform: { ...l.transform, y: nv }, keyframes: nextKf };
                });
              }} />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <span style={{ display: "flex", justifyContent: "space-between" }}>
                Scale <button className={`kf-btn ${hasKf("scaleX") ? "on" : ""}`} title="Add/remove Scale keyframe at playhead" onClick={() => { kf("scaleX", evaluated.transform.scaleX); kf("scaleY", evaluated.transform.scaleY); }}><Diamond size={9} fill={hasKf("scaleX") ? "currentColor" : "none"} /></button>
              </span>
              <input type="number" step="0.05" value={selected.transform.scaleX} onChange={(e) => {
                const v = Math.max(0.05, Number(e.target.value));
                upd((l) => {
                  const ratio = l.transform.scaleX > 0.01 ? v / l.transform.scaleX : 1;
                  const nextKf = { ...l.keyframes };
                  if (nextKf.scaleX?.length) nextKf.scaleX = nextKf.scaleX.map((k) => ({ ...k, value: Number(Math.max(0.05, k.value * ratio).toFixed(3)) }));
                  if (nextKf.scaleY?.length) nextKf.scaleY = nextKf.scaleY.map((k) => ({ ...k, value: Number(Math.max(0.05, k.value * ratio).toFixed(3)) }));
                  return { ...l, transform: { ...l.transform, scaleX: v, scaleY: v }, keyframes: nextKf };
                });
              }} />
            </div>
            <div className="field">
              <span style={{ display: "flex", justifyContent: "space-between" }}>
                Rotate° <button className={`kf-btn ${hasKf("rotation") ? "on" : ""}`} title="Add/remove Rotation keyframe at playhead" onClick={() => kf("rotation", evaluated.transform.rotation)}><Diamond size={9} fill={hasKf("rotation") ? "currentColor" : "none"} /></button>
              </span>
              <input type="number" step="1" value={selected.transform.rotation} onChange={(e) => upd((l) => ({ ...l, transform: { ...l.transform, rotation: Number(e.target.value) } }))} />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <span style={{ display: "flex", justifyContent: "space-between" }}>
                Opacity <button className={`kf-btn ${hasKf("opacity") ? "on" : ""}`} title="Add/remove Opacity keyframe at playhead" onClick={() => kf("opacity", evaluated.transform.opacity)}><Diamond size={9} fill={hasKf("opacity") ? "currentColor" : "none"} /></button>
              </span>
              <input type="range" min={0} max={1} step={0.02} value={selected.transform.opacity} onChange={(e) => upd((l) => ({ ...l, transform: { ...l.transform, opacity: Number(e.target.value) } }))} />
            </div>
            <div className="field">
              <span style={{ display: "flex", justifyContent: "space-between" }}>
                Blur <button className={`kf-btn ${hasKf("blur") ? "on" : ""}`} title="Add/remove Blur keyframe at playhead" onClick={() => kf("blur", evaluated.blur)}><Diamond size={9} fill={hasKf("blur") ? "currentColor" : "none"} /></button>
              </span>
              <input type="range" min={0} max={30} step={0.5} value={selected.blur} onChange={(e) => upd((l) => ({ ...l, blur: Number(e.target.value) }))} />
            </div>
          </div>
          <div className="field-row">
            <div className="field"><span>In (0–1)</span><input type="number" min={0} max={1} step={0.02} value={selected.start} onChange={(e) => upd((l) => ({ ...l, start: Number(e.target.value) }))} /></div>
            <div className="field"><span>Out (0–1)</span><input type="number" min={0} max={1} step={0.02} value={selected.end} onChange={(e) => upd((l) => ({ ...l, end: Number(e.target.value) }))} /></div>
          </div>
        </CollapsibleSection>

        {selected.type === "text" && selected.text && (
          <div className="section">
            <div className="section-title">Typography</div>
            <textarea rows={2} value={selected.text.content} onChange={(e) => upd((l) => ({ ...l, text: { ...l.text!, content: e.target.value } }))} />
            <div className="field">
              <span>Font Family</span>
              <select value={selected.text.fontFamily} onChange={(e) => upd((l) => ({ ...l, text: { ...l.text!, fontFamily: e.target.value } }))}>
                {fonts.map((f) => <option key={f.family} value={f.family}>{f.family}</option>)}
              </select>
            </div>
            <div className="field-row">
              <div className="field"><span>Size</span><input type="number" step="0.005" min={0.015} max={0.35} value={selected.text.fontSize} onChange={(e) => upd((l) => ({ ...l, text: { ...l.text!, fontSize: Number(e.target.value) } }))} /></div>
              <div className="field"><span>Weight</span><select value={selected.text.fontWeight} onChange={(e) => upd((l) => ({ ...l, text: { ...l.text!, fontWeight: Number(e.target.value) } }))}>{[400, 500, 600, 700, 800, 900].map((w) => <option key={w} value={w}>{w}</option>)}</select></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Color</span><input type="color" value={selected.text.color} onChange={(e) => upd((l) => ({ ...l, text: { ...l.text!, color: e.target.value } }))} /></div>
              <div className="field"><span>Transform</span><select value={selected.text.textTransform} onChange={(e) => upd((l) => ({ ...l, text: { ...l.text!, textTransform: e.target.value as "none" | "uppercase" | "lowercase" } }))}><option value="none">None</option><option value="uppercase">UPPER</option><option value="lowercase">lower</option></select></div>
            </div>
            <div className="field-row">
              <label className="chk"><input type="checkbox" checked={selected.text.fontStyle === "italic"} onChange={(e) => upd((l) => ({ ...l, text: { ...l.text!, fontStyle: e.target.checked ? "italic" : "normal" } }))} /> Italic</label>
              <label className="chk"><input type="checkbox" checked={selected.text.underline} onChange={(e) => upd((l) => ({ ...l, text: { ...l.text!, underline: e.target.checked } }))} /> Underline</label>
            </div>
            <label className="chk">
              <input type="checkbox" checked={!!selected.text.backgroundColor} onChange={(e) => upd((l) => ({ ...l, text: { ...l.text!, backgroundColor: e.target.checked ? project.palette.accent : null } }))} />
              Highlight Pill Background
            </label>
          </div>
        )}

        {selected.type === "shape" && selected.shape && (
          <div className="section">
            <div className="section-title">Shape</div>
            <div className="field-row">
              <div className="field">
                <span>Kind</span>
                <select value={selected.shape.kind} onChange={(e) => upd((l) => ({ ...l, shape: { ...l.shape!, kind: e.target.value as ShapeKind } }))}>
                  <option value="rect">Square / Rect</option>
                  <option value="circle">Circle</option>
                  <option value="triangle">Triangle</option>
                  <option value="line">Line</option>
                  <option value="zigzag">Zigzag</option>
                  <option value="bracket">Corner Bracket</option>
                </select>
              </div>
              <div className="field"><span>Fill</span><input type="color" value={selected.shape.fill === "none" ? "#FFE100" : selected.shape.fill} onChange={(e) => upd((l) => ({ ...l, shape: { ...l.shape!, fill: e.target.value } }))} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Width</span><input type="number" step="0.02" value={selected.shape.width} onChange={(e) => upd((l) => ({ ...l, shape: { ...l.shape!, width: Number(e.target.value) } }))} /></div>
              <div className="field"><span>Height</span><input type="number" step="0.02" value={selected.shape.height} onChange={(e) => upd((l) => ({ ...l, shape: { ...l.shape!, height: Number(e.target.value) } }))} /></div>
            </div>
            <div className="field"><span>Corner Radius</span><input type="range" min={0} max={0.25} step={0.01} value={selected.shape.cornerRadius} onChange={(e) => upd((l) => ({ ...l, shape: { ...l.shape!, cornerRadius: Number(e.target.value) } }))} /></div>
          </div>
        )}

        {selected.type === "image" && selected.image && (() => {
          const matchedAsset = selected.image.assetId
            ? assets.find((a) => a.assetId === selected.image!.assetId)
            : null;
          const origLibUrl =
            matchedAsset?.url && (matchedAsset.url.startsWith("/media/uploads/") || matchedAsset.url.startsWith("/media/doomsday/"))
              ? matchedAsset.url
              : (selected.image.url.startsWith("/media/uploads/") || selected.image.url.startsWith("/media/doomsday/"))
                ? selected.image.url
                : null;
          return (
            <div className="section">
              <div className="section-title">
                <span>Image & Cutout</span>
                <button className="icon-btn" title="Refresh folder list" onClick={refreshLibrary}><RefreshCw size={11} /></button>
              </div>
              <div className="field">
                <span>Replace from Folder</span>
                <select
                  value={selected.image.url || ""}
                  onChange={(e) => {
                    const u = e.target.value;
                    if (!u) return;
                    upd((l) => ({ ...l, visible: true, image: { ...l.image!, url: u } }));
                    setStatus(`Replaced with ${u.split("/").pop()}`);
                  }}
                >
                  <option value="">— Choose image —</option>
                  {["doomsday_images", "cutouts", "uploads"].map((grp) => {
                    const list = libImages.filter((i) => i.folder === grp);
                    if (!list.length) return null;
                    return (
                      <optgroup key={grp} label={grp}>
                        {list.map((i) => <option key={`${grp}-${i.url}`} value={i.url}>{i.name}</option>)}
                      </optgroup>
                    );
                  })}
                </select>
              </div>
              <input
                ref={imgInputRef}
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.svg,.bmp,.gif"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) handleUploadIntoBeat(f, selected.id);
                }}
              />
              <div style={{ display: "flex", gap: 6 }}>
                <button disabled={imgBusy} style={{ flex: 1, justifyContent: "center" }} onClick={() => imgInputRef.current?.click()}>
                  <ImagePlus size={12} /> {selected.image.url ? "Upload Replace" : "Upload Image"}
                </button>
                {selected.image.url && (
                  <button
                    className="icon-btn danger"
                    title="Remove optional image from template"
                    onClick={() => clearSegmentImage(activeSeg.id, selected.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
              <div className="field">
                <span style={{ display: "flex", justifyContent: "space-between" }}>
                  Scale <span>{Math.round(selected.transform.scaleX * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={0.1}
                  max={2.4}
                  step={0.05}
                  value={selected.transform.scaleX}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    upd((l) => {
                      const ratio = l.transform.scaleX > 0.01 ? v / l.transform.scaleX : 1;
                      const nextKf = { ...l.keyframes };
                      if (nextKf.scaleX?.length) nextKf.scaleX = nextKf.scaleX.map((k) => ({ ...k, value: Number(Math.max(0.05, k.value * ratio).toFixed(3)) }));
                      if (nextKf.scaleY?.length) nextKf.scaleY = nextKf.scaleY.map((k) => ({ ...k, value: Number(Math.max(0.05, k.value * ratio).toFixed(3)) }));
                      return { ...l, transform: { ...l.transform, scaleX: v, scaleY: v }, keyframes: nextKf };
                    });
                  }}
                />
              </div>
              <div className="field-row">
                <div className="field">
                  <span>Width ({selected.image.width.toFixed(2)})</span>
                  <input type="range" min={0.1} max={1.8} step={0.02} value={selected.image.width} onChange={(e) => upd((l) => ({ ...l, image: { ...l.image!, width: Number(e.target.value) } }))} />
                </div>
                <div className="field">
                  <span>Height ({selected.image.height.toFixed(2)})</span>
                  <input type="range" min={0.1} max={1.8} step={0.02} value={selected.image.height} onChange={(e) => upd((l) => ({ ...l, image: { ...l.image!, height: Number(e.target.value) } }))} />
                </div>
              </div>
              <div className="field-row">
                <div className="field">
                  <span>Fit</span>
                  <select value={selected.image.fit} onChange={(e) => upd((l) => ({ ...l, image: { ...l.image!, fit: e.target.value as "contain" | "cover" } }))}>
                    <option value="contain">Contain</option>
                    <option value="cover">Cover</option>
                  </select>
                </div>
                <div className="field">
                  <span>BG Model</span>
                  <select value={cutoutModel} onChange={(e) => setCutoutModel(e.target.value)}>
                    <option value="u2net_human_seg">human (best)</option>
                    <option value="silueta">silueta</option>
                    <option value="u2netp">u2netp</option>
                    <option value="isnet-general-use">isnet</option>
                  </select>
                </div>
              </div>
              <div className="field-row">
                <label className="chk"><input type="checkbox" checked={selected.image.grayscale} onChange={(e) => upd((l) => ({ ...l, image: { ...l.image!, grayscale: e.target.checked } }))} /> Monochrome</label>
                <label className="chk"><input type="checkbox" checked={selected.image.halftone} onChange={(e) => upd((l) => ({ ...l, image: { ...l.image!, halftone: e.target.checked } }))} /> High-Contrast</label>
                <label className="chk"><input type="checkbox" checked={selected.image.flipX} onChange={(e) => upd((l) => ({ ...l, image: { ...l.image!, flipX: e.target.checked } }))} /> Flip X</label>
                <label className="chk"><input type="checkbox" checked={removeBgOnUpload} onChange={(e) => setRemoveBgOnUpload(e.target.checked)} /> Auto Cutout</label>
              </div>
              {matchedAsset?.cutoutUrl && (
                <label className="chk">
                  <input
                    type="checkbox"
                    checked={selected.image.url === matchedAsset.cutoutUrl}
                    onChange={(e) => {
                      const useCut = e.target.checked;
                      updateAsset(matchedAsset.assetId, { useCutout: useCut });
                      upd((l) => ({
                        ...l,
                        image: { ...l.image!, url: useCut ? matchedAsset.cutoutUrl! : matchedAsset.url },
                      }));
                    }}
                  />
                  Use background-removed cutout
                </label>
              )}
              <button
                disabled={vidBusy}
                onClick={() => {
                  vidTargetRef.current = { mode: "replace", layerId: selected.id };
                  vidInputRef.current?.click();
                }}
              >
                <Film size={12} /> Replace with Video
              </button>
              <button
                disabled={imgBusy || !backendOnline || !origLibUrl}
                onClick={async () => {
                  if (!origLibUrl) return;
                  setImgBusy(true);
                  try {
                    setStatus(`Running cutout (${cutoutModel})...`);
                    const cut = await api.removeBgLibrary(origLibUrl, cutoutModel);
                    if (matchedAsset) updateAsset(matchedAsset.assetId, { cutoutUrl: cut, useCutout: true });
                    upd((l) => ({ ...l, image: { ...l.image!, url: cut, fit: "contain" } }));
                    refreshLibrary();
                    setStatus(`Cutout ready (${cutoutModel})`);
                  } catch (e: unknown) {
                    setStatus(String(e));
                  } finally {
                    setImgBusy(false);
                  }
                }}
              >
                {imgBusy ? "Removing BG..." : `Remove BG (${cutoutModel})`}
              </button>
              {renderFilterSection(selected.image, (patch) =>
                upd((l) => ({ ...l, image: { ...l.image!, ...patch } }))
              )}
            </div>
          );
        })()}

        {selected.type === "video" && selected.video && (
          <div className="section">
            <div className="section-title">
              <span>Video Layer</span>
              <button className="icon-btn" title="Refresh video library" onClick={refreshLibrary}><RefreshCw size={11} /></button>
            </div>
            {libVideos.length > 0 && (
              <div className="field">
                <span>Replace from Library</span>
                <select
                  value={selected.video.url}
                  onChange={(e) => {
                    const v = libVideos.find((x) => x.url === e.target.value);
                    if (v) upd((l) => ({ ...l, name: v.name, video: { ...l.video!, url: v.url, name: v.name, sourceStart: 0, sourceEnd: v.duration || null, sourceDuration: v.duration || null } }));
                  }}
                >
                  {libVideos.map((v) => <option key={v.url} value={v.url}>{v.folder}/{v.name} ({v.duration.toFixed(1)}s)</option>)}
                </select>
              </div>
            )}
            <div className="field-row">
              <button disabled={vidBusy} onClick={() => { vidTargetRef.current = { mode: "replace", layerId: selected.id }; vidInputRef.current?.click(); }}>
                <Film size={12} /> Replace Video
              </button>
              <button onClick={() => toggleVideoBackground(activeSeg.id, selected.id)}>
                {selected.video.isBackground ? "Make Overlay" : "Set as BG"}
              </button>
            </div>
            <div className="field-row">
              <button onClick={() => splitVideoLayerAt(activeSeg.id, selected.id, currentTime)}>
                <Scissors size={12} /> Split @ {currentTime.toFixed(1)}s
              </button>
              <button
                onClick={() => {
                  const fallback = libImages[0]?.url || "";
                  if (fallback) replaceVideoWithImage(activeSeg.id, selected.id, fallback);
                  else setStatus("Upload an image in the library first to switch back.");
                }}
              >
                <ImagePlus size={12} /> To Image
              </button>
            </div>
            <div className="field-row">
              <div className="field">
                <span>Trim In (s)</span>
                <input type="number" step="0.1" min={0} value={selected.video.sourceStart} onChange={(e) => upd((l) => ({ ...l, video: { ...l.video!, sourceStart: Math.max(0, Number(e.target.value)) } }))} />
              </div>
              <div className="field">
                <span>Trim Out (s)</span>
                <input type="number" step="0.1" min={0.1} value={selected.video.sourceEnd ?? ""} placeholder="auto" onChange={(e) => upd((l) => ({ ...l, video: { ...l.video!, sourceEnd: e.target.value ? Math.max(0.1, Number(e.target.value)) : null } }))} />
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <span>Width ({selected.video.width.toFixed(2)})</span>
                <input type="range" min={0.1} max={1.6} step={0.02} value={selected.video.width} onChange={(e) => upd((l) => ({ ...l, video: { ...l.video!, width: Number(e.target.value) } }))} />
              </div>
              <div className="field">
                <span>Height ({selected.video.height.toFixed(2)})</span>
                <input type="range" min={0.1} max={1.6} step={0.02} value={selected.video.height} onChange={(e) => upd((l) => ({ ...l, video: { ...l.video!, height: Number(e.target.value) } }))} />
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <span>Fit</span>
                <select value={selected.video.fit} onChange={(e) => upd((l) => ({ ...l, video: { ...l.video!, fit: e.target.value as "cover" | "contain" } }))}>
                  <option value="cover">Cover</option>
                  <option value="contain">Contain</option>
                </select>
              </div>
              <div className="field">
                <span>Speed ({selected.video.playbackRate}×)</span>
                <input type="number" step="0.25" min={0.25} max={4} value={selected.video.playbackRate} onChange={(e) => upd((l) => ({ ...l, video: { ...l.video!, playbackRate: Math.max(0.25, Math.min(4, Number(e.target.value))) } }))} />
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <span>Brightness ({selected.video.brightness.toFixed(2)})</span>
                <input type="range" min={0.2} max={1.8} step={0.05} value={selected.video.brightness} onChange={(e) => upd((l) => ({ ...l, video: { ...l.video!, brightness: Number(e.target.value) } }))} />
              </div>
              <div className="field">
                <span>Contrast ({selected.video.contrast.toFixed(2)})</span>
                <input type="range" min={0.4} max={2.0} step={0.05} value={selected.video.contrast} onChange={(e) => upd((l) => ({ ...l, video: { ...l.video!, contrast: Number(e.target.value) } }))} />
              </div>
            </div>
            <div className="field">
              <span style={{ display: "flex", justifyContent: "space-between" }}>
                Volume <span>{Math.round((selected.video.volume ?? 1) * 100)}%</span>
              </span>
              <input type="range" min={0} max={1} step={0.05} value={selected.video.volume ?? 1} onChange={(e) => upd((l) => ({ ...l, video: { ...l.video!, volume: Number(e.target.value) } }))} />
            </div>
            <div className="field-row">
              <label className="chk"><input type="checkbox" checked={selected.video.muted} onChange={(e) => upd((l) => ({ ...l, video: { ...l.video!, muted: e.target.checked } }))} /> Mute</label>
              <label className="chk"><input type="checkbox" checked={selected.video.loop} onChange={(e) => upd((l) => ({ ...l, video: { ...l.video!, loop: e.target.checked } }))} /> Loop</label>
              <label className="chk"><input type="checkbox" checked={selected.video.flipX} onChange={(e) => upd((l) => ({ ...l, video: { ...l.video!, flipX: e.target.checked } }))} /> Flip X</label>
            </div>
            {renderFilterSection(selected.video, (patch) =>
              upd((l) => ({ ...l, video: { ...l.video!, ...patch } }))
            )}
          </div>
        )}

        {selected.type === "arrow" && selected.arrow && (
          <div className="section">
            <div className="section-title">Smart Arrow Link</div>
            <div className="field">
              <span>From Layer</span>
              <select value={selected.arrow.fromLayerId} onChange={(e) => upd((l) => ({ ...l, arrow: { ...l.arrow!, fromLayerId: e.target.value } }))}>
                {otherLayers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </div>
            <div className="field">
              <span>To Layer</span>
              <select value={selected.arrow.toLayerId} onChange={(e) => upd((l) => ({ ...l, arrow: { ...l.arrow!, toLayerId: e.target.value } }))}>
                {otherLayers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </div>
            <div className="field-row">
              <div className="field">
                <span>From Side</span>
                <select value={selected.arrow.fromAnchor} onChange={(e) => upd((l) => ({ ...l, arrow: { ...l.arrow!, fromAnchor: e.target.value as AnchorSide } }))}>
                  {["top", "bottom", "left", "right", "center"].map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </div>
              <div className="field">
                <span>To Side</span>
                <select value={selected.arrow.toAnchor} onChange={(e) => upd((l) => ({ ...l, arrow: { ...l.arrow!, toAnchor: e.target.value as AnchorSide } }))}>
                  {["top", "bottom", "left", "right", "center"].map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <span>Style</span>
                <select value={selected.arrow.style} onChange={(e) => upd((l) => ({ ...l, arrow: { ...l.arrow!, style: e.target.value as "curved" | "straight" | "elbow" } }))}>
                  <option value="curved">Curved</option>
                  <option value="straight">Straight</option>
                  <option value="elbow">Elbow</option>
                </select>
              </div>
              <div className="field">
                <span>Head</span>
                <select value={selected.arrow.head} onChange={(e) => upd((l) => ({ ...l, arrow: { ...l.arrow!, head: e.target.value as "triangle" | "open" | "dot" | "none" } }))}>
                  <option value="triangle">Triangle</option>
                  <option value="open">Open</option>
                  <option value="dot">Dot</option>
                  <option value="none">None</option>
                </select>
              </div>
            </div>
            <div className="field-row">
              <div className="field"><span>Color</span><input type="color" value={selected.arrow.color} onChange={(e) => upd((l) => ({ ...l, arrow: { ...l.arrow!, color: e.target.value } }))} /></div>
              <div className="field"><span>Curve</span><input type="number" step="0.02" value={selected.arrow.curveOffset} onChange={(e) => upd((l) => ({ ...l, arrow: { ...l.arrow!, curveOffset: Number(e.target.value) } }))} /></div>
            </div>
            <button className="kf-btn" onClick={() => kf("drawProgress", selected.arrow!.drawProgress)}>
              <Diamond size={10} /> Keyframe Draw Progress
            </button>
          </div>
        )}

        <div className="section">
          <div className="section-title">Drop Shadow</div>
          <label className="chk">
            <input type="checkbox" checked={selected.shadow.enabled} onChange={(e) => upd((l) => ({ ...l, shadow: { ...l.shadow, enabled: e.target.checked } }))} />
            Enable shadow
          </label>
          {selected.shadow.enabled && (
            <div className="field-row">
              <div className="field"><span>Blur</span><input type="number" value={selected.shadow.blur} onChange={(e) => upd((l) => ({ ...l, shadow: { ...l.shadow, blur: Number(e.target.value) } }))} /></div>
              <div className="field"><span>Offset Y</span><input type="number" value={selected.shadow.offsetY} onChange={(e) => upd((l) => ({ ...l, shadow: { ...l.shadow, offsetY: Number(e.target.value) } }))} /></div>
            </div>
          )}
        </div>

        <div className="section">
          <div className="section-title">Quick Entrance Motion</div>
          <p className="hint">Edit exact keyframe curves in the bottom Timeline panel by clicking any yellow diamond ◆.</p>
          <EasingEditor
            value={((Object.values(selected.keyframes)[0]?.[0]?.easing) || "snappy") as EasingValue}
            onChange={(nextEasing) => {
              upd((l) => {
                const updated: typeof l.keyframes = {};
                for (const [prop, list] of Object.entries(l.keyframes)) {
                  updated[prop] = list.map((k, idx) => (idx === 0 ? { ...k, easing: nextEasing } : k));
                }
                return { ...l, keyframes: updated };
              });
            }}
          />
        </div>
      </div>
      {hiddenVideoInput}
      {refModal}
    </aside>
  );
};
