import React, { useState } from "react";
import { ArrowDown, ArrowUp, BookmarkPlus, Camera, Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import { CAMERA_PRESETS, createDefaultCamera } from "../engine/camera";
import { TRANSITION_OPTIONS } from "../engine/effects";
import { MASK_SHAPES } from "../engine/masks";
import { EFFECT_STACK_CATALOG, FILTER_STACK_CATALOG, STARTER_SAVED_PRESETS, TEXT_ANIMATION_PRESETS } from "../engine/presets";
import { useProjectStore } from "../store/projectStore";
import type { Layer, MaskShape, Segment, TransitionType } from "../types/scene";

interface Props {
  activeSeg: Segment;
  selected: Layer | null;
  forcedTab?: "filters" | "effects" | "transitions" | "masks" | "camera" | "essentials";
}

const BLEND_MODES = [
  "normal", "multiply", "screen", "overlay", "darken", "lighten",
  "color-dodge", "color-burn", "hard-light", "soft-light", "difference", "exclusion",
];

export const LayerTabsPanel: React.FC<Props> = ({ activeSeg, selected, forcedTab }) => {
  const [innerTab, setTab] = useState<"filters" | "effects" | "transitions" | "masks" | "camera" | "essentials">("filters");
  const [transRole, setTransRole] = useState<"in" | "out">("in");
  const tab = forcedTab || innerTab;
  const [presetName, setPresetName] = useState("");
  const {
    project, selectedMaskId, selectMask, updateLayer,
    addLayerEffect, updateLayerEffect, removeLayerEffect, reorderLayerEffect,
    addSceneEffect, updateSceneEffect, removeSceneEffect, reorderSceneEffect,
    setSegmentTransition,
    addLayerMask, updateLayerMask, removeLayerMask,
    addSceneMask, updateSceneMask, removeSceneMask,
    updateSegmentCamera, applyCameraPreset, toggleCameraView,
    savePreset, deletePreset, applyPresetToLayer,
  } = useProjectStore();

  const stackTarget = selected ? (selected.effects || []) : (activeSeg.effects || []);
  const presets = project.presets || STARTER_SAVED_PRESETS;
  const cam = activeSeg.camera || createDefaultCamera();
  const parentChoices = activeSeg.layers.filter((l) => !selected || l.id !== selected.id);

  const addEntry = (entry: { type: string; label: string; category: "filter" | "effect" | "transition"; defaultIntensity: number; defaultDuration: number }) => {
    const payload = {
      type: entry.type,
      label: entry.label,
      category: entry.category,
      enabled: true,
      intensity: entry.defaultIntensity,
      duration: entry.defaultDuration,
    };
    if (selected) addLayerEffect(activeSeg.id, selected.id, payload);
    else addSceneEffect(activeSeg.id, payload);
  };

  return (
    <div className="section" style={{ borderColor: "rgba(56,189,248,0.35)" }}>
      <div className="section-title">
        <span>{forcedTab ? `${forcedTab.charAt(0).toUpperCase() + forcedTab.slice(1)}` : "Studio FX"} · {selected ? selected.name : "Scene"}</span>
      </div>
      {!forcedTab && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 3 }}>
          {(["filters", "effects", "transitions", "masks", "camera", "essentials"] as const).map((k) => (
            <button
              key={k}
              className={tab === k ? "active" : ""}
              style={{ padding: "3px 4px", fontSize: 10, textTransform: "capitalize" }}
              onClick={() => setTab(k)}
            >
              {k}
            </button>
          ))}
        </div>
      )}

      {/* ── FILTERS TAB ── */}
      {tab === "filters" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 4 }}>
            {FILTER_STACK_CATALOG.map((f) => (
              <button
                key={f.type}
                onClick={() => addEntry(f)}
                style={{ display: "flex", alignItems: "center", gap: 6, padding: 4, textAlign: "left", fontSize: 10 }}
              >
                <div
                  style={{
                    width: 24, height: 18, borderRadius: 3, flexShrink: 0,
                    background: "linear-gradient(135deg, #f97316, #3b82f6 55%, #111827)",
                    filter: f.previewCss,
                    border: "1px solid rgba(255,255,255,0.2)",
                  }}
                />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.label}</span>
              </button>
            ))}
          </div>
          {renderActiveStack(stackTarget.filter((x) => x.category === "filter"))}
        </div>
      )}

      {/* ── EFFECTS TAB ── */}
      {tab === "effects" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 4 }}>
            {EFFECT_STACK_CATALOG.map((fx) => (
              <button
                key={fx.type}
                onClick={() => addEntry(fx)}
                style={{ display: "flex", alignItems: "center", gap: 6, padding: 4, textAlign: "left", fontSize: 10 }}
              >
                {fx.type === "datamosh" ? (
                  <svg width="24" height="18" viewBox="0 0 24 18" style={{ borderRadius: 3, flexShrink: 0, border: "1px solid rgba(255,255,255,0.2)", background: "#14213d" }}>
                    <rect x="4" y="3" width="6" height="12" fill="#e63946" />
                    <rect x="10" y="3" width="8" height="3" fill="#e63946" />
                    <rect x="10" y="6" width="12" height="3" fill="#d62828" />
                    <rect x="10" y="9" width="6" height="3" fill="#4cc9f0" />
                    <rect x="18" y="9" width="3" height="3" fill="#e63946" />
                    <rect x="10" y="12" width="10" height="3" fill="#e63946" />
                  </svg>
                ) : fx.type === "cvTracker" ? (
                  <svg width="24" height="18" viewBox="0 0 24 18" style={{ borderRadius: 3, flexShrink: 0, border: "1px solid rgba(255,255,255,0.2)", background: "#050608" }}>
                    <rect x="4" y="3" width="10" height="10" fill="none" stroke="#fff" strokeWidth="0.7" />
                    <rect x="6" y="5" width="9" height="8" fill="none" stroke="#fff" strokeWidth="0.6" />
                    <line x1="0" y1="9" x2="24" y2="9" stroke="rgba(255,255,255,0.35)" strokeWidth="0.5" />
                    <line x1="14" y1="8" x2="21" y2="14" stroke="rgba(255,255,255,0.65)" strokeWidth="0.6" />
                    <rect x="17" y="2" width="4" height="4" fill="#ef3b2d" fillOpacity="0.4" stroke="#ef3b2d" strokeWidth="0.7" />
                    <rect x="19" y="12" width="2" height="2" fill="#fff" />
                  </svg>
                ) : fx.type === "flashBurn" ? (
                  <svg width="24" height="18" viewBox="0 0 24 18" style={{ borderRadius: 3, flexShrink: 0, border: "1px solid rgba(255,255,255,0.2)", background: "#182026" }}>
                    <defs>
                      <radialGradient id="fbBloom" cx="50%" cy="54%" r="48%">
                        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.9" />
                        <stop offset="55%" stopColor="#d9f4ff" stopOpacity="0.32" />
                        <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
                      </radialGradient>
                    </defs>
                    <rect x="0" y="0" width="24" height="18" fill="#182026" />
                    <ellipse cx="12" cy="10" rx="9" ry="7" fill="url(#fbBloom)" />
                    <ellipse cx="12" cy="16" rx="7" ry="2.2" fill="#ffffff" fillOpacity="0.42" />
                    <ellipse cx="12" cy="5.5" rx="2.3" ry="2.4" fill="#ffffff" />
                    <path d="M8 16 C8.2 10.5 9.2 8.2 12 8.2 C14.8 8.2 15.8 10.5 16 16 Z" fill="#ffffff" />
                  </svg>
                ) : fx.type === "thermalReceipt" ? (
                  <svg width="24" height="18" viewBox="0 0 24 18" style={{ borderRadius: 3, flexShrink: 0, border: "1px solid rgba(255,255,255,0.2)", background: "#ececeb" }}>
                    <rect x="2" y="0" width="20" height="18" fill="#ececeb" />
                    <line x1="5" y1="2.5" x2="19" y2="2.5" stroke="#2a2a2a" strokeWidth="1" />
                    <circle cx="8" cy="6" r="0.8" fill="#242424" />
                    <circle cx="11" cy="6" r="0.8" fill="#242424" />
                    <circle cx="14" cy="6" r="0.8" fill="#242424" />
                    <circle cx="9.5" cy="8.5" r="0.8" fill="#242424" />
                    <circle cx="12.5" cy="8.5" r="0.8" fill="#242424" />
                    <circle cx="15.5" cy="8.5" r="0.8" fill="#242424" />
                    <circle cx="11" cy="11" r="0.8" fill="#242424" />
                    <circle cx="14" cy="11" r="0.8" fill="#242424" />
                    <line x1="5" y1="13.5" x2="19" y2="13.5" stroke="#333" strokeWidth="0.7" strokeDasharray="1.5 1" />
                    <rect x="6" y="15" width="1" height="2" fill="#222" />
                    <rect x="8" y="15" width="2" height="2" fill="#222" />
                    <rect x="11.5" y="15" width="1" height="2" fill="#222" />
                    <rect x="14" y="15" width="2" height="2" fill="#222" />
                    <rect x="17" y="15" width="1" height="2" fill="#222" />
                  </svg>
                ) : fx.type === "cyanCrt" ? (
                  <svg width="24" height="18" viewBox="0 0 24 18" style={{ borderRadius: 3, flexShrink: 0, border: "1px solid rgba(0,224,255,0.35)", background: "#000000" }}>
                    <rect x="0" y="0" width="24" height="18" fill="#000000" />
                    <path d="M1 4 Q12 2.5 23 4" fill="none" stroke="#0066ff" strokeWidth="0.9" />
                    <path d="M1 7.5 C7 7.5 9 4.5 12 4.5 C15 4.5 17 7.5 23 7.5" fill="none" stroke="#00e0ff" strokeWidth="1" />
                    <path d="M1 10.5 C7 10.5 9 6.5 12 6.5 C15 6.5 17 10.5 23 10.5" fill="none" stroke="#b8fbff" strokeWidth="1.1" />
                    <path d="M1 13.5 C7 13.5 9 11 12 11 C15 11 17 13.5 23 13.5" fill="none" stroke="#00b4ff" strokeWidth="0.9" />
                    <path d="M2 16 Q12 15 22 16" fill="none" stroke="#0048ff" strokeWidth="0.8" />
                  </svg>
                ) : fx.type === "oneBitDither" ? (
                  <svg width="24" height="18" viewBox="0 0 24 18" style={{ borderRadius: 3, flexShrink: 0, border: "1px solid rgba(255,255,255,0.28)", background: "#000000", shapeRendering: "crispEdges" }}>
                    <rect x="0" y="0" width="8" height="18" fill="#000000" />
                    <rect x="16" y="0" width="8" height="18" fill="#ffffff" />
                    <rect x="8" y="0" width="2" height="2" fill="#ffffff" />
                    <rect x="12" y="0" width="2" height="2" fill="#ffffff" />
                    <rect x="10" y="2" width="2" height="2" fill="#ffffff" />
                    <rect x="14" y="2" width="2" height="2" fill="#ffffff" />
                    <rect x="8" y="4" width="2" height="2" fill="#ffffff" />
                    <rect x="12" y="4" width="2" height="2" fill="#ffffff" />
                    <rect x="10" y="6" width="2" height="2" fill="#ffffff" />
                    <rect x="14" y="6" width="2" height="2" fill="#ffffff" />
                    <rect x="8" y="8" width="2" height="2" fill="#ffffff" />
                    <rect x="12" y="8" width="2" height="2" fill="#ffffff" />
                    <rect x="10" y="10" width="2" height="2" fill="#ffffff" />
                    <rect x="14" y="10" width="2" height="2" fill="#ffffff" />
                    <rect x="8" y="12" width="2" height="2" fill="#ffffff" />
                    <rect x="12" y="12" width="2" height="2" fill="#ffffff" />
                    <rect x="10" y="14" width="2" height="2" fill="#ffffff" />
                    <rect x="14" y="14" width="2" height="2" fill="#ffffff" />
                    <rect x="8" y="16" width="2" height="2" fill="#ffffff" />
                    <rect x="12" y="16" width="2" height="2" fill="#ffffff" />
                  </svg>
                ) : fx.type === "magentaPhosphor" ? (
                  <svg width="24" height="18" viewBox="0 0 24 18" style={{ borderRadius: 3, flexShrink: 0, border: "1px solid rgba(255,28,170,0.45)", background: "#000000" }}>
                    <defs>
                      <radialGradient id="magBloom" cx="50%" cy="50%" r="45%">
                        <stop offset="0%" stopColor="#ffe4f5" stopOpacity="0.95" />
                        <stop offset="45%" stopColor="#ff1ca8" stopOpacity="0.65" />
                        <stop offset="100%" stopColor="#ff1ca8" stopOpacity="0" />
                      </radialGradient>
                    </defs>
                    <rect x="0" y="0" width="24" height="18" fill="#000000" />
                    <circle cx="12" cy="9" r="7" fill="url(#magBloom)" />
                    <circle cx="5" cy="5" r="0.9" fill="#991068" />
                    <circle cx="8.5" cy="5" r="1" fill="#ff1ca8" />
                    <circle cx="12" cy="5" r="1.1" fill="#ff8ad1" />
                    <circle cx="15.5" cy="5" r="1" fill="#ff1ca8" />
                    <circle cx="19" cy="5" r="0.8" fill="#700b4d" />
                    <circle cx="5" cy="9" r="1" fill="#c71585" />
                    <circle cx="8.5" cy="9" r="1.1" fill="#ff66c4" />
                    <circle cx="12" cy="9" r="1.2" fill="#fff0f9" />
                    <circle cx="15.5" cy="9" r="1.1" fill="#ff66c4" />
                    <circle cx="19" cy="9" r="1" fill="#c71585" />
                    <circle cx="8.5" cy="13" r="1" fill="#ff1ca8" />
                    <circle cx="12" cy="13" r="1.1" fill="#ff8ad1" />
                    <circle cx="15.5" cy="13" r="1" fill="#ff1ca8" />
                  </svg>
                ) : (
                  <div
                    style={{
                      width: 24, height: 18, borderRadius: 3, flexShrink: 0,
                      background: "linear-gradient(135deg, #ffe100, #ec4899 55%, #0ea5e9)",
                      filter: fx.previewCss,
                      border: "1px solid rgba(255,255,255,0.2)",
                    }}
                  />
                )}
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{fx.label}</span>
              </button>
            ))}
          </div>
          {renderActiveStack(stackTarget.filter((x) => x.category === "effect"))}
        </div>
      )}

      {/* ── TRANSITIONS TAB ── */}
      {tab === "transitions" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <span className="hint" style={{ fontSize: 10 }}>
              {selected ? `Layer "${selected.name}"` : "Active Scene"}:
            </span>
            <div style={{ display: "flex", gap: 3 }}>
              <button className={transRole === "in" ? "active" : ""} style={{ padding: "2px 8px", fontSize: 10 }} onClick={() => setTransRole("in")}>In</button>
              <button className={transRole === "out" ? "active" : ""} style={{ padding: "2px 8px", fontSize: 10 }} onClick={() => setTransRole("out")}>Out</button>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 4, maxHeight: 190, overflowY: "auto" }}>
            {TRANSITION_OPTIONS.map((tr) => {
              const cur = selected
                ? (transRole === "in" ? selected.transitionIn?.type : selected.transitionOut?.type)
                : (transRole === "in" ? activeSeg.transitionIn?.type : activeSeg.transitionOut?.type);
              return (
                <button
                  key={tr.value}
                  className={cur === tr.value ? "active" : ""}
                  style={{ padding: "4px 6px", fontSize: 10, justifyContent: "space-between" }}
                  onClick={() => {
                    const curDur = (selected
                      ? (transRole === "in" ? selected.transitionIn?.duration : selected.transitionOut?.duration)
                      : (transRole === "in" ? activeSeg.transitionIn?.duration : activeSeg.transitionOut?.duration)) ?? 0.45;
                    const cfg = { type: tr.value as TransitionType, duration: curDur, easing: "easeInOut" };
                    if (selected) {
                      updateLayer(activeSeg.id, selected.id, (l) => (transRole === "in" ? { ...l, transitionIn: cfg } : { ...l, transitionOut: cfg }));
                    } else {
                      setSegmentTransition(activeSeg.id, transRole, cfg);
                    }
                  }}
                >
                  <span>{tr.label}</span>
                  <span className="hint">{tr.short}</span>
                </button>
              );
            })}
          </div>
          <div className="field">
            <span>{transRole === "in" ? "In" : "Out"} Duration ({((selected
              ? (transRole === "in" ? selected.transitionIn?.duration : selected.transitionOut?.duration)
              : (transRole === "in" ? activeSeg.transitionIn?.duration : activeSeg.transitionOut?.duration)) ?? 0.45).toFixed(2)}s)</span>
            <input
              type="range"
              min={0.1}
              max={3}
              step={0.05}
              value={(selected
                ? (transRole === "in" ? selected.transitionIn?.duration : selected.transitionOut?.duration)
                : (transRole === "in" ? activeSeg.transitionIn?.duration : activeSeg.transitionOut?.duration)) ?? 0.45}
              onChange={(e) => {
                const d = Number(e.target.value);
                if (selected) {
                  updateLayer(activeSeg.id, selected.id, (l) => {
                    const prev = transRole === "in" ? l.transitionIn : l.transitionOut;
                    const next = { type: prev?.type || "fade", duration: d, easing: "easeInOut" };
                    return transRole === "in" ? { ...l, transitionIn: next } : { ...l, transitionOut: next };
                  });
                } else {
                  const prev = transRole === "in" ? activeSeg.transitionIn : activeSeg.transitionOut;
                  setSegmentTransition(activeSeg.id, transRole, { type: prev?.type || "fade", duration: d, easing: "easeInOut" });
                }
              }}
            />
          </div>
        </div>
      )}

      {/* ── MASKS TAB (works on ANY layer, group, OR full standard/premium scene!) ── */}
      {tab === "masks" && (() => {
        const maskList = selected ? (selected.masks || []) : (activeSeg.masks || []);
        const addM = (shape: MaskShape) => (selected ? addLayerMask(activeSeg.id, selected.id, shape) : addSceneMask(activeSeg.id, shape));
        const updM = (maskId: string, patch: any, push = false) =>
          selected ? updateLayerMask(activeSeg.id, selected.id, maskId, patch, push) : updateSceneMask(activeSeg.id, maskId, patch, push);
        const delM = (maskId: string) => (selected ? removeLayerMask(activeSeg.id, selected.id, maskId) : removeSceneMask(activeSeg.id, maskId));
        return (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div className="hint" style={{ fontSize: 10 }}>
              Target: <strong>{selected ? `Layer "${selected.name}"` : "Full Scene / Template"}</strong>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
              {MASK_SHAPES.map((ms) => (
                <button
                  key={ms.id}
                  style={{ padding: "2px 6px", fontSize: 9.5 }}
                  onClick={() => addM(ms.id as MaskShape)}
                >
                  + {ms.label}
                </button>
              ))}
            </div>
            {maskList.map((m) => (
              <div
                key={m.id}
                onClick={() => selectMask(m.id)}
                style={{
                  border: `1px solid ${selectedMaskId === m.id ? "#ffe100" : "var(--border)"}`,
                  borderRadius: 6, padding: 6, display: "flex", flexDirection: "column", gap: 4,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 10.5 }}>
                  <strong>{m.name}</strong>
                  <button className="icon-btn danger" onClick={(e) => { e.stopPropagation(); delM(m.id); }}>
                    <Trash2 size={10} />
                  </button>
                </div>
                <div className="field-row">
                  <select value={m.mode} onChange={(e) => updM(m.id, { mode: e.target.value as "inner" | "outer" }, true)}>
                    <option value="inner">Inner (show inside)</option>
                    <option value="outer">Outer (cut out)</option>
                  </select>
                  <select value={m.combine} onChange={(e) => updM(m.id, { combine: e.target.value as "add" | "subtract" | "intersect" }, true)}>
                    <option value="add">Add</option>
                    <option value="subtract">Subtract</option>
                    <option value="intersect">Intersect</option>
                  </select>
                </div>
                <div className="field-row">
                  <div className="field"><span>W ({m.w.toFixed(2)})</span><input type="range" min={0.05} max={1.5} step={0.01} value={m.w} onChange={(e) => updM(m.id, { w: Number(e.target.value) })} /></div>
                  <div className="field"><span>H ({m.h.toFixed(2)})</span><input type="range" min={0.05} max={1.5} step={0.01} value={m.h} onChange={(e) => updM(m.id, { h: Number(e.target.value) })} /></div>
                </div>
                <div className="field-row">
                  <div className="field"><span>X ({m.x.toFixed(2)})</span><input type="range" min={0} max={1} step={0.01} value={m.x} onChange={(e) => updM(m.id, { x: Number(e.target.value) })} /></div>
                  <div className="field"><span>Y ({m.y.toFixed(2)})</span><input type="range" min={0} max={1} step={0.01} value={m.y} onChange={(e) => updM(m.id, { y: Number(e.target.value) })} /></div>
                </div>
                <div className="field-row">
                  <div className="field"><span>Rot ({m.rotation}°)</span><input type="range" min={-180} max={180} step={1} value={m.rotation} onChange={(e) => updM(m.id, { rotation: Number(e.target.value) })} /></div>
                  <div className="field"><span>Feather ({m.feather})</span><input type="range" min={0} max={60} step={1} value={m.feather} onChange={(e) => updM(m.id, { feather: Number(e.target.value) })} /></div>
                </div>
                <div className="field-row">
                  <div className="field"><span>Radius ({m.cornerRadius})</span><input type="range" min={0} max={60} step={1} value={m.cornerRadius} onChange={(e) => updM(m.id, { cornerRadius: Number(e.target.value) })} /></div>
                  <div className="field"><span>Expand ({m.expansion})</span><input type="range" min={-30} max={40} step={1} value={m.expansion} onChange={(e) => updM(m.id, { expansion: Number(e.target.value) })} /></div>
                </div>
                <div className="field"><span>Opacity ({Math.round(m.opacity * 100)}%)</span><input type="range" min={0} max={1} step={0.02} value={m.opacity} onChange={(e) => updM(m.id, { opacity: Number(e.target.value) })} /></div>
              </div>
            ))}
          </div>
        );
      })()}

      {/* ── CAMERA TAB ── */}
      {tab === "camera" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div className="field-row">
            <label className="chk">
              <input
                type="checkbox"
                checked={Boolean(activeSeg.camera?.enabled)}
                onChange={(e) => updateSegmentCamera(activeSeg.id, { enabled: e.target.checked })}
              />
              <Camera size={12} /> Enable Camera
            </label>
            <button style={{ fontSize: 10, padding: "3px 7px" }} onClick={toggleCameraView}>
              {project.cameraView ? "Switch to Edit View" : "Switch to Camera View"}
            </button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 3 }}>
            {CAMERA_PRESETS.map((cp) => (
              <button
                key={cp.id}
                className={cam.preset === cp.id && cam.enabled ? "active" : ""}
                title={cp.desc}
                style={{ padding: "3px 4px", fontSize: 9.5 }}
                onClick={() => applyCameraPreset(activeSeg.id, cp.id)}
              >
                {cp.label}
              </button>
            ))}
          </div>
          <div className="field-row">
            <div className="field"><span>Zoom ({cam.zoom.toFixed(2)}×)</span><input type="range" min={0.4} max={2.5} step={0.02} value={cam.zoom} onChange={(e) => updateSegmentCamera(activeSeg.id, { zoom: Number(e.target.value), enabled: true }, false)} /></div>
            <div className="field"><span>Rotate ({cam.rotation.toFixed(1)}°)</span><input type="range" min={-30} max={30} step={0.5} value={cam.rotation} onChange={(e) => updateSegmentCamera(activeSeg.id, { rotation: Number(e.target.value), enabled: true }, false)} /></div>
          </div>
          <div className="field-row">
            <div className="field"><span>Tilt ({cam.tilt.toFixed(1)}°)</span><input type="range" min={-25} max={25} step={0.5} value={cam.tilt} onChange={(e) => updateSegmentCamera(activeSeg.id, { tilt: Number(e.target.value), enabled: true }, false)} /></div>
            <div className="field"><span>Focus Blur ({cam.focusBlur.toFixed(1)})</span><input type="range" min={0} max={6} step={0.2} value={cam.focusBlur} onChange={(e) => updateSegmentCamera(activeSeg.id, { focusBlur: Number(e.target.value), enabled: true }, false)} /></div>
          </div>
          <div className="field"><span>Focus Depth ({cam.focusDepth.toFixed(2)})</span><input type="range" min={-2} max={2} step={0.05} value={cam.focusDepth} onChange={(e) => updateSegmentCamera(activeSeg.id, { focusDepth: Number(e.target.value), enabled: true }, false)} /></div>
        </div>
      )}

      {/* ── ESSENTIALS & PRESETS TAB ── */}
      {tab === "essentials" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {selected && (
            <>
              <div className="field-row">
                <div className="field">
                  <span>Blend Mode</span>
                  <select value={selected.blendMode || "normal"} onChange={(e) => updateLayer(activeSeg.id, selected.id, (l) => ({ ...l, blendMode: e.target.value }))}>
                    {BLEND_MODES.map((bm) => <option key={bm} value={bm}>{bm}</option>)}
                  </select>
                </div>
                <div className="field">
                  <span>Motion Blur</span>
                  <input type="range" min={0} max={100} step={2} value={selected.motionBlur || 0} onChange={(e) => updateLayer(activeSeg.id, selected.id, (l) => ({ ...l, motionBlur: Number(e.target.value) }), false)} />
                </div>
              </div>
              <div className="field-row">
                <div className="field">
                  <span>2.5D Depth ({(selected.depth || 0).toFixed(2)})</span>
                  <input type="range" min={-2} max={2} step={0.05} value={selected.depth || 0} onChange={(e) => updateLayer(activeSeg.id, selected.id, (l) => ({ ...l, depth: Number(e.target.value) }), false)} />
                </div>
                <div className="field">
                  <span>Parent Layer</span>
                  <select value={selected.parentId || ""} onChange={(e) => updateLayer(activeSeg.id, selected.id, (l) => ({ ...l, parentId: e.target.value || null }))}>
                    <option value="">None</option>
                    {parentChoices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
              </div>
              <label className="chk" style={{ fontSize: 11 }}>
                <input type="checkbox" checked={Boolean(selected.lockToScreen)} onChange={(e) => updateLayer(activeSeg.id, selected.id, (l) => ({ ...l, lockToScreen: e.target.checked }))} />
                Lock to screen (ignore camera pan/zoom)
              </label>

              {selected.type === "image" && (
                <div className="field">
                  <span>Image Slot Label</span>
                  <select value={selected.slotRole || "m_img"} onChange={(e) => updateLayer(activeSeg.id, selected.id, (l) => ({ ...l, slotRole: e.target.value as "m_img" | "b_img" | "s_img" }))}>
                    <option value="m_img">m_img (Main image)</option>
                    <option value="b_img">b_img (Background image)</option>
                    <option value="s_img">s_img (Sub image)</option>
                  </select>
                </div>
              )}

              {(selected.type === "image" || selected.type === "video") && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, borderTop: "1px solid var(--border)", paddingTop: 5 }}>
                  <label className="chk" style={{ fontSize: 10.5 }}>
                    <input
                      type="checkbox"
                      checked={Boolean(selected.chromaKey?.enabled)}
                      onChange={(e) => updateLayer(activeSeg.id, selected.id, (l) => ({
                        ...l,
                        chromaKey: { ...(l.chromaKey || { color: "#00ff00", threshold: 0.35, softness: 0.15 }), enabled: e.target.checked },
                      }))}
                    />
                    Chroma Key (green/blue screen)
                  </label>
                  {selected.chromaKey?.enabled && (
                    <div className="field-row">
                      <div className="field"><span>Key</span><input type="color" value={selected.chromaKey.color} onChange={(e) => updateLayer(activeSeg.id, selected.id, (l) => ({ ...l, chromaKey: { ...l.chromaKey!, color: e.target.value } }))} /></div>
                      <div className="field"><span>Tol ({Math.round(selected.chromaKey.threshold * 100)}%)</span><input type="range" min={0.05} max={0.8} step={0.02} value={selected.chromaKey.threshold} onChange={(e) => updateLayer(activeSeg.id, selected.id, (l) => ({ ...l, chromaKey: { ...l.chromaKey!, threshold: Number(e.target.value) } }), false)} /></div>
                    </div>
                  )}
                </div>
              )}

              {selected.type === "text" && (
                <div className="field">
                  <span>Text Animation Preset</span>
                  <select
                    value={selected.textAnimPreset || "none"}
                    onChange={(e) => {
                      const pid = e.target.value;
                      updateLayer(activeSeg.id, selected.id, (l) => {
                        const nk = { ...l.keyframes };
                        if (pid === "pop") {
                          nk.scaleX = [{ t: 0, value: 0.4, easing: "back" }, { t: 0.35, value: 1, easing: "easeOut" }];
                          nk.scaleY = [{ t: 0, value: 0.4, easing: "back" }, { t: 0.35, value: 1, easing: "easeOut" }];
                        } else if (pid === "bounce") {
                          nk.y = [{ t: 0, value: l.transform.y - 0.14, easing: "bounce" }, { t: 0.45, value: l.transform.y, easing: "easeOut" }];
                        } else if (pid === "slideUp") {
                          nk.y = [{ t: 0, value: l.transform.y + 0.1, easing: "easeOut" }, { t: 0.35, value: l.transform.y, easing: "easeOut" }];
                          nk.opacity = [{ t: 0, value: 0, easing: "easeOut" }, { t: 0.28, value: 1, easing: "linear" }];
                        } else if (pid === "blurIn") {
                          nk.blur = [{ t: 0, value: 18, easing: "easeOut" }, { t: 0.35, value: 0, easing: "easeOut" }];
                          nk.opacity = [{ t: 0, value: 0, easing: "easeOut" }, { t: 0.3, value: 1, easing: "linear" }];
                        } else if (pid === "slam") {
                          nk.scaleX = [{ t: 0, value: 2.2, easing: "easeIn" }, { t: 0.22, value: 1, easing: "back" }];
                          nk.scaleY = [{ t: 0, value: 2.2, easing: "easeIn" }, { t: 0.22, value: 1, easing: "back" }];
                        }
                        return { ...l, textAnimPreset: pid, keyframes: nk };
                      });
                    }}
                  >
                    {TEXT_ANIMATION_PRESETS.map((tp) => <option key={tp.id} value={tp.id}>{tp.label}</option>)}
                  </select>
                </div>
              )}

              {/* Speed / Freeze / Reverse */}
              <div className="field-row">
                <div className="field">
                  <span>Speed ({(selected.speed?.rate ?? 1).toFixed(2)}×)</span>
                  <input type="range" min={0.25} max={3} step={0.05} value={selected.speed?.rate ?? 1} onChange={(e) => updateLayer(activeSeg.id, selected.id, (l) => ({ ...l, speed: { ...(l.speed || { rate: 1 }), rate: Number(e.target.value) } }), false)} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 2, justifyContent: "flex-end" }}>
                  <label className="chk" style={{ fontSize: 10 }}><input type="checkbox" checked={Boolean(selected.speed?.reverse)} onChange={(e) => updateLayer(activeSeg.id, selected.id, (l) => ({ ...l, speed: { ...(l.speed || { rate: 1 }), reverse: e.target.checked } }))} /> Reverse</label>
                  <label className="chk" style={{ fontSize: 10 }}><input type="checkbox" checked={Boolean(selected.speed?.freezeFrame)} onChange={(e) => updateLayer(activeSeg.id, selected.id, (l) => ({ ...l, speed: { ...(l.speed || { rate: 1 }), freezeFrame: e.target.checked, freezeAt: 0.5 } }))} /> Freeze</label>
                </div>
              </div>

              {/* Save / Apply Reusable Presets */}
              <div style={{ borderTop: "1px solid var(--border)", paddingTop: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", gap: 4 }}>
                  <input type="text" placeholder="Save preset name..." value={presetName} onChange={(e) => setPresetName(e.target.value)} />
                  <button
                    style={{ padding: "3px 7px", fontSize: 10 }}
                    disabled={!presetName.trim()}
                    onClick={() => {
                      savePreset(presetName.trim(), "animation", selected.keyframes);
                      setPresetName("");
                    }}
                    title="Save layer keyframes as reusable preset"
                  >
                    <BookmarkPlus size={11} />
                  </button>
                </div>
                <div style={{ display: "flex", gap: 3 }}>
                  <button style={{ flex: 1, fontSize: 9.5, padding: "2px 4px" }} disabled={!(selected.effects || []).length} onClick={() => savePreset(`${selected.name} FX`, "effects", selected.effects)}>
                    <Plus size={9} /> Save FX Stack
                  </button>
                  <button style={{ flex: 1, fontSize: 9.5, padding: "2px 4px" }} disabled={!(selected.masks || []).length} onClick={() => savePreset(`${selected.name} Mask`, "mask", selected.masks)}>
                    <Plus size={9} /> Save Masks
                  </button>
                </div>
              </div>
            </>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <span className="hint" style={{ fontSize: 10 }}>Saved Presets ({presets.length})</span>
            {presets.map((pr) => (
              <div key={pr.id} className="asset-row" style={{ padding: "4px 6px", fontSize: 10 }}>
                <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{pr.name} <span className="hint">({pr.kind})</span></span>
                {selected && <button style={{ padding: "2px 6px", fontSize: 9.5 }} onClick={() => applyPresetToLayer(activeSeg.id, selected.id, pr)}>Apply</button>}
                <button className="icon-btn danger" onClick={() => deletePreset(pr.id)}><Trash2 size={9} /></button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  function renderActiveStack(items: typeof stackTarget) {
    if (!items.length) return <div className="hint" style={{ fontSize: 10 }}>Click any thumbnail above to add to stack.</div>;
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {items.map((fx) => (
          <div key={fx.id} style={{ border: "1px solid var(--border)", borderRadius: 5, padding: 5, display: "flex", flexDirection: "column", gap: 3 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 10 }}>
              <button
                className="icon-btn"
                onClick={() => (selected ? updateLayerEffect(activeSeg.id, selected.id, fx.id, { enabled: !fx.enabled }) : updateSceneEffect(activeSeg.id, fx.id, { enabled: !fx.enabled }))}
              >
                {fx.enabled ? <Eye size={10} /> : <EyeOff size={10} />}
              </button>
              <span style={{ flex: 1, fontWeight: 600 }}>{fx.label}</span>
              <button className="icon-btn" onClick={() => (selected ? reorderLayerEffect(activeSeg.id, selected.id, fx.id, -1) : reorderSceneEffect(activeSeg.id, fx.id, -1))}><ArrowUp size={9} /></button>
              <button className="icon-btn" onClick={() => (selected ? reorderLayerEffect(activeSeg.id, selected.id, fx.id, 1) : reorderSceneEffect(activeSeg.id, fx.id, 1))}><ArrowDown size={9} /></button>
              <button
                className="icon-btn danger"
                onClick={() => (selected ? removeLayerEffect(activeSeg.id, selected.id, fx.id) : removeSceneEffect(activeSeg.id, fx.id))}
              >
                <Trash2 size={9} />
              </button>
            </div>
            {fx.type === "datamosh" && (
              <div className="field-row" style={{ gap: 3 }}>
                {(["right", "left", "both"] as const).map((dir) => (
                  <button
                    key={dir}
                    className={((fx.params?.direction as string) || "right") === dir ? "active" : ""}
                    style={{ padding: "2px 4px", fontSize: 9.5, textTransform: "capitalize" }}
                    onClick={() => {
                      const nextParams = { ...(fx.params || {}), direction: dir };
                      if (selected) updateLayerEffect(activeSeg.id, selected.id, fx.id, { params: nextParams });
                      else updateSceneEffect(activeSeg.id, fx.id, { params: nextParams });
                    }}
                  >
                    {dir === "right" ? "→ Right" : dir === "left" ? "← Left" : "↔ Both"}
                  </button>
                ))}
              </div>
            )}
            {fx.type === "cvTracker" && (
              <div className="field-row" style={{ gap: 3 }}>
                {(["red", "orange"] as const).map((acc) => (
                  <button
                    key={acc}
                    className={((fx.params?.accent as string) || "red") === acc ? "active" : ""}
                    style={{ padding: "2px 6px", fontSize: 9.5, textTransform: "capitalize" }}
                    onClick={() => {
                      const nextParams = { ...(fx.params || {}), accent: acc };
                      if (selected) updateLayerEffect(activeSeg.id, selected.id, fx.id, { params: nextParams });
                      else updateSceneEffect(activeSeg.id, fx.id, { params: nextParams });
                    }}
                  >
                    {acc === "red" ? "Red Accent" : "Orange Accent"}
                  </button>
                ))}
              </div>
            )}
            {fx.type === "flashBurn" && (
              <div className="field-row" style={{ gap: 3 }}>
                {(["teal", "green", "magenta"] as const).map((cast) => (
                  <button
                    key={cast}
                    className={((fx.params?.shadowCast as string) || "teal") === cast ? "active" : ""}
                    style={{ padding: "2px 5px", fontSize: 9.5, textTransform: "capitalize" }}
                    onClick={() => {
                      const nextParams = { ...(fx.params || {}), shadowCast: cast };
                      if (selected) updateLayerEffect(activeSeg.id, selected.id, fx.id, { params: nextParams });
                      else updateSceneEffect(activeSeg.id, fx.id, { params: nextParams });
                    }}
                  >
                    {cast}
                  </button>
                ))}
              </div>
            )}
            {fx.type === "thermalReceipt" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <div className="field-row" style={{ gap: 3 }}>
                  {(["auto", "cutout", "block"] as const).map((m) => (
                    <button
                      key={m}
                      className={((fx.params?.subjectMode as string) || "auto") === m ? "active" : ""}
                      style={{ padding: "2px 5px", fontSize: 9.5, textTransform: "capitalize" }}
                      onClick={() => {
                        const nextParams = { ...(fx.params || {}), subjectMode: m };
                        if (selected) updateLayerEffect(activeSeg.id, selected.id, fx.id, { params: nextParams });
                        else updateSceneEffect(activeSeg.id, fx.id, { params: nextParams });
                      }}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <div className="field-row" style={{ gap: 3 }}>
                  {([3, 4, 5] as const).map((p) => (
                    <button
                      key={p}
                      className={(Number(fx.params?.dotPitch) || 4) === p ? "active" : ""}
                      style={{ padding: "2px 5px", fontSize: 9.5 }}
                      onClick={() => {
                        const nextParams = { ...(fx.params || {}), dotPitch: p };
                        if (selected) updateLayerEffect(activeSeg.id, selected.id, fx.id, { params: nextParams });
                        else updateSceneEffect(activeSeg.id, fx.id, { params: nextParams });
                      }}
                    >
                      {p}px dot
                    </button>
                  ))}
                </div>
              </div>
            )}
            {fx.type === "cyanCrt" && (
              <div className="field-row" style={{ gap: 3 }}>
                {([3, 4, 5, 6] as const).map((p) => (
                  <button
                    key={p}
                    className={(Number(fx.params?.linePitch) || 4) === p ? "active" : ""}
                    style={{ padding: "2px 5px", fontSize: 9.5 }}
                    onClick={() => {
                      const nextParams = { ...(fx.params || {}), linePitch: p };
                      if (selected) updateLayerEffect(activeSeg.id, selected.id, fx.id, { params: nextParams });
                      else updateSceneEffect(activeSeg.id, fx.id, { params: nextParams });
                    }}
                  >
                    {p}px
                  </button>
                ))}
              </div>
            )}
            {fx.type === "oneBitDither" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <div className="field-row" style={{ gap: 3 }}>
                  {([
                    { id: "bayer4", label: "Bayer 4×4" },
                    { id: "bayer8", label: "Bayer 8×8" },
                    { id: "diagonal", label: "Diagonal" },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      className={((fx.params?.pattern as string) || "bayer4") === opt.id ? "active" : ""}
                      style={{ padding: "2px 4px", fontSize: 9.5 }}
                      onClick={() => {
                        const nextParams = { ...(fx.params || {}), pattern: opt.id };
                        if (selected) updateLayerEffect(activeSeg.id, selected.id, fx.id, { params: nextParams });
                        else updateSceneEffect(activeSeg.id, fx.id, { params: nextParams });
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <div className="field-row" style={{ gap: 3 }}>
                  {([2, 3, 4] as const).map((c) => (
                    <button
                      key={c}
                      className={(Number(fx.params?.cellSize) || 3) === c ? "active" : ""}
                      style={{ padding: "2px 5px", fontSize: 9.5 }}
                      onClick={() => {
                        const nextParams = { ...(fx.params || {}), cellSize: c };
                        if (selected) updateLayerEffect(activeSeg.id, selected.id, fx.id, { params: nextParams });
                        else updateSceneEffect(activeSeg.id, fx.id, { params: nextParams });
                      }}
                    >
                      {c}px cell
                    </button>
                  ))}
                </div>
              </div>
            )}
            {fx.type === "magentaPhosphor" && (
              <div className="field-row" style={{ gap: 3 }}>
                {([2, 3, 4] as const).map((p) => (
                  <button
                    key={p}
                    className={(Number(fx.params?.dotPitch) || 3) === p ? "active" : ""}
                    style={{ padding: "2px 5px", fontSize: 9.5 }}
                    onClick={() => {
                      const nextParams = { ...(fx.params || {}), dotPitch: p };
                      if (selected) updateLayerEffect(activeSeg.id, selected.id, fx.id, { params: nextParams });
                      else updateSceneEffect(activeSeg.id, fx.id, { params: nextParams });
                    }}
                  >
                    {p}px grid
                  </button>
                ))}
              </div>
            )}
            <div className="field-row">
              <div className="field">
                <span>Intensity ({fx.intensity}%)</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={fx.intensity}
                  onChange={(e) => (selected ? updateLayerEffect(activeSeg.id, selected.id, fx.id, { intensity: Number(e.target.value) }) : updateSceneEffect(activeSeg.id, fx.id, { intensity: Number(e.target.value) }))}
                />
              </div>
              <div className="field">
                <span>Dur ({fx.duration}s)</span>
                <input
                  type="range"
                  min={0.1}
                  max={5}
                  step={0.1}
                  value={fx.duration}
                  onChange={(e) => (selected ? updateLayerEffect(activeSeg.id, selected.id, fx.id, { duration: Number(e.target.value) }) : updateSceneEffect(activeSeg.id, fx.id, { duration: Number(e.target.value) }))}
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }
};
