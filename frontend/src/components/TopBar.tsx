import React, { useEffect, useState } from "react";
import { Clapperboard, Download, FolderOpen, Palette, Redo2, Save, Subtitles, Undo2, X } from "lucide-react";
import { ASPECT_PRESETS } from "../engine/geometry";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import type { AspectConfig } from "../types/scene";

interface Props {
  onOpenExport: () => void;
  onOpenShortcuts: () => void;
  onOpenMemeLab?: () => void;
  onOpenReelStudio?: () => void;
}

export const TopBar: React.FC<Props> = ({ onOpenExport, onOpenShortcuts, onOpenMemeLab, onOpenReelStudio }) => {
  const {
    project, history, future, backendOnline, geminiConfigured, statusMessage,
    autoSave, lastSavedLabel, fonts,
    setTitle, setAspect, setFps, setProject, setAutoSave, setLastSavedLabel,
    setCaptions, applyBrandKit, undo, redo, setStatus,
    adaptAllSegmentsToAspect,
  } = useProjectStore();
  const [customOpen, setCustomOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  const [brandFont, setBrandFont] = useState("Inter");
  const [brandAccent, setBrandAccent] = useState(project.palette.accent);
  const [brandInk, setBrandInk] = useState(project.palette.ink);
  const [brandBg, setBrandBg] = useState(project.palette.bgCenter);
  const [sysHealth, setSysHealth] = useState<{ ffmpeg: boolean; memelab: boolean; ytdlp: boolean; pexels: boolean } | null>(null);
  const [savedList, setSavedList] = useState<Array<{ id: string; title: string; duration: number; aspect?: AspectConfig }>>([]);
  const [cw, setCw] = useState(project.aspect.width);
  const [ch, setCh] = useState(project.aspect.height);

  useEffect(() => {
    if (!backendOnline) {
      setSysHealth(null);
      return;
    }
    api.health().then((h) => {
      setSysHealth({
        ffmpeg: Boolean(h.ffmpegAvailable),
        memelab: Boolean(h.memelabOnline),
        ytdlp: Boolean(h.ytdlpAvailable),
        pexels: Boolean(h.pexelsConfigured || h.pixabayConfigured),
      });
    }).catch(() => setSysHealth(null));
  }, [backendOnline]);

  const handleOpenList = async () => {
    try {
      const list = await api.listProjects();
      setSavedList(list);
      setProjectsOpen(true);
    } catch (e: unknown) {
      setStatus(`Load error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleLoadProject = async (id: string) => {
    try {
      const loaded = await api.getProject(id);
      setProject(loaded);
      setProjectsOpen(false);
      setStatus(`Opened "${loaded.title}"`);
    } catch (e: unknown) {
      setStatus(`Open error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleSave = async () => {
    try {
      if (backendOnline) {
        await api.saveProject(project);
        try {
          window.localStorage.setItem("motion_studio_last_project_id", project.id);
        } catch {
          /* ignore */
        }
        setLastSavedLabel(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
        setStatus(`Saved "${project.title}" to backend/storage/projects/`);
      } else {
        const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${project.id}.json`;
        a.click();
        setStatus("Downloaded project JSON");
      }
    } catch (e: unknown) {
      setStatus(`Save error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <header className="topbar">
      <div className="topbar-group">
        <div className="brand">
          <div className="brand-badge">M</div>
          <span>Motion Studio</span>
        </div>
        <input
          type="text"
          value={project.title}
          onChange={(e) => setTitle(e.target.value)}
          style={{ width: 185, fontWeight: 600 }}
        />
        <span
          className="hint"
          style={{ display: "flex", alignItems: "center", gap: 5 }}
          title={
            sysHealth
              ? `FFmpeg: ${sysHealth.ffmpeg ? "OK" : "MISSING"} | MemeLab: ${sysHealth.memelab ? "ONLINE" : "OFFLINE"} | yt-dlp: ${sysHealth.ytdlp ? "OK" : "MISSING"} | Stock APIs: ${sysHealth.pexels ? "OK" : "Local only"}`
              : "Backend health"
          }
        >
          <span className={`status-dot ${backendOnline ? "on" : "off"}`} />
          {backendOnline ? (geminiConfigured ? "Local + Gemini" : "Local API") : "Preview Only"}
          {sysHealth && (
            <span style={{ fontSize: 10, opacity: 0.78 }}>
              · FF:{sysHealth.ffmpeg ? "✓" : "✕"} ML:{sysHealth.memelab ? "✓" : "–"}
            </span>
          )}
        </span>
      </div>

      <div className="topbar-group">
        <select
          value={`${project.aspect.width}x${project.aspect.height}`}
          onChange={(e) => {
            if (e.target.value === "custom") {
              setCw(project.aspect.width);
              setCh(project.aspect.height);
              setCustomOpen(true);
              return;
            }
            const [w, h] = e.target.value.split("x").map(Number);
            const found = ASPECT_PRESETS.find((p) => p.width === w && p.height === h);
            if (found) setAspect(found);
          }}
          style={{ width: 145 }}
        >
          {ASPECT_PRESETS.map((p) => (
            <option key={p.label} value={`${p.width}x${p.height}`}>
              {p.label} ({p.width}×{p.height})
            </option>
          ))}
          {!ASPECT_PRESETS.some((p) => p.width === project.aspect.width && p.height === project.aspect.height) && (
            <option value={`${project.aspect.width}x${project.aspect.height}`}>
              Custom ({project.aspect.width}×{project.aspect.height})
            </option>
          )}
          <option value="custom">Custom W × H...</option>
        </select>

        <select
          value={project.fps}
          onChange={(e) => setFps(Number(e.target.value) as 24 | 30 | 60)}
          style={{ width: 78 }}
        >
          <option value={24}>24 fps</option>
          <option value={30}>30 fps</option>
          <option value={60}>60 fps</option>
        </select>

        {project.aspect.width > project.aspect.height && (
          <button
            title="Reflow & scale all 9:16 template segments to fit this wide aspect ratio cleanly"
            onClick={adaptAllSegmentsToAspect}
            style={{ fontSize: 11, padding: "5px 8px" }}
          >
            Adapt All → {project.aspect.width}:{project.aspect.height === 1080 && project.aspect.width === 1920 ? "9" : project.aspect.height}
          </button>
        )}

        <button className="icon-btn" onClick={undo} disabled={!history.length} title={`Undo ${history.length ? `(${history.length} step${history.length === 1 ? "" : "s"})` : ""} (Ctrl+Z)`}>
          <Undo2 size={14} />
        </button>
        <button className="icon-btn" onClick={redo} disabled={!future.length} title={`Redo ${future.length ? `(${future.length} step${future.length === 1 ? "" : "s"})` : ""} (Ctrl+Y)`}>
          <Redo2 size={14} />
        </button>
      </div>

      <div className="topbar-group">
        <span className="hint" style={{ maxWidth: 165, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {lastSavedLabel ? `Saved ${lastSavedLabel}` : statusMessage}
        </span>
        <button
          onClick={() => {
            const next = !autoSave;
            setAutoSave(next);
            setStatus(next ? "Auto-Save enabled" : "Auto-Save paused");
          }}
          title="Automatically saves your edits so a page refresh won't lose work"
          style={{
            fontSize: 11,
            padding: "5px 9px",
            borderColor: autoSave ? "#22e574" : undefined,
            color: autoSave ? "#68f5a4" : undefined,
          }}
        >
          Auto-Save: {autoSave ? "ON" : "OFF"}
        </button>
        <button
          onClick={() => {
            const enabled = !project.captions?.enabled;
            setCaptions({ enabled });
            setStatus(enabled ? "Auto-captions ON" : "Auto-captions OFF");
          }}
          title="Toggle live word-by-word captions overlay (rendered in preview & MP4 export)"
          style={{
            fontSize: 11,
            padding: "5px 8px",
            borderColor: project.captions?.enabled ? "#ffe100" : undefined,
            color: project.captions?.enabled ? "#ffe100" : undefined,
          }}
        >
          <Subtitles size={13} /> CC
        </button>
        <button
          onClick={() => {
            setBrandAccent(project.palette.accent);
            setBrandInk(project.palette.ink);
            setBrandBg(project.palette.bgCenter);
            setBrandOpen(true);
          }}
          title="Apply one font & color palette across ALL segments (including premium templates)"
          style={{ fontSize: 11, padding: "5px 8px" }}
        >
          <Palette size={13} /> Brand Kit
        </button>
        <button onClick={handleOpenList} disabled={!backendOnline} title="Open saved project">
          <FolderOpen size={14} /> Open
        </button>
        <button onClick={handleSave}>
          <Save size={14} /> Save
        </button>
        {onOpenReelStudio && (
          <button
            onClick={onOpenReelStudio}
            title="Open Reel Studio (Director Plan, Book Prompts, Hop Effects, Taste/Style, 0.5s Checker QA, RAW vs EDITED)"
            style={{
              borderColor: "rgba(201, 24, 47, 0.7)",
              background: "linear-gradient(135deg, rgba(201, 24, 47, 0.22), rgba(244, 63, 94, 0.14))",
              color: "#fecaca",
              fontWeight: 600,
            }}
          >
            <Clapperboard size={13} /> Reel Studio
          </button>
        )}
        {onOpenMemeLab && (
          <button
            onClick={onOpenMemeLab}
            title="Open MemeLab Social Media Downloader (/memelab)"
            style={{
              borderColor: "rgba(56, 189, 248, 0.55)",
              background: "linear-gradient(135deg, rgba(14, 165, 233, 0.16), rgba(45, 212, 191, 0.12))",
              color: "#bae6fd",
              fontWeight: 600,
            }}
          >
            <Download size={13} /> MemeLab
          </button>
        )}
        <button className="icon-btn" onClick={onOpenShortcuts} title="Keyboard shortcuts (?)">
          <span style={{ fontWeight: 800, fontSize: 12, padding: "0 3px" }}>?</span>
        </button>
        <button className="primary" onClick={onOpenExport}>
          <Download size={14} /> Export MP4
        </button>
      </div>

      {projectsOpen && (
        <div className="modal-backdrop" onClick={() => setProjectsOpen(false)}>
          <div className="modal-card" style={{ width: 420, maxHeight: "70vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Saved Projects</div>
              <button className="icon-btn" onClick={() => setProjectsOpen(false)}><X size={14} /></button>
            </div>
            {savedList.length === 0 ? (
              <div className="hint">No saved projects in backend/storage/projects/ yet.</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {savedList.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => handleLoadProject(item.id)}
                    style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 12px", textAlign: "left" }}
                  >
                    <div>
                      <div style={{ fontWeight: 600 }}>{item.title}</div>
                      <div className="hint" style={{ fontSize: 11 }}>
                        {item.aspect ? `${item.aspect.label} (${item.aspect.width}×${item.aspect.height})` : "Saved"} · {Math.floor(item.duration / 60)}:{String(Math.round(item.duration % 60)).padStart(2, "0")}
                      </div>
                    </div>
                    <span className="hint" style={{ fontSize: 11 }}>Open →</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {brandOpen && (
        <div className="modal-backdrop" onClick={() => setBrandOpen(false)}>
          <div className="modal-card" style={{ width: 350 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Global Brand Kit</div>
              <button className="icon-btn" onClick={() => setBrandOpen(false)}><X size={14} /></button>
            </div>
            <p className="hint">One-click restyle across every segment, caption overlay, and premium engine (supports Ctrl+Z undo).</p>
            <div className="field">
              <span>Primary Font</span>
              <select value={brandFont} onChange={(e) => setBrandFont(e.target.value)}>
                {["Inter", "Space Grotesk", "Playfair Display", "Montserrat", "Bebas Neue", "DM Sans", ...fonts.map((f) => f.family)].map((ff) => (
                  <option key={ff} value={ff}>{ff}</option>
                ))}
              </select>
            </div>
            <div className="field-row">
              <div className="field">
                <span>Accent</span>
                <input type="color" value={brandAccent} onChange={(e) => setBrandAccent(e.target.value)} style={{ width: "100%", height: 32 }} />
              </div>
              <div className="field">
                <span>Ink / Text</span>
                <input type="color" value={brandInk} onChange={(e) => setBrandInk(e.target.value)} style={{ width: "100%", height: 32 }} />
              </div>
              <div className="field">
                <span>Background</span>
                <input type="color" value={brandBg} onChange={(e) => setBrandBg(e.target.value)} style={{ width: "100%", height: 32 }} />
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button onClick={() => setBrandOpen(false)}>Cancel</button>
              <button
                className="primary"
                onClick={() => {
                  applyBrandKit({ fontFamily: brandFont, accent: brandAccent, ink: brandInk, bgCenter: brandBg, bgEdge: brandBg });
                  setBrandOpen(false);
                  setStatus("Applied Brand Kit to all segments");
                }}
              >
                Apply to All
              </button>
            </div>
          </div>
        </div>
      )}

      {customOpen && (
        <div className="modal-backdrop" onClick={() => setCustomOpen(false)}>
          <div className="modal-card" style={{ width: 320 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Custom Aspect Ratio</div>
            <div className="field-row">
              <div className="field">
                <span>Width (px)</span>
                <input type="number" min={240} max={3840} value={cw} onChange={(e) => setCw(Number(e.target.value))} />
              </div>
              <div className="field">
                <span>Height (px)</span>
                <input type="number" min={240} max={3840} value={ch} onChange={(e) => setCh(Number(e.target.value))} />
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button onClick={() => setCustomOpen(false)}>Cancel</button>
              <button
                className="primary"
                onClick={() => {
                  const w = Math.max(240, Math.min(3840, Math.round(cw / 2) * 2));
                  const h = Math.max(240, Math.min(3840, Math.round(ch / 2) * 2));
                  setAspect({ label: `Custom ${w}×${h}`, width: w, height: h });
                  setCustomOpen(false);
                }}
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
