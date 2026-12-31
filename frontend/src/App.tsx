import React, { useEffect, useState } from "react";
import { CanvasViewport } from "./components/CanvasViewport";
import { ExportModal } from "./components/ExportModal";
import { LeftPanel } from "./components/LeftPanel";
import { ReelStudioModal } from "./components/ReelStudioModal";
import { RightInspector } from "./components/RightInspector";
import { Timeline } from "./components/Timeline";
import { TopBar } from "./components/TopBar";
import { MemeLabPage } from "./memelab/MemeLabPage";
import { api } from "./services/api";
import { useProjectStore } from "./store/projectStore";

const StudioApp: React.FC<{ onOpenMemeLab: () => void }> = ({ onOpenMemeLab }) => {
  const [exportOpen, setExportOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [reelStudio, setReelStudio] = useState<{ open: boolean; tab?: "director" | "hop" | "taste" | "checker" | "compare"; qaUrl?: string; compareEditedUrl?: string }>({ open: false });
  const {
    autoSave, saveVersion, backendOnline, project,
    setBackendInfo, setTemplates, setFonts, setProject, setStatus, setLastSavedLabel,
    undo, redo, deleteSelectedLayers, compoundSelectedLayers, setIsPlaying, isPlaying, activeSegmentId,
  } = useProjectStore();

  useEffect(() => {
    (async () => {
      try {
        const h = await api.health();
        setBackendInfo(true, h.geminiConfigured);
        const tpls = await api.listTemplates();
        if (tpls.length) setTemplates(tpls);
        const customFonts = await api.listFonts();
        if (customFonts.length) {
          for (const f of customFonts) {
            try {
              const face = new FontFace(f.family, `url(${f.url})`);
              await face.load();
              document.fonts.add(face);
            } catch {
              /* ignore invalid font file */
            }
          }
          setFonts(customFonts);
        }
        const params = new URLSearchParams(window.location.search);
        const lastId = window.localStorage.getItem("motion_studio_last_project_id");
        const reqProj = params.get("project") || lastId;
        if (reqProj) {
          try {
            const loaded = await api.getProject(reqProj);
            setProject(loaded, false);
            try {
              window.localStorage.setItem("motion_studio_last_project_id", loaded.id);
            } catch {
              /* ignore */
            }
            setStatus(`Opened "${loaded.title}"`);
          } catch {
            /* ignore missing query project */
          }
        }
      } catch {
        setBackendInfo(false, false);
      }
    })();
  }, [setBackendInfo, setTemplates, setFonts, setProject, setStatus]);

  // Auto-save edits (debounced) so accidental refresh never wipes changes
  useEffect(() => {
    if (!autoSave || saveVersion === 0) return;
    const timer = window.setTimeout(async () => {
      const latest = useProjectStore.getState().project;
      const stamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      try {
        window.localStorage.setItem("motion_studio_last_project_id", latest.id);
      } catch {
        /* ignore */
      }
      if (backendOnline) {
        try {
          await api.saveProject(latest);
          setLastSavedLabel(stamp);
        } catch {
          setStatus("Auto-save failed (backend unreachable)");
        }
      } else {
        try {
          window.localStorage.setItem(`motion_studio_draft_${latest.id}`, JSON.stringify(latest));
          setLastSavedLabel(stamp);
        } catch {
          /* ignore quota limit when offline */
        }
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [saveVersion, autoSave, backendOnline, project.id, setLastSavedLabel, setStatus]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        setIsPlaying(!useProjectStore.getState().isPlaying);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") {
        e.preventDefault();
        const segId = useProjectStore.getState().activeSegmentId;
        if (segId) compoundSelectedLayers(segId);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        const st = useProjectStore.getState();
        if (st.selectedAudioClipId) st.removeAudioClip(st.selectedAudioClipId);
        else deleteSelectedLayers();
      } else if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        useProjectStore.getState().addTimelineMarker();
      } else if (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const st = useProjectStore.getState();
        const seg = st.project.segments.find((x) => x.id === st.activeSegmentId);
        if (seg && st.selectedLayerIds.length === 1) {
          const lay = seg.layers.find((x) => x.id === st.selectedLayerIds[0]);
          if (lay) {
            st.toggleKeyframeAtCurrent(seg.id, lay.id, "x", lay.transform.x, "easeInOut");
            st.toggleKeyframeAtCurrent(seg.id, lay.id, "y", lay.transform.y, "easeInOut");
            st.setStatus(`Toggled keyframe on "${lay.name}"`);
          }
        }
      } else if (!e.ctrlKey && !e.metaKey && (e.key === "[" || e.key === "]")) {
        e.preventDefault();
        const st = useProjectStore.getState();
        const seg = st.project.segments.find((x) => x.id === st.activeSegmentId);
        if (seg && st.selectedLayerIds.length === 1) {
          const lay = seg.layers.find((x) => x.id === st.selectedLayerIds[0]);
          if (lay) {
            const dur = Math.max(0.05, seg.end - seg.start);
            const curT = (st.currentTime - seg.start) / dur;
            const times = Array.from(new Set(Object.values(lay.keyframes || {}).flatMap((l) => l.map((k) => k.t)))).sort((a, b) => a - b);
            const target = e.key === "[" ? [...times].reverse().find((t) => t < curT - 0.015) : times.find((t) => t > curT + 0.015);
            if (target !== undefined) st.seekTo(seg.start + target * dur);
          }
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        e.preventDefault();
        const st = useProjectStore.getState();
        if (st.selectedAudioClipId) st.duplicateAudioClip(st.selectedAudioClipId);
        else if (st.activeSegmentId && st.selectedLayerIds.length === 1) st.duplicateLayer(st.activeSegmentId, st.selectedLayerIds[0]);
        else if (st.activeSegmentId) st.duplicateSegment(st.activeSegmentId);
      } else if (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        const st = useProjectStore.getState();
        if (st.selectedAudioClipId) st.splitAudioClipAt(st.selectedAudioClipId, st.currentTime);
        else if (st.activeSegmentId) st.splitSegmentAt(st.activeSegmentId, st.currentTime);
      } else if (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        const st = useProjectStore.getState();
        const seg = st.project.segments.find((x) => x.id === st.activeSegmentId);
        if (seg) {
          st.seekTo(seg.start);
          st.setIsPlaying(true);
        }
      } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
        const st = useProjectStore.getState();
        const segId = st.activeSegmentId;
        if (!segId) return;
        const step = e.shiftKey ? 0.02 : 0.002;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        if (st.selectedLayerIds.length > 0) {
          e.preventDefault();
          st.selectedLayerIds.forEach((lid) => {
            st.updateLayer(segId, lid, (l) => {
              const nk = { ...l.keyframes };
              if (dx !== 0 && nk.x?.length) nk.x = nk.x.map((k) => ({ ...k, value: Number((k.value + dx).toFixed(4)) }));
              if (dy !== 0 && nk.y?.length) nk.y = nk.y.map((k) => ({ ...k, value: Number((k.value + dy).toFixed(4)) }));
              return {
                ...l,
                transform: {
                  ...l.transform,
                  x: Number((l.transform.x + dx).toFixed(4)),
                  y: Number((l.transform.y + dy).toFixed(4)),
                },
                keyframes: nk,
              };
            }, false);
          });
        } else if (st.selectedPosterEl && st.selectedPosterEl !== "bg" && st.selectedPosterEl !== "captions" && st.selectedPosterEl !== "header" && st.selectedPosterEl !== "subheading") {
          e.preventDefault();
          const pKey = st.selectedPosterEl;
          st.updatePosterConfig(segId, (c) => {
            if (pKey === "main" || pKey === "rectLeft" || pKey === "rectRightTop" || pKey === "rectRightBottom") {
              c.layout[pKey] = {
                ...c.layout[pKey],
                x: Number(Math.max(0.03, Math.min(0.97, c.layout[pKey].x + dx)).toFixed(4)),
                y: Number(Math.max(0.03, Math.min(0.97, c.layout[pKey].y + dy)).toFixed(4)),
              };
            } else {
              c.layout[pKey] = {
                x: Number(Math.max(0.03, Math.min(0.97, c.layout[pKey].x + dx)).toFixed(4)),
                y: Number(Math.max(0.03, Math.min(0.97, c.layout[pKey].y + dy)).toFixed(4)),
              };
            }
            return c;
          }, false);
        } else if (st.selectedNewsEl && st.selectedNewsEl !== "bg" && st.selectedNewsEl !== "blurryText") {
          e.preventDefault();
          const nKey = st.selectedNewsEl;
          st.updateNewsConfig(segId, (c) => {
            if (nKey === "main" || nKey === "secondary") {
              c.layout[nKey] = {
                ...c.layout[nKey],
                x: Number(Math.max(0.03, Math.min(0.97, c.layout[nKey].x + dx)).toFixed(4)),
                y: Number(Math.max(0.03, Math.min(0.97, c.layout[nKey].y + dy)).toFixed(4)),
              };
            } else {
              c.layout[nKey] = {
                x: Number(Math.max(0.03, Math.min(0.97, c.layout[nKey].x + dx)).toFixed(4)),
                y: Number(Math.max(0.03, Math.min(0.97, c.layout[nKey].y + dy)).toFixed(4)),
              };
            }
            return c;
          }, false);
        } else if (st.selectedCinemaEl && st.selectedCinemaEl !== "bg" && st.selectedCinemaEl !== "filmFx") {
          e.preventDefault();
          const cKey = st.selectedCinemaEl;
          st.updateCinemaConfig(segId, (c) => {
            if (cKey === "subjectA" || cKey === "subjectB") {
              const slotKey = c.subjects.swapPositions ? (cKey === "subjectA" ? "subjectB" : "subjectA") : cKey;
              c.layout[slotKey] = {
                ...c.layout[slotKey],
                x: Number(Math.max(0.03, Math.min(0.97, c.layout[slotKey].x + dx)).toFixed(4)),
                y: Number(Math.max(0.03, Math.min(0.97, c.layout[slotKey].y + dy)).toFixed(4)),
              };
            } else if (cKey === "banner") {
              c.banner.posY = Number(Math.max(0.1, Math.min(0.85, c.banner.posY + dy)).toFixed(4));
            } else {
              c.layout.title = {
                x: Number(Math.max(0.05, Math.min(0.95, c.layout.title.x + dx)).toFixed(4)),
                y: Number(Math.max(0.05, Math.min(0.95, c.layout.title.y + dy)).toFixed(4)),
              };
            }
            return c;
          }, false);
        } else if (st.selectedMonoKitElId) {
          e.preventDefault();
          const elId = st.selectedMonoKitElId;
          st.updateMonoKitConfig(segId, (c) => {
            const target = c.elements.find((x) => x.id === elId);
            if (target) {
              target.layout.x = Number(Math.max(0.03, Math.min(0.97, target.layout.x + dx)).toFixed(4));
              target.layout.y = Number(Math.max(0.03, Math.min(0.97, target.layout.y + dy)).toFixed(4));
            }
            return c;
          }, false);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, deleteSelectedLayers, compoundSelectedLayers, setIsPlaying, isPlaying, activeSegmentId]);

  return (
    <div className="app-shell">
      <TopBar
        onOpenExport={() => setExportOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenMemeLab={onOpenMemeLab}
        onOpenReelStudio={() => setReelStudio({ open: true, tab: "director" })}
      />
      <div className="workspace">
        <LeftPanel />
        <CanvasViewport />
        <RightInspector />
      </div>
      <Timeline />
      {exportOpen && (
        <ExportModal
          onClose={() => setExportOpen(false)}
          onOpenChecker={(url) => { setExportOpen(false); setReelStudio({ open: true, tab: "checker", qaUrl: url }); }}
          onOpenCompare={(url) => { setExportOpen(false); setReelStudio({ open: true, tab: "compare", compareEditedUrl: url }); }}
        />
      )}
      {reelStudio.open && (
        <ReelStudioModal
          initialTab={reelStudio.tab || "director"}
          initialQaUrl={reelStudio.qaUrl || ""}
          initialCompareEditedUrl={reelStudio.compareEditedUrl || ""}
          onClose={() => setReelStudio({ open: false })}
        />
      )}
      {shortcutsOpen && (
        <div className="modal-backdrop" onClick={() => setShortcutsOpen(false)}>
          <div className="modal-card" style={{ width: 410 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>Keyboard Shortcuts</strong>
              <button className="icon-btn" onClick={() => setShortcutsOpen(false)}>✕</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "130px 1fr", gap: "8px 12px", fontSize: 12 }}>
              {[
                ["Space", "Play / Pause"],
                ["R", "Replay active scene from start"],
                ["K", "Add / toggle keyframe at playhead"],
                ["[ / ]", "Jump to previous / next keyframe"],
                ["M", "Drop timeline marker at playhead"],
                ["S", "Split segment / audio at playhead"],
                ["Ctrl + D", "Duplicate layer / audio / segment"],
                ["Arrow Keys", "Nudge selected element finely"],
                ["Shift + Arrows", "Nudge selected element 10× faster"],
                ["Ctrl + Z / Y", "Undo / Redo"],
                ["Ctrl + G", "Compound selected layers"],
                ["Delete", "Delete selected layer / audio clip"],
                ["Double-click", "Edit text directly on stage or rename layer"],
                ["Ctrl + Scroll", "Zoom timeline in / out"],
                ["?", "Toggle this shortcuts guide"],
              ].map(([k, desc]) => (
                <React.Fragment key={k}>
                  <code style={{ background: "var(--bg-0)", border: "1px solid var(--border)", padding: "2px 6px", borderRadius: 4, textAlign: "center", fontSize: 11 }}>{k}</code>
                  <span style={{ color: "var(--text-1)", alignSelf: "center" }}>{desc}</span>
                </React.Fragment>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const App: React.FC = () => {
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = (nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
      setPathname(nextPath);
    }
  };

  if (pathname === "/memelab" || pathname.startsWith("/memelab/")) {
    return <MemeLabPage onBack={() => navigate("/")} />;
  }

  return <StudioApp onOpenMemeLab={() => navigate("/memelab")} />;
};

export default App;
