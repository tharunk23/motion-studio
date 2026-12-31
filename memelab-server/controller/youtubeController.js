'use strict'

/**
 * youtubeController.js — Localhost YouTube & Shorts Extractor
 * ─────────────────────────────────────────────────────────────────
 * Fixes YouTube HTTP 403 Forbidden on googlevideo.com:
 *   1. Probes one format URL with Range: bytes=0-0 during extract() so
 *      403-poisoned player clients (e.g. PO-token/SABR-gated web client)
 *      are skipped automatically in favor of a downloadable client!
 *   2. Caches exact yt-dlp http_headers alongside each format URL and
 *      forwards them verbatim in /api/yt-stream (instant Range seeks!).
 *   3. /api/yt-stream re-resolves across fallback clients on 403/410 and
 *      can pipe yt-dlp -o - as a last resort.
 *   4. /api/yt-mux accepts optional height so fallback clients match the
 *      requested resolution even when format_id numbers differ per client.
 */

const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')
const axios = require('axios')
const {
  UA_DESKTOP,
  findYtDlp,
  findFfmpeg,
  getCookiesFile,
  fmtDur,
  fmtSize,
  fmtViews,
  sanitizeFilename,
  buildContentDisposition,
  runYtDlpJson,
  getTempDir,
} = require('./tools')

const isShorts = url => /youtube\.com\/shorts\//i.test(url)

const CACHE_TTL_MS = 30 * 60 * 1000
const formatUrlCache = new Map() // `${vid}:${formatId}` -> { url, headers, expiresAt }
const videoStrategyCache = new Map() // `${vid}` -> { label, args, expiresAt }

function cacheSet(map, key, value) {
  if (map.size > 400) {
    const firstKey = map.keys().next().value
    if (firstKey !== undefined) map.delete(firstKey)
  }
  map.set(key, { ...value, expiresAt: Date.now() + CACHE_TTL_MS })
}

function cacheGet(map, key) {
  const entry = map.get(key)
  if (!entry) return null
  if (Date.now() > entry.expiresAt) {
    map.delete(key)
    return null
  }
  return entry
}

function extractVideoId(url) {
  const m = String(url || '').match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/)
  return m ? m[1] : null
}

function codecShortLabel(codec) {
  const c = String(codec || '').toLowerCase()
  if (!c || c === 'none') return null
  if (c.startsWith('avc1') || c.includes('h264')) return 'H.264'
  if (c.startsWith('av01') || c.includes('av1')) return 'AV1'
  if (c.startsWith('vp09') || c.startsWith('vp9')) return 'VP9'
  if (c.startsWith('vp8')) return 'VP8'
  if (c.startsWith('mp4a') || c.includes('aac')) return 'AAC'
  if (c.includes('opus')) return 'Opus'
  if (c.includes('vorbis')) return 'Vorbis'
  if (c.includes('mp3')) return 'MP3'
  return c.split('.')[0].toUpperCase()
}

function nodeRuntimeArgs() {
  return ['--js-runtimes', `node:${process.execPath}`]
}

