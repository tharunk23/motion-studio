import hashlib
import importlib.util
import json
import subprocess
from pathlib import Path
from typing import Dict, List, Optional
import numpy as np
from PIL import Image
from config import TRACKS_DIR
from services.cutout import remove_background, unload_cutout_models


def tracker_capabilities() -> Dict[str, bool]:
    """Check whether optional tracking libs exist WITHOUT installing anything."""
    return {
        "opencv": importlib.util.find_spec("cv2") is not None,
        "mediapipe": importlib.util.find_spec("mediapipe") is not None,
        "rembg": importlib.util.find_spec("rembg") is not None,
    }


def _clip_hash(video_path: Path) -> str:
    st = video_path.stat()
    raw = f"{video_path.name}|{st.st_size}|{int(st.st_mtime)}".encode("utf-8")
    return hashlib.sha1(raw).hexdigest()[:10]


def _estimate_face_box_np(rgb: np.ndarray) -> Dict[str, float]:
    """
    Zero-install CPU portrait/face-region estimator using skin-tone chrominance
    + upper-center portrait prior. Returns normalized {cx, cy, w, h} in [0..1].
    If opencv/mediapipe are installed later, those plug in seamlessly above this.
    """
    h, w, _ = rgb.shape
    arr = rgb.astype(np.float32)
    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]

    # Simple YCbCr skin likelihood (robust across studio & phone daylight)
    cb = 128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b
    cr = 128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b
    skin = ((cb >= 77) & (cb <= 127) & (cr >= 133) & (cr <= 173)).astype(np.float32)

    # Focus upper 70% of vertical frame where speaker face sits
    ys = np.linspace(0.0, 1.0, h)[:, None]
    xs = np.linspace(0.0, 1.0, w)[None, :]
    prior = np.exp(-(((xs - 0.5) ** 2) / 0.14 + ((ys - 0.36) ** 2) / 0.14))
    score = skin * prior

    total = float(np.sum(score))
    if total < 20.0:
        # Fallback to edge-energy upper-center portrait box
        gray = 0.299 * r + 0.587 * g + 0.114 * b
        edge = np.abs(np.diff(gray, axis=1, prepend=gray[:, :1])) + np.abs(np.diff(gray, axis=0, prepend=gray[:1, :]))
        score = edge * prior
        total = float(np.sum(score))
        if total < 1e-3:
            return {"cx": 0.5, "cy": 0.36, "w": 0.34, "h": 0.24, "conf": 0.25}

    cx = float(np.sum(score * xs) / total)
    cy = float(np.sum(score * ys) / total)
    vx = float(np.sum(score * ((xs - cx) ** 2)) / total)
    vy = float(np.sum(score * ((ys - cy) ** 2)) / total)
    bw = max(0.22, min(0.56, np.sqrt(max(vx, 0.002)) * 3.1))
    bh = max(0.16, min(0.42, np.sqrt(max(vy, 0.002)) * 3.4))
    return {
        "cx": round(max(0.2, min(0.8, cx)), 3),
        "cy": round(max(0.16, min(0.68, cy)), 3),
        "w": round(bw, 3),
        "h": round(bh, 3),
        "conf": 0.65,
    }


def detect_face_track(video_path: Path, sample_fps: float = 2.0, max_sec: float = 60.0) -> Dict:
    """
    Build & cache a normalized face-region track JSON for safe-zone caption placement,
    punch-in anchor between the eyes, and face-overlap QA auditing.
    Uses OpenCV Haar/YuNet if available; otherwise falls back to zero-install Pillow+NumPy.
    """
    TRACKS_DIR.mkdir(parents=True, exist_ok=True)
    cid = _clip_hash(video_path)
    cache_path = TRACKS_DIR / f"face_{cid}.json"
    if cache_path.exists():
        try:
            return json.loads(cache_path.read_text(encoding="utf-8"))
        except Exception:
            pass

    caps = tracker_capabilities()
    tmp_dir = TRACKS_DIR / f"tmp_face_{cid}"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    try:
        subprocess.run(
            [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-i", str(video_path),
                "-t", str(min(max_sec, 120.0)),
                "-vf", f"fps={sample_fps:.2f},scale=240:-2",
                str(tmp_dir / "f_%04d.jpg"),
            ],
            check=True,
            timeout=90,
        )
        frames = sorted(tmp_dir.glob("f_*.jpg"))
        samples: List[Dict] = []
        method = "numpy_skin_portrait"
        cascade = None
        if caps["opencv"]:
            try:
                import cv2  # type: ignore
                cascade_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
                cascade = cv2.CascadeClassifier(cascade_path)
                if not cascade.empty():
                    method = "opencv_haar"
                else:
                    cascade = None
            except Exception:
                cascade = None

        for idx, fp in enumerate(frames):
            t_sec = round(idx / max(0.25, sample_fps), 3)
            with Image.open(fp) as im:
                rgb = np.asarray(im.convert("RGB"))
            box: Optional[Dict[str, float]] = None
            if cascade is not None:
                try:
                    import cv2  # type: ignore
                    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
                    faces = cascade.detectMultiScale(gray, 1.12, 4, minSize=(28, 28))
                    if len(faces) > 0:
                        x, y, fw, fh = max(faces, key=lambda b: b[2] * b[3])
                        ih, iw = gray.shape
                        box = {
                            "cx": round((x + fw * 0.5) / iw, 3),
                            "cy": round((y + fh * 0.5) / ih, 3),
                            "w": round(fw / iw, 3),
                            "h": round(fh / ih, 3),
                            "conf": 0.92,
                        }
                except Exception:
                    box = None
            if box is None:
                box = _estimate_face_box_np(rgb)
            samples.append({"t": t_sec, **box})

        if not samples:
            samples = [{"t": 0.0, "cx": 0.5, "cy": 0.36, "w": 0.34, "h": 0.24, "conf": 0.2}]

        # Smooth median box for static/anchor decisions (eyes, chin safe line, punch-in center)
        med_cx = float(np.median([s["cx"] for s in samples]))
        med_cy = float(np.median([s["cy"] for s in samples]))
        med_w = float(np.median([s["w"] for s in samples]))
        med_h = float(np.median([s["h"] for s in samples]))
        chin_y = min(0.76, med_cy + med_h * 0.62)
        eyebrow_y = max(0.08, med_cy - med_h * 0.45)

        out = {
            "clipHash": cid,
            "method": method,
            "sampleFps": sample_fps,
            "medianBox": {
                "cx": round(med_cx, 3),
                "cy": round(med_cy, 3),
                "w": round(med_w, 3),
                "h": round(med_h, 3),
            },
            "eyebrowY": round(eyebrow_y, 3),
            "chinY": round(chin_y, 3),
            "samples": samples,
            "capabilities": caps,
        }
        cache_path.write_text(json.dumps(out, indent=2), encoding="utf-8")
        return out
    finally:
        for f in tmp_dir.glob("*"):
            f.unlink(missing_ok=True)
        try:
            tmp_dir.rmdir()
        except Exception:
            pass


