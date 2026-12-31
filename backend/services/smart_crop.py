from pathlib import Path
from typing import Dict
import numpy as np
from PIL import Image


def find_focal_point(image_path: Path) -> Dict[str, float]:
    """
    Lightweight pure Pillow + NumPy edge-energy saliency focal-point detector.
    Returns normalized (fx, fy) in [0.15, 0.85] for smart aspect-ratio reframing.
    """
    with Image.open(image_path) as im:
        rgb = im.convert("RGB")
        # Downscale cleanly for fast deterministic computation
        rgb.thumbnail((256, 256))
        arr = np.asarray(rgb, dtype=np.float32)

    h, w, _ = arr.shape
    if h < 4 or w < 4:
        return {"fx": 0.5, "fy": 0.42}

    gray = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]
    gx = np.abs(np.diff(gray, axis=1, prepend=gray[:, :1]))
    gy = np.abs(np.diff(gray, axis=0, prepend=gray[:1, :]))
    edge = gx + gy

    # Light skin/warmth + center-upper portrait prior so talking heads stay centered
    ys = np.linspace(0.0, 1.0, h)[:, None]
    xs = np.linspace(0.0, 1.0, w)[None, :]
    center_prior = np.exp(-(((xs - 0.5) ** 2) / 0.18 + ((ys - 0.40) ** 2) / 0.22))
    weight = edge * (0.55 + 0.45 * center_prior)

    total = float(np.sum(weight))
    if total <= 1e-5:
        return {"fx": 0.5, "fy": 0.42}

    fx = float(np.sum(weight * xs) / total)
    fy = float(np.sum(weight * ys) / total)
    return {
        "fx": round(max(0.15, min(0.85, fx)), 3),
        "fy": round(max(0.15, min(0.85, fy)), 3),
    }
