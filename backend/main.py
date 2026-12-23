import array
import asyncio
import json
import shutil
import subprocess
import uuid
from pathlib import Path
from typing import Dict, List, Optional

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from config import (
    ALLOWED_AUDIO_EXT, ALLOWED_FONT_EXT, ALLOWED_IMAGE_EXT, ALLOWED_TRANSCRIPT_EXT, ALLOWED_VIDEO_EXT,
    ASPECT_PRESETS, AUDIO_DIR, CUSTOM_TEMPLATES_DIR, CUTOUTS_DIR, DOOMSDAY_IMAGES_DIR, EXPORTS_DIR, FONTS_DIR,
    GEMINI_API_KEY, GEMINI_MODEL, PREMIUM_TEMPLATES_DIR, PROJECTS_DIR, REFERENCES_DIR, REMBG_MODEL, STORAGE_DIR,
    TEMP_DIR, UPLOADS_DIR, VIDEOS_DIR, WHISPER_MODEL,
)
from models import GenerateRequest, Project
from services.cutout import remove_background, unload_cutout_models
from services.exporter import (
    cancel_stream_export, encode_frames_to_mp4, ffmpeg_available,
    finalize_stream_export, remux_webm_to_mp4, start_stream_export, write_stream_batch,
)
from services.planner import build_project
from services.template_loader import delete_custom_template, list_templates, save_template
from services.transcriber import parse_transcript_text, transcribe_audio, unload_whisper

app = FastAPI(title="Motion Studio Local Backend", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/media/doomsday", StaticFiles(directory=str(DOOMSDAY_IMAGES_DIR)), name="doomsday_media")
app.mount("/media", StaticFiles(directory=str(STORAGE_DIR)), name="media")

def _save_upload(upload: UploadFile, target_dir: Path, prefix: str = "") -> tuple[str, Path]:
    ext = Path(upload.filename or "").suffix.lower()
    uid = f"{prefix}{uuid.uuid4().hex[:10]}{ext}"
    dest = target_dir / uid
    with dest.open("wb") as f:
        shutil.copyfileobj(upload.file, f)
    return uid, dest

@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "whisperModel": WHISPER_MODEL,
        "rembgModel": REMBG_MODEL,
        "ffmpegAvailable": ffmpeg_available(),
        "geminiConfigured": bool(GEMINI_API_KEY),
        "geminiModel": GEMINI_MODEL,
        "aspectPresets": ASPECT_PRESETS,
    }

def _probe_media(path: Path) -> Dict:
    info: Dict = {"duration": 0.0, "width": 0, "height": 0}
    if not shutil.which("ffprobe"):
        return info
    try:
        out = subprocess.check_output(
            [
                "ffprobe", "-v", "error",
                "-show_entries", "format=duration:stream=codec_type,width,height",
                "-of", "json", str(path),
            ],
            text=True, timeout=10,
        )
        data = json.loads(out)
        info["duration"] = round(float((data.get("format") or {}).get("duration") or 0.0), 3)
        for st in data.get("streams") or []:
            if st.get("codec_type") == "video" and not info["width"]:
                info["width"] = int(st.get("width") or 0)
                info["height"] = int(st.get("height") or 0)
    except Exception:
        pass
    return info

