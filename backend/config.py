import os
from pathlib import Path
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
load_dotenv(BACKEND_DIR / ".env")

STORAGE_DIR = BACKEND_DIR / "storage"
UPLOADS_DIR = STORAGE_DIR / "uploads"
CUTOUTS_DIR = STORAGE_DIR / "cutouts"
AUDIO_DIR = STORAGE_DIR / "audio"
VIDEOS_DIR = STORAGE_DIR / "videos"
FONTS_DIR = STORAGE_DIR / "fonts"
PROJECTS_DIR = STORAGE_DIR / "projects"
EXPORTS_DIR = STORAGE_DIR / "exports"
TEMP_DIR = STORAGE_DIR / "tmp"
REFERENCES_DIR = STORAGE_DIR / "references"
TEMPLATES_DIR = BACKEND_DIR / "templates"
CUSTOM_TEMPLATES_DIR = TEMPLATES_DIR / "custom"
PREMIUM_TEMPLATES_DIR = TEMPLATES_DIR / "premium"
DOOMSDAY_IMAGES_DIR = BACKEND_DIR.parent / "doomsday_images"

for d in (
    STORAGE_DIR, UPLOADS_DIR, CUTOUTS_DIR, AUDIO_DIR, VIDEOS_DIR,
    FONTS_DIR, PROJECTS_DIR, EXPORTS_DIR, TEMP_DIR, REFERENCES_DIR,
    TEMPLATES_DIR, CUSTOM_TEMPLATES_DIR, PREMIUM_TEMPLATES_DIR, DOOMSDAY_IMAGES_DIR
):
    d.mkdir(parents=True, exist_ok=True)

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.8-flash").strip()

WHISPER_MODEL = os.getenv("WHISPER_MODEL", "small").strip()
WHISPER_COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8").strip()
WHISPER_BEAM_SIZE = int(os.getenv("WHISPER_BEAM_SIZE", "3"))
WHISPER_THREADS = int(os.getenv("WHISPER_THREADS", "4"))

REMBG_MODEL = os.getenv("REMBG_MODEL", "silueta").strip()
FFMPEG_ENCODER = os.getenv("FFMPEG_ENCODER", "auto").strip()

ALLOWED_AUDIO_EXT = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".webm"}
ALLOWED_VIDEO_EXT = {".mp4", ".webm", ".mov", ".m4v", ".mkv"}
ALLOWED_IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".svg", ".bmp", ".gif"}
ALLOWED_FONT_EXT = {".ttf", ".otf", ".woff", ".woff2"}
ALLOWED_TRANSCRIPT_EXT = {".txt", ".srt", ".vtt", ".json"}

ASPECT_PRESETS = {
    "9:16": {"label": "9:16 Vertical", "width": 1080, "height": 1920},
    "16:9": {"label": "16:9 YouTube", "width": 1920, "height": 1080},
    "1:1": {"label": "1:1 Square", "width": 1080, "height": 1080},
    "4:5": {"label": "4:5 Portrait", "width": 1080, "height": 1350},
    "4:3": {"label": "4:3 Classic", "width": 1440, "height": 1080},
    "21:9": {"label": "21:9 Ultrawide", "width": 2560, "height": 1080},
}
