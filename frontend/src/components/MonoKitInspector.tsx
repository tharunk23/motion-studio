import React, { useRef, useState } from "react";
import { Download, Image as ImageIcon, ImagePlus, Pause, Play, RefreshCw, RotateCcw, Upload } from "lucide-react";
import {
  MONO_KIT_FONTS,
  MONO_KIT_THEME_PRESETS,
  applyMonoKitPreset,
  applyPathStopLayout,
  collectMonoKitUrls,
  computeMonoKitTimeline,
} from "../engine/monoKitDefaults";
import { createMonoKitCaches, renderMonoKitFrame } from "../engine/monoKitRenderer";
import { getMonoKitPhaseWindow, getScaledPhasePercents } from "../engine/premiumTiming";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { MonoKitAspectKey, MonoKitConfig, MonoKitDotStyle, MonoKitElement } from "../types/scene";
import { CollapsibleSection } from "./CollapsibleSection";

interface Props {
  segId: string;
  config: MonoKitConfig;
  libImages: Array<{ name: string; folder: string; url: string; cutoutUrl: string | null }>;
  onRefreshLibrary: () => void;
}

const ASPECT_KEYS: MonoKitAspectKey[] = ["16:9", "9:16", "1:1", "4:5"];

export const MonoKitInspector: React.FC<Props> = ({ segId, config, libImages, onRefreshLibrary }) => {
  const {
    project, backendOnline, isPlaying, currentTime,
    selectedMonoKitElId, updateMonoKitConfig, reflowMonoKitForAspect, setSegmentDuration, seekTo, setIsPlaying, setStatus,
  } = useProjectStore();
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [cutFlags, setCutFlags] = useState<Record<string, boolean>>({});
  const [cutoutModel, setCutoutModel] = useState("u2net_human_seg");
  const fileRef = useRef<HTMLInputElement>(null);
  const jsonRef = useRef<HTMLInputElement>(null);
  const targetRef = useRef<string>("__bg__");

  const seg = project.segments.find((s) => s.id === segId);
  const upd = (fn: (c: MonoKitConfig) => MonoKitConfig, pushUndo = false) => updateMonoKitConfig(segId, fn, pushUndo);
  const updEl = (elId: string, fn: (e: MonoKitElement) => void, pushUndo = false) =>
    upd((c) => {
      const target = c.elements.find((e) => e.id === elId);
      if (target) fn(target);
      return c;
    }, pushUndo);

  const tl = computeMonoKitTimeline(config);
  const segDur = seg ? Math.max(0.05, seg.end - seg.start) : tl.total;
  const eff = getScaledPhasePercents(segDur, getMonoKitPhaseWindow(config));
  const segLocal = seg ? Math.max(0, Math.min(segDur, currentTime - seg.start)) : 0;

  const imageEls = config.elements.filter((e) => e.kind === "image" && e.image);
  const iconEls = config.elements.filter((e) => e.kind === "icon" && e.image);
  const textEls = config.elements.filter((e) => e.kind === "text" && e.text && (!e.stopIndex || e.visible));
  const bulletEls = config.elements.filter((e) => e.kind === "bullets" && e.bullets);
  const ribbonEls = config.elements.filter((e) => e.kind === "ribbon" && e.ribbon);
  const shapeEls = config.elements.filter((e) => e.kind === "shape" && e.shape);
  const pathEl = config.elements.find((e) => e.kind === "path" && e.path);
  const dotEls = config.elements.filter((e) => e.kind === "dot" && e.dot);
  const hasPathStops = Boolean(config.stops || pathEl || dotEls.length > 0);
  const selectedEl = selectedMonoKitElId ? config.elements.find((e) => e.id === selectedMonoKitElId) : null;

  const handleUpload = async (file: File, targetId: string) => {
    setBusySlot(targetId);
    const shouldCut = targetId !== "__bg__" && Boolean(cutFlags[targetId]) && backendOnline;
    setStatus(shouldCut ? `Uploading & cutting out (${cutoutModel})...` : `Uploading image...`);
    try {
      let url = URL.createObjectURL(file);
      if (backendOnline) {
        const res = await api.uploadImage(file, file.name.replace(/\.[^.]+$/, ""), shouldCut, cutoutModel, null, null);
        url = shouldCut && res.cutoutUrl ? res.cutoutUrl : res.url;
        onRefreshLibrary();
      }
      if (targetId === "__bg__") {
        upd((c) => { c.background.bgImgUrl = url; c.background.bgImgOn = true; return c; }, true);
      } else {
        updEl(targetId, (el) => { if (el.image) el.image.url = url; }, true);
      }
      setStatus("Image updated");
    } catch (e: unknown) {
      setStatus(`Upload failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusySlot(null);
    }
  };

  const handleRecut = async (elId: string, curUrl: string) => {
    if (!backendOnline || !curUrl || curUrl.startsWith("/media/cutouts/")) return;
    setBusySlot(elId);
    setStatus(`Removing background (${cutoutModel})...`);
    try {
      const cutUrl = await api.removeBgLibrary(curUrl, cutoutModel);
      updEl(elId, (el) => { if (el.image) el.image.url = cutUrl; }, true);
      onRefreshLibrary();
      setStatus("Cutout ready");
    } catch (e: unknown) {
      setStatus(`BG removal failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusySlot(null);
    }
  };

  const handleExportPng = async () => {
    const W = project.aspect.width;
    const H = project.aspect.height;
    const urls = Array.from(new Set(collectMonoKitUrls(config).filter(Boolean)));
    const imgs = new Map<string, HTMLImageElement>();
    await Promise.all(
      urls.map(
        (u) =>
          new Promise<void>((resolve) => {
            const im = new Image();
            im.crossOrigin = "anonymous";
            im.onload = () => { imgs.set(u, im); resolve(); };
            im.onerror = () => resolve();
            im.src = u;
          })
      )
    );
    await document.fonts.ready;
    const cvs = document.createElement("canvas");
    cvs.width = W;
    cvs.height = H;
    const ctx = cvs.getContext("2d")!;
    renderMonoKitFrame(ctx, W, H, config, (tl.holdStart + tl.holdEnd) * 0.5, imgs, createMonoKitCaches());
    cvs.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${(config.badge || "mono").toLowerCase()}_${config.aspectKey.replace(":", "x")}.png`;
      a.click();
      setStatus(`Saved PNG snapshot (${W}×${H})`);
    }, "image/png");
  };

  const renderRasterCard = (el: MonoKitElement) => {
    const im = el.image!;
    const canRecut = im.cuttable && backendOnline && (im.url.startsWith("/media/uploads/") || im.url.startsWith("/media/doomsday/"));
    return (
      <div
        key={el.id}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f && (f.type.startsWith("image/") || f.name.endsWith(".svg"))) handleUpload(f, el.id);
        }}
        style={{ display: "flex", flexDirection: "column", gap: 5, padding: 7, borderRadius: 6, background: "var(--bg-0)", border: selectedMonoKitElId === el.id ? "1px solid var(--accent)" : "1px dashed var(--border)" }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-1)" }}>{el.label}</span>
          <button disabled={busySlot === el.id} style={{ padding: "3px 7px", fontSize: 10.5 }} onClick={() => { targetRef.current = el.id; fileRef.current?.click(); }}>
            <ImagePlus size={11} /> {busySlot === el.id ? "..." : "Upload"}
          </button>
        </div>
        <select
          value={im.url}
          onChange={(e) => { const val = e.target.value; if (val) updEl(el.id, (x) => { if (x.image) x.image.url = val; }, true); }}
          style={{ fontSize: 10.5, padding: "4px 6px" }}
        >
          <option value={im.url}>Current: {im.url.split("/").pop()}</option>
          {["cutouts", "doomsday_images", "uploads"].map((grp) => {
            const list = libImages.filter((i) => i.folder === grp);
            if (!list.length) return null;
            return <optgroup key={grp} label={grp}>{list.map((it) => <option key={`${grp}-${it.url}`} value={it.url}>{it.name}</option>)}</optgroup>;
          })}
        </select>
        {im.cuttable && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
            <label className="chk" style={{ fontSize: 10.5 }}>
              <input type="checkbox" checked={Boolean(cutFlags[el.id])} onChange={(e) => setCutFlags((p) => ({ ...p, [el.id]: e.target.checked }))} />
              Cutout (Remove BG)
            </label>
            {canRecut && <button disabled={busySlot === el.id} style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => handleRecut(el.id, im.url)}>Re-Cut BG</button>}
          </div>
        )}
        <div className="field-row">
          <div className="field"><span>Opacity ({im.opacity}%)</span><input type="range" min={0} max={100} value={im.opacity} onChange={(e) => updEl(el.id, (x) => { x.image!.opacity = Number(e.target.value); })} /></div>
          <div className="field"><span>Scale ({el.layout.scale.toFixed(2)}×)</span><input type="range" min={0.35} max={2.2} step={0.02} value={el.layout.scale} onChange={(e) => updEl(el.id, (x) => { x.layout.scale = Number(e.target.value); })} /></div>
        </div>
        {el.kind === "image" && (
          <>
            <div className="field-row">
              <div className="field"><span>Gray ({im.grayscale}%)</span><input type="range" min={0} max={100} value={im.grayscale} onChange={(e) => updEl(el.id, (x) => { x.image!.grayscale = Number(e.target.value); })} /></div>
              <div className="field"><span>Shadow ({im.shadowOpacity}%)</span><input type="range" min={0} max={100} value={im.shadowOpacity} onChange={(e) => updEl(el.id, (x) => { x.image!.shadowOpacity = Number(e.target.value); })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Feather ({im.feather}%)</span><input type="range" min={0} max={100} value={im.feather} onChange={(e) => updEl(el.id, (x) => { x.image!.feather = Number(e.target.value); })} /></div>
              <div className="field"><span>Blur ({im.blur}px)</span><input type="range" min={0} max={24} step={0.5} value={im.blur} onChange={(e) => updEl(el.id, (x) => { x.image!.blur = Number(e.target.value); })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Crop ({im.cropZoom.toFixed(2)}×)</span><input type="range" min={1} max={2.5} step={0.02} value={im.cropZoom} onChange={(e) => updEl(el.id, (x) => { x.image!.cropZoom = Number(e.target.value); })} /></div>
              <div className="field"><span>Contrast ({im.contrast.toFixed(2)})</span><input type="range" min={0.5} max={2} step={0.02} value={im.contrast} onChange={(e) => updEl(el.id, (x) => { x.image!.contrast = Number(e.target.value); })} /></div>
            </div>
            {im.tintKey && im.tintKey !== "none" && (
              <div className="field"><span>Color Filter Tint ({im.tintStrength ?? 0}%)</span><input type="range" min={0} max={100} value={im.tintStrength ?? 0} onChange={(e) => updEl(el.id, (x) => { x.image!.tintStrength = Number(e.target.value); })} /></div>
            )}
          </>
        )}
        {el.kind === "icon" && (
          <div className="field-row">
            <div className="field"><span>Spin ({el.anim.spinSpeed ?? 0}°/s)</span><input type="range" min={-120} max={120} value={el.anim.spinSpeed ?? 0} onChange={(e) => updEl(el.id, (x) => { x.anim.spinSpeed = Number(e.target.value); })} /></div>
            <div className="field"><span>Tint ({im.tintStrength ?? 0}%)</span><input type="range" min={0} max={100} value={im.tintStrength ?? 0} onChange={(e) => updEl(el.id, (x) => { x.image!.tintStrength = Number(e.target.value); })} /></div>
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className="panel right">
      <input ref={fileRef} type="file" accept=".png,.jpg,.jpeg,.webp,.bmp,.gif,.svg" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) handleUpload(f, targetRef.current); }} />
      <input
        ref={jsonRef}
        type="file"
        accept=".json,application/json"
        style={{ display: "none" }}
        onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
          try {
            const parsed = JSON.parse(await f.text()) as MonoKitConfig;
            if (parsed.elements && parsed.timing && parsed.colors) {
              upd(() => parsed, true);
              setStatus(`Loaded "${f.name}"`);
            } else {
              setStatus("Invalid MonoKit JSON file");
            }
          } catch { setStatus("Invalid JSON file"); }
        }}
      />

      <div className="sticky-inspector-bar">
        <span style={{ color: "var(--accent)", fontWeight: 800, fontSize: 11, flex: 1 }}>★ {config.badge || "Mono"}</span>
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
          onReset={() => upd((c) => applyMonoKitPreset(c, c.aspectKey), true)}
        >
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 4 }}>
            {ASPECT_KEYS.map((k) => (
              <button key={k} className={config.aspectKey === k ? "active" : ""} style={{ padding: "4px 2px", fontSize: 10.5, justifyContent: "center" }} onClick={() => reflowMonoKitForAspect(segId, k)}>
                {k}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "var(--text-2)" }}>
              <span>Stage Timeline{eff.isAdapted ? " · Auto-fit" : ""}</span>
              <span>{segLocal.toFixed(2)}s / {segDur.toFixed(2)}s</span>
            </div>
            <div
              style={{ position: "relative", height: 18, background: "var(--bg-0)", border: "1px solid var(--border)", borderRadius: 4, overflow: "hidden", cursor: "pointer", fontSize: 8.5, fontWeight: 700, color: "#fff" }}
              onClick={(e) => {
                if (!seg) return;
                const r = e.currentTarget.getBoundingClientRect();
                const frac = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                seekTo(seg.start + frac * segDur);
              }}
            >
              <div style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: `${Math.max(2, eff.inPct)}%`, background: "#2563eb", opacity: 0.78, display: "grid", placeItems: "center" }}>In</div>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: `${eff.inPct}%`, width: `${Math.max(2, eff.holdPct)}%`, background: "#334155", opacity: 0.72, display: "grid", placeItems: "center" }}>Hold</div>
              {eff.exitPct > 0.1 && (
                <div style={{ position: "absolute", top: 0, bottom: 0, left: `${eff.inPct + eff.holdPct}%`, width: `${Math.max(2, eff.exitPct)}%`, background: "#b91c1c", opacity: 0.82, display: "grid", placeItems: "center" }}>Out</div>
              )}
              <div style={{ position: "absolute", top: 0, bottom: 0, left: `${Math.max(0, Math.min(100, (segLocal / segDur) * 100))}%`, width: 2, background: "#ffe100", pointerEvents: "none" }} />
            </div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Colors & Presets" defaultOpen={true}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4 }}>
            {MONO_KIT_THEME_PRESETS.map((p) => (
              <button key={p.id} style={{ fontSize: 10, padding: "4px 5px", justifyContent: "space-between" }} onClick={() => upd((c) => { c.colors = { ...p.colors }; return c; }, true)}>
                <span>{p.label.split(" ")[0]}</span>
                <span style={{ width: 9, height: 9, borderRadius: 99, background: p.colors.accent, border: `1px solid ${p.colors.bg}` }} />
              </button>
            ))}
          </div>
          <label className="chk" style={{ fontSize: 10.5 }}>
            <input
              type="checkbox"
              checked={Boolean(config.singleColorMode)}
              onChange={(e) => upd((c) => { c.singleColorMode = e.target.checked; return c; }, true)}
            />
            Sync one Master Color (text, lines, gradient & filter)
          </label>
          {config.singleColorMode && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 32px 76px", gap: 6, alignItems: "center", padding: "5px 6px", borderRadius: 6, background: "var(--bg-0)", border: "1px solid var(--accent)" }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-1)" }}>Master Color</span>
              <input
                type="color"
                value={config.colors.accent}
                onChange={(e) => upd((c) => {
                  const v = e.target.value;
                  c.colors.accent = v; c.colors.text = v; c.colors.ribbon = v; c.colors.grid = v; c.colors.iconTint = v;
                  return c;
                })}
              />
              <input
                type="text"
                value={config.colors.accent}
                style={{ padding: "3px 6px", fontSize: 11, fontFamily: "JetBrains Mono, monospace" }}
                onChange={(e) => upd((c) => {
                  const v = e.target.value;
                  c.colors.accent = v; c.colors.text = v; c.colors.ribbon = v; c.colors.grid = v; c.colors.iconTint = v;
                  return c;
                })}
              />
            </div>
          )}
          {([
            ["bg", "Backdrop Base"],
            ["accent", "Accent / Filter"],
            ["grid", "Grid & Vignette"],
            ["text", "Primary Text"],
            ["ribbon", "Lines / Ribbon"],
            ["iconTint", "Icon Tint"],
          ] as Array<[keyof MonoKitConfig["colors"], string]>).map(([k, lbl]) => (
            <div key={k} style={{ display: "grid", gridTemplateColumns: "1fr 32px 76px", gap: 6, alignItems: "center" }}>
              <span style={{ fontSize: 11, color: "var(--text-1)" }}>{lbl}</span>
              <input type="color" value={config.colors[k]} onChange={(e) => upd((c) => { c.colors[k] = e.target.value; return c; })} />
              <input type="text" value={config.colors[k]} style={{ padding: "3px 6px", fontSize: 11, fontFamily: "JetBrains Mono, monospace" }} onChange={(e) => upd((c) => { c.colors[k] = e.target.value; return c; })} />
            </div>
          ))}
        </CollapsibleSection>

        {selectedEl && (
          <CollapsibleSection title={`Selected · ${selectedEl.label}`} defaultOpen={true}>
            <div className="field-row">
              <div className="field"><span>Pos X ({Math.round(selectedEl.layout.x * 100)}%)</span><input type="range" min={0.03} max={0.97} step={0.005} value={selectedEl.layout.x} onChange={(e) => updEl(selectedEl.id, (x) => { x.layout.x = Number(e.target.value); })} /></div>
              <div className="field"><span>Pos Y ({Math.round(selectedEl.layout.y * 100)}%)</span><input type="range" min={0.03} max={0.97} step={0.005} value={selectedEl.layout.y} onChange={(e) => updEl(selectedEl.id, (x) => { x.layout.y = Number(e.target.value); })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>Scale ({selectedEl.layout.scale.toFixed(2)}×)</span><input type="range" min={0.35} max={2.4} step={0.02} value={selectedEl.layout.scale} onChange={(e) => updEl(selectedEl.id, (x) => { x.layout.scale = Number(e.target.value); })} /></div>
              <div className="field"><span>Delay ({selectedEl.anim.delay.toFixed(2)}s)</span><input type="range" min={0} max={4} step={0.05} value={selectedEl.anim.delay} onChange={(e) => updEl(selectedEl.id, (x) => { x.anim.delay = Number(e.target.value); })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>In Dur ({selectedEl.anim.dur.toFixed(2)}s)</span><input type="range" min={0.05} max={2.5} step={0.05} value={selectedEl.anim.dur} onChange={(e) => updEl(selectedEl.id, (x) => { x.anim.dur = Number(e.target.value); })} /></div>
              <div className="field"><span>From Scale ({selectedEl.anim.fromScale.toFixed(2)}×)</span><input type="range" min={0.5} max={2.2} step={0.05} value={selectedEl.anim.fromScale} onChange={(e) => updEl(selectedEl.id, (x) => { x.anim.fromScale = Number(e.target.value); })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><span>From Rotate ({selectedEl.anim.fromRotate || 0}°)</span><input type="range" min={-180} max={180} step={5} value={selectedEl.anim.fromRotate || 0} onChange={(e) => updEl(selectedEl.id, (x) => { x.anim.fromRotate = Number(e.target.value); })} /></div>
              <div className="field"><span>From Blur ({selectedEl.anim.fromBlur || 0}px)</span><input type="range" min={0} max={36} step={1} value={selectedEl.anim.fromBlur || 0} onChange={(e) => updEl(selectedEl.id, (x) => { x.anim.fromBlur = Number(e.target.value); })} /></div>
            </div>
          </CollapsibleSection>
        )}

        {hasPathStops && (
          <CollapsibleSection title="Path Stops, Dots & Camera" defaultOpen={true}>
            {config.stops && (
              <div className="field">
                <span>Stops ({config.stops.count} / 8)</span>
                <div style={{ display: "grid", gridTemplateColumns: "36px 1fr 36px", gap: 6, alignItems: "center" }}>
                  <button
                    disabled={config.stops.count <= 1}
                    style={{ justifyContent: "center", padding: "4px 0", fontSize: 14, fontWeight: 800 }}
                    title="Remove last stop"
                    onClick={() => upd((c) => {
                      const nextCnt = Math.max(1, (c.stops?.count || 4) - 1);
                      const updated = applyPathStopLayout(c, nextCnt, pathEl?.path?.layoutMode || "horizontalSnake");
                      return updated;
                    }, true)}
                  >
                    −
                  </button>
                  <div style={{ textAlign: "center", fontSize: 11, fontWeight: 700, color: "var(--text-1)" }}>
                    {config.stops.count} {config.stops.count === 1 ? "Stop" : "Stops"}
                  </div>
                  <button
                    disabled={config.stops.count >= 8}
                    style={{ justifyContent: "center", padding: "4px 0", fontSize: 14, fontWeight: 800 }}
                    title="Add a new stop with text"
                    onClick={() => upd((c) => {
                      const nextCnt = Math.min(8, (c.stops?.count || 4) + 1);
                      const updated = applyPathStopLayout(c, nextCnt, pathEl?.path?.layoutMode || "horizontalSnake");
                      return updated;
                    }, true)}
                  >
                    +
                  </button>
                </div>
              </div>
            )}
            <div className="field-row" style={{ alignItems: "center" }}>
              <div className="field">
                <span>Duration ({config.timing.manualDuration > 0 ? `${config.timing.manualDuration.toFixed(1)}s` : `Auto ${tl.total.toFixed(1)}s`})</span>
                <input
                  type="range"
                  min={0}
                  max={24}
                  step={0.5}
                  value={config.timing.manualDuration || 0}
                  onChange={(e) => upd((c) => { c.timing.manualDuration = Number(e.target.value); return c; })}
                />
              </div>
              <button style={{ padding: "4px 7px", fontSize: 10, alignSelf: "end" }} onClick={() => setSegmentDuration(segId, tl.total, true)}>
                Sync {tl.total.toFixed(1)}s
              </button>
            </div>
            {pathEl?.path && (
              <div className="field">
                <span>Dot Layout</span>
                <select
                  value={pathEl.path.layoutMode || "horizontalSnake"}
                  onChange={(e) => upd((c) => applyPathStopLayout(c, c.stops?.count || 4, e.target.value), true)}
                >
                  <option value="horizontalSnake">Horizontal Snake (16:9)</option>
                  <option value="verticalSnake">Vertical Snake (9:16)</option>
                  <option value="horizontalLine">Straight Horizontal Row</option>
                  <option value="verticalLine">Straight Vertical Column</option>
                  <option value="arc">Arch / Curve</option>
                  <option value="zigzag">Bold Zigzag</option>
                </select>
              </div>
            )}
            {dotEls.length > 0 && (
              <>
                <div className="field-row">
                  <div className="field">
                    <span>Dot Style</span>
                    <select
                      value={dotEls[0].dot!.style || "solid"}
                      onChange={(e) => upd((c) => {
                        const st = e.target.value as MonoKitDotStyle;
                        c.elements.forEach((el) => { if (el.kind === "dot" && el.dot) el.dot.style = st; });
                        return c;
                      }, true)}
                    >
                      <option value="solid">Solid Circle</option>
                      <option value="ring">Hollow Ring</option>
                      <option value="glow">Glow Halo</option>
                      <option value="diamond">Diamond</option>
                      <option value="numbered">Numbered (1–4)</option>
                    </select>
                  </div>
                  <div className="field">
                    <span>Dot Color</span>
                    <input type="color" value={config.colors.accent} onChange={(e) => upd((c) => { c.colors.accent = e.target.value; c.colors.iconTint = e.target.value; return c; })} />
                  </div>
                </div>
                <div className="field-row">
                  <div className="field"><span>Dot Size ({dotEls[0].layout.scale.toFixed(2)}×)</span><input type="range" min={0.4} max={2.0} step={0.04} value={dotEls[0].layout.scale} onChange={(e) => upd((c) => { const v = Number(e.target.value); c.elements.forEach((el) => { if (el.kind === "dot") el.layout.scale = v; }); return c; })} /></div>
                  <div className="field"><span>Opacity ({dotEls[0].dot!.opacity}%)</span><input type="range" min={10} max={100} value={dotEls[0].dot!.opacity} onChange={(e) => upd((c) => { const v = Number(e.target.value); c.elements.forEach((el) => { if (el.kind === "dot" && el.dot) el.dot.opacity = v; }); return c; })} /></div>
                </div>
              </>
            )}
            {pathEl?.path && (
              <div className="field-row">
                <div className="field"><span>Line Thick ({(pathEl.path.strokeWidth * 1000).toFixed(1)})</span><input type="range" min={0.001} max={0.014} step={0.0005} value={pathEl.path.strokeWidth} onChange={(e) => upd((c) => { const p = c.elements.find((x) => x.kind === "path"); if (p?.path) p.path.strokeWidth = Number(e.target.value); return c; })} /></div>
                <div className="field"><span>Curve ({pathEl.path.cornerRadius.toFixed(2)})</span><input type="range" min={0} max={1} step={0.05} value={pathEl.path.cornerRadius} onChange={(e) => upd((c) => { const p = c.elements.find((x) => x.kind === "path"); if (p?.path) p.path.cornerRadius = Number(e.target.value); return c; })} /></div>
              </div>
            )}
            {config.camera && (
              <>
                <label className="chk"><input type="checkbox" checked={config.camera.followPath} onChange={(e) => upd((c) => { c.camera!.followPath = e.target.checked; return c; }, true)} /> Camera Follows Path</label>
                <div className="field-row">
                  <div className="field"><span>Close-Up ({config.camera.closeupZoom.toFixed(2)}×)</span><input type="range" min={1.0} max={2.4} step={0.05} value={config.camera.closeupZoom} onChange={(e) => upd((c) => {
                    const v = Number(e.target.value);
                    c.camera!.closeupZoom = v;
                    c.camera!.keyframes.forEach((kf) => { if (kf.focus !== "center") kf.zoom = v; });
                    return c;
                  })} /></div>
                  <div className="field"><span>Overview ({config.camera.overviewZoom.toFixed(2)}×)</span><input type="range" min={0.7} max={1.4} step={0.05} value={config.camera.overviewZoom} onChange={(e) => upd((c) => {
                    const v = Number(e.target.value);
                    c.camera!.overviewZoom = v;
                    c.camera!.keyframes.forEach((kf) => { if (kf.focus === "center") kf.zoom = v; });
                    return c;
                  })} /></div>
                </div>
              </>
            )}
            {config.maskBars && (
              <div className="field-row" style={{ alignItems: "center" }}>
                <label className="chk"><input type="checkbox" checked={config.maskBars.on} onChange={(e) => upd((c) => { c.maskBars!.on = e.target.checked; return c; }, true)} /> Mask Bars</label>
                <div className="field"><span>Height ({Math.round(config.maskBars.startHeight * 100)}%)</span><input type="range" min={0} max={0.28} step={0.01} value={config.maskBars.startHeight} onChange={(e) => upd((c) => { c.maskBars!.startHeight = Number(e.target.value); return c; })} /></div>
              </div>
            )}
          </CollapsibleSection>
        )}

        {imageEls.length > 0 && (
          <CollapsibleSection
            title={`Images (${imageEls.length})`}
            defaultOpen={true}
            right={<button className="icon-btn" title="Refresh folders" style={{ padding: "2px 4px", border: "none", background: "transparent" }} onClick={onRefreshLibrary}><RefreshCw size={10} /></button>}
          >
            <div className="field">
              <span>BG Model</span>
              <select value={cutoutModel} onChange={(e) => setCutoutModel(e.target.value)} style={{ fontSize: 10.5, padding: "3px 5px" }}>
                <option value="u2net_human_seg">human (best portraits)</option>
                <option value="isnet-general-use">isnet (high detail)</option>
                <option value="u2net">u2net (general object)</option>
                <option value="silueta">silueta (fast)</option>
                <option value="u2netp">u2netp (lite)</option>
              </select>
            </div>
            {imageEls.map(renderRasterCard)}
          </CollapsibleSection>
        )}

        {textEls.length > 0 && (
          <CollapsibleSection title={`Typography (${textEls.length})`} defaultOpen={true}>
            {textEls.map((el) => {
              const tx = el.text!;
              return (
                <div key={el.id} style={{ display: "flex", flexDirection: "column", gap: 5, padding: 7, background: "var(--bg-0)", border: selectedMonoKitElId === el.id ? "1px solid var(--accent)" : "1px solid var(--border)", borderRadius: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-1)" }}>{el.label}</span>
                  {el.anim.reveal === "word" ? (
                    <>
                      <textarea rows={2} placeholder="Main text" value={tx.line1} onChange={(e) => updEl(el.id, (x) => { x.text!.line1 = e.target.value; })} />
                      <textarea rows={2} placeholder="Sub text" value={tx.line2} onChange={(e) => updEl(el.id, (x) => { x.text!.line2 = e.target.value; })} />
                    </>
                  ) : (
                    <div className="field-row">
                      <input type="text" placeholder="Line 1 (small)" value={tx.line1} onChange={(e) => updEl(el.id, (x) => { x.text!.line1 = e.target.value; })} />
                      <input type="text" placeholder="Line 2 (bold)" value={tx.line2} onChange={(e) => updEl(el.id, (x) => { x.text!.line2 = e.target.value; })} />
                    </div>
                  )}
                  <div className="field-row">
                    <div className="field"><span>Font</span><select value={tx.fontFamily} onChange={(e) => updEl(el.id, (x) => { x.text!.fontFamily = e.target.value; }, true)}>{MONO_KIT_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
                    <div className="field"><span>Align</span><select value={tx.align} onChange={(e) => updEl(el.id, (x) => { x.text!.align = e.target.value as "left" | "center" | "right"; }, true)}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></div>
                  </div>
                  <div className="field-row">
                    <div className="field"><span>L1 Op ({tx.line1Opacity}%)</span><input type="range" min={0} max={100} value={tx.line1Opacity} onChange={(e) => updEl(el.id, (x) => { x.text!.line1Opacity = Number(e.target.value); })} /></div>
                    <div className="field"><span>L2 Op ({tx.line2Opacity}%)</span><input type="range" min={0} max={100} value={tx.line2Opacity} onChange={(e) => updEl(el.id, (x) => { x.text!.line2Opacity = Number(e.target.value); })} /></div>
                  </div>
                  <div className="field-row">
                    <div className="field"><span>L1 Size ({tx.line1Size.toFixed(2)}×)</span><input type="range" min={0.5} max={1.8} step={0.05} value={tx.line1Size} onChange={(e) => updEl(el.id, (x) => { x.text!.line1Size = Number(e.target.value); })} /></div>
                    <div className="field"><span>L2 Size ({tx.line2Size.toFixed(2)}×)</span><input type="range" min={0.5} max={1.8} step={0.05} value={tx.line2Size} onChange={(e) => updEl(el.id, (x) => { x.text!.line2Size = Number(e.target.value); })} /></div>
                  </div>
                  <div className="field-row">
                    <div className="field"><span>Block Op ({tx.opacity}%)</span><input type="range" min={0} max={100} value={tx.opacity} onChange={(e) => updEl(el.id, (x) => { x.text!.opacity = Number(e.target.value); })} /></div>
                    <div className="field"><span>Gap ({tx.lineGap.toFixed(2)})</span><input type="range" min={0.04} max={0.6} step={0.02} value={tx.lineGap} onChange={(e) => updEl(el.id, (x) => { x.text!.lineGap = Number(e.target.value); })} /></div>
                  </div>
                </div>
              );
            })}
          </CollapsibleSection>
        )}

        {bulletEls.length > 0 && (
          <CollapsibleSection title="Bullet Points" defaultOpen={true}>
            {bulletEls.map((el) => {
              const bl = el.bullets!;
              return (
                <div key={el.id} style={{ display: "flex", flexDirection: "column", gap: 5, padding: 7, background: "var(--bg-0)", border: selectedMonoKitElId === el.id ? "1px solid var(--accent)" : "1px solid var(--border)", borderRadius: 6 }}>
                  <div className="field"><span>Items (one per line)</span><textarea rows={3} value={bl.items} onChange={(e) => updEl(el.id, (x) => { x.bullets!.items = e.target.value; })} /></div>
                  <div className="field-row">
                    <div className="field"><span>Font</span><select value={bl.fontFamily} onChange={(e) => updEl(el.id, (x) => { x.bullets!.fontFamily = e.target.value; }, true)}>{MONO_KIT_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
                    <div className="field"><span>Marker</span><select value={bl.markerStyle} onChange={(e) => updEl(el.id, (x) => { x.bullets!.markerStyle = e.target.value as NonNullable<MonoKitElement["bullets"]>["markerStyle"]; }, true)}><option value="sparkle">Sparkle (✦)</option><option value="dot">Dot (•)</option><option value="dash">Dash (—)</option><option value="diamond">Diamond (◆)</option><option value="arrow">Chevron (&gt;)</option></select></div>
                  </div>
                  <div className="field-row">
                    <div className="field"><span>Size ({bl.fontSize.toFixed(2)}×)</span><input type="range" min={0.5} max={1.8} step={0.05} value={bl.fontSize} onChange={(e) => updEl(el.id, (x) => { x.bullets!.fontSize = Number(e.target.value); })} /></div>
                    <div className="field"><span>Stagger ({(el.anim.stagger || 0).toFixed(2)}s)</span><input type="range" min={0} max={2.0} step={0.05} value={el.anim.stagger || 0} onChange={(e) => updEl(el.id, (x) => { x.anim.stagger = Number(e.target.value); })} /></div>
                  </div>
                  <div className="field-row">
                    <div className="field"><span>Line Gap ({bl.lineGap.toFixed(2)})</span><input type="range" min={0.2} max={1.8} step={0.04} value={bl.lineGap} onChange={(e) => updEl(el.id, (x) => { x.bullets!.lineGap = Number(e.target.value); })} /></div>
                    <div className="field"><span>Align</span><select value={bl.align} onChange={(e) => updEl(el.id, (x) => { x.bullets!.align = e.target.value as "left" | "center"; }, true)}><option value="left">Left</option><option value="center">Center</option></select></div>
                  </div>
                </div>
              );
            })}
          </CollapsibleSection>
        )}

        {iconEls.length > 0 && (
          <CollapsibleSection title={`Corner Icons (${iconEls.length})`} defaultOpen={false}>
            {iconEls.map(renderRasterCard)}
          </CollapsibleSection>
        )}

        {(ribbonEls.length > 0 || shapeEls.length > 0) && (
          <CollapsibleSection title="Shapes & Flow Lines" defaultOpen={ribbonEls.length > 1}>
            {ribbonEls.map((el) => (
              <div key={el.id} style={{ display: "flex", flexDirection: "column", gap: 4, padding: 7, background: "var(--bg-0)", border: "1px solid var(--border)", borderRadius: 6 }}>
                <label className="chk"><input type="checkbox" checked={el.visible} onChange={(e) => updEl(el.id, (x) => { x.visible = e.target.checked; }, true)} /> {el.label}</label>
                <div className="field-row">
                  <div className="field"><span>Opacity ({el.ribbon!.opacity}%)</span><input type="range" min={0} max={100} value={el.ribbon!.opacity} onChange={(e) => updEl(el.id, (x) => { x.ribbon!.opacity = Number(e.target.value); })} /></div>
                  <div className="field"><span>Thick ({el.ribbon!.thickness}px)</span><input type="range" min={1} max={180} value={el.ribbon!.thickness} onChange={(e) => updEl(el.id, (x) => { x.ribbon!.thickness = Number(e.target.value); })} /></div>
                </div>
                <div className="field-row">
                  <div className="field"><span>Rotate ({Math.round(el.layout.rotation || 0)}°)</span><input type="range" min={-180} max={180} step={1} value={el.layout.rotation || 0} onChange={(e) => updEl(el.id, (x) => { x.layout.rotation = Number(e.target.value); })} /></div>
                  <div className="field"><span>Curve ({el.ribbon!.curve.toFixed(2)})</span><input type="range" min={-0.45} max={0.45} step={0.01} value={el.ribbon!.curve} onChange={(e) => updEl(el.id, (x) => { x.ribbon!.curve = Number(e.target.value); })} /></div>
                </div>
                <div className="field-row">
                  <div className="field"><span>Pos X ({Math.round(el.layout.x * 100)}%)</span><input type="range" min={0.05} max={0.95} step={0.01} value={el.layout.x} onChange={(e) => updEl(el.id, (x) => { x.layout.x = Number(e.target.value); })} /></div>
                  <div className="field"><span>Pos Y ({Math.round(el.layout.y * 100)}%)</span><input type="range" min={0.05} max={0.95} step={0.01} value={el.layout.y} onChange={(e) => updEl(el.id, (x) => { x.layout.y = Number(e.target.value); })} /></div>
                </div>
              </div>
            ))}
            {shapeEls.map((el) => (
              <div key={el.id} style={{ display: "flex", flexDirection: "column", gap: 4, padding: 7, background: "var(--bg-0)", border: "1px solid var(--border)", borderRadius: 6 }}>
                <label className="chk"><input type="checkbox" checked={el.visible} onChange={(e) => updEl(el.id, (x) => { x.visible = e.target.checked; }, true)} /> {el.label}</label>
                <div className="field-row">
                  <div className="field"><span>Opacity ({el.shape!.opacity}%)</span><input type="range" min={0} max={100} value={el.shape!.opacity} onChange={(e) => updEl(el.id, (x) => { x.shape!.opacity = Number(e.target.value); })} /></div>
                  <div className="field"><span>Scale ({el.layout.scale.toFixed(2)}×)</span><input type="range" min={0.2} max={2.4} step={0.02} value={el.layout.scale} onChange={(e) => updEl(el.id, (x) => { x.layout.scale = Number(e.target.value); })} /></div>
                </div>
              </div>
            ))}
          </CollapsibleSection>
        )}

        <CollapsibleSection title="Background & Gradient" defaultOpen={Boolean(config.background.gradOn)}>
          <div className="field"><span>Radial Vignette ({config.background.vignetteOpacity}%)</span><input type="range" min={0} max={100} value={config.background.vignetteOpacity} onChange={(e) => upd((c) => { c.background.vignetteOpacity = Number(e.target.value); return c; })} /></div>
          <label className="chk"><input type="checkbox" checked={Boolean(config.background.gradOn)} onChange={(e) => upd((c) => { c.background.gradOn = e.target.checked; return c; }, true)} /> Color Gradient Wash</label>
          {config.background.gradOn && (
            <div className="field-row">
              <div className="field"><span>Grad Op ({config.background.gradOpacity ?? 0}%)</span><input type="range" min={0} max={100} value={config.background.gradOpacity ?? 0} onChange={(e) => upd((c) => { c.background.gradOpacity = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>Style</span>
                <select value={config.background.gradStyle || "radial"} onChange={(e) => upd((c) => { c.background.gradStyle = e.target.value as NonNullable<MonoKitConfig["background"]["gradStyle"]>; return c; }, true)}>
                  <option value="radial">Radial Center</option>
                  <option value="bottom">Bottom Glow</option>
                  <option value="topLeft">Top-Left Glow</option>
                  <option value="diagonal">Diagonal Wash</option>
                </select>
              </div>
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
            <label className="chk"><input type="checkbox" checked={config.background.bgImgOn} onChange={(e) => upd((c) => { c.background.bgImgOn = e.target.checked; return c; }, true)} /> BG-IMG Layer</label>
            <button style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => { targetRef.current = "__bg__"; fileRef.current?.click(); }}><ImagePlus size={10} /> Upload</button>
          </div>
          {config.background.bgImgOn && (
            <div className="field-row">
              <div className="field"><span>BG Op ({config.background.bgImgOpacity}%)</span><input type="range" min={0} max={100} value={config.background.bgImgOpacity} onChange={(e) => upd((c) => { c.background.bgImgOpacity = Number(e.target.value); return c; })} /></div>
              <div className="field"><span>BG Blur ({config.background.bgImgBlur}px)</span><input type="range" min={0} max={24} step={0.5} value={config.background.bgImgBlur} onChange={(e) => upd((c) => { c.background.bgImgBlur = Number(e.target.value); return c; })} /></div>
            </div>
          )}
          <label className="chk"><input type="checkbox" checked={config.background.gridOn} onChange={(e) => upd((c) => { c.background.gridOn = e.target.checked; return c; }, true)} /> Dashed Rectangle Grid</label>
          <div className="field-row">
            <div className="field"><span>Opacity ({config.background.gridOpacity}%)</span><input type="range" min={0} max={100} value={config.background.gridOpacity} onChange={(e) => upd((c) => { c.background.gridOpacity = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Weight ({config.background.gridLineWidth.toFixed(1)}px)</span><input type="range" min={0.5} max={4} step={0.1} value={config.background.gridLineWidth} onChange={(e) => upd((c) => { c.background.gridLineWidth = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Cols ({config.background.gridCols})</span><input type="range" min={2} max={12} value={config.background.gridCols} onChange={(e) => upd((c) => { c.background.gridCols = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Rows ({config.background.gridRows})</span><input type="range" min={2} max={12} value={config.background.gridRows} onChange={(e) => upd((c) => { c.background.gridRows = Number(e.target.value); return c; })} /></div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection title={`Timing & Exit (${segDur.toFixed(2)}s${eff.isAdapted ? " auto-fit" : ""})`} defaultOpen={false}>
          <div className="field-row">
            <div className="field"><span>Hold ({config.timing.holdDur.toFixed(2)}s)</span><input type="range" min={0.2} max={8.0} step={0.05} value={config.timing.holdDur} onChange={(e) => upd((c) => { c.timing.holdDur = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Easing</span><select value={config.timing.easing === "easeInOutCubic" ? "easeInOut" : config.timing.easing} onChange={(e) => upd((c) => { c.timing.easing = e.target.value as MonoKitConfig["timing"]["easing"]; return c; }, true)}><option value="easeOutCubic">Ease-Out Cubic</option><option value="easeInOut">Ease-In-Out</option><option value="easeOutExpo">Ease-Out Expo</option><option value="spring">Spring</option></select></div>
          </div>
          <label className="chk"><input type="checkbox" checked={config.timing.exit.on} onChange={(e) => upd((c) => { c.timing.exit.on = e.target.checked; return c; }, true)} /> Exit Animation</label>
          {config.timing.exit.on && (
            <>
              <div className="field-row">
                <div className="field"><span>Exit Mode</span>
                  <select value={config.timing.exit.mode === "fadeOut" ? "fade" : config.timing.exit.mode} onChange={(e) => upd((c) => { c.timing.exit.mode = e.target.value as MonoKitConfig["timing"]["exit"]["mode"]; return c; }, true)}>
                    <option value="fade">Fade Off</option>
                    <option value="blurOut">Blur Out</option>
                    <option value="glitchFade">Glitch Fade</option>
                    <option value="rotateFade">Rotate + Fade</option>
                    <option value="slideDown">Slide Down</option>
                    <option value="slideLeft">Slide Left</option>
                    <option value="zoomInFade">Zoom In + Fade</option>
                  </select>
                </div>
                <div className="field"><span>Exit Dur ({config.timing.exit.dur.toFixed(2)}s)</span><input type="range" min={0.1} max={2.0} step={0.05} value={config.timing.exit.dur} onChange={(e) => upd((c) => { c.timing.exit.dur = Number(e.target.value); return c; })} /></div>
              </div>
              <div className="field-row">
                <div className="field"><span>Exit Blur ({config.timing.exit.blur}px)</span><input type="range" min={0} max={36} value={config.timing.exit.blur} onChange={(e) => upd((c) => { c.timing.exit.blur = Number(e.target.value); return c; })} /></div>
                {config.timing.exit.mode === "rotateFade" && (
                  <div className="field"><span>Angle ({config.timing.exit.rotateDeg}°)</span><input type="range" min={-180} max={180} step={5} value={config.timing.exit.rotateDeg} onChange={(e) => upd((c) => { c.timing.exit.rotateDeg = Number(e.target.value); return c; })} /></div>
                )}
              </div>
            </>
          )}
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.timing.loop} onChange={(e) => upd((c) => { c.timing.loop = e.target.checked; return c; }, true)} /> Loop</label>
            <button style={{ padding: "2px 6px", fontSize: 10, justifyContent: "center" }} onClick={() => setSegmentDuration(segId, tl.total, true)}>Sync {tl.total.toFixed(2)}s</button>
          </div>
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
              a.download = `${(config.badge || "mono").toLowerCase()}_${config.aspectKey.replace(":", "x")}.json`;
              a.click();
            }}><Download size={12} /> Save JSON</button>
            <button onClick={() => jsonRef.current?.click()}><Upload size={12} /> Load JSON</button>
          </div>
        </CollapsibleSection>
      </div>
    </aside>
  );
};
