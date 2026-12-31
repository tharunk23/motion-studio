'use strict'

require('dotenv').config()

const express = require('express')
const cors = require('cors')
const axios = require('axios')
const cheerio = require('cheerio')
const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')

const { getBrowserStatus } = require('./controller/browser')
const {
  UA_DESKTOP,
  findYtDlp,
  findFfmpeg,
  getCookiesFile,
  fixUrl,
  isSafePublicUrl,
  getRefererForUrl,
  sanitizeFilename,
  buildContentDisposition,
  getTempDir,
} = require('./controller/tools')

const instaController = require('./controller/instaController')
const snapController = require('./controller/snapController')
const ytController = require('./controller/youtubeController')
const twitterController = require('./controller/twitterController')
const pinterestController = require('./controller/pinterestController')
const saveController = require('./controller/saveController')

const app = express()

// ── CORS (localhost dev origins) ──────────────────────────────────────────────
const allowedOrigins = [
  process.env.FRONTEND_URL || 'http://localhost:5173',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5050',
]
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin)) return cb(null, true)
      return cb(null, true)
    },
    credentials: true,
  })
)

app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true, limit: '10mb' }))

// ── Platform detection ────────────────────────────────────────────────────────
function detectPlatform(url) {
  if (
    /instagram\.com\/(?:[^/?#]+\/)?(p|reel|reels|tv|stories|s)\//i.test(url) ||
    /instagram\.com\/[A-Za-z0-9._]+\/?(\?.*)?$/i.test(url)
  ) {
    return 'instagram'
  }
  if (/youtube\.com\/(watch|shorts|embed|live)|youtu\.be\/|music\.youtube\.com/i.test(url)) return 'youtube'
  if (/snapchat\.com|t\.snapchat\.com/i.test(url)) return 'snapchat'
  if (/twitter\.com|x\.com/i.test(url)) return 'twitter'
  if (pinterestController.isPinterestUrl(url)) return 'pinterest'
  if (/\.(mp3|wav|ogg|m4a|aac|flac)(\?.*)?$/i.test(url)) return 'audio'
  if (/\.(mp4|webm|mov|avi|mkv|m4v)(\?.*)?$/i.test(url)) return 'video'
  if (/\.(jpg|jpeg|png|gif|webp|avif|bmp)(\?.*)?$/i.test(url)) return 'image'
  return 'generic'
}

// ── Generic og:meta fallback ──────────────────────────────────────────────────
async function extractGeneric(url) {
  try {
    const { data: html } = await axios.get(url, {
      headers: { 'User-Agent': UA_DESKTOP },
      timeout: 10000,
    })
    const $ = cheerio.load(html)
    const ogV = fixUrl($('meta[property="og:video"]').attr('content') || $('meta[property="og:video:secure_url"]').attr('content'))
    const ogI = fixUrl($('meta[property="og:image"]').attr('content'))
    const title = $('meta[property="og:title"]').attr('content') || $('title').text() || 'Media'
    if (ogV) {
      return {
        success: true,
        platform: 'generic',
        contentType: 'video',
        type: 'video',
        title,
        permalink: url,
        totalItems: 1,
        totalVideos: 1,
        totalImages: 0,
        items: [{ type: 'video', label: 'Video', url: ogV, thumb: ogI || null }],
      }
    }
    if (ogI) {
      return {
        success: true,
        platform: 'generic',
        contentType: 'image',
        type: 'image',
        title,
        permalink: url,
        totalItems: 1,
        totalVideos: 0,
        totalImages: 1,
        items: [{ type: 'image', label: 'Image', url: ogI, thumb: ogI, available_resolutions: [{ width: null, height: null, label: 'Original', url: ogI }] }],
      }
    }
  } catch (_) {}
  return null
}

// ── Health endpoints ──────────────────────────────────────────────────────────
function healthPayload() {
  return {
    ok: true,
    status: 'ok',
    ts: Date.now(),
    tools: {
      chrome: getBrowserStatus(),
      ytdlp: findYtDlp(),
      ffmpeg: findFfmpeg(),
      cookies: {
        youtube: Boolean(getCookiesFile('youtube')),
        instagram: Boolean(getCookiesFile('instagram')),
      },
    },
  }
}

app.get('/health', (_, res) => res.json(healthPayload()))
app.get('/api/health', (_, res) => res.json(healthPayload()))

// ── Dedicated Platform Routes ─────────────────────────────────────────────────
app.post('/api/instagram', instaController.extract)
app.post('/api/snapchat', snapController.extract)
app.post('/api/youtube', ytController.extract)
app.post('/api/twitter', twitterController.extract)
app.post('/api/pinterest', pinterestController.extract)

// ── Local Folder Picker & Direct / Trimmed Save Routes ────────────────────────
app.get('/api/folders', saveController.listFolders)
app.post('/api/folders', saveController.createFolder)
app.post('/api/upload-local', saveController.uploadLocal)
app.get('/api/local-file/:localId', saveController.streamLocalFile)
app.get('/api/local-preview/:localId', saveController.previewLocalFile)
app.get('/api/remote-preview', saveController.previewRemoteVideo)
app.post('/api/save-media', saveController.saveMedia)

// ── Unified Auto-Detect Route ─────────────────────────────────────────────────
app.post('/api/extract', async (req, res) => {
  const { url } = req.body || {}
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ success: false, error: 'url is required' })
  }
  const trimmed = url.trim()
  const platform = detectPlatform(trimmed)
  console.log(`\n[extract] ── platform=${platform}  ${trimmed.slice(0, 90)}`)

  try {
    switch (platform) {
      case 'instagram':
        return instaController.extract(req, res)
      case 'snapchat':
        return snapController.extract(req, res)
      case 'youtube':
        return ytController.extract(req, res)
      case 'twitter':
        return twitterController.extract(req, res)
      case 'pinterest':
        return pinterestController.extract(req, res)
      case 'audio':
        return res.json({
          success: true,
          platform: 'audio',
          contentType: 'audio',
          type: 'audio',
          title: trimmed.split('/').pop().split('?')[0],
          permalink: trimmed,
          totalItems: 1,
          items: [{ type: 'audio', label: 'Audio', url: trimmed }],
        })
      case 'video':
        return res.json({
          success: true,
          platform: 'direct',
          contentType: 'video',
          type: 'video',
          title: trimmed.split('/').pop().split('?')[0],
          permalink: trimmed,
          totalItems: 1,
          totalVideos: 1,
          totalImages: 0,
          items: [{ type: 'video', label: 'Video', url: trimmed }],
        })
      case 'image':
        return res.json({
          success: true,
          platform: 'direct',
          contentType: 'image',
          type: 'image',
          title: trimmed.split('/').pop().split('?')[0],
          permalink: trimmed,
          totalItems: 1,
          totalVideos: 0,
          totalImages: 1,
          items: [{ type: 'image', label: 'Image', url: trimmed, thumb: trimmed, available_resolutions: [{ width: null, height: null, label: 'Original', url: trimmed }] }],
        })
      default: {
        const result = await extractGeneric(trimmed)
        if (!result) {
          return res.status(422).json({
            success: false,
            platform,
            error: 'Could not extract media from this URL.',
          })
        }
        return res.json(result)
      }
    }
  } catch (err) {
    console.error('[extract] error:', err.message)
    return res.status(500).json({ success: false, error: 'Server error', detail: err.message })
  }
})

