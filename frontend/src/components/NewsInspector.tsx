import React, { useRef, useState } from "react";
import { Download, ImagePlus, Pause, Play, RefreshCw, RotateCcw, Shuffle, Upload } from "lucide-react";
import {
  createDefaultNewsConfig, getNewsLayoutForKey, NEWS_BODY_FONTS,
  NEWS_HEADING_FONTS, NEWS_THEME_PRESETS, shuffleNewsFillerText,
} from "../engine/newsDefaults";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { NewsConfig } from "../types/scene";
import { CollapsibleSection } from "./CollapsibleSection";

interface Props {
  segId: string;
  config: NewsConfig;
  libImages: Array<{ name: string; folder: string; url: string; cutoutUrl: string | null }>;
  onRefreshLibrary: () => void;
}

const ASPECT_KEYS: Array<NewsConfig["aspectKey"]> = ["16:9", "9:16", "1:1", "4:5", "21:9"];

export const NewsInspector: React.FC<Props> = ({ segId, config, libImages, onRefreshLibrary }) => {
  const {
    project, backendOnline, isPlaying, updateNewsConfig, reflowNewsForAspect,
    setSegmentDuration, seekTo, setIsPlaying, setStatus,
  } = useProjectStore();
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [cutMain, setCutMain] = useState(true);
  const [cutSec, setCutSec] = useState(true);
  const [cutoutModel, setCutoutModel] = useState("u2net_human_seg");
  const fileRef = useRef<HTMLInputElement>(null);
  const jsonRef = useRef<HTMLInputElement>(null);
  const targetSlotRef = useRef<"main" | "secondary">("main");

  const seg = project.segments.find((s) => s.id === segId);
  const upd = (fn: (c: NewsConfig) => NewsConfig, pushUndo = false) => updateNewsConfig(segId, fn, pushUndo);
  const defaults = createDefaultNewsConfig(project.aspect);

  const handleImageFile = async (file: File, slot: "main" | "secondary") => {
    setBusySlot(slot);
    const shouldCut = (slot === "main" ? cutMain : cutSec) && backendOnline;
    setStatus(shouldCut ? `Uploading & cutting out ${slot} (${cutoutModel})...` : `Uploading ${slot} image...`);
    try {
      let url = URL.createObjectURL(file);
      if (backendOnline) {
        const res = await api.uploadImage(file, file.name.replace(/\.[^.]+$/, ""), shouldCut, cutoutModel, null, null);
        url = shouldCut && res.cutoutUrl ? res.cutoutUrl : res.url;
        onRefreshLibrary();
      }
      upd((c) => { c.images[slot] = url; return c; }, true);
      setStatus(`Updated ${slot} image`);
    } catch (e: unknown) {
      setStatus(`Image error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusySlot(null);
    }
  };

  const handleRecutCurrent = async (slot: "main" | "secondary") => {
    const cur = config.images[slot];
    if (!backendOnline || !cur || cur.startsWith("/media/cutouts/")) return;
    setBusySlot(slot);
    setStatus(`Removing BG on ${slot} (${cutoutModel})...`);
    try {
      const cutUrl = await api.removeBgLibrary(cur, cutoutModel);
      upd((c) => { c.images[slot] = cutUrl; return c; }, true);
      onRefreshLibrary();
      setStatus(`Cutout ready for ${slot}`);
    } catch (e: unknown) {
      setStatus(String(e));
    } finally {
      setBusySlot(null);
    }
  };

  const renderSlot = (slot: "main" | "secondary", label: string) => {
    const imgCfg = slot === "main" ? config.mainImage : config.secondaryImage;
    const cutFlag = slot === "main" ? cutMain : cutSec;
    const setCut = slot === "main" ? setCutMain : setCutSec;
    const canRecut = backendOnline && (config.images[slot].startsWith("/media/uploads/") || config.images[slot].startsWith("/media/doomsday/"));

    return (
      <div
        key={slot}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) handleImageFile(f, slot);
        }}
        style={{ display: "flex", flexDirection: "column", gap: 5, padding: 7, borderRadius: 6, background: "var(--bg-0)", border: "1px dashed var(--border)" }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 11, fontWeight: 700 }}>{label}</span>
          <button
            disabled={busySlot === slot}
            style={{ padding: "3px 7px", fontSize: 10.5 }}
            onClick={() => { targetSlotRef.current = slot; fileRef.current?.click(); }}
          >
            <ImagePlus size={11} /> {busySlot === slot ? "..." : "Upload / Drop"}
          </button>
        </div>
        <select
          value={config.images[slot] || ""}
          onChange={(e) => { const u = e.target.value; if (u) upd((c) => { c.images[slot] = u; return c; }, true); }}
          style={{ fontSize: 11, padding: "4px 6px" }}
        >
          <option value={config.images[slot]}>Current: {config.images[slot].split("/").pop()}</option>
          {["cutouts", "doomsday_images", "uploads"].map((grp) => {
            const list = libImages.filter((i) => i.folder === grp);
            if (!list.length) return null;
            return (
              <optgroup key={grp} label={grp}>
                {list.map((i) => <option key={`${grp}-${i.url}`} value={i.url}>{i.name}</option>)}
              </optgroup>
            );
          })}
        </select>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <label className="chk" style={{ fontSize: 10.5 }}>
            <input type="checkbox" checked={cutFlag} onChange={(e) => setCut(e.target.checked)} />
            Cutout (Remove BG)
          </label>
          {canRecut && (
            <button disabled={busySlot === slot} style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => handleRecutCurrent(slot)}>
              Re-Cut BG
            </button>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span className="hint" style={{ fontSize: 10, minWidth: 54 }}>Size {Math.round(config.layout[slot].scale * 100)}%</span>
          <input type="range" min={0.45} max={2.0} step={0.02} value={config.layout[slot].scale} onChange={(e) => upd((c) => { c.layout[slot].scale = Number(e.target.value); return c; })} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4 }}>
          <div className="field"><span style={{ fontSize: 9.5 }}>Crop {imgCfg.cropZoom.toFixed(1)}×</span><input type="range" min={1} max={2.5} step={0.05} value={imgCfg.cropZoom} onChange={(e) => upd((c) => { (slot === "main" ? c.mainImage : c.secondaryImage).cropZoom = Number(e.target.value); return c; })} /></div>
          <div className="field"><span style={{ fontSize: 9.5 }}>Pan X</span><input type="range" min={-0.5} max={0.5} step={0.02} value={imgCfg.panX} onChange={(e) => upd((c) => { (slot === "main" ? c.mainImage : c.secondaryImage).panX = Number(e.target.value); return c; })} /></div>
          <div className="field"><span style={{ fontSize: 9.5 }}>Pan Y</span><input type="range" min={-0.5} max={0.5} step={0.02} value={imgCfg.panY} onChange={(e) => upd((c) => { (slot === "main" ? c.mainImage : c.secondaryImage).panY = Number(e.target.value); return c; })} /></div>
        </div>
      </div>
    );
  };

  return (
    <aside className="panel right">
      <input
        ref={fileRef} type="file" accept=".png,.jpg,.jpeg,.webp,.bmp,.gif" style={{ display: "none" }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) handleImageFile(f, targetSlotRef.current); }}
      />
      <input
        ref={jsonRef} type="file" accept=".json" style={{ display: "none" }}
        onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = "";
          if (!f) return;
          try {
            const parsed = JSON.parse(await f.text()) as NewsConfig;
            if (parsed.colors && parsed.layout && parsed.text) {
              upd(() => parsed, true);
              setStatus(`Loaded news preset "${f.name}"`);
            }
          } catch { setStatus("Invalid JSON preset file"); }
        }}
      />

      <div className="sticky-inspector-bar">
        <span style={{ color: "#fb7185", fontWeight: 800, fontSize: 11, flex: 1 }}>★ News</span>
        <button className="primary" style={{ padding: "4px 9px", fontSize: 11 }} onClick={() => setIsPlaying(!isPlaying)}>
          {isPlaying ? <Pause size={11} /> : <Play size={11} />} {isPlaying ? "Pause" : "Play"}
        </button>
        <button style={{ padding: "4px 8px", fontSize: 11 }} title="Replay scene (R)" onClick={() => { if (seg) { seekTo(seg.start); setIsPlaying(true); } }}>
          <RotateCcw size={11} /> Replay
        </button>
      </div>

      <div className="panel-scroll">
        <CollapsibleSection title="Aspect & Layout" defaultOpen={true} onReset={() => upd((c) => { c.layout = getNewsLayoutForKey(c.aspectKey); return c; }, true)}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4 }}>
            {ASPECT_KEYS.map((k) => (
              <button key={k} className={config.aspectKey === k ? "active" : ""} style={{ padding: "4px 2px", fontSize: 10.5, justifyContent: "center" }} onClick={() => reflowNewsForAspect(segId, k)}>
                {k}
              </button>
            ))}
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Colors (3 Synced)" defaultOpen={true} onReset={() => upd((c) => { c.colors = { ...defaults.colors }; return c; }, true)}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
            {NEWS_THEME_PRESETS.map((p) => (
              <button key={p.id} style={{ fontSize: 10.5, padding: "4px 6px", justifyContent: "space-between" }} onClick={() => upd((c) => { c.colors = { ...p.colors }; return c; }, true)}>
                <span>{p.label}</span>
                <span style={{ width: 10, height: 10, borderRadius: 99, background: p.colors.accent, border: "1px solid #0004" }} />
              </button>
            ))}
          </div>
          {([["paper", "1. Paper (BG)"], ["accent", "2. Accent (Bars/Outline)"], ["ink", "3. Ink (Text/Darks)"]] as Array<[keyof NewsConfig["colors"], string]>).map(([k, lbl]) => (
            <div key={k} style={{ display: "grid", gridTemplateColumns: "1fr 32px 76px", gap: 6, alignItems: "center" }}>
              <span style={{ fontSize: 11, color: "var(--text-1)" }}>{lbl}</span>
              <input type="color" value={config.colors[k]} onChange={(e) => upd((c) => { c.colors[k] = e.target.value; return c; })} />
              <input type="text" value={config.colors[k]} style={{ padding: "3px 6px", fontSize: 11, fontFamily: "JetBrains Mono, monospace" }} onChange={(e) => upd((c) => { c.colors[k] = e.target.value; return c; })} />
            </div>
          ))}
        </CollapsibleSection>

        <CollapsibleSection
          title="Images (Main & Secondary)"
          defaultOpen={true}
          right={<button className="icon-btn" title="Refresh folders" style={{ padding: "2px 4px", border: "none", background: "transparent" }} onClick={onRefreshLibrary}><RefreshCw size={10} /></button>}
        >
          <div className="field">
            <span>BG Removal Model</span>
            <select value={cutoutModel} onChange={(e) => setCutoutModel(e.target.value)} style={{ fontSize: 10.5, padding: "3px 5px" }}>
              <option value="u2net_human_seg">human (best for portraits)</option>
              <option value="silueta">silueta (fast)</option>
              <option value="u2netp">u2netp (tiny)</option>
              <option value="isnet-general-use">isnet (detail)</option>
            </select>
          </div>
          {renderSlot("main", "1. Main Cutout Portrait (B&W)")}
          {renderSlot("secondary", "2. Secondary Tinted Cutout")}
        </CollapsibleSection>

        <CollapsibleSection title="Heading & Subheading" defaultOpen={true} onReset={() => upd((c) => { c.text = { ...defaults.text }; return c; }, true)}>
          <div className="field"><span>Main Heading (auto-wraps into marker bars)</span><textarea rows={2} value={config.text.heading} onChange={(e) => upd((c) => { c.text.heading = e.target.value; return c; })} /></div>
          <div className="field-row">
            <div className="field"><span>Heading Font</span><select value={config.text.headingFont} onChange={(e) => upd((c) => { c.text.headingFont = e.target.value; return c; })}>{NEWS_HEADING_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
            <div className="field"><span>Serif / Body Font</span><select value={config.text.bodyFont} onChange={(e) => upd((c) => { c.text.bodyFont = e.target.value; return c; })}>{NEWS_BODY_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Size ({Math.round(config.text.headingSize * 100)}%)</span><input type="range" min={0.5} max={1.8} step={0.05} value={config.text.headingSize} onChange={(e) => upd((c) => { c.text.headingSize = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Spacing ({config.text.letterSpacing.toFixed(2)})</span><input type="range" min={-0.06} max={0.2} step={0.01} value={config.text.letterSpacing} onChange={(e) => upd((c) => { c.text.letterSpacing = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Bar Pad X ({config.text.barPadX})</span><input type="range" min={4} max={42} step={1} value={config.text.barPadX} onChange={(e) => upd((c) => { c.text.barPadX = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Bar Pad Y ({config.text.barPadY})</span><input type="range" min={2} max={24} step={1} value={config.text.barPadY} onChange={(e) => upd((c) => { c.text.barPadY = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Bar Offset Rand ({config.text.barOffsetRand})</span><input type="range" min={0} max={28} step={1} value={config.text.barOffsetRand} onChange={(e) => upd((c) => { c.text.barOffsetRand = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Bar Rot Rand ({config.text.barRotRand.toFixed(1)}°)</span><input type="range" min={0} max={4.5} step={0.2} value={config.text.barRotRand} onChange={(e) => upd((c) => { c.text.barRotRand = Number(e.target.value); return c; })} /></div>
          </div>
          <label className="chk"><input type="checkbox" checked={config.text.showSubheading} onChange={(e) => upd((c) => { c.text.showSubheading = e.target.checked; return c; })} /> Show Subheading</label>
          {config.text.showSubheading && (
            <>
              <input type="text" placeholder="One-line subheading" value={config.text.subheading} onChange={(e) => upd((c) => { c.text.subheading = e.target.value; return c; })} />
              <div className="field-row">
                <input type="text" placeholder="Highlighted words" value={config.text.subheadingHighlight} onChange={(e) => upd((c) => { c.text.subheadingHighlight = e.target.value; return c; })} />
                <input type="range" min={0.6} max={1.6} step={0.05} value={config.text.subheadingSize} onChange={(e) => upd((c) => { c.text.subheadingSize = Number(e.target.value); return c; })} />
              </div>
            </>
          )}
        </CollapsibleSection>

        <CollapsibleSection title="Paper, Halftone & Splatter" defaultOpen={false} onReset={() => upd((c) => { c.bgFx = { ...defaults.bgFx }; return c; }, true)}>
          <div className="field"><span>Paper Texture ({config.bgFx.paperTexture}%)</span><input type="range" min={0} max={100} value={config.bgFx.paperTexture} onChange={(e) => upd((c) => { c.bgFx.paperTexture = Number(e.target.value); return c; })} /></div>
          <div className="field-row">
            <div className="field"><span>Dot Size ({config.bgFx.dotSize})</span><input type="range" min={0.5} max={8} step={0.2} value={config.bgFx.dotSize} onChange={(e) => upd((c) => { c.bgFx.dotSize = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Spacing ({config.bgFx.dotSpacing})</span><input type="range" min={8} max={44} step={1} value={config.bgFx.dotSpacing} onChange={(e) => upd((c) => { c.bgFx.dotSpacing = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field"><span>Halftone Opacity ({config.bgFx.dotOpacity}%)</span><input type="range" min={0} max={100} value={config.bgFx.dotOpacity} onChange={(e) => upd((c) => { c.bgFx.dotOpacity = Number(e.target.value); return c; })} /></div>
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.bgFx.tornCorners} onChange={(e) => upd((c) => { c.bgFx.tornCorners = e.target.checked; return c; })} /> Torn Corners</label>
            <input type="range" min={0} max={100} value={config.bgFx.tornIntensity} onChange={(e) => upd((c) => { c.bgFx.tornIntensity = Number(e.target.value); return c; })} />
          </div>
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.bgFx.inkSplatter} onChange={(e) => upd((c) => { c.bgFx.inkSplatter = e.target.checked; return c; })} /> Ink Splatter</label>
            <input type="range" min={0} max={100} value={config.bgFx.splatterIntensity} onChange={(e) => upd((c) => { c.bgFx.splatterIntensity = Number(e.target.value); return c; })} />
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Blurry Decorative Text" defaultOpen={false} onReset={() => upd((c) => { c.blurryFx = { ...defaults.blurryFx }; return c; }, true)}>
          <div className="field"><span>Shared Blur ({config.blurryFx.blurAmount.toFixed(1)}px)</span><input type="range" min={0} max={14} step={0.2} value={config.blurryFx.blurAmount} onChange={(e) => upd((c) => { c.blurryFx.blurAmount = Number(e.target.value); return c; })} /></div>
          <div className="field-row">
            <label className="chk"><input type="checkbox" checked={config.blurryFx.showSocialCards} onChange={(e) => upd((c) => { c.blurryFx.showSocialCards = e.target.checked; return c; })} /> Social Cards</label>
            <label className="chk"><input type="checkbox" checked={config.blurryFx.showParagraph} onChange={(e) => upd((c) => { c.blurryFx.showParagraph = e.target.checked; return c; })} /> Newspaper Text</label>
            <label className="chk"><input type="checkbox" checked={config.blurryFx.showMiniSub} onChange={(e) => upd((c) => { c.blurryFx.showMiniSub = e.target.checked; return c; })} /> Mini Subheading</label>
            <label className="chk"><input type="checkbox" checked={config.blurryFx.showBottomStrip} onChange={(e) => upd((c) => { c.blurryFx.showBottomStrip = e.target.checked; return c; })} /> Bottom Strip</label>
          </div>
          <button style={{ justifyContent: "center" }} onClick={() => upd((c) => { c.blurryFx = shuffleNewsFillerText(c.blurryFx); return c; }, true)}>
            <Shuffle size={12} /> Shuffle Random Text
          </button>
        </CollapsibleSection>

        <CollapsibleSection title="Outlines, Tint & Shadow" defaultOpen={false} onReset={() => upd((c) => { c.mainImage = { ...defaults.mainImage }; c.secondaryImage = { ...defaults.secondaryImage }; return c; }, true)}>
          <div className="field-row">
            <div className="field"><span>Main Contrast</span><input type="range" min={0.5} max={2.2} step={0.05} value={config.mainImage.contrast} onChange={(e) => upd((c) => { c.mainImage.contrast = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Main Bright</span><input type="range" min={0.4} max={1.8} step={0.05} value={config.mainImage.brightness} onChange={(e) => upd((c) => { c.mainImage.brightness = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Outline ({config.mainImage.outlineWidth}px)</span><input type="range" min={0} max={24} step={1} value={config.mainImage.outlineWidth} onChange={(e) => upd((c) => { c.mainImage.outlineWidth = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Shadow ({config.mainImage.dropShadow})</span><input type="range" min={0} max={80} step={2} value={config.mainImage.dropShadow} onChange={(e) => upd((c) => { c.mainImage.dropShadow = Number(e.target.value); return c; })} /></div>
          </div>
          <label className="chk"><input type="checkbox" checked={config.mainImage.kenBurns} onChange={(e) => upd((c) => { c.mainImage.kenBurns = e.target.checked; return c; })} /> Main Slow Zoom (Ken Burns)</label>
          <div className="field"><span>Secondary Duotone Tint ({config.secondaryImage.tintIntensity}%)</span><input type="range" min={0} max={100} value={config.secondaryImage.tintIntensity} onChange={(e) => upd((c) => { c.secondaryImage.tintIntensity = Number(e.target.value); return c; })} /></div>
          <div className="field-row">
            <div className="field"><span>2nd Outline</span><select value={config.secondaryImage.outlineColorMode} onChange={(e) => upd((c) => { c.secondaryImage.outlineColorMode = e.target.value as NewsConfig["secondaryImage"]["outlineColorMode"]; return c; })}><option value="white">White</option><option value="ink">Ink</option><option value="none">None</option></select></div>
            <div className="field"><span>Width ({config.secondaryImage.outlineWidth}px)</span><input type="range" min={0} max={12} step={1} value={config.secondaryImage.outlineWidth} onChange={(e) => upd((c) => { c.secondaryImage.outlineWidth = Number(e.target.value); return c; })} /></div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Animation (3 Stages)" defaultOpen={false} onReset={() => upd((c) => { c.animation = { ...defaults.animation }; return c; }, true)}>
          <div className="field-row">
            <div className="field"><span>Fade ({config.animation.fadeDur.toFixed(1)}s)</span><input type="range" min={0} max={4} step={0.1} value={config.animation.fadeDur} onChange={(e) => upd((c) => { c.animation.fadeDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Slide ({config.animation.slideDur.toFixed(1)}s)</span><input type="range" min={0} max={4} step={0.1} value={config.animation.slideDur} onChange={(e) => upd((c) => { c.animation.slideDur = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Distance ({Math.round(config.animation.slideDist * 100)}%)</span><input type="range" min={0.1} max={1.0} step={0.04} value={config.animation.slideDist} onChange={(e) => upd((c) => { c.animation.slideDist = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Stagger ({config.animation.stagger.toFixed(2)}s)</span><input type="range" min={0} max={0.5} step={0.02} value={config.animation.stagger} onChange={(e) => upd((c) => { c.animation.stagger = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field"><span>Stage Delay ({config.animation.stageDelay.toFixed(2)}s)</span><input type="range" min={0} max={2.5} step={0.05} value={config.animation.stageDelay} onChange={(e) => upd((c) => { c.animation.stageDelay = Number(e.target.value); return c; })} /></div>
          <div className="field-row">
            <div className="field"><span>Total (s)</span><input type="number" min={1} max={30} step={0.5} value={config.animation.totalDuration} onChange={(e) => { const v = Math.max(1, Number(e.target.value)); upd((c) => { c.animation.totalDuration = v; return c; }, true); setSegmentDuration(segId, v, true); }} /></div>
            <div className="field"><span>Hold End (s)</span><input type="number" min={0} max={15} step={0.5} value={config.animation.holdAtEnd} onChange={(e) => upd((c) => { c.animation.holdAtEnd = Math.max(0, Number(e.target.value)); return c; })} /></div>
          </div>
          <div className="field"><span>Easing</span><select value={config.animation.easing} onChange={(e) => upd((c) => { c.animation.easing = e.target.value as NewsConfig["animation"]["easing"]; return c; })}><option value="easeOutCubic">Ease-Out Cubic</option><option value="easeInOut">Ease-In-Out</option><option value="easeOutExpo">Ease-Out Expo</option><option value="spring">Spring</option></select></div>
          <div className="field-row">
            <label className="chk"><input type="checkbox" checked={config.animation.exitReverse} onChange={(e) => upd((c) => { c.animation.exitReverse = e.target.checked; return c; })} /> Exit (reverse)</label>
            <label className="chk"><input type="checkbox" checked={config.animation.loop} onChange={(e) => upd((c) => { c.animation.loop = e.target.checked; return c; })} /> Loop</label>
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Save / Load Preset JSON" defaultOpen={false}>
          <div className="field-row">
            <button onClick={() => {
              const blob = new Blob([JSON.stringify(config, null, 2)], { type: "application/json" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = "news_explainer_preset.json";
              a.click();
            }}><Download size={12} /> Save JSON</button>
            <button onClick={() => jsonRef.current?.click()}><Upload size={12} /> Load JSON</button>
          </div>
        </CollapsibleSection>
      </div>
    </aside>
  );
};
