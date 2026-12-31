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

import urllib.parse
import urllib.request
from config import (
    ALLOWED_AUDIO_EXT, ALLOWED_FONT_EXT, ALLOWED_IMAGE_EXT, ALLOWED_TRANSCRIPT_EXT, ALLOWED_VIDEO_EXT,
    ASPECT_PRESETS, ASSETS_DIR, AUDIO_DIR, CUSTOM_TEMPLATES_DIR, CUTOUTS_DIR, DIRECTOR_DIR,
    DOOMSDAY_IMAGES_DIR, EXCLUDED_WORKSPACE_FOLDERS, EXPORTS_DIR, FONTS_DIR, GEMINI_API_KEY,
    GEMINI_MODEL, PEXELS_API_KEY, PIXABAY_API_KEY, PREMIUM_TEMPLATES_DIR, PROJECT_ROOT,
    PROJECTS_DIR, QA_DIR, REFERENCES_DIR, REMBG_MODEL, SFX_DIR, STORAGE_DIR, STYLES_DIR,
    TEMP_DIR, TRACKS_DIR, UPLOADS_DIR, VIDEOS_DIR, WHISPER_MODEL,
)
from models import GenerateRequest, Project
from services.audio_tools import build_rough_cut, detect_beats
from services.checker import check_rendered_reel
from services.compare_reel import render_compare_reel
from services.cutout import remove_background, unload_cutout_models
from services.director import (
    build_director_plan, director_plan_to_studio_project, generate_book_prompts,
    ingest_talking_clip, list_director_projects, load_plan, render_poster_reel,
    save_beat_image, scan_and_bind_images, update_director_plan,
)
from services.exporter import (
    cancel_stream_export, encode_frames_to_mp4, ffmpeg_available,
    finalize_stream_export, remux_webm_to_mp4, start_stream_export, write_stream_batch,
)
from services.hop_effects import get_hop_effects_bundle
from services.planner import build_project, generate_shot_list
from services.sfx import ensure_sfx_pack, sfx_license_csv
from services.smart_crop import find_focal_point
from services.speaker_track import build_speaker_matte_video, detect_face_track, extract_speaker_cutout_still, tracker_capabilities
from services.style_library import (
    append_style_rule, extract_reference_opening_sheet, get_style, list_styles, save_style,
)
from services.template_loader import delete_custom_template, list_style_packs, list_templates, save_template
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

def _safe_workspace_path(rel_path: str) -> Path:
    """Resolve a path inside a non-excluded custom folder under PROJECT_ROOT (blocks traversal & code dirs)."""
    clean = urllib.parse.unquote(rel_path or "").replace("\\", "/").lstrip("/")
    parts = [p for p in clean.split("/") if p]
    if not parts or any(p in (".", "..") or p.startswith(".") for p in parts):
        raise HTTPException(status_code=400, detail="Invalid workspace media path.")
    if parts[0].lower() in EXCLUDED_WORKSPACE_FOLDERS:
        raise HTTPException(status_code=403, detail="Access to system folder denied.")
    target = (PROJECT_ROOT / Path(*parts)).resolve()
    try:
        target.relative_to(PROJECT_ROOT.resolve())
    except ValueError:
        raise HTTPException(status_code=403, detail="Path escapes workspace root.")
    return target


def _iter_workspace_media(allowed_exts: set[str], max_depth: int = 3):
    """Discover all media files in custom MemeLab / project folders under PROJECT_ROOT."""
    root = PROJECT_ROOT.resolve()
    if not root.exists():
        return
    skip = EXCLUDED_WORKSPACE_FOLDERS
    for top in sorted(root.iterdir(), key=lambda x: x.name.lower()):
        if not top.is_dir() or top.name.startswith(".") or top.name.lower() in skip:
            continue
        for p in sorted(top.rglob("*"), key=lambda x: str(x).lower()):
            if not p.is_file():
                continue
            rel = p.relative_to(root)
            if len(rel.parts) > max_depth + 1:
                continue
            if any(part.startswith(".") or part.lower() in skip for part in rel.parts[:-1]):
                continue
            if p.suffix.lower() not in allowed_exts:
                continue
            meta = {}
            meta_file = Path(f"{p}.meta.json")
            if meta_file.exists():
                try:
                    meta = json.loads(meta_file.read_text(encoding="utf-8"))
                except Exception:
                    meta = {}
            rel_folder = "/".join(rel.parts[:-1])
            url_enc = "/".join(urllib.parse.quote(part) for part in rel.parts)
            yield p, rel_folder, f"/api/workspace-media/{url_enc}", meta


