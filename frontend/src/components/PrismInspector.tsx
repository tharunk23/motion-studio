import React, { useRef, useState } from "react";
import { Download, Image as ImageIcon, ImagePlus, Lock, Pause, Play, RefreshCw, RotateCcw, Unlock, Upload } from "lucide-react";
import {
  PRISM_MAIN_FONTS,
  PRISM_SUB_FONTS,
  PRISM_THEME_PRESETS,
  computePrismTimeline,
  createDefaultPrismConfig,
  getPrismLayoutForKey,
  getPrismRectsForKey,
} from "../engine/prismDefaults";
import { createPrismCaches, renderPrismColumnsFrame } from "../engine/prismRenderer";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { PrismAspectKey, PrismConfig, PrismRectConfig } from "../types/scene";
import { CollapsibleSection } from "./CollapsibleSection";

interface Props {
  segId: string;
  config: PrismConfig;
  libImages: Array<{ name: string; folder: string; url: string; cutoutUrl: string | null }>;
  onRefreshLibrary: () => void;
}

const ASPECT_KEYS: PrismAspectKey[] = ["9:16", "16:9", "1:1", "4:5", "21:9"];

export const PrismInspector: React.FC<Props> = ({ segId, config, libImages, onRefreshLibrary }) => {
  const {
    project, backendOnline, isPlaying, currentTime, selectedPrismEl,
    updatePrismConfig, reflowPrismForAspect, setSegmentDuration, seekTo, setIsPlaying, setStatus,
  } = useProjectStore();
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [removeBgMap, setRemoveBgMap] = useState<Record<string, boolean>>({ mImg: true, sImg: true, bImg: false });
  const [cutoutModel, setCutoutModel] = useState("isnet-general-use");
  const fileRef = useRef<HTMLInputElement>(null);
  const jsonRef = useRef<HTMLInputElement>(null);
  const slotRef = useRef<"mImg" | "bImg" | "sImg">("mImg");

  const seg = project.segments.find((s) => s.id === segId);
  const upd = (fn: (c: PrismConfig) => PrismConfig, pushUndo = false) => updatePrismConfig(segId, fn, pushUndo);
  const def = createDefaultPrismConfig(config.aspectKey);
  const tl = computePrismTimeline(config);
  const segDur = seg ? Math.max(0.1, seg.end - seg.start) : tl.total;
  const segLocal = seg ? Math.max(0, Math.min(segDur, currentTime - seg.start)) : 0;
  const pct = (s: number) => `${Math.max(0, Math.min(100, (s / Math.max(0.1, tl.total)) * 100)).toFixed(2)}%`;

  const handleUpload = async (file: File, slot: "mImg" | "bImg" | "sImg") => {
    setBusySlot(slot);
    const doCut = slot !== "bImg" && Boolean(removeBgMap[slot]) && backendOnline;
    setStatus(doCut ? `Uploading ${slot} & removing BG...` : `Uploading ${slot}...`);
    try {
      let url = URL.createObjectURL(file);
      if (backendOnline) {
        const res = await api.uploadImage(file, file.name.replace(/\.[^.]+$/, ""), doCut, cutoutModel, null, null);
        url = doCut && res.cutoutUrl ? res.cutoutUrl : res.url;
        onRefreshLibrary();
      }
      upd((c) => {
        if (slot === "mImg") c.mImg.url = url;
        else if (slot === "bImg") { c.bImg.url = url; c.bImg.on = true; }
        else { c.sImg.url = url; c.sImg.on = true; }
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
    const W = project.aspect.width;
    const H = project.aspect.height;
    const urls = Array.from(new Set([config.mImg.url, config.bImg.url, config.sImg.url].filter(Boolean)));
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
    renderPrismColumnsFrame(cvs.getContext("2d")!, W, H, config, (tl.holdStart + tl.holdEnd) * 0.5, imgs, createPrismCaches());
    cvs.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `prism_columns_${config.aspectKey.replace(":", "x")}.png`;
      a.click();
      setStatus(`Saved PNG snapshot (${W}×${H})`);
    }, "image/png");
  };

  const renderSlotControls = (slot: "mImg" | "bImg" | "sImg", title: string) => {
    const obj = config[slot];
    const canRecut = slot !== "bImg" && backendOnline && (obj.url.startsWith("/media/uploads/") || obj.url.startsWith("/media/doomsday/"));
    return (
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f && f.type.startsWith("image/")) handleUpload(f, slot); }}
        style={{ display: "flex", flexDirection: "column", gap: 5, padding: 7, borderRadius: 6, background: "var(--bg-0)", border: selectedPrismEl === slot ? "1px solid var(--accent)" : "1px dashed var(--border)" }}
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
          <option value="">Placeholder box ({slot === "mImg" ? "m_img" : slot === "bImg" ? "b_img" : "s_img"})</option>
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
          <div className="field"><span>Brightness ({obj.brightness.toFixed(2)})</span><input type="range" min={0.4} max={1.8} step={0.02} value={obj.brightness} onChange={(e) => upd((c) => { c[slot].brightness = Number(e.target.value); return c; })} /></div>
          <div className="field"><span>Contrast ({obj.contrast.toFixed(2)})</span><input type="range" min={0.5} max={2.0} step={0.02} value={obj.contrast} onChange={(e) => upd((c) => { c[slot].contrast = Number(e.target.value); return c; })} /></div>
        </div>
        <div className="field-row">
          <div className="field"><span>Crop ({obj.cropZoom.toFixed(2)}×)</span><input type="range" min={1} max={2.5} step={0.02} value={obj.cropZoom} onChange={(e) => upd((c) => { c[slot].cropZoom = Number(e.target.value); return c; })} /></div>
          <div className="field"><span>Shadow ({obj.shadow}%)</span><input type="range" min={0} max={100} value={obj.shadow} onChange={(e) => upd((c) => { c[slot].shadow = Number(e.target.value); return c; })} /></div>
        </div>
        <div className="field-row">
          <div className="field"><span>Pan X ({obj.panX.toFixed(2)})</span><input type="range" min={-0.5} max={0.5} step={0.02} value={obj.panX} onChange={(e) => upd((c) => { c[slot].panX = Number(e.target.value); return c; })} /></div>
          <div className="field"><span>Pan Y ({obj.panY.toFixed(2)})</span><input type="range" min={-0.5} max={0.5} step={0.02} value={obj.panY} onChange={(e) => upd((c) => { c[slot].panY = Number(e.target.value); return c; })} /></div>
        </div>
      </div>
    );
  };

  return (
    <aside className="panel right">
      <input ref={fileRef} type="file" accept=".png,.jpg,.jpeg,.webp,.bmp,.gif" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) handleUpload(f, slotRef.current); }} />
      <input ref={jsonRef} type="file" accept=".json,application/json" style={{ display: "none" }} onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
        try {
          const parsed = JSON.parse(await f.text()) as PrismConfig;
          if (parsed.colors && parsed.rects && parsed.heading) { upd(() => parsed, true); setStatus(`Loaded "${f.name}"`); }
          else setStatus("Invalid Prism Columns JSON");
        } catch { setStatus("Invalid JSON file"); }
      }} />

      <div className="sticky-inspector-bar">
        <span style={{ color: "var(--accent)", fontWeight: 800, fontSize: 11, flex: 1 }}>★ Prism</span>
        <button className="primary" style={{ padding: "4px 9px", fontSize: 11 }} onClick={() => setIsPlaying(!isPlaying)}>
          {isPlaying ? <Pause size={11} /> : <Play size={11} />} {isPlaying ? "Pause" : "Play"}
        </button>
        <button style={{ padding: "4px 8px", fontSize: 11 }} title="Replay scene (R)" onClick={() => { if (seg) { seekTo(seg.start); setIsPlaying(true); } }}>
          <RotateCcw size={11} /> Replay
        </button>
      </div>

      <div className="panel-scroll">
        <CollapsibleSection title="Layout & Ratio" defaultOpen={true} onReset={() => upd((c) => { c.layout = getPrismLayoutForKey(c.aspectKey); c.rects.items = getPrismRectsForKey(c.aspectKey); return c; }, true)}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4 }}>
            {ASPECT_KEYS.map((k) => (
              <button key={k} disabled={Boolean(config.lockAspect) && config.aspectKey !== k} className={config.aspectKey === k ? "active" : ""} style={{ padding: "4px 2px", fontSize: 10, justifyContent: "center" }} onClick={() => reflowPrismForAspect(segId, k)}>
                {k}
              </button>
            ))}
          </div>
          <label className="chk" style={{ fontSize: 10.5 }}>
            <input type="checkbox" checked={Boolean(config.lockAspect)} onChange={(e) => upd((c) => { c.lockAspect = e.target.checked; return c; }, true)} />
            {config.lockAspect ? <Lock size={11} /> : <Unlock size={11} />} Lock Aspect Ratio
          </label>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "var(--text-2)" }}>
              <span>Stage Timeline</span><span>{segLocal.toFixed(2)}s / {segDur.toFixed(2)}s</span>
            </div>
            <div
              style={{ position: "relative", height: 20, background: "var(--bg-0)", border: "1px solid var(--border)", borderRadius: 4, overflow: "hidden", cursor: "pointer", fontSize: 8, fontWeight: 700, color: "#fff" }}
              onClick={(e) => { if (!seg) return; const r = e.currentTarget.getBoundingClientRect(); seekTo(seg.start + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * segDur); }}
            >
              <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.s1Start), width: pct(tl.s1End - tl.s1Start), background: "#475569", display: "grid", placeItems: "center" }}>In1</div>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.rectStart), width: pct(tl.rectEnd - tl.rectStart), background: "#b91c1c", display: "grid", placeItems: "center" }}>Rect</div>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.imgStart), width: pct(tl.imgEnd - tl.imgStart), background: "#2563eb", display: "grid", placeItems: "center" }}>Img</div>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.headStart), width: pct(tl.headEnd - tl.headStart), background: "#7c3aed", display: "grid", placeItems: "center" }}>Txt</div>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.holdStart), width: pct(tl.holdEnd - tl.holdStart), background: "#334155", display: "grid", placeItems: "center" }}>Hold</div>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.exitStart), width: pct(tl.total - tl.exitStart), background: "#991b1b", display: "grid", placeItems: "center" }}>Out</div>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: `${Math.max(0, Math.min(100, (segLocal / segDur) * 100))}%`, width: 2, background: "#ffe100", pointerEvents: "none" }} />
            </div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Colors & Presets" defaultOpen={true} onReset={() => upd((c) => { c.colors = { ...def.colors }; return c; }, true)}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 4 }}>
            {PRISM_THEME_PRESETS.map((p) => (
              <button key={p.id} style={{ fontSize: 10, padding: "4px 6px", justifyContent: "space-between" }} onClick={() => upd((c) => { c.colors = { ...p.colors }; return c; }, true)}>
                <span>{p.label}</span>
                <span style={{ width: 10, height: 10, borderRadius: 99, background: p.colors.main, border: `1px solid ${p.colors.second}` }} />
              </button>
            ))}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 32px 76px", gap: 6, alignItems: "center" }}>
            <span style={{ fontSize: 11, color: "var(--text-1)" }}>Main Color (All)</span>
            <input type="color" value={config.colors.main} onChange={(e) => upd((c) => { c.colors.main = e.target.value; return c; })} />
            <input type="text" value={config.colors.main} style={{ padding: "3px 6px", fontSize: 11, fontFamily: "JetBrains Mono, monospace" }} onChange={(e) => upd((c) => { c.colors.main = e.target.value; return c; })} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 32px 76px", gap: 6, alignItems: "center" }}>
            <span style={{ fontSize: 11, color: "var(--text-1)" }}>Second Color (Text)</span>
            <input type="color" value={config.colors.second} onChange={(e) => upd((c) => { c.colors.second = e.target.value; return c; })} />
            <input type="text" value={config.colors.second} style={{ padding: "3px 6px", fontSize: 11, fontFamily: "JetBrains Mono, monospace" }} onChange={(e) => upd((c) => { c.colors.second = e.target.value; return c; })} />
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Background Gradient & b_img" defaultOpen={false} onReset={() => upd((c) => { c.background = { ...def.background }; c.bImg = { ...def.bImg }; return c; }, true)}>
          <div className="field-row">
            <div className="field"><span>Angle ({config.background.angle}°)</span><input type="range" min={0} max={360} value={config.background.angle} onChange={(e) => upd((c) => { c.background.angle = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Spread ({config.background.spread}%)</span><input type="range" min={20} max={160} value={config.background.spread} onChange={(e) => upd((c) => { c.background.spread = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Darkness ({config.background.darkness}%)</span><input type="range" min={0} max={100} value={config.background.darkness} onChange={(e) => upd((c) => { c.background.darkness = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Brightness ({config.background.brightness}%)</span><input type="range" min={0} max={100} value={config.background.brightness} onChange={(e) => upd((c) => { c.background.brightness = Number(e.target.value); return c; })} /></div>
          </div>
          <label className="chk"><input type="checkbox" checked={config.bImg.on} onChange={(e) => upd((c) => { c.bImg.on = e.target.checked; return c; }, true)} /> Show Optional b_img</label>
          {config.bImg.on && (
            <>
              <div className="field-row">
                <div className="field"><span>Opacity ({config.bImg.opacity}%)</span><input type="range" min={0} max={100} value={config.bImg.opacity} onChange={(e) => upd((c) => { c.bImg.opacity = Number(e.target.value); return c; })} /></div>
                <div className="field"><span>Entrance</span><select value={config.bImg.entrance} onChange={(e) => upd((c) => { c.bImg.entrance = e.target.value as PrismConfig["bImg"]["entrance"]; return c; }, true)}><option value="fade">Fade</option><option value="zoomOut">Zoom Out</option><option value="slideUp">Slide Up</option></select></div>
              </div>
              {renderSlotControls("bImg", "b_img · Background")}
            </>
          )}
        </CollapsibleSection>

        <CollapsibleSection title="Lines & Circle Outlines" defaultOpen={false} onReset={() => upd((c) => { c.lines = { ...def.lines }; return c; }, true)}>
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.lines.on} onChange={(e) => upd((c) => { c.lines.on = e.target.checked; return c; }, true)} /> Diagonal Lines</label>
            <label className="chk"><input type="checkbox" checked={config.lines.driftOn} onChange={(e) => upd((c) => { c.lines.driftOn = e.target.checked; return c; }, true)} /> Slow Drift</label>
          </div>
          <div className="field-row">
            <div className="field"><span>Count ({config.lines.count})</span><input type="range" min={0} max={24} value={config.lines.count} onChange={(e) => upd((c) => { c.lines.count = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Angle ({config.lines.angle}°)</span><input type="range" min={-85} max={85} value={config.lines.angle} onChange={(e) => upd((c) => { c.lines.angle = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Thick ({config.lines.thickness.toFixed(1)}px)</span><input type="range" min={0.5} max={6} step={0.1} value={config.lines.thickness} onChange={(e) => upd((c) => { c.lines.thickness = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Opacity ({config.lines.opacity}%)</span><input type="range" min={0} max={100} value={config.lines.opacity} onChange={(e) => upd((c) => { c.lines.opacity = Number(e.target.value); return c; })} /></div>
          </div>
          <label className="chk"><input type="checkbox" checked={config.lines.circleOn} onChange={(e) => upd((c) => { c.lines.circleOn = e.target.checked; return c; }, true)} /> Circle Outlines</label>
          {config.lines.circleOn && (
            <div className="field-row">
              <div className="field"><span>Size ({config.lines.circleSize.toFixed(2)})</span><input type="range" min={0.15} max={1.2} step={0.02} value={config.lines.circleSize} onChange={(e) => upd((c) => { c.lines.circleSize = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>X ({Math.round(config.lines.circleX * 100)}%)</span><input type="range" min={0} max={1} step={0.01} value={config.lines.circleX} onChange={(e) => upd((c) => { c.lines.circleX = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Y ({Math.round(config.lines.circleY * 100)}%)</span><input type="range" min={0} max={1} step={0.01} value={config.lines.circleY} onChange={(e) => upd((c) => { c.lines.circleY = Number(e.target.value); return c; })} /></div>
            </div>
          )}
        </CollapsibleSection>

        <CollapsibleSection title="Three Vertical Rectangles" defaultOpen={false} onReset={() => upd((c) => { c.rects = { ...def.rects, items: getPrismRectsForKey(c.aspectKey) }; return c; }, true)}>
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.rects.on} onChange={(e) => upd((c) => { c.rects.on = e.target.checked; return c; }, true)} /> Show Rectangles</label>
            <div className="field"><span>Slide From</span><select value={config.rects.slideDir} onChange={(e) => upd((c) => { c.rects.slideDir = e.target.value as PrismConfig["rects"]["slideDir"]; return c; }, true)}><option value="top">Top</option><option value="bottom">Bottom</option><option value="left">Left</option><option value="right">Right</option></select></div>
          </div>
          <div className="field"><span>Slide Distance ({Math.round(config.rects.slideDist * 100)}%)</span><input type="range" min={0.3} max={1.4} step={0.02} value={config.rects.slideDist} onChange={(e) => upd((c) => { c.rects.slideDist = Number(e.target.value); return c; })} /></div>
          {config.rects.items.map((rc, idx) => (
            <div key={rc.id} style={{ padding: 6, background: "var(--bg-0)", border: "1px solid var(--border)", borderRadius: 6, display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 10.5, fontWeight: 700 }}>Rectangle {idx + 1}</span>
                <select value={rc.shade} style={{ width: 92, padding: "2px 4px", fontSize: 10 }} onChange={(e) => upd((c) => { c.rects.items[idx].shade = e.target.value as PrismRectConfig["shade"]; return c; }, true)}>
                  <option value="darker">Darker</option><option value="same">Same</option><option value="lighter">Lighter</option>
                </select>
              </div>
              <div className="field-row">
                <div className="field"><span>X ({Math.round(rc.x * 100)}%)</span><input type="range" min={0.05} max={0.95} step={0.01} value={rc.x} onChange={(e) => upd((c) => { c.rects.items[idx].x = Number(e.target.value); return c; })} /></div>
                <div className="field"><span>W ({Math.round(rc.w * 100)}%)</span><input type="range" min={0.03} max={0.6} step={0.01} value={rc.w} onChange={(e) => upd((c) => { c.rects.items[idx].w = Number(e.target.value); return c; })} /></div>
              </div>
              <div className="field-row">
                <div className="field"><span>H ({Math.round(rc.h * 100)}%)</span><input type="range" min={0.15} max={1.0} step={0.01} value={rc.h} onChange={(e) => upd((c) => { c.rects.items[idx].h = Number(e.target.value); return c; })} /></div>
                <div className="field"><span>Op ({rc.opacity}%)</span><input type="range" min={0} max={100} value={rc.opacity} onChange={(e) => upd((c) => { c.rects.items[idx].opacity = Number(e.target.value); return c; })} /></div>
              </div>
            </div>
          ))}
        </CollapsibleSection>

        <CollapsibleSection
          title="m_img, Filter & s_img"
          defaultOpen={true}
          right={<button className="icon-btn" title="Refresh folders" style={{ padding: "2px 4px", border: "none", background: "transparent" }} onClick={onRefreshLibrary}><RefreshCw size={10} /></button>}
          onReset={() => upd((c) => { c.mImg = { ...def.mImg }; c.layout.mImg = { ...def.layout.mImg }; c.sImg = { ...def.sImg }; return c; }, true)}
        >
          <div className="field"><span>BG Model</span>
            <select value={cutoutModel} onChange={(e) => setCutoutModel(e.target.value)} style={{ fontSize: 10.5, padding: "3px 5px" }}>
              <option value="isnet-general-use">isnet (cars/objects/detail)</option>
              <option value="u2net_human_seg">human (portraits)</option>
              <option value="silueta">silueta (fast)</option>
            </select>
          </div>
          {renderSlotControls("mImg", "m_img · Main Subject")}
          <div className="field-row">
            <div className="field"><span>Size ({config.layout.mImg.scale.toFixed(2)}×)</span><input type="range" min={0.4} max={1.9} step={0.02} value={config.layout.mImg.scale} onChange={(e) => upd((c) => { c.layout.mImg.scale = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Vignette ({config.mImg.vignette}%)</span><input type="range" min={0} max={100} value={config.mImg.vignette} onChange={(e) => upd((c) => { c.mImg.vignette = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.mImg.filterOn} onChange={(e) => upd((c) => { c.mImg.filterOn = e.target.checked; return c; }, true)} /> Main-Color Filter</label>
            <select value={config.mImg.filterMode} onChange={(e) => upd((c) => { c.mImg.filterMode = e.target.value as "duotone" | "hueShift"; return c; }, true)} style={{ width: 100 }}>
              <option value="duotone">Duotone</option><option value="hueShift">Hue Shift</option>
            </select>
          </div>
          {config.mImg.filterOn && (
            <div className="field"><span>Filter Intensity ({config.mImg.filterIntensity}%)</span><input type="range" min={0} max={100} value={config.mImg.filterIntensity} onChange={(e) => upd((c) => { c.mImg.filterIntensity = Number(e.target.value); return c; })} /></div>
          )}
          <label className="chk"><input type="checkbox" checked={config.mImg.driftOn} onChange={(e) => upd((c) => { c.mImg.driftOn = e.target.checked; return c; }, true)} /> Slow Zoom-In & Forward Drift</label>
          {config.mImg.driftOn && (
            <div className="field-row">
              <div className="field"><span>Zoom ({config.mImg.zoomAmount}%)</span><input type="range" min={0} max={20} step={0.5} value={config.mImg.zoomAmount} onChange={(e) => upd((c) => { c.mImg.zoomAmount = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Drift ({config.mImg.driftAmount}%)</span><input type="range" min={0} max={10} step={0.5} value={config.mImg.driftAmount} onChange={(e) => upd((c) => { c.mImg.driftAmount = Number(e.target.value); return c; })} /></div>
            </div>
          )}
          <label className="chk"><input type="checkbox" checked={config.sImg.on} onChange={(e) => upd((c) => { c.sImg.on = e.target.checked; return c; }, true)} /> Show Optional s_img</label>
          {config.sImg.on && (
            <>
              <div className="field-row">
                <div className="field"><span>s_img Scale ({config.sImg.scale.toFixed(2)}×)</span><input type="range" min={0.4} max={2.0} step={0.02} value={config.sImg.scale} onChange={(e) => upd((c) => { c.sImg.scale = Number(e.target.value); return c; })} /></div>
                <div className="field"><span>Entrance</span><select value={config.sImg.entrance} onChange={(e) => upd((c) => { c.sImg.entrance = e.target.value as PrismConfig["sImg"]["entrance"]; return c; }, true)}><option value="rise">Rise</option><option value="fade">Fade</option><option value="slideRight">Slide Right</option><option value="zoomIn">Zoom In</option></select></div>
              </div>
              {renderSlotControls("sImg", "s_img · Sub Image")}
            </>
          )}
        </CollapsibleSection>

        <CollapsibleSection title="Mirrored Reflection" defaultOpen={false} onReset={() => upd((c) => { c.reflection = { ...def.reflection }; return c; }, true)}>
          <label className="chk"><input type="checkbox" checked={config.reflection.on} onChange={(e) => upd((c) => { c.reflection.on = e.target.checked; return c; }, true)} /> Show Reflection</label>
          <div className="field-row">
            <div className="field"><span>Opacity ({config.reflection.opacity}%)</span><input type="range" min={0} max={100} value={config.reflection.opacity} onChange={(e) => upd((c) => { c.reflection.opacity = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Blur ({config.reflection.blur}px)</span><input type="range" min={0} max={24} step={0.5} value={config.reflection.blur} onChange={(e) => upd((c) => { c.reflection.blur = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Fade ({config.reflection.fadeLength}%)</span><input type="range" min={10} max={100} value={config.reflection.fadeLength} onChange={(e) => upd((c) => { c.reflection.fadeLength = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Gap ({config.reflection.gap}px)</span><input type="range" min={-20} max={40} value={config.reflection.gap} onChange={(e) => upd((c) => { c.reflection.gap = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field"><span>Squash ({config.reflection.squash.toFixed(2)}×)</span><input type="range" min={0.25} max={1.0} step={0.02} value={config.reflection.squash} onChange={(e) => upd((c) => { c.reflection.squash = Number(e.target.value); return c; })} /></div>
        </CollapsibleSection>

        <CollapsibleSection title="Heading & Sub Heading" defaultOpen={true} onReset={() => upd((c) => { c.heading = { ...def.heading }; c.subHeading = { ...def.subHeading }; c.layout.heading = { ...def.layout.heading }; c.layout.subHeading = { ...def.layout.subHeading }; return c; }, true)}>
          <textarea rows={2} value={config.heading.text} onChange={(e) => upd((c) => { c.heading.text = e.target.value; return c; })} />
          <div className="field-row">
            <div className="field"><span>Font</span><select value={config.heading.fontFamily} onChange={(e) => upd((c) => { c.heading.fontFamily = e.target.value; return c; }, true)}>{PRISM_MAIN_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
            <div className="field"><span>Reveal</span><select value={config.heading.revealStyle} onChange={(e) => upd((c) => { c.heading.revealStyle = e.target.value as PrismConfig["heading"]["revealStyle"]; return c; }, true)}><option value="fadeRise">Fade + Rise</option><option value="fadeBlur">Fade + Blur</option><option value="fade">Fade Only</option></select></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Size ({config.heading.fontSize.toFixed(2)}×)</span><input type="range" min={0.45} max={1.8} step={0.02} value={config.heading.fontSize} onChange={(e) => upd((c) => { c.heading.fontSize = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Spacing ({config.heading.letterSpacing.toFixed(3)}em)</span><input type="range" min={-0.05} max={0.3} step={0.005} value={config.heading.letterSpacing} onChange={(e) => upd((c) => { c.heading.letterSpacing = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Line H ({config.heading.lineHeight.toFixed(2)})</span><input type="range" min={0.75} max={1.4} step={0.02} value={config.heading.lineHeight} onChange={(e) => upd((c) => { c.heading.lineHeight = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Glow ({config.heading.glow})</span><input type="range" min={0} max={60} value={config.heading.glow} onChange={(e) => upd((c) => { c.heading.glow = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Opacity ({config.heading.opacity}%)</span><input type="range" min={0} max={100} value={config.heading.opacity} onChange={(e) => upd((c) => { c.heading.opacity = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Align</span><select value={config.heading.align} onChange={(e) => upd((c) => { c.heading.align = e.target.value as "left" | "center" | "right"; return c; }, true)}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></div>
          </div>
          <label className="chk"><input type="checkbox" checked={config.subHeading.on} onChange={(e) => upd((c) => { c.subHeading.on = e.target.checked; return c; }, true)} /> Show Optional Sub Heading</label>
          {config.subHeading.on && (
            <>
              <input type="text" value={config.subHeading.text} onChange={(e) => upd((c) => { c.subHeading.text = e.target.value; return c; })} />
              <div className="field-row">
                <div className="field"><span>Sub Font</span><select value={config.subHeading.fontFamily} onChange={(e) => upd((c) => { c.subHeading.fontFamily = e.target.value; return c; }, true)}>{PRISM_SUB_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
                <div className="field"><span>Sub Color</span><input type="color" value={config.subHeading.color} onChange={(e) => upd((c) => { c.subHeading.color = e.target.value; return c; })} /></div>
              </div>
              <div className="field-row">
                <div className="field"><span>Sub Size ({config.subHeading.fontSize.toFixed(2)}×)</span><input type="range" min={0.5} max={2.0} step={0.02} value={config.subHeading.fontSize} onChange={(e) => upd((c) => { c.subHeading.fontSize = Number(e.target.value); return c; })} /></div>
                <div className="field"><span>Tracking ({config.subHeading.letterSpacing.toFixed(2)}em)</span><input type="range" min={0} max={0.6} step={0.01} value={config.subHeading.letterSpacing} onChange={(e) => upd((c) => { c.subHeading.letterSpacing = Number(e.target.value); return c; })} /></div>
              </div>
            </>
          )}
        </CollapsibleSection>

        <CollapsibleSection title={`Animation & Exit (${tl.total.toFixed(2)}s)`} defaultOpen={false} onReset={() => upd((c) => { c.animation = { ...def.animation }; return c; }, true)}>
          <div className="field-row">
            <div className="field"><span>In 1 BG ({config.animation.bgFadeDur.toFixed(2)}s)</span><input type="range" min={0.1} max={2.0} step={0.05} value={config.animation.bgFadeDur} onChange={(e) => upd((c) => { c.animation.bgFadeDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Stage Gap ({config.animation.stageDelay.toFixed(2)}s)</span><input type="range" min={0} max={1.0} step={0.01} value={config.animation.stageDelay} onChange={(e) => upd((c) => { c.animation.stageDelay = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Rect Slide ({config.animation.rectSlideDur.toFixed(2)}s)</span><input type="range" min={0.1} max={2.5} step={0.05} value={config.animation.rectSlideDur} onChange={(e) => upd((c) => { c.animation.rectSlideDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Rect Stag ({config.animation.rectStagger.toFixed(2)}s)</span><input type="range" min={0} max={0.6} step={0.02} value={config.animation.rectStagger} onChange={(e) => upd((c) => { c.animation.rectStagger = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>m_img In ({config.animation.imgInDur.toFixed(2)}s)</span><input type="range" min={0.1} max={2.5} step={0.05} value={config.animation.imgInDur} onChange={(e) => upd((c) => { c.animation.imgInDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Letter Dur ({config.animation.letterDur.toFixed(2)}s)</span><input type="range" min={0.05} max={1.0} step={0.02} value={config.animation.letterDur} onChange={(e) => upd((c) => { c.animation.letterDur = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Letter Stag ({config.animation.letterStagger.toFixed(2)}s)</span><input type="range" min={0} max={0.25} step={0.01} value={config.animation.letterStagger} onChange={(e) => upd((c) => { c.animation.letterStagger = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Line Delay ({config.animation.lineDelay.toFixed(2)}s)</span><input type="range" min={0} max={0.8} step={0.02} value={config.animation.lineDelay} onChange={(e) => upd((c) => { c.animation.lineDelay = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Hold ({config.animation.holdDur.toFixed(2)}s)</span><input type="range" min={0.1} max={8.0} step={0.05} value={config.animation.holdDur} onChange={(e) => upd((c) => { c.animation.holdDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Out Dur ({config.animation.exitDur.toFixed(2)}s)</span><input type="range" min={0.1} max={2.5} step={0.05} value={config.animation.exitDur} onChange={(e) => upd((c) => { c.animation.exitDur = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Exit Style</span><select value={config.animation.exitStyle} onChange={(e) => upd((c) => { c.animation.exitStyle = e.target.value as PrismConfig["animation"]["exitStyle"]; return c; }, true)}><option value="fade">Fade Out</option><option value="slideLeft">Slide Left</option><option value="slideLeftMask">Slide Left + Mask Bars</option></select></div>
            <div className="field"><span>Easing</span><select value={config.animation.easing} onChange={(e) => upd((c) => { c.animation.easing = e.target.value as PrismConfig["animation"]["easing"]; return c; }, true)}><option value="easeOutCubic">Ease-Out Cubic</option><option value="easeInOut">Ease-In-Out</option><option value="easeOutExpo">Ease-Out Expo</option><option value="spring">Spring</option></select></div>
          </div>
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.animation.exitReverse} onChange={(e) => upd((c) => { c.animation.exitReverse = e.target.checked; return c; }, true)} /> Reverse Exit</label>
            <label className="chk"><input type="checkbox" checked={config.animation.loop} onChange={(e) => upd((c) => { c.animation.loop = e.target.checked; return c; }, true)} /> Loop</label>
          </div>
          <div className="field"><span>Manual Total ({config.animation.manualDuration > 0 ? `${config.animation.manualDuration.toFixed(1)}s` : "Auto"})</span><input type="range" min={0} max={15} step={0.1} value={config.animation.manualDuration} onChange={(e) => upd((c) => { c.animation.manualDuration = Number(e.target.value); return c; })} /></div>
          <button style={{ justifyContent: "center" }} onClick={() => setSegmentDuration(segId, tl.total, true)}>Sync Clip Length ({tl.total.toFixed(2)}s)</button>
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
              a.download = `prism_columns_${config.aspectKey.replace(":", "x")}.json`;
              a.click();
            }}><Download size={12} /> Save JSON</button>
            <button onClick={() => jsonRef.current?.click()}><Upload size={12} /> Load JSON</button>
          </div>
        </CollapsibleSection>
      </div>
    </aside>
  );
};
