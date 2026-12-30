import React, { useRef, useState } from "react";
import { Download, Image as ImageIcon, ImagePlus, Lock, Pause, Play, RefreshCw, RotateCcw, Unlock, Upload } from "lucide-react";
import {
  SCARLET_MAIN_FONTS,
  SCARLET_SUB_FONTS,
  SCARLET_THEME_PRESETS,
  computeScarletTimeline,
  createDefaultScarletConfig,
  getScarletLayoutForKey,
} from "../engine/scarletDefaults";
import { createScarletCaches, renderScarletLetterboxFrame } from "../engine/scarletRenderer";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { ScarletAspectKey, ScarletConfig } from "../types/scene";
import { CollapsibleSection } from "./CollapsibleSection";

interface Props {
  segId: string;
  config: ScarletConfig;
  libImages: Array<{ name: string; folder: string; url: string; cutoutUrl: string | null }>;
  onRefreshLibrary: () => void;
}

const ASPECT_KEYS: ScarletAspectKey[] = ["9:16", "16:9", "1:1", "4:5", "21:9"];

export const ScarletInspector: React.FC<Props> = ({ segId, config, libImages, onRefreshLibrary }) => {
  const {
    project, backendOnline, isPlaying, currentTime, selectedScarletEl,
    updateScarletConfig, reflowScarletForAspect, setSegmentDuration, seekTo, setIsPlaying, setStatus,
  } = useProjectStore();
  const [busy, setBusy] = useState(false);
  const [removeBg, setRemoveBg] = useState(true);
  const [cutoutModel, setCutoutModel] = useState("u2net_human_seg");
  const fileRef = useRef<HTMLInputElement>(null);
  const jsonRef = useRef<HTMLInputElement>(null);

  const seg = project.segments.find((s) => s.id === segId);
  const upd = (fn: (c: ScarletConfig) => ScarletConfig, pushUndo = false) => updateScarletConfig(segId, fn, pushUndo);
  const def = createDefaultScarletConfig(config.aspectKey);
  const tl = computeScarletTimeline(config);
  const segDur = seg ? Math.max(0.1, seg.end - seg.start) : tl.total;
  const segLocal = seg ? Math.max(0, Math.min(segDur, currentTime - seg.start)) : 0;

  const pct = (s: number) => `${Math.max(0, Math.min(100, (s / Math.max(0.1, tl.total)) * 100)).toFixed(2)}%`;

  const handleUpload = async (file: File) => {
    setBusy(true);
    setStatus(removeBg && backendOnline ? `Uploading & removing BG (${cutoutModel})...` : "Uploading cutout...");
    try {
      let url = URL.createObjectURL(file);
      if (backendOnline) {
        const res = await api.uploadImage(file, file.name.replace(/\.[^.]+$/, ""), removeBg, cutoutModel, null, null);
        url = removeBg && res.cutoutUrl ? res.cutoutUrl : res.url;
        onRefreshLibrary();
      }
      upd((c) => { c.image.url = url; return c; }, true);
      setStatus("Cutout image updated");
    } catch (e: unknown) {
      setStatus(`Upload failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRecut = async () => {
    if (!backendOnline || !config.image.url || config.image.url.startsWith("/media/cutouts/")) return;
    setBusy(true);
    setStatus(`Removing background (${cutoutModel})...`);
    try {
      const cutUrl = await api.removeBgLibrary(config.image.url, cutoutModel);
      upd((c) => { c.image.url = cutUrl; return c; }, true);
      onRefreshLibrary();
      setStatus("Cutout ready");
    } catch (e: unknown) {
      setStatus(`BG removal failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportPng = async () => {
    const W = project.aspect.width;
    const H = project.aspect.height;
    const imgs = new Map<string, HTMLImageElement>();
    if (config.image.url) {
      await new Promise<void>((resolve) => {
        const im = new Image();
        im.crossOrigin = "anonymous";
        im.onload = () => { imgs.set(config.image.url, im); resolve(); };
        im.onerror = () => resolve();
        im.src = config.image.url;
      });
    }
    await document.fonts.ready;
    const cvs = document.createElement("canvas");
    cvs.width = W; cvs.height = H;
    renderScarletLetterboxFrame(cvs.getContext("2d")!, W, H, config, (tl.holdStart + tl.holdEnd) * 0.5, imgs, createScarletCaches());
    cvs.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `scarlet_letterbox_${config.aspectKey.replace(":", "x")}.png`;
      a.click();
      setStatus(`Saved PNG snapshot (${W}×${H})`);
    }, "image/png");
  };

  const canRecut = backendOnline && (config.image.url.startsWith("/media/uploads/") || config.image.url.startsWith("/media/doomsday/"));

  return (
    <aside className="panel right">
      <input ref={fileRef} type="file" accept=".png,.jpg,.jpeg,.webp,.bmp,.gif" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) handleUpload(f); }} />
      <input
        ref={jsonRef}
        type="file"
        accept=".json,application/json"
        style={{ display: "none" }}
        onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
          try {
            const parsed = JSON.parse(await f.text()) as ScarletConfig;
            if (parsed.colors && parsed.animation && parsed.mainHeading) {
              upd(() => parsed, true);
              setStatus(`Loaded "${f.name}"`);
            } else {
              setStatus("Invalid Scarlet Letterbox JSON");
            }
          } catch { setStatus("Invalid JSON file"); }
        }}
      />

      <div className="sticky-inspector-bar">
        <span style={{ color: "var(--accent)", fontWeight: 800, fontSize: 11, flex: 1 }}>★ Scarlet</span>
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
          onReset={() => upd((c) => { c.layout = getScarletLayoutForKey(c.aspectKey); return c; }, true)}
        >
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4 }}>
            {ASPECT_KEYS.map((k) => (
              <button
                key={k}
                disabled={Boolean(config.lockAspect) && config.aspectKey !== k}
                className={config.aspectKey === k ? "active" : ""}
                style={{ padding: "4px 2px", fontSize: 10, justifyContent: "center" }}
                onClick={() => reflowScarletForAspect(segId, k)}
              >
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
              <span>Stage Timeline</span>
              <span>{segLocal.toFixed(2)}s / {segDur.toFixed(2)}s</span>
            </div>
            <div
              style={{ position: "relative", height: 20, background: "var(--bg-0)", border: "1px solid var(--border)", borderRadius: 4, overflow: "hidden", cursor: "pointer", fontSize: 8, fontWeight: 700, color: "#fff" }}
              onClick={(e) => {
                if (!seg) return;
                const r = e.currentTarget.getBoundingClientRect();
                const frac = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                seekTo(seg.start + frac * segDur);
              }}
            >
              <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.s1Start), width: pct(tl.s1End - tl.s1Start), background: "#475569", display: "grid", placeItems: "center" }}>In</div>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.subStart), width: pct(tl.subEnd - tl.subStart), background: "#2563eb", display: "grid", placeItems: "center" }}>Sub</div>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.mainStart), width: pct(tl.mainEnd - tl.mainStart), background: "#b91c1c", display: "grid", placeItems: "center" }}>Main</div>
              {config.mask.on && (
                <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.maskStart), width: pct(tl.maskEnd - tl.maskStart), background: "#7c3aed", display: "grid", placeItems: "center" }}>Msk</div>
              )}
              <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.holdStart), width: pct(tl.holdEnd - tl.holdStart), background: "#334155", display: "grid", placeItems: "center" }}>Hold</div>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(tl.exitStart), width: pct(tl.total - tl.exitStart), background: "#991b1b", display: "grid", placeItems: "center" }}>Out</div>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: `${Math.max(0, Math.min(100, (segLocal / segDur) * 100))}%`, width: 2, background: "#ffe100", pointerEvents: "none" }} />
            </div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection
          title="Colors & Presets"
          defaultOpen={true}
          onReset={() => upd((c) => { c.colors = { ...def.colors }; c.background.glowOpacity = def.background.glowOpacity; return c; }, true)}
        >
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 4 }}>
            {SCARLET_THEME_PRESETS.map((p) => (
              <button key={p.id} style={{ fontSize: 10, padding: "4px 6px", justifyContent: "space-between" }} onClick={() => upd((c) => { c.colors = { ...p.colors }; return c; }, true)}>
                <span>{p.label}</span>
                <span style={{ width: 10, height: 10, borderRadius: 99, background: p.colors.main, border: `1px solid ${p.colors.sub}` }} />
              </button>
            ))}
          </div>
          {([
            ["main", "Main Text & Glow"],
            ["sub", "Sub Heading Text"],
            ["bg", "Background & Mask"],
          ] as Array<[keyof ScarletConfig["colors"], string]>).map(([k, lbl]) => (
            <div key={k} style={{ display: "grid", gridTemplateColumns: "1fr 32px 76px", gap: 6, alignItems: "center" }}>
              <span style={{ fontSize: 11, color: "var(--text-1)" }}>{lbl}</span>
              <input type="color" value={config.colors[k]} onChange={(e) => upd((c) => { c.colors[k] = e.target.value; return c; })} />
              <input type="text" value={config.colors[k]} style={{ padding: "3px 6px", fontSize: 11, fontFamily: "JetBrains Mono, monospace" }} onChange={(e) => upd((c) => { c.colors[k] = e.target.value; return c; })} />
            </div>
          ))}
          <div className="field"><span>Glow Opacity ({config.background.glowOpacity}%)</span><input type="range" min={0} max={80} value={config.background.glowOpacity} onChange={(e) => upd((c) => { c.background.glowOpacity = Number(e.target.value); return c; })} /></div>
        </CollapsibleSection>

        <CollapsibleSection
          title="Background & Texture"
          defaultOpen={false}
          onReset={() => upd((c) => { c.background = { ...def.background }; return c; }, true)}
        >
          <div className="field-row">
            <div className="field"><span>Angle ({config.background.gradAngle}°)</span><input type="range" min={0} max={360} value={config.background.gradAngle} onChange={(e) => upd((c) => { c.background.gradAngle = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Spread ({config.background.gradSpread}%)</span><input type="range" min={20} max={160} value={config.background.gradSpread} onChange={(e) => upd((c) => { c.background.gradSpread = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Glow X ({config.background.gradPosX}%)</span><input type="range" min={0} max={100} value={config.background.gradPosX} onChange={(e) => upd((c) => { c.background.gradPosX = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Glow Y ({config.background.gradPosY}%)</span><input type="range" min={0} max={100} value={config.background.gradPosY} onChange={(e) => upd((c) => { c.background.gradPosY = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Vert Lines ({config.background.vertLinesOpacity}%)</span><input type="range" min={0} max={100} value={config.background.vertLinesOpacity} onChange={(e) => upd((c) => { c.background.vertLinesOpacity = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Film Grain ({config.background.grainOpacity}%)</span><input type="range" min={0} max={100} value={config.background.grainOpacity} onChange={(e) => upd((c) => { c.background.grainOpacity = Number(e.target.value); return c; })} /></div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection
          title="Subject Cutout Image"
          defaultOpen={true}
          right={<button className="icon-btn" title="Refresh folders" style={{ padding: "2px 4px", border: "none", background: "transparent" }} onClick={onRefreshLibrary}><RefreshCw size={10} /></button>}
          onReset={() => upd((c) => { c.image = { ...def.image }; c.layout.image = { ...def.layout.image }; return c; }, true)}
        >
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f && f.type.startsWith("image/")) handleUpload(f); }}
            style={{ display: "flex", flexDirection: "column", gap: 5, padding: 7, borderRadius: 6, background: "var(--bg-0)", border: selectedScarletEl === "image" ? "1px solid var(--accent)" : "1px dashed var(--border)" }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-1)" }}>Drag or upload PNG cutout</span>
              <button disabled={busy} style={{ padding: "3px 7px", fontSize: 10.5 }} onClick={() => fileRef.current?.click()}>
                <ImagePlus size={11} /> {busy ? "..." : "Upload"}
              </button>
            </div>
            <select
              value={config.image.url}
              onChange={(e) => { const v = e.target.value; if (v) upd((c) => { c.image.url = v; return c; }, true); }}
              style={{ fontSize: 10.5, padding: "4px 6px" }}
            >
              <option value={config.image.url}>Current: {config.image.url.split("/").pop()}</option>
              {["cutouts", "doomsday_images", "uploads"].map((grp) => {
                const list = libImages.filter((i) => i.folder === grp);
                if (!list.length) return null;
                return <optgroup key={grp} label={grp}>{list.map((it) => <option key={`${grp}-${it.url}`} value={it.url}>{it.name}</option>)}</optgroup>;
              })}
            </select>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
              <label className="chk" style={{ fontSize: 10.5 }}>
                <input type="checkbox" checked={removeBg} onChange={(e) => setRemoveBg(e.target.checked)} />
                Remove BG
              </label>
              <select value={cutoutModel} onChange={(e) => setCutoutModel(e.target.value)} style={{ fontSize: 10, padding: "2px 4px", width: 120 }}>
                <option value="u2net_human_seg">human (best)</option>
                <option value="isnet-general-use">isnet (detail)</option>
                <option value="silueta">silueta (fast)</option>
              </select>
              {canRecut && <button disabled={busy} style={{ padding: "2px 6px", fontSize: 10 }} onClick={handleRecut}>Re-Cut</button>}
            </div>
          </div>
          <div className="field-row">
            <div className="field"><span>Size ({config.layout.image.scale.toFixed(2)}×)</span><input type="range" min={0.45} max={1.9} step={0.02} value={config.layout.image.scale} onChange={(e) => upd((c) => { c.layout.image.scale = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Shadow ({config.image.shadow}%)</span><input type="range" min={0} max={100} value={config.image.shadow} onChange={(e) => upd((c) => { c.image.shadow = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Brightness ({config.image.brightness.toFixed(2)})</span><input type="range" min={0.3} max={1.8} step={0.02} value={config.image.brightness} onChange={(e) => upd((c) => { c.image.brightness = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Contrast ({config.image.contrast.toFixed(2)})</span><input type="range" min={0.5} max={2.0} step={0.02} value={config.image.contrast} onChange={(e) => upd((c) => { c.image.contrast = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Crop ({config.image.cropZoom.toFixed(2)}×)</span><input type="range" min={1} max={2.5} step={0.02} value={config.image.cropZoom} onChange={(e) => upd((c) => { c.image.cropZoom = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Vignette ({config.image.vignette}%)</span><input type="range" min={0} max={100} value={config.image.vignette} onChange={(e) => upd((c) => { c.image.vignette = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Pan X ({config.image.panX.toFixed(2)})</span><input type="range" min={-0.5} max={0.5} step={0.02} value={config.image.panX} onChange={(e) => upd((c) => { c.image.panX = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Pan Y ({config.image.panY.toFixed(2)})</span><input type="range" min={-0.5} max={0.5} step={0.02} value={config.image.panY} onChange={(e) => upd((c) => { c.image.panY = Number(e.target.value); return c; })} /></div>
          </div>
          <label className="chk"><input type="checkbox" checked={config.image.driftOn} onChange={(e) => upd((c) => { c.image.driftOn = e.target.checked; return c; }, true)} /> Slow Zoom-In & Downward Drift</label>
          {config.image.driftOn && (
            <div className="field-row">
              <div className="field"><span>Zoom ({config.image.zoomAmount}%)</span><input type="range" min={0} max={25} step={0.5} value={config.image.zoomAmount} onChange={(e) => upd((c) => { c.image.zoomAmount = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Drift ({config.image.driftAmount}%)</span><input type="range" min={0} max={15} step={0.5} value={config.image.driftAmount} onChange={(e) => upd((c) => { c.image.driftAmount = Number(e.target.value); return c; })} /></div>
            </div>
          )}
        </CollapsibleSection>

        <CollapsibleSection
          title="Main Heading"
          defaultOpen={true}
          onReset={() => upd((c) => { c.mainHeading = { ...def.mainHeading }; c.layout.mainHeading = { ...def.layout.mainHeading }; return c; }, true)}
        >
          <input type="text" value={config.mainHeading.text} onChange={(e) => upd((c) => { c.mainHeading.text = e.target.value; return c; })} />
          <label className="chk"><input type="checkbox" checked={config.mainHeading.behindSubject} onChange={(e) => upd((c) => { c.mainHeading.behindSubject = e.target.checked; return c; }, true)} /> Heading Behind Subject (overlap)</label>
          <div className="field-row">
            <div className="field"><span>Font</span><select value={config.mainHeading.fontFamily} onChange={(e) => upd((c) => { c.mainHeading.fontFamily = e.target.value; return c; }, true)}>{SCARLET_MAIN_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
            <div className="field"><span>Align</span><select value={config.mainHeading.align} onChange={(e) => upd((c) => { c.mainHeading.align = e.target.value as "left" | "center" | "right"; return c; }, true)}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Size ({config.mainHeading.fontSize.toFixed(2)}×)</span><input type="range" min={0.45} max={1.8} step={0.02} value={config.mainHeading.fontSize} onChange={(e) => upd((c) => { c.mainHeading.fontSize = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Spacing ({config.mainHeading.letterSpacing.toFixed(3)}em)</span><input type="range" min={-0.06} max={0.25} step={0.005} value={config.mainHeading.letterSpacing} onChange={(e) => upd((c) => { c.mainHeading.letterSpacing = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Opacity ({config.mainHeading.opacity}%)</span><input type="range" min={0} max={100} value={config.mainHeading.opacity} onChange={(e) => upd((c) => { c.mainHeading.opacity = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Glow ({config.mainHeading.glow})</span><input type="range" min={0} max={60} value={config.mainHeading.glow} onChange={(e) => upd((c) => { c.mainHeading.glow = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Pos Y ({Math.round(config.layout.mainHeading.y * 100)}%)</span><input type="range" min={0.12} max={0.78} step={0.005} value={config.layout.mainHeading.y} onChange={(e) => upd((c) => { c.layout.mainHeading.y = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Line H ({config.mainHeading.lineHeight.toFixed(2)})</span><input type="range" min={0.75} max={1.4} step={0.02} value={config.mainHeading.lineHeight} onChange={(e) => upd((c) => { c.mainHeading.lineHeight = Number(e.target.value); return c; })} /></div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection
          title="Sub Heading"
          defaultOpen={false}
          onReset={() => upd((c) => { c.subHeading = { ...def.subHeading }; c.layout.subHeading = { ...def.layout.subHeading }; return c; }, true)}
        >
          <input type="text" value={config.subHeading.text} onChange={(e) => upd((c) => { c.subHeading.text = e.target.value; return c; })} />
          <div className="field-row">
            <div className="field"><span>Font</span><select value={config.subHeading.fontFamily} onChange={(e) => upd((c) => { c.subHeading.fontFamily = e.target.value; return c; }, true)}>{SCARLET_SUB_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
            <div className="field"><span>Align</span><select value={config.subHeading.align} onChange={(e) => upd((c) => { c.subHeading.align = e.target.value as "left" | "center" | "right"; return c; }, true)}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Size ({config.subHeading.fontSize.toFixed(2)}×)</span><input type="range" min={0.5} max={2.0} step={0.02} value={config.subHeading.fontSize} onChange={(e) => upd((c) => { c.subHeading.fontSize = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Spacing ({config.subHeading.letterSpacing.toFixed(3)}em)</span><input type="range" min={0} max={0.6} step={0.01} value={config.subHeading.letterSpacing} onChange={(e) => upd((c) => { c.subHeading.letterSpacing = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Opacity ({config.subHeading.opacity}%)</span><input type="range" min={0} max={100} value={config.subHeading.opacity} onChange={(e) => upd((c) => { c.subHeading.opacity = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Glow ({config.subHeading.glow})</span><input type="range" min={0} max={60} value={config.subHeading.glow} onChange={(e) => upd((c) => { c.subHeading.glow = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Weight ({config.subHeading.fontWeight})</span><input type="range" min={300} max={800} step={100} value={config.subHeading.fontWeight} onChange={(e) => upd((c) => { c.subHeading.fontWeight = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Pos Y ({Math.round(config.layout.subHeading.y * 100)}%)</span><input type="range" min={0.10} max={0.75} step={0.005} value={config.layout.subHeading.y} onChange={(e) => upd((c) => { c.layout.subHeading.y = Number(e.target.value); return c; })} /></div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection
          title={`Mask & Animation (${tl.total.toFixed(2)}s)`}
          defaultOpen={false}
          onReset={() => upd((c) => { c.mask = { ...def.mask }; c.animation = { ...def.animation }; return c; }, true)}
        >
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.mask.on} onChange={(e) => upd((c) => { c.mask.on = e.target.checked; return c; }, true)} /> Letterbox Mask</label>
            <div className="field"><span>Height ({config.mask.heightPct}%)</span><input type="range" min={0} max={30} step={0.5} value={config.mask.heightPct} onChange={(e) => upd((c) => { c.mask.heightPct = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>In 1 Fade ({config.animation.bgFadeDur.toFixed(2)}s)</span><input type="range" min={0.1} max={3.0} step={0.05} value={config.animation.bgFadeDur} onChange={(e) => upd((c) => { c.animation.bgFadeDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Stage Gap ({config.animation.stageDelay.toFixed(2)}s)</span><input type="range" min={0} max={1.2} step={0.02} value={config.animation.stageDelay} onChange={(e) => upd((c) => { c.animation.stageDelay = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Sub Word ({config.animation.subWordDur.toFixed(2)}s)</span><input type="range" min={0.1} max={1.5} step={0.02} value={config.animation.subWordDur} onChange={(e) => upd((c) => { c.animation.subWordDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Sub Stagger ({config.animation.subStagger.toFixed(2)}s)</span><input type="range" min={0} max={0.5} step={0.01} value={config.animation.subStagger} onChange={(e) => upd((c) => { c.animation.subStagger = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Main Letter ({config.animation.mainLetterDur.toFixed(2)}s)</span><input type="range" min={0.1} max={1.2} step={0.02} value={config.animation.mainLetterDur} onChange={(e) => upd((c) => { c.animation.mainLetterDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Letter Stag ({config.animation.mainStagger.toFixed(3)}s)</span><input type="range" min={0} max={0.2} step={0.005} value={config.animation.mainStagger} onChange={(e) => upd((c) => { c.animation.mainStagger = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Mask In ({config.animation.maskInDur.toFixed(2)}s)</span><input type="range" min={0.1} max={2.0} step={0.05} value={config.animation.maskInDur} onChange={(e) => upd((c) => { c.animation.maskInDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Hold ({config.animation.holdDur.toFixed(2)}s)</span><input type="range" min={0.2} max={8.0} step={0.05} value={config.animation.holdDur} onChange={(e) => upd((c) => { c.animation.holdDur = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Out Dur ({config.animation.exitDur.toFixed(2)}s)</span><input type="range" min={0.1} max={2.5} step={0.05} value={config.animation.exitDur} onChange={(e) => upd((c) => { c.animation.exitDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Slide Dist ({Math.round(config.animation.slideDist * 100)}%)</span><input type="range" min={0.5} max={1.6} step={0.02} value={config.animation.slideDist} onChange={(e) => upd((c) => { c.animation.slideDist = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Easing</span><select value={config.animation.easing} onChange={(e) => upd((c) => { c.animation.easing = e.target.value as ScarletConfig["animation"]["easing"]; return c; }, true)}><option value="easeOutCubic">Ease-Out Cubic</option><option value="easeInOut">Ease-In-Out</option><option value="easeOutExpo">Ease-Out Expo</option><option value="spring">Spring</option></select></div>
            <div className="field"><span>Manual Total ({config.animation.manualDuration > 0 ? `${config.animation.manualDuration.toFixed(1)}s` : "Auto"})</span><input type="range" min={0} max={15} step={0.1} value={config.animation.manualDuration} onChange={(e) => upd((c) => { c.animation.manualDuration = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.animation.exitReverse} onChange={(e) => upd((c) => { c.animation.exitReverse = e.target.checked; return c; }, true)} /> Reverse Exit (→)</label>
            <label className="chk"><input type="checkbox" checked={config.animation.loop} onChange={(e) => upd((c) => { c.animation.loop = e.target.checked; return c; }, true)} /> Loop</label>
          </div>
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
              a.download = `scarlet_letterbox_${config.aspectKey.replace(":", "x")}.json`;
              a.click();
            }}><Download size={12} /> Save JSON</button>
            <button onClick={() => jsonRef.current?.click()}><Upload size={12} /> Load JSON</button>
          </div>
        </CollapsibleSection>
      </div>
    </aside>
  );
};