def _resolve_local_media_url(url: str) -> Optional[Path]:
    """Resolve any local Motion Studio media URL (/media/* or /api/workspace-media/*) to a disk Path."""
    u = str(url or "").strip()
    if u.startswith("/media/audio/"):
        p = AUDIO_DIR / Path(urllib.parse.unquote(u[len("/media/audio/"):])).name
        return p if p.exists() else None
    if u.startswith("/media/sfx/"):
        p = SFX_DIR / Path(urllib.parse.unquote(u[len("/media/sfx/"):])).name
        return p if p.exists() else None
    if u.startswith("/media/videos/"):
        p = VIDEOS_DIR / Path(urllib.parse.unquote(u[len("/media/videos/"):])).name
        return p if p.exists() else None
    if u.startswith("/media/references/"):
        p = REFERENCES_DIR / Path(urllib.parse.unquote(u[len("/media/references/"):])).name
        return p if p.exists() else None
    if u.startswith("/media/uploads/"):
        p = UPLOADS_DIR / Path(urllib.parse.unquote(u[len("/media/uploads/"):])).name
        return p if p.exists() else None
    if u.startswith("/media/cutouts/"):
        p = CUTOUTS_DIR / Path(urllib.parse.unquote(u[len("/media/cutouts/"):])).name
        return p if p.exists() else None
    if u.startswith("/media/doomsday/"):
        p = DOOMSDAY_IMAGES_DIR / urllib.parse.unquote(u[len("/media/doomsday/"):])
        return p if p.exists() else None
    if u.startswith("/media/exports/"):
        p = EXPORTS_DIR / Path(urllib.parse.unquote(u[len("/media/exports/"):])).name
        return p if p.exists() else None
    if u.startswith("/media/tracks/"):
        p = TRACKS_DIR / Path(urllib.parse.unquote(u[len("/media/tracks/"):])).name
        return p if p.exists() else None
    if u.startswith("/media/director/"):
        rel = urllib.parse.unquote(u[len("/media/director/"):]).replace("\\", "/").lstrip("/")
        if ".." not in rel.split("/"):
            p = (DIRECTOR_DIR / rel).resolve()
            try:
                p.relative_to(DIRECTOR_DIR.resolve())
                if p.exists():
                    return p
            except ValueError:
                pass
        return None
    if u.startswith("/api/workspace-media/"):
        try:
            p = _safe_workspace_path(u[len("/api/workspace-media/"):])
            return p if p.exists() else None
        except HTTPException:
            return None
    return None


@app.get("/api/workspace-media/{rel_path:path}")
def api_workspace_media(rel_path: str):
    target = _safe_workspace_path(rel_path)
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found.")
    allowed = ALLOWED_IMAGE_EXT | ALLOWED_VIDEO_EXT | ALLOWED_AUDIO_EXT
    if target.suffix.lower() not in allowed:
        raise HTTPException(status_code=403, detail="File type not allowed.")
    return FileResponse(str(target))


