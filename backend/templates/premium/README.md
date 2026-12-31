# Premium Templates Folder

Interactive, multi-stage templates live in `backend/templates/premium/` and load automatically at the top of `/api/templates` under **Templates → Premium**.

## Dedicated Custom Engines
- `01_legacy_movie_poster.json` — **Legacy Movie Poster** (`posterConfig`)
- `02_news_explainer.json` — **News Explainer Thumbnail** (`newsConfig`)
- `03_cinema_key_art.json` — **Cinema Key-Art Poster** (`cinemaConfig`)
- `11_scarlet_letterbox.json` — **Scarlet Letterbox** (`scarletConfig`)
- `12_prism_columns.json` — **Prism Columns** (`prismConfig`)

## News Report Collection (`newsReportConfig`) — `premium/news_report/`
Every News Report template lives under `backend/templates/premium/news_report/` (recursively loaded by `template_loader.py`) and appears under **Templates → `news report`** as well as **`premium`**.
- `news_report/01_marker_pen_highlight.json` — **Marker Pen Highlight** (hand-drawn marker bars, pen-tip cursor, 5 annotation tools, boil, reorderable stroke order, optional modules)
- `news_report/02_stop_motion_collage.json` — **Stop-Motion Paper Collage** (12fps cadence, drop overshoot, scissor-cut edges, ransom-note tiles, masking tape strips, idle wiggle, reverse peel-off exit)
- `news_report/03_breaking_news_ticker.json` — **Breaking News Alert & Ticker** (impact flash, whip-pan blur, slamming bars with camera shake, blinking LIVE badge & timer, scrolling ticker, beat markers)
- `news_report/04_parallax_dolly_depth.json` — **Parallax Dolly Depth Layers** (per-layer Z parallax, focus-pull DOF, bokeh, orbit sway, light sweep, depth shadows, subtle 3D tilt)
- `news_report/05_typewriter_redaction.json` — **Typewriter, Redaction & Magnifier** (typewriter + blinking cursor, sliding redaction blocks, sharp-focus magnifier lens, card clips/tape, slamming stamp)
- `news_report/06_halftone_wipe_panels.json` — **Halftone Wipe & Panel Transitions** (alternating vertical panels, growing halftone dot reveal mask, CMYK misregistration, ink bleed bars, corner page-peel fold exit)

## Universal Minimalist Engine (`monoKitConfig`) — JSON-Only!
Every minimalist template now runs on **one shared engine** (`monoKitDefaults.ts`, `monoKitRenderer.ts`, `MonoKitInspector.tsx`). Adding a new minimalist template requires **only one new `.json` file here** — zero TypeScript edits needed!

Supported element `kind` values inside `monoKitConfig.elements[]`:
- `image` (`M-IMG`, `S-IMG`, BG cutout, grayscale/contrast/feather/blur/crop/float)
- `icon` (corner spinners/drifting accents, optional `ignoreExit: true`)
- `text` (2-line stacked heading with independent opacity, size, weight, stagger)
- `bullets` (multi-line staggered list with `sparkle` / `dot` / `dash` / `diamond` / `arrow` markers)
- `ribbon` (sweeping curved flow ribbon behind subjects)
- `shape` (`rect`, `circle`, `pill`, `line`, `ring`)

Supported `timing.exit.mode` values: `fade`, `blurOut`, `glitchFade`, `rotateFade`, `slideDown`, `slideLeft`, `zoomInFade`.
Active presets:
- `04_mono_focus.json` — **Minimalist Mono Focus**
- `05_mono_zoom_fade.json` — **Minimalist Zoom-Out Reveal**
- `06_mono_bullets_spin.json` — **Minimalist Bullet Spin-Out**
- `07_mono_tilt_statement.json` — **Minimalist Tilt Messages** (45° rotate-in + blur-out)
- `08_mono_jump_left.json` — **Minimalist Jump-In Left** (spring jump-in from left + blur-out)
- `09_mono_wave_rise.json` — **Minimalist Wave Rise** (text-only + wave ribbon, rise fade-in + fade-out)
- `10_mono_orange_depth.json` — **Orange Depth Glitch** (master-color sync, radial gradient, 2 rotatable back lines, zoom-out/zoom-in + glitch-fade)
- `13_path_stops.json` — **Path Stops** (1–4 customizable dots, rounded snake/line/arc/zigzag path, follow-path camera keyframes, word-by-word reveal, opening mask bars)