function buildStrategies() {
  const jsArgs = nodeRuntimeArgs()
  // Order prioritizes clients that return directly downloadable (non-403) googlevideo.com URLs
  const strategies = [
    { label: 'mediaconnect', args: ['--no-cache-dir', '--extractor-args', 'youtube:player_client=mediaconnect'] },
    { label: 'android_vr', args: ['--no-cache-dir', '--extractor-args', 'youtube:player_client=android_vr'] },

    { label: 'tv_simply', args: ['--no-cache-dir', ...jsArgs, '--extractor-args', 'youtube:player_client=tv_simply'] },
    { label: 'tv', args: ['--no-cache-dir', ...jsArgs, '--extractor-args', 'youtube:player_client=tv'] },
    { label: 'web_safari', args: ['--no-cache-dir', ...jsArgs, '--extractor-args', 'youtube:player_client=web_safari'] },
    { label: 'ios', args: ['--no-cache-dir', '--extractor-args', 'youtube:player_client=ios'] },
    { label: 'android', args: ['--no-cache-dir', '--extractor-args', 'youtube:player_client=android'] },
    { label: 'mweb', args: ['--no-cache-dir', ...jsArgs, '--extractor-args', 'youtube:player_client=mweb'] },
    { label: 'default+node', args: ['--no-cache-dir', ...jsArgs] },
  ]

  const cookiesFile = getCookiesFile('youtube')
  if (cookiesFile) {
    strategies.unshift(
      { label: 'cookies+default+node', args: ['--no-cache-dir', '--cookies', cookiesFile, ...jsArgs] },
      { label: 'cookies+tv', args: ['--no-cache-dir', '--cookies', cookiesFile, ...jsArgs, '--extractor-args', 'youtube:player_client=tv'] },
      { label: 'cookies+web_safari', args: ['--no-cache-dir', '--cookies', cookiesFile, ...jsArgs, '--extractor-args', 'youtube:player_client=web_safari'] }
    )
  }

  return strategies
}

/**
 * Clean headers from yt-dlp format.http_headers (exact User-Agent matters to googlevideo.com!)
 */
function buildFormatHeaders(rawHeaders) {
  const out = {}
  if (rawHeaders && typeof rawHeaders === 'object') {
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (v === undefined || v === null || v === '') continue
      out[k] = String(v)
    }
  }
  if (!out['User-Agent'] && !out['user-agent']) {
    out['User-Agent'] = UA_DESKTOP
  }
  return out
}

/**
 * Test a format URL with a 1-byte Range request to detect HTTP 403-gated clients early.
 */
async function probeUrlDownloadable(format) {
  if (!format?.url) return false
  try {
    const headers = {
      ...buildFormatHeaders(format.http_headers),
      Range: 'bytes=0-1',
    }
    const resp = await axios({
      method: 'get',
      url: format.url,
      responseType: 'stream',
      timeout: 7000,
      headers,
      maxRedirects: 5,
      validateStatus: () => true,
    })
    resp.data.destroy()
    return resp.status >= 200 && resp.status < 400
  } catch (_) {
    return false
  }
}