@app.get("/api/health")
def health():
    memelab_online = False
    try:
        with urllib.request.urlopen("http://127.0.0.1:5050/api/health", timeout=0.6) as resp:
            memelab_online = resp.status == 200
    except Exception:
        memelab_online = False
    return {
        "status": "ok",
        "whisperModel": WHISPER_MODEL,
        "rembgModel": REMBG_MODEL,
        "ffmpegAvailable": ffmpeg_available(),
        "ffprobeAvailable": shutil.which("ffprobe") is not None,
        "ytdlpAvailable": shutil.which("yt-dlp") is not None,
        "memelabOnline": memelab_online,
        "geminiConfigured": bool(GEMINI_API_KEY),
        "geminiModel": GEMINI_MODEL,
        "pexelsConfigured": bool(PEXELS_API_KEY),
        "pixabayConfigured": bool(PIXABAY_API_KEY),
        "trackerCapabilities": tracker_capabilities(),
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
    tpls = list_templates()
    return {
        "templates": tpls,
        "packs": list_style_packs(tpls),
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

@app.get("/api/sfx")
def api_list_sfx():
    return {"sfx": ensure_sfx_pack()}

@app.get("/api/sfx/csv")
def api_sfx_csv():
    from fastapi.responses import PlainTextResponse
    return PlainTextResponse(sfx_license_csv(), media_type="text/csv", headers={"Content-Disposition": "attachment; filename=sounds.csv"})

@app.get("/api/exports/list")
def api_list_exports():
    items = []
    for p in sorted(EXPORTS_DIR.glob("*.mp4"), key=lambda x: x.stat().st_mtime, reverse=True):
        meta = _probe_media(p)
        items.append({
            "filename": p.name,
            "url": f"/media/exports/{p.name}",
            "downloadUrl": f"/api/export/download/{p.name}",
            "sizeBytes": p.stat().st_size,
            "duration": meta["duration"],
            "width": meta["width"],
            "height": meta["height"],
        })
    return {"exports": items}

# --- Hop Studio Effects & Curated Resources ---
@app.get("/api/hop-effects")
def api_hop_effects():
    return get_hop_effects_bundle()

# --- Director Workflow (Stages 1, 2, 3) ---
@app.get("/api/director/projects")
def api_director_list():
    return {"projects": list_director_projects()}

@app.get("/api/director/projects/{project_id}")
def api_director_get(project_id: str):
    plan = load_plan(project_id)
    if not plan:
        raise HTTPException(status_code=404, detail="Director project not found.")
    return {"plan": plan}

@app.post("/api/director/ingest")
async def api_director_ingest(
    file: Optional[UploadFile] = File(default=None),
    video_url: Optional[str] = Form(default=None),
    title: str = Form(default=""),
    model_size: str = Form(default="small"),
):
    if file is not None:
        ext = Path(file.filename or "").suffix.lower()
        if ext not in ALLOWED_VIDEO_EXT:
            raise HTTPException(status_code=400, detail=f"Unsupported video format '{ext}'.")
        uid, dest = _save_upload(file, VIDEOS_DIR, prefix="talk_")
        clip_path = dest
        clip_title = title.strip() or Path(file.filename or uid).stem
    elif video_url:
        found = _resolve_local_media_url(video_url)
        if not found:
            raise HTTPException(status_code=404, detail="Referenced video not found.")
        clip_path = found
        clip_title = title.strip() or found.stem
    else:
        raise HTTPException(status_code=400, detail="Provide a talking-head video file or existing video URL.")
    try:
        unload_cutout_models()
        result = await asyncio.to_thread(ingest_talking_clip, clip_path, clip_title, model_size or "small")
        return result
    except Exception as exc:
        unload_whisper()
        raise HTTPException(status_code=500, detail=f"Ingest failed: {exc}")

@app.post("/api/director/plan")
async def api_director_create_plan(payload: Dict):
    try:
        plan = await asyncio.to_thread(
            build_director_plan,
            title=str(payload.get("title") or "Untitled Poster Reel"),
            who_what=str(payload.get("whoWhat") or ""),
            feeling=str(payload.get("feeling") or "serious and hopeful, like a printed poster"),
            accent_color=str(payload.get("accentColor") or "#C9182F"),
            words=payload.get("words") or [],
            duration=float(payload.get("duration") or 0.0),
            clip_path=payload.get("clipPath") or None,
            clip_url=payload.get("clipUrl") or None,
            audio_url=payload.get("audioUrl") or None,
            audio_path=payload.get("audioPath") or None,
            face_track=payload.get("faceTrack") or None,
            editor_notes=payload.get("editorNotes") or None,
            use_gemini=bool(payload.get("useGemini", False)),
            light_rule=str(payload.get("lightRule") or "one strong light from above, deep shadows"),
            color_rule=str(payload.get("colorRule") or ""),
            grain_rule=str(payload.get("grainRule") or "35mm editorial grain, sharp 50mm lens feeling, matte printed book paper"),
        )
        return {"plan": plan}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

@app.put("/api/director/projects/{project_id}")
def api_director_update(project_id: str, payload: Dict):
    try:
        return {"plan": update_director_plan(project_id, payload)}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))

