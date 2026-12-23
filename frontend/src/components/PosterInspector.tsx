import React, { useRef, useState } from "react";
import { ImagePlus, Play, RefreshCw, RotateCcw } from "lucide-react";
import { getPosterLayoutForKey, POSTER_FONTS, POSTER_THEME_PRESETS } from "../engine/posterDefaults";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { PosterConfig } from "../types/scene";

interface Props {
  segId: string;
  config: PosterConfig;
  libImages: Array<{ name: string; folder: string; url: string; cutoutUrl: string | null }>;
  onRefreshLibrary: () => void;
}

const ASPECT_KEYS: Array<PosterConfig["aspectKey"]> = ["16:9", "9:16", "1:1", "4:5", "21:9"];

export const PosterInspector: React.FC<Props> = ({ segId, config, libImages, onRefreshLibrary }) => {
  const {
    project, backendOnline, updatePosterConfig, reflowPosterForAspect, setSegmentDuration, seekTo, setIsPlaying, setStatus,
  } = useProjectStore();
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [removeBgMain, setRemoveBgMain] = useState(true);
  const [cutoutModel, setCutoutModel] = useState("u2net_human_seg");
  const fileRef = useRef<HTMLInputElement>(null);
  const targetSlotRef = useRef<keyof PosterConfig["images"]>("main");

  const seg = project.segments.find((s) => s.id === segId);
  const upd = (fn: (c: PosterConfig) => PosterConfig, pushUndo = false) => updatePosterConfig(segId, fn, pushUndo);

  const handleUpload = async (file: File) => {
    const slot = targetSlotRef.current;
    setBusySlot(slot);
    const doCutout = slot === "main" && removeBgMain && backendOnline;
    setStatus(doCutout ? `Uploading & removing BG (${cutoutModel})...` : `Uploading ${slot}...`);
    try {
      let url = URL.createObjectURL(file);
      if (backendOnline) {
        const res = await api.uploadImage(file, file.name.replace(/\.[^.]+$/, ""), doCutout, cutoutModel, null, null);
        url = doCutout && res.cutoutUrl ? res.cutoutUrl : res.url;
        onRefreshLibrary();
      }
      upd((c) => {
        c.images[slot] = url;
        return c;
      }, true);
      setStatus(`Updated ${slot} image`);
    } catch (e: unknown) {
      setStatus(`Image error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusySlot(null);
    }
  };

  const renderSlotRow = (slot: keyof PosterConfig["images"], label: string, layoutKey: "main" | "rectLeft" | "rectRightTop" | "rectRightBottom") => (
    <div key={slot} style={{ display: "flex", flexDirection: "column", gap: 4, padding: 6, borderRadius: 6, background: "var(--bg-0)", border: "1px solid var(--border)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 11, fontWeight: 600 }}>{label}</span>
        <button
          disabled={busySlot === slot}
          style={{ padding: "3px 7px", fontSize: 10.5 }}
          onClick={() => {
            targetSlotRef.current = slot;
            fileRef.current?.click();
          }}
        >
          <ImagePlus size={11} /> {busySlot === slot ? "Working..." : "Upload"}
        </button>
      </div>
      <select
        value={config.images[slot] || ""}
        onChange={(e) => {
          const u = e.target.value;
          if (u) upd((c) => { c.images[slot] = u; return c; }, true);
        }}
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
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span className="hint" style={{ fontSize: 10, minWidth: 52 }}>Size {Math.round(config.layout[layoutKey].scale * 100)}%</span>
        <input
          type="range" min={0.4} max={2.0} step={0.02}
          value={config.layout[layoutKey].scale}
          onChange={(e) => upd((c) => { c.layout[layoutKey].scale = Number(e.target.value); return c; })}
        />
      </div>
    </div>
  );

  return (
    <aside className="panel right">
      <input
        ref={fileRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,.bmp,.gif"
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) handleUpload(f);
        }}
      />
      <div className="panel-scroll">
        {/* Header & Preview */}
        <div className="section">
          <div className="section-title">
            <span style={{ color: "var(--accent)" }}>★ Legacy Movie Poster</span>
            <button
              className="kf-btn"
              title="Preview Stage 1 & 2 animation from start"
              onClick={() => {
                if (seg) { seekTo(seg.start); setIsPlaying(true); }
              }}
            >
              <Play size={10} /> Play
            </button>
          </div>
          <div className="field">
            <span>Aspect Ratio Preset (reflows layout)</span>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4 }}>
              {ASPECT_KEYS.map((k) => (
                <button
                  key={k}
                  className={config.aspectKey === k ? "active" : ""}
                  style={{ padding: "4px 2px", fontSize: 10.5, justifyContent: "center" }}
                  onClick={() => reflowPosterForAspect(segId, k)}
                >
                  {k}
                </button>
              ))}
            </div>
          </div>
          <button
            style={{ justifyContent: "center", fontSize: 11 }}
            onClick={() => upd((c) => { c.layout = getPosterLayoutForKey(c.aspectKey); return c; }, true)}
          >
            <RotateCcw size={11} /> Reset Element Positions
          </button>
        </div>

        {/* 3 Synced Color Pickers + Presets */}
        <div className="section">
          <div className="section-title">Colors (auto-applies to all)</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
            {POSTER_THEME_PRESETS.map((p) => (
              <button
                key={p.id}
                style={{ fontSize: 10.5, padding: "4px 6px", justifyContent: "space-between" }}
                onClick={() => upd((c) => { c.colors = { ...p.colors }; return c; }, true)}
              >
                <span>{p.label}</span>
                <span style={{ width: 10, height: 10, borderRadius: 99, background: p.colors.accent, border: "1px solid #fff3" }} />
              </button>
            ))}
          </div>
          {(
            [
              ["bg", "1. Background"],
              ["textAndBorder", "2. All Text & Borders"],
              ["accent", "3. Accent / Side Filter"],
            ] as Array<[keyof PosterConfig["colors"], string]>
          ).map(([k, lbl]) => (
            <div key={k} style={{ display: "grid", gridTemplateColumns: "1fr 32px 76px", gap: 6, alignItems: "center" }}>
              <span style={{ fontSize: 11, color: "var(--text-1)" }}>{lbl}</span>
              <input
                type="color"
                value={config.colors[k]}
                onChange={(e) => upd((c) => { c.colors[k] = e.target.value; return c; })}
              />
              <input
                type="text"
                value={config.colors[k]}
                style={{ padding: "3px 6px", fontSize: 11, fontFamily: "JetBrains Mono, monospace" }}
                onChange={(e) => upd((c) => { c.colors[k] = e.target.value; return c; })}
              />
            </div>
          ))}
        </div>

        {/* 4 Image Slots */}
        <div className="section">
          <div className="section-title">
            <span>4 Poster Images</span>
            <button className="icon-btn" title="Refresh folders" onClick={onRefreshLibrary}><RefreshCw size={11} /></button>
          </div>
          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk" style={{ fontSize: 10.5 }}>
              <input type="checkbox" checked={removeBgMain} onChange={(e) => setRemoveBgMain(e.target.checked)} />
              Remove BG (Main)
            </label>
            <select value={cutoutModel} onChange={(e) => setCutoutModel(e.target.value)} style={{ fontSize: 10.5, padding: "3px 5px" }}>
              <option value="u2net_human_seg">human (best)</option>
              <option value="silueta">silueta</option>
              <option value="u2netp">u2netp</option>
              <option value="isnet-general-use">isnet</option>
            </select>
          </div>
          {renderSlotRow("main", "1. Main Portrait (B&W)", "main")}
          {renderSlotRow("rectLeft", "2. Left Rectangle", "rectLeft")}
          {renderSlotRow("rectRightTop", "3. Right-Top Rectangle", "rectRightTop")}
          {renderSlotRow("rectRightBottom", "4. Right-Bottom Rectangle", "rectRightBottom")}
        </div>

        {/* Text & Optional Elements */}
        <div className="section">
          <div className="section-title">Text & Layout Copy</div>
          <div className="field">
            <span>Main Heading</span>
            <input type="text" value={config.text.heading} onChange={(e) => upd((c) => { c.text.heading = e.target.value; return c; })} />
          </div>
          <div className="field">
            <span>Subheading (below heading)</span>
            <input type="text" value={config.text.subheading} onChange={(e) => upd((c) => { c.text.subheading = e.target.value; return c; })} />
          </div>
          <div className="field-row">
            <div className="field">
              <span>Font</span>
              <select value={config.text.fontFamily} onChange={(e) => upd((c) => { c.text.fontFamily = e.target.value; return c; })}>
                {POSTER_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </div>
            <div className="field">
              <span>Spacing ({config.text.letterSpacing.toFixed(2)})</span>
              <input type="range" min={-0.06} max={0.28} step={0.01} value={config.text.letterSpacing} onChange={(e) => upd((c) => { c.text.letterSpacing = Number(e.target.value); return c; })} />
            </div>
          </div>
          <div className="field-row">
            <div className="field"><span>Heading Size</span><input type="range" min={0.45} max={1.8} step={0.05} value={config.text.headingSize} onChange={(e) => upd((c) => { c.text.headingSize = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Subheading Size</span><input type="range" min={0.5} max={1.8} step={0.05} value={config.text.subheadingSize} onChange={(e) => upd((c) => { c.text.subheadingSize = Number(e.target.value); return c; })} /></div>
          </div>

          <label className="chk"><input type="checkbox" checked={config.text.showCaptions} onChange={(e) => upd((c) => { c.text.showCaptions = e.target.checked; return c; })} /> Show Rectangle Captions</label>
          {config.text.showCaptions && (
            <>
              <div className="field"><span>Caption Size ({Math.round(config.text.captionSize * 100)}%)</span><input type="range" min={0.6} max={1.8} step={0.05} value={config.text.captionSize} onChange={(e) => upd((c) => { c.text.captionSize = Number(e.target.value); return c; })} /></div>
              <div className="field-row">
                <div className="field"><span>Left Above</span><input type="text" value={config.text.rectLeftTopCap} onChange={(e) => upd((c) => { c.text.rectLeftTopCap = e.target.value; return c; })} /></div>
                <div className="field"><span>Left Below</span><input type="text" value={config.text.rectLeftBotCap} onChange={(e) => upd((c) => { c.text.rectLeftBotCap = e.target.value; return c; })} /></div>
              </div>
              <div className="field-row">
                <div className="field"><span>Right-Top Above</span><input type="text" value={config.text.rectRightTopTopCap} onChange={(e) => upd((c) => { c.text.rectRightTopTopCap = e.target.value; return c; })} /></div>
                <div className="field"><span>Right-Top Below</span><input type="text" value={config.text.rectRightTopBotCap} onChange={(e) => upd((c) => { c.text.rectRightTopBotCap = e.target.value; return c; })} /></div>
              </div>
              <div className="field-row">
                <div className="field"><span>Right-Bot Above</span><input type="text" value={config.text.rectRightBotTopCap} onChange={(e) => upd((c) => { c.text.rectRightBotTopCap = e.target.value; return c; })} /></div>
                <div className="field"><span>Right-Bot Below</span><input type="text" value={config.text.rectRightBotBotCap} onChange={(e) => upd((c) => { c.text.rectRightBotBotCap = e.target.value; return c; })} /></div>
              </div>
            </>
          )}

          <label className="chk"><input type="checkbox" checked={config.text.showHeaderStrip} onChange={(e) => upd((c) => { c.text.showHeaderStrip = e.target.checked; return c; })} /> Header Strip</label>
          {config.text.showHeaderStrip && (
            <div className="field-row">
              <input type="text" placeholder="Left text" value={config.text.headerLeft} onChange={(e) => upd((c) => { c.text.headerLeft = e.target.value; return c; })} />
              <input type="text" placeholder="Right text" value={config.text.headerRight} onChange={(e) => upd((c) => { c.text.headerRight = e.target.value; return c; })} />
            </div>
          )}

          <label className="chk"><input type="checkbox" checked={config.text.showQuote} onChange={(e) => upd((c) => { c.text.showQuote = e.target.checked; return c; })} /> Quote Block</label>
          {config.text.showQuote && (
            <textarea rows={2} value={config.text.quote} onChange={(e) => upd((c) => { c.text.quote = e.target.value; return c; })} />
          )}

          <div className="field-row" style={{ alignItems: "center" }}>
            <label className="chk"><input type="checkbox" checked={config.text.showIcon} onChange={(e) => upd((c) => { c.text.showIcon = e.target.checked; return c; })} /> Emblem Icon</label>
            <select value={config.text.iconStyle} onChange={(e) => upd((c) => { c.text.iconStyle = e.target.value as PosterConfig["text"]["iconStyle"]; return c; })}>
              <option value="reactor">Reactor</option>
              <option value="atom">Atom</option>
              <option value="diamond">Diamond</option>
              <option value="none">None</option>
            </select>
          </div>
          {config.text.showIcon && (
            <div className="field"><span>Icon Size</span><input type="range" min={0.4} max={2.0} step={0.05} value={config.text.iconSize} onChange={(e) => upd((c) => { c.text.iconSize = Number(e.target.value); return c; })} /></div>
          )}
        </div>

        {/* Film Background FX */}
        <div className="section">
          <div className="section-title">Film Background FX (0–100%)</div>
          {(
            [
              ["grain", "Film Grain"],
              ["scratches", "Scratches"],
              ["dust", "Dust Specks"],
              ["flicker", "Flicker"],
              ["vignette", "Soft Vignette"],
            ] as Array<[keyof PosterConfig["bgFx"], string]>
          ).map(([k, lbl]) => (
            <div className="field" key={k}>
              <span style={{ display: "flex", justifyContent: "space-between" }}>{lbl}<span>{config.bgFx[k]}%</span></span>
              <input type="range" min={0} max={100} step={1} value={config.bgFx[k]} onChange={(e) => upd((c) => { c.bgFx[k] = Number(e.target.value); return c; })} />
            </div>
          ))}
        </div>

        {/* Main Image & Rectangle Filters */}
        <div className="section">
          <div className="section-title">Portrait & Frame Filters</div>
          <div className="field-row">
            <div className="field"><span>Contrast ({config.mainImage.contrast.toFixed(2)})</span><input type="range" min={0.5} max={2.2} step={0.05} value={config.mainImage.contrast} onChange={(e) => upd((c) => { c.mainImage.contrast = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Bright ({config.mainImage.brightness.toFixed(2)})</span><input type="range" min={0.4} max={1.8} step={0.05} value={config.mainImage.brightness} onChange={(e) => upd((c) => { c.mainImage.brightness = Number(e.target.value); return c; })} /></div>
          </div>
          <div className="field"><span>Portrait Grain ({config.mainImage.grain}%)</span><input type="range" min={0} max={100} step={1} value={config.mainImage.grain} onChange={(e) => upd((c) => { c.mainImage.grain = Number(e.target.value); return c; })} /></div>
          <div className="field"><span>Soft Edge Fade ({config.mainImage.edgeFade}%)</span><input type="range" min={0} max={100} step={1} value={config.mainImage.edgeFade} onChange={(e) => upd((c) => { c.mainImage.edgeFade = Number(e.target.value); return c; })} /></div>
          <div className="field"><span>Main Tint Strength ({config.mainImage.tintStrength}%)</span><input type="range" min={0} max={100} step={1} value={config.mainImage.tintStrength} onChange={(e) => upd((c) => { c.mainImage.tintStrength = Number(e.target.value); return c; })} /></div>
          <div className="field-row">
            <label className="chk"><input type="checkbox" checked={config.mainImage.kenBurns} onChange={(e) => upd((c) => { c.mainImage.kenBurns = e.target.checked; return c; })} /> Ken Burns Zoom</label>
            <select value={config.mainImage.fit} onChange={(e) => upd((c) => { c.mainImage.fit = e.target.value as "contain" | "cover"; return c; })}>
              <option value="contain">Contain</option>
              <option value="cover">Cover</option>
            </select>
          </div>
          <div className="field"><span>Rect Duotone Intensity ({config.rects.duotoneIntensity}%)</span><input type="range" min={0} max={100} step={1} value={config.rects.duotoneIntensity} onChange={(e) => upd((c) => { c.rects.duotoneIntensity = Number(e.target.value); return c; })} /></div>
          <div className="field-row">
            <div className="field"><span>Border ({config.rects.borderWidth}px)</span><input type="range" min={0} max={12} step={0.5} value={config.rects.borderWidth} onChange={(e) => upd((c) => { c.rects.borderWidth = Number(e.target.value); return c; })} /></div>
            <div className="field"><span>Radius ({config.rects.cornerRadius})</span><input type="range" min={0} max={48} step={1} value={config.rects.cornerRadius} onChange={(e) => upd((c) => { c.rects.cornerRadius = Number(e.target.value); return c; })} /></div>
          </div>
        </div>

        {/* Stage 1 & Stage 2 Animation */}
        <div className="section">
          <div className="section-title">Stage 1 & 2 Animation (seconds)</div>
          <div className="field"><span>Stage 1 Fade ({config.animation.stage1FadeDur.toFixed(1)}s)</span><input type="range" min={0} max={5} step={0.1} value={config.animation.stage1FadeDur} onChange={(e) => upd((c) => { c.animation.stage1FadeDur = Number(e.target.value); return c; })} /></div>
          <div className="field"><span>Stage 2 Delay ({config.animation.stage2Delay.toFixed(1)}s)</span><input type="range" min={0} max={3} step={0.1} value={config.animation.stage2Delay} onChange={(e) => upd((c) => { c.animation.stage2Delay = Number(e.target.value); return c; })} /></div>
          <div className="field"><span>Rect Slide Duration ({config.animation.rectSlideDur.toFixed(1)}s)</span><input type="range" min={0} max={5} step={0.1} value={config.animation.rectSlideDur} onChange={(e) => upd((c) => { c.animation.rectSlideDur = Number(e.target.value); return c; })} /></div>
          <div className="field"><span>Slide Distance ({Math.round(config.animation.rectSlideDist * 100)}%)</span><input type="range" min={0.2} max={1.5} step={0.05} value={config.animation.rectSlideDist} onChange={(e) => upd((c) => { c.animation.rectSlideDist = Number(e.target.value); return c; })} /></div>
          <div className="field"><span>Rect Stagger ({config.animation.rectStagger.toFixed(2)}s)</span><input type="range" min={0} max={0.5} step={0.02} value={config.animation.rectStagger} onChange={(e) => upd((c) => { c.animation.rectStagger = Number(e.target.value); return c; })} /></div>
          <div className="field"><span>Text Fade Duration ({config.animation.textFadeDur.toFixed(1)}s)</span><input type="range" min={0} max={5} step={0.1} value={config.animation.textFadeDur} onChange={(e) => upd((c) => { c.animation.textFadeDur = Number(e.target.value); return c; })} /></div>
          <div className="field-row">
            <div className="field">
              <span>Total Dur ({config.animation.totalDuration.toFixed(1)}s)</span>
              <input
                type="number" min={1} max={30} step={0.5}
                value={config.animation.totalDuration}
                onChange={(e) => {
                  const v = Math.max(1, Number(e.target.value));
                  upd((c) => { c.animation.totalDuration = v; return c; }, true);
                  setSegmentDuration(segId, v, true);
                }}
              />
            </div>
            <div className="field">
              <span>Hold End ({config.animation.holdAtEnd.toFixed(1)}s)</span>
              <input type="number" min={0} max={15} step={0.5} value={config.animation.holdAtEnd} onChange={(e) => upd((c) => { c.animation.holdAtEnd = Math.max(0, Number(e.target.value)); return c; })} />
            </div>
          </div>
          <div className="field">
            <span>Easing</span>
            <select value={config.animation.easing} onChange={(e) => upd((c) => { c.animation.easing = e.target.value as PosterConfig["animation"]["easing"]; return c; })}>
              <option value="easeOutCubic">Ease-Out Cubic (default)</option>
              <option value="easeInOut">Ease-In-Out</option>
              <option value="easeOutExpo">Ease-Out Expo</option>
              <option value="spring">Spring</option>
            </select>
          </div>
          <div className="field-row">
            <label className="chk"><input type="checkbox" checked={config.animation.exitReverse} onChange={(e) => upd((c) => { c.animation.exitReverse = e.target.checked; return c; })} /> Exit (reverse)</label>
            <label className="chk"><input type="checkbox" checked={config.animation.loop} onChange={(e) => upd((c) => { c.animation.loop = e.target.checked; return c; })} /> Loop</label>
          </div>
        </div>
      </div>
    </aside>
  );
};
