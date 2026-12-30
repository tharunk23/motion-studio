import React, { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Download, Image as ImageIcon, ImagePlus, Lock, Pause, Play, Plus, RefreshCw, RotateCcw, Shuffle, Trash2, Unlock, Upload } from "lucide-react";
import {
  NEWS_REPORT_BODY_FONTS,
  NEWS_REPORT_HEADING_FONTS,
  NEWS_REPORT_STAGE_LABELS,
  NEWS_REPORT_THEME_PRESETS,
  computeNewsReportTimeline,
  createDefaultBreakingProps,
  createDefaultCollageProps,
  createDefaultDollyProps,
  createDefaultHalftoneProps,
  createDefaultInvestigateProps,
  createDefaultNewsReportConfig,
  getNewsReportLayoutForKey,
  getRandomFiller,
} from "../engine/newsReportDefaults";
import { createNewsReportCaches, renderNewsReportFrame } from "../engine/newsReportRenderer";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { NewsReportAnnotationKind, NewsReportAspectKey, NewsReportConfig, NewsReportExtras, NewsReportStrokeStage } from "../types/scene";
import { CollapsibleSection } from "./CollapsibleSection";

interface Props {
  segId: string;
  config: NewsReportConfig;
  libImages: Array<{ name: string; folder: string; url: string; cutoutUrl: string | null }>;
  onRefreshLibrary: () => void;
}

const ASPECT_KEYS: NewsReportAspectKey[] = ["16:9", "9:16", "1:1", "4:5", "21:9"];

