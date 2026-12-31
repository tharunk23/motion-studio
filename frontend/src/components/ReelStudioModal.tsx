import React, { useEffect, useState } from "react";
import {
  CheckCircle2, Clapperboard, Copy, Eye, FolderSearch, Palette, Play,
  Plus, RefreshCw, ShieldCheck, Sparkles, SplitSquareHorizontal, Upload, X, AlertTriangle,
} from "lucide-react";
import { CAPTION_STYLE_OPTIONS } from "../engine/captions";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type {
  CaptionStyleKind, DirectorBeat, DirectorPlan, HopEffectItem, QAReport, TasteStyle,
} from "../types/scene";

type StudioTab = "director" | "hop" | "taste" | "checker" | "compare";

interface Props {
  initialTab?: StudioTab;
  initialQaUrl?: string;
  initialCompareEditedUrl?: string;
  onClose: () => void;
}

export const ReelStudioModal: React.FC<Props> = ({
  initialTab = "director",
  initialQaUrl = "",
  initialCompareEditedUrl = "",
  onClose,
}) => {
  const {
    project, activeSegmentId, backendOnline, setProject, setCaptions,
    addTextLayer, addShapeLayer, addSceneEffect, updateSegmentCamera, seekTo, setStatus,
  } = useProjectStore();

  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>("");

  // --- Shared media lists ---
  const [exportsList, setExportsList] = useState<Array<{ filename: string; url: string; downloadUrl: string; duration: number; width: number; height: number }>>([]);
  const [libVideos, setLibVideos] = useState<Array<{ name: string; url: string; duration: number; folder: string }>>([]);

  // --- Tab 1: Director (Stages 1, 2, 3) ---
  const [dirProjects, setDirProjects] = useState<Array<{ id: string; title: string; duration: number; beatsCount: number; planApproved: boolean; previewApproved: boolean }>>([]);
  const [activePlan, setActivePlan] = useState<DirectorPlan | null>(null);
  const [ingested, setIngested] = useState<any | null>(null);
  const [dirTitle, setDirTitle] = useState("My Poster Reel");
  const [whoWhat, setWhoWhat] = useState("Creator sharing one honest lesson");
  const [feeling, setFeeling] = useState("serious and hopeful, like a printed poster");
  const [accentColor, setAccentColor] = useState("#C9182F");
  const [lightRule, setLightRule] = useState("one strong light from above, deep shadows");
  const [colorRule, setColorRule] = useState("black and white, with one small red detail in each");
  const [grainRule, setGrainRule] = useState("35mm editorial grain, sharp 50mm lens feeling, matte printed book paper");
  const [useGeminiPlan, setUseGeminiPlan] = useState(false);
  const [previewResult, setPreviewResult] = useState<{ mode: string; filename: string; mediaUrl: string; downloadUrl: string; duration: number; stills: Array<{ index: number; t: number; url: string }> } | null>(null);

  // --- Tab 2: Hop Effects & Captions ---
  const [hopEffects, setHopEffects] = useState<HopEffectItem[]>([]);
  const [hopMoments, setHopMoments] = useState<string[]>([]);
  const [hopFilter, setHopFilter] = useState<string>("All");
  const [hopResources, setHopResources] = useState<{ sounds: any[]; fonts: any[]; logos: any[]; musicTip: string } | null>(null);
  const [promptCue, setPromptCue] = useState("focus");
  const [promptStart, setPromptStart] = useState("2.4");
  const [promptEnd, setPromptEnd] = useState("3.8");

  // --- Tab 3: Taste / Style Library ---
  const [styles, setStyles] = useState<TasteStyle[]>([]);
  const [selectedStyle, setSelectedStyle] = useState<TasteStyle | null>(null);
  const [ruleTime, setRuleTime] = useState("0:04");
  const [ruleText, setRuleText] = useState("");
  const [ruleNever, setRuleNever] = useState(true);
  const [refSheet, setRefSheet] = useState<{ sheetUrl: string; videoUrl: string } | null>(null);

  // --- Tab 4: Checker (0.5s QA) ---
  const [qaVideoUrl, setQaVideoUrl] = useState(initialQaUrl);
  const [qaRetranscribe, setQaRetranscribe] = useState(false);
  const [qaReport, setQaReport] = useState<QAReport | null>(null);

  // --- Tab 5: Compare (RAW vs EDITED) ---
  const [cmpRawUrl, setCmpRawUrl] = useState("");
  const [cmpEditedUrl, setCmpEditedUrl] = useState(initialCompareEditedUrl);
  const [cmpHeadline, setCmpHeadline] = useState("RAW vs EDITED");
  const [cmpLayout, setCmpLayout] = useState<"stacked" | "side_by_side">("stacked");
  const [cmpResult, setCmpResult] = useState<any | null>(null);

  const refreshLists = async () => {
    if (!backendOnline) return;
    try {
      const [exp, vids, dp, st] = await Promise.all([
        api.listExports(),
        api.listLibraryVideos(),
        api.listDirectorProjects(),
        api.listStyles(),
      ]);
      setExportsList(exp);
      setLibVideos(vids);
      setDirProjects(dp);
      setStyles(st);
      if (!selectedStyle && st.length > 0) setSelectedStyle(st[0]);
      if (!cmpEditedUrl && exp.length > 0) setCmpEditedUrl(exp[0].url);
      if (!qaVideoUrl && exp.length > 0) setQaVideoUrl(exp[0].url);
      if (!cmpRawUrl && vids.length > 0) setCmpRawUrl(vids[0].url);
    } catch {
      /* ignore transient fetch */
    }
  };

  useEffect(() => {
    refreshLists();
    api.getHopEffects().then((d) => {
      setHopEffects(d.effects || []);
      setHopMoments(d.moments || []);
      setHopResources(d.resources || null);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendOnline]);

  // --- Director Actions ---
  const handleIngestFile = async (file: File) => {
    setBusy(true);
    setMsg("Extracting audio (original untouched) + transcribing word timings + tracking speaker face...");
    try {
      const res = await api.directorIngest({ file, title: dirTitle });
      setIngested(res);
      setDirTitle(res.title || dirTitle);
      setCmpRawUrl(res.clipUrl || cmpRawUrl);
      setMsg(`Ingested "${res.clipName}" · ${res.words.length} words · ${res.duration.toFixed(1)}s · face track: ${res.faceTrack?.method}`);
    } catch (e: unknown) {
      setMsg(`Ingest error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleBuildPlan = async () => {
    if (!ingested?.words?.length) {
      setMsg("Upload a talking-head clip first (or build from current project transcript below).");
      return;
    }
    setBusy(true);
    setMsg("Building verbatim 1–3s Beat Plan Table...");
    try {
      const plan = await api.directorCreatePlan({
        title: dirTitle,
        whoWhat,
        feeling,
        accentColor,
        lightRule,
        colorRule,
        grainRule,
        words: ingested.words,
        duration: ingested.duration,
        clipPath: ingested.clipPath,
        clipUrl: ingested.clipUrl,
        audioUrl: ingested.audioUrl,
        audioPath: ingested.audioPath,
        faceTrack: ingested.faceTrack,
        editorNotes: ingested.editorNotes,
        useGemini: useGeminiPlan,
      });
      setActivePlan(plan);
      setPreviewResult(null);
      refreshLists();
      setMsg(`Stage 1 ready: ${plan.beats.length} beats. Review the table and click "OK — Approve Plan".`);
    } catch (e: unknown) {
      setMsg(`Plan error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleBuildPlanFromProject = async () => {
    const words = project.segments.flatMap((s) =>
      s.words && s.words.length ? s.words : s.text.split(/\s+/).filter(Boolean).map((w, i, arr) => ({
        word: w,
        start: Number((s.start + (i / arr.length) * (s.end - s.start)).toFixed(3)),
        end: Number((s.start + ((i + 1) / arr.length) * (s.end - s.start)).toFixed(3)),
      }))
    );
    if (!words.length) {
      setMsg("No words in current project yet.");
      return;
    }
    setBusy(true);
    try {
      const plan = await api.directorCreatePlan({
        title: project.title || dirTitle,
        whoWhat,
        feeling,
        accentColor,
        lightRule,
        colorRule,
        grainRule,
        words,
        duration: project.duration,
        audioUrl: project.audioUrl || "",
        useGemini: useGeminiPlan,
      });
      setActivePlan(plan);
      setPreviewResult(null);
      refreshLists();
      setMsg(`Built Stage 1 plan from active project (${plan.beats.length} beats).`);
    } catch (e: unknown) {
      setMsg(`Plan error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const updateBeatLocal = (idx: number, patch: Partial<DirectorBeat>) => {
    if (!activePlan) return;
    const nextBeats = activePlan.beats.map((b, i) => (i === idx ? { ...b, ...patch } : b));
    setActivePlan({ ...activePlan, beats: nextBeats });
  };

  const saveActivePlan = async (extra?: Partial<DirectorPlan>) => {
    if (!activePlan) return null;
    setBusy(true);
    try {
      const saved = await api.directorUpdatePlan(activePlan.id, {
        accentColor: activePlan.accentColor,
        lightRule: activePlan.lightRule,
        colorRule: activePlan.colorRule,
        grainRule: activePlan.grainRule,
        beats: activePlan.beats,
        planApproved: activePlan.planApproved,
        previewApproved: activePlan.previewApproved,
        ...extra,
      });
      setActivePlan(saved);
      setMsg("Saved plan & updated rule checks.");
      return saved;
    } catch (e: unknown) {
      setMsg(`Save error: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleApproveAndGeneratePrompts = async () => {
    const saved = await saveActivePlan({ planApproved: true });
    if (!saved) return;
    setBusy(true);
    try {
      await api.directorGeneratePrompts(saved.id);
      const fresh = await api.getDirectorProject(saved.id);
      setActivePlan(fresh);
      setMsg(`Plan approved! Generated ${fresh.prompts.length} book-consistent 9:16 image prompts.`);
    } catch (e: unknown) {
      setMsg(`Prompt error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleScanImages = async () => {
    if (!activePlan) return;
    setBusy(true);
    try {
      const res = await api.directorScanImages(activePlan.id);
      setActivePlan(res.plan);
      setMsg(`Scanned folder: bound ${res.bound} beat image(s) (${res.filesFound.length} file(s) found).`);
    } catch (e: unknown) {
      setMsg(`Scan error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleBeatImageUpload = async (filename: string, file: File) => {
    if (!activePlan) return;
    setBusy(true);
    try {
      const res = await api.directorUploadBeatImage(activePlan.id, filename, file);
      setActivePlan(res.plan);
      setMsg(`Uploaded & bound "${filename}"`);
    } catch (e: unknown) {
      setMsg(`Upload error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDirectorRender = async (previewFirst5s: boolean) => {
    if (!activePlan) return;
    setBusy(true);
    setMsg(previewFirst5s ? "Rendering first 5 seconds + 6 still frames..." : "Rendering full 1080×1920 @ 30fps Poster Reel with −14 LUFS audio...");
    try {
      const res = await api.directorRender(activePlan.id, {
        previewFirst5s,
        useSpeakerCutout: true,
        normalizeLoudness: true,
        fps: 30,
      });
      setPreviewResult(res);
      setQaVideoUrl(res.mediaUrl);
      setCmpEditedUrl(res.mediaUrl);
      refreshLists();
      setMsg(previewFirst5s ? `First 5s ready with 6 stills! Inspect frames below, then click OK to render full.` : `Full Poster Reel rendered: ${res.filename}`);
    } catch (e: unknown) {
      setMsg(`Render error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handlePushToStudio = async () => {
    if (!activePlan) return;
    setBusy(true);
    try {
      const proj = await api.directorToStudio(activePlan.id);
      setProject(proj, true);
      setStatus(`Loaded "${proj.title}" into Timeline with Poster Beat captions & restraint SFX!`);
      onClose();
    } catch (e: unknown) {
      setMsg(`Push error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  // --- Hop Effects Action ---
  const applyHopEffect = (fx: HopEffectItem) => {
    const act = fx.applyAction || {};
    const segId = activeSegmentId || project.segments[0]?.id;
    if (act.kind === "caption_style") {
      setCaptions({ enabled: true, style: act.captionStyle as CaptionStyleKind });
      setStatus(`Applied caption style "${fx.name}"`);
    } else if (act.kind === "camera_punch" && segId) {
      updateSegmentCamera(segId, { enabled: true, preset: "pushIn", zoom: act.zoom || 1.11 }, true);
      setStatus(`Applied Digital Zoom punch-in (${act.zoom || 1.11}×)`);
    } else if (act.kind === "scene_effect" && segId) {
      addSceneEffect(segId, {
        type: act.effectType,
        label: fx.name,
        category: "effect",
        enabled: true,
        intensity: act.intensity || 75,
        duration: 0.4,
      });
      setStatus(`Added "${fx.name}" effect to active segment`);
    } else if (act.kind === "backdrop_word" && segId) {
      addTextLayer(segId);
      setStatus(`Added backdrop word starter — place behind cutout speaker in Anton!`);
    } else if ((act.kind === "stamp_badge" || act.kind === "glass_card" || act.kind === "split_badge") && segId) {
      addShapeLayer(segId, "rect");
      addTextLayer(segId);
      setStatus(`Added "${fx.name}" starter layers to active segment`);
    } else {
      setMsg(`Copied concept for "${fx.name}". Open a segment to apply or copy the starter prompt below.`);
      return;
    }
    setMsg(`Applied "${fx.name}" to your active edit!`);
  };

  const renderPromptWithValues = (tpl: string) =>
    tpl
      .replace(/\{start\}/g, promptStart)
      .replace(/\{end\}/g, promptEnd)
      .replace(/\{cue\}/g, promptCue)
      .replace(/\{word\}/g, promptCue.toUpperCase())
      .replace(/\{phrase\}/g, promptCue);

  // --- Taste Style Actions ---
  const handleApplyStyleToProject = (st: TasteStyle) => {
    setAccentColor(st.accentColor);
    setLightRule(st.lightRule);
    setColorRule(st.colorRule);
    setGrainRule(st.grainLensRule);
    setCaptions({
      enabled: true,
      style: st.captionStyle,
      fontFamily: st.fontFamily,
      highlightColor: st.accentColor,
    });
    setMsg(`Applied "${st.name}" house style to captions & Director presets.`);
  };

  const handleSaveStyle = async () => {
    if (!selectedStyle) return;
    setBusy(true);
    try {
      const saved = await api.saveStyle(selectedStyle);
      setSelectedStyle(saved);
      refreshLists();
      setMsg(`Saved STYLE.md for "${saved.name}".`);
    } catch (e: unknown) {
      setMsg(`Style save error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleAppendRule = async () => {
    if (!selectedStyle || !ruleText.trim()) return;
    setBusy(true);
    try {
      const updated = await api.appendStyleRule(selectedStyle.id, ruleTime, ruleText, ruleNever);
      setSelectedStyle(updated);
      setRuleText("");
      refreshLists();
      setMsg(`Added learned rule to "${updated.name}" STYLE.md!`);
    } catch (e: unknown) {
      setMsg(`Rule error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  // --- QA Checker Action ---
  const handleRunQa = async () => {
    if (!qaVideoUrl) {
      setMsg("Select or upload a rendered MP4 to check.");
      return;
    }
    setBusy(true);
    setMsg("Sampling frame every 0.5s + checking loudness (ebur128), black/flash frames, safe zones, & duplicates...");
    try {
      const report = await api.runQaCheck({
        videoUrl: qaVideoUrl,
        directorProjectId: activePlan?.id,
        retranscribe: qaRetranscribe,
      });
      setQaReport(report);
      setMsg(`QA complete: ${report.summary.errors} error(s), ${report.summary.warnings} warning(s) across ${report.sampledFrames} frames.`);
    } catch (e: unknown) {
      setMsg(`QA error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleUploadQaFile = async (file: File) => {
    setBusy(true);
    setMsg("Uploading MP4 & running 0.5s Picky-Editor QA audit...");
    try {
      const res = await api.uploadAndCheckQa(file, activePlan?.id, qaRetranscribe);
      setQaReport(res);
      setQaVideoUrl(res.videoUrl);
      refreshLists();
      setMsg(`Audited "${file.name}": ${res.summary.errors} error(s), ${res.summary.warnings} warning(s).`);
    } catch (e: unknown) {
      setMsg(`QA upload error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  // --- Compare Action ---
  const handleRunCompare = async (previewOnly: boolean) => {
    if (!cmpRawUrl || !cmpEditedUrl) {
      setMsg("Pick both a RAW clip and an EDITED MP4.");
      return;
    }
    setBusy(true);
    setMsg(previewOnly ? "Generating 3 sync-check stills (start, middle, end)..." : "Rendering 1080×1920 RAW vs EDITED comparison MP4...");
    try {
      const res = await api.renderCompareReel({
        rawUrl: cmpRawUrl,
        editedUrl: cmpEditedUrl,
        headline: cmpHeadline,
        layout: cmpLayout,
        accent: accentColor,
        previewOnly,
      });
      setCmpResult(res);
      if (!previewOnly) refreshLists();
      setMsg(previewOnly ? "3 sync stills ready! Compare mouth positions before rendering full MP4." : `Comparison MP4 done: ${res.filename}`);
    } catch (e: unknown) {
      setMsg(`Compare error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const filteredHop = hopFilter === "All" ? hopEffects : hopEffects.filter((e) => e.moment === hopFilter);

  return (
    <div className="modal-backdrop" style={{ zIndex: 1200 }} onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: "min(1180px, 96vw)", height: "min(860px, 92vh)", display: "flex", flexDirection: "column", padding: 0, overflow: "hidden" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", borderBottom: "1px solid var(--border)", background: "var(--bg-1)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Clapperboard size={18} color="#f87171" />
            <strong style={{ fontSize: 15 }}>Reel Studio</strong>
            <span className="hint" style={{ fontSize: 11 }}>Plan → Book Prompts → 5s Gate → 0.5s QA → RAW vs EDITED + Hop Effects</span>
          </div>
          <button className="icon-btn" onClick={onClose}><X size={16} /></button>
        </div>

        {/* Navigation Tabs */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", borderBottom: "1px solid var(--border)", background: "var(--bg-0)" }}>
          {(
            [
              ["director", "1. Director", <Sparkles key="i" size={13} />],
              ["hop", "2. Hop Effects", <Play key="i" size={13} />],
              ["taste", "3. Taste / Style", <Palette key="i" size={13} />],
              ["checker", "4. Checker QA", <ShieldCheck key="i" size={13} />],
              ["compare", "5. RAW vs EDITED", <SplitSquareHorizontal key="i" size={13} />],
            ] as Array<[StudioTab, string, React.ReactNode]>
          ).map(([k, lbl, icon]) => (
            <button
              key={k}
              className={`tab-btn ${tab === k ? "active" : ""}`}
              style={{ padding: "10px 8px", fontSize: 12, fontWeight: 600 }}
              onClick={() => setTab(k)}
            >
              {icon} {lbl}
            </button>
          ))}
        </div>

        {msg && (
          <div style={{ padding: "7px 14px", fontSize: 11.5, background: "rgba(255,255,255,0.04)", borderBottom: "1px solid var(--border)", color: "#e5e7eb", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>{busy ? "⏳ " : ""}{msg}</span>
            <button className="icon-btn" style={{ padding: 2 }} onClick={() => setMsg("")}><X size={11} /></button>
          </div>
        )}

        {/* Body */}
        <div style={{ flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
          {!backendOnline && (
            <div style={{ padding: 10, borderRadius: 8, background: "rgba(245,158,11,0.12)", border: "1px solid rgba(245,158,11,0.4)", fontSize: 12, color: "#fcd34d" }}>
              Backend is offline — start FastAPI (`uvicorn main:app --port 8000`) to run Whisper ingest, FFmpeg Poster Reel rendering, 0.5s QA, and RAW vs EDITED export. (Hop Effects captions still work in Preview!)
            </div>
          )}

          {/* ================= TAB 1: DIRECTOR ================= */}
          {tab === "director" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {/* Saved Director Projects Picker */}
              {dirProjects.length > 0 && (
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span className="hint" style={{ fontSize: 11 }}>Saved Plans:</span>
                  {dirProjects.slice(0, 6).map((dp) => (
                    <button
                      key={dp.id}
                      style={{ fontSize: 11, padding: "4px 8px", borderColor: activePlan?.id === dp.id ? "#f87171" : undefined }}
                      onClick={async () => {
                        const loaded = await api.getDirectorProject(dp.id);
                        setActivePlan(loaded);
                        setMsg(`Loaded "${loaded.title}" (${loaded.beats.length} beats)`);
                      }}
                    >
                      {dp.title} ({dp.beatsCount}b){dp.planApproved ? " ✓" : ""}
                    </button>
                  ))}
                </div>
              )}

              {/* Step 1: Ingest Talking Clip */}
              <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12 }}>
                <div className="section-title">Stage 1 · Talking Clip & Brief (original file is never modified)</div>
                <div className="field-row" style={{ gridTemplateColumns: "1fr 1fr 120px" }}>
                  <div className="field">
                    <span>Who is talking and about what</span>
                    <input type="text" value={whoWhat} onChange={(e) => setWhoWhat(e.target.value)} />
                  </div>
                  <div className="field">
                    <span>Feeling</span>
                    <input type="text" value={feeling} onChange={(e) => setFeeling(e.target.value)} />
                  </div>
                  <div className="field">
                    <span>One Accent Colour</span>
                    <input type="color" value={accentColor} onChange={(e) => setAccentColor(e.target.value)} style={{ height: 32, width: "100%" }} />
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <label style={{ display: "contents" }}>
                    <input
                      type="file"
                      accept=".mp4,.mov,.mkv,.webm,.m4v"
                      style={{ display: "none" }}
                      onChange={(e) => e.target.files?.[0] && handleIngestFile(e.target.files[0])}
                    />
                    <button className="primary" disabled={busy || !backendOnline} onClick={(e) => (e.currentTarget.previousSibling as HTMLInputElement).click()}>
                      <Upload size={13} /> Upload Talking Clip
                    </button>
                  </label>
                  <button disabled={busy || !ingested || !backendOnline} onClick={handleBuildPlan} title={!ingested ? "Upload & finish transcribing a talking clip first" : "Build verbatim 1–3s Beat Plan Table"}>
                    <Sparkles size={13} /> Build Beat Plan Table
                  </button>
                  <button disabled={busy || !backendOnline} onClick={handleBuildPlanFromProject}>
                    Use Active Timeline Script
                  </button>
                  <label className="chk" style={{ fontSize: 11 }}>
                    <input type="checkbox" checked={useGeminiPlan} onChange={(e) => setUseGeminiPlan(e.target.checked)} />
                    Refine concrete photos w/ Gemini (if configured)
                  </label>
                </div>
                {!ingested && msg.toLowerCase().includes("ingest error") && (
                  <div style={{ fontSize: 11.5, color: "#fca5a5", background: "rgba(239,68,68,0.12)", border: "1px solid rgba(239,68,68,0.4)", borderRadius: 6, padding: "6px 10px" }}>
                    {msg}
                  </div>
                )}
                {!ingested && !busy && !msg.toLowerCase().includes("ingest error") && (
                  <div className="hint" style={{ fontSize: 10.5 }}>
                    Upload a talking clip above (or pick one in your Media bin) to unlock <strong>Build Beat Plan Table</strong>.
                  </div>
                )}
                {ingested && (
                  <div className="hint" style={{ fontSize: 11 }}>
                    Loaded: <strong>{ingested.clipName}</strong> · {ingested.duration.toFixed(1)}s · {ingested.words.length} words · {ingested.editorNotes?.fillers?.length || 0} filler(s) · {ingested.editorNotes?.longPauses?.length || 0} pause(s) · {ingested.editorNotes?.possibleRetakes?.length || 0} possible retake(s)
                  </div>
                )}
              </div>

              {/* Beat Plan Table + Rule Checks */}
              {activePlan && (
                <>
                  <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                      <div className="section-title" style={{ margin: 0 }}>
                        Beat Plan Table — Edit & Approve Before Generating Pictures ({activePlan.beats.length} beats)
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button disabled={busy} onClick={() => saveActivePlan()}>Re-check Rules</button>
                        <button className="primary" disabled={busy} onClick={handleApproveAndGeneratePrompts}>
                          <CheckCircle2 size={13} /> OK — Approve Plan & Write Book Prompts
                        </button>
                      </div>
                    </div>

                    {activePlan.validation && (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                        {activePlan.validation.checks.map((c) => (
                          <span
                            key={c.id}
                            title={c.detail}
                            style={{
                              fontSize: 10.5, padding: "3px 7px", borderRadius: 99,
                              background: c.ok ? "rgba(34,197,94,0.14)" : "rgba(245,158,11,0.15)",
                              border: `1px solid ${c.ok ? "rgba(34,197,94,0.45)" : "rgba(245,158,11,0.45)"}`,
                              color: c.ok ? "#86efac" : "#fcd34d",
                            }}
                          >
                            {c.ok ? "✓" : "⚠"} {c.label}
                          </span>
                        ))}
                      </div>
                    )}

                    <div style={{ overflowX: "auto", maxHeight: 310, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 6 }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                        <thead style={{ position: "sticky", top: 0, background: "var(--bg-1)", zIndex: 2 }}>
                          <tr>
                            {["#", "Time", "BG", "Words (verbatim)", "Key Word", "Concrete Picture (real photo)", "MOVE/HOLD", "Speaker", "Personal"].map((h) => (
                              <th key={h} style={{ padding: "6px 8px", textAlign: "left", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" }}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {activePlan.beats.map((b, i) => (
                            <tr key={b.index} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                              <td style={{ padding: "4px 8px" }}>{b.index}</td>
                              <td style={{ padding: "4px 8px", whiteSpace: "nowrap", fontFamily: "JetBrains Mono, monospace", fontSize: 10.5 }}>
                                {b.start.toFixed(1)}–{b.end.toFixed(1)}s
                              </td>
                              <td style={{ padding: "4px 6px" }}>
                                <select value={b.bgRole} style={{ fontSize: 10.5, padding: "2px 4px" }} onChange={(e) => updateBeatLocal(i, { bgRole: e.target.value as any })}>
                                  <option value="paper">Paper</option>
                                  <option value="black">Black</option>
                                  <option value="accent">Accent</option>
                                </select>
                              </td>
                              <td style={{ padding: "4px 8px", maxWidth: 210 }}>{b.words}</td>
                              <td style={{ padding: "4px 6px" }}>
                                <input type="text" value={b.keyWord} style={{ width: 96, fontSize: 11, padding: "2px 5px", color: activePlan.accentColor, fontWeight: 700 }} onChange={(e) => updateBeatLocal(i, { keyWord: e.target.value })} />
                              </td>
                              <td style={{ padding: "4px 6px" }}>
                                <input type="text" value={b.picture} style={{ width: 250, fontSize: 11, padding: "2px 5px" }} onChange={(e) => updateBeatLocal(i, { picture: e.target.value })} />
                              </td>
                              <td style={{ padding: "4px 6px" }}>
                                <select value={b.motion} style={{ fontSize: 10.5, padding: "2px 4px" }} onChange={(e) => updateBeatLocal(i, { motion: e.target.value as "MOVE" | "HOLD" })}>
                                  <option value="MOVE">MOVE</option>
                                  <option value="HOLD">HOLD</option>
                                </select>
                              </td>
                              <td style={{ padding: "4px 8px", textAlign: "center" }}>
                                <input type="checkbox" checked={b.showSpeaker} onChange={(e) => updateBeatLocal(i, { showSpeaker: e.target.checked })} />
                              </td>
                              <td style={{ padding: "4px 8px", textAlign: "center" }}>
                                <input type="checkbox" checked={b.isMostPersonal} onChange={(e) => updateBeatLocal(i, { isMostPersonal: e.target.checked, showSpeaker: e.target.checked ? true : b.showSpeaker })} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Stage 2: Book Image Prompts & Folder Binder */}
                  <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                      <div className="section-title" style={{ margin: 0 }}>
                        Stage 2 · Cohesive "Same Book" Image Prompts ({activePlan.prompts?.length || 0})
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        {activePlan.prompts?.length > 0 && (
                          <button
                            onClick={() => {
                              const all = activePlan.prompts.map((p) => `${p.number}. ${p.filename} (beats ${p.beats.join(", ")})\n${p.prompt}`).join("\n\n");
                              navigator.clipboard.writeText(all);
                              setMsg("Copied all numbered prompts + exact filenames to clipboard!");
                            }}
                          >
                            <Copy size={12} /> Copy All Prompts
                          </button>
                        )}
                        <button disabled={busy} onClick={handleScanImages}>
                          <FolderSearch size={12} /> Scan Drop-In Folder
                        </button>
                      </div>
                    </div>
                    <div className="field-row" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
                      <div className="field"><span>Same Light</span><input type="text" value={lightRule} onChange={(e) => { setLightRule(e.target.value); setActivePlan({ ...activePlan, lightRule: e.target.value }); }} /></div>
                      <div className="field"><span>Same Colours</span><input type="text" value={colorRule} onChange={(e) => { setColorRule(e.target.value); setActivePlan({ ...activePlan, colorRule: e.target.value }); }} /></div>
                      <div className="field"><span>Same Grain & Lens</span><input type="text" value={grainRule} onChange={(e) => { setGrainRule(e.target.value); setActivePlan({ ...activePlan, grainRule: e.target.value }); }} /></div>
                    </div>
                    <div className="hint" style={{ fontSize: 10.5 }}>
                      Drop-in folder: <code>{activePlan.imagesDir}</code> · Save each generated photo or phone photo using the exact filename below:
                    </div>
                    {activePlan.prompts?.length > 0 && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 240, overflowY: "auto" }}>
                        {activePlan.prompts.map((pr) => (
                          <div key={pr.filename} style={{ display: "grid", gridTemplateColumns: "62px 1fr auto", gap: 10, padding: 8, borderRadius: 6, border: "1px solid var(--border)", alignItems: "center" }}>
                            {pr.imageUrl ? (
                              <img src={pr.imageUrl} alt={pr.filename} style={{ width: 56, height: 84, objectFit: "cover", borderRadius: 4 }} />
                            ) : (
                              <div style={{ width: 56, height: 84, borderRadius: 4, border: "1px dashed var(--border)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, color: "var(--text-2)" }}>
                                9:16
                              </div>
                            )}
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 11.5, fontWeight: 700 }}>
                                #{pr.number} · <code>{pr.filename}</code> · beat(s) {pr.beats.join(", ")} {pr.phonePhotoOk ? <span style={{ color: "#86efac", fontWeight: 500 }}>· Phone photo OK</span> : null}
                              </div>
                              <div className="hint" style={{ fontSize: 10.5, marginTop: 3 }}>{pr.prompt}</div>
                            </div>
                            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                              <button style={{ fontSize: 10.5, padding: "4px 8px" }} onClick={() => { navigator.clipboard.writeText(pr.prompt); setMsg(`Copied prompt #${pr.number}`); }}>
                                <Copy size={11} /> Copy
                              </button>
                              <label style={{ display: "contents" }}>
                                <input type="file" accept=".png,.jpg,.jpeg,.webp" style={{ display: "none" }} onChange={(e) => e.target.files?.[0] && handleBeatImageUpload(pr.filename, e.target.files[0])} />
                                <button style={{ fontSize: 10.5, padding: "4px 8px" }} onClick={(e) => (e.currentTarget.previousSibling as HTMLInputElement).click()}>
                                  <Upload size={11} /> Upload
                                </button>
                              </label>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Stage 3: Build Edit — Start Small Gate (5s + 6 Stills) */}
                  <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12 }}>
                    <div className="section-title">Stage 3 · Build 1080×1920 @ 30fps (Start Small: First 5s + 6 Stills First!)</div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button className="primary" disabled={busy} onClick={() => handleDirectorRender(true)}>
                        <Eye size={13} /> Build First 5s & 6 Still Frames
                      </button>
                      <button disabled={busy} onClick={() => handleDirectorRender(false)}>
                        <Play size={13} /> Render Full Poster Reel MP4
                      </button>
                      <button disabled={busy} onClick={handlePushToStudio}>
                        <Plus size={13} /> Push to Editable Timeline
                      </button>
                      {previewResult && (
                        <button onClick={() => { setQaVideoUrl(previewResult.mediaUrl); setTab("checker"); }}>
                          <ShieldCheck size={13} /> Audit in Checker QA →
                        </button>
                      )}
                    </div>

                    {previewResult && (
                      <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <span className="hint">
                            Rendered <strong>{previewResult.mode}</strong> ({previewResult.duration.toFixed(1)}s) · {previewResult.filename}
                          </span>
                          <a href={previewResult.downloadUrl} download><button className="primary">Download MP4</button></a>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 6 }}>
                          {previewResult.stills.map((st) => (
                            <div key={st.index} style={{ textAlign: "center" }}>
                              <img src={st.url} alt={`Still ${st.index}`} style={{ width: "100%", borderRadius: 4, border: "1px solid var(--border)" }} />
                              <div className="hint" style={{ fontSize: 10 }}>#{st.index} · {st.t.toFixed(2)}s</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================= TAB 2: HOP EFFECTS ================= */}
          {tab === "hop" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {["All", ...hopMoments].map((m) => (
                    <button key={m} className={hopFilter === m ? "primary" : ""} style={{ fontSize: 11, padding: "4px 9px" }} onClick={() => setHopFilter(m)}>
                      {m}
                    </button>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 11 }}>
                  <input type="text" value={promptCue} onChange={(e) => setPromptCue(e.target.value)} placeholder="cue word" style={{ width: 90, padding: "3px 6px" }} />
                  <input type="text" value={promptStart} onChange={(e) => setPromptStart(e.target.value)} style={{ width: 46, padding: "3px 6px" }} />
                  <span>–</span>
                  <input type="text" value={promptEnd} onChange={(e) => setPromptEnd(e.target.value)} style={{ width: 46, padding: "3px 6px" }} />
                  <span>s</span>
                </div>
              </div>

              <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 10 }}>
                <div className="section-title" style={{ marginBottom: 6 }}>Quick Caption Styles (11 built-in)</div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {CAPTION_STYLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      style={{
                        fontSize: 11, padding: "5px 9px",
                        borderColor: project.captions?.enabled && project.captions.style === opt.id ? "#ffe100" : undefined,
                      }}
                      onClick={() => {
                        setCaptions({ enabled: true, style: opt.id });
                        setMsg(`Caption style set to "${opt.label}"`);
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 10 }}>
                {filteredHop.map((fx) => (
                  <div key={fx.id} style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 10, display: "flex", flexDirection: "column", gap: 6, background: "rgba(255,255,255,0.02)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong style={{ fontSize: 12.5 }}>{fx.name}</strong>
                      <span style={{ fontSize: 10, padding: "2px 6px", borderRadius: 99, background: "rgba(255,255,255,0.08)" }}>{fx.moment}</span>
                    </div>
                    <div className="hint" style={{ fontSize: 11 }}>Cue: “{fx.cueExample}” — {fx.summary}</div>
                    <div style={{ fontSize: 10.5, fontFamily: "JetBrains Mono, monospace", padding: 6, borderRadius: 4, background: "rgba(0,0,0,0.32)", color: "#cbd5e1" }}>
                      {renderPromptWithValues(fx.promptTemplate)}
                    </div>
                    <div style={{ display: "flex", gap: 6, marginTop: "auto" }}>
                      <button className="primary" style={{ fontSize: 11, padding: "4px 8px" }} onClick={() => applyHopEffect(fx)}>Apply</button>
                      <button style={{ fontSize: 11, padding: "4px 8px" }} onClick={() => { navigator.clipboard.writeText(renderPromptWithValues(fx.promptTemplate)); setMsg(`Copied starter prompt for "${fx.name}"`); }}>
                        <Copy size={11} /> Copy Prompt
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {hopResources && (
                <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 10 }}>
                  <div className="section-title">Free Libraries (Sounds, Fonts, Logos)</div>
                  <div className="hint" style={{ fontSize: 11 }}>{hopResources.musicTip}</div>
                  <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 11, marginTop: 4 }}>
                    <a href="/api/sfx/csv" download>Download sounds.csv license manifest</a>
                    {hopResources.sounds.map((s) => <span key={s.name}>• <strong>{s.name}</strong>: {s.note}</span>)}
                    {hopResources.fonts.map((f) => <span key={f.name}>• <strong>{f.name}</strong>: {f.note}</span>)}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= TAB 3: TASTE / STYLE ================= */}
          {tab === "taste" && (
            <div style={{ display: "grid", gridTemplateColumns: "240px 1fr", gap: 14 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div className="section-title">Saved House Styles</div>
                {styles.map((st) => (
                  <button
                    key={st.id}
                    style={{ textAlign: "left", padding: "8px 10px", borderColor: selectedStyle?.id === st.id ? st.accentColor : undefined }}
                    onClick={() => setSelectedStyle(st)}
                  >
                    <div style={{ fontWeight: 700, fontSize: 12 }}>{st.name}</div>
                    <div className="hint" style={{ fontSize: 10.5 }}>{st.captionStyle} · {st.accentColor}</div>
                  </button>
                ))}
                <label style={{ display: "contents" }}>
                  <input
                    type="file" accept=".mp4,.mov,.webm,.mkv" style={{ display: "none" }}
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setBusy(true);
                      try {
                        const res = await api.extractReferenceSheet(f);
                        setRefSheet(res);
                        setMsg("Extracted opening 5s contact sheet (every 0.25s, 20 frames)!");
                      } catch (err: unknown) {
                        setMsg(`Ref sheet error: ${err instanceof Error ? err.message : String(err)}`);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  />
                  <button disabled={busy || !backendOnline} onClick={(e) => (e.currentTarget.previousSibling as HTMLInputElement).click()}>
                    <Upload size={12} /> Study Reference Reel (5s)
                  </button>
                </label>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {selectedStyle && (
                  <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong>{selectedStyle.name}</strong>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button onClick={() => handleApplyStyleToProject(selectedStyle)}>Apply to Project</button>
                        <button className="primary" disabled={busy} onClick={handleSaveStyle}>Save STYLE.md</button>
                      </div>
                    </div>
                    <div className="field-row" style={{ gridTemplateColumns: "1fr 1fr 110px" }}>
                      <div className="field"><span>Feeling</span><input type="text" value={selectedStyle.feeling} onChange={(e) => setSelectedStyle({ ...selectedStyle, feeling: e.target.value })} /></div>
                      <div className="field"><span>Caption Style</span>
                        <select value={selectedStyle.captionStyle} onChange={(e) => setSelectedStyle({ ...selectedStyle, captionStyle: e.target.value as CaptionStyleKind })}>
                          {CAPTION_STYLE_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                        </select>
                      </div>
                      <div className="field"><span>Accent</span><input type="color" value={selectedStyle.accentColor} onChange={(e) => setSelectedStyle({ ...selectedStyle, accentColor: e.target.value })} style={{ height: 32, width: "100%" }} /></div>
                    </div>
                    <div className="section-title" style={{ marginTop: 4 }}>Fix One Thing → Save Rule Forever</div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <input type="text" value={ruleTime} onChange={(e) => setRuleTime(e.target.value)} style={{ width: 64 }} placeholder="0:04" />
                      <input type="text" value={ruleText} onChange={(e) => setRuleText(e.target.value)} style={{ flex: 1 }} placeholder="e.g. Never put captions over the raised hand" />
                      <label className="chk" style={{ fontSize: 10.5 }}><input type="checkbox" checked={ruleNever} onChange={(e) => setRuleNever(e.target.checked)} /> Never-Do</label>
                      <button className="primary" disabled={busy || !ruleText.trim()} onClick={handleAppendRule}>Add Rule</button>
                    </div>
                    <pre style={{ margin: 0, maxHeight: 260, overflowY: "auto", background: "rgba(0,0,0,0.3)", padding: 10, borderRadius: 6, fontSize: 11, whiteSpace: "pre-wrap" }}>
                      {selectedStyle.markdown}
                    </pre>
                  </div>
                )}
                {refSheet && (
                  <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 10 }}>
                    <div className="section-title">Reference Opening (First 5s · 0.25s per tile)</div>
                    <img src={refSheet.sheetUrl} alt="Reference opening" style={{ width: "100%", borderRadius: 6 }} />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================= TAB 4: CHECKER QA ================= */}
          {tab === "checker" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12 }}>
                <div className="section-title">Picky-Editor Check (0.5s Contact Sheet + Loudness + Safe Zones + Mute Test)</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <select value={qaVideoUrl} onChange={(e) => setQaVideoUrl(e.target.value)} style={{ flex: 1, minWidth: 240 }}>
                    <option value="">Pick an exported MP4...</option>
                    {exportsList.map((ex) => (
                      <option key={ex.filename} value={ex.url}>{ex.filename} ({ex.duration.toFixed(1)}s · {ex.width}×{ex.height})</option>
                    ))}
                  </select>
                  <label className="chk" style={{ fontSize: 11 }}>
                    <input type="checkbox" checked={qaRetranscribe} onChange={(e) => setQaRetranscribe(e.target.checked)} />
                    Re-transcribe final audio
                  </label>
                  <button className="primary" disabled={busy || !qaVideoUrl} onClick={handleRunQa}>
                    <ShieldCheck size={13} /> Run 0.5s QA
                  </button>
                  <label style={{ display: "contents" }}>
                    <input type="file" accept=".mp4,.mov,.webm" style={{ display: "none" }} onChange={(e) => e.target.files?.[0] && handleUploadQaFile(e.target.files[0])} />
                    <button disabled={busy || !backendOnline} onClick={(e) => (e.currentTarget.previousSibling as HTMLInputElement).click()}>
                      <Upload size={13} /> Upload MP4
                    </button>
                  </label>
                </div>
              </div>

              {qaReport && (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
                    <div style={{ padding: 10, borderRadius: 8, border: "1px solid var(--border)" }}>
                      <div className="hint" style={{ fontSize: 10.5 }}>Status</div>
                      <div style={{ fontWeight: 700, fontSize: 14, color: qaReport.summary.passed ? "#86efac" : "#fca5a5" }}>
                        {qaReport.summary.passed ? "PASS" : `${qaReport.summary.errors} Error(s)`} · {qaReport.summary.warnings} Warn
                      </div>
                    </div>
                    <div style={{ padding: 10, borderRadius: 8, border: "1px solid var(--border)" }}>
                      <div className="hint" style={{ fontSize: 10.5 }}>Loudness (Target −14 LUFS)</div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>
                        {qaReport.loudness.ok ? `${qaReport.loudness.integratedLufs?.toFixed(1)} LUFS` : "No audio"}
                      </div>
                    </div>
                    <div style={{ padding: 10, borderRadius: 8, border: "1px solid var(--border)" }}>
                      <div className="hint" style={{ fontSize: 10.5 }}>True Peak (&lt; −1.0 dB)</div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>
                        {qaReport.loudness.truePeakDb !== undefined ? `${qaReport.loudness.truePeakDb.toFixed(1)} dBFS` : "--"}
                      </div>
                    </div>
                    <div style={{ padding: 10, borderRadius: 8, border: "1px solid var(--border)" }}>
                      <div className="hint" style={{ fontSize: 10.5 }}>Frames Audited (0.5s)</div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{qaReport.sampledFrames}</div>
                    </div>
                  </div>

                  <div style={{ padding: 10, borderRadius: 8, border: "1px solid rgba(245,158,11,0.35)", background: "rgba(245,158,11,0.08)", fontSize: 11.5 }}>
                    <strong>Least happy with:</strong> {qaReport.summary.leastHappyWith}
                    {qaReport.muteStory && <div style={{ marginTop: 4 }}><strong>Mute-only key-word story:</strong> {qaReport.muteStory}</div>}
                  </div>

                  {qaReport.issues.length > 0 && (
                    <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 10 }}>
                      <div className="section-title">Timestamped Problems ({qaReport.issues.length})</div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {qaReport.issues.map((iss, idx) => (
                          <div key={idx} style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 11.5, padding: "6px 8px", borderRadius: 6, background: "rgba(255,255,255,0.03)" }}>
                            <AlertTriangle size={13} color={iss.severity === "error" ? "#f87171" : "#fbbf24"} />
                            <button style={{ fontSize: 10.5, padding: "2px 6px", fontFamily: "JetBrains Mono, monospace" }} onClick={() => { seekTo(iss.t); onClose(); }}>
                              {iss.t.toFixed(1)}s
                            </button>
                            <div style={{ flex: 1 }}>
                              <strong>[{iss.category}]</strong> {iss.message} <span className="hint">— {iss.fixHint}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {qaReport.sheetUrls.length > 0 && (
                    <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 10 }}>
                      <div className="section-title">0.5s Contact Sheet(s)</div>
                      {qaReport.sheetUrls.map((u) => (
                        <img key={u} src={u} alt="QA contact sheet" style={{ width: "100%", borderRadius: 6, border: "1px solid var(--border)" }} />
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ================= TAB 5: COMPARE RAW vs EDITED ================= */}
          {tab === "compare" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12 }}>
                <div className="section-title">1080×1920 Comparison Reel (Full Uncropped RAW + Big EDITED · EDITED Audio Only)</div>
                <div className="field-row">
                  <div className="field">
                    <span>RAW Clip (full, never cropped)</span>
                    <select value={cmpRawUrl} onChange={(e) => setCmpRawUrl(e.target.value)}>
                      <option value="">Select RAW video...</option>
                      {libVideos.map((v) => (
                        <option key={v.url} value={v.url}>{v.name} ({v.folder} · {v.duration.toFixed(1)}s)</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <span>EDITED Video (big hero + audio source)</span>
                    <select value={cmpEditedUrl} onChange={(e) => setCmpEditedUrl(e.target.value)}>
                      <option value="">Select EDITED MP4...</option>
                      {exportsList.map((ex) => (
                        <option key={ex.filename} value={ex.url}>{ex.filename} ({ex.duration.toFixed(1)}s)</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="field-row" style={{ gridTemplateColumns: "1fr 220px" }}>
                  <div className="field">
                    <span>Short Top Headline (visible from frame 1)</span>
                    <input type="text" value={cmpHeadline} onChange={(e) => setCmpHeadline(e.target.value)} placeholder="e.g. Same clip. Edited in code." />
                  </div>
                  <div className="field">
                    <span>Layout</span>
                    <select value={cmpLayout} onChange={(e) => setCmpLayout(e.target.value as "stacked" | "side_by_side")}>
                      <option value="stacked">Stacked (EDITED big top, RAW below)</option>
                      <option value="side_by_side">Side-by-Side (RAW left, EDITED big right)</option>
                    </select>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="primary" disabled={busy || !cmpRawUrl || !cmpEditedUrl} onClick={() => handleRunCompare(true)}>
                    <Eye size={13} /> Step 1: Preview 3 Sync Stills (Start / Mid / End)
                  </button>
                  <button disabled={busy || !cmpRawUrl || !cmpEditedUrl} onClick={() => handleRunCompare(false)}>
                    <Play size={13} /> Step 2: Render Full Comparison MP4
                  </button>
                </div>
              </div>

              {cmpResult && (
                <div className="section" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span className="hint">
                      {cmpResult.mode === "preview" ? "3 sync verification stills — inspect mouth movement before rendering full video." : `Rendered ${cmpResult.filename}`}
                      {cmpResult.syncWarning ? ` ⚠ ${cmpResult.syncWarning}` : ""}
                    </span>
                    {cmpResult.downloadUrl && (
                      <a href={cmpResult.downloadUrl} download><button className="primary">Download Comparison MP4</button></a>
                    )}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, marginTop: 8 }}>
                    {(cmpResult.stills || []).map((st: any) => (
                      <div key={st.label} style={{ textAlign: "center" }}>
                        <img src={st.url} alt={st.label} style={{ width: "100%", borderRadius: 6, border: "1px solid var(--border)" }} />
                        <div className="hint" style={{ fontSize: 11, textTransform: "uppercase", marginTop: 4 }}>{st.label} · {st.t}s</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
