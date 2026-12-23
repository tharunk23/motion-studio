import React, { useEffect, useRef, useState } from "react";
import { Check, Film, Repeat, X } from "lucide-react";
import type { TemplateDef } from "../types/scene";

interface Props {
  template: TemplateDef;
  isActive: boolean;
  onApply: () => void;
  onClose: () => void;
}

export const ReferenceModal: React.FC<Props> = ({ template, isActive, onApply, onClose }) => {
  const refInfo = template.reference;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [loopBeat, setLoopBeat] = useState(true);
  const [videoErr, setVideoErr] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !refInfo) return;
    setVideoErr(false);
    const jump = () => {
      if (loopBeat) {
        v.currentTime = refInfo.start;
      }
      v.play().catch(() => {});
    };
    if (v.readyState >= 1) jump();
    else v.addEventListener("loadedmetadata", jump, { once: true });
    return () => v.removeEventListener("loadedmetadata", jump);
  }, [refInfo, loopBeat]);

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v || !refInfo || !loopBeat) return;
    if (v.currentTime >= refInfo.end || v.currentTime < refInfo.start - 0.15) {
      v.currentTime = refInfo.start;
    }
  };

  if (!refInfo) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: "min(440px, 92vw)", gap: 10 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13 }}>
              <Film size={14} color="#ffe100" />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {template.name}
              </span>
            </div>
            <div className="hint">
              Source: {refInfo.label} • Beat {refInfo.start.toFixed(1)}s–{refInfo.end.toFixed(1)}s
            </div>
          </div>
          <button className="icon-btn" onClick={onClose}><X size={14} /></button>
        </div>

        <div
          style={{
            background: "#07080a",
            borderRadius: 8,
            overflow: "hidden",
            border: "1px solid #2b303c",
            display: "flex",
            justifyContent: "center",
            maxHeight: "58vh",
          }}
        >
          {videoErr ? (
            <div style={{ padding: 24, textAlign: "center" }} className="hint">
              Reference video could not load. Make sure the FastAPI backend is running so <code>{refInfo.videoUrl}</code> is served.
            </div>
          ) : (
            <video
              ref={videoRef}
              src={refInfo.videoUrl}
              controls
              playsInline
              muted
              loop={!loopBeat}
              onTimeUpdate={handleTimeUpdate}
              onError={() => setVideoErr(true)}
              style={{ maxHeight: "58vh", width: "100%", objectFit: "contain", background: "#000" }}
            />
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              className={loopBeat ? "active" : ""}
              onClick={() => {
                setLoopBeat(true);
                if (videoRef.current) {
                  videoRef.current.currentTime = refInfo.start;
                  videoRef.current.play().catch(() => {});
                }
              }}
            >
              <Repeat size={12} /> Beat Clip
            </button>
            <button
              className={!loopBeat ? "active" : ""}
              onClick={() => {
                setLoopBeat(false);
                if (videoRef.current) {
                  videoRef.current.play().catch(() => {});
                }
              }}
            >
              Full Video
            </button>
          </div>
          <button
            className="primary"
            onClick={() => {
              if (!isActive) onApply();
              onClose();
            }}
          >
            {isActive ? <><Check size={13} /> Done (Active)</> : "Apply to Beat"}
          </button>
        </div>
      </div>
    </div>
  );
};