@app.post("/api/director/projects/{project_id}/prompts")
def api_director_prompts(project_id: str):
    try:
        return generate_book_prompts(project_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))

@app.post("/api/director/projects/{project_id}/scan-images")
def api_director_scan_images(project_id: str):
    try:
        return scan_and_bind_images(project_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))

@app.post("/api/director/projects/{project_id}/upload-image")
async def api_director_upload_beat_image(
    project_id: str,
    filename: str = Form(...),
    file: UploadFile = File(...),
):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_IMAGE_EXT:
        raise HTTPException(status_code=400, detail=f"Unsupported image format '{ext}'.")
    content = await file.read()
    try:
        return save_beat_image(project_id, filename, content, original_ext=ext)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))

@app.post("/api/director/projects/{project_id}/render")
async def api_director_render(project_id: str, payload: Dict):
    try:
        res = await asyncio.to_thread(
            render_poster_reel,
            project_id,
            bool(payload.get("previewFirst5s", True)),
            bool(payload.get("useSpeakerCutout", True)),
            bool(payload.get("normalizeLoudness", True)),
            int(payload.get("fps", 30)),
        )
        return res
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

@app.post("/api/director/projects/{project_id}/to-studio")
async def api_director_to_studio(project_id: str):
    try:
        proj = await asyncio.to_thread(director_plan_to_studio_project, project_id)
        return {"project": proj}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

# --- Speaker Tracking & Optional Cached Video Matte ---
@app.post("/api/track/face")
async def api_track_face(payload: Dict):
    fp = _resolve_local_media_url(str(payload.get("url") or ""))
    if not fp:
        raise HTTPException(status_code=404, detail="Video not found.")
    return await asyncio.to_thread(detect_face_track, fp, float(payload.get("sampleFps", 2.0)))

@app.post("/api/track/matte")
async def api_track_matte(payload: Dict):
    fp = _resolve_local_media_url(str(payload.get("url") or ""))
    if not fp:
        raise HTTPException(status_code=404, detail="Video not found.")
    out = await asyncio.to_thread(
        build_speaker_matte_video,
        fp,
        float(payload.get("startSec", 0.0)),
        float(payload.get("durationSec", 5.0)),
        int(payload.get("fps", 12)),
    )
    if not out:
        raise HTTPException(status_code=500, detail="Could not generate matte video.")
    return {"matteUrl": f"/media/tracks/{out.name}", "filename": out.name}

# --- Taste / House Style Library ---
@app.get("/api/styles")
def api_styles_list():
    return {"styles": list_styles()}

@app.get("/api/styles/{style_id}")
def api_styles_get(style_id: str):
    st = get_style(style_id)
    if not st:
        raise HTTPException(status_code=404, detail="Style not found.")
    return {"style": st}

@app.post("/api/styles")
def api_styles_save(payload: Dict):
    try:
        return {"style": save_style(payload)}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