export const NewsReportInspector: React.FC<Props> = ({ segId, config, libImages, onRefreshLibrary }) => {
  const {
    project, backendOnline, isPlaying, currentTime, selectedNewsReportEl,
    updateNewsReportConfig, reflowNewsReportForAspect, setSegmentDuration, seekTo, setIsPlaying, setStatus,
  } = useProjectStore();
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [removeBgMap, setRemoveBgMap] = useState<Record<string, boolean>>({ mImg: true, sImg: true, bImg: false });
  const [cutoutModel, setCutoutModel] = useState("u2net_human_seg");
  const [activeAnnId, setActiveAnnId] = useState<string | null>(config.annotations[0]?.id || null);
  const [fillerSeed, setFillerSeed] = useState(1);
  const [dragStage, setDragStage] = useState<NewsReportStrokeStage | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const jsonRef = useRef<HTMLInputElement>(null);
  const slotRef = useRef<"mImg" | "sImg" | "bImg">("mImg");

  const seg = project.segments.find((s) => s.id === segId);
  const upd = (fn: (c: NewsReportConfig) => NewsReportConfig, pushUndo = false) => updateNewsReportConfig(segId, fn, pushUndo);
  const def = createDefaultNewsReportConfig(config.aspectKey);
  const tl = computeNewsReportTimeline(config);
  const segDur = seg ? Math.max(0.1, seg.end - seg.start) : tl.total;
  const segLocal = seg ? Math.max(0, Math.min(segDur, currentTime - seg.start)) : 0;
  const pct = (s: number) => `${Math.max(0, Math.min(100, (s / Math.max(0.1, tl.total)) * 100)).toFixed(2)}%`;

  const headingWords = config.heading.text.trim().split(/\s+/).filter(Boolean);

  const handleUpload = async (file: File, slot: "mImg" | "sImg" | "bImg") => {
    setBusySlot(slot);
    const doCut = slot !== "bImg" && Boolean(removeBgMap[slot]) && backendOnline;
    try {
      let url = URL.createObjectURL(file);
      if (backendOnline) {
        const res = await api.uploadImage(file, file.name.replace(/\.[^.]+$/, ""), doCut, cutoutModel, null, null);
        url = doCut && res.cutoutUrl ? res.cutoutUrl : res.url;
        onRefreshLibrary();
      }
      upd((c) => {
        if (slot === "mImg") c.mImg.url = url;
        else if (slot === "sImg") { c.sImg.url = url; c.sImg.on = true; }
        else { c.bImg.url = url; c.bImg.on = true; }
        return c;
      }, true);
      setStatus(`${slot} updated`);
    } catch (e: unknown) {
      setStatus(`Upload failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusySlot(null);
    }
  };

  const handleRecut = async (slot: "mImg" | "sImg") => {
    const url = slot === "mImg" ? config.mImg.url : config.sImg.url;
    if (!backendOnline || !url || url.startsWith("/media/cutouts/")) return;
    setBusySlot(slot);
    try {
      const cutUrl = await api.removeBgLibrary(url, cutoutModel);
      upd((c) => { if (slot === "mImg") c.mImg.url = cutUrl; else c.sImg.url = cutUrl; return c; }, true);
      onRefreshLibrary();
      setStatus(`${slot} cutout ready`);
    } catch (e: unknown) {
      setStatus(`BG removal failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusySlot(null);
    }
  };

  const handleExportPng = async () => {
    const W = project.aspect.width, H = project.aspect.height;
    const urls = Array.from(new Set([config.mImg.url, config.sImg.url, config.bImg.url].filter(Boolean)));
    const imgs = new Map<string, HTMLImageElement>();
    await Promise.all(urls.map((u) => new Promise<void>((res) => {
      const im = new Image(); im.crossOrigin = "anonymous";
      im.onload = () => { imgs.set(u, im); res(); };
      im.onerror = () => res();
      im.src = u;
    })));
    await document.fonts.ready;
    const cvs = document.createElement("canvas");
    cvs.width = W; cvs.height = H;
    renderNewsReportFrame(cvs.getContext("2d")!, W, H, config, (tl.inEnd + tl.holdEnd) * 0.5, imgs, createNewsReportCaches());
    cvs.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `news_report_${config.badge.toLowerCase()}_${config.aspectKey.replace(":", "x")}.png`;
      a.click();
      setStatus(`Saved PNG snapshot (${W}×${H})`);
    }, "image/png");
  };

  const moveStage = (stage: NewsReportStrokeStage, dir: -1 | 1) => {
    upd((c) => {
      const arr = [...c.strokeOrder];
      const idx = arr.indexOf(stage);
      const next = idx + dir;
      if (idx === -1 || next < 0 || next >= arr.length) return c;
      [arr[idx], arr[next]] = [arr[next], arr[idx]];
      c.strokeOrder = arr;
      return c;
    }, true);
  };

  const renderSlot = (slot: "mImg" | "sImg" | "bImg", title: string) => {
    const obj = config[slot];
    const canRecut = slot !== "bImg" && backendOnline && (obj.url.startsWith("/media/uploads/") || obj.url.startsWith("/media/doomsday/"));
    return (
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f && f.type.startsWith("image/")) handleUpload(f, slot); }}
        style={{ display: "flex", flexDirection: "column", gap: 5, padding: 7, borderRadius: 6, background: "var(--bg-0)", border: selectedNewsReportEl === slot ? "1px solid var(--accent)" : "1px dashed var(--border)" }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-1)" }}>{title}</span>
          <div style={{ display: "flex", gap: 3 }}>
            {obj.url && <button style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => upd((c) => { c[slot].url = ""; return c; }, true)}>Clear</button>}
            <button disabled={busySlot === slot} style={{ padding: "3px 7px", fontSize: 10.5 }} onClick={() => { slotRef.current = slot; fileRef.current?.click(); }}>
              <ImagePlus size={11} /> {busySlot === slot ? "..." : "Upload"}
            </button>
          </div>
        </div>
        <select value={obj.url} onChange={(e) => upd((c) => { c[slot].url = e.target.value; return c; }, true)} style={{ fontSize: 10.5, padding: "4px 6px" }}>
          <option value="">Placeholder ({slot === "mImg" ? "m_img" : slot === "sImg" ? "s_img" : "b_img"})</option>
          {["cutouts", "doomsday_images", "uploads"].map((grp) => {
            const list = libImages.filter((i) => i.folder === grp);
            if (!list.length) return null;
            return <optgroup key={grp} label={grp}>{list.map((it) => <option key={`${grp}-${it.url}`} value={it.url}>{it.name}</option>)}</optgroup>;
          })}
        </select>
        {slot !== "bImg" && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
            <label className="chk" style={{ fontSize: 10.5 }}>
              <input type="checkbox" checked={Boolean(removeBgMap[slot])} onChange={(e) => setRemoveBgMap((m) => ({ ...m, [slot]: e.target.checked }))} />
              Remove BG
            </label>
            {canRecut && <button disabled={busySlot === slot} style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => handleRecut(slot)}>Re-Cut</button>}
          </div>
        )}
        <div className="field-row">
          <div className="field"><span>Bright ({obj.brightness.toFixed(2)})</span><input type="range" min={0.4} max={1.8} step={0.02} value={obj.brightness} onChange={(e) => upd((c) => { c[slot].brightness = Number(e.target.value); return c; })} /></div>
          <div className="field"><span>Contrast ({obj.contrast.toFixed(2)})</span><input type="range" min={0.5} max={2.0} step={0.02} value={obj.contrast} onChange={(e) => upd((c) => { c[slot].contrast = Number(e.target.value); return c; })} /></div>
        </div>
        <div className="field-row">
          <div className="field"><span>Crop ({obj.cropZoom.toFixed(2)}×)</span><input type="range" min={1} max={2.5} step={0.02} value={obj.cropZoom} onChange={(e) => upd((c) => { c[slot].cropZoom = Number(e.target.value); return c; })} /></div>
          <div className="field"><span>Pan X ({obj.panX.toFixed(2)})</span><input type="range" min={-0.5} max={0.5} step={0.02} value={obj.panX} onChange={(e) => upd((c) => { c[slot].panX = Number(e.target.value); return c; })} /></div>
        </div>
      </div>
    );
  };

  const STAGE_COLORS: Record<NewsReportStrokeStage, string> = {
    bg: "#475569", mImg: "#2563eb", sImg: "#0891b2", heading: "#b91c1c", annotations: "#7c3aed", blurry: "#65a30d",
  };

  return (
    <aside className="panel right">
      <input ref={fileRef} type="file" accept=".png,.jpg,.jpeg,.webp,.bmp,.gif" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) handleUpload(f, slotRef.current); }} />
      <input ref={jsonRef} type="file" accept=".json,application/json" style={{ display: "none" }} onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
        try {
          const parsed = JSON.parse(await f.text()) as NewsReportConfig;
          if (parsed.colors && parsed.heading && parsed.marker) { upd(() => parsed, true); setStatus(`Loaded "${f.name}"`); }
          else setStatus("Invalid News Report JSON");
        } catch { setStatus("Invalid JSON file"); }
      }} />

      <div className="sticky-inspector-bar">
        <span style={{ color: "var(--accent)", fontWeight: 800, fontSize: 11, flex: 1 }}>★ News · {config.badge}</span>
        <button className="primary" style={{ padding: "4px 9px", fontSize: 11 }} onClick={() => setIsPlaying(!isPlaying)}>
          {isPlaying ? <Pause size={11} /> : <Play size={11} />} {isPlaying ? "Pause" : "Play"}
        </button>
        <button style={{ padding: "4px 8px", fontSize: 11 }} title="Replay scene (R)" onClick={() => { if (seg) { seekTo(seg.start); setIsPlaying(true); } }}>
          <RotateCcw size={11} /> Replay
        </button>
      </div>

      <div className="panel-scroll">
        <CollapsibleSection title="Layout & Ratio" defaultOpen={true} onReset={() => upd((c) => { c.layout = getNewsReportLayoutForKey(c.aspectKey); return c; }, true)}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4 }}>
            {ASPECT_KEYS.map((k) => (
              <button key={k} disabled={Boolean(config.lockAspect) && config.aspectKey !== k} className={config.aspectKey === k ? "active" : ""} style={{ padding: "4px 2px", fontSize: 10, justifyContent: "center" }} onClick={() => reflowNewsReportForAspect(segId, k)}>
                {k}
              </button>
            ))}
          </div>
          <label className="chk" style={{ fontSize: 10.5 }}>
            <input type="checkbox" checked={Boolean(config.lockAspect)} onChange={(e) => upd((c) => { c.lockAspect = e.target.checked; return c; }, true)} />
            {config.lockAspect ? <Lock size={11} /> : <Unlock size={11} />} Lock Aspect Ratio
          </label>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "var(--text-2)" }}>
            <span>Stage Timeline</span><span>{segLocal.toFixed(2)}s / {segDur.toFixed(2)}s</span>
          </div>
          <div
            style={{ position: "relative", height: 20, background: "var(--bg-0)", border: "1px solid var(--border)", borderRadius: 4, overflow: "hidden", cursor: "pointer", fontSize: 7.5, fontWeight: 700, color: "#fff" }}
            onClick={(e) => { if (!seg) return; const r = e.currentTarget.getBoundingClientRect(); seekTo(seg.start + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * segDur); }}
          >
            {config.strokeOrder.map((st) => {
              const w = tl.windows[st];
              if (!w) return null;
              return <div key={st} style={{ position: "absolute", top: 0, bottom: 0, left: pct(w.start), width: pct(w.end - w.start), background: STAGE_COLORS[st], display: "grid", placeItems: "center" }}>{st.slice(0, 3)}</div>;
            })}
            <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.exitStart), width: pct(tl.total - tl.exitStart), background: "#991b1b", display: "grid", placeItems: "center" }}>Out</div>
            {config.breaking?.beatMarkers?.map((bm, i) => (
              <div key={`${bm}-${i}`} title={`Beat marker ${bm.toFixed(2)}s`} style={{ position: "absolute", top: 0, bottom: 0, left: pct(bm), width: 2, background: "#38bdf8", opacity: 0.9, pointerEvents: "none" }} />
            ))}
            <div style={{ position: "absolute", top: 0, bottom: 0, left: `${Math.max(0, Math.min(100, (segLocal / segDur) * 100))}%`, width: 2, background: "#ffe100", pointerEvents: "none" }} />
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Colors & Presets" defaultOpen={true} onReset={() => upd((c) => { c.colors = { ...def.colors }; return c; }, true)}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 4 }}>
            {NEWS_REPORT_THEME_PRESETS.map((p) => (
              <button key={p.id} style={{ fontSize: 10, padding: "4px 6px", justifyContent: "space-between" }} onClick={() => upd((c) => { c.colors = { ...p.colors }; return c; }, true)}>
                <span>{p.label}</span>
                <span style={{ width: 10, height: 10, borderRadius: 99, background: p.colors.accent, border: `1px solid ${p.colors.ink}` }} />
              </button>
            ))}
          </div>
          {([["paper", "Paper Base"], ["accent", "Marker Accent"], ["ink", "Ink & Text"]] as Array<[keyof NewsReportConfig["colors"], string]>).map(([k, lbl]) => (
            <div key={k} style={{ display: "grid", gridTemplateColumns: "1fr 32px 76px", gap: 6, alignItems: "center" }}>
              <span style={{ fontSize: 11, color: "var(--text-1)" }}>{lbl}</span>
              <input type="color" value={config.colors[k]} onChange={(e) => upd((c) => { c.colors[k] = e.target.value; return c; })} />
              <input type="text" value={config.colors[k]} style={{ padding: "3px 6px", fontSize: 11, fontFamily: "JetBrains Mono, monospace" }} onChange={(e) => upd((c) => { c.colors[k] = e.target.value; return c; })} />
            </div>
          ))}
        </CollapsibleSection>

        {config.collage && (
          <CollapsibleSection title="Stop-Motion Collage" defaultOpen={true} onReset={() => upd((c) => { c.collage = createDefaultCollageProps(); return c; }, true)}>
            <div className="field-row">
              <div className="field"><span>Cadence ({config.collage.cadenceFps} fps)</span><input type="range" min={6} max={24} value={config.collage.cadenceFps} onChange={(e) => upd((c) => { c.collage!.cadenceFps = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Cut Edge ({config.collage.cutEdge}%)</span><input type="range" min={0} max={100} value={config.collage.cutEdge} onChange={(e) => upd((c) => { c.collage!.cutEdge = Number(e.target.value); return c; })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Pos Jitter ({config.collage.posJitter}px)</span><input type="range" min={0} max={16} step={0.5} value={config.collage.posJitter} onChange={(e) => upd((c) => { c.collage!.posJitter = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Rot Jitter ({config.collage.rotJitter.toFixed(1)}°)</span><input type="range" min={0} max={10} step={0.2} value={config.collage.rotJitter} onChange={(e) => upd((c) => { c.collage!.rotJitter = Number(e.target.value); return c; })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Shadow Off ({config.collage.shadowOffset}px)</span><input type="range" min={0} max={28} value={config.collage.shadowOffset} onChange={(e) => upd((c) => { c.collage!.shadowOffset = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Shadow Dark ({config.collage.shadowDarkness}%)</span><input type="range" min={0} max={100} value={config.collage.shadowDarkness} onChange={(e) => upd((c) => { c.collage!.shadowDarkness = Number(e.target.value); return c; })} /></div>
            </div>
            <div className="field-row" style={{ alignItems: "center" }}>
              <label className="chk"><input type="checkbox" checked={config.collage.ransomOn} onChange={(e) => upd((c) => { c.collage!.ransomOn = e.target.checked; return c; }, true)} /> Ransom Letters</label>
              <label className="chk"><input type="checkbox" checked={config.collage.peelExit} onChange={(e) => upd((c) => { c.collage!.peelExit = e.target.checked; return c; }, true)} /> Peel-Off Exit</label>
            </div>
            <div className="field-row" style={{ alignItems: "center" }}>
              <label className="chk"><input type="checkbox" checked={config.collage.tapeOn} onChange={(e) => upd((c) => { c.collage!.tapeOn = e.target.checked; return c; }, true)} /> Tape Strips</label>
              <input type="color" value={config.collage.tapeColor} onChange={(e) => upd((c) => { c.collage!.tapeColor = e.target.value; return c; })} />
              <div className="field"><span>Count ({config.collage.tapeCount})</span><input type="range" min={1} max={6} value={config.collage.tapeCount} onChange={(e) => upd((c) => { c.collage!.tapeCount = Number(e.target.value); return c; })} /></div>
            </div>
            {config.collage.tapeOn && (
              <div className="field-row">
                <div className="field"><span>Tape Size ({config.collage.tapeSize.toFixed(2)}×)</span><input type="range" min={0.5} max={2.0} step={0.05} value={config.collage.tapeSize} onChange={(e) => upd((c) => { c.collage!.tapeSize = Number(e.target.value); return c; })} /></div>
                <div className="field"><span>Tape Op ({config.collage.tapeOpacity}%)</span><input type="range" min={10} max={100} value={config.collage.tapeOpacity} onChange={(e) => upd((c) => { c.collage!.tapeOpacity = Number(e.target.value); return c; })} /></div>
              </div>
            )}
            <div className="field-row">
              <div className="field"><span>Hold Wiggle ({config.collage.wiggleAmount}%)</span><input type="range" min={0} max={100} value={config.collage.wiggleAmount} onChange={(e) => upd((c) => { c.collage!.wiggleAmount = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Wiggle FPS ({config.collage.wiggleFps})</span><input type="range" min={4} max={24} value={config.collage.wiggleFps} onChange={(e) => upd((c) => { c.collage!.wiggleFps = Number(e.target.value); return c; })} /></div>
            </div>
          </CollapsibleSection>
        )}

        {config.breaking && (
          <CollapsibleSection title="Breaking Broadcast & Ticker" defaultOpen={true} onReset={() => upd((c) => { c.breaking = createDefaultBreakingProps(); return c; }, true)}>
            <div className="field-row" style={{ alignItems: "center" }}>
              <label className="chk"><input type="checkbox" checked={config.breaking.liveOn} onChange={(e) => upd((c) => { c.breaking!.liveOn = e.target.checked; return c; }, true)} /> LIVE Badge</label>
              <input type="text" value={config.breaking.liveText} style={{ width: 72, fontSize: 10.5 }} onChange={(e) => upd((c) => { c.breaking!.liveText = e.target.value; return c; })} />
              <select value={config.breaking.livePos} style={{ width: 64, fontSize: 10 }} onChange={(e) => upd((c) => { c.breaking!.livePos = e.target.value as "tl" | "tr" | "bl" | "br"; return c; }, true)}>
                <option value="tl">TL</option><option value="tr">TR</option><option value="bl">BL</option><option value="br">BR</option>
              </select>
            </div>
            <div className="field-row">
              <div className="field"><span>Blink ({config.breaking.liveBlinkRate.toFixed(1)}Hz)</span><input type="range" min={0.4} max={4} step={0.1} value={config.breaking.liveBlinkRate} onChange={(e) => upd((c) => { c.breaking!.liveBlinkRate = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Badge Color</span><select value={config.breaking.liveColorKey} onChange={(e) => upd((c) => { c.breaking!.liveColorKey = e.target.value as "accent" | "ink"; return c; }, true)}><option value="accent">Accent</option><option value="ink">Ink</option></select></div>
            </div>
            <div className="field-row" style={{ alignItems: "center" }}>
              <label className="chk"><input type="checkbox" checked={config.breaking.timerOn} onChange={(e) => upd((c) => { c.breaking!.timerOn = e.target.checked; return c; }, true)} /> Clock / Timer</label>
              <select value={config.breaking.timerFormat} style={{ width: 96, fontSize: 10 }} onChange={(e) => upd((c) => { c.breaking!.timerFormat = e.target.value as "clock" | "countUp" | "countdown"; return c; }, true)}>
                <option value="clock">Clock</option><option value="countUp">Count Up</option><option value="countdown">Countdown</option>
              </select>
            </div>
            <label className="chk"><input type="checkbox" checked={config.breaking.tickerOn} onChange={(e) => upd((c) => { c.breaking!.tickerOn = e.target.checked; return c; }, true)} /> Scrolling Ticker</label>
            {config.breaking.tickerOn && (
              <>
                <textarea rows={3} value={config.breaking.tickerHeadlines} onChange={(e) => upd((c) => { c.breaking!.tickerHeadlines = e.target.value; return c; })} />
                <div className="field-row">
                  <div className="field"><span>Speed ({config.breaking.tickerSpeed})</span><input type="range" min={40} max={420} value={config.breaking.tickerSpeed} onChange={(e) => upd((c) => { c.breaking!.tickerSpeed = Number(e.target.value); return c; })} /></div>
                  <div className="field"><span>Size ({config.breaking.tickerFontSize.toFixed(2)}×)</span><input type="range" min={0.6} max={1.6} step={0.05} value={config.breaking.tickerFontSize} onChange={(e) => upd((c) => { c.breaking!.tickerFontSize = Number(e.target.value); return c; })} /></div>
                </div>
                <div className="field-row" style={{ alignItems: "center" }}>
                  <select value={config.breaking.tickerDir} style={{ width: 88, fontSize: 10 }} onChange={(e) => upd((c) => { c.breaking!.tickerDir = e.target.value as "left" | "right"; return c; }, true)}><option value="left">Scroll ←</option><option value="right">Scroll →</option></select>
                  <input type="text" placeholder="Sep" value={config.breaking.tickerSeparator} style={{ width: 70, fontSize: 10.5 }} onChange={(e) => upd((c) => { c.breaking!.tickerSeparator = e.target.value; return c; })} />
                  <label className="chk" style={{ fontSize: 10 }}><input type="checkbox" checked={config.breaking.tickerPauseAtEnd} onChange={(e) => upd((c) => { c.breaking!.tickerPauseAtEnd = e.target.checked; return c; }, true)} /> Pause End</label>
                </div>
              </>
            )}
            <div className="field-row">
              <div className="field"><span>Shake ({config.breaking.shakeIntensity}px)</span><input type="range" min={0} max={24} value={config.breaking.shakeIntensity} onChange={(e) => upd((c) => { c.breaking!.shakeIntensity = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Flash ({config.breaking.flashOpacity}%)</span><input type="range" min={0} max={100} value={config.breaking.flashOpacity} onChange={(e) => upd((c) => { c.breaking!.flashOpacity = Number(e.target.value); return c; })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Whip Blur ({config.breaking.whipBlur}px)</span><input type="range" min={0} max={32} value={config.breaking.whipBlur} onChange={(e) => upd((c) => { c.breaking!.whipBlur = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Whip Dir</span><select value={config.breaking.whipDir} onChange={(e) => upd((c) => { c.breaking!.whipDir = e.target.value as "left" | "right"; return c; }, true)}><option value="left">From Left</option><option value="right">From Right</option></select></div>
            </div>
            <div className="field-row">
              <button style={{ justifyContent: "center" }} onClick={() => upd((c) => {
                c.breaking!.beatMarkers = [...(c.breaking!.beatMarkers || []), Number(segLocal.toFixed(2))].sort((a, b) => a - b);
                return c;
              }, true)}>+ Beat @ {segLocal.toFixed(1)}s</button>
              <button style={{ justifyContent: "center" }} onClick={() => upd((c) => { c.breaking!.beatMarkers = []; return c; }, true)}>Clear Beats ({config.breaking.beatMarkers.length})</button>
            </div>
          </CollapsibleSection>
        )}

        {config.dolly && (
          <CollapsibleSection title="Parallax Dolly & Depth of Field" defaultOpen={true} onReset={() => upd((c) => { c.dolly = createDefaultDollyProps(); return c; }, true)}>
            <div className="field-row">
              <div className="field"><span>Parallax ({config.dolly.parallaxStrength}%)</span><input type="range" min={0} max={100} value={config.dolly.parallaxStrength} onChange={(e) => upd((c) => { c.dolly!.parallaxStrength = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Tilt ({config.dolly.tiltAmount.toFixed(1)}°)</span><input type="range" min={-12} max={12} step={0.2} value={config.dolly.tiltAmount} onChange={(e) => upd((c) => { c.dolly!.tiltAmount = Number(e.target.value); return c; })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Start Scale ({config.dolly.startScale.toFixed(2)}×)</span><input type="range" min={0.85} max={1.15} step={0.01} value={config.dolly.startScale} onChange={(e) => upd((c) => { c.dolly!.startScale = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>End Scale ({config.dolly.endScale.toFixed(2)}×)</span><input type="range" min={1.0} max={1.55} step={0.01} value={config.dolly.endScale} onChange={(e) => upd((c) => { c.dolly!.endScale = Number(e.target.value); return c; })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Sway Amp ({config.dolly.swayAmp}px)</span><input type="range" min={0} max={40} value={config.dolly.swayAmp} onChange={(e) => upd((c) => { c.dolly!.swayAmp = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Sway Speed ({config.dolly.swaySpeed.toFixed(2)})</span><input type="range" min={0.2} max={2.5} step={0.05} value={config.dolly.swaySpeed} onChange={(e) => upd((c) => { c.dolly!.swaySpeed = Number(e.target.value); return c; })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>DOF Blur ({config.dolly.dofBlur}px)</span><input type="range" min={0} max={18} step={0.5} value={config.dolly.dofBlur} onChange={(e) => upd((c) => { c.dolly!.dofBlur = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Focal Plane ({config.dolly.focalPlane.toFixed(2)})</span><input type="range" min={0} max={1} step={0.02} value={config.dolly.focalPlane} onChange={(e) => upd((c) => { c.dolly!.focalPlane = Number(e.target.value); return c; })} /></div>
            </div>
            <div className="field-row" style={{ alignItems: "center" }}>
              <label className="chk"><input type="checkbox" checked={config.dolly.focusPullOn} onChange={(e) => upd((c) => { c.dolly!.focusPullOn = e.target.checked; return c; }, true)} /> Focus Pull</label>
              <label className="chk"><input type="checkbox" checked={config.dolly.bokehOn} onChange={(e) => upd((c) => { c.dolly!.bokehOn = e.target.checked; return c; }, true)} /> Bokeh</label>
              <label className="chk"><input type="checkbox" checked={config.dolly.orbitOn} onChange={(e) => upd((c) => { c.dolly!.orbitOn = e.target.checked; return c; }, true)} /> Orbit</label>
            </div>
            <div className="field-row" style={{ alignItems: "center" }}>
              <label className="chk"><input type="checkbox" checked={config.dolly.sweepOn} onChange={(e) => upd((c) => { c.dolly!.sweepOn = e.target.checked; return c; }, true)} /> Light Sweep</label>
              <div className="field"><span>Sweep Op ({config.dolly.sweepOpacity}%)</span><input type="range" min={0} max={80} value={config.dolly.sweepOpacity} onChange={(e) => upd((c) => { c.dolly!.sweepOpacity = Number(e.target.value); return c; })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Shadow Len ({config.dolly.shadowLength}px)</span><input type="range" min={0} max={40} value={config.dolly.shadowLength} onChange={(e) => upd((c) => { c.dolly!.shadowLength = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Softness ({config.dolly.shadowSoftness}px)</span><input type="range" min={0} max={40} value={config.dolly.shadowSoftness} onChange={(e) => upd((c) => { c.dolly!.shadowSoftness = Number(e.target.value); return c; })} /></div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
              {(["blurry", "sImg", "mImg", "heading", "subheading"] as Array<keyof typeof config.dolly.depths>).map((dk) => (
                <div key={dk} className="field">
                  <span>Z {dk} ({config.dolly!.depths[dk].toFixed(2)})</span>
                  <input type="range" min={0} max={1} step={0.02} value={config.dolly!.depths[dk]} onChange={(e) => upd((c) => { c.dolly!.depths[dk] = Number(e.target.value); return c; })} />
                </div>
              ))}
            </div>
          </CollapsibleSection>
        )}

        {config.investigate && (
          <CollapsibleSection title="Typewriter, Redaction & Magnifier" defaultOpen={true} onReset={() => upd((c) => { c.investigate = createDefaultInvestigateProps(); return c; }, true)}>
            <div className="field-row">
              <div className="field"><span>Type Speed ({config.investigate.cps} cps)</span><input type="range" min={6} max={60} value={config.investigate.cps} onChange={(e) => upd((c) => { c.investigate!.cps = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Cursor</span><select value={config.investigate.cursorStyle} onChange={(e) => upd((c) => { c.investigate!.cursorStyle = e.target.value as "block" | "bar" | "underscore" | "none"; return c; }, true)}><option value="block">Block</option><option value="bar">Bar</option><option value="underscore">Underscore</option><option value="none">None</option></select></div>
            </div>
            <div className="field-row" style={{ alignItems: "center" }}>
              <label className="chk"><input type="checkbox" checked={config.investigate.redactOn} onChange={(e) => upd((c) => { c.investigate!.redactOn = e.target.checked; return c; }, true)} /> Redaction Blocks</label>
              <input type="color" value={config.investigate.redactColor} onChange={(e) => upd((c) => { c.investigate!.redactColor = e.target.value; return c; })} />
              <select value={config.investigate.redactStyle} style={{ width: 78, fontSize: 10 }} onChange={(e) => upd((c) => { c.investigate!.redactStyle = e.target.value as "solid" | "scribble" | "pixelate"; return c; }, true)}><option value="solid">Solid</option><option value="scribble">Scribble</option><option value="pixelate">Pixelate</option></select>
            </div>
            <div className="field-row">
              <div className="field"><span>Slide Dir</span><select value={config.investigate.redactDir} onChange={(e) => upd((c) => { c.investigate!.redactDir = e.target.value as "right" | "left" | "up" | "down"; return c; }, true)}><option value="right">Right</option><option value="left">Left</option><option value="up">Up</option><option value="down">Down</option></select></div>
              <label className="chk" style={{ alignSelf: "end" }}><input type="checkbox" checked={config.investigate.redactReturnExit} onChange={(e) => upd((c) => { c.investigate!.redactReturnExit = e.target.checked; return c; }, true)} /> Return on Exit</label>
            </div>
            <div className="field-row" style={{ alignItems: "center" }}>
              <label className="chk"><input type="checkbox" checked={config.investigate.lensOn} onChange={(e) => upd((c) => { c.investigate!.lensOn = e.target.checked; return c; }, true)} /> Magnifier Lens</label>
              <label className="chk"><input type="checkbox" checked={config.investigate.clipsOn} onChange={(e) => upd((c) => { c.investigate!.clipsOn = e.target.checked; return c; }, true)} /> Clips & Tape</label>
            </div>
            {config.investigate.lensOn && (
              <>
                <div className="field-row">
                  <div className="field"><span>Lens Size ({config.investigate.lensSize}px)</span><input type="range" min={60} max={220} value={config.investigate.lensSize} onChange={(e) => upd((c) => { c.investigate!.lensSize = Number(e.target.value); return c; })} /></div>
                  <div className="field"><span>Zoom ({config.investigate.lensZoom.toFixed(2)}×)</span><input type="range" min={1.0} max={1.8} step={0.02} value={config.investigate.lensZoom} onChange={(e) => upd((c) => { c.investigate!.lensZoom = Number(e.target.value); return c; })} /></div>
                </div>
                <div className="field-row">
                  <div className="field"><span>Start X ({Math.round(config.investigate.lensStartX * 100)}%)</span><input type="range" min={0.08} max={0.92} step={0.02} value={config.investigate.lensStartX} onChange={(e) => upd((c) => { c.investigate!.lensStartX = Number(e.target.value); return c; })} /></div>
                  <div className="field"><span>End X ({Math.round(config.investigate.lensEndX * 100)}%)</span><input type="range" min={0.08} max={0.92} step={0.02} value={config.investigate.lensEndX} onChange={(e) => upd((c) => { c.investigate!.lensEndX = Number(e.target.value); return c; })} /></div>
                </div>
                <div className="field-row">
                  <div className="field"><span>Glare ({config.investigate.lensGlare}%)</span><input type="range" min={0} max={100} value={config.investigate.lensGlare} onChange={(e) => upd((c) => { c.investigate!.lensGlare = Number(e.target.value); return c; })} /></div>
                  <div className="field"><span>Speed ({config.investigate.lensSpeed.toFixed(2)}×)</span><input type="range" min={0.4} max={2.0} step={0.05} value={config.investigate.lensSpeed} onChange={(e) => upd((c) => { c.investigate!.lensSpeed = Number(e.target.value); return c; })} /></div>
                </div>
              </>
            )}
            <div className="field-row" style={{ alignItems: "center" }}>
              <label className="chk"><input type="checkbox" checked={config.investigate.stampOn} onChange={(e) => upd((c) => { c.investigate!.stampOn = e.target.checked; return c; }, true)} /> Stamp</label>
              <input type="text" value={config.investigate.stampText} style={{ flex: 1, fontSize: 10.5 }} onChange={(e) => upd((c) => { c.investigate!.stampText = e.target.value; return c; })} />
              <select value={config.investigate.stampColorKey} style={{ width: 66, fontSize: 10 }} onChange={(e) => upd((c) => { c.investigate!.stampColorKey = e.target.value as "accent" | "ink"; return c; }, true)}><option value="accent">Accent</option><option value="ink">Ink</option></select>
            </div>
            {config.investigate.stampOn && (
              <div className="field-row">
                <div className="field"><span>Rot ({config.investigate.stampRot}°)</span><input type="range" min={-35} max={35} value={config.investigate.stampRot} onChange={(e) => upd((c) => { c.investigate!.stampRot = Number(e.target.value); return c; })} /></div>
                <div className="field"><span>Shake ({config.investigate.stampShake}px)</span><input type="range" min={0} max={18} value={config.investigate.stampShake} onChange={(e) => upd((c) => { c.investigate!.stampShake = Number(e.target.value); return c; })} /></div>
              </div>
            )}
          </CollapsibleSection>
        )}

        {config.halftone && (
          <CollapsibleSection title="Halftone Wipe, Panels & Peel" defaultOpen={true} onReset={() => upd((c) => { c.halftone = createDefaultHalftoneProps(); return c; }, true)}>
            <div className="field-row">
              <div className="field"><span>Panels ({config.halftone.panelCount})</span><input type="range" min={2} max={5} value={config.halftone.panelCount} onChange={(e) => upd((c) => { c.halftone!.panelCount = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Direction</span><select value={config.halftone.panelDir} onChange={(e) => upd((c) => { c.halftone!.panelDir = e.target.value as NonNullable<NewsReportConfig["halftone"]>["panelDir"]; return c; }, true)}><option value="alternating">Alternating</option><option value="top">Top</option><option value="bottom">Bottom</option><option value="left">Left</option><option value="right">Right</option></select></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Gap ({config.halftone.panelGap}px)</span><input type="range" min={0} max={24} value={config.halftone.panelGap} onChange={(e) => upd((c) => { c.halftone!.panelGap = Number(e.target.value); return c; })} /></div>
              <label className="chk" style={{ alignSelf: "end" }}><input type="checkbox" checked={config.halftone.panelDividers} onChange={(e) => upd((c) => { c.halftone!.panelDividers = e.target.checked; return c; }, true)} /> Dividers</label>
            </div>
            <div className="field-row">
              <div className="field"><span>Dot Grid ({config.halftone.dotGridSize}px)</span><input type="range" min={10} max={44} value={config.halftone.dotGridSize} onChange={(e) => upd((c) => { c.halftone!.dotGridSize = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Angle ({config.halftone.dotAngle}°)</span><input type="range" min={0} max={90} value={config.halftone.dotAngle} onChange={(e) => upd((c) => { c.halftone!.dotAngle = Number(e.target.value); return c; })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Dot Shape</span><select value={config.halftone.dotShape} onChange={(e) => upd((c) => { c.halftone!.dotShape = e.target.value as "round" | "square" | "line"; return c; }, true)}><option value="round">Round</option><option value="square">Square</option><option value="line">Line</option></select></div>
              <div className="field"><span>Wipe Dir</span><select value={config.halftone.revealDir} onChange={(e) => upd((c) => { c.halftone!.revealDir = e.target.value as "radial" | "diagonal" | "leftToRight"; return c; }, true)}><option value="diagonal">Diagonal</option><option value="radial">Radial</option><option value="leftToRight">Left → Right</option></select></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Softness ({config.halftone.softness}%)</span><input type="range" min={0} max={100} value={config.halftone.softness} onChange={(e) => upd((c) => { c.halftone!.softness = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Ink Bleed ({config.halftone.inkBleed}%)</span><input type="range" min={0} max={100} value={config.halftone.inkBleed} onChange={(e) => upd((c) => { c.halftone!.inkBleed = Number(e.target.value); return c; })} /></div>
            </div>
            <div className="field-row" style={{ alignItems: "center" }}>
              <label className="chk"><input type="checkbox" checked={config.halftone.misregOn} onChange={(e) => upd((c) => { c.halftone!.misregOn = e.target.checked; return c; }, true)} /> CMYK Misreg</label>
              <div className="field"><span>Offset ({config.halftone.misregOffset}px)</span><input type="range" min={0} max={22} value={config.halftone.misregOffset} onChange={(e) => upd((c) => { c.halftone!.misregOffset = Number(e.target.value); return c; })} /></div>
            </div>
            <div className="field-row" style={{ alignItems: "center" }}>
              <label className="chk"><input type="checkbox" checked={config.halftone.peelOn} onChange={(e) => upd((c) => { c.halftone!.peelOn = e.target.checked; return c; }, true)} /> Page-Peel Exit</label>
              <select value={config.halftone.peelCorner} style={{ width: 64, fontSize: 10 }} onChange={(e) => upd((c) => { c.halftone!.peelCorner = e.target.value as "br" | "bl" | "tr" | "tl"; return c; }, true)}><option value="br">BR</option><option value="bl">BL</option><option value="tr">TR</option><option value="tl">TL</option></select>
            </div>
            {config.halftone.peelOn && (
              <div className="field-row">
                <div className="field"><span>Curl ({config.halftone.peelRadius.toFixed(2)})</span><input type="range" min={0.1} max={0.8} step={0.02} value={config.halftone.peelRadius} onChange={(e) => upd((c) => { c.halftone!.peelRadius = Number(e.target.value); return c; })} /></div>
                <div className="field"><span>Back Shade ({config.halftone.peelBackShade}%)</span><input type="range" min={0} max={100} value={config.halftone.peelBackShade} onChange={(e) => upd((c) => { c.halftone!.peelBackShade = Number(e.target.value); return c; })} /></div>
              </div>
            )}
          </CollapsibleSection>
        )}

        <CollapsibleSection title="Marker Pen & Hand Boil" defaultOpen={!config.collage && !config.breaking && !config.dolly && !config.investigate && !config.halftone} onReset={() => upd((c) => { c.marker = { ...def.marker }; c.boil = { ...def.boil }; return c; }, true)}>
          <div className="field-row">
            <div className="field"><span>Roughness ({config.marker.roughness}%)</span><input type="range" min={0} max={100} value={config.marker.roughness} onChange={(e) => upd((c) => { c.marker.roughness = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Wobble ({config.marker.wobble}%)</span><input type="range" min={0} max={100} value={config.marker.wobble} onChange={(e) => upd((c) => { c.marker.wobble = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Feather ({config.marker.feather}%)</span><input type="range" min={0} max={100} value={config.marker.feather} onChange={(e) => upd((c) => { c.marker.feather = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Ink Texture ({config.marker.inkTexture}%)</span><input type="range" min={0} max={100} value={config.marker.inkTexture} onChange={(e) => upd((c) => { c.marker.inkTexture = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Opacity ({config.marker.opacity}%)</span><input type="range" min={20} max={100} value={config.marker.opacity} onChange={(e) => upd((c) => { c.marker.opacity = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Overlap ({config.marker.overlapDarken}%)</span><input type="range" min={0} max={100} value={config.marker.overlapDarken} onChange={(e) => upd((c) => { c.marker.overlapDarken = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.marker.penCursorOn} onChange={(e) => upd((c) => { c.marker.penCursorOn = e.target.checked; return c; }, true)} /> Pen-Tip Cursor</label>
            <label className="chk"><input type="checkbox" checked={config.boil.on} onChange={(e) => upd((c) => { c.boil.on = e.target.checked; return c; }, true)} /> Hand Boil</label>
          </div>
          {config.boil.on && (
            <div className="field-row">
              <div className="field"><span>Boil FPS ({config.boil.fps})</span><input type="range" min={4} max={24} value={config.boil.fps} onChange={(e) => upd((c) => { c.boil.fps = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Amount ({config.boil.amount}%)</span><input type="range" min={0} max={100} value={config.boil.amount} onChange={(e) => upd((c) => { c.boil.amount = Number(e.target.value); return c; })} /></div>
            </div>
          )}
        </CollapsibleSection>

        <CollapsibleSection title={`Annotations (${config.annotations.length})`} defaultOpen={false} onReset={() => upd((c) => { c.annotations = [...def.annotations]; return c; }, true)}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
            <span className="hint" style={{ width: "100%", fontSize: 10 }}>Click a heading word to attach it to the active annotation:</span>
            {headingWords.map((w, i) => (
              <button key={`${w}-${i}`} style={{ fontSize: 10, padding: "2px 6px" }} onClick={() => {
                const targetId = activeAnnId || config.annotations[0]?.id;
                if (!targetId) return;
                upd((c) => { const a = c.annotations.find((x) => x.id === targetId); if (a) a.targetWord = w; return c; }, true);
              }}>{w}</button>
            ))}
          </div>
          {config.annotations.map((ann) => (
            <div key={ann.id} onClick={() => setActiveAnnId(ann.id)} style={{ padding: 6, borderRadius: 6, background: "var(--bg-0)", border: activeAnnId === ann.id ? "1px solid var(--accent)" : "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                <input type="checkbox" checked={ann.on} onChange={(e) => upd((c) => { const a = c.annotations.find((x) => x.id === ann.id); if (a) a.on = e.target.checked; return c; }, true)} />
                <select value={ann.kind} style={{ flex: 1, fontSize: 10, padding: "2px 4px" }} onChange={(e) => upd((c) => { const a = c.annotations.find((x) => x.id === ann.id); if (a) a.kind = e.target.value as NewsReportAnnotationKind; return c; }, true)}>
                  <option value="circle">Circle</option><option value="underline">Underline</option><option value="arrow">Arrow → m_img</option><option value="bracket">Bracket</option><option value="star">Star</option>
                </select>
                <select value={ann.colorKey} style={{ width: 66, fontSize: 10, padding: "2px 4px" }} onChange={(e) => upd((c) => { const a = c.annotations.find((x) => x.id === ann.id); if (a) a.colorKey = e.target.value as "accent" | "ink"; return c; }, true)}>
                  <option value="accent">Accent</option><option value="ink">Ink</option>
                </select>
                <button className="icon-btn danger" onClick={(e) => { e.stopPropagation(); upd((c) => { c.annotations = c.annotations.filter((x) => x.id !== ann.id); return c; }, true); }}><Trash2 size={11} /></button>
              </div>
              <div className="field-row">
                <input type="text" placeholder="Target word" value={ann.targetWord} style={{ fontSize: 10.5 }} onChange={(e) => upd((c) => { const a = c.annotations.find((x) => x.id === ann.id); if (a) a.targetWord = e.target.value; return c; })} />
                <div className="field"><span>W ({ann.strokeWidth}px)</span><input type="range" min={1.5} max={12} step={0.5} value={ann.strokeWidth} onChange={(e) => upd((c) => { const a = c.annotations.find((x) => x.id === ann.id); if (a) a.strokeWidth = Number(e.target.value); return c; })} /></div>
              </div>
              <div className="field"><span>Draw Dur ({ann.dur.toFixed(2)}s)</span><input type="range" min={0.15} max={1.5} step={0.05} value={ann.dur} onChange={(e) => upd((c) => { const a = c.annotations.find((x) => x.id === ann.id); if (a) a.dur = Number(e.target.value); return c; })} /></div>
            </div>
          ))}
          <button style={{ justifyContent: "center" }} onClick={() => {
            const id = `an_${Date.now().toString(36)}`;
            upd((c) => { c.annotations.push({ id, on: true, kind: "star", targetWord: headingWords[0] || "", colorKey: "accent", strokeWidth: 4, dur: 0.45 }); return c; }, true);
            setActiveAnnId(id);
          }}><Plus size={12} /> Add Annotation</button>
        </CollapsibleSection>

        <CollapsibleSection title="Heading & Subheading" defaultOpen={true} onReset={() => upd((c) => { c.heading = { ...def.heading }; c.subheading = { ...def.subheading }; return c; }, true)}>
          <textarea rows={2} value={config.heading.text} onChange={(e) => upd((c) => { c.heading.text = e.target.value; return c; })} />
          <div className="field-row">
            <div className="field"><span>Font</span><select value={config.heading.fontFamily} onChange={(e) => upd((c) => { c.heading.fontFamily = e.target.value; return c; }, true)}>{NEWS_REPORT_HEADING_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
            <div className="field"><span>Align</span><select value={config.heading.align} onChange={(e) => upd((c) => { c.heading.align = e.target.value as "left" | "center" | "right"; return c; }, true)}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Size ({config.heading.fontSize.toFixed(2)}×)</span><input type="range" min={0.5} max={1.8} step={0.02} value={config.heading.fontSize} onChange={(e) => upd((c) => { c.heading.fontSize = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Spacing ({config.heading.letterSpacing.toFixed(3)}em)</span><input type="range" min={-0.06} max={0.2} step={0.005} value={config.heading.letterSpacing} onChange={(e) => upd((c) => { c.heading.letterSpacing = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Bar Pad X ({config.heading.barPadX})</span><input type="range" min={4} max={44} value={config.heading.barPadX} onChange={(e) => upd((c) => { c.heading.barPadX = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Bar Pad Y ({config.heading.barPadY})</span><input type="range" min={2} max={28} value={config.heading.barPadY} onChange={(e) => upd((c) => { c.heading.barPadY = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Offset Rand ({config.heading.barOffsetRand})</span><input type="range" min={0} max={28} value={config.heading.barOffsetRand} onChange={(e) => upd((c) => { c.heading.barOffsetRand = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Rot Rand ({config.heading.barRotRand.toFixed(1)}°)</span><input type="range" min={0} max={6} step={0.2} value={config.heading.barRotRand} onChange={(e) => upd((c) => { c.heading.barRotRand = Number(e.target.value); return c; })} /></div>
          </div>
          <label className="chk"><input type="checkbox" checked={config.subheading.on} onChange={(e) => upd((c) => { c.subheading.on = e.target.checked; return c; }, true)} /> Show Subheading</label>
          {config.subheading.on && (
            <>
              <input type="text" value={config.subheading.text} onChange={(e) => upd((c) => { c.subheading.text = e.target.value; return c; })} />
              <input type="text" placeholder="Highlight phrase (comma separated)" value={config.subheading.highlightWords} onChange={(e) => upd((c) => { c.subheading.highlightWords = e.target.value; return c; })} />
              <div className="field-row">
                <div className="field"><span>Sub Font</span><select value={config.subheading.fontFamily} onChange={(e) => upd((c) => { c.subheading.fontFamily = e.target.value; return c; }, true)}>{NEWS_REPORT_BODY_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
                <div className="field"><span>Body Font</span><select value={config.subheading.bodyFont} onChange={(e) => upd((c) => { c.subheading.bodyFont = e.target.value; return c; }, true)}>{NEWS_REPORT_BODY_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
              </div>
            </>
          )}
        </CollapsibleSection>

        <CollapsibleSection
          title="Images (m_img, s_img, b_img)"
          defaultOpen={false}
          right={<button className="icon-btn" style={{ padding: "2px 4px", border: "none", background: "transparent" }} onClick={onRefreshLibrary}><RefreshCw size={10} /></button>}
          onReset={() => upd((c) => { c.mImg = { ...def.mImg }; c.sImg = { ...def.sImg }; c.bImg = { ...def.bImg }; return c; }, true)}
        >
          <div className="field"><span>BG Model</span>
            <select value={cutoutModel} onChange={(e) => setCutoutModel(e.target.value)} style={{ fontSize: 10.5, padding: "3px 5px" }}>
              <option value="u2net_human_seg">human (portraits)</option><option value="isnet-general-use">isnet (detail)</option><option value="silueta">silueta (fast)</option>
            </select>
          </div>
          {renderSlot("mImg", "m_img · Main Cutout")}
          <div className="field-row">
            <div className="field"><span>Outline ({config.mImg.outlineWidth}px)</span><input type="range" min={0} max={24} value={config.mImg.outlineWidth} onChange={(e) => upd((c) => { c.mImg.outlineWidth = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Shadow ({config.mImg.dropShadow}%)</span><input type="range" min={0} max={80} value={config.mImg.dropShadow} onChange={(e) => upd((c) => { c.mImg.dropShadow = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.mImg.slowZoom} onChange={(e) => upd((c) => { c.mImg.slowZoom = e.target.checked; return c; }, true)} /> Slow Zoom</label>
            <div className="field"><span>Gray ({config.mImg.grayscale}%)</span><input type="range" min={0} max={100} value={config.mImg.grayscale} onChange={(e) => upd((c) => { c.mImg.grayscale = Number(e.target.value); return c; })} /></div>
          </div>
          <label className="chk"><input type="checkbox" checked={config.sImg.on} onChange={(e) => upd((c) => { c.sImg.on = e.target.checked; return c; }, true)} /> Show s_img (Secondary)</label>
          {config.sImg.on && (
            <>
              {renderSlot("sImg", "s_img · Secondary")}
              <div className="field-row">
                <div className="field"><span>Tint ({config.sImg.tintIntensity}%)</span><input type="range" min={0} max={100} value={config.sImg.tintIntensity} onChange={(e) => upd((c) => { c.sImg.tintIntensity = Number(e.target.value); return c; })} /></div>
                <div className="field"><span>Outline ({config.sImg.outlineWidth}px)</span><input type="range" min={0} max={12} value={config.sImg.outlineWidth} onChange={(e) => upd((c) => { c.sImg.outlineWidth = Number(e.target.value); return c; })} /></div>
              </div>
            </>
          )}
          <label className="chk"><input type="checkbox" checked={config.bImg.on} onChange={(e) => upd((c) => { c.bImg.on = e.target.checked; return c; }, true)} /> Show Optional b_img</label>
          {config.bImg.on && (
            <>
              {renderSlot("bImg", "b_img · Background")}
              <div className="field"><span>Opacity ({config.bImg.opacity}%)</span><input type="range" min={0} max={100} value={config.bImg.opacity} onChange={(e) => upd((c) => { c.bImg.opacity = Number(e.target.value); return c; })} /></div>
            </>
          )}
        </CollapsibleSection>

        <CollapsibleSection title="Paper, Halftone & Blurry Text" defaultOpen={false} onReset={() => upd((c) => { c.bgFx = { ...def.bgFx }; c.blurryFx = { ...def.blurryFx }; return c; }, true)}>
          <div className="field-row">
            <div className="field"><span>Texture ({config.bgFx.paperTexture}%)</span><input type="range" min={0} max={100} value={config.bgFx.paperTexture} onChange={(e) => upd((c) => { c.bgFx.paperTexture = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Dot Op ({config.bgFx.dotOpacity}%)</span><input type="range" min={0} max={100} value={config.bgFx.dotOpacity} onChange={(e) => upd((c) => { c.bgFx.dotOpacity = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Dot Size ({config.bgFx.dotSize.toFixed(1)}px)</span><input type="range" min={0.5} max={8} step={0.1} value={config.bgFx.dotSize} onChange={(e) => upd((c) => { c.bgFx.dotSize = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Spacing ({config.bgFx.dotSpacing}px)</span><input type="range" min={10} max={44} value={config.bgFx.dotSpacing} onChange={(e) => upd((c) => { c.bgFx.dotSpacing = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <label className="chk"><input type="checkbox" checked={config.bgFx.tornCorners} onChange={(e) => upd((c) => { c.bgFx.tornCorners = e.target.checked; return c; }, true)} /> Torn Corners</label>
            <label className="chk"><input type="checkbox" checked={config.bgFx.inkSplatter} onChange={(e) => upd((c) => { c.bgFx.inkSplatter = e.target.checked; return c; }, true)} /> Ink Splatter</label>
          </div>
          <div className="field"><span>Shared Blur ({config.blurryFx.blurAmount.toFixed(1)}px)</span><input type="range" min={0} max={14} step={0.5} value={config.blurryFx.blurAmount} onChange={(e) => upd((c) => { c.blurryFx.blurAmount = Number(e.target.value); return c; })} /></div>
          <div className="field-row">
            <label className="chk"><input type="checkbox" checked={config.blurryFx.showSocialCards} onChange={(e) => upd((c) => { c.blurryFx.showSocialCards = e.target.checked; return c; }, true)} /> Social Cards</label>
            <label className="chk"><input type="checkbox" checked={config.blurryFx.showParagraph} onChange={(e) => upd((c) => { c.blurryFx.showParagraph = e.target.checked; return c; }, true)} /> Paragraph</label>
          </div>
          <div className="field-row">
            <label className="chk"><input type="checkbox" checked={config.blurryFx.showMiniSub} onChange={(e) => upd((c) => { c.blurryFx.showMiniSub = e.target.checked; return c; }, true)} /> Mini Sub</label>
            <label className="chk"><input type="checkbox" checked={config.blurryFx.showBottomStrip} onChange={(e) => upd((c) => { c.blurryFx.showBottomStrip = e.target.checked; return c; }, true)} /> Bottom Strip</label>
          </div>
          <button style={{ justifyContent: "center" }} onClick={() => {
            const nextSeed = fillerSeed + 1; setFillerSeed(nextSeed);
            upd((c) => { c.blurryFx = { ...c.blurryFx, ...getRandomFiller(nextSeed) }; return c; }, true);
          }}><Shuffle size={12} /> Shuffle Random Text</button>
        </CollapsibleSection>

        <CollapsibleSection title={`Stroke Order & Timing (${tl.total.toFixed(1)}s)`} defaultOpen={false} onReset={() => upd((c) => { c.strokeOrder = [...def.strokeOrder]; c.animation = { ...def.animation }; return c; }, true)}>
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <span className="hint" style={{ fontSize: 10 }}>Drag or use ↑/↓ to reorder arrival/stroke order:</span>
            {config.strokeOrder.map((st, idx) => (
              <div
                key={st}
                draggable
                onDragStart={() => setDragStage(st)}
                onDragOver={(e) => { if (dragStage && dragStage !== st) e.preventDefault(); }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragStage && dragStage !== st) {
                    upd((c) => {
                      const arr = [...c.strokeOrder];
                      const from = arr.indexOf(dragStage);
                      const to = arr.indexOf(st);
                      if (from >= 0 && to >= 0) {
                        const [m] = arr.splice(from, 1);
                        arr.splice(to, 0, m);
                        c.strokeOrder = arr;
                      }
                      return c;
                    }, true);
                  }
                  setDragStage(null);
                }}
                onDragEnd={() => setDragStage(null)}
                style={{ display: "flex", alignItems: "center", gap: 4, padding: "3px 6px", background: "var(--bg-0)", border: dragStage === st ? "1px solid var(--accent)" : "1px solid var(--border)", borderRadius: 4, cursor: "grab" }}
              >
                <span style={{ width: 8, height: 8, borderRadius: 99, background: STAGE_COLORS[st] }} />
                <span style={{ flex: 1, fontSize: 10.5 }}>{idx + 1}. {NEWS_REPORT_STAGE_LABELS[st]}</span>
                <button className="icon-btn" disabled={idx === 0} style={{ padding: 2, border: "none", background: "none" }} onClick={() => moveStage(st, -1)}><ArrowUp size={10} /></button>
                <button className="icon-btn" disabled={idx === config.strokeOrder.length - 1} style={{ padding: 2, border: "none", background: "none" }} onClick={() => moveStage(st, 1)}><ArrowDown size={10} /></button>
              </div>
            ))}
          </div>
          <div className="field-row">
            <div className="field"><span>Total ({config.animation.totalDuration.toFixed(1)}s)</span><input type="range" min={2.0} max={15.0} step={0.1} value={config.animation.totalDuration} onChange={(e) => upd((c) => { c.animation.totalDuration = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Hold ({config.animation.holdAtEnd.toFixed(2)}s)</span><input type="range" min={0.3} max={6.0} step={0.05} value={config.animation.holdAtEnd} onChange={(e) => upd((c) => { c.animation.holdAtEnd = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Fade ({config.animation.fadeDur.toFixed(2)}s)</span><input type="range" min={0.2} max={2.5} step={0.05} value={config.animation.fadeDur} onChange={(e) => upd((c) => { c.animation.fadeDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Slide ({config.animation.slideDur.toFixed(2)}s)</span><input type="range" min={0.2} max={2.5} step={0.05} value={config.animation.slideDur} onChange={(e) => upd((c) => { c.animation.slideDur = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Exit Style</span><select value={config.animation.exitStyle} onChange={(e) => upd((c) => { c.animation.exitStyle = e.target.value as NewsReportConfig["animation"]["exitStyle"]; return c; }, true)}><option value="fade">Fade Out</option><option value="slideLeft">Slide Left</option><option value="slideLeftMask">Slide Left + Mask</option></select></div>
            <div className="field"><span>Easing</span><select value={config.animation.easing} onChange={(e) => upd((c) => { c.animation.easing = e.target.value as NewsReportConfig["animation"]["easing"]; return c; }, true)}><option value="easeOutCubic">Ease-Out Cubic</option><option value="easeInOut">Ease-In-Out</option><option value="easeOutExpo">Ease-Out Expo</option><option value="spring">Spring</option></select></div>
          </div>
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.animation.exitReverse} onChange={(e) => upd((c) => { c.animation.exitReverse = e.target.checked; return c; }, true)} /> Reverse Exit</label>
            <label className="chk"><input type="checkbox" checked={config.animation.loop} onChange={(e) => upd((c) => { c.animation.loop = e.target.checked; return c; }, true)} /> Loop</label>
          </div>
          <button style={{ justifyContent: "center" }} onClick={() => setSegmentDuration(segId, tl.total, true)}>Sync Clip Length ({tl.total.toFixed(1)}s)</button>
        </CollapsibleSection>

        <CollapsibleSection title="Optional Modules (Off by Default)" defaultOpen={false} onReset={() => upd((c) => { c.extras = { ...def.extras }; return c; }, true)}>
          {([
            ["maskBarsOn", "Top & Bottom Mask Bars"],
            ["verticalRectsOn", "Vertical Accent Rectangles"],
            ["reflectionOn", "Mirrored Reflection"],
            ["bgLinesOn", "Diagonal Background Lines"],
            ["scratchesOn", "Film Scratches Overlay"],
            ["glassBoxOn", "Glass Text Box"],
            ["dashedRingOn", "Dashed Ring"],
            ["imageZoomKfOn", "Keyframed Image Zoom"],
            ["cameraStopsPathOn", "Camera Stops-and-Path"],
          ] as Array<[Exclude<keyof NewsReportExtras, "maskHeightPct">, string]>).map(([k, lbl]) => (
            <label key={k} className="chk"><input type="checkbox" checked={Boolean(config.extras[k])} onChange={(e) => upd((c) => { c.extras[k] = e.target.checked; return c; }, true)} /> {lbl}</label>
          ))}
        </CollapsibleSection>

        <CollapsibleSection title="Export & Preset JSON" defaultOpen={false}>
          <button className="primary" style={{ justifyContent: "center" }} onClick={handleExportPng}>
            <ImageIcon size={12} /> Download PNG Snapshot ({project.aspect.width}×{project.aspect.height})
          </button>
          <div className="field-row">
            <button onClick={() => {
              const blob = new Blob([JSON.stringify(config, null, 2)], { type: "application/json" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = `news_report_${config.badge.toLowerCase()}_${config.aspectKey.replace(":", "x")}.json`;
              a.click();
            }}><Download size={12} /> Save JSON</button>
            <button onClick={() => jsonRef.current?.click()}><Upload size={12} /> Load JSON</button>
          </div>
        </CollapsibleSection>
      </div>
    </aside>
  );
};
