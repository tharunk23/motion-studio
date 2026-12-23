# Motion Studio (React + TypeScript + FastAPI)

Local kinetic-typography & motion-graphics editor tuned for **Intel Core i7-1165G7 / 16 GB RAM / Intel Iris Xe**.

## Features Included
- **Inputs:** English audio upload (`faster-whisper` `int8` CPU with word-level timestamps) OR YouTube transcript paste / `.srt` / `.vtt` / `.txt` / `.json`.
- **Images + Cutouts:** Upload named, timestamp-cued images (`.png`, `.jpg`, `.webp`, `.svg`, `.bmp`, `.gif`) with local `rembg[cpu]` background removal (`silueta` default, `u2netp`, `isnet-general-use`).
- **Auto-Draft Planner:** Offline rule-based beat/template/arrow planner + optional `GEMINI_API_KEY` (`google-genai` SDK) via `.env` or UI.
- **6 Starter Templates:** Extracted from `video_1.mp4` (`accent_card_reveal`, `morph_shape_cutout`, `split_screen_pan`, `whip_pan_collage`, `centered_emblem_rule`, `minimal_signature`). Import more `.json` templates anytime via **Templates -> Import Template .json**.
- **Interactive Stage & Alight Motion Controls:** Drag/resize/rotate layers, shapes (square/rect, circle, triangle, line, zigzag, bracket), custom fonts (`.ttf`/`.otf`/`.woff`/`.woff2`), **smart text-to-text SVG arrows** that follow drags/resizes, **compound layer grouping** (`Ctrl+G`) & ungroup, per-segment template swap dropdowns, keyframes (`◆`), and an interactive **cubic-bezier easing curve editor**.
- **Universal Aspect Ratios:** `9:16`, `16:9`, `1:1`, `4:5`, `4:3`, `21:9`, and Custom `W×H` (normalized coordinates).
- **MP4 Export:** Deterministic in-browser Canvas frame rendering piped to local FFmpeg (`h264_qsv` Quick Sync on Iris Xe with automatic `libx264` fallback).

## Prerequisites (Windows 10/11)
1. **Python 3.12** (recommended so both `faster-whisper` and `rembg[cpu]` install cleanly)
2. **Node.js 20+ (LTS)**
3. **FFmpeg** on `PATH` (`winget install Gyan.FFmpeg`)

## Setup & Run (PowerShell)

### Terminal 1 — Backend
```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

### Terminal 2 — Frontend
```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Production build check: `npm run build` inside `frontend/`.

## Shortcuts
- `Space` — Play / Pause
- `Ctrl+Z` / `Ctrl+Y` — Undo / Redo
- `Ctrl+G` — Compound selected layers
- `Delete` — Remove selected layer(s)