// ── Range-Aware Streaming Proxy & Downloader ──────────────────────────────────
app.get('/api/proxy', async (req, res) => {
  const { url, dl, filename } = req.query
  if (!url || typeof url !== 'string') return res.status(400).send('url required')

  let target = url
  try {
    // Only decode if percent-encoded; avoid double-decoding valid URLs
    if (/%3a%2f%2f/i.test(target)) target = decodeURIComponent(target)
  } catch (_) {
    return res.status(400).send('invalid url')
  }

  target = fixUrl(target)
  if (!target || !isSafePublicUrl(target)) {
    return res.status(403).send('Blocked or invalid URL')
  }

  try {
    const headers = {
      'User-Agent': UA_DESKTOP,
      Referer: getRefererForUrl(target),
      Accept: '*/*',
    }
    if (req.headers.range) {
      headers.Range = req.headers.range
    }

    const upstream = await axios({
      method: 'get',
      url: target,
      responseType: 'stream',
      timeout: 30000,
      headers,
      maxRedirects: 8,
      validateStatus: s => s >= 200 && s < 400,
    })

    let ct = upstream.headers['content-type'] || 'application/octet-stream'
    if (ct === 'application/octet-stream' || ct === 'binary/octet-stream') {
      if (/\.mp4(\?|$)/i.test(target)) ct = 'video/mp4'
      else if (/\.webm(\?|$)/i.test(target)) ct = 'video/webm'
      else if (/\.jpe?g(\?|$)/i.test(target)) ct = 'image/jpeg'
      else if (/\.png(\?|$)/i.test(target)) ct = 'image/png'
      else if (/\.webp(\?|$)/i.test(target)) ct = 'image/webp'
      else if (/\.m3u8(\?|$)/i.test(target)) ct = 'application/vnd.apple.mpegurl'
    }

    res.status(upstream.status)
    res.setHeader('Content-Type', ct)
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Accept-Ranges', upstream.headers['accept-ranges'] || 'bytes')
    res.setHeader('Cache-Control', 'public, max-age=1800')
    if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length'])
    if (upstream.headers['content-range']) res.setHeader('Content-Range', upstream.headers['content-range'])

    if (dl === '1') {
      const ext =
        ct.includes('mp4') ? 'mp4' :
        ct.includes('webm') ? 'webm' :
        ct.includes('mpeg') ? 'mp3' :
        ct.includes('audio/mp4') ? 'm4a' :
        ct.includes('png') ? 'png' :
        ct.includes('webp') ? 'webp' :
        ct.includes('gif') ? 'gif' :
        ct.includes('jpeg') || ct.includes('jpg') ? 'jpg' :
        'bin'
      res.setHeader('Content-Disposition', buildContentDisposition(filename, 'memelab-download', ext))
    }

    upstream.data.pipe(res)
    upstream.data.on('error', () => res.end())
    res.on('close', () => {
      if (!res.writableEnded) upstream.data.destroy()
    })
  } catch (err) {
    console.error('[proxy] error:', err.message, target.slice(0, 80))
    if (!res.headersSent) res.status(502).json({ error: 'Proxy failed', detail: err.message })
  }
})

