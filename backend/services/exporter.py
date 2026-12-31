import os
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Dict, List, Optional
from config import FFMPEG_ENCODER

_stream_jobs: Dict[str, dict] = {}
_stream_lock = threading.Lock()
_STALE_JOB_SECONDS = 30 * 60


def ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None


def _has_qsv_encoder() -> bool:
    if not ffmpeg_available():
        return False
    try:
        out = subprocess.check_output(["ffmpeg", "-hide_banner", "-encoders"], text=True, stderr=subprocess.STDOUT)
        return "h264_qsv" in out
    except Exception:
        return False


def _encoder_candidates() -> list[str]:
    if FFMPEG_ENCODER == "qsv":
        return ["h264_qsv", "libx264"]
    if FFMPEG_ENCODER == "x264":
        return ["libx264"]
    return ["h264_qsv", "libx264"] if _has_qsv_encoder() else ["libx264"]


def _smoke_test_qsv() -> bool:
    """Verify Intel QSV driver actually initializes on this machine before committing to a long pipe."""
    try:
        res = subprocess.run(
            [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "color=c=black:s=128x128:r=30:d=0.1",
                "-c:v", "h264_qsv", "-global_quality", "23", "-pix_fmt", "nv12",
                "-f", "null", "-",
            ],
            capture_output=True, text=True, timeout=8,
        )
        return res.returncode == 0
    except Exception:
        return False


def _kill_proc(proc: subprocess.Popen) -> None:
    try:
        if proc.stdin:
            proc.stdin.close()
    except Exception:
        pass
    try:
        proc.terminate()
        proc.wait(timeout=5)
    except Exception:
        try:
            proc.kill()
            proc.wait(timeout=5)
        except Exception:
            pass


def _cleanup_job_files(job: dict, keep_mkv: bool = False) -> None:
    try:
        job["err_fh"].close()
    except Exception:
        pass
    job["stderr_log"].unlink(missing_ok=True)
    job["part_mp4"].unlink(missing_ok=True)
    if not keep_mkv:
        job["temp_mkv"].unlink(missing_ok=True)


def _reap_stale_jobs() -> None:
    """Terminate abandoned export jobs (e.g. closed browser tab) so FFmpeg doesn't linger."""
    now = time.monotonic()
    stale: list[dict] = []
    with _stream_lock:
        for jid in list(_stream_jobs.keys()):
            if now - _stream_jobs[jid].get("last_active", now) > _STALE_JOB_SECONDS:
                stale.append(_stream_jobs.pop(jid))
    for job in stale:
        _kill_proc(job["proc"])
        _cleanup_job_files(job, keep_mkv=False)


