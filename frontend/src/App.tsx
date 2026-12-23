import React, { useEffect, useState } from "react";
import { CanvasViewport } from "./components/CanvasViewport";
import { ExportModal } from "./components/ExportModal";
import { LeftPanel } from "./components/LeftPanel";
import { RightInspector } from "./components/RightInspector";
import { Timeline } from "./components/Timeline";
import { TopBar } from "./components/TopBar";
import { api } from "./services/api";
import { useProjectStore } from "./store/projectStore";

export const App: React.FC = () => {
  const [exportOpen, setExportOpen] = useState(false);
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
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, deleteSelectedLayers, compoundSelectedLayers, setIsPlaying, isPlaying, activeSegmentId]);

  return (
    <div className="app-shell">
      <TopBar onOpenExport={() => setExportOpen(true)} />
      <div className="workspace">
        <LeftPanel />
        <CanvasViewport />
        <RightInspector />
      </div>
      <Timeline />
      {exportOpen && <ExportModal onClose={() => setExportOpen(false)} />}
    </div>
  );
};

export default App;