def _compute_waveform_peaks(path: Path, bins: int = 160) -> List[float]:
    if not shutil.which("ffmpeg") or not path.exists():
        return []
    cache_file = TEMP_DIR / f"wf_{path.stem}_{path.stat().st_size}_{bins}.json"
    if cache_file.exists():
        try:
            return json.loads(cache_file.read_text(encoding="utf-8"))
        except Exception:
            pass
    try:
        raw = subprocess.check_output(
            [
                "ffmpeg", "-v", "error", "-i", str(path),
                "-ac", "1", "-ar", "2000", "-f", "s16le", "-",
            ],
            timeout=20,
        )
        samples = array.array("h")
        samples.frombytes(raw[: len(raw) - (len(raw) % 2)])
        if not samples:
            return []
        step = max(1, len(samples) // bins)
        peaks = []
        for i in range(0, len(samples), step):
            chunk = samples[i : i + step]
            if not chunk:
                continue
            peaks.append(max(abs(int(x)) for x in chunk))
        max_p = max(peaks) if peaks else 1
        norm = [round(p / max(1, max_p), 3) for p in peaks[:bins]]
        cache_file.write_text(json.dumps(norm), encoding="utf-8")
        return norm
    except Exception:
        return []

# --- Templates ---
@app.get("/api/templates")
def api_list_templates():
    return {
        "templates": list_templates(),
        "customFolder": str(CUSTOM_TEMPLATES_DIR),
        "premiumFolder": str(PREMIUM_TEMPLATES_DIR),
    }

@app.post("/api/templates/premium")
async def api_save_premium_template(payload: Dict):
    try:
        saved = save_template(payload, premium=True)
        return {"template": saved, "folder": str(PREMIUM_TEMPLATES_DIR)}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

@app.post("/api/templates/import")
async def api_import_template(file: UploadFile = File(...)):
    try:
        raw = await file.read()
        data = json.loads(raw.decode("utf-8"))
        saved = save_template(data, custom=False)
        return {"template": saved}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

@app.post("/api/templates/json")
async def api_import_template_json(payload: Dict):
    try:
        saved = save_template(payload, custom=False)
        return {"template": saved}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

@app.post("/api/templates/custom")
async def api_save_custom_template(payload: Dict):
    try:
        saved = save_template(payload, custom=True)
        return {"template": saved, "folder": str(CUSTOM_TEMPLATES_DIR)}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

@app.delete("/api/templates/custom/{template_id}")
def api_delete_custom_template(template_id: str):
    if not delete_custom_template(template_id):
        raise HTTPException(status_code=404, detail="Custom template not found.")
    return {"deleted": True, "id": template_id}

# --- Standalone Audio Library & Waveforms ---
@app.post("/api/audio/upload")
async def api_upload_audio_clip(file: UploadFile = File(...)):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_AUDIO_EXT:
        raise HTTPException(status_code=400, detail=f"Unsupported audio format '{ext}'. Allowed: {sorted(ALLOWED_AUDIO_EXT)}")
    uid, dest = _save_upload(file, AUDIO_DIR, prefix="aud_")
    meta = _probe_media(dest)
    peaks = await asyncio.to_thread(_compute_waveform_peaks, dest, 160)
    return {
        "audioId": uid,
        "name": Path(file.filename or uid).stem,
        "filename": file.filename,
        "url": f"/media/audio/{uid}",
        "duration": meta["duration"],
        "peaks": peaks,
    }

@app.get("/api/library-audio")
def api_library_audio():
    items = []
    for p in sorted(AUDIO_DIR.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
        if p.is_file() and p.suffix.lower() in ALLOWED_AUDIO_EXT:
            meta = _probe_media(p)
            items.append({
                "name": p.stem,
                "filename": p.name,
                "url": f"/media/audio/{p.name}",
                "duration": meta["duration"],
            })
    return {"audio": items}

@app.get("/api/audio/waveform/{filename}")
async def api_audio_waveform(filename: str, bins: int = Query(default=160, ge=24, le=400)):
    target = AUDIO_DIR / Path(filename).name
    if not target.exists():
        raise HTTPException(status_code=404, detail="Audio file not found.")
    peaks = await asyncio.to_thread(_compute_waveform_peaks, target, bins)
    meta = _probe_media(target)
    return {"peaks": peaks, "duration": meta["duration"]}

# --- Videos (overlay & background) ---
@app.post("/api/videos/upload")
async def api_upload_video(file: UploadFile = File(...)):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_VIDEO_EXT:
        raise HTTPException(status_code=400, detail=f"Unsupported video format '{ext}'. Allowed: {sorted(ALLOWED_VIDEO_EXT)}")
    uid, dest = _save_upload(file, VIDEOS_DIR, prefix="vid_")
    meta = await asyncio.to_thread(_probe_media, dest)
    return {
        "assetId": f"vid_{uuid.uuid4().hex[:8]}",
        "name": Path(file.filename or uid).stem,
        "filename": file.filename,
        "url": f"/media/videos/{uid}",
        "duration": meta["duration"],
        "width": meta["width"],
        "height": meta["height"],
    }

@app.get("/api/library-videos")
def api_library_videos():
    items = []
    for folder_label, folder_path, url_prefix in (
        ("videos", VIDEOS_DIR, "/media/videos"),
        ("references", REFERENCES_DIR, "/media/references"),
    ):
        if not folder_path.exists():
            continue
        for p in sorted(folder_path.iterdir(), key=lambda x: x.name.lower()):
            if not p.is_file() or p.suffix.lower() not in ALLOWED_VIDEO_EXT:
                continue
            meta = _probe_media(p)
            items.append({
                "name": p.name,
                "folder": folder_label,
                "url": f"{url_prefix}/{p.name}",
                "duration": meta["duration"],
                "width": meta["width"],
                "height": meta["height"],
            })
    return {"videos": items}

# --- Audio & Transcripts ---
@app.post("/api/transcribe")
async def api_transcribe(file: UploadFile = File(...), model_size: Optional[str] = Form(default=None)):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_AUDIO_EXT:
        raise HTTPException(status_code=400, detail=f"Unsupported audio format '{ext}'. Allowed: {sorted(ALLOWED_AUDIO_EXT)}")
    unload_cutout_models()
    uid, audio_path = _save_upload(file, AUDIO_DIR, prefix="aud_")
    try:
        result = transcribe_audio(audio_path, model_size=model_size or None)
        unload_whisper()  # Keep RAM free for image cutouts and frontend export
        return {
            "audioId": uid,
            "audioName": file.filename,
            "audioUrl": f"/media/audio/{uid}",
            **result,
        }
    except Exception as exc:
        unload_whisper()
        raise HTTPException(status_code=500, detail=f"Transcription failed: {exc}")

@app.post("/api/parse-transcript")
async def api_parse_transcript(text: Optional[str] = Form(default=None), file: Optional[UploadFile] = File(default=None)):
    raw = text or ""
    fname = ""
    if file is not None:
        ext = Path(file.filename or "").suffix.lower()
        if ext not in ALLOWED_TRANSCRIPT_EXT:
            raise HTTPException(status_code=400, detail=f"Unsupported transcript format '{ext}'.")
        raw = (await file.read()).decode("utf-8", errors="replace")
        fname = file.filename or ""
    cues, duration = parse_transcript_text(raw, fname)
    return {"cues": cues, "duration": duration, "text": " ".join(c["text"] for c in cues)}

# --- Images & Background Removal ---
@app.post("/api/images/upload")
async def api_upload_image(
    file: UploadFile = File(...),
    name: str = Form(default=""),
    remove_bg: bool = Form(default=True),
    model_name: Optional[str] = Form(default=None),
    use_at: Optional[float] = Form(default=None),
    end_at: Optional[float] = Form(default=None),
):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_IMAGE_EXT:
        raise HTTPException(status_code=400, detail=f"Unsupported image format '{ext}'. Allowed: {sorted(ALLOWED_IMAGE_EXT)}")
    uid, orig_path = _save_upload(file, UPLOADS_DIR, prefix="img_")
    asset_id = f"asset_{uuid.uuid4().hex[:8]}"
    cutout_url = None
    cutout_error = None
    if remove_bg:
        unload_whisper()
        cut_name = f"{Path(uid).stem}_cut.png"
        cut_path = CUTOUTS_DIR / cut_name
        try:
            remove_background(orig_path, cut_path, model_name=model_name or None)
            cutout_url = f"/media/cutouts/{cut_name}"
        except Exception as exc:
            cutout_error = str(exc)

    return {
        "assetId": asset_id,
        "name": name.strip() or Path(file.filename or uid).stem,
        "filename": file.filename,
        "url": f"/media/uploads/{uid}",
        "cutoutUrl": cutout_url,
        "cutoutError": cutout_error,
        "useAt": use_at,
        "endAt": end_at,
        "useCutout": bool(cutout_url),
    }

@app.get("/api/library-images")
def api_library_images():
    """List images in doomsday_images/, uploads/, and cutouts/ for instant template replacement."""
    cutout_stems = {p.stem.lower(): f"/media/cutouts/{p.name}" for p in CUTOUTS_DIR.glob("*") if p.suffix.lower() in ALLOWED_IMAGE_EXT}
    items = []
    for folder_label, folder_path, url_prefix in (
        ("doomsday_images", DOOMSDAY_IMAGES_DIR, "/media/doomsday"),
        ("uploads", UPLOADS_DIR, "/media/uploads"),
        ("cutouts", CUTOUTS_DIR, "/media/cutouts"),
    ):
        if not folder_path.exists():
            continue
        for p in sorted(folder_path.iterdir(), key=lambda x: x.name.lower()):
            if not p.is_file() or p.suffix.lower() not in ALLOWED_IMAGE_EXT:
                continue
            stem_lo = p.stem.lower()
            matched_cut = None
            if folder_label != "cutouts":
                for c_stem, c_url in cutout_stems.items():
                    if stem_lo in c_stem or c_stem.replace("_cut", "").endswith(stem_lo.lstrip("0123456789_")):
                        matched_cut = c_url
                        break
            items.append({
                "name": p.name,
                "folder": folder_label,
                "url": f"{url_prefix}/{p.name}",
                "cutoutUrl": matched_cut or (f"{url_prefix}/{p.name}" if folder_label == "cutouts" else None),
            })
    return {"images": items}

@app.post("/api/library-images/remove-bg")
async def api_library_remove_bg(
    url: str = Form(...),
    model_name: Optional[str] = Form(default="u2net_human_seg"),
    alpha_matting: bool = Form(default=False),
):
    """Run local rembg on any image in /media/doomsday/ or /media/uploads/ (handles GIF first frame too)."""
    if url.startswith("/media/doomsday/"):
        rel = url[len("/media/doomsday/"):]
        src_path = DOOMSDAY_IMAGES_DIR / rel
    elif url.startswith("/media/uploads/"):
        rel = url[len("/media/uploads/"):]
        src_path = UPLOADS_DIR / rel
    elif url.startswith("/media/cutouts/"):
        return {"cutoutUrl": url}
    else:
        raise HTTPException(status_code=400, detail="Unsupported image URL for background removal.")

    if not src_path.exists():
        raise HTTPException(status_code=404, detail=f"Source image not found: {src_path.name}")

    unload_whisper()
    # Keep stem ASCII-safe for static URLs
    safe_stem = "".join(ch if (ch.isascii() and (ch.isalnum() or ch in "-_")) else "_" for ch in src_path.stem).strip("_") or "cut"
    if src_path.suffix.lower() == ".gif":
        from PIL import Image
        im = Image.open(src_path)
        if getattr(im, "n_frames", 1) > 1:
            im.seek(max(0, im.n_frames // 3))
        tmp_png = TEMP_DIR / f"{safe_stem}_gif_frame.png"
        im.convert("RGB").save(tmp_png)
        input_for_rembg = tmp_png
    else:
        input_for_rembg = src_path

    chosen_model = model_name or REMBG_MODEL
    cut_name = f"lib_{safe_stem}_{chosen_model}_cut.png"
    cut_path = CUTOUTS_DIR / cut_name
    try:
        remove_background(input_for_rembg, cut_path, model_name=chosen_model, alpha_matting=alpha_matting)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Cutout failed: {exc}")
    finally:
        if src_path.suffix.lower() == ".gif" and input_for_rembg.exists():
            input_for_rembg.unlink(missing_ok=True)
    return {"cutoutUrl": f"/media/cutouts/{cut_name}"}

@app.post("/api/images/remove-bg")
async def api_remove_bg_existing(url: str = Form(...), model_name: Optional[str] = Form(default=None), alpha_matting: bool = Form(default=False)):
    if not url.startswith("/media/uploads/"):
        raise HTTPException(status_code=400, detail="Expected an uploaded image URL under /media/uploads/.")
    filename = Path(url).name
    orig_path = UPLOADS_DIR / filename
    if not orig_path.exists():
        raise HTTPException(status_code=404, detail="Original image not found.")
    unload_whisper()
    cut_name = f"{orig_path.stem}_{model_name or REMBG_MODEL}_cut.png"
    cut_path = CUTOUTS_DIR / cut_name
    try:
        remove_background(orig_path, cut_path, model_name=model_name or None, alpha_matting=alpha_matting)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Cutout failed: {exc}")
    return {"cutoutUrl": f"/media/cutouts/{cut_name}"}

# --- Custom Fonts ---
@app.get("/api/fonts")
def api_list_fonts():
    fonts = []
    for p in sorted(FONTS_DIR.glob("*")):
        if p.suffix.lower() in ALLOWED_FONT_EXT:
            family = p.stem.split("_", 2)[-1].replace("-", " ") if p.stem.startswith("fnt_") else p.stem
            fonts.append({"family": family, "url": f"/media/fonts/{p.name}", "filename": p.name})
    return {"fonts": fonts}

@app.post("/api/fonts/upload")
async def api_upload_font(file: UploadFile = File(...), family: str = Form(default="")):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_FONT_EXT:
        raise HTTPException(status_code=400, detail=f"Unsupported font format '{ext}'. Allowed: {sorted(ALLOWED_FONT_EXT)}")
    safe_family = (family.strip() or Path(file.filename or "CustomFont").stem).replace("_", " ")
    slug = "".join(ch if ch.isalnum() or ch == "-" else "-" for ch in safe_family)[:40]
    uid = f"fnt_{uuid.uuid4().hex[:6]}_{slug}{ext}"
    dest = FONTS_DIR / uid
    with dest.open("wb") as f:
        shutil.copyfileobj(file.file, f)
    return {"family": safe_family, "url": f"/media/fonts/{uid}", "filename": uid}

# --- Auto Project Generator ---
@app.post("/api/generate")
def api_generate_project(req: GenerateRequest):
    try:
        project = build_project(
            title=req.title,
            transcript_text=req.transcriptText,
            raw_cues=[c.model_dump() for c in req.cues],
            images=[i.model_dump() for i in req.images],
            audio_url=req.audioUrl,
            audio_name=req.audioName,
            audio_duration=req.audioDuration,
            aspect=req.aspect.model_dump(),
            fps=req.fps,
            palette=req.palette.model_dump(),
            use_gemini=req.useGemini,
            gemini_api_key=req.geminiApiKey,
        )
        return {"project": project}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

# --- Save / Load Projects ---
@app.post("/api/projects")
def api_save_project(project: Project):
    dest = PROJECTS_DIR / f"{project.id}.json"
    dest.write_text(project.model_dump_json(indent=2), encoding="utf-8")
    return {"saved": True, "id": project.id, "path": str(dest)}

@app.get("/api/projects")
def api_list_projects():
    items = []
    for p in sorted(PROJECTS_DIR.glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
            items.append({"id": d.get("id", p.stem), "title": d.get("title", p.stem), "duration": d.get("duration", 0), "aspect": d.get("aspect")})
        except Exception:
            continue
    return {"projects": items}

@app.get("/api/projects/{project_id}")
def api_get_project(project_id: str):
    p = PROJECTS_DIR / f"{project_id}.json"
    if not p.exists():
        raise HTTPException(status_code=404, detail="Project not found")
    return {"project": json.loads(p.read_text(encoding="utf-8"))}

# --- Fast Live Streaming Export (batched MJPEG -> FFmpeg image2pipe, zero temp files!) ---
@app.post("/api/export/stream/init")
def api_export_stream_init(
    fps: int = Form(default=30),
    audio_url: Optional[str] = Form(default=None),
    audio_clips_json: Optional[str] = Form(default=None),
    duration: Optional[float] = Form(default=None),
):
    unload_whisper()
    unload_cutout_models()
    audio_path = None
    if audio_url and audio_url.startswith("/media/audio/"):
        candidate = AUDIO_DIR / Path(audio_url).name
        if candidate.exists():
            audio_path = candidate
    resolved_clips: Optional[List[dict]] = None
    if audio_clips_json:
        try:
            raw_clips = json.loads(audio_clips_json)
            if isinstance(raw_clips, list):
                resolved_clips = []
                for c in raw_clips:
                    u = str(c.get("url") or "")
                    if not u.startswith("/media/audio/"):
                        continue
                    fp = AUDIO_DIR / Path(u).name
                    if not fp.exists():
                        continue
                    resolved_clips.append({**c, "path": fp})
        except Exception:
            resolved_clips = None
    stamp = uuid.uuid4().hex[:8]
    job_id = f"exp_{stamp}"
    out_mp4 = EXPORTS_DIR / f"{job_id}.mp4"
    temp_mkv = TEMP_DIR / f"{job_id}.mkv"
    stderr_log = TEMP_DIR / f"{job_id}.err.log"
    try:
        return start_stream_export(
            out_mp4,
            stderr_log,
            fps=fps,
            audio_path=audio_path,
            duration=duration,
            temp_mkv=temp_mkv,
            job_id=job_id,
            audio_clips=resolved_clips,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

@app.post("/api/export/stream/batch")
async def api_export_stream_batch(
    request: Request,
    job_id: str = Query(...),
    batch_index: int = Query(...),
    frame_count: int = Query(default=1),
):
    body = await request.body()
    if not body:
        raise HTTPException(status_code=400, detail="Empty frame batch payload.")
    try:
        return await asyncio.to_thread(write_stream_batch, job_id, batch_index, frame_count, body)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

@app.post("/api/export/stream/finalize")
async def api_export_stream_finalize(job_id: str = Form(...)):
    try:
        info = await asyncio.to_thread(finalize_stream_export, job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))
    return {"downloadUrl": f"/api/export/download/{info['filename']}", **info}

@app.post("/api/export/stream/cancel")
def api_export_stream_cancel(job_id: str = Form(...)):
    return {"canceled": cancel_stream_export(job_id)}

# --- Frame Sequence -> MP4 Export (legacy fallback) ---
@app.post("/api/export/init")
def api_export_init():
    job_id = f"exp_{uuid.uuid4().hex[:8]}"
    frames_dir = TEMP_DIR / job_id
    frames_dir.mkdir(parents=True, exist_ok=True)
    return {"jobId": job_id}

@app.post("/api/export/frame")
async def api_export_frame(job_id: str = Form(...), index: int = Form(...), frame: UploadFile = File(...)):
    frames_dir = TEMP_DIR / job_id
    if not frames_dir.exists():
        raise HTTPException(status_code=404, detail="Export job not found.")
    dest = frames_dir / f"frame_{index:05d}.jpg"
    with dest.open("wb") as f:
        shutil.copyfileobj(frame.file, f)
    return {"ok": True, "index": index}

@app.post("/api/export/finalize")
def api_export_finalize(
    job_id: str = Form(...),
    fps: int = Form(default=30),
    audio_url: Optional[str] = Form(default=None),
    duration: Optional[float] = Form(default=None),
):
    unload_whisper()
    unload_cutout_models()
    frames_dir = TEMP_DIR / job_id
    if not frames_dir.exists():
        raise HTTPException(status_code=404, detail="Export job not found.")
    audio_path = None
    if audio_url and audio_url.startswith("/media/audio/"):
        candidate = AUDIO_DIR / Path(audio_url).name
        if candidate.exists():
            audio_path = candidate
    out_mp4 = EXPORTS_DIR / f"{job_id}.mp4"
    try:
        info = encode_frames_to_mp4(frames_dir, out_mp4, fps=fps, audio_path=audio_path, duration=duration)
    finally:
        shutil.rmtree(frames_dir, ignore_errors=True)
    return {"downloadUrl": f"/api/export/download/{job_id}.mp4", **info}

@app.get("/api/export/download/{filename}")
def api_download_export(filename: str):
    path = EXPORTS_DIR / Path(filename).name
    if not path.exists():
        raise HTTPException(status_code=404, detail="Export file not found.")
    return FileResponse(str(path), media_type="video/mp4", filename=path.name)

@app.post("/api/export/remux")
async def api_export_remux(video: UploadFile = File(...), audio_url: Optional[str] = Form(default=None)):
    job_id = f"exp_{uuid.uuid4().hex[:8]}"
    webm_path = TEMP_DIR / f"{job_id}.webm"
    with webm_path.open("wb") as f:
        shutil.copyfileobj(video.file, f)
    audio_path = AUDIO_DIR / Path(audio_url).name if (audio_url and audio_url.startswith("/media/audio/")) else None
    out_mp4 = EXPORTS_DIR / f"{job_id}.mp4"
    try:
        info = remux_webm_to_mp4(webm_path, out_mp4, audio_path=audio_path)
    finally:
        webm_path.unlink(missing_ok=True)
    return {"downloadUrl": f"/api/export/download/{job_id}.mp4", **info}
