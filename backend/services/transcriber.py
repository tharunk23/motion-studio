import gc
import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Dict, List, Optional, Tuple
import numpy as np
from config import WHISPER_BEAM_SIZE, WHISPER_COMPUTE_TYPE, WHISPER_MODEL, WHISPER_THREADS

_whisper_model = None
_whisper_model_name = None


def _decode_audio_ffmpeg(audio_path: Path, sample_rate: int = 16000) -> np.ndarray:
    """
    Decode any audio/video file to mono float32 PCM at 16kHz using FFmpeg.
    Bypasses faster-whisper's PyAV call (av>=19 removed metadata_errors arg).
    """
    if not shutil.which("ffmpeg"):
        raise RuntimeError("FFmpeg is required to decode audio.")
    raw = subprocess.check_output(
        [
            "ffmpeg", "-v", "error",
            "-i", str(audio_path),
            "-vn", "-ac", "1", "-ar", str(sample_rate),
            "-f", "f32le", "-",
        ],
        timeout=180,
    )
    if not raw:
        raise RuntimeError("Decoded audio stream is empty.")
    return np.frombuffer(raw[: len(raw) - (len(raw) % 4)], dtype=np.float32).copy()

def unload_whisper() -> None:
    """Free Whisper RAM before launching rembg or FFmpeg export on 16GB laptops."""
    global _whisper_model, _whisper_model_name
    if _whisper_model is not None:
        del _whisper_model
        _whisper_model = None
        _whisper_model_name = None
        gc.collect()

def _get_whisper_model(model_size: Optional[str] = None):
    global _whisper_model, _whisper_model_name
    target = model_size or WHISPER_MODEL
    if _whisper_model is not None and _whisper_model_name == target:
        return _whisper_model
    unload_whisper()
    from faster_whisper import WhisperModel
    _whisper_model = WhisperModel(
        target,
        device="cpu",
        compute_type=WHISPER_COMPUTE_TYPE,
        cpu_threads=WHISPER_THREADS,
    )
    _whisper_model_name = target
    return _whisper_model

def transcribe_audio(audio_path: Path, model_size: Optional[str] = None) -> Dict:
    model = _get_whisper_model(model_size)
    audio_pcm = _decode_audio_ffmpeg(audio_path, sample_rate=16000)
    segments_gen, info = model.transcribe(
        audio_pcm,
        language="en",
        beam_size=WHISPER_BEAM_SIZE,
        word_timestamps=True,
        vad_filter=True,
        condition_on_previous_text=False,
    )
    cues: List[Dict] = []
    all_text_parts: List[str] = []
    for seg in segments_gen:
        words = []
        if seg.words:
            for w in seg.words:
                cleaned = w.word.strip()
                if cleaned:
                    words.append({
                        "word": cleaned,
                        "start": round(float(w.start), 3),
                        "end": round(float(w.end), 3),
                    })
        text = seg.text.strip()
        if not text:
            continue
        all_text_parts.append(text)
        cues.append({
            "text": text,
            "start": round(float(seg.start), 3),
            "end": round(float(seg.end), 3),
            "words": words,
        })
    duration = round(float(getattr(info, "duration", 0.0) or (cues[-1]["end"] if cues else 6.0)), 3)
    return {
        "duration": duration,
        "language": getattr(info, "language", "en"),
        "text": " ".join(all_text_parts),
        "cues": cues,
    }

def _parse_ts(ts: str) -> float:
    ts = ts.strip().replace(",", ".")
    parts = ts.split(":")
    if len(parts) == 3:
        return int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])
    if len(parts) == 2:
        return int(parts[0]) * 60 + float(parts[1])
    return float(parts[0])

def parse_transcript_text(raw: str, filename: str = "") -> Tuple[List[Dict], float]:
    """Parses SRT, VTT, YouTube JSON transcripts, timestamped lines, or plain English text."""
    text = raw.strip()
    if not text:
        return [], 0.0

    ext = Path(filename).suffix.lower() if filename else ""

    # 1. JSON (e.g. youtube-transcript-api dump)
    if ext == ".json" or text.startswith("[") or text.startswith("{"):
        try:
            data = json.loads(text)
            items = data.get("events", data.get("cues", data)) if isinstance(data, dict) else data
            cues = []
            if isinstance(items, list):
                for item in items:
                    if not isinstance(item, dict):
                        continue
                    line = item.get("text") or item.get("utf8") or ""
                    if not line and "segs" in item:
                        line = "".join(s.get("utf8", "") for s in item["segs"])
                    line = line.replace("\n", " ").strip()
                    if not line:
                        continue
                    start = float(item.get("start", item.get("tStartMs", 0) / 1000.0))
                    if "end" in item:
                        end = float(item["end"])
                    elif "duration" in item:
                        end = start + float(item["duration"])
                    elif "dDurationMs" in item:
                        end = start + float(item["dDurationMs"]) / 1000.0
                    else:
                        end = start + max(1.8, len(line.split()) * 0.42)
                    cues.append({"text": line, "start": round(start, 3), "end": round(end, 3), "words": []})
            if cues:
                return cues, round(cues[-1]["end"], 3)
        except Exception:
            pass

    # 2. SRT / VTT cue blocks
    if "-->" in text:
        pattern = re.compile(
            r"(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})[^\n]*\n([\s\S]*?)(?=\n\s*\n|\Z)"
        )
        cues = []
        for m in pattern.finditer(text):
            start = _parse_ts(m.group(1))
            end = _parse_ts(m.group(2))
            body = re.sub(r"<[^>]+>", "", m.group(3))
            body = " ".join(line.strip() for line in body.splitlines() if line.strip())
            if body:
                cues.append({"text": body, "start": round(start, 3), "end": round(max(end, start + 0.8), 3), "words": []})
        if cues:
            return cues, round(cues[-1]["end"], 3)

    # 3. YouTube-style inline timestamps: "0:04 Every cut is a decision" or "[00:12] ..."
    inline_re = re.compile(r"^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+(.+)$")
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    matched = []
    for l in lines:
        m = inline_re.match(l)
        if m:
            matched.append((_parse_ts(m.group(1)), m.group(2).strip()))
    if matched and len(matched) >= max(1, len(lines) // 2):
        cues = []
        for i, (start, body) in enumerate(matched):
            if i + 1 < len(matched):
                end = max(start + 0.9, matched[i + 1][0])
            else:
                end = start + max(2.0, len(body.split()) * 0.42)
            cues.append({"text": body, "start": round(start, 3), "end": round(end, 3), "words": []})
        return cues, round(cues[-1]["end"], 3)

    # 4. Plain English prose -> split into punchy 2-3s editorial beats
    sentences = re.split(r"(?<=[.!?])\s+|\n+", text)
    chunks: List[str] = []
    for s in sentences:
        s = s.strip()
        if not s:
            continue
        words = s.split()
        if len(words) <= 7:
            chunks.append(s)
        else:
            for idx in range(0, len(words), 5):
                chunks.append(" ".join(words[idx:idx + 5]))

    cues = []
    cursor = 0.0
    for ch in chunks:
        wc = len(ch.split())
        dur = round(max(1.8, min(3.4, wc * 0.42 + 0.55)), 2)
        cues.append({
            "text": ch,
            "start": round(cursor, 3),
            "end": round(cursor + dur, 3),
            "words": [],
        })
        cursor += dur
    return cues, round(cursor, 3)