async function runYtDlpYouTube(url) {
  const bin = findYtDlp()
  if (!bin) {
    throw new Error('yt-dlp not found. Install it with "pip install yt-dlp" or set YTDLP_PATH in memelab-server/.env.')
  }

  const strategies = buildStrategies()
  const errors = []
  let firstJsonFallback = null
  let firstStrategyFallback = null

  for (const { label, args } of strategies) {
    try {
      console.log(`[yt] trying strategy: ${label}`)
      const data = await runYtDlpJson(url, args, 35000, false)
      if (!data?.id) continue

      const usable = (data.formats || []).filter(f => f && f.url && f.protocol !== 'mhtml')
      // Probe an actual downloadable stream (prefer combined mp4, else video/audio)
      const probeCandidate =
        usable.find(f => f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none' && f.ext === 'mp4') ||
        usable.find(f => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none')) ||
        usable[0]

      const ok = await probeUrlDownloadable(probeCandidate)
      if (ok) {
        console.log(`[yt] ✓ verified downloadable strategy: ${label}`)
        cacheSet(videoStrategyCache, data.id, { label, args })
        return data
      }

      console.warn(`[yt] strategy ${label} returned metadata but media URL returned 403 — trying next client...`)
      errors.push(`${label}: media URL returned 403 Forbidden`)
      if (!firstJsonFallback) {
        firstJsonFallback = data
        firstStrategyFallback = { label, args }
      }
    } catch (err) {
      const msg = err.message || ''
      errors.push(`${label}: ${msg.slice(0, 140)}`)
      if (/spawn|enoent/i.test(msg)) throw err
      if (/video unavailable|has been removed|private video|members-only/i.test(msg)) {
        throw new Error(msg.split(/\r?\n/)[0])
      }
    }
  }

  if (firstJsonFallback) {
    console.warn('[yt] warning: all probed clients returned 403 — returning metadata with embed fallback (consider updating yt-dlp: pip install -U yt-dlp)')
    cacheSet(videoStrategyCache, firstJsonFallback.id, firstStrategyFallback)
    return firstJsonFallback
  }

  const allBot = errors.every(e => /sign in|bot/i.test(e))
  if (allBot) {
    throw new Error(
      'YouTube requested bot verification. Export cookies from youtube.com using "Get cookies.txt LOCALLY", save as memelab-server/youtube_cookies.txt (or set YOUTUBE_COOKIES_FILE in .env), and retry.'
    )
  }
  throw new Error(`All YouTube strategies failed:\n${errors.slice(0, 5).join('\n')}`)
}

function pickFormats(formats) {
  if (!Array.isArray(formats) || !formats.length) {
    return {
      bestVideo: null,
      bestAudio: null,
      bestCombined: null,
      combinedFormats: [],
      allVideoFormats: [],
      allAudioFormats: [],
    }
  }

  const usable = formats.filter(f => f && f.url && f.protocol !== 'mhtml')

  const combined = usable
    .filter(f => f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none')
    .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.fps || 0) - (a.fps || 0) || (b.tbr || 0) - (a.tbr || 0))

  const videoOnly = usable
    .filter(f => f.vcodec && f.vcodec !== 'none' && (!f.acodec || f.acodec === 'none'))
    .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.fps || 0) - (a.fps || 0) || (b.tbr || 0) - (a.tbr || 0))

  const audioOnly = usable
    .filter(f => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'))
    .sort((a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0))

  const mapVideo = f => {
    const hasAudio = Boolean(f.acodec && f.acodec !== 'none')
    const fps = f.fps ? Math.round(f.fps) : null
    return {
      formatId: String(f.format_id),
      quality: f.height ? `${f.height}p` : f.format_note || String(f.format_id),
      height: f.height || null,
      width: f.width || null,
      fps,
      vcodec: f.vcodec || null,
      acodec: f.acodec || 'none',
      codecLabel: codecShortLabel(f.vcodec),
      ext: f.ext || 'mp4',
      filesize: f.filesize || f.filesize_approx || null,
      filesizeH: fmtSize(f.filesize || f.filesize_approx),
      url: f.url,
      http_headers: f.http_headers || null,
      hasAudio,
      muxRequired: !hasAudio,
    }
  }

  const scoreVideoCodec = item => {
    const v = String(item.vcodec || '').toLowerCase()
    let s = 0
    if (item.ext === 'mp4') s += 10
    if (v.startsWith('avc1') || v.includes('h264')) s += 8
    else if (v.startsWith('vp09') || v.startsWith('vp9')) s += 4
    else if (v.startsWith('av01') || v.includes('av1')) s += 2
    return s
  }

  const dedupByKey = (list, keyFn, scoreFn) => {
    const map = new Map()
    for (const item of list) {
      const k = keyFn(item)
      const prev = map.get(k)
      if (!prev || scoreFn(item) > scoreFn(prev)) {
        map.set(k, item)
      }
    }
    return [...map.values()]
  }

  const fpsBucket = f => (f.fps && f.fps >= 50 ? '60' : '30')

  const combinedFormats = dedupByKey(
    combined.map(mapVideo),
    f => `${f.height || f.quality}_${fpsBucket(f)}_${f.ext}`,
    scoreVideoCodec
  )

  const allVideoFormats = dedupByKey(
    [...combined, ...videoOnly].map(mapVideo),
    f => `${f.height || f.quality}_${fpsBucket(f)}_${f.hasAudio ? 'a' : 'v'}_${f.ext}`,
    scoreVideoCodec
  ).sort(
    (a, b) =>
      (b.height || 0) - (a.height || 0) ||
      (b.fps || 0) - (a.fps || 0) ||
      (b.hasAudio ? 1 : 0) - (a.hasAudio ? 1 : 0) ||
      scoreVideoCodec(b) - scoreVideoCodec(a)
  )

  const allAudioFormats = dedupByKey(
    audioOnly.map(f => ({
      formatId: String(f.format_id),
      quality: f.abr ? `${Math.round(f.abr)} kbps` : f.format_note || String(f.format_id),
      abr: f.abr ? Math.round(f.abr) : null,
      acodec: f.acodec || null,
      codecLabel: codecShortLabel(f.acodec),
      ext: f.ext || 'm4a',
      filesize: f.filesize || f.filesize_approx || null,
      filesizeH: fmtSize(f.filesize || f.filesize_approx),
      url: f.url,
      http_headers: f.http_headers || null,
    })),
    f => `${f.abr || f.quality}_${f.ext}`,
    f => (f.ext === 'm4a' ? 2 : 1)
  )

  return {
    bestVideo: videoOnly[0] || combined[0] || null,
    bestAudio: audioOnly[0] || null,
    bestCombined: combined.find(f => f.ext === 'mp4') || combined[0] || null,
    combinedFormats,
    allVideoFormats,
    allAudioFormats,
  }
}

