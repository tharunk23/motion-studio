import React, { useRef, useState } from "react";
import { ArrowLeftRight, ArrowUpDown, Download, Image as ImageIcon, ImagePlus, Pause, Play, RefreshCw, RotateCcw, Upload } from "lucide-react";
import {
  CINEMA_FONTS, CINEMA_THEME_PRESETS, computeCinemaTimeline,
  createDefaultCinemaConfig, getCinemaPresetDefaults,
} from "../engine/cinemaDefaults";
import { createCinemaCaches, renderCinemaKeyArtFrame } from "../engine/cinemaRenderer";
import { getCinemaPhaseWindow, getScaledPhasePercents } from "../engine/premiumTiming";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { CinemaConfig } from "../types/scene";
import { CollapsibleSection } from "./CollapsibleSection";

interface Props {
  segId: string;
  config: CinemaConfig;
  libImages: Array<{ name: string; folder: string; url: string; cutoutUrl: string | null }>;
  onRefreshLibrary: () => void;
}

const ASPECT_KEYS: Array<CinemaConfig["aspectKey"]> = ["16:9", "9:16", "1:1", "4:5", "21:9"];

export const CinemaInspector: React.FC<Props> = ({ segId, config, libImages, onRefreshLibrary }) => {
  const {
    project, backendOnline, isPlaying, currentTime,
    updateCinemaConfig, reflowCinemaForAspect, setSegmentDuration, seekTo, setIsPlaying, setStatus,
  } = useProjectStore();
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [cutA, setCutA] = useState(true);
  const [cutB, setCutB] = useState(true);
  const [cutoutModel, setCutoutModel] = useState("u2net_human_seg");
  const fileRef = useRef<HTMLInputElement>(null);
  const jsonRef = useRef<HTMLInputElement>(null);
  const targetRef = useRef<"bg" | "A" | "B">("bg");

  const seg = project.segments.find((s) => s.id === segId);
  const upd = (fn: (c: CinemaConfig) => CinemaConfig, pushUndo = false) => updateCinemaConfig(segId, fn, pushUndo);
  const defaults = createDefaultCinemaConfig(project.aspect);
  const tl = computeCinemaTimeline(config.animation);

  const handleUpload = async (file: File, target: "bg" | "A" | "B") => {
    setBusySlot(target);
    const shouldCut = target !== "bg" && (target === "A" ? cutA : cutB) && backendOnline;
    setStatus(shouldCut ? `Uploading & cutting out Subject ${target} (${cutoutModel})...` : `Uploading ${target}...`);
    try {
      let url = URL.createObjectURL(file);
      if (backendOnline) {
        const res = await api.uploadImage(file, file.name.replace(/\.[^.]+$/, ""), shouldCut, cutoutModel, null, null);
        url = shouldCut && res.cutoutUrl ? res.cutoutUrl : res.url;
        onRefreshLibrary();
      }
      upd((c) => {
        if (target === "bg") c.background.url = url;
        else if (target === "A") c.subjects.urlA = url;
        else c.subjects.urlB = url;
        return c;
      }, true);
      setStatus(`Updated ${target === "bg" ? "background" : `Subject ${target}`}`);
    } catch (e: unknown) {
      setStatus(`Image error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusySlot(null);
    }
  };

  const handleRecut = async (which: "A" | "B") => {
    const cur = which === "A" ? config.subjects.urlA : config.subjects.urlB;
    if (!backendOnline || !cur || cur.startsWith("/media/cutouts/")) return;
    setBusySlot(which);
    try {
      setStatus(`Removing BG on Subject ${which}...`);
      const cutUrl = await api.removeBgLibrary(cur, cutoutModel);
      upd((c) => { if (which === "A") c.subjects.urlA = cutUrl; else c.subjects.urlB = cutUrl; return c; }, true);
      onRefreshLibrary();
      setStatus(`Cutout ready for Subject ${which}`);
    } catch (e: unknown) {
      setStatus(String(e));
    } finally {
      setBusySlot(null);
    }
  };

  const handleDownloadPngPoster = async () => {
    setStatus("Rendering full-res PNG poster...");
    const W = project.aspect.width;
    const H = project.aspect.height;
    const cvs = document.createElement("canvas");
    cvs.width = W; cvs.height = H;
    const ctx = cvs.getContext("2d")!;
    const imgMap = new Map<string, HTMLImageElement>();
    const urls = [config.background.url, config.subjects.urlA, config.subjects.urlB].filter(Boolean);
    await Promise.all(urls.map((u) => new Promise<void>((res) => {
      const im = new Image(); im.crossOrigin = "anonymous";
      im.onload = () => { imgMap.set(u, im); res(); };
      im.onerror = () => res();
      im.src = u;
    })));
    await document.fonts.ready;
    const tSnap = seg ? Math.max(tl.holdStart, currentTime - seg.start) : tl.holdStart;
    renderCinemaKeyArtFrame(ctx, W, H, config, tSnap, imgMap, createCinemaCaches());
    cvs.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `cinema_key_art_${config.aspectKey.replace(":", "x")}.png`;
      a.click();
      setStatus(`Downloaded PNG poster (${W}×${H})`);
    }, "image/png");
  };

  const renderSubjectCard = (which: "A" | "B") => {
    const isA = which === "A";
    const url = isA ? config.subjects.urlA : config.subjects.urlB;
    const cutFlag = isA ? cutA : cutB;
    const setCut = isA ? setCutA : setCutB;
    const slotKey = config.subjects.swapPositions ? (isA ? "subjectB" : "subjectA") : (isA ? "subjectA" : "subjectB");
    const canRecut = backendOnline && (url.startsWith("/media/uploads/") || url.startsWith("/media/doomsday/"));
    return (
      <div
        key={which}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) handleUpload(f, which); }}
        style={{ display: "flex", flexDirection: "column", gap: 4, padding: 6, borderRadius: 6, background: "var(--bg-0)", border: "1px dashed var(--border)" }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 11, fontWeight: 700 }}>{isA ? "Subject A (Rear / Left)" : "Subject B (Front / Right)"}</span>
          <button disabled={busySlot === which} style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => { targetRef.current = which; fileRef.current?.click(); }}>
            <ImagePlus size={10} /> {busySlot === which ? "..." : "Upload"}
          </button>
        </div>
        <select value={url} onChange={(e) => upd((c) => { if (isA) c.subjects.urlA = e.target.value; else c.subjects.urlB = e.target.value; return c; }, true)} style={{ fontSize: 10.5, padding: "3px 5px" }}>
          <option value={url}>Current: {url.split("/").pop()}</option>
          {["cutouts", "doomsday_images", "uploads"].map((grp) => {
            const list = libImages.filter((i) => i.folder === grp);
            if (!list.length) return null;
            return <optgroup key={grp} label={grp}>{list.map((i) => <option key={`${grp}-${i.url}`} value={i.url}>{i.name}</option>)}</optgroup>;
          })}
        </select>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
          <label className="chk" style={{ fontSize: 10 }}><input type="checkbox" checked={cutFlag} onChange={(e) => setCut(e.target.checked)} /> Cutout (BG off)</label>
          <label className="chk" style={{ fontSize: 10 }}><input type="checkbox" checked={isA ? config.subjects.flipA : config.subjects.flipB} onChange={(e) => upd((c) => { if (isA) c.subjects.flipA = e.target.checked; else c.subjects.flipB = e.target.checked; return c; })} /> Flip X</label>
          {canRecut && <button style={{ padding: "1px 5px", fontSize: 9.5 }} onClick={() => handleRecut(which)}>Re-Cut</button>}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 4 }}>
          <div className="field"><span style={{ fontSize: 9 }}>Size {Math.round(config.layout[slotKey].scale * 100)}%</span><input type="range" min={0.4} max={2.0} step={0.02} value={config.layout[slotKey].scale} onChange={(e) => upd((c) => { c.layout[slotKey].scale = Number(e.target.value); return c; })} /></div>
          <div className="field"><span style={{ fontSize: 9 }}>Crop</span><input type="range" min={1} max={2.4} step={0.05} value={isA ? config.subjects.cropZoomA : config.subjects.cropZoomB} onChange={(e) => upd((c) => { if (isA) c.subjects.cropZoomA = Number(e.target.value); else c.subjects.cropZoomB = Number(e.target.value); return c; })} /></div>
          <div className="field"><span style={{ fontSize: 9 }}>PanX</span><input type="range" min={-0.5} max={0.5} step={0.02} value={isA ? config.subjects.panXA : config.subjects.panXB} onChange={(e) => upd((c) => { if (isA) c.subjects.panXA = Number(e.target.value); else c.subjects.panXB = Number(e.target.value); return c; })} /></div>
          <div className="field"><span style={{ fontSize: 9 }}>PanY</span><input type="range" min={-0.5} max={0.5} step={0.02} value={isA ? config.subjects.panYA : config.subjects.panYB} onChange={(e) => upd((c) => { if (isA) c.subjects.panYA = Number(e.target.value); else c.subjects.panYB = Number(e.target.value); return c; })} /></div>
        </div>
      </div>
    );
  };

  // Visual proportional stage bar
  const segPct = (a: number, b: number) => ({
    left: `${(a / Math.max(0.1, tl.total)) * 100}%`,
    width: `${Math.max(2, ((b - a) / Math.max(0.1, tl.total)) * 100)}%`,
  });

  return (
    <aside className="panel right">
      <input ref={fileRef} type="file" accept=".png,.jpg,.jpeg,.webp,.bmp,.gif" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) handleUpload(f, targetRef.current); }} />
      <input ref={jsonRef} type="file" accept=".json" style={{ display: "none" }} onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
        try {
          const parsed = JSON.parse(await f.text()) as CinemaConfig;
          if (parsed.colors && parsed.banner && parsed.subjects) { upd(() => parsed, true); setStatus(`Loaded cinema preset "${f.name}"`); }
        } catch { setStatus("Invalid JSON preset file"); }
      }} />

      <div className="sticky-inspector-bar">
        <span style={{ color: "#f87171", fontWeight: 800, fontSize: 11, flex: 1 }}>★ Cinema</span>
        <button className="primary" style={{ padding: "4px 9px", fontSize: 11 }} onClick={() => setIsPlaying(!isPlaying)}>
          {isPlaying ? <Pause size={11} /> : <Play size={11} />} {isPlaying ? "Pause" : "Play"}
        </button>
        <button style={{ padding: "4px 8px", fontSize: 11 }} title="Replay scene (R)" onClick={() => { if (seg) { seekTo(seg.start); setIsPlaying(true); } }}>
          <RotateCcw size={11} /> Replay
        </button>
      </div>

      <div className="panel-scroll">
        <CollapsibleSection
          title="Layout & Ratio"
          defaultOpen={true}
          onReset={() => upd((c) => {
            const p = getCinemaPresetDefaults(c.aspectKey);
            c.banner = { ...c.banner, ...p.banner };
            c.text.align = p.align;
            c.layout = p.layout;
            return c;
          }, true)}
        >
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4 }}>
            {ASPECT_KEYS.map((k) => (
              <button key={k} className={config.aspectKey === k ? "active" : ""} style={{ padding: "4px 2px", fontSize: 10.5, justifyContent: "center" }} onClick={() => reflowCinemaForAspect(segId, k)}>
                {k}
              </button>
            ))}
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Colors & Theme" defaultOpen={true} onReset={() => upd((c) => { c.colors = { ...defaults.colors }; c.tintHarmony = defaults.tintHarmony; return c; }, true)}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
            {CINEMA_THEME_PRESETS.map((p) => (
              <button key={p.id} style={{ fontSize: 10.5, padding: "4px 6px", justifyContent: "space-between" }} onClick={() => upd((c) => { c.colors = { ...p.colors }; return c; }, true)}>
                <span>{p.label}</span>
                <span style={{ width: 10, height: 10, borderRadius: 99, background: p.colors.banner, border: "1px solid #fff4" }} />
              </button>
            ))}
          </div>
          {([["base", "1. Base & Vignette"], ["banner", "2. Banner Accent"], ["text", "3. Main Text"]] as Array<[keyof CinemaConfig["colors"], string]>).map(([k, lbl]) => (
            <div key={k} style={{ display: "grid", gridTemplateColumns: "1fr 32px 76px", gap: 6, alignItems: "center" }}>
              <span style={{ fontSize: 11, color: "var(--text-1)" }}>{lbl}</span>
              <input type="color" value={config.colors[k]} onChange={(e) => upd((c) => { c.colors[k] = e.target.value; return c; })} />
              <input type="text" value={config.colors[k]} style={{ padding: "3px 6px", fontSize: 11, fontFamily: "JetBrains Mono, monospace" }} onChange={(e) => upd((c) => { c.colors[k] = e.target.value; return c; })} />
            </div>
          ))}
          <div className="field"><span style={{ display: "flex", justifyContent: "space-between" }}>Theme Tint Harmony<span>{config.tintHarmony}%</span></span><input type="range" min={0} max={100} value={config.tintHarmony} onChange={(e) => upd((c) => { c.tintHarmony = Number(e.target.value); return c; })} /></div>
        </CollapsibleSection>

        <CollapsibleSection
          title="Background"
          defaultOpen={false}
          right={<button className="icon-btn" title="Refresh folders" style={{ padding: "2px 4px", border: "none", background: "transparent" }} onClick={onRefreshLibrary}><RefreshCw size={10} /></button>}
          onReset={() => upd((c) => { c.background = { ...defaults.background }; return c; }, true)}
        >
          <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) handleUpload(f, "bg"); }} style={{ display: "flex", gap: 5, alignItems: "center" }}>
            <select value={config.background.url} onChange={(e) => upd((c) => { c.background.url = e.target.value; return c; }, true)} style={{ flex: 1, fontSize: 10.5 }}>
              <option value={config.background.url}>Current: {config.background.url.split("/").pop()}</option>
              {["doomsday_images", "uploads"].map((grp) => {
                const list = libImages.filter((i) => i.folder === grp);
                if (!list.length) return null;
                return <optgroup key={grp} label={grp}>{list.map((i) => <option key={`${grp}-${i.url}`} value={i.url}>{i.name}</option>)}</optgroup>;
              })}
            </select>
            <button disabled={busySlot === "bg"} onClick={() => { targetRef.current = "bg"; fileRef.current?.click(); }}><ImagePlus size={11} /></button>
          </div>
          <div className="field-row">
            <div className="field"><span>Opacity ({config.background.opacity}%)</span><input type="range" min={0} max={100} value={config.background.opacity} onChange={(e) => upd((c) => { c.background.opacity = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Blend</span><select value={config.background.blendMode} onChange={(e) => upd((c) => { c.background.blendMode = e.target.value as CinemaConfig["background"]["blendMode"]; return c; })}><option value="normal">Normal</option><option value="multiply">Multiply</option><option value="soft-light">Soft Light</option><option value="overlay">Overlay</option><option value="screen">Screen</option></select></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Desat ({config.background.desaturate}%)</span><input type="range" min={0} max={100} value={config.background.desaturate} onChange={(e) => upd((c) => { c.background.desaturate = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Blur ({config.background.blur}px)</span><input type="range" min={0} max={20} step={0.5} value={config.background.blur} onChange={(e) => upd((c) => { c.background.blur = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Bright</span><input type="range" min={0.4} max={1.8} step={0.05} value={config.background.brightness} onChange={(e) => upd((c) => { c.background.brightness = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Contrast</span><input type="range" min={0.5} max={2.0} step={0.05} value={config.background.contrast} onChange={(e) => upd((c) => { c.background.contrast = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Mist ({config.background.mistOpacity}%)</span><input type="range" min={0} max={100} value={config.background.mistOpacity} onChange={(e) => upd((c) => { c.background.mistOpacity = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Mist H ({config.background.mistHeight}%)</span><input type="range" min={10} max={100} value={config.background.mistHeight} onChange={(e) => upd((c) => { c.background.mistHeight = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Bot Vig ({config.background.vignetteOpacity}%)</span><input type="range" min={0} max={100} value={config.background.vignetteOpacity} onChange={(e) => upd((c) => { c.background.vignetteOpacity = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Vig H ({config.background.vignetteHeight}%)</span><input type="range" min={10} max={70} value={config.background.vignetteHeight} onChange={(e) => upd((c) => { c.background.vignetteHeight = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Vig Soft ({config.background.vignetteSoftness}%)</span><input type="range" min={10} max={100} value={config.background.vignetteSoftness} onChange={(e) => upd((c) => { c.background.vignetteSoftness = Number(e.target.value); return c; })} /></div>
            <label className="chk" style={{ alignSelf: "end" }}><input type="checkbox" checked={config.background.kenBurns} onChange={(e) => upd((c) => { c.background.kenBurns = e.target.checked; return c; })} /> Ken Burns</label>
          </div>
          <div className="field-row">
            <div className="field"><span>Crop {config.background.cropZoom.toFixed(1)}×</span><input type="range" min={1} max={2.2} step={0.05} value={config.background.cropZoom} onChange={(e) => upd((c) => { c.background.cropZoom = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Pan X</span><input type="range" min={-0.5} max={0.5} step={0.02} value={config.background.panX} onChange={(e) => upd((c) => { c.background.panX = Number(e.target.value); return c; })} /></div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Banner (Crimson Bar)" defaultOpen={false} onReset={() => upd((c) => { c.banner = { ...defaults.banner }; return c; }, true)}>
          <div className="field-row">
            <div className="field"><span>Width ({Math.round(config.banner.width * 100)}%)</span><input type="range" min={0.3} max={1.05} step={0.01} value={config.banner.width} onChange={(e) => upd((c) => { c.banner.width = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Height ({Math.round(config.banner.height * 100)}%)</span><input type="range" min={0.14} max={0.65} step={0.01} value={config.banner.height} onChange={(e) => upd((c) => { c.banner.height = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Pos Y ({Math.round(config.banner.posY * 100)}%)</span><input type="range" min={0.1} max={0.85} step={0.01} value={config.banner.posY} onChange={(e) => upd((c) => { c.banner.posY = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Opacity ({config.banner.opacity}%)</span><input type="range" min={0} max={100} value={config.banner.opacity} onChange={(e) => upd((c) => { c.banner.opacity = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Grunge ({config.banner.grungeIntensity}%)</span><input type="range" min={0} max={100} value={config.banner.grungeIntensity} onChange={(e) => upd((c) => { c.banner.grungeIntensity = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Inner Vig ({config.banner.innerVignette}%)</span><input type="range" min={0} max={100} value={config.banner.innerVignette} onChange={(e) => upd((c) => { c.banner.innerVignette = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Radius ({config.banner.cornerRadius}px)</span><input type="range" min={0} max={32} value={config.banner.cornerRadius} onChange={(e) => upd((c) => { c.banner.cornerRadius = Number(e.target.value); return c; })} /></div>
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              <label className="chk" style={{ fontSize: 10.5 }}><input type="checkbox" checked={config.banner.roughEdge} onChange={(e) => upd((c) => { c.banner.roughEdge = e.target.checked; return c; })} /> Rough Edge</label>
              <label className="chk" style={{ fontSize: 10.5 }}><input type="checkbox" checked={config.banner.inFront} onChange={(e) => upd((c) => { c.banner.inFront = e.target.checked; return c; })} /> In Front</label>
            </div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Portraits (Subject A & B)" defaultOpen={true} onReset={() => upd((c) => { c.subjects = { ...defaults.subjects }; return c; }, true)}>
          <div className="field-row">
            <button style={{ justifyContent: "center", fontSize: 10.5 }} onClick={() => upd((c) => { c.subjects.swapOrder = !c.subjects.swapOrder; return c; }, true)}>
              <ArrowUpDown size={11} /> Swap Front/Back
            </button>
            <button style={{ justifyContent: "center", fontSize: 10.5 }} onClick={() => upd((c) => { c.subjects.swapPositions = !c.subjects.swapPositions; return c; }, true)}>
              <ArrowLeftRight size={11} /> Swap Left/Right
            </button>
          </div>
          {renderSubjectCard("A")}
          {renderSubjectCard("B")}
          <div className="field-row">
            <div className="field"><span>Sat ({config.subjects.saturation}%)</span><input type="range" min={0} max={120} value={config.subjects.saturation} onChange={(e) => upd((c) => { c.subjects.saturation = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Warmth ({config.subjects.warmth})</span><input type="range" min={-50} max={50} value={config.subjects.warmth} onChange={(e) => upd((c) => { c.subjects.warmth = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Contrast</span><input type="range" min={0.5} max={2.0} step={0.05} value={config.subjects.contrast} onChange={(e) => upd((c) => { c.subjects.contrast = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Bright</span><input type="range" min={0.5} max={1.6} step={0.05} value={config.subjects.brightness} onChange={(e) => upd((c) => { c.subjects.brightness = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Feather ({config.subjects.bottomFeather}%)</span><input type="range" min={0} max={100} value={config.subjects.bottomFeather} onChange={(e) => upd((c) => { c.subjects.bottomFeather = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Sep Shadow ({config.subjects.sepShadow}%)</span><input type="range" min={0} max={100} value={config.subjects.sepShadow} onChange={(e) => upd((c) => { c.subjects.sepShadow = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field"><span style={{ display: "flex", justifyContent: "space-between" }}>Theme Tint Strength<span>{config.subjects.tintStrength}%</span></span><input type="range" min={0} max={100} value={config.subjects.tintStrength} onChange={(e) => upd((c) => { c.subjects.tintStrength = Number(e.target.value); return c; })} /></div>
        </CollapsibleSection>

        <CollapsibleSection title="Text & Distress" defaultOpen={true} onReset={() => upd((c) => { c.text = { ...defaults.text }; return c; }, true)}>
          <div className="field"><span>Title Lines (Enter for stacked lines)</span><textarea rows={2} value={config.text.heading} onChange={(e) => upd((c) => { c.text.heading = e.target.value; return c; })} /></div>
          <div className="field-row">
            <div className="field"><span>Font</span><select value={config.text.fontFamily} onChange={(e) => upd((c) => { c.text.fontFamily = e.target.value; return c; })}>{CINEMA_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
            <div className="field"><span>Size ({Math.round(config.text.fontSize * 100)}%)</span><input type="range" min={0.4} max={1.8} step={0.04} value={config.text.fontSize} onChange={(e) => upd((c) => { c.text.fontSize = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Line H ({config.text.lineHeight.toFixed(2)})</span><input type="range" min={0.7} max={1.4} step={0.02} value={config.text.lineHeight} onChange={(e) => upd((c) => { c.text.lineHeight = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Track ({config.text.letterSpacing.toFixed(2)})</span><input type="range" min={-0.05} max={0.28} step={0.01} value={config.text.letterSpacing} onChange={(e) => upd((c) => { c.text.letterSpacing = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Distress ({config.text.distress}%)</span><input type="range" min={0} max={100} value={config.text.distress} onChange={(e) => upd((c) => { c.text.distress = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Shadow ({config.text.shadow})</span><input type="range" min={0} max={60} value={config.text.shadow} onChange={(e) => upd((c) => { c.text.shadow = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Align</span><select value={config.text.align} onChange={(e) => upd((c) => { c.text.align = e.target.value as CinemaConfig["text"]["align"]; return c; })}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></div>
            <div className="field"><span>V-Align</span><select value={config.text.vAlign} onChange={(e) => upd((c) => { c.text.vAlign = e.target.value as CinemaConfig["text"]["vAlign"]; return c; })}><option value="top">Top</option><option value="middle">Middle</option><option value="bottom">Bottom</option></select></div>
          </div>
          <label className="chk"><input type="checkbox" checked={config.text.showTagline} onChange={(e) => upd((c) => { c.text.showTagline = e.target.checked; return c; })} /> Show Tagline below banner</label>
          {config.text.showTagline && <input type="text" value={config.text.tagline} onChange={(e) => upd((c) => { c.text.tagline = e.target.value; return c; })} />}
          <label className="chk"><input type="checkbox" checked={config.text.showCredit} onChange={(e) => upd((c) => { c.text.showCredit = e.target.checked; return c; })} /> Show Top Credit</label>
          {config.text.showCredit && <input type="text" value={config.text.credit} onChange={(e) => upd((c) => { c.text.credit = e.target.value; return c; })} />}
          <label className="chk"><input type="checkbox" checked={config.text.showYear} onChange={(e) => upd((c) => { c.text.showYear = e.target.checked; return c; })} /> Show Release Year</label>
          {config.text.showYear && <input type="text" value={config.text.year} onChange={(e) => upd((c) => { c.text.year = e.target.value; return c; })} />}
        </CollapsibleSection>

        <CollapsibleSection title={`Animation (${seg ? `${Math.max(0.05, seg.end - seg.start).toFixed(1)}s` : `${tl.total.toFixed(1)}s`}${seg && getScaledPhasePercents(seg.end - seg.start, getCinemaPhaseWindow(config)).isAdapted ? " auto-fit" : ""})`} defaultOpen={false} onReset={() => upd((c) => { c.animation = { ...defaults.animation }; return c; }, true)}>
          {/* Labeled visual stage timeline strip */}
          <div style={{ position: "relative", height: 18, background: "var(--bg-0)", border: "1px solid var(--border)", borderRadius: 4, overflow: "hidden", fontSize: 8.5, fontWeight: 700, color: "#fff" }}>
            <div style={{ position: "absolute", top: 0, bottom: 0, background: "#475569", display: "grid", placeItems: "center", ...segPct(tl.s1Start, tl.s1End) }}>S1</div>
            <div style={{ position: "absolute", top: 0, bottom: 0, background: "#9e0b0f", display: "grid", placeItems: "center", ...segPct(tl.s2Start, tl.s2End) }}>S2</div>
            <div style={{ position: "absolute", top: 0, bottom: 0, background: "#d97706", display: "grid", placeItems: "center", ...segPct(tl.s3Start, tl.s3End) }}>S3</div>
            <div style={{ position: "absolute", top: 0, bottom: 0, background: "#2563eb", opacity: 0.78, display: "grid", placeItems: "center", ...segPct(tl.s4Start, tl.s4End) }}>S4</div>
            <div style={{ position: "absolute", top: 0, bottom: 0, background: "#166534", display: "grid", placeItems: "center", ...segPct(tl.holdStart, tl.holdEnd) }}>Hold</div>
            {config.animation.exitOn && <div style={{ position: "absolute", top: 0, bottom: 0, background: "#7c3aed", display: "grid", placeItems: "center", ...segPct(tl.exitStart, tl.total) }}>Exit</div>}
          </div>
          <div className="field-row">
            <div className="field"><span>S1 BG ({config.animation.bgFadeDur.toFixed(2)}s)</span><input type="range" min={0} max={4} step={0.05} value={config.animation.bgFadeDur} onChange={(e) => upd((c) => { c.animation.bgFadeDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>S2 Delay ({config.animation.bannerDelay.toFixed(2)}s)</span><input type="range" min={0} max={2.5} step={0.05} value={config.animation.bannerDelay} onChange={(e) => upd((c) => { c.animation.bannerDelay = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Banner Style</span><select value={config.animation.bannerStyle} onChange={(e) => upd((c) => { c.animation.bannerStyle = e.target.value as CinemaConfig["animation"]["bannerStyle"]; return c; })}><option value="wipeLeft">Wipe L→R</option><option value="wipeCenter">Wipe Center</option><option value="slideLeft">Slide Left</option><option value="fade">Fade In</option></select></div>
            <div className="field"><span>S2 Dur ({config.animation.bannerDur.toFixed(2)}s)</span><input type="range" min={0.1} max={3.5} step={0.05} value={config.animation.bannerDur} onChange={(e) => upd((c) => { c.animation.bannerDur = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Title Style</span><select value={config.animation.titleStyle} onChange={(e) => upd((c) => { c.animation.titleStyle = e.target.value as CinemaConfig["animation"]["titleStyle"]; return c; })}><option value="maskSlideUp">Masked Rise</option><option value="fadeTrack">Fade + Track</option><option value="slideLeft">Slide Left</option><option value="wipeH">Wipe H</option></select></div>
            <div className="field"><span>S3 Dur ({config.animation.titleDur.toFixed(2)}s)</span><input type="range" min={0.1} max={3.5} step={0.05} value={config.animation.titleDur} onChange={(e) => upd((c) => { c.animation.titleDur = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>S3 Stagger ({config.animation.titleStagger.toFixed(2)}s)</span><input type="range" min={0} max={0.6} step={0.02} value={config.animation.titleStagger} onChange={(e) => upd((c) => { c.animation.titleStagger = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>S4 Dur ({config.animation.subjDur.toFixed(2)}s)</span><input type="range" min={0.1} max={4.0} step={0.05} value={config.animation.subjDur} onChange={(e) => upd((c) => { c.animation.subjDur = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>S4 Stagger ({config.animation.subjStagger.toFixed(2)}s)</span><input type="range" min={0} max={0.6} step={0.02} value={config.animation.subjStagger} onChange={(e) => upd((c) => { c.animation.subjStagger = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Hold ({config.animation.holdDur.toFixed(1)}s)</span><input type="range" min={1} max={10} step={0.2} value={config.animation.holdDur} onChange={(e) => upd((c) => { c.animation.holdDur = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field"><span>Easing</span><select value={config.animation.easing} onChange={(e) => upd((c) => { c.animation.easing = e.target.value as CinemaConfig["animation"]["easing"]; return c; })}><option value="easeOutCubic">Ease-Out Cubic</option><option value="easeOutExpo">Ease-Out Expo</option><option value="easeInOut">Ease-In-Out Cubic</option><option value="spring">Spring</option></select></div>
          <div className="field-row">
            <label className="chk"><input type="checkbox" checked={config.animation.parallax} onChange={(e) => upd((c) => { c.animation.parallax = e.target.checked; return c; })} /> Parallax</label>
            <label className="chk"><input type="checkbox" checked={config.animation.exitOn} onChange={(e) => upd((c) => { c.animation.exitOn = e.target.checked; return c; })} /> Exit Anim</label>
            <label className="chk"><input type="checkbox" checked={config.animation.loop} onChange={(e) => upd((c) => { c.animation.loop = e.target.checked; return c; })} /> Loop</label>
            <button style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => setSegmentDuration(segId, tl.total, true)}>Sync {tl.total}s</button>
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Film FX Overlay" defaultOpen={false} onReset={() => upd((c) => { c.filmFx = { ...defaults.filmFx }; return c; }, true)}>
          {([
            ["grainOn", "grain", "Film Grain"],
            ["dustOn", "dust", "Dust Specks"],
            ["scratchesOn", "scratches", "Scratches"],
            ["vignetteOn", "vignette", "Edge Vignette"],
            ["flickerOn", "flicker", "Flicker"],
          ] as Array<["grainOn" | "dustOn" | "scratchesOn" | "vignetteOn" | "flickerOn", "grain" | "dust" | "scratches" | "vignette" | "flicker", string]>).map(([onK, valK, lbl]) => (
            <div key={valK} style={{ display: "grid", gridTemplateColumns: "110px 1fr 34px", gap: 6, alignItems: "center" }}>
              <label className="chk" style={{ fontSize: 11 }}><input type="checkbox" checked={config.filmFx[onK]} onChange={(e) => upd((c) => { c.filmFx[onK] = e.target.checked; return c; })} /> {lbl}</label>
              <input type="range" min={0} max={100} value={config.filmFx[valK]} onChange={(e) => upd((c) => { c.filmFx[valK] = Number(e.target.value); return c; })} />
              <span className="hint" style={{ fontSize: 10, textAlign: "right" }}>{config.filmFx[valK]}%</span>
            </div>
          ))}
        </CollapsibleSection>

        <CollapsibleSection title="Export & Preset JSON" defaultOpen={false}>
          <button className="primary" style={{ justifyContent: "center" }} onClick={handleDownloadPngPoster}>
            <ImageIcon size={12} /> Download PNG Poster ({project.aspect.width}×{project.aspect.height})
          </button>
          <div className="field-row">
            <button onClick={() => {
              const blob = new Blob([JSON.stringify(config, null, 2)], { type: "application/json" });
              const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "cinema_key_art_preset.json"; a.click();
            }}><Download size={12} /> Save JSON</button>
            <button onClick={() => jsonRef.current?.click()}><Upload size={12} /> Load JSON</button>
          </div>
        </CollapsibleSection>
      </div>
    </aside>
  );
};
