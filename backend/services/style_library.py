import json
import re
import subprocess
import uuid
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional
from config import STYLES_DIR

DEFAULT_HOUSE_STYLE = {
    "id": "printed_poster_red",
    "name": "Printed Poster (Red Accent)",
    "accentColor": "#C9182F",
    "lightBg": "#F4F1EA",
    "darkBg": "#0E0E10",
    "feeling": "serious and hopeful, like a printed poster",
    "captionStyle": "poster_beat",
    "fontFamily": "Montserrat",
    "fontWeight": 800,
    "captionSizePx": 74,
    "paceChangesPer10s": 4,
    "speakerMinRatio": 0.25,
    "lightRule": "one strong light from above, deep shadows",
    "colorRule": "black and white, with one small red detail in each",
    "grainLensRule": "35mm editorial grain, sharp 50mm lens feeling, matte print texture",
    "fiveRules": [
        "Three backgrounds only: light paper, black, and the single accent colour — never repeat two in a row.",
        "One picture per beat, swapping on the exact spoken key word (not before, not after).",
        "HOLD on heavy emotional lines; slow push-in only on moving/action lines.",
        "Speaker appears in B&W in front of one big accent circle at least 25% of the video, starting and ending on the same frame to loop.",
        "One plain sans-serif font, big accent key word, small surrounding words, never tilted, never on a face.",
    ],
    "beatToVisual": {
        "hook": "B&W speaker on accent circle, result/object moving immediately",
        "statement": "Concrete real-world photographable object on alternating bg",
        "personal": "Speaker's face unobstructed with quiet HOLD moment",
        "action": "Object with slow push-in (MOVE)",
        "repeat": "Reuse the exact same photograph when a word repeats",
    },
    "soundRules": [
        "Voice clear and on top at ~-14 LUFS, peaks under -1 dB.",
        "One quiet sound ONLY where something visibly happens — no whoosh on every cut.",
        "Short silence right before the most important personal line.",
    ],
    "neverDo": [
        "Never alter, add, or reorder what the speaker says.",
        "Never invent a number, logo, or quote.",
        "Never use abstract icons or symbols instead of real photographable objects.",
        "Never put captions on eyes, mouth, chin, or under Instagram's bottom 360px / right 150px controls.",
        "Never tilt text or slap a black box behind editorial captions.",
    ],
    "corrections": [],
    "updatedAt": "2026-12-31T12:00:00",
}


def _slug(name: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9_-]+", "_", name.strip().lower()).strip("_")
    return s[:48] or f"style_{uuid.uuid4().hex[:6]}"


def _render_style_md(data: Dict) -> str:
    lines = [
        f"# {data.get('name', data.get('id', 'Style'))}",
        "",
        f"- **Feeling:** {data.get('feeling', '')}",
        f"- **Accent colour:** `{data.get('accentColor', '#C9182F')}` | Light: `{data.get('lightBg', '#F4F1EA')}` | Dark: `{data.get('darkBg', '#0E0E10')}`",
        f"- **Captions:** `{data.get('captionStyle', 'poster_beat')}` · {data.get('fontFamily', 'Montserrat')} {data.get('fontWeight', 800)} · {data.get('captionSizePx', 74)}px on 1080×1920",
        f"- **Pace:** ~{data.get('paceChangesPer10s', 4)} changes per 10s · Speaker ≥ {int(float(data.get('speakerMinRatio', 0.25)) * 100)}%",
        f"- **Book Light:** {data.get('lightRule', '')}",
        f"- **Book Colours:** {data.get('colorRule', '')}",
        f"- **Book Grain / Lens:** {data.get('grainLensRule', '')}",
        "",
        "## Five Rules",
    ]
    for r in data.get("fiveRules") or []:
        lines.append(f"- {r}")
    lines += ["", "## Beat → Visual"]
    for k, v in (data.get("beatToVisual") or {}).items():
        lines.append(f"- **{k}:** {v}")
    lines += ["", "## Sound Rules"]
    for s in data.get("soundRules") or []:
        lines.append(f"- {s}")
    lines += ["", "## Never Do"]
    for n in data.get("neverDo") or []:
        lines.append(f"- {n}")
    if data.get("corrections"):
        lines += ["", "## Learned Corrections"]
        for c in data["corrections"]:
            lines.append(f"- [{c.get('at', '')}] ({c.get('time', 'general')}) {c.get('rule', '')}")
    return "\n".join(lines) + "\n"


