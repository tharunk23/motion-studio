import React, { useRef, useState } from "react";
import {
  ArrowRight, Circle, Eye, EyeOff, FileAudio, Film, ImagePlus, Layers,
  Lock, Play, Plus, Save, Scissors, Sparkles, Square, Trash2, Triangle, Type, Unlock, Upload,
} from "lucide-react";
import { buildLocalDraftSegments } from "../engine/templateEngine";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { Layer, PosterElementKey, TemplateDef, TranscriptCue } from "../types/scene";
import { ReferenceModal } from "./ReferenceModal";

export const LeftPanel: React.FC = () => {
  const [tab, setTab] = useState<"generate" | "templates" | "layers">("generate");
  const {
    project, templates, assets, fonts, activeSegmentId, selectedLayerIds, selectedPosterEl,
    backendOnline, geminiConfigured, setStatus, setProject, addTemplate, removeTemplate, addAsset, updateAsset,
    addFont, selectLayer, selectPosterEl, updateLayer, updatePosterConfig, deleteSelectedLayers, reorderLayerZ,
    addTextLayer, addShapeLayer, addArrowLayer, addImageLayerFromAsset, addVideoLayer,
    setSegmentImage, clearSegmentImage,
    compoundSelectedLayers, ungroupLayer, swapSegmentTemplate,
  } = useProjectStore();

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
  const [tplFilter, setTplFilter] = useState<"all" | "premium" | "custom" | "builtin">("all");
  const vidInputRef = useRef<HTMLInputElement>(null);
  const vidIsBgRef = useRef(false);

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
          audioUrl,
          audioName,
          audioDuration: audioDur,
          aspect: project.aspect,
          fps: project.fps,
          useGemini,
          geminiApiKey: geminiKey || undefined,
          palette: project.palette,
        });
        setProject(built, true);
        setStatus(`Generated ${built.segments.length} segments (${built.duration.toFixed(1)}s)`);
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

  const renderLayerRow = (l: Layer, isChild = false) => {
    const selected = selectedLayerIds.includes(l.id);
    return (
      <React.Fragment key={l.id}>
        <div
          className={`layer-row ${selected ? "selected" : ""} ${isChild ? "child" : ""}`}
          onClick={(e) => selectLayer(l.id, e.shiftKey || e.ctrlKey)}
        >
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
          <span className="layer-name">{l.name}</span>
          <span className="layer-badge">{l.type}</span>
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
        {l.type === "compound" && l.children?.map((c) => renderLayerRow(c, true))}
      </React.Fragment>
    );
  };

  const textLayersInSeg = activeSeg
    ? activeSeg.layers.flatMap((l) => (l.type === "compound" ? l.children : [l])).filter((l) => l.type === "text")
    : [];

  return (
    <aside className="panel">
      <div className="tab-bar">
        <button className={`tab-btn ${tab === "generate" ? "active" : ""}`} onClick={() => setTab("generate")}>
          <Sparkles size={13} /> Draft
        </button>
        <button className={`tab-btn ${tab === "templates" ? "active" : ""}`} onClick={() => setTab("templates")}>
          <Scissors size={13} /> Templates
        </button>
        <button className={`tab-btn ${tab === "layers" ? "active" : ""}`} onClick={() => setTab("layers")}>
          <Layers size={13} /> Layers
        </button>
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
              <div className="section-title">3. Optional Gemini Planner</div>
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
                <div style={{ display: "flex", gap: 3 }}>
                  {(["all", "premium", "custom", "builtin"] as const).map((k) => (
                    <button
                      key={k}
                      className={tplFilter === k ? "active" : ""}
                      style={{ padding: "2px 5px", fontSize: 9.5, textTransform: "capitalize" }}
                      onClick={() => setTplFilter(k)}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
              {templates
                .filter((t) =>
                  tplFilter === "all"
                    ? true
                    : tplFilter === "premium"
                      ? Boolean(t.isPremium)
                      : tplFilter === "custom"
                        ? Boolean(t.isCustom)
                        : !t.isCustom && !t.isPremium
                )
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
                    style={t.isPremium ? { borderColor: isCurrent ? "var(--accent)" : "rgba(225,29,46,0.55)", background: "linear-gradient(180deg, rgba(225,29,46,0.08), var(--bg-0))" } : undefined}
                  >
                    <div className="tpl-name" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <span>{t.name}</span>
                      {t.isPremium && (
                        <span style={{ fontSize: 9, padding: "1px 5px", borderRadius: 4, background: "rgba(225,29,46,0.22)", border: "1px solid #e11d2e", color: "#fda4af", fontWeight: 800 }}>
                          ★ PREMIUM
                        </span>
                      )}
                      {t.isCustom && !t.isPremium && (
                        <span style={{ fontSize: 9, padding: "1px 5px", borderRadius: 4, background: "#2a2815", border: "1px solid var(--accent)", color: "var(--accent)" }}>
                          CUSTOM
                        </span>
                      )}
                    </div>
                    {t.description && <div className="tpl-desc">{t.description}</div>}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, marginTop: 3 }}>
                      <span className="hint">
                        {t.category ? `${t.category} • ` : ""}{t.layers.length}L{hasImageSlot ? " • img slot" : ""}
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
                        const isSel = selectedPosterEl === pl.key;
                        return (
                          <div
                            key={pl.key}
                            className={`layer-row ${isSel ? "selected" : ""}`}
                            onClick={() => pl.selectable && selectPosterEl(pl.key)}
                            style={{ cursor: pl.selectable ? "pointer" : "default", opacity: isVisible ? 1 : 0.52 }}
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
              })() : (
                <>
                  <div className="section-title">
                    <span>Layer Stack ({activeSeg?.layers.length || 0})</span>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button
                        className="icon-btn"
                        title="Move forward"
                        disabled={!activeSeg || selectedLayerIds.length !== 1}
                        onClick={() => activeSeg && reorderLayerZ(activeSeg.id, selectedLayerIds[0], 5)}
                      >
                        ↑
                      </button>
                      <button
                        className="icon-btn"
                        title="Move backward"
                        disabled={!activeSeg || selectedLayerIds.length !== 1}
                        onClick={() => activeSeg && reorderLayerZ(activeSeg.id, selectedLayerIds[0], -5)}
                      >
                        ↓
                      </button>
                      <button className="icon-btn danger" disabled={!selectedLayerIds.length} onClick={deleteSelectedLayers}>
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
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
                        activeSeg.layers.find((l) => l.id === selectedLayerIds[0])?.type !== "compound"
                      }
                      onClick={() => activeSeg && ungroupLayer(activeSeg.id, selectedLayerIds[0])}
                    >
                      Ungroup
                    </button>
                  </div>
                  <div className="hint">Shift+Click layers to multi-select, then Compound to move/scale together.</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    {[...(activeSeg?.layers || [])]
                      .sort((a, b) => b.zIndex - a.zIndex)
                      .map((l) => renderLayerRow(l))}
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
      </div>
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