function stripHeaders(f) {
  const { http_headers, ...rest } = f
  return rest
}

function buildResponse(data, url) {
  const { bestVideo, bestAudio, bestCombined, combinedFormats, allVideoFormats, allAudioFormats } = pickFormats(
    data.formats
  )

  // Warm the Range-stream cache WITH exact yt-dlp http_headers!
  if (data.id) {
    for (const f of [...combinedFormats, ...allVideoFormats, ...allAudioFormats]) {
      if (f.formatId && f.url) {
        cacheSet(formatUrlCache, `${data.id}:${f.formatId}`, {
          url: f.url,
          headers: buildFormatHeaders(f.http_headers),
        })
      }
    }
  }

  const thumbs = (data.thumbnails || [])
    .filter(t => t && t.url && !/\.webp(\?|$)/i.test(t.url))
    .slice()
    .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))
  const seenThumb = new Set()
  const uniqueThumbs = []
  for (const t of thumbs) {
    const k = t.width && t.height ? `${t.width}x${t.height}` : t.url
    if (seenThumb.has(k)) continue
    seenThumb.add(k)
    uniqueThumbs.push({
      url: t.url,
      width: t.width || null,
      height: t.height || null,
      label: t.width && t.height ? `${t.width}×${t.height}` : t.id || 'Thumbnail',
    })
  }
  const bestThumb = uniqueThumbs[0]?.url || `https://img.youtube.com/vi/${data.id}/maxresdefault.jpg`
  const type = isShorts(url) ? 'shorts' : 'video'

  return {
    success: true,
    platform: 'youtube',
    contentType: type,
    type: 'video',
    id: data.id,
    title: data.title || 'YouTube Video',
    caption: (data.description || '').slice(0, 1200) || null,
    description: (data.description || '').slice(0, 1200),
    duration: data.duration || null,
    durationH: fmtDur(data.duration),
    uploadDate: data.upload_date || null,
    video_view_count: data.view_count ?? null,
    viewCount: data.view_count ?? null,
    viewCountH: fmtViews(data.view_count),
    likes_count: data.like_count ?? null,
    isLive: Boolean(data.is_live),
    isShort: type === 'shorts',
    owner: {
      id: data.channel_id || null,
      username: data.uploader_id || null,
      displayName: data.channel || data.uploader || null,
      url: data.channel_url || null,
      followers_count: data.channel_follower_count ?? null,
      profile_pic_url: '',
    },
    thumbnail: bestThumb,
    thumbnails: uniqueThumbs.slice(0, 8),
    videoUrl: bestCombined?.url || bestVideo?.url || null,
    audioUrl: bestAudio?.url || null,
    combinedUrl: bestCombined?.url || null,
    videoQuality: bestCombined?.height
      ? `${bestCombined.height}p`
      : bestVideo?.height
        ? `${bestVideo.height}p`
        : null,
    audioQuality: bestAudio?.abr ? `${Math.round(bestAudio.abr)} kbps` : null,
    combinedFormats: combinedFormats.map(stripHeaders),
    videoFormats: allVideoFormats.map(stripHeaders),
    audioFormats: allAudioFormats.map(stripHeaders),
    ffmpegAvailable: Boolean(findFfmpeg()),
    permalink: `https://www.youtube.com/watch?v=${data.id}`,
    shortUrl: `https://youtu.be/${data.id}`,
    embedUrl: `https://www.youtube.com/embed/${data.id}`,
    items: [
      {
        type: 'video',
        label: data.title || 'Video',
        url: bestCombined?.url || bestVideo?.url || null,
        thumb: bestThumb,
        video_view_count: data.view_count ?? null,
        available_resolutions: uniqueThumbs.slice(0, 8),
      },
    ],
  }
}

