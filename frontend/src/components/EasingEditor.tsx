import React, { useRef } from "react";
import { easingLabel, easingToBezier, evaluateEasing, NAMED_EASINGS } from "../engine/easing";
import type { EasingValue } from "../types/scene";

interface Props {
  value: EasingValue;
  onChange: (next: EasingValue) => void;
  onCopy?: () => void;
  onPaste?: () => void;
  canPaste?: boolean;
}

export const EasingEditor: React.FC<Props> = ({ value, onChange, onCopy, onPaste, canPaste }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragging = useRef<1 | 2 | null>(null);
  const [x1, y1, x2, y2] = easingToBezier(value);

  const W = 152, H = 98, PAD = 14;
  const toSvg = (x: number, y: number) => ({
    sx: PAD + x * (W - PAD * 2),
    sy: H - PAD - y * (H - PAD * 2),
  });
  const fromEvent = (e: React.PointerEvent) => {
    const rect = svgRef.current!.getBoundingClientRect();
    const nx = (e.clientX - rect.left - PAD) / (W - PAD * 2);
    const ny = (H - PAD - (e.clientY - rect.top)) / (H - PAD * 2);
    return [
      Number(Math.max(0, Math.min(1, nx)).toFixed(2)),
      Number(Math.max(-0.4, Math.min(1.6, ny)).toFixed(2)),
    ] as [number, number];
  };

  const p0 = toSvg(0, 0);
  const p1 = toSvg(x1, y1);
  const p2 = toSvg(x2, y2);
  const p3 = toSvg(1, 1);

  // Sample non-bezier curves (Bounce, Elastic, Hold) accurately so the graph preview matches playback!
  const isSpecial = value === "bounce" || value === "elastic" || value === "hold";
  const curveD = isSpecial
    ? Array.from({ length: 41 }, (_, i) => {
        const tx = i / 40;
        const ty = evaluateEasing(value, tx);
        const pt = toSvg(tx, ty);
        return `${i === 0 ? "M" : "L"} ${pt.sx.toFixed(1)} ${pt.sy.toFixed(1)}`;
      }).join(" ")
    : `M ${p0.sx} ${p0.sy} C ${p1.sx} ${p1.sy}, ${p2.sx} ${p2.sy}, ${p3.sx} ${p3.sy}`;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <svg
          ref={svgRef}
          width={W}
          height={H}
          style={{ background: "#0d0e11", border: "1px solid #2e3340", borderRadius: 6, touchAction: "none", flexShrink: 0 }}
          onPointerMove={(e) => {
            if (!dragging.current) return;
            const [nx, ny] = fromEvent(e);
            if (dragging.current === 1) onChange([nx, ny, x2, y2]);
            else onChange([x1, y1, nx, ny]);
          }}
          onPointerUp={() => { dragging.current = null; }}
        >
          <rect x={PAD} y={PAD} width={W - PAD * 2} height={H - PAD * 2} fill="none" stroke="#252933" />
          <line x1={p0.sx} y1={p0.sy} x2={p3.sx} y2={p3.sy} stroke="#2a2f3a" strokeDasharray="3 3" />
          {!isSpecial && (
            <>
              <line x1={p0.sx} y1={p0.sy} x2={p1.sx} y2={p1.sy} stroke="#3b82f6" strokeWidth={1.2} />
              <line x1={p3.sx} y1={p3.sy} x2={p2.sx} y2={p2.sy} stroke="#ffe100" strokeWidth={1.2} />
            </>
          )}
          <path d={curveD} fill="none" stroke="#f2f4f8" strokeWidth={2.2} />
          {!isSpecial && (
            <>
              <circle cx={p1.sx} cy={p1.sy} r={5} fill="#3b82f6" style={{ cursor: "grab" }} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); dragging.current = 1; }} />
              <circle cx={p2.sx} cy={p2.sy} r={5} fill="#ffe100" style={{ cursor: "grab" }} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); dragging.current = 2; }} />
            </>
          )}
        </svg>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1 }}>
          <span className="hint" style={{ fontFamily: "JetBrains Mono, monospace", fontSize: 10 }}>
            {easingLabel(value)}
          </span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
            {NAMED_EASINGS.map((ne) => (
              <button
                key={ne.id}
                style={{ padding: "2px 5px", fontSize: 9.5 }}
                className={value === ne.id ? "active" : ""}
                onClick={() => onChange(ne.id)}
              >
                {ne.label}
              </button>
            ))}
          </div>
          {(onCopy || onPaste) && (
            <div style={{ display: "flex", gap: 4, marginTop: 2 }}>
              {onCopy && <button style={{ padding: "2px 6px", fontSize: 9.5 }} onClick={onCopy}>Copy Curve</button>}
              {onPaste && <button style={{ padding: "2px 6px", fontSize: 9.5 }} disabled={!canPaste} onClick={onPaste}>Paste Curve</button>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
