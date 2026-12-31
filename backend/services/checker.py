import json
import re
import shutil
import subprocess
import uuid
from pathlib import Path
from typing import Dict, List, Optional
import numpy as np
from PIL import Image
from config import QA_DIR


def _probe_media(path: Path) -> Dict:
    info = {"duration": 0.0, "width": 0, "height": 0, "hasAudio": False, "fps": 30.0}
    if not shutil.which("ffprobe") or not path.exists():
        return info
    try:
        out = subprocess.check_output(
            [
                "ffprobe", "-v", "error",
                "-show_entries", "format=duration:stream=codec_type,width,height,r_frame_rate",
                "-of", "json", str(path),
            ],
            text=True, timeout=15,
        )
        d = json.loads(out)
        info["duration"] = round(float((d.get("format") or {}).get("duration") or 0.0), 3)
        for st in d.get("streams") or []:
            if st.get("codec_type") == "video" and not info["width"]:
                info["width"] = int(st.get("width") or 0)
                info["height"] = int(st.get("height") or 0)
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


def _measure_loudness(video_path: Path) -> Dict:
    """ffmpeg -i reel.mp4 -af ebur128=peak=true -f null -  (target ~-14 LUFS, peak < -1 dB)."""
    if not shutil.which("ffmpeg"):
        return {"ok": False, "error": "ffmpeg missing"}
    try:
        res = subprocess.run(
            ["ffmpeg", "-hide_banner", "-nostats", "-i", str(video_path), "-af", "ebur128=peak=true", "-f", "null", "-"],
            capture_output=True, text=True, timeout=90,
        )
        log = (res.stderr or "") + "\n" + (res.stdout or "")
        # Take the final Summary block
        m_i = re.findall(r"I:\s*(-?\d+(?:\.\d+)?)\s*LUFS", log)
        m_tp = re.findall(r"Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS", log)
        m_lra = re.findall(r"LRA:\s*(-?\d+(?:\.\d+)?)\s*LU", log)
        lufs = float(m_i[-1]) if m_i else None
        peak = float(m_tp[-1]) if m_tp else None
        lra = float(m_lra[-1]) if m_lra else None
        return {
            "ok": lufs is not None,
            "integratedLufs": lufs,
            "truePeakDb": peak,
            "lra": lra,
            "targetLufs": -14.0,
            "targetPeakMax": -1.0,
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def _dhash(img: Image.Image) -> np.ndarray:
    small = img.convert("L").resize((9, 8), Image.Resampling.BILINEAR)
    arr = np.asarray(small, dtype=np.int16)
    return (arr[:, 1:] > arr[:, :-1]).flatten()


def _hamming(a: np.ndarray, b: np.ndarray) -> int:
    return int(np.sum(a != b))


def check_rendered_reel(
    video_path: Path,
    plan: Optional[Dict] = None,
    retranscribe: bool = False,
) -> Dict:
    """
    Stage 4 Picky-Editor QA Auditor (grounded in skills/checker/SKILL.md):
    1. Extracts a 0.5-second still sequence + contact sheets (fps=2, scale=216:-2, tile=8x6).
    2. Detects black frames, white flashes / sharp jumps, and consecutive identical pictures.
    3. Measures EBU R128 loudness (~-14 LUFS, peak < -1 dB).
    4. Checks beat plan reading speed (CPS), key-word timing, safe zones, face overlap, & mute story.
    5. Optionally re-transcribes finished MP4 audio to catch swallowed/cut words.
    """
    if not video_path.exists():
        raise FileNotFoundError(f"Video not found: {video_path}")
    if not shutil.which("ffmpeg"):
        raise RuntimeError("FFmpeg is required for QA auditing.")

    qid = f"qa_{uuid.uuid4().hex[:8]}"
    out_dir = QA_DIR / qid
    frames_dir = out_dir / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)

    meta = _probe_media(video_path)
    dur = meta["duration"] or 0.0

    # 1. Contact sheets: fps=2 (every 0.5s), tile=8x6
    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(video_path),
            "-vf", "fps=2,scale=216:-2,tile=8x6",
            "-q:v", "3",
            str(out_dir / "sheet_%02d.jpg"),
        ],
        check=True, timeout=120,
    )
    sheet_urls = [
        f"/media/qa/{qid}/{p.name}"
        for p in sorted(out_dir.glob("sheet_*.jpg"))
    ]

    # 2. Individual 0.5s stills for visual metrics & gallery preview
    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(video_path),
            "-vf", "fps=2,scale=320:-2",
            "-q:v", "4",
            str(frames_dir / "f_%04d.jpg"),
        ],
        check=True, timeout=120,
    )
    frame_files = sorted(frames_dir.glob("f_*.jpg"))

    issues: List[Dict] = []
    stills: List[Dict] = []
    prev_luma: Optional[float] = None
    prev_arr: Optional[np.ndarray] = None

    for idx, fp in enumerate(frame_files):
        t = round(idx * 0.5, 2)
        with Image.open(fp) as im:
            rgb = im.convert("RGB")
            arr = np.asarray(rgb, dtype=np.float32)
            luma = float(np.mean(0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]))
            stills.append({
                "t": t,
                "url": f"/media/qa/{qid}/frames/{fp.name}",
                "luma": round(luma, 1),
            })

            if luma < 12.0:
                issues.append({
                    "t": t,
                    "severity": "error",
                    "category": "black_frame",
                    "message": f"Near-black frame detected (luma {luma:.1f}/255).",
                    "fixHint": "Check clip in/out timing or background fade overlap at this second.",
                })
            elif prev_luma is not None:
                delta_l = abs(luma - prev_luma)
                # Pure flash check
                if luma > 246.0 and prev_luma < 200.0:
                    issues.append({
                        "t": t,
                        "severity": "warn",
                        "category": "flash",
                        "message": f"Possible unintended white flash (luma jumped {prev_luma:.0f} → {luma:.0f}).",
                        "fixHint": "Remove accidental flash transition or blank frame.",
                    })
                elif delta_l > 95.0:
                    # Note: hard switch between paper (#F4F1EA) and black (#0E0E10) is intentional in poster style!
                    if not (plan and plan.get("styleMode") == "poster"):
                        issues.append({
                            "t": t,
                            "severity": "info",
                            "category": "jump",
                            "message": f"Large brightness jump ({prev_luma:.0f} → {luma:.0f}).",
                            "fixHint": "Confirm this is an intentional cut/background swap, not a stray frame.",
                        })

            prev_luma = luma
            prev_arr = arr

    # 3. Check consecutive beat pictures for accidental duplicates & plan rules
    mute_story: List[str] = []
    if plan and isinstance(plan.get("beats"), list):
        beats = plan["beats"]
        prev_hash: Optional[np.ndarray] = None
        prev_pic_key: Optional[str] = None
        prev_beat_was_speaker = False
        prev_bg: Optional[str] = None

        for b_idx, b in enumerate(beats):
            b_start = float(b.get("start", 0.0))
            b_end = float(b.get("end", b_start + 1.0))
            b_dur = max(0.05, b_end - b_start)
            words_txt = str(b.get("words") or "").strip()
            key_word = str(b.get("keyWord") or "").strip().upper()
            is_speaker = bool(b.get("showSpeaker"))
            bg_role = str(b.get("bgRole") or "").strip()
            pic_key = str(b.get("pictureGroupKey") or "").strip()

            if key_word:
                mute_story.append(key_word)

            # Reading speed check (characters per second)
            cps = len(words_txt) / b_dur
            if cps > 21.0:
                issues.append({
                    "t": round(b_start, 2),
                    "severity": "warn",
                    "category": "readability",
                    "message": f"Beat #{b_idx + 1} reads fast ({cps:.1f} chars/sec, {b_dur:.2f}s for {len(words_txt.split())} words).",
                    "fixHint": "Split into two shorter beats or give key words more hold time.",
                })
            elif b_dur < 0.75:
                issues.append({
                    "t": round(b_start, 2),
                    "severity": "warn",
                    "category": "pacing",
                    "message": f"Beat #{b_idx + 1} is very short ({b_dur:.2f}s) — may flash before readable.",
                    "fixHint": "Merge with adjacent beat or target 1–3s per beat.",
                })

            # Consecutive background check
            if bg_role and prev_bg and bg_role == prev_bg:
                issues.append({
                    "t": round(b_start, 2),
                    "severity": "warn",
                    "category": "variety",
                    "message": f"Beats #{b_idx} and #{b_idx + 1} share the same background ({bg_role}).",
                    "fixHint": "Alternate paper, black, and accent backgrounds.",
                })
            prev_bg = bg_role or prev_bg

            # Check visual duplicate using midpoint frame dHash
            mid_t = (b_start + b_end) * 0.5
            mid_idx = min(len(frame_files) - 1, max(0, int(round(mid_t * 2)))) if frame_files else -1
            if mid_idx >= 0:
                with Image.open(frame_files[mid_idx]) as im:
                    h = _dhash(im)
                if prev_hash is not None and _hamming(h, prev_hash) <= 5:
                    # Only flag if not intentionally reusing same repeated-word picture or speaker loop
                    if not (pic_key and prev_pic_key and pic_key == prev_pic_key) and not (is_speaker and prev_beat_was_speaker):
                        issues.append({
                            "t": round(b_start, 2),
                            "severity": "warn",
                            "category": "duplicate_visual",
                            "message": f"Beat #{b_idx + 1} looks nearly identical to Beat #{b_idx}.",
                            "fixHint": "Swap the image, change crop/scale, or alternate background tone.",
                        })
                prev_hash = h
            prev_pic_key = pic_key
            prev_beat_was_speaker = is_speaker

            # Check Instagram safe zone note for poster/speaker captions
            cap_y = b.get("captionY")
            if cap_y is not None and float(cap_y) > 0.81:
                issues.append({
                    "t": round(b_start, 2),
                    "severity": "error",
                    "category": "safe_zone",
                    "message": f"Caption Y ({float(cap_y):.2f}) enters Instagram's bottom button zone (> 0.81 on 9:16).",
                    "fixHint": "Raise caption position above y=0.80 (leave 360px clear on 1080×1920).",
                })

            # Check face overlap if face box provided
            face_box = b.get("faceBox")
            if face_box and cap_y is not None:
                f_top = float(face_box.get("cy", 0.36)) - float(face_box.get("h", 0.24)) * 0.5
                f_bot = float(face_box.get("cy", 0.36)) + float(face_box.get("h", 0.24)) * 0.5
                if f_top - 0.04 <= float(cap_y) <= f_bot + 0.04:
                    issues.append({
                        "t": round(b_start, 2),
                        "severity": "error",
                        "category": "face_overlap",
                        "message": f"Beat #{b_idx + 1} text (y={float(cap_y):.2f}) overlaps speaker's face ({f_top:.2f}–{f_bot:.2f}).",
                        "fixHint": "Place words above eyebrows or below chin, never on the face.",
                    })

        # Loop rule check
        if len(beats) >= 2:
            if not (beats[0].get("showSpeaker") and beats[-1].get("showSpeaker")):
                issues.append({
                    "t": round(float(beats[-1].get("start", dur)), 2),
                    "severity": "info",
                    "category": "loop",
                    "message": "Video does not start and end on the same speaker view.",
                    "fixHint": "Start and end on the speaker frame so the reel loops smoothly.",
                })

    # 4. Loudness check (ebur128)
    loudness = _measure_loudness(video_path) if meta["hasAudio"] else {"ok": False, "error": "no audio track"}
    if not meta["hasAudio"]:
        issues.append({
            "t": 0.0,
            "severity": "error",
            "category": "audio",
            "message": "Rendered MP4 has no audio track.",
            "fixHint": "Verify voiceover clip is present and unmuted before exporting.",
        })
    elif loudness.get("ok"):
        lufs = loudness["integratedLufs"]
        peak = loudness["truePeakDb"]
        if lufs < -17.5:
            issues.append({
                "t": 0.0,
                "severity": "warn",
                "category": "loudness",
                "message": f"Audio is quiet ({lufs:.1f} LUFS; target ~-14 LUFS).",
                "fixHint": "Enable −14 LUFS loudness mastering in export.",
            })
        elif lufs > -11.0:
            issues.append({
                "t": 0.0,
                "severity": "warn",
                "category": "loudness",
                "message": f"Audio is hot ({lufs:.1f} LUFS; target ~-14 LUFS).",
                "fixHint": "Enable −14 LUFS loudness mastering in export.",
            })
        if peak is not None and peak > -1.0:
            issues.append({
                "t": 0.0,
                "severity": "warn",
                "category": "peak",
                "message": f"True peak hits {peak:.1f} dBFS (keep under -1.0 dB).",
                "fixHint": "Lower SFX/music volume or enable loudnorm TP=-1.",
            })

    # 5. Optional re-transcription check (verifies final MP4 didn't chop words)
    transcript_check = None
    if retranscribe and meta["hasAudio"]:
        try:
            from services.transcriber import transcribe_audio, unload_whisper
            res = transcribe_audio(video_path)
            unload_whisper()
            transcript_check = {
                "text": res.get("text", ""),
                "wordCount": sum(len(c.get("words") or []) for c in res.get("cues") or []),
            }
            if plan and plan.get("rawTranscript"):
                orig_w = set(re.findall(r"[a-z0-9]+", str(plan["rawTranscript"]).lower()))
                fin_w = set(re.findall(r"[a-z0-9]+", str(res.get("text", "")).lower()))
                missing = sorted(orig_w - fin_w)
                if missing:
                    issues.append({
                        "t": 0.0,
                        "severity": "warn",
                        "category": "word_integrity",
                        "message": f"{len(missing)} transcript word(s) missing in re-transcription: {', '.join(missing[:8])}",
                        "fixHint": "Play joins around these words at normal speed to confirm endings aren't swallowed.",
                    })
        except Exception as exc:
            transcript_check = {"error": str(exc)}

    issues.sort(key=lambda x: ({"error": 0, "warn": 1, "info": 2}.get(x["severity"], 3), x["t"]))
    errors = sum(1 for i in issues if i["severity"] == "error")
    warns = sum(1 for i in issues if i["severity"] == "warn")

    could_not_check = [
        "Visual lip-sync accuracy requires watching playback or comparing mouth frames directly.",
        "Subjective taste / aesthetic harmony — review the 0.5s contact sheet manually before posting.",
    ]
    if not retranscribe:
        could_not_check.append("Final MP4 word-level re-transcription was skipped (toggle 'Re-transcribe final audio' to verify zero clipped words).")

    least_happy = (
        f"{issues[0]['message']} (at {issues[0]['t']:.1f}s)"
        if issues
        else "No automated errors found — double-check phone-size readability and mouth sync at start, middle, and end."
    )

    report = {
        "qaId": qid,
        "videoName": video_path.name,
        "meta": meta,
        "sampledFrames": len(stills),
        "intervalSec": 0.5,
        "sheetUrls": sheet_urls,
        "stills": stills,
        "loudness": loudness,
        "muteStory": " → ".join(mute_story) if mute_story else "",
        "transcriptCheck": transcript_check,
        "summary": {
            "errors": errors,
            "warnings": warns,
            "total": len(issues),
            "passed": errors == 0,
            "leastHappyWith": least_happy,
        },
        "issues": issues,
        "couldNotCheck": could_not_check,
    }
    (out_dir / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report