async function extractYouTube(url) {
  const trimmed = url.trim()
  const data = await runYtDlpYouTube(trimmed)
  return buildResponse(data, trimmed)
}

async function extract(req, res) {
  const { url } = req.body || {}
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ success: false, error: 'url is required' })
  }
  const trimmed = url.trim()
  if (!/youtube\.com|youtu\.be/i.test(trimmed)) {
    return res.status(400).json({ success: false, error: 'Not a valid YouTube URL.' })
  }

  console.log(`\n[yt] ── ${trimmed.slice(0, 90)}`)
  try {
    const result = await extractYouTube(trimmed)
    console.log(`[yt] ✓ "${result.title}" (${result.durationH}) ${result.combinedFormats.length} combined / ${result.videoFormats.length} video / ${result.audioFormats.length} audio`)
    return res.json(result)
  } catch (err) {
    console.error('[yt] error:', err.message.slice(0, 220))
    return res.status(500).json({ success: false, error: err.message })
  }
}

async function resolveWorkingStream(targetUrl, vid, fmt, rangeHeader) {
  const cachedStrat = vid ? cacheGet(videoStrategyCache, vid) : null
  const strategies = [
    ...(cachedStrat ? [{ label: cachedStrat.label, args: cachedStrat.args }] : []),
    ...buildStrategies(),
  ]
  const seenLabels = new Set()

  const openUpstream = async (directUrl, baseHeaders) => {
    const headers = { ...buildFormatHeaders(baseHeaders) }
    if (rangeHeader) headers.Range = rangeHeader
    return axios({
      method: 'get',
      url: directUrl,
      responseType: 'stream',
      timeout: 20000,
      headers,
      maxRedirects: 6,
      validateStatus: s => s >= 200 && s < 400,
    })
  }

  for (const strat of strategies) {
    if (seenLabels.has(strat.label)) continue
    seenLabels.add(strat.label)
    try {
      const data = await runYtDlpJson(targetUrl, strat.args, 25000, false)
      const formats = (data?.formats || []).filter(f => f && f.url && f.protocol !== 'mhtml')
      let hit = formats.find(f => String(f.format_id) === String(fmt))
      if (!hit && fmt === 'best[ext=mp4]/best') {
        hit = formats.find(f => f.vcodec !== 'none' && f.acodec !== 'none' && f.ext === 'mp4') || formats[0]
      }
      if (!hit) continue

      const hdrs = buildFormatHeaders(hit.http_headers)
      const upstream = await openUpstream(hit.url, hdrs)
      if (vid) {
        cacheSet(videoStrategyCache, vid, strat)
        cacheSet(formatUrlCache, `${vid}:${fmt}`, { url: hit.url, headers: hdrs })
      }
      console.log(`[yt-stream] ✓ resolved fmt=${fmt} via ${strat.label}`)
      return upstream
    } catch (_) {
      continue
    }
  }
  return null
}

