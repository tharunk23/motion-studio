import json
import shutil
import subprocess
import uuid
from pathlib import Path
from typing import Dict, List, Optional
from PIL import Image, ImageDraw, ImageFont
from config import EXPORTS_DIR, TEMP_DIR


def _load_font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
        r"C:\Windows\Fonts\segoeuib.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\calibrib.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ]
    for fp in candidates:
        if Path(fp).exists():
            try:
                return ImageFont.truetype(fp, size)
            except Exception:
                continue
    return ImageFont.load_default()


def _probe_video(path: Path) -> Dict:
    info = {"duration": 0.0, "width": 1080, "height": 1920, "hasAudio": False, "fps": 30.0}
    if not shutil.which("ffprobe") or not path.exists():
        return info
    try:
        raw = subprocess.check_output(
            [
                "ffprobe", "-v", "error",
                "-show_entries", "format=duration:stream=codec_type,width,height,r_frame_rate",
                "-of", "json", str(path),
            ],
            text=True, timeout=15,
        )
        data = json.loads(raw)
        info["duration"] = round(float((data.get("format") or {}).get("duration") or 0.0), 3)
        for st in data.get("streams") or []:
            if st.get("codec_type") == "video":
                info["width"] = int(st.get("width") or info["width"])
                info["height"] = int(st.get("height") or info["height"])
                fr = str(st.get("r_frame_rate") or "30/1")
                if "/" in fr:
                    a, b = fr.split("/", 1)
                    if float(b) > 0:
                        info["fps"] = round(float(a) / float(b), 2)
            elif st.get("codec_type") == "audio":
                info["hasAudio"] = True
    except Exception:
        pass
    return info


def _build_overlay_png(
    out_png: Path,
    headline: str,
    layout: str,
    raw_label_pos: tuple[int, int],
    edited_label_pos: tuple[int, int],
    width: int = 1080,
    height: int = 1920,
    accent: str = "#C9182F",
) -> None:
    """Render headline + exact 'RAW' / 'EDITED' labels via Pillow (fontconfig-independent on Windows!)."""
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Top headline from frame 0 (safe below top edge, centered, plain bold sans)
    head_text = (headline or "").strip()
    if head_text:
        f_head = _load_font(54, bold=True)
        # Word-wrap cleanly to fit within 960px
        words = head_text.split()
        lines: List[str] = []
        cur = ""
        for w in words:
            cand = f"{cur} {w}".strip()
            bb = draw.textbbox((0, 0), cand, font=f_head)
            if bb[2] - bb[0] <= 940 or not cur:
                cur = cand
            else:
                lines.append(cur)
                cur = w
        if cur:
            lines.append(cur)
        lines = lines[:2]
        y_cur = 86 if layout == "side_by_side" else 74
        for ln in lines:
            bb = draw.textbbox((0, 0), ln, font=f_head)
            tw = bb[2] - bb[0]
            tx = (width - tw) // 2
            draw.text((tx, y_cur), ln, font=f_head, fill=(245, 245, 245, 255))
            y_cur += (bb[3] - bb[1]) + 14

    f_lbl = _load_font(30, bold=True)

    # RAW label — exact word "RAW", nothing else
    rx, ry = raw_label_pos
    draw.text((rx, ry), "RAW", font=f_lbl, fill=(200, 204, 212, 245))

    # EDITED label — exact word "EDITED", nothing else (small accent dot optional? No: label RAW and EDITED, nothing else!)
    ex, ey = edited_label_pos
    r_hex = accent.lstrip("#")
    ac_col = (245, 245, 245, 255)
    if len(r_hex) == 6:
        try:
            ac_col = (int(r_hex[0:2], 16), int(r_hex[2:4], 16), int(r_hex[4:6], 16), 255)
        except Exception:
            pass
    draw.text((ex, ey), "EDITED", font=f_lbl, fill=ac_col)

    img.save(out_png)