def _build_audio_mix_args(
    audio_clips: Optional[List[dict]],
    legacy_audio_path: Optional[Path],
    duration: Optional[float],
    video_audio_clips: Optional[List[dict]] = None,
    duck_music: bool = False,
    normalize_loudness: bool = False,
    silence_ranges: Optional[List[dict]] = None,
) -> tuple[list[str], list[str], bool]:
    """
    Build FFmpeg input + filter_complex args for split/trimmed/faded/multi-track audio clips
    AND unmuted video-layer audio, with optional automatic music ducking under voiceover,
    pre-climax silence carve-outs (on music/SFX beds), and EBU R128 -14 LUFS loudness mastering.
    """
    combined: List[dict] = []
    if audio_clips:
        for c in audio_clips:
            if c.get("muted"):
                continue
            p = c.get("path")
            if isinstance(p, Path) and p.exists() and float(c.get("volume", 1.0)) > 0.001:
                combined.append({**c, "role": c.get("role") or "voiceover"})

    if video_audio_clips:
        for v in video_audio_clips:
            if v.get("muted"):
                continue
            p = v.get("path")
            if isinstance(p, Path) and p.exists() and float(v.get("volume", 1.0)) > 0.001:
                combined.append({**v, "role": "video"})

    if not combined:
        if legacy_audio_path and legacy_audio_path.exists():
            extra = ["-c:a", "aac", "-b:a", "192k", "-shortest"]
            if normalize_loudness:
                extra = ["-af", "loudnorm=I=-14:TP=-1:LRA=11", "-ar", "48000"] + extra
            return ["-i", str(legacy_audio_path)], extra, False
        return [], [], False

    in_args: list[str] = []
    chains: list[str] = []
    vo_labels: list[str] = []
    music_labels: list[str] = []
    other_labels: list[str] = []

    for k, c in enumerate(combined):
        in_args += ["-i", str(c["path"])]
        in_idx = k + 1  # input 0 is image2pipe video
        src_start = max(0.0, float(c.get("sourceStart", 0.0) or 0.0))
        clip_start = max(0.0, float(c.get("start", 0.0) or 0.0))
        clip_end = float(c.get("end", 0.0) or 0.0)
        clip_dur = max(0.05, clip_end - clip_start) if clip_end > clip_start else None
        src_end = c.get("sourceEnd")
        if src_end is not None:
            src_span = max(0.05, float(src_end) - src_start)
            clip_dur = min(clip_dur, src_span) if clip_dur is not None else src_span
        vol = max(0.0, float(c.get("volume", 1.0)))
        fade_in = max(0.0, float(c.get("fadeIn", 0.0) or 0.0))
        fade_out = max(0.0, float(c.get("fadeOut", 0.0) or 0.0))
        rate = float(c.get("playbackRate", 1.0) or 1.0)
        delay_ms = int(round(clip_start * 1000))

        steps = [f"atrim=start={src_start:.3f}" + (f":end={src_start + clip_dur:.3f}" if clip_dur is not None else "")]
        steps.append("asetpts=PTS-STARTPTS")
        if c.get("role") == "video" and abs(rate - 1.0) > 0.02:
            clamped_r = max(0.5, min(2.0, rate))
            steps.append(f"atempo={clamped_r:.3f}")
        steps.append("aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo")
        if abs(vol - 1.0) > 0.01:
            steps.append(f"volume={vol:.3f}")
        if fade_in > 0.02:
            steps.append(f"afade=t=in:st=0:d={fade_in:.3f}")
        if fade_out > 0.02 and clip_dur is not None:
            st_out = max(0.0, clip_dur - fade_out)
            steps.append(f"afade=t=out:st={st_out:.3f}:d={fade_out:.3f}")
        if delay_ms > 0:
            steps.append(f"adelay={delay_ms}|{delay_ms}")

        # Apply pre-climax silence carve-out to music/sfx beds ONLY (never muting voice)
        role = c.get("role")
        if silence_ranges and role in ("music", "sfx"):
            for sr in silence_ranges:
                s0 = max(0.0, float(sr.get("start", 0.0)))
                s1 = max(s0 + 0.05, float(sr.get("end", s0 + 0.4)))
                steps.append(f"volume=enable='between(t,{s0:.3f},{s1:.3f})':volume=0")

        lbl = f"[ac{k}]"
        chains.append(f"[{in_idx}:a]{','.join(steps)}{lbl}")
        if role == "voiceover":
            vo_labels.append(lbl)
        elif role == "music":
            music_labels.append(lbl)
        else:
            other_labels.append(lbl)

    all_labels = vo_labels + music_labels + other_labels
    if duck_music and vo_labels and music_labels:
        if len(vo_labels) == 1:
            chains.append(f"{vo_labels[0]}asplit=2[vo_mix][vo_sc]")
        else:
            chains.append(f"{''.join(vo_labels)}amix=inputs={len(vo_labels)}:duration=longest:normalize=0:dropout_transition=0,asplit=2[vo_mix][vo_sc]")
        if len(music_labels) == 1:
            mus_pre = music_labels[0]
        else:
            chains.append(f"{''.join(music_labels)}amix=inputs={len(music_labels)}:duration=longest:normalize=0:dropout_transition=0[mus_pre]")
            mus_pre = "[mus_pre]"
        chains.append(f"{mus_pre}[vo_sc]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=300[mus_duck]")
        mix_inputs = ["[vo_mix]", "[mus_duck]"] + other_labels
        chains.append(f"{''.join(mix_inputs)}amix=inputs={len(mix_inputs)}:duration=longest:normalize=0:dropout_transition=0[amixout]")
        cur_lbl = "[amixout]"
    elif len(all_labels) == 1:
        cur_lbl = all_labels[0]
    else:
        chains.append(f"{''.join(all_labels)}amix=inputs={len(all_labels)}:duration=longest:normalize=0:dropout_transition=0[amixout]")
        cur_lbl = "[amixout]"

    if normalize_loudness:
        chains.append(f"{cur_lbl}loudnorm=I=-14:TP=-1:LRA=11[aout]")
        out_label = "[aout]"
    else:
        out_label = cur_lbl

    filter_str = ";".join(chains)
    out_args = [
        "-filter_complex", filter_str,
        "-map", "0:v:0",
        "-map", out_label,
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
    ]
    if duration and duration > 0:
        out_args += ["-t", str(round(duration, 3))]
    return in_args, out_args, True