function pipeYtDlpStdout(res, targetUrl, vid, fmt, dl, filename) {
  const bin = findYtDlp()
  if (!bin) return false
  const cachedStrat = vid ? cacheGet(videoStrategyCache, vid) : null
  const cookiesFile = getCookiesFile('youtube')
  const args = [
    '--no-playlist',
    '--no-warnings',
    '--no-check-certificates',
    '--no-cache-dir',
    ...(cookiesFile ? ['--cookies', cookiesFile] : []),
    ...(cachedStrat?.args || nodeRuntimeArgs()),
    '-f', `${fmt}/best[ext=mp4]/best`,
    '-o', '-',
    targetUrl,
  ]
  const proc = spawn(bin, args, { windowsHide: true })
  res.setHeader('Content-Type', 'video/mp4')
  res.setHeader('Access-Control-Allow-Origin', '*')
  if (dl === '1') {
    res.setHeader('Content-Disposition', buildContentDisposition(filename, `youtube-${vid || 'video'}`, 'mp4'))
  }
  proc.stdout.pipe(res)
  proc.stderr.on('data', () => { })
  proc.on('error', () => { if (!res.headersSent) res.status(500).end(); else res.end() })
  res.on('close', () => {
    if (!res.writableEnded && !proc.killed) {
      try { proc.kill('SIGKILL') } catch (_) { }
    }
  })
  return true
}

/**
 * GET /api/yt-stream?vid=...&formatId=... (or itag=...)
 * Uses cached direct URL + exact yt-dlp http_headers, re-resolves across
 * fallback clients on 403/410, and supports Range seeking.
 */
async function streamFormat(req, res) {
  const { vid: rawVid, url: rawUrl, formatId, itag, dl, filename } = req.query
  const vid = rawVid || extractVideoId(rawUrl || '')
  const targetUrl = rawUrl || (vid ? `https://www.youtube.com/watch?v=${vid}` : '')
  if (!targetUrl) return res.status(400).send('vid or url is required')
  const fmt = String(formatId || itag || 'best[ext=mp4]/best')

  try {
    let upstream = null
    const cached = vid ? cacheGet(formatUrlCache, `${vid}:${fmt}`) : null

    if (cached?.url) {
      try {
        const headers = { ...buildFormatHeaders(cached.headers) }
        if (req.headers.range) headers.Range = req.headers.range
        upstream = await axios({
          method: 'get',
          url: cached.url,
          responseType: 'stream',
          timeout: 20000,
          headers,
          maxRedirects: 6,
          validateStatus: s => s >= 200 && s < 400,
        })
      } catch (err) {
        const code = err?.response?.status
        console.warn(`[yt-stream] cached URL failed (${code || err.message}) for fmt=${fmt} — trying alternate clients...`)
        if (vid) formatUrlCache.delete(`${vid}:${fmt}`)
      }
    }

    if (!upstream) {
      upstream = await resolveWorkingStream(targetUrl, vid, fmt, req.headers.range)
    }

    if (!upstream) {
      // Last resort: pipe yt-dlp stdout straight to browser
      if (pipeYtDlpStdout(res, targetUrl, vid, fmt, dl, filename)) return
      return res.status(403).json({
        error: 'YouTube blocked direct download (403 Forbidden). Try updating yt-dlp ("pip install -U yt-dlp") or adding memelab-server/youtube_cookies.txt.',
      })
    }

    const ct = upstream.headers['content-type'] || 'video/mp4'
    res.status(upstream.status)
    res.setHeader('Content-Type', ct)
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Accept-Ranges', upstream.headers['accept-ranges'] || 'bytes')
    if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length'])
    if (upstream.headers['content-range']) res.setHeader('Content-Range', upstream.headers['content-range'])
    if (dl === '1') {
      const ext = ct.includes('audio/mp4') ? 'm4a' : ct.includes('webm') ? 'webm' : 'mp4'
      res.setHeader('Content-Disposition', buildContentDisposition(filename, `youtube-${vid || 'video'}`, ext))
    }
    upstream.data.pipe(res)
    upstream.data.on('error', () => res.end())
    res.on('close', () => {
      if (!res.writableEnded) upstream.data.destroy()
    })
  } catch (err) {
    console.error('[yt-stream] error:', err.message)
    if (!res.headersSent) res.status(500).json({ error: err.message })
  }
}