def _compute_geometry(layout: str) -> Dict:
    """
    1080x1920 plain dark background layout where:
    - EDITED is BIG (hero)
    - RAW is smaller beside or under it, ALWAYS shown in full (uncropped via decrease+pad)
    """
    if layout == "side_by_side":
        # EDITED big on right (640x1138), RAW smaller full uncropped on left (360x640 centered vertically)
        return {
            "edited": {"x": 408, "y": 330, "w": 640, "h": 1138},
            "raw": {"x": 32, "y": 580, "w": 348, "h": 618},
            "edited_lbl": (408, 286),
            "raw_lbl": (32, 536),
        }
    # Default: stacked (EDITED big on top 660x1174, RAW smaller full uncropped below 340x480)
    return {
        "edited": {"x": 210, "y": 240, "w": 660, "h": 1174},
        "raw": {"x": 330, "y": 1480, "w": 420, "h": 360},
        "edited_lbl": (210, 198),
        "raw_lbl": (330, 1438),
    }


def _build_ffmpeg_filter(geom: Dict, edited_dur: float) -> str:
    ed = geom["edited"]
    rw = geom["raw"]
    return (
        f"color=c=#0D0D10:s=1080x1920:r=30:d={edited_dur:.3f}[bg];"
        f"[0:v]scale={rw['w']}:{rw['h']}:force_original_aspect_ratio=decrease,"
        f"pad={rw['w']}:{rw['h']}:(ow-iw)/2:(oh-ih)/2:color=#141418,setsar=1[raw_v];"
        f"[1:v]scale={ed['w']}:{ed['h']}:force_original_aspect_ratio=decrease,"
        f"pad={ed['w']}:{ed['h']}:(ow-iw)/2:(oh-ih)/2:color=#0D0D10,setsar=1[ed_v];"
        f"[bg][raw_v]overlay={rw['x']}:{rw['y']}:shortest=0[s1];"
        f"[s1][ed_v]overlay={ed['x']}:{ed['y']}:shortest=0[s2];"
        f"[s2][2:v]overlay=0:0:shortest=0[vout]"
    )