def start_stream_export(
    output_mp4: Path,
    stderr_log: Path,
    fps: int = 30,
    audio_path: Optional[Path] = None,
    duration: Optional[float] = None,
    temp_mkv: Optional[Path] = None,
    job_id: Optional[str] = None,
    audio_clips: Optional[List[dict]] = None,
    video_audio_clips: Optional[List[dict]] = None,
    duck_music: bool = False,
    normalize_loudness: bool = False,
    silence_ranges: Optional[List[dict]] = None,
) -> dict:
    """
    Launch an FFmpeg image2pipe process that encodes MJPEG frame batches directly
    to a crash-proof Matroska (.mkv) recording first, then atomically remuxes to
    a playable faststart H.264 MP4 on finalize (zero re-encode, no lost moov atom).
    """
    if not ffmpeg_available():
        raise RuntimeError("FFmpeg is not installed or not on PATH. Install FFmpeg to export MP4.")

    _reap_stale_jobs()

    cands = _encoder_candidates()
    chosen_enc = "libx264"
    if "h264_qsv" in cands and _smoke_test_qsv():
        chosen_enc = "h264_qsv"

    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    stderr_log.parent.mkdir(parents=True, exist_ok=True)
    mkv_path = temp_mkv or (stderr_log.parent / f"{output_mp4.stem}.mkv")
    mkv_path.parent.mkdir(parents=True, exist_ok=True)
    part_mp4 = output_mp4.parent / f".{output_mp4.stem}.part.mp4"
    err_fh = stderr_log.open("wb")

    in_audio, out_audio, used_filter = _build_audio_mix_args(
        audio_clips,
        audio_path,
        duration,
        video_audio_clips=video_audio_clips,
        duck_music=duck_music,
        normalize_loudness=normalize_loudness,
        silence_ranges=silence_ranges,
    )

    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-f", "image2pipe",
        "-framerate", str(fps),
        "-c:v", "mjpeg",
        "-i", "-",
    ]
    cmd += in_audio

    if chosen_enc == "h264_qsv":
        cmd += [
            "-vf", "scale=in_range=jpeg:out_range=mpeg,format=nv12",
            "-c:v", "h264_qsv", "-global_quality", "22", "-look_ahead", "0",
            "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        ]
    else:
        cmd += [
            "-vf", "scale=in_range=jpeg:out_range=mpeg,format=yuv420p",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "21",
            "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        ]

    cmd += out_audio
    if not used_filter and duration and duration > 0:
        cmd += ["-t", str(round(duration, 3))]

    # Write continuously playable Matroska clusters so interruptions never lose moov metadata.
    cmd += ["-f", "matroska", str(mkv_path)]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=err_fh, bufsize=1024 * 1024 * 4)

    jid = job_id or f"exp_{uuid.uuid4().hex[:8]}"
    with _stream_lock:
        _stream_jobs[jid] = {
            "proc": proc,
            "err_fh": err_fh,
            "stderr_log": stderr_log,
            "temp_mkv": mkv_path,
            "part_mp4": part_mp4,
            "output_mp4": output_mp4,
            "encoder": chosen_enc,
            "last_batch": -1,
            "frames_written": 0,
            "bytes_written": 0,
            "last_active": time.monotonic(),
            "write_lock": threading.Lock(),
        }
    return {"jobId": jid, "encoder": chosen_enc}


def _tail_err(stderr_log: Path) -> str:
    try:
        return stderr_log.read_text(encoding="utf-8", errors="ignore")[-600:].strip()
    except Exception:
        return ""


def write_stream_batch(job_id: str, batch_index: int, frame_count: int, payload: bytes) -> dict:
    with _stream_lock:
        job = _stream_jobs.get(job_id)
    if not job:
        raise KeyError("Export stream job not found (it may have timed out or been canceled).")

    with job["write_lock"]:
        if batch_index <= job["last_batch"]:
            return {"ok": True, "skipped": True, "framesWritten": job["frames_written"]}
        proc: subprocess.Popen = job["proc"]
        if proc.poll() is not None:
            err = _tail_err(job["stderr_log"])
            raise RuntimeError(f"FFmpeg exited early (code {proc.returncode}): {err or 'Unknown error'}")
        assert proc.stdin is not None
        try:
            proc.stdin.write(payload)
            proc.stdin.flush()
        except Exception as exc:
            err = _tail_err(job["stderr_log"])
            raise RuntimeError(f"FFmpeg pipe write failed: {exc}. {err}")
        job["last_batch"] = batch_index
        job["frames_written"] += max(0, frame_count)
        job["bytes_written"] += len(payload)
        job["last_active"] = time.monotonic()
        return {"ok": True, "skipped": False, "framesWritten": job["frames_written"]}


def finalize_stream_export(job_id: str) -> dict:
    with _stream_lock:
        job = _stream_jobs.pop(job_id, None)
    if not job:
        raise KeyError("Export stream job not found.")

    proc: subprocess.Popen = job["proc"]
    stderr_log: Path = job["stderr_log"]
    temp_mkv: Path = job["temp_mkv"]
    part_mp4: Path = job["part_mp4"]
    output_mp4: Path = job["output_mp4"]

    try:
        with job["write_lock"]:
            if proc.stdin:
                try:
                    proc.stdin.close()
                except Exception:
                    pass
        rc = proc.wait(timeout=300)
    except subprocess.TimeoutExpired:
        _kill_proc(proc)
        err_txt = _tail_err(stderr_log)
        keep = temp_mkv.exists() and temp_mkv.stat().st_size > 0
        _cleanup_job_files(job, keep_mkv=keep)
        note = f" Playable partial recording kept at {temp_mkv.name}." if keep else ""
        raise RuntimeError(f"FFmpeg timed out closing the stream.{note} {err_txt}".strip())

    err_txt = _tail_err(stderr_log)
    try:
        job["err_fh"].close()
    except Exception:
        pass
    stderr_log.unlink(missing_ok=True)

    if rc != 0 or not temp_mkv.exists() or temp_mkv.stat().st_size == 0:
        temp_mkv.unlink(missing_ok=True)
        part_mp4.unlink(missing_ok=True)
        raise RuntimeError(f"FFmpeg finalize failed (code {rc}): {err_txt or 'No output produced'}")

    # Fast stream-copy remux from Matroska to MP4 with moov atom moved to front (+faststart).
    remux_cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(temp_mkv),
        "-map", "0:v:0",
        "-map", "0:a:0?",
        "-c", "copy",
        "-movflags", "+faststart",
        str(part_mp4),
    ]
    remux = subprocess.run(remux_cmd, capture_output=True, text=True, timeout=300)
    if remux.returncode != 0 or not part_mp4.exists() or part_mp4.stat().st_size == 0:
        part_mp4.unlink(missing_ok=True)
        detail = (remux.stderr or "").strip()[-600:]
        raise RuntimeError(
            f"MP4 faststart remux failed (playable MKV kept at {temp_mkv.name}): {detail or 'Unknown error'}"
        )

    os.replace(part_mp4, output_mp4)
    temp_mkv.unlink(missing_ok=True)
    return {
        "encoder": job["encoder"],
        "path": str(output_mp4),
        "filename": output_mp4.name,
        "sizeBytes": output_mp4.stat().st_size,
        "framesWritten": job["frames_written"],
    }


