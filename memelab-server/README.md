# MemeLab Localhost Server

Dedicated Node.js + Express localhost backend powering the `/memelab` route in Motion Studio.

## Supported Platforms
- **Instagram** (`POST /api/instagram`): Posts, Carousels (mixed photos + videos), Reels, TV, Stories, Highlights, Profiles — includes all photo `available_resolutions`.
- **Snapchat** (`POST /api/snapchat`): Stories, Highlights, Spotlight (Snap Reels), Profiles — parses `__NEXT_DATA__` + DOM player slides.
- **YouTube** (`POST /api/youtube`): Videos & Shorts — combined MP4 formats, HD video-only formats (auto-merged with audio via FFmpeg `/api/yt-mux`), audio-only formats (with MP3 extraction), and all thumbnail sizes.
- **Twitter / X** (`POST /api/twitter`): Videos, GIFs, Photos (all sizes: `orig`, `large`, `medium`, `small`), and mixed tweets.
- **Pinterest** (`POST /api/pinterest`): Video pins, Photo pins (all sizes: `originals`, `1200x`, `736x`, `564x`, `474x`, `236x`), Idea/Story pins, Carousel pins, and `pin.it` shortlinks.

## Start on Localhost
```powershell
cd memelab-server
npm install
npm start
```
Runs at `http://localhost:5050` (Vite proxies `/memelab-api/*` to `http://127.0.0.1:5050/api/*`, leaving port `5000` free if WaveSync-Backend is running).

## Auto-Detected Local Tools
- Chrome / Chromium / Edge (reuses `~/.cache/puppeteer/...`, Chrome, or Edge — no extra Chrome download needed!)
- `yt-dlp` (used for YouTube, Shorts, IG stories/highlights, fallbacks)
- `ffmpeg` (used for merging HD YouTube video + audio, MP3 extraction, and HLS `.m3u8` downloads)

## Optional Cookies (for login-gated Stories/Highlights or YouTube bot check)
Export Netscape-format cookies with the "Get cookies.txt LOCALLY" browser extension and place:
- `memelab-server/instagram_cookies.txt` (or set `INSTAGRAM_COOKIES_FILE` in `.env`)
- `memelab-server/youtube_cookies.txt` (or set `YOUTUBE_COOKIES_FILE` in `.env`)