def render_compare_reel(
    raw_path: Path,
    edited_path: Path,
    headline: str = "",
    layout: str = "stacked",
    accent: str = "#C9182F",
    preview_only: bool = True,
) -> Dict:
    """
    Stage 5: Build a 1080x1920 RAW vs EDITED comparison reel.
    - Full uncropped RAW clip + big EDITED video
    - Labels: RAW and EDITED only
    - Headline on screen from frame 0
    - Audio from EDITED version ONLY
    - If preview_only=True, extracts 3 sync-check still frames (start, middle, end)
      and stops BEFORE rendering the full MP4.
    """
    if not shutil.which("ffmpeg"):
        raise RuntimeError("FFmpeg is required for RAW vs EDITED export.")
    if not raw_path.exists():
        raise FileNotFoundError(f"RAW clip not found: {raw_path}")
    if not edited_path.exists():
        raise FileNotFoundError(f"EDITED clip not found: {edited_path}")

    raw_info = _probe_video(raw_path)
    ed_info = _probe_video(edited_path)
    dur = max(0.5, ed_info["duration"] or raw_info["duration"] or 5.0)
    dur_diff = round(abs((raw_info["duration"] or 0.0) - (ed_info["duration"] or 0.0)), 3)

    geom = _compute_geometry(layout)
    job_id = f"cmp_{uuid.uuid4().hex[:8]}"
    ov_png = TEMP_DIR / f"{job_id}_overlay.png"
    _build_overlay_png(
        ov_png,
        headline=headline,
        layout=layout,
        raw_label_pos=geom["raw_lbl"],
        edited_label_pos=geom["edited_lbl"],
        accent=accent,
    )

    f_complex = _build_ffmpeg_filter(geom, dur)
    sync_checks = [
        ("start", min(0.15, dur * 0.05)),
        ("middle", dur * 0.5),
        ("end", max(0.0, dur - 0.15)),
    ]

    try:
        if preview_only:
            out_dir = EXPORTS_DIR / f"{job_id}_stills"
            out_dir.mkdir(parents=True, exist_ok=True)
            stills: List[Dict] = []
            for label, ts in sync_checks:
                out_jpg = out_dir / f"{label}.jpg"
                cmd = [
                    "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                    "-ss", f"{ts:.3f}", "-i", str(raw_path),
                    "-ss", f"{ts:.3f}", "-i", str(edited_path),
                    "-i", str(ov_png),
                    "-filter_complex", (
                        f"color=c=#0D0D10:s=1080x1920:d=1[bg];"
                        f"[0:v]scale={geom['raw']['w']}:{geom['raw']['h']}:force_original_aspect_ratio=decrease,"
                        f"pad={geom['raw']['w']}:{geom['raw']['h']}:(ow-iw)/2:(oh-ih)/2:color=#141418,setsar=1[raw_v];"
                        f"[1:v]scale={geom['edited']['w']}:{geom['edited']['h']}:force_original_aspect_ratio=decrease,"
                        f"pad={geom['edited']['w']}:{geom['edited']['h']}:(ow-iw)/2:(oh-ih)/2:color=#0D0D10,setsar=1[ed_v];"
                        f"[bg][raw_v]overlay={geom['raw']['x']}:{geom['raw']['y']}[s1];"
                        f"[s1][ed_v]overlay={geom['edited']['x']}:{geom['edited']['y']}[s2];"
                        f"[s2][2:v]overlay=0:0[vout]"
                    ),
                    "-map", "[vout]", "-frames:v", "1", "-q:v", "2", str(out_jpg),
                ]
                subprocess.run(cmd, check=True, timeout=45)
                stills.append({
                    "label": label,
                    "t": round(ts, 2),
                    "url": f"/media/exports/{out_dir.name}/{out_jpg.name}",
                })
            return {
                "jobId": job_id,
                "mode": "preview",
                "layout": layout,
                "headline": headline,
                "rawDuration": raw_info["duration"],
                "editedDuration": ed_info["duration"],
                "durationDeltaSec": dur_diff,
                "syncWarning": (
                    f"RAW ({raw_info['duration']:.2f}s) and EDITED ({ed_info['duration']:.2f}s) differ by {dur_diff:.2f}s — verify mouth movement sync!"
                    if dur_diff > 0.25 else None
                ),
                "stills": stills,
            }

        out_mp4 = EXPORTS_DIR / f"{job_id}.mp4"
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(raw_path),
            "-i", str(edited_path),
            "-loop", "1", "-i", str(ov_png),
            "-filter_complex", f_complex,
            "-map", "[vout]",
        ]
        if ed_info["hasAudio"]:
            cmd += ["-map", "1:a:0", "-c:a", "aac", "-b:a", "192k", "-ar", "48000"]
        cmd += [
            "-t", f"{dur:.3f}",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
            "-movflags", "+faststart",
            str(out_mp4),
        ]
        subprocess.run(cmd, check=True, timeout=300)

        # Also extract 3 quick sync verification stills from the rendered MP4
        stills_dir = EXPORTS_DIR / f"{job_id}_sync"
        stills_dir.mkdir(parents=True, exist_ok=True)
        stills = []
        for label, ts in sync_checks:
            s_jpg = stills_dir / f"{label}.jpg"
            subprocess.run(
                [
                    "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                    "-ss", f"{ts:.3f}", "-i", str(out_mp4),
                    "-frames:v", "1", "-q:v", "2", str(s_jpg),
                ],
                check=True, timeout=30,
            )
            stills.append({"label": label, "t": round(ts, 2), "url": f"/media/exports/{stills_dir.name}/{s_jpg.name}"})

        return {
            "jobId": job_id,
            "mode": "render",
            "layout": layout,
            "headline": headline,
            "downloadUrl": f"/api/export/download/{out_mp4.name}",
            "mediaUrl": f"/media/exports/{out_mp4.name}",
            "filename": out_mp4.name,
            "sizeBytes": out_mp4.stat().st_size,
            "duration": dur,
            "durationDeltaSec": dur_diff,
            "stills": stills,
        }
    finally:
        ov_png.unlink(missing_ok=True)