// ── YouTube Streaming & Muxing Routes ─────────────────────────────────────────
app.get('/api/yt-stream', ytController.streamFormat)
app.get('/api/yt-mux', ytController.muxAndDownload)

// ── HLS (.m3u8) -> MP4 converter via local FFmpeg ────────────────────────────
app.get('/api/hls-download', async (req, res) => {
  const { url, filename } = req.query
  const target = fixUrl(typeof url === 'string' ? url : '')
  if (!target || !isSafePublicUrl(target)) {
    return res.status(400).json({ error: 'Valid public HLS URL required' })
  }
  const ffmpeg = findFfmpeg()
  if (!ffmpeg) {
    return res.status(500).json({ error: 'FFmpeg not found. Install FFmpeg to download HLS videos as MP4.' })
  }

  const tmpDir = getTempDir()
  const outFile = path.join(tmpDir, `hls_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.mp4`)
  const ref = getRefererForUrl(target)

  const args = [
    '-y',
    '-headers', `Referer: ${ref}\r\nUser-Agent: ${UA_DESKTOP}\r\n`,
    '-i', target,
    '-c', 'copy',
    '-bsf:a', 'aac_adtstoasc',
    '-movflags', '+faststart',
    outFile,
  ]

  let proc = null
  res.on('close', () => {
    if (!res.writableEnded && proc && !proc.killed) {
      try { proc.kill('SIGKILL') } catch (_) {}
    }
  })

  try {
    await new Promise((resolve, reject) => {
      let stderr = ''
      proc = spawn(ffmpeg, args, { windowsHide: true })
      proc.stderr.on('data', d => { stderr += d.toString() })
      proc.on('error', reject)
      proc.on('close', code => {
        if (code !== 0) reject(new Error(stderr.slice(-300) || `ffmpeg exit ${code}`))
        else resolve()
      })
    })
    const stat = fs.statSync(outFile)
    res.setHeader('Content-Type', 'video/mp4')
    res.setHeader('Content-Length', stat.size)
    res.setHeader('Content-Disposition', buildContentDisposition(filename, 'memelab-hls-video', 'mp4'))
    const rs = fs.createReadStream(outFile)
    rs.pipe(res)
    const cleanup = () => { try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile) } catch (_) {} }
    rs.on('close', cleanup)
    rs.on('error', cleanup)
  } catch (err) {
    try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile) } catch (_) {}
    if (!res.headersSent) res.status(500).json({ error: err.message })
  }
})

// ── Start server ──────────────────────────────────────────────────────────────
const PORT = Number(process.env.PORT) || 5050
app.listen(PORT, '127.0.0.1', () => {
  const browser = getBrowserStatus()
  console.log(`\n🎬 MemeLab localhost server running on http://localhost:${PORT}`)
  console.log(`   Chrome/Edge : ${browser.executablePath || 'NOT FOUND'}`)
  console.log(`   yt-dlp      : ${findYtDlp() || 'NOT FOUND'}`)
  console.log(`   FFmpeg      : ${findFfmpeg() || 'NOT FOUND'}`)
  console.log(`   IG cookies  : ${getCookiesFile('instagram') || 'none (optional)'}`)
  console.log(`   YT cookies  : ${getCookiesFile('youtube') || 'none (optional)'}\n`)
})

module.exports = { app }