/**
 * GET /api/yt-mux?url=...&formatId=...&height=...&mode=video|mp3|audio&filename=...
 * Uses local yt-dlp + ffmpeg to merge HD video-only formats with best audio into a
 * playable MP4, OR extract audio (MP3/M4A), trying multiple player clients to avoid 403.
 */
async function muxAndDownload(req, res) {
  const { url, vid: rawVid, formatId, height, mode = 'video', filename, inline } = req.query
  const vid = rawVid || extractVideoId(url || '')
  const targetUrl = url || (vid ? `https://www.youtube.com/watch?v=${vid}` : '')
  if (!targetUrl || !/youtube\.com|youtu\.be/i.test(targetUrl)) {
    return res.status(400).json({ error: 'Valid YouTube url or vid is required' })
  }

  const bin = findYtDlp()
  if (!bin) return res.status(500).json({ error: 'yt-dlp not found on this machine.' })
  const ffmpegPath = findFfmpeg()
  if (!ffmpegPath) {
    return res.status(500).json({ error: 'FFmpeg not found. Install FFmpeg to merge HD video + audio or convert MP3.' })
  }

  const tmpDir = getTempDir()
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const isMp3 = mode === 'mp3'
  const isAudio = mode === 'audio' || isMp3
  const maxH = parseInt(String(height || ''), 10) || null
  const outTemplate = path.join(tmpDir, `yt_${stamp}.%(ext)s`)
  const cookiesFile = getCookiesFile('youtube')
  const cachedStrat = vid ? cacheGet(videoStrategyCache, vid) : null

  const baseArgs = [
    '--no-playlist',
    '--no-warnings',
    '--no-check-certificates',
    '--no-cache-dir',
    '--retries', '3',
    '--fragment-retries', '3',
    '--ffmpeg-location', path.dirname(ffmpegPath),
  ]

  // Build resilient format selectors (if formatId doesn't exist on a fallback client, fall back by height!)
  const heightSel = maxH
    ? `bestvideo[height<=${maxH}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${maxH}]+bestaudio/best[height<=${maxH}]/best`
    : 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best'

  const formatArgs = isMp3
    ? ['-f', formatId ? `${formatId}/bestaudio/best` : 'bestaudio/best', '-x', '--audio-format', 'mp3', '--audio-quality', '0']
    : isAudio
      ? ['-f', formatId ? `${formatId}/bestaudio/best` : 'bestaudio/best']
      : [
        '-f',
        formatId
          ? `${formatId}+bestaudio[ext=m4a]/${formatId}+bestaudio/${heightSel}`
          : heightSel,
        '--merge-output-format',
        'mp4',
      ]

  const allStrats = [
    ...(cachedStrat ? [{ label: cachedStrat.label, args: cachedStrat.args }] : []),
    ...buildStrategies(),
  ]
  const seenLabels = new Set()
  const strategyCandidates = allStrats.filter(s => {
    if (seenLabels.has(s.label)) return false
    seenLabels.add(s.label)
    return true
  })

  console.log(`[yt-mux] mode=${mode} fmt=${formatId || 'auto'} height=${maxH || 'best'} -> ${targetUrl.slice(0, 70)}`)

  let proc = null
  const cleanup = () => {
    try {
      for (const name of fs.readdirSync(tmpDir)) {
        if (name.startsWith(`yt_${stamp}`)) {
          try { fs.unlinkSync(path.join(tmpDir, name)) } catch (_) { }
        }
      }
    } catch (_) { }
  }

  let clientAborted = false
  res.on('close', () => {
    if (!res.writableEnded) {
      clientAborted = true
      if (proc && !proc.killed) {
        try { proc.kill('SIGKILL') } catch (_) { }
      }
    }
  })

  try {
    let lastErr = null
    let succeeded = false
    for (const strat of strategyCandidates) {
      if (clientAborted) return
      console.log(`[yt-mux] trying client: ${strat.label}`)
      const fullArgs = [
        ...baseArgs,
        ...(cookiesFile && !strat.args.includes('--cookies') ? ['--cookies', cookiesFile] : []),
        ...strat.args,
        ...formatArgs,
        '-o', outTemplate,
        targetUrl,
      ]
      try {
        await new Promise((resolve, reject) => {
          let stderr = ''
          proc = spawn(bin, fullArgs, { windowsHide: true })
          proc.stderr.on('data', c => { stderr += c.toString() })
          proc.on('error', reject)
          proc.on('close', code => {
            if (code !== 0) reject(new Error(stderr.trim().slice(-300) || `yt-dlp exited with ${code}`))
            else resolve()
          })
        })
        succeeded = true
        console.log(`[yt-mux] ✓ succeeded with client: ${strat.label}`)
        if (vid) cacheSet(videoStrategyCache, vid, strat)
        break
      } catch (e) {
        lastErr = e
        console.warn(`[yt-mux] client ${strat.label} failed:`, e.message.slice(0, 140))
        cleanup()
      }
    }

    if (!succeeded) {
      const hint = /403|forbidden/i.test(lastErr?.message || '')
        ? ' — Run "pip install -U yt-dlp" to update yt-dlp, or add memelab-server/youtube_cookies.txt.'
        : ''
      throw new Error(`${lastErr?.message || 'yt-dlp merge failed'}${hint}`)
    }

    const matches = fs
      .readdirSync(tmpDir)
      .filter(name => name.startsWith(`yt_${stamp}.`) && !name.endsWith('.part'))
      .map(name => path.join(tmpDir, name))

    if (!matches.length) {
      return res.status(500).json({ error: 'Mux completed but output file was not found.' })
    }

    const outFile = matches[0]
    const ext = path.extname(outFile).replace('.', '') || (isMp3 ? 'mp3' : 'mp4')
    const stat = fs.statSync(outFile)
    const safeName = sanitizeFilename(filename, `youtube-${vid || 'media'}`)
    const finalName = safeName.toLowerCase().endsWith(`.${ext}`) ? safeName : `${safeName}.${ext}`
    const mime =
      ext === 'mp3' ? 'audio/mpeg' :
        ext === 'm4a' ? 'audio/mp4' :
          ext === 'webm' ? (isAudio ? 'audio/webm' : 'video/webm') :
            ext === 'opus' ? 'audio/ogg' :
              'video/mp4'

    res.setHeader('Content-Type', mime)
    res.setHeader('Content-Length', stat.size)
    res.setHeader('Access-Control-Allow-Origin', '*')
    if (inline !== '1') {
      res.setHeader('Content-Disposition', buildContentDisposition(filename, `youtube-${vid || 'media'}`, ext))
    }

    const rs = fs.createReadStream(outFile)
    rs.pipe(res)
    rs.on('close', cleanup)
    rs.on('error', cleanup)
  } catch (err) {
    console.error('[yt-mux] error:', err.message)
    cleanup()
    if (!res.headersSent) res.status(500).json({ error: err.message })
  }
}

module.exports = {
  extract,
  extractYouTube,
  streamFormat,
  muxAndDownload,
  extractVideoId,
  pickFormats,
  buildResponse,
  codecShortLabel,
  buildFormatHeaders,
}
