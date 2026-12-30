import React, { useState } from "react";
import { ChevronDown, ChevronRight, RotateCcw } from "lucide-react";

interface Props {
  title: React.ReactNode;
  defaultOpen?: boolean;
  onReset?: () => void;
  right?: React.ReactNode;
  children: React.ReactNode;
}

export const CollapsibleSection: React.FC<Props> = ({
  title,
  defaultOpen = true,
  onReset,
  right,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="section" style={{ gap: open ? 8 : 0, padding: open ? 10 : "7px 10px" }}>
      <div
        className="section-title"
        style={{ cursor: "pointer", userSelect: "none" }}
        onClick={() => setOpen((o) => !o)}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          {title}
        </span>
        <span
          style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
          onClick={(e) => e.stopPropagation()}
        >
          {right}
          {onReset && (
            <button
              className="icon-btn"
              title="Reset section"
              style={{ padding: "2px 4px", border: "none", background: "transparent" }}
              onClick={onReset}
            >
              <RotateCcw size={10} />
            </button>
          )}
        </span>
      </div>
      {open && children}
    </div>
  );
};