@app.post("/api/styles/{style_id}/rule")
def api_styles_append_rule(style_id: str, payload: Dict):
    try:
        return {
            "style": append_style_rule(
                style_id,
                str(payload.get("time") or "general"),
                str(payload.get("rule") or ""),
                bool(payload.get("addToNever", False)),
            )
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

@app.post("/api/styles/reference-sheet")
async def api_styles_reference_sheet(file: UploadFile = File(...)):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_VIDEO_EXT:
        raise HTTPException(status_code=400, detail=f"Unsupported video format '{ext}'.")
    uid, dest = _save_upload(file, REFERENCES_DIR, prefix="ref_")
    try:
        res = await asyncio.to_thread(extract_reference_opening_sheet, dest, Path(uid).stem)
        return {**res, "videoUrl": f"/media/references/{uid}"}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

# --- Checker / Picky-Editor QA (Stage 4) ---
@app.post("/api/qa/check")
async def api_qa_check(payload: Dict):
    video_url = str(payload.get("videoUrl") or "")
    fp = _resolve_local_media_url(video_url)
    if not fp:
        raise HTTPException(status_code=404, detail="Video file not found.")
    plan = payload.get("plan")
    if not plan and payload.get("directorProjectId"):
        plan = load_plan(str(payload["directorProjectId"]))
    try:
        return await asyncio.to_thread(
            check_rendered_reel,
            fp,
            plan,
            bool(payload.get("retranscribe", False)),
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

@app.post("/api/qa/upload-and-check")
async def api_qa_upload_and_check(
    file: UploadFile = File(...),
    director_project_id: Optional[str] = Form(default=None),
    retranscribe: bool = Form(default=False),
):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_VIDEO_EXT:
        raise HTTPException(status_code=400, detail=f"Unsupported video format '{ext}'.")
    uid, dest = _save_upload(file, EXPORTS_DIR, prefix="chk_")
    plan = load_plan(director_project_id) if director_project_id else None
    try:
        res = await asyncio.to_thread(check_rendered_reel, dest, plan, retranscribe)
        return {**res, "videoUrl": f"/media/exports/{uid}"}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

# --- Compare Reel: RAW vs EDITED (Stage 5) ---
@app.post("/api/compare/render")
async def api_compare_render(payload: Dict):
    raw_fp = _resolve_local_media_url(str(payload.get("rawUrl") or ""))
    ed_fp = _resolve_local_media_url(str(payload.get("editedUrl") or ""))
    if not raw_fp:
        raise HTTPException(status_code=404, detail="RAW video not found.")
    if not ed_fp:
        raise HTTPException(status_code=404, detail="EDITED video not found.")
    try:
        return await asyncio.to_thread(
            render_compare_reel,
            raw_fp,
            ed_fp,
            str(payload.get("headline") or ""),
            str(payload.get("layout") or "stacked"),
            str(payload.get("accent") or "#C9182F"),
            bool(payload.get("previewOnly", True)),
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

@app.get("/api/library-audio")
def api_library_audio():
    items = []
    for p in sorted(AUDIO_DIR.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
        if p.is_file() and p.suffix.lower() in ALLOWED_AUDIO_EXT:
            meta = _probe_media(p)
            items.append({
                "name": p.stem,
                "filename": p.name,
                "folder": "audio",
                "url": f"/media/audio/{p.name}",
                "duration": meta["duration"],
                "tags": [],
            })
    for p, rel_folder, ws_url, sidecar in _iter_workspace_media(ALLOWED_AUDIO_EXT):
        meta = _probe_media(p)
        items.append({
            "name": sidecar.get("title") or p.stem,
            "filename": p.name,
            "folder": rel_folder,
            "url": ws_url,
            "duration": meta["duration"] or float(sidecar.get("duration") or 0),
            "tags": sidecar.get("tags") or [],
            "platform": sidecar.get("platform") or "",
        })
    return {"audio": items}

@app.post("/api/audio/rough-cut")
async def api_audio_rough_cut(payload: Dict):
    url = str(payload.get("url") or "")
    target = _resolve_local_media_url(url)
    if not target:
        raise HTTPException(status_code=404, detail="Audio file not found.")
    meta = _probe_media(target)
    duration = float(payload.get("duration") or meta["duration"] or 0.0)
    if duration <= 0:
        raise HTTPException(status_code=400, detail="Could not determine audio duration.")
    result = await asyncio.to_thread(
        build_rough_cut,
        target,
        duration,
        payload.get("words") or [],
        float(payload.get("noiseDb", -32.0)),
        float(payload.get("minSilenceDur", 0.45)),
        float(payload.get("padding", 0.08)),
        bool(payload.get("removeFillers", True)),
    )
    return result

@app.post("/api/audio/beats")
async def api_audio_beats(payload: Dict):
    url = str(payload.get("url") or "")
    target = _resolve_local_media_url(url)
    if not target:
        raise HTTPException(status_code=404, detail="Audio file not found.")
    return await asyncio.to_thread(
        detect_beats,
        target,
        float(payload.get("minGap", 0.28)),
    )

@app.get("/api/audio/waveform/{filename}")
async def api_audio_waveform(filename: str, bins: int = Query(default=160, ge=24, le=400)):
    target = AUDIO_DIR / Path(filename).name
    if not target.exists():
        target = SFX_DIR / Path(filename).name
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
                "tags": [],
            })
    for p, rel_folder, ws_url, sidecar in _iter_workspace_media(ALLOWED_VIDEO_EXT):
        meta = _probe_media(p)
        items.append({
            "name": sidecar.get("title") or p.name,
            "filename": p.name,
            "folder": rel_folder,
            "url": ws_url,
            "duration": meta["duration"] or float(sidecar.get("duration") or 0),
            "width": meta["width"],
            "height": meta["height"],
            "tags": sidecar.get("tags") or [],
            "platform": sidecar.get("platform") or "",
            "trimmed": bool(sidecar.get("trimmed", False)),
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
    """List images across doomsday_images/, uploads/, cutouts/, AND all MemeLab custom folders."""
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
                "tags": [],
            })
    for p, rel_folder, ws_url, sidecar in _iter_workspace_media(ALLOWED_IMAGE_EXT):
        safe_stem = "".join(ch if (ch.isascii() and (ch.isalnum() or ch in "-_")) else "_" for ch in p.stem).strip("_").lower()
        matched_cut = None
        for c_stem, c_url in cutout_stems.items():
            if safe_stem and safe_stem in c_stem:
                matched_cut = c_url
                break
        items.append({
            "name": sidecar.get("title") or p.name,
            "filename": p.name,
            "folder": rel_folder,
            "url": ws_url,
            "cutoutUrl": matched_cut,
            "tags": sidecar.get("tags") or [],
            "platform": sidecar.get("platform") or "",
        })
    return {"images": items}

@app.post("/api/library-images/remove-bg")
async def api_library_remove_bg(
    url: str = Form(...),
    model_name: Optional[str] = Form(default="u2net_human_seg"),
    alpha_matting: bool = Form(default=False),
):
    """Run local rembg on any image in /media/doomsday/, /media/uploads/, or /api/workspace-media/."""
    if url.startswith("/media/cutouts/"):
        return {"cutoutUrl": url}
    src_path = _resolve_local_media_url(url)
    if not src_path or not src_path.exists():
        raise HTTPException(status_code=404, detail="Source image not found or unsupported URL.")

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

@app.post("/api/assets/batch-cutout")
async def api_assets_batch_cutout(payload: Dict):
    urls: List[str] = payload.get("urls") or []
    model_name: str = str(payload.get("modelName") or REMBG_MODEL)
    results = []
    unload_whisper()
    for url in urls[:25]:
        src_path = _resolve_local_media_url(url)
        if not src_path:
            results.append({"url": url, "ok": False, "error": "Not found"})
            continue
        safe_stem = "".join(ch if (ch.isascii() and (ch.isalnum() or ch in "-_")) else "_" for ch in src_path.stem).strip("_") or "cut"
        cut_name = f"lib_{safe_stem}_{model_name}_cut.png"
        cut_path = CUTOUTS_DIR / cut_name
        try:
            if not cut_path.exists():
                await asyncio.to_thread(remove_background, src_path, cut_path, model_name)
            results.append({"url": url, "ok": True, "cutoutUrl": f"/media/cutouts/{cut_name}"})
        except Exception as exc:
            results.append({"url": url, "ok": False, "error": str(exc)})
    return {"results": results}

@app.post("/api/images/focal-point")
async def api_image_focal_point(payload: Dict):
    target = _resolve_local_media_url(str(payload.get("url") or ""))
    if not target:
        raise HTTPException(status_code=404, detail="Image not found.")
    return await asyncio.to_thread(find_focal_point, target)

@app.post("/api/assets/search")
async def api_assets_search(payload: Dict):
    """Search local workspace assets + optional Pexels/Pixabay stock APIs by keyword."""
    query = str(payload.get("query") or "").strip()
    kind = str(payload.get("kind") or "all").lower()
    if not query:
        return {"query": "", "results": [], "providers": {"local": True, "pexels": bool(PEXELS_API_KEY), "pixabay": bool(PIXABAY_API_KEY)}}

    q_tokens = [t for t in query.lower().split() if len(t) > 1]
    results: List[Dict] = []

    # 1. Local workspace assets match
    if kind in ("all", "image", "photo", "cutout"):
        for item in api_library_images()["images"]:
            hay = f"{item['name']} {item['folder']} {' '.join(item.get('tags') or [])}".lower()
            if any(t in hay for t in q_tokens):
                results.append({"source": "local", "kind": "image", "title": item["name"], "url": item["url"], "thumb": item["url"], "cutoutUrl": item.get("cutoutUrl")})
    if kind in ("all", "video", "broll_video"):
        for item in api_library_videos()["videos"]:
            hay = f"{item['name']} {item['folder']} {' '.join(item.get('tags') or [])}".lower()
            if any(t in hay for t in q_tokens):
                results.append({"source": "local", "kind": "video", "title": item["name"], "url": item["url"], "thumb": "", "duration": item.get("duration")})

    # 2. Pexels stock API (when PEXELS_API_KEY is configured in .env)
    if PEXELS_API_KEY:
        q_enc = urllib.parse.quote(query)
        try:
            if kind in ("all", "image", "photo", "cutout"):
                req = urllib.request.Request(f"https://api.pexels.com/v1/search?query={q_enc}&per_page=8", headers={"Authorization": PEXELS_API_KEY})
                with urllib.request.urlopen(req, timeout=8) as r:
                    data = json.loads(r.read().decode("utf-8"))
                    for ph in data.get("photos") or []:
                        results.append({
                            "source": "pexels",
                            "kind": "image",
                            "title": ph.get("alt") or f"Pexels #{ph.get('id')}",
                            "url": (ph.get("src") or {}).get("large2x") or (ph.get("src") or {}).get("large"),
                            "thumb": (ph.get("src") or {}).get("medium"),
                        })
            if kind in ("all", "video", "broll_video"):
                req = urllib.request.Request(f"https://api.pexels.com/videos/search?query={q_enc}&per_page=6", headers={"Authorization": PEXELS_API_KEY})
                with urllib.request.urlopen(req, timeout=8) as r:
                    data = json.loads(r.read().decode("utf-8"))
                    for vd in data.get("videos") or []:
                        files = sorted(vd.get("video_files") or [], key=lambda x: abs((x.get("width") or 0) - 1280))
                        best = files[0] if files else None
                        if best:
                            results.append({
                                "source": "pexels",
                                "kind": "video",
                                "title": f"Pexels Video #{vd.get('id')}",
                                "url": best.get("link"),
                                "thumb": vd.get("image") or "",
                                "duration": vd.get("duration"),
                            })
        except Exception:
            pass

    # 3. Pixabay stock API (when PIXABAY_API_KEY is configured in .env)
    if PIXABAY_API_KEY:
        q_enc = urllib.parse.quote(query)
        try:
            if kind in ("all", "image", "photo", "cutout"):
                with urllib.request.urlopen(f"https://pixabay.com/api/?key={PIXABAY_API_KEY}&q={q_enc}&image_type=photo&per_page=8", timeout=8) as r:
                    data = json.loads(r.read().decode("utf-8"))
                    for hit in data.get("hits") or []:
                        results.append({
                            "source": "pixabay",
                            "kind": "image",
                            "title": hit.get("tags") or f"Pixabay #{hit.get('id')}",
                            "url": hit.get("largeImageURL"),
                            "thumb": hit.get("previewURL"),
                        })
        except Exception:
            pass

    return {
        "query": query,
        "results": results[:30],
        "providers": {"local": True, "pexels": bool(PEXELS_API_KEY), "pixabay": bool(PIXABAY_API_KEY)},
    }

@app.post("/api/assets/fetch")
async def api_assets_fetch(payload: Dict):
    """Download a remote stock image/video into motion-studio/assets/<folder>/ with sidecar .meta.json."""
    url = str(payload.get("url") or "").strip()
    kind = str(payload.get("kind") or "image").lower()
    title = str(payload.get("title") or "stock_asset").strip()
    folder = str(payload.get("folder") or "stock").strip()
    remove_bg = bool(payload.get("removeBg", False))
    if not (url.startswith("http://") or url.startswith("https://")):
        raise HTTPException(status_code=400, detail="Only http/https URLs can be fetched.")

    safe_folder = "".join(ch if (ch.isalnum() or ch in "-_") else "_" for ch in folder).strip("_") or "stock"
    dest_dir = ASSETS_DIR / safe_folder
    dest_dir.mkdir(parents=True, exist_ok=True)
    parsed = urllib.parse.urlparse(url)
    ext = Path(parsed.path).suffix.lower()
    if kind == "video" and ext not in ALLOWED_VIDEO_EXT:
        ext = ".mp4"
    elif kind != "video" and ext not in ALLOWED_IMAGE_EXT:
        ext = ".jpg"
    slug = "".join(ch if (ch.isalnum() or ch in "-_") else "_" for ch in title)[:42].strip("_") or "asset"
    fname = f"{slug}_{uuid.uuid4().hex[:6]}{ext}"
    dest = dest_dir / fname

    def _dl() -> None:
        req = urllib.request.Request(url, headers={"User-Agent": "MotionStudio/1.0"})
        with urllib.request.urlopen(req, timeout=30) as resp, dest.open("wb") as out:
            shutil.copyfileobj(resp, out)

    await asyncio.to_thread(_dl)
    meta_path = Path(f"{dest}.meta.json")
    meta_path.write_text(json.dumps({
        "filename": fname,
        "folder": f"assets/{safe_folder}",
        "title": title,
        "kind": kind,
        "source": payload.get("source") or "stock",
        "sourceUrl": url,
        "tags": [w for w in title.replace(",", " ").split() if len(w) > 2][:10],
    }, indent=2), encoding="utf-8")

    ws_url = f"/api/workspace-media/assets/{urllib.parse.quote(safe_folder)}/{urllib.parse.quote(fname)}"
    cutout_url = None
    if remove_bg and kind != "video":
        cut_name = f"lib_{slug}_{REMBG_MODEL}_cut.png"
        cut_path = CUTOUTS_DIR / cut_name
        try:
            await asyncio.to_thread(remove_background, dest, cut_path, REMBG_MODEL)
            cutout_url = f"/media/cutouts/{cut_name}"
        except Exception:
            cutout_url = None
    return {"url": ws_url, "cutoutUrl": cutout_url, "filename": fname, "folder": f"assets/{safe_folder}", "title": title}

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

# --- Auto Project Generator & Shot List ---
@app.post("/api/planner/shot-list")
def api_planner_shot_list(payload: Dict):
    try:
        return generate_shot_list(
            transcript_text=payload.get("transcriptText"),
            raw_cues=payload.get("cues") or [],
            images=payload.get("images") or [],
            videos=payload.get("videos") or [],
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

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
            videos=[v.model_dump() for v in req.videos],
            style_pack=req.stylePack,
            include_captions=req.includeCaptions,
            caption_style=req.captionStyle,
            auto_sfx=req.autoSfx,
            music_url=req.musicUrl,
            duck_music=req.duckMusic,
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
    video_audio_json: Optional[str] = Form(default=None),
    duck_music: bool = Form(default=False),
    normalize_loudness: bool = Form(default=False),
    silence_ranges_json: Optional[str] = Form(default=None),
    duration: Optional[float] = Form(default=None),
):
    unload_whisper()
    unload_cutout_models()
    audio_path = _resolve_local_media_url(audio_url) if audio_url else None
    resolved_clips: Optional[List[dict]] = None
    if audio_clips_json:
        try:
            raw_clips = json.loads(audio_clips_json)
            if isinstance(raw_clips, list):
                resolved_clips = []
                for c in raw_clips:
                    fp = _resolve_local_media_url(str(c.get("url") or ""))
                    if fp:
                        resolved_clips.append({**c, "path": fp})
        except Exception:
            resolved_clips = None
    resolved_video_audio: Optional[List[dict]] = None
    if video_audio_json:
        try:
            raw_v = json.loads(video_audio_json)
            if isinstance(raw_v, list):
                resolved_video_audio = []
                for v in raw_v:
                    fp = _resolve_local_media_url(str(v.get("url") or ""))
                    if fp:
                        resolved_video_audio.append({**v, "path": fp})
        except Exception:
            resolved_video_audio = None
    parsed_silence: Optional[List[dict]] = None
    if silence_ranges_json:
        try:
            raw_sr = json.loads(silence_ranges_json)
            if isinstance(raw_sr, list):
                parsed_silence = raw_sr
        except Exception:
            parsed_silence = None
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
            video_audio_clips=resolved_video_audio,
            duck_music=duck_music,
            normalize_loudness=normalize_loudness,
            silence_ranges=parsed_silence,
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