def cancel_stream_export(job_id: str) -> bool:
    with _stream_lock:
        job = _stream_jobs.pop(job_id, None)
    if not job:
        return False
    _kill_proc(job["proc"])
    _cleanup_job_files(job, keep_mkv=False)
    job["output_mp4"].unlink(missing_ok=True)
    return True

def encode_frames_to_mp4(
    frames_dir: Path,
    output_mp4: Path,
    fps: int = 30,
    audio_path: Optional[Path] = None,
    duration: Optional[float] = None,
    frame_pattern: str = "frame_%05d.jpg",
) -> dict:
    """
    Encode sequentially rendered frames + optional audio track into H.264 MP4.
    Tries Intel Quick Sync Video (h264_qsv) first on Iris Xe systems, falling back
    automatically to libx264 if QSV driver initialization fails.
    """
    if not ffmpeg_available():
        raise RuntimeError("FFmpeg is not installed or not on PATH. Install FFmpeg to export MP4.")

    encoders_to_try = []
    if FFMPEG_ENCODER == "qsv":
        encoders_to_try = ["h264_qsv", "libx264"]
    elif FFMPEG_ENCODER == "x264":
        encoders_to_try = ["libx264"]
    else:
        encoders_to_try = ["h264_qsv", "libx264"] if _has_qsv_encoder() else ["libx264"]

    last_err = ""
    for enc in encoders_to_try:
        cmd = [
            "ffmpeg", "-y",
            "-framerate", str(fps),
            "-i", str(frames_dir / frame_pattern),
        ]
        if audio_path and audio_path.exists():
            cmd += ["-i", str(audio_path)]

        if enc == "h264_qsv":
            cmd += ["-c:v", "h264_qsv", "-global_quality", "22", "-pix_fmt", "nv12"]
        else:
            cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]

        if audio_path and audio_path.exists():
            cmd += ["-c:a", "aac", "-b:a", "192k", "-shortest"]
        if duration:
            cmd += ["-t", str(round(duration, 3))]

        cmd += ["-movflags", "+faststart", str(output_mp4)]
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode == 0 and output_mp4.exists():
            return {"encoder": enc, "path": str(output_mp4), "sizeBytes": output_mp4.stat().st_size}
        last_err = res.stderr[-600:] if res.stderr else "Unknown FFmpeg failure"

    raise RuntimeError(f"FFmpeg export failed: {last_err}")

def remux_webm_to_mp4(webm_path: Path, output_mp4: Path, audio_path: Optional[Path] = None) -> dict:
    if not ffmpeg_available():
        raise RuntimeError("FFmpeg is not installed or not on PATH.")
    cmd = ["ffmpeg", "-y", "-i", str(webm_path)]
    if audio_path and audio_path.exists():
        cmd += ["-i", str(audio_path), "-map", "0:v:0", "-map", "1:a:0", "-c:a", "aac", "-shortest"]
    cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(output_mp4)]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"FFmpeg remux failed: {res.stderr[-500:]}")
    return {"encoder": "libx264", "path": str(output_mp4), "sizeBytes": output_mp4.stat().st_size}