def extract_speaker_cutout_still(
    video_path: Path,
    at_sec: float = 0.2,
    out_name: Optional[str] = None,
    use_rembg: bool = True,
    model_name: str = "u2net_human_seg",
) -> Path:
    """
    Extract one clean frame from the speaker clip (never modifying source) and optionally
    remove background using local CPU rembg so we can place the speaker in B&W in front
    of a big accent circle (or check hair/hand matte edges).
    """
    TRACKS_DIR.mkdir(parents=True, exist_ok=True)
    cid = _clip_hash(video_path)
    stem = out_name or f"speaker_{cid}_{int(round(at_sec * 10)):04d}"
    raw_png = TRACKS_DIR / f"{stem}_raw.png"
    cut_png = TRACKS_DIR / f"{stem}_cut.png"
    if use_rembg and cut_png.exists():
        return cut_png
    if not use_rembg and raw_png.exists():
        return raw_png

    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-ss", f"{max(0.0, at_sec):.3f}",
            "-i", str(video_path),
            "-frames:v", "1",
            str(raw_png),
        ],
        check=True,
        timeout=30,
    )
    if not use_rembg:
        return raw_png

    try:
        remove_background(raw_png, cut_png, model_name=model_name)
    except Exception:
        # Fallback cleanly to smaller silueta model if human_seg isn't cached offline
        remove_background(raw_png, cut_png, model_name="silueta")
    finally:
        unload_cutout_models()
    return cut_png


def build_speaker_matte_video(
    video_path: Path,
    start_sec: float = 0.0,
    duration_sec: float = 5.0,
    fps: int = 12,
    scale_w: int = 360,
    model_name: str = "silueta",
) -> Optional[Path]:
    """
    Build a cached grayscale alpha-matte MP4 using local rembg (zero new installs!)
    so moving talking-head clips can composite behind-the-head text/circles cleanly.
    Intended for short segments (e.g. 5s preview or speaker beats) on CPU laptops.
    """
    TRACKS_DIR.mkdir(parents=True, exist_ok=True)
    cid = _clip_hash(video_path)
    out_mask = TRACKS_DIR / f"matte_{cid}_{int(start_sec*10)}_{int(duration_sec*10)}_{fps}.mp4"
    if out_mask.exists() and out_mask.stat().st_size > 1000:
        return out_mask

    tmp_in = TRACKS_DIR / f"min_{cid}_{int(start_sec*10)}"
    tmp_out = TRACKS_DIR / f"mout_{cid}_{int(start_sec*10)}"
    tmp_in.mkdir(parents=True, exist_ok=True)
    tmp_out.mkdir(parents=True, exist_ok=True)
    try:
        subprocess.run(
            [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-ss", f"{max(0.0, start_sec):.3f}",
                "-i", str(video_path),
                "-t", f"{max(0.2, duration_sec):.3f}",
                "-vf", f"fps={fps},scale={scale_w}:-2",
                str(tmp_in / "f_%04d.png"),
            ],
            check=True,
            timeout=90,
        )
        frames = sorted(tmp_in.glob("f_*.png"))
        if not frames:
            return None
        from rembg import new_session, remove
        sess = new_session(model_name)
        for fp in frames:
            rgba_bytes = remove(fp.read_bytes(), session=sess, post_process_mask=True)
            from io import BytesIO
            with Image.open(BytesIO(rgba_bytes)) as im:
                alpha = im.convert("RGBA").split()[-1]
                alpha.save(tmp_out / fp.name)
        unload_cutout_models()

        subprocess.run(
            [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-framerate", str(fps),
                "-i", str(tmp_out / "f_%04d.png"),
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
                "-movflags", "+faststart",
                str(out_mask),
            ],
            check=True,
            timeout=90,
        )
        return out_mask if out_mask.exists() else None
    finally:
        for d in (tmp_in, tmp_out):
            for f in d.glob("*"):
                f.unlink(missing_ok=True)
            try:
                d.rmdir()
            except Exception:
                pass