def _ensure_default_style() -> None:
    STYLES_DIR.mkdir(parents=True, exist_ok=True)
    d = STYLES_DIR / DEFAULT_HOUSE_STYLE["id"]
    if not (d / "style.json").exists():
        save_style(DEFAULT_HOUSE_STYLE)


def list_styles() -> List[Dict]:
    _ensure_default_style()
    items: List[Dict] = []
    for p in sorted(STYLES_DIR.iterdir()):
        jf = p / "style.json"
        if p.is_dir() and jf.exists():
            try:
                data = json.loads(jf.read_text(encoding="utf-8"))
                md_file = p / "STYLE.md"
                data["markdown"] = md_file.read_text(encoding="utf-8") if md_file.exists() else _render_style_md(data)
                items.append(data)
            except Exception:
                continue
    return items


def get_style(style_id: str) -> Optional[Dict]:
    _ensure_default_style()
    jf = STYLES_DIR / _slug(style_id) / "style.json"
    if not jf.exists():
        return None
    data = json.loads(jf.read_text(encoding="utf-8"))
    md_file = jf.parent / "STYLE.md"
    data["markdown"] = md_file.read_text(encoding="utf-8") if md_file.exists() else _render_style_md(data)
    return data


def save_style(payload: Dict) -> Dict:
    STYLES_DIR.mkdir(parents=True, exist_ok=True)
    sid = _slug(str(payload.get("id") or payload.get("name") or "custom_style"))
    folder = STYLES_DIR / sid
    folder.mkdir(parents=True, exist_ok=True)
    merged = {
        **DEFAULT_HOUSE_STYLE,
        **payload,
        "id": sid,
        "updatedAt": datetime.now().isoformat(timespec="seconds"),
    }
    merged.pop("markdown", None)
    md = _render_style_md(merged)
    (folder / "style.json").write_text(json.dumps(merged, indent=2), encoding="utf-8")
    (folder / "STYLE.md").write_text(md, encoding="utf-8")
    return {**merged, "markdown": md}


def append_style_rule(style_id: str, time_ref: str, note: str, add_to_never: bool = False) -> Dict:
    """Implements Prompt 3 ('Fix one thing -> add the rule to my style file so it does not happen again')."""
    existing = get_style(style_id) or dict(DEFAULT_HOUSE_STYLE)
    rule = note.strip()
    if not rule:
        raise ValueError("Rule text cannot be empty.")
    corrections = list(existing.get("corrections") or [])
    corrections.append({
        "at": datetime.now().isoformat(timespec="seconds"),
        "time": time_ref.strip() or "general",
        "rule": rule,
    })
    existing["corrections"] = corrections
    if add_to_never:
        nevers = list(existing.get("neverDo") or [])
        if rule not in nevers:
            nevers.append(rule)
        existing["neverDo"] = nevers
    return save_style(existing)


def extract_reference_opening_sheet(video_path: Path, ref_id: Optional[str] = None) -> Dict:
    """
    Matches GUIDE.md & taste/SKILL.md:
    ffmpeg -i reference/example.mp4 -vf "fps=4,scale=240:-2,tile=5x4" -frames:v 1 opening.jpg
    """
    STYLES_DIR.mkdir(parents=True, exist_ok=True)
    rid = _slug(ref_id or video_path.stem)
    out_dir = STYLES_DIR / "_references"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_jpg = out_dir / f"{rid}_opening.jpg"
    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(video_path),
            "-t", "5",
            "-vf", "fps=4,scale=240:-2,tile=5x4",
            "-frames:v", "1",
            str(out_jpg),
        ],
        check=True,
        timeout=60,
    )
    return {
        "refId": rid,
        "sheetUrl": f"/media/styles/_references/{out_jpg.name}",
        "intervalSec": 0.25,
        "frames": 20,
    }
