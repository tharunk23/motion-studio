import array
import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Dict, List, Optional
import numpy as np

FILLER_WORDS = {
    "um", "uh", "erm", "er", "ah", "hmm", "mm", "uhh", "umm",
}


def detect_silences(
    audio_path: Path,
    noise_db: float = -32.0,
    min_silence_dur: float = 0.45,
) -> List[Dict[str, float]]:
    """Use FFmpeg silencedetect to find dead-air intervals in an audio/video file."""
    if not shutil.which("ffmpeg") or not audio_path.exists():
        return []
    cmd = [
        "ffmpeg", "-hide_banner", "-nostats",
        "-i", str(audio_path),
        "-af", f"silencedetect=noise={noise_db}dB:d={min_silence_dur:.2f}",
        "-f", "null", "-",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    log = (res.stderr or "") + "\n" + (res.stdout or "")
    silences: List[Dict[str, float]] = []
    current_start: Optional[float] = None
    for line in log.splitlines():
        ms = re.search(r"silence_start:\s*([0-9.]+)", line)
        if ms:
            current_start = float(ms.group(1))
            continue
        me = re.search(r"silence_end:\s*([0-9.]+)", line)
        if me and current_start is not None:
            end_t = float(me.group(1))
            if end_t > current_start:
                silences.append({"start": round(current_start, 3), "end": round(end_t, 3)})
            current_start = None
    return silences


def build_rough_cut(
    audio_path: Path,
    total_duration: float,
    words: Optional[List[Dict]] = None,
    noise_db: float = -32.0,
    min_silence_dur: float = 0.45,
    padding: float = 0.08,
    remove_fillers: bool = True,
) -> Dict:
    """
    Build tight jump-cut keep ranges by subtracting silence intervals and optional filler words.
    Returns `keeps`, `removed`, `savedSeconds`, and `newDuration`.
    """
    silences = detect_silences(audio_path, noise_db=noise_db, min_silence_dur=min_silence_dur)
    cuts: List[List[float]] = []

    for s in silences:
        cs = s["start"] + padding
        ce = s["end"] - padding
        if ce - cs > 0.12:
            cuts.append([max(0.0, cs), min(total_duration, ce)])

    removed_fillers: List[Dict] = []
    if remove_fillers and words:
        for w in words:
            tok = re.sub(r"[^a-zA-Z]", "", str(w.get("word", ""))).lower()
            if tok in FILLER_WORDS:
                ws = max(0.0, float(w.get("start", 0.0)) - 0.03)
                we = min(total_duration, float(w.get("end", 0.0)) + 0.03)
                if we > ws:
                    cuts.append([ws, we])
                    removed_fillers.append({"word": tok, "start": round(ws, 3), "end": round(we, 3)})

    # Merge overlapping cut intervals
    cuts.sort(key=lambda x: x[0])
    merged_cuts: List[List[float]] = []
    for cs, ce in cuts:
        if not merged_cuts or cs > merged_cuts[-1][1] + 0.04:
            merged_cuts.append([cs, ce])
        else:
            merged_cuts[-1][1] = max(merged_cuts[-1][1], ce)

    keeps: List[Dict[str, float]] = []
    cursor = 0.0
    out_cursor = 0.0
    for cs, ce in merged_cuts:
        if cs - cursor > 0.12:
            dur = round(cs - cursor, 3)
            keeps.append({
                "sourceStart": round(cursor, 3),
                "sourceEnd": round(cs, 3),
                "start": round(out_cursor, 3),
                "end": round(out_cursor + dur, 3),
            })
            out_cursor += dur
        cursor = max(cursor, ce)

    if total_duration - cursor > 0.12:
        dur = round(total_duration - cursor, 3)
        keeps.append({
            "sourceStart": round(cursor, 3),
            "sourceEnd": round(total_duration, 3),
            "start": round(out_cursor, 3),
            "end": round(out_cursor + dur, 3),
        })
        out_cursor += dur

    if not keeps:
        keeps = [{"sourceStart": 0.0, "sourceEnd": round(total_duration, 3), "start": 0.0, "end": round(total_duration, 3)}]
        out_cursor = total_duration

    return {
        "originalDuration": round(total_duration, 3),
        "newDuration": round(out_cursor, 3),
        "savedSeconds": round(max(0.0, total_duration - out_cursor), 3),
        "silenceCount": len(silences),
        "fillerCount": len(removed_fillers),
        "removedFillers": removed_fillers,
        "keeps": keeps,
    }


def detect_beats(audio_path: Path, min_gap: float = 0.28, max_beats: int = 240) -> Dict:
    """
    Lightweight onset-energy beat detector using FFmpeg mono PCM + NumPy.
    Returns estimated BPM and normalized beat timestamps (seconds).
    """
    if not shutil.which("ffmpeg") or not audio_path.exists():
        return {"bpm": 0.0, "beats": []}

    sr = 11025
    raw = subprocess.check_output(
        ["ffmpeg", "-v", "error", "-i", str(audio_path), "-ac", "1", "-ar", str(sr), "-f", "s16le", "-"],
        timeout=30,
    )
    samples = np.frombuffer(raw[: len(raw) - (len(raw) % 2)], dtype=np.int16).astype(np.float32)
    if samples.size < sr // 2:
        return {"bpm": 0.0, "beats": []}

    samples /= 32768.0
    hop = 512
    n_frames = samples.size // hop
    if n_frames < 8:
        return {"bpm": 0.0, "beats": []}

    frames = samples[: n_frames * hop].reshape(n_frames, hop)
    energy = np.sqrt(np.mean(frames ** 2, axis=1) + 1e-12)
    # Positive spectral/energy flux emphasizes percussion hits & transient starts
    flux = np.maximum(0.0, np.diff(energy, prepend=energy[0]))
    smooth_win = 16
    local_mean = np.convolve(flux, np.ones(smooth_win) / smooth_win, mode="same")
    local_std = np.sqrt(np.maximum(0.0, np.convolve((flux - local_mean) ** 2, np.ones(smooth_win) / smooth_win, mode="same")))
    thresh = local_mean + 1.35 * local_std + 0.008

    beats: List[float] = []
    last_t = -min_gap
    frame_dur = hop / sr
    for idx in range(1, n_frames - 1):
        val = flux[idx]
        if val > thresh[idx] and val >= flux[idx - 1] and val >= flux[idx + 1]:
            t = idx * frame_dur
            if t - last_t >= min_gap:
                beats.append(round(float(t), 3))
                last_t = t
                if len(beats) >= max_beats:
                    break

    bpm = 0.0
    if len(beats) >= 3:
        intervals = np.diff(np.array(beats))
        valid = intervals[(intervals >= 0.28) & (intervals <= 1.2)]
        if valid.size > 0:
            bpm = round(float(60.0 / np.median(valid)), 1)

    return {"bpm": bpm, "beats": beats}
