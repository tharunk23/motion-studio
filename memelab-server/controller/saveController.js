'use strict'

/**
 * saveController.js — Local Folder Picker & Direct/Fallback Video Trimmer
 * ─────────────────────────────────────────────────────────────────────────
 * Endpoints:
 *   GET  /api/folders     — Lists all custom folders inside MOTION_STUDIO_ROOT
 *                           (excluding built-in project folders like backend/frontend/etc.)
 *   POST /api/folders     — Creates a new custom folder inside MOTION_STUDIO_ROOT
 *   POST /api/save-media  — Saves a photo, audio, or (optionally trimmed!) video
 *                           directly into the selected folder with optional rename.
 *
 * Video trimming strategy:
 *   • Direct MP4 / Snapchat / IG / Twitter / Pinterest:
 *       1. Try direct FFmpeg remote trim (`-ss START -i URL -t DUR`) so only the
 *          trimmed range is fetched over HTTP Range (no full download!).
 *       2. If the CDN rejects FFmpeg Range seek / times out, fall back automatically
 *          to downloading into %TEMP%/memelab-server, trimming locally with FFmpeg,
 *          saving to the target folder, and deleting the temp file.
 *   • YouTube (videos & Shorts):
 *       1. Try yt-dlp `--download-sections "*START-END"` (downloads only the clip!).
 *       2. If the client/format fails section download, download to temp, trim locally
 *          with FFmpeg, save to target folder, and clean up temp.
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
  isSafePublicUrl,
  getRefererForUrl,
  sanitizeFilename,
  fmtSize,
  getTempDir,
  buildContentDisposition,
} = require('./tools')

const LOCAL_VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', 'mkv', 'm4v', 'avi', 'flv', 'wmv', 'ts', 'mpg', 'mpeg', '3gp', 'ogv'])
const LOCAL_IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp'])
const LOCAL_TTL_MS = 2 * 60 * 60 * 1000
const NATIVE_BROWSER_VIDEO_EXTS = new Set(['mp4', 'webm', 'm4v', 'ogv'])
const PREVIEW_LOCKS = new Map() // key -> Promise<string>
const crypto = require('crypto')

function getLocalUploadsDir() {
  const dir = path.join(getTempDir(), 'local-uploads')
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  return dir
}

function pruneOldLocalUploads() {
  try {
    const dir = getLocalUploadsDir()
    const now = Date.now()
    for (const name of fs.readdirSync(dir)) {
      const fp = path.join(dir, name)
      try {
        const st = fs.statSync(fp)
        if (now - st.mtimeMs > LOCAL_TTL_MS) fs.unlinkSync(fp)
      } catch (_) {}
    }
  } catch (_) {}
}

function resolveLocalUpload(localId) {
  const clean = String(localId || '').trim()
  if (!/^loc_[0-9]+_[a-z0-9]+\.[a-z0-9]{2,5}$/i.test(clean)) return null
  const fp = path.join(getLocalUploadsDir(), clean)
  return fs.existsSync(fp) ? fp : null
}

function mimeForExt(ext) {
  const e = String(ext || '').toLowerCase().replace(/^\./, '')
  if (e === 'mp4' || e === 'm4v') return 'video/mp4'
  if (e === 'mov') return 'video/quicktime'
  if (e === 'webm') return 'video/webm'
  if (e === 'mkv') return 'video/x-matroska'
  if (e === 'avi') return 'video/x-msvideo'
  if (e === 'flv') return 'video/x-flv'
  if (e === 'wmv') return 'video/x-ms-wmv'
  if (e === 'ts') return 'video/mp2t'
  if (e === 'mpg' || e === 'mpeg') return 'video/mpeg'
  if (e === '3gp') return 'video/3gpp'
  if (e === 'ogv') return 'video/ogg'
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg'
  if (e === 'png') return 'image/png'
  if (e === 'webp') return 'image/webp'
  if (e === 'gif') return 'image/gif'
  if (e === 'avif') return 'image/avif'
  if (e === 'bmp') return 'image/bmp'
  return 'application/octet-stream'
}

function getPreviewCacheDir() {
  const dir = path.join(getTempDir(), 'preview-cache')
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  return dir
}

function findFfprobeNear(ffmpegPath) {
  if (!ffmpegPath) return null
  const name = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
  const cand = path.join(path.dirname(ffmpegPath), name)
  if (fs.existsSync(cand)) return cand
  return name
}

function probeMediaInfo(fp, ffmpegPath) {
  return new Promise(resolve => {
    const ffprobe = findFfprobeNear(ffmpegPath)
    if (!ffprobe) return resolve(null)
    let out = ''
    const proc = spawn(ffprobe, [
      '-v', 'error',
      '-show_entries', 'format=duration:stream=codec_type,codec_name,pix_fmt,width,height',
      '-of', 'json',
      fp,
    ], { windowsHide: true })
    proc.stdout.on('data', d => { out += d.toString() })
    proc.on('error', () => resolve(null))
    proc.on('close', code => {
      if (code !== 0 || !out.trim()) return resolve(null)
      try {
        const j = JSON.parse(out)
        const streams = Array.isArray(j.streams) ? j.streams : []
        const vs = streams.find(s => s.codec_type === 'video') || {}
        const as = streams.find(s => s.codec_type === 'audio') || null
        resolve({
          duration: Number(j.format?.duration || 0) || null,
          vcodec: String(vs.codec_name || '').toLowerCase(),
          pixFmt: String(vs.pix_fmt || '').toLowerCase(),
          width: Number(vs.width || 0) || null,
          height: Number(vs.height || 0) || null,
          acodec: as ? String(as.codec_name || '').toLowerCase() : null,
        })
      } catch (_) {
        resolve(null)
      }
    })
  })
}

function isBrowserPlayable(ext, info) {
  const e = String(ext || '').toLowerCase()
  if (!NATIVE_BROWSER_VIDEO_EXTS.has(e)) return false
  if (!info) return true
  if (e === 'mp4' || e === 'm4v') {
    const vOk = info.vcodec === 'h264' && (!info.pixFmt || info.pixFmt === 'yuv420p' || info.pixFmt === 'yuvj420p')
    const aOk = !info.acodec || ['aac', 'mp3', 'opus', 'flac'].includes(info.acodec)
    return vOk && aOk
  }
  if (e === 'webm') {
    const vOk = ['vp8', 'vp9', 'av1'].includes(info.vcodec)
    const aOk = !info.acodec || ['opus', 'vorbis'].includes(info.acodec)
    return vOk && aOk
  }
  return true
}

function sendFileWithRange(req, res, fp, ct, dlName, dlExt) {
  const stat = fs.statSync(fp)
  const total = stat.size
  res.setHeader('Content-Type', ct)
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('Access-Control-Allow-Origin', '*')
  if (req.query.dl === '1' && dlName) {
    res.setHeader('Content-Disposition', buildContentDisposition(String(dlName), 'memelab-video', dlExt || 'mp4'))
  }
  const range = req.headers.range
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range)
    if (m) {
      const start = m[1] ? parseInt(m[1], 10) : 0
      const end = m[2] ? parseInt(m[2], 10) : total - 1
      if (start >= total || end >= total || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`)
        return res.end()
      }
      res.status(206)
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`)
      res.setHeader('Content-Length', end - start + 1)
      return fs.createReadStream(fp, { start, end }).pipe(res)
    }
  }
  res.setHeader('Content-Length', total)
  return fs.createReadStream(fp).pipe(res)
}

async function ensurePreviewMp4(cacheKey, inputPath, remoteHeaders = null) {
  const cacheDir = getPreviewCacheDir()
  const outMp4 = path.join(cacheDir, `${cacheKey}.mp4`)
  if (fs.existsSync(outMp4) && fs.statSync(outMp4).size > 1000) return outMp4
  if (PREVIEW_LOCKS.has(cacheKey)) return PREVIEW_LOCKS.get(cacheKey)

  const job = (async () => {
    const ffmpegPath = findFfmpeg()
    if (!ffmpegPath) throw new Error('FFmpeg not found — required to convert this format for browser playback.')
    const tmpPart = path.join(cacheDir, `${cacheKey}.part.mp4`)
    const info = remoteHeaders ? null : await probeMediaInfo(inputPath, ffmpegPath)

    // Fast path: if source is already H.264 yuv420p (e.g. MKV/MOV/TS wrapping H.264!), just remux!
    const canCopyVideo = Boolean(info && info.vcodec === 'h264' && (!info.pixFmt || info.pixFmt === 'yuv420p' || info.pixFmt === 'yuvj420p'))
    const canCopyAudio = Boolean(info && (!info.acodec || info.acodec === 'aac'))
    const args = ['-y']
    if (remoteHeaders) {
      args.push('-headers', remoteHeaders, '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '3')
    }
    args.push('-i', inputPath)
    if (canCopyVideo && canCopyAudio) {
      args.push('-c', 'copy', '-movflags', '+faststart', tmpPart)
    } else if (canCopyVideo) {
      args.push('-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', tmpPart)
    } else {
      // Universal browser-safe encode (keeps aspect, caps width at 1280 for fast previewing)
      args.push(
        '-vf', "scale='min(1280,iw)':-2",
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
        '-movflags', '+faststart',
        tmpPart
      )
    }
    try {
      await spawnPromise(ffmpegPath, args)
      fs.renameSync(tmpPart, outMp4)
      return outMp4
    } catch (err) {
      try { if (fs.existsSync(tmpPart)) fs.unlinkSync(tmpPart) } catch (_) {}
      // Retry with full transcode in case remux failed (e.g. weird MKV/MOV container timestamps)
      if (canCopyVideo) {
        const retryArgs = ['-y']
        if (remoteHeaders) retryArgs.push('-headers', remoteHeaders)
        retryArgs.push(
          '-i', inputPath,
          '-vf', "scale='min(1280,iw)':-2",
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
          '-movflags', '+faststart',
          tmpPart
        )
        try {
          await spawnPromise(ffmpegPath, retryArgs)
          fs.renameSync(tmpPart, outMp4)
          return outMp4
        } catch (retryErr) {
          try { if (fs.existsSync(tmpPart)) fs.unlinkSync(tmpPart) } catch (_) {}
          throw retryErr
        }
      }
      throw err
    }
  })()

  PREVIEW_LOCKS.set(cacheKey, job)
  try {
    return await job
  } finally {
    PREVIEW_LOCKS.delete(cacheKey)
  }
}

async function previewLocalFile(req, res) {
  const localId = req.params.localId
  const fp = resolveLocalUpload(localId)
  if (!fp) return res.status(404).json({ ok: false, error: 'Uploaded local file not found or expired.' })
  try {
    const cacheKey = `lp_${crypto.createHash('sha1').update(localId).digest('hex').slice(0, 14)}`
    const mp4 = await ensurePreviewMp4(cacheKey, fp, null)
    return sendFileWithRange(req, res, mp4, 'video/mp4', null, 'mp4')
  } catch (err) {
    console.error('[preview-local] error:', err.message)
    if (!res.headersSent) return res.status(500).json({ ok: false, error: err.message })
  }
}

async function previewRemoteVideo(req, res) {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : ''
  let target = rawUrl
  try {
    if (/%3a%2f%2f/i.test(target)) target = decodeURIComponent(target)
  } catch (_) {
    return res.status(400).json({ ok: false, error: 'Invalid URL' })
  }
  if (!target || !isSafePublicUrl(target)) {
    return res.status(403).json({ ok: false, error: 'Valid public video URL required.' })
  }
  try {
    const ref = getRefererForUrl(target)
    const headers = `Referer: ${ref}\r\nUser-Agent: ${UA_DESKTOP}\r\n`
    const cacheKey = `rp_${crypto.createHash('sha1').update(target).digest('hex').slice(0, 14)}`
    const mp4 = await ensurePreviewMp4(cacheKey, target, headers)
    return sendFileWithRange(req, res, mp4, 'video/mp4', null, 'mp4')
  } catch (err) {
    console.error('[preview-remote] error:', err.message)
    if (!res.headersSent) return res.status(500).json({ ok: false, error: err.message })
  }
}

/**
 * Stream raw binary upload (zero extra npm packages like multer needed!).
 * POST /api/upload-local?filename=myclip.mp4
 */
function uploadLocal(req, res) {
  pruneOldLocalUploads()
  const rawName = String(req.query.filename || req.headers['x-filename'] || 'upload.mp4')
  const safeOrig = sanitizeFilename(rawName, 'upload.mp4')
  const extMatch = safeOrig.match(/\.([a-z0-9]{2,5})$/i)
  const ext = extMatch ? extMatch[1].toLowerCase().replace('jpeg', 'jpg') : ''
  const kind = LOCAL_VIDEO_EXTS.has(ext) ? 'video' : LOCAL_IMAGE_EXTS.has(ext) ? 'image' : null
  if (!kind) {
    return res.status(400).json({
      ok: false,
      error: `Unsupported file type ".${ext || '?'}". Allowed videos: ${[...LOCAL_VIDEO_EXTS].join(', ')}; images: ${[...LOCAL_IMAGE_EXTS].join(', ')}.`,
    })
  }

  const localId = `loc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`
  const dest = path.join(getLocalUploadsDir(), localId)
  let bytes = 0
  const ws = fs.createWriteStream(dest)

  req.on('data', chunk => { bytes += chunk.length })
  req.on('error', err => {
    ws.destroy()
    try { if (fs.existsSync(dest)) fs.unlinkSync(dest) } catch (_) {}
    if (!res.headersSent) res.status(500).json({ ok: false, error: err.message })
  })
  ws.on('error', err => {
    try { if (fs.existsSync(dest)) fs.unlinkSync(dest) } catch (_) {}
    if (!res.headersSent) res.status(500).json({ ok: false, error: err.message })
  })
  ws.on('finish', async () => {
    if (bytes === 0) {
      try { if (fs.existsSync(dest)) fs.unlinkSync(dest) } catch (_) {}
      return res.status(400).json({ ok: false, error: 'Uploaded file is empty.' })
    }
    const baseName = safeOrig.replace(/\.[a-z0-9]{2,5}$/i, '') || 'local-media'
    let previewUrl = `/memelab-api/local-file/${localId}`
    let needsTranscode = false
    let durationHint = null
    let width = null
    let height = null
    if (kind === 'video') {
      const ffmpegPath = findFfmpeg()
      const info = await probeMediaInfo(dest, ffmpegPath)
      durationHint = info?.duration || null
      width = info?.width || null
      height = info?.height || null
      if (!isBrowserPlayable(ext, info)) {
        needsTranscode = true
        previewUrl = `/memelab-api/local-preview/${localId}`
      }
    }
    console.log(`[upload-local] ✓ ${kind} -> ${localId} (${fmtSize(bytes)}, transcode=${needsTranscode})`)
    return res.json({
      ok: true,
      localId,
      kind,
      ext,
      filename: baseName,
      originalName: safeOrig,
      sizeBytes: bytes,
      sizeH: fmtSize(bytes),
      durationHint,
      width,
      height,
      needsTranscode,
      previewUrl,
      fallbackPreviewUrl: kind === 'video' ? `/memelab-api/local-preview/${localId}` : previewUrl,
      downloadUrl: `/memelab-api/local-file/${localId}?dl=1&filename=${encodeURIComponent(safeOrig)}`,
    })
  })
  req.pipe(ws)
}

/**
 * Range-aware local file server so HTML5 <video> scrubs smoothly across uploaded clips.
 * GET /api/local-file/:localId
 */
function streamLocalFile(req, res) {
  const localId = req.params.localId
  const fp = resolveLocalUpload(localId)
  if (!fp) return res.status(404).json({ ok: false, error: 'Local uploaded file not found or expired.' })
  const ext = path.extname(fp).slice(1).toLowerCase()
  const dlName = req.query.filename || localId
  return sendFileWithRange(req, res, fp, mimeForExt(ext), dlName, ext)
}

function normalizeCrop(crop) {
  if (!crop || !crop.enabled) return null
  const x = Math.max(0, Math.min(0.98, Number(crop.x) || 0))
  const y = Math.max(0, Math.min(0.98, Number(crop.y) || 0))
  const w = Math.max(0.02, Math.min(1 - x, Number(crop.w) || 1))
  const h = Math.max(0.02, Math.min(1 - y, Number(crop.h) || 1))
  if (x <= 0.004 && y <= 0.004 && w >= 0.992 && h >= 0.992) return null
  return { x, y, w, h }
}

function buildCropFilter(crop) {
  // Even width/height for H.264 yuv420p compatibility, works on any resolution without ffprobe.
  const cw = `max(2\\,trunc(iw*${crop.w.toFixed(5)}/2)*2)`
  const ch = `max(2\\,trunc(ih*${crop.h.toFixed(5)}/2)*2)`
  const cx = `trunc(iw*${crop.x.toFixed(5)})`
  const cy = `trunc(ih*${crop.y.toFixed(5)})`
  return `crop=${cw}:${ch}:${cx}:${cy}`
}

const ytController = require('./youtubeController')

const MOTION_STUDIO_ROOT = path.resolve(process.env.SAVE_ROOT_DIR || path.join(__dirname, '..', '..'))

// Built-in folders that existed before custom save folders (case-insensitive)
const EXCLUDED_ROOT_FOLDERS = new Set([
  'backend',
  'doomsday_images',
  'frontend',
  'memelab-server',
  'shared',
  'node_modules',
  'dist',
  '.git',
  '.venv',
  '__pycache__',
])

const ALWAYS_SKIP_NAMES = new Set(['node_modules', 'dist', '.git', '.venv', '__pycache__'])

function isAllowedRootSegment(name) {
  if (!name || name.startsWith('.')) return false
  return !EXCLUDED_ROOT_FOLDERS.has(name.toLowerCase())
}

function sanitizeFolderSegment(seg) {
  const clean = String(seg || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.+$/g, '')
    .trim()
  if (!clean || clean === '.' || clean === '..') return ''
  return clean.slice(0, 80)
}

function resolveSafeTargetDir(relFolder) {
  if (!relFolder || typeof relFolder !== 'string') {
    throw new Error('Please choose a destination folder.')
  }
  const rawParts = relFolder.split(/[\\/]+/).filter(Boolean)
  if (rawParts.length === 0) {
    throw new Error('Please choose a destination folder.')
  }
  const safeParts = rawParts.map(p => {
    if (p === '..' || p === '.') throw new Error('Invalid folder path.')
    const s = sanitizeFolderSegment(p)
    if (!s) throw new Error('Invalid folder name.')
    return s
  })
  if (!isAllowedRootSegment(safeParts[0])) {
    throw new Error(`Folder "${safeParts[0]}" is reserved/excluded. Choose or create a custom folder inside motion-studio.`)
  }
  const resolved = path.resolve(MOTION_STUDIO_ROOT, ...safeParts)
  const rootPrefix = MOTION_STUDIO_ROOT.endsWith(path.sep) ? MOTION_STUDIO_ROOT : MOTION_STUDIO_ROOT + path.sep
  if (!resolved.toLowerCase().startsWith(rootPrefix.toLowerCase())) {
    throw new Error('Target folder escapes motion-studio root.')
  }
  return { relPath: safeParts.join('/'), fullPath: resolved }
}

function scanCustomFolders(maxDepth = 3) {
  const results = []
  if (!fs.existsSync(MOTION_STUDIO_ROOT)) return results

  const walk = (absDir, relParts, depth) => {
    if (depth > maxDepth) return
    let entries = []
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true })
    } catch (_) {
      return
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue
      if (e.name.startsWith('.')) continue
      if (ALWAYS_SKIP_NAMES.has(e.name.toLowerCase())) continue
      if (depth === 0 && !isAllowedRootSegment(e.name)) continue

      const nextAbs = path.join(absDir, e.name)
      const nextRelParts = [...relParts, e.name]
      let fileCount = 0
      try {
        fileCount = fs.readdirSync(nextAbs, { withFileTypes: true }).filter(x => x.isFile()).length
      } catch (_) {}

      results.push({
        name: e.name,
        relPath: nextRelParts.join('/'),
        fullPath: nextAbs,
        fileCount,
      })
      walk(nextAbs, nextRelParts, depth + 1)
    }
  }

  walk(MOTION_STUDIO_ROOT, [], 0)
  results.sort((a, b) => a.relPath.localeCompare(b.relPath, undefined, { sensitivity: 'base' }))
  return results
}

function listFolders(req, res) {
  try {
    const folders = scanCustomFolders(3)
    return res.json({
      ok: true,
      rootDir: MOTION_STUDIO_ROOT,
      excluded: [...EXCLUDED_ROOT_FOLDERS].filter(n => !n.startsWith('.')),
      folders,
    })
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message })
  }
}

function createFolder(req, res) {
  const { name } = req.body || {}
  try {
    const target = resolveSafeTargetDir(name)
    fs.mkdirSync(target.fullPath, { recursive: true })
    const folders = scanCustomFolders(3)
    return res.json({
      ok: true,
      created: target,
      rootDir: MOTION_STUDIO_ROOT,
      folders,
    })
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message })
  }
}

function uniqueDestPath(dir, rawName, ext, overwrite = false) {
  const cleanExt = String(ext || 'bin').replace(/^\./, '').toLowerCase()
  let base = sanitizeFilename(rawName, 'memelab-media')
  // Strip any existing matching/common media extension so renaming never gives foo.jpg.jpg
  base = base.replace(/\.(mp4|webm|mov|mkv|m4v|jpg|jpeg|png|webp|gif|avif|mp3|m4a|opus|ogg|wav)$/i, '').trim()
  if (!base) base = 'memelab-media'

  let candidate = path.join(dir, `${base}.${cleanExt}`)
  if (overwrite || !fs.existsSync(candidate)) {
    return { fullPath: candidate, filename: `${base}.${cleanExt}` }
  }
  for (let i = 1; i < 1000; i++) {
    const fname = `${base}_${i}.${cleanExt}`
    candidate = path.join(dir, fname)
    if (!fs.existsSync(candidate)) {
      return { fullPath: candidate, filename: fname }
    }
  }
  const fallbackName = `${base}_${Date.now()}.${cleanExt}`
  return { fullPath: path.join(dir, fallbackName), filename: fallbackName }
}

function extFromContentTypeOrUrl(ct, targetUrl, kind) {
  const c = String(ct || '').toLowerCase()
  if (c.includes('png')) return 'png'
  if (c.includes('webp')) return 'webp'
  if (c.includes('gif')) return 'gif'
  if (c.includes('avif')) return 'avif'
  if (c.includes('jpeg') || c.includes('jpg')) return 'jpg'
  if (c.includes('audio/mpeg') || c.includes('audio/mp3')) return 'mp3'
  if (c.includes('audio/mp4') || c.includes('m4a')) return 'm4a'
  if (c.includes('audio/ogg') || c.includes('opus')) return 'opus'
  if (c.includes('video/webm')) return 'webm'
  if (c.includes('video/mp4')) return 'mp4'
  const uMatch = String(targetUrl || '').split('?')[0].match(/\.(mp4|webm|mov|mkv|jpg|jpeg|png|webp|gif|avif|mp3|m4a|opus|ogg)$/i)
  if (uMatch) return uMatch[1].toLowerCase().replace('jpeg', 'jpg')
  if (kind === 'image') return 'jpg'
  if (kind === 'audio') return 'm4a'
  return 'mp4'
}

function formatSecForYtDlp(sec) {
  const s = Math.max(0, Number(sec) || 0)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rem = s % 60
  const secStr = rem.toFixed(2).replace(/\.?0+$/, '') || '0'
  const [whole, frac] = secStr.split('.')
  const paddedWhole = whole.padStart(2, '0')
  const tail = frac ? `${paddedWhole}.${frac}` : paddedWhole
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${tail}` : `${String(m).padStart(2, '0')}:${tail}`
}

function spawnPromise(bin, args, onAbortRef) {
  return new Promise((resolve, reject) => {
    let stderr = ''
    const proc = spawn(bin, args, { windowsHide: true })
    if (onAbortRef) onAbortRef.proc = proc
    proc.stderr.on('data', d => { stderr += d.toString() })
    proc.on('error', reject)
    proc.on('close', code => {
      if (code !== 0) reject(new Error(stderr.trim().slice(-400) || `process exited with code ${code}`))
      else resolve()
    })
  })
}

async function downloadUrlToFile(targetUrl, outFile) {
  const resp = await axios({
    method: 'get',
    url: targetUrl,
    responseType: 'stream',
    timeout: 60000,
    maxRedirects: 8,
    headers: {
      'User-Agent': UA_DESKTOP,
      Referer: getRefererForUrl(targetUrl),
      Accept: '*/*',
    },
    validateStatus: s => s >= 200 && s < 400,
  })
  const ct = resp.headers['content-type'] || ''
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(outFile)
    resp.data.pipe(ws)
    resp.data.on('error', reject)
    ws.on('finish', resolve)
    ws.on('error', reject)
  })
  return ct
}

function buildFfmpegVideoArgs(inputPath, outPath, opts = {}) {
  const {
    start = 0,
    end = null,
    validTrim = false,
    fastCopy = false,
    remoteHeaders = null,
    crop = null,
    includeAudio = false,
  } = opts
  const args = ['-y']
  if (remoteHeaders) {
    args.push('-headers', remoteHeaders)
    args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '3')
  }
  if (validTrim && end !== null) {
    const duration = Math.max(0.1, end - start)
    args.push('-ss', start.toFixed(3), '-i', inputPath, '-t', duration.toFixed(3))
  } else {
    args.push('-i', inputPath)
  }

  // Crop ALWAYS requires video re-encoding; otherwise honor fastCopy or stream-copy audio-strip
  const canStreamCopy = !crop && (fastCopy || !validTrim)
  if (canStreamCopy) {
    if (includeAudio) {
      args.push('-c', 'copy')
    } else {
      args.push('-c:v', 'copy', '-an')
    }
    if (validTrim) args.push('-avoid_negative_ts', 'make_zero')
    args.push('-movflags', '+faststart')
  } else {
    if (crop) {
      args.push('-vf', buildCropFilter(crop))
    }
    args.push(
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '20',
      '-pix_fmt', 'yuv420p'
    )
    if (includeAudio) {
      args.push('-c:a', 'aac', '-b:a', '160k')
    } else {
      args.push('-an')
    }
    args.push('-movflags', '+faststart')
  }
  args.push(outPath)
  return args
}

function buildFfmpegTrimArgs(inputPath, outPath, start, end, fastCopy, remoteHeaders, crop = null, includeAudio = false) {
  return buildFfmpegVideoArgs(inputPath, outPath, {
    start, end, validTrim: true, fastCopy, remoteHeaders, crop, includeAudio,
  })
}

async function runImageCrop(ffmpegPath, srcPath, outPath, ext, crop, abortRef) {
  const args = ['-y', '-i', srcPath, '-vf', buildCropFilter(crop)]
  if (ext === 'jpg' || ext === 'jpeg') args.push('-q:v', '2')
  else if (ext === 'webp') args.push('-quality', '90')
  if (ext !== 'gif') args.push('-frames:v', '1')
  args.push(outPath)
  await spawnPromise(ffmpegPath, args, abortRef)
}

function moveFileSafe(src, dest) {
  try {
    fs.renameSync(src, dest)
  } catch (err) {
    // Cross-device link (e.g. %TEMP% on C:\ and destination on another drive)
    if (err.code === 'EXDEV') {
      fs.copyFileSync(src, dest)
      fs.unlinkSync(src)
    } else {
      throw err
    }
  }
}

function writeSidecarMeta(destFullPath, relFolder, filename, meta) {
  try {
    const cleanMeta = {
      filename,
      folder: relFolder,
      title: meta.title || filename,
      kind: meta.kind || 'video',
      source: meta.source || 'direct',
      sourceUrl: meta.sourceUrl || '',
      platform: meta.platform || '',
      tags: Array.isArray(meta.tags) ? meta.tags.filter(Boolean) : [],
      trimmed: Boolean(meta.trimmed),
      cropped: Boolean(meta.cropped),
      hasAudio: meta.hasAudio !== undefined ? Boolean(meta.hasAudio) : null,
      method: meta.method || '',
      sizeBytes: Number(meta.sizeBytes || 0),
      duration: Number(meta.duration || 0) || null,
      savedAt: new Date().toISOString(),
    }
    const metaPath = `${destFullPath}.meta.json`
    fs.writeFileSync(metaPath, JSON.stringify(cleanMeta, null, 2), 'utf8')
    return metaPath
  } catch (_) {
    return null
  }
}

function buildWorkspaceMediaUrl(relFolder, filename) {
  const folderEnc = String(relFolder || '')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/')
  return `/api/workspace-media/${folderEnc}/${encodeURIComponent(filename)}`
}

async function saveMedia(req, res) {
  const {
    folder,
    filename,
    overwrite = false,
    kind = 'video',
    url,
    source = 'direct',
    localId = '',
    youtubeUrl,
    formatId,
    height,
    mode = 'video',
    trim,
    crop: rawCrop,
    includeAudio = false,
    title = '',
    platform = '',
    tags = [],
    durationHint = null,
  } = req.body || {}

  let targetDir
  try {
    targetDir = resolveSafeTargetDir(folder)
    fs.mkdirSync(targetDir.fullPath, { recursive: true })
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message })
  }

  const trimEnabled = Boolean(trim?.enabled)
  const trimStart = Math.max(0, Number(trim?.start) || 0)
  const trimEnd = Number(trim?.end)
  const validTrim = trimEnabled && Number.isFinite(trimEnd) && trimEnd > trimStart + 0.05
  const validCrop = normalizeCrop(rawCrop)
  const keepAudio = Boolean(includeAudio)
  const fastCopy = Boolean(trim?.fastCopy) && !validCrop

  if (trimEnabled && !validTrim) {
    return res.status(400).json({ ok: false, error: 'Trim End time must be greater than Start time.' })
  }

  const tmpDir = getTempDir()
  const stamp = `save_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  const tmpFiles = []
  const abortRef = { proc: null, aborted: false }

  const trackTmp = p => { tmpFiles.push(p); return p }
  const cleanupAll = () => {
    for (const f of tmpFiles) {
      try { if (fs.existsSync(f)) fs.unlinkSync(f) } catch (_) {}
    }
    try {
      for (const name of fs.readdirSync(tmpDir)) {
        if (name.startsWith(stamp)) {
          try { fs.unlinkSync(path.join(tmpDir, name)) } catch (_) {}
        }
      }
    } catch (_) {}
  }

  res.on('close', () => {
    if (!res.writableEnded) {
      abortRef.aborted = true
      if (abortRef.proc && !abortRef.proc.killed) {
        try { abortRef.proc.kill('SIGKILL') } catch (_) {}
      }
    }
  })

  try {
    // ── CASE 0: LOCAL UPLOADED VIDEO / IMAGE ──────────────────────────────────
    if (source === 'local') {
      const srcPath = resolveLocalUpload(localId)
      if (!srcPath) {
        return res.status(404).json({ ok: false, error: 'Uploaded local file not found or expired. Upload it again.' })
      }
      const ffmpegPath = findFfmpeg()
      const srcExt = path.extname(srcPath).slice(1).toLowerCase() || (kind === 'image' ? 'png' : 'mp4')

      if (kind === 'image') {
        let outTmp = null
        let method = 'local-copy'
        if (validCrop) {
          if (!ffmpegPath) return res.status(500).json({ ok: false, error: 'FFmpeg is required to crop images.' })
          outTmp = trackTmp(path.join(tmpDir, `${stamp}_crop.${srcExt}`))
          await runImageCrop(ffmpegPath, srcPath, outTmp, srcExt, validCrop, abortRef)
          method = 'local-crop'
        } else {
          outTmp = trackTmp(path.join(tmpDir, `${stamp}_copy.${srcExt}`))
          fs.copyFileSync(srcPath, outTmp)
        }
        const dest = uniqueDestPath(targetDir.fullPath, filename, srcExt, Boolean(overwrite))
        moveFileSafe(outTmp, dest.fullPath)
        cleanupAll()
        const stat = fs.statSync(dest.fullPath)
        const metaPath = writeSidecarMeta(dest.fullPath, targetDir.relPath, dest.filename, {
          title: title || filename,
          kind: 'image',
          source: 'local',
          sourceUrl: '',
          platform: 'local',
          tags,
          trimmed: false,
          cropped: Boolean(validCrop),
          method,
          sizeBytes: stat.size,
        })
        console.log(`[save] ✓ local image (${method}) -> ${dest.fullPath} (${fmtSize(stat.size)})`)
        return res.json({
          ok: true,
          folder: targetDir.relPath,
          filename: dest.filename,
          savedPath: dest.fullPath,
          workspaceUrl: buildWorkspaceMediaUrl(targetDir.relPath, dest.filename),
          metaPath,
          sizeBytes: stat.size,
          sizeH: fmtSize(stat.size),
          trimmed: false,
          cropped: Boolean(validCrop),
          method,
        })
      }

      // Local video: supports trim + crop + includeAudio (default false -> -an!)
      if (!ffmpegPath) {
        return res.status(500).json({ ok: false, error: 'FFmpeg not found — required to process local videos.' })
      }
      const needsReencode = Boolean(validCrop) || (validTrim && !fastCopy)
      const outTmp = trackTmp(path.join(tmpDir, `${stamp}_local.mp4`))
      const ffArgs = buildFfmpegVideoArgs(srcPath, outTmp, {
        start: trimStart,
        end: validTrim ? trimEnd : null,
        validTrim,
        fastCopy: !needsReencode && fastCopy,
        remoteHeaders: null,
        crop: validCrop,
        includeAudio: keepAudio,
      })
      await spawnPromise(ffmpegPath, ffArgs, abortRef)
      const methodParts = ['local']
      if (validTrim) methodParts.push('trim')
      if (validCrop) methodParts.push('crop')
      methodParts.push(keepAudio ? 'with-audio' : 'no-audio')
      const method = methodParts.join('-')

      const dest = uniqueDestPath(targetDir.fullPath, filename, 'mp4', Boolean(overwrite))
      moveFileSafe(outTmp, dest.fullPath)
      cleanupAll()
      const stat = fs.statSync(dest.fullPath)
      const metaPath = writeSidecarMeta(dest.fullPath, targetDir.relPath, dest.filename, {
        title: title || filename,
        kind: 'video',
        source: 'local',
        sourceUrl: '',
        platform: 'local',
        tags,
        trimmed: validTrim,
        cropped: Boolean(validCrop),
        hasAudio: keepAudio,
        method,
        sizeBytes: stat.size,
        duration: validTrim ? Math.max(0, trimEnd - trimStart) : durationHint,
      })
      console.log(`[save] ✓ local video (${method}) -> ${dest.fullPath} (${fmtSize(stat.size)})`)
      return res.json({
        ok: true,
        folder: targetDir.relPath,
        filename: dest.filename,
        savedPath: dest.fullPath,
        workspaceUrl: buildWorkspaceMediaUrl(targetDir.relPath, dest.filename),
        metaPath,
        sizeBytes: stat.size,
        sizeH: fmtSize(stat.size),
        trimmed: validTrim,
        cropped: Boolean(validCrop),
        hasAudio: keepAudio,
        method,
      })
    }

    // ── CASE 1: IMAGE SAVE ────────────────────────────────────────────────────
    if (kind === 'image') {
      if (!url || !isSafePublicUrl(url)) {
        return res.status(400).json({ ok: false, error: 'Valid public image URL required.' })
      }
      const tmpOut = trackTmp(path.join(tmpDir, `${stamp}.img`))
      const ct = await downloadUrlToFile(url, tmpOut)
      const ext = extFromContentTypeOrUrl(ct, url, 'image')
      let finalTmp = tmpOut
      let method = 'direct-download'
      if (validCrop) {
        const ffmpegPath = findFfmpeg()
        if (!ffmpegPath) return res.status(500).json({ ok: false, error: 'FFmpeg is required to crop images.' })
        const croppedTmp = trackTmp(path.join(tmpDir, `${stamp}_crop.${ext}`))
        await runImageCrop(ffmpegPath, tmpOut, croppedTmp, ext, validCrop, abortRef)
        finalTmp = croppedTmp
        method = 'download-then-crop'
      }
      const dest = uniqueDestPath(targetDir.fullPath, filename, ext, Boolean(overwrite))
      moveFileSafe(finalTmp, dest.fullPath)
      cleanupAll()
      const stat = fs.statSync(dest.fullPath)
      const metaPath = writeSidecarMeta(dest.fullPath, targetDir.relPath, dest.filename, {
        title: title || filename,
        kind: 'image',
        source,
        sourceUrl: url,
        platform,
        tags,
        trimmed: false,
        cropped: Boolean(validCrop),
        method,
        sizeBytes: stat.size,
      })
      console.log(`[save] ✓ image (${method}) -> ${dest.fullPath} (${fmtSize(stat.size)})`)
      return res.json({
        ok: true,
        folder: targetDir.relPath,
        filename: dest.filename,
        savedPath: dest.fullPath,
        workspaceUrl: buildWorkspaceMediaUrl(targetDir.relPath, dest.filename),
        metaPath,
        sizeBytes: stat.size,
        sizeH: fmtSize(stat.size),
        trimmed: false,
        cropped: Boolean(validCrop),
        method,
      })
    }

    // ── CASE 2: YOUTUBE VIDEO / AUDIO (with optional trim!) ──────────────────
    if (source === 'youtube') {
      const targetUrl = youtubeUrl || url
      if (!targetUrl || !/youtube\.com|youtu\.be/i.test(targetUrl)) {
        return res.status(400).json({ ok: false, error: 'Valid YouTube URL required.' })
      }
      const bin = findYtDlp()
      const ffmpegPath = findFfmpeg()
      if (!bin) return res.status(500).json({ ok: false, error: 'yt-dlp not found on this machine.' })
      if (!ffmpegPath) return res.status(500).json({ ok: false, error: 'FFmpeg not found on this machine.' })

      const isMp3 = mode === 'mp3'
      const isAudio = kind === 'audio' || mode === 'audio' || isMp3
      const maxH = parseInt(String(height || ''), 10) || null
      const cookiesFile = getCookiesFile('youtube')
      const jsArgs = ['--js-runtimes', `node:${process.execPath}`]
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

      const clients = [
        ['--no-cache-dir', '--extractor-args', 'youtube:player_client=android_vr'],
        ['--no-cache-dir', '--extractor-args', 'youtube:player_client=mediaconnect'],
        ['--no-cache-dir', ...jsArgs, '--extractor-args', 'youtube:player_client=tv_simply'],
        ['--no-cache-dir', ...jsArgs, '--extractor-args', 'youtube:player_client=tv'],
        ['--no-cache-dir', ...jsArgs, '--extractor-args', 'youtube:player_client=web_safari'],
        ['--no-cache-dir', '--extractor-args', 'youtube:player_client=ios'],
        ['--no-cache-dir', '--extractor-args', 'youtube:player_client=android'],
        ['--no-cache-dir', ...jsArgs, '--extractor-args', 'youtube:player_client=mweb'],
        ['--no-cache-dir', ...jsArgs],
      ]

      const baseArgs = [
        '--no-playlist',
        '--no-warnings',
        '--no-check-certificates',
        '--retries', '3',
        '--fragment-retries', '3',
        '--ffmpeg-location', path.dirname(ffmpegPath),
        ...(cookiesFile ? ['--cookies', cookiesFile] : []),
      ]

      const runYt = async (extraSectionArgs, outTpl) => {
        let lastErr = null
        for (const cArgs of clients) {
          if (abortRef.aborted) throw new Error('Aborted')
          const args = [...baseArgs, ...cArgs, ...formatArgs, ...extraSectionArgs, '-o', outTpl, targetUrl]
          try {
            await spawnPromise(bin, args, abortRef)
            const hits = fs
              .readdirSync(tmpDir)
              .filter(n => n.startsWith(path.basename(outTpl).split('.')[0]) && !n.endsWith('.part') && !n.endsWith('.ytdl'))
              .map(n => path.join(tmpDir, n))
            if (hits.length) return hits[0]
          } catch (e) {
            lastErr = e
          }
        }
        throw lastErr || new Error('yt-dlp download failed')
      }

      const outTpl = path.join(tmpDir, `${stamp}_yt.%(ext)s`)
      let finalTmpFile = null
      let method = 'yt-dlp-full'

      if (validTrim && !isAudio && !validCrop && keepAudio) {
        // Attempt 1: Download ONLY the trimmed section via yt-dlp --download-sections!
        const sectionStr = `*${formatSecForYtDlp(trimStart)}-${formatSecForYtDlp(trimEnd)}`
        const sectionArgs = [
          '--download-sections', sectionStr,
          ...(fastCopy ? [] : ['--force-keyframes-at-cuts']),
        ]
        try {
          console.log(`[save] yt-dlp section trim ${sectionStr} (${fastCopy ? 'fast' : 'accurate'})`)
          finalTmpFile = await runYt(sectionArgs, outTpl)
          trackTmp(finalTmpFile)
          method = 'yt-dlp-sections'
        } catch (secErr) {
          console.warn('[save] yt-dlp section trim failed, falling back to full download + FFmpeg trim:', secErr.message.slice(0, 140))
          const fullTmp = await runYt([], path.join(tmpDir, `${stamp}_full.%(ext)s`))
          trackTmp(fullTmp)
          const trimmedTmp = trackTmp(path.join(tmpDir, `${stamp}_trim.mp4`))
          await spawnPromise(ffmpegPath, buildFfmpegTrimArgs(fullTmp, trimmedTmp, trimStart, trimEnd, fastCopy, null, validCrop, keepAudio), abortRef)
          finalTmpFile = trimmedTmp
          method = 'download-then-trim'
        }
      } else if (!isAudio && (validTrim || validCrop || !keepAudio)) {
        const fullTmp = await runYt([], path.join(tmpDir, `${stamp}_full.%(ext)s`))
        trackTmp(fullTmp)
        const procTmp = trackTmp(path.join(tmpDir, `${stamp}_proc.mp4`))
        await spawnPromise(ffmpegPath, buildFfmpegVideoArgs(fullTmp, procTmp, {
          start: trimStart,
          end: validTrim ? trimEnd : null,
          validTrim,
          fastCopy,
          remoteHeaders: null,
          crop: validCrop,
          includeAudio: keepAudio,
        }), abortRef)
        finalTmpFile = procTmp
        method = `yt-ffmpeg-${validTrim ? 'trim-' : ''}${validCrop ? 'crop-' : ''}${keepAudio ? 'audio' : 'noaudio'}`
      } else if (validTrim && isAudio) {
        const fullTmp = await runYt([], path.join(tmpDir, `${stamp}_aud.%(ext)s`))
        trackTmp(fullTmp)
        const audExt = path.extname(fullTmp).replace('.', '') || (isMp3 ? 'mp3' : 'm4a')
        const trimmedTmp = trackTmp(path.join(tmpDir, `${stamp}_atrim.${audExt}`))
        const dur = Math.max(0.1, trimEnd - trimStart)
        await spawnPromise(ffmpegPath, ['-y', '-ss', trimStart.toFixed(3), '-i', fullTmp, '-t', dur.toFixed(3), '-c', 'copy', trimmedTmp], abortRef)
        finalTmpFile = trimmedTmp
        method = 'download-then-trim'
      } else {
        finalTmpFile = await runYt([], outTpl)
        trackTmp(finalTmpFile)
      }

      const ext = path.extname(finalTmpFile).replace('.', '') || (isMp3 ? 'mp3' : isAudio ? 'm4a' : 'mp4')
      const dest = uniqueDestPath(targetDir.fullPath, filename, ext, Boolean(overwrite))
      moveFileSafe(finalTmpFile, dest.fullPath)
      cleanupAll()
      const stat = fs.statSync(dest.fullPath)
      const metaPath = writeSidecarMeta(dest.fullPath, targetDir.relPath, dest.filename, {
        title: title || filename,
        kind: isAudio ? 'audio' : 'video',
        source: 'youtube',
        sourceUrl: targetUrl,
        platform: platform || 'youtube',
        tags,
        trimmed: validTrim,
        cropped: Boolean(validCrop),
        hasAudio: isAudio ? true : keepAudio,
        method,
        sizeBytes: stat.size,
        duration: validTrim ? Math.max(0, trimEnd - trimStart) : durationHint,
      })
      console.log(`[save] ✓ youtube (${method}) -> ${dest.fullPath} (${fmtSize(stat.size)})`)
      return res.json({
        ok: true,
        folder: targetDir.relPath,
        filename: dest.filename,
        savedPath: dest.fullPath,
        workspaceUrl: buildWorkspaceMediaUrl(targetDir.relPath, dest.filename),
        metaPath,
        sizeBytes: stat.size,
        sizeH: fmtSize(stat.size),
        trimmed: validTrim,
        cropped: Boolean(validCrop),
        hasAudio: isAudio ? true : keepAudio,
        method,
      })
    }

    // ── CASE 3: DIRECT VIDEO / AUDIO / HLS (Instagram, Snapchat, Twitter, Pinterest) ─
    if (!url || !isSafePublicUrl(url)) {
      return res.status(400).json({ ok: false, error: 'Valid public media URL required.' })
    }

    const ffmpegPath = findFfmpeg()
    const isHls = source === 'hls' || /\.m3u8(\?|$)/i.test(url)
    const ref = getRefererForUrl(url)
    const ffHeaders = `Referer: ${ref}\r\nUser-Agent: ${UA_DESKTOP}\r\n`

    if (kind === 'video' && (validTrim || validCrop || !keepAudio)) {
      if (!ffmpegPath) {
        return res.status(500).json({ ok: false, error: 'FFmpeg not found on this machine — required for video trim/crop/audio-strip.' })
      }
      const processedOut = trackTmp(path.join(tmpDir, `${stamp}_proc.mp4`))
      let method = 'direct-remote'

      // Attempt 1: Direct FFmpeg remote HTTP-Range trim/crop/strip (does NOT download full video first!)
      try {
        console.log(`[save] ffmpeg direct remote process trim=${validTrim} crop=${Boolean(validCrop)} audio=${keepAudio}`)
        await spawnPromise(
          ffmpegPath,
          buildFfmpegVideoArgs(url, processedOut, {
            start: trimStart,
            end: validTrim ? trimEnd : null,
            validTrim,
            fastCopy,
            remoteHeaders: ffHeaders,
            crop: validCrop,
            includeAudio: keepAudio,
          }),
          abortRef
        )
      } catch (remoteErr) {
        if (abortRef.aborted) throw remoteErr
        console.warn('[save] direct remote FFmpeg failed, falling back to temp download + local process:', remoteErr.message.slice(0, 140))
        // Attempt 2: Download full file to temp, process locally with FFmpeg, delete temp
        const fullTmp = trackTmp(path.join(tmpDir, `${stamp}_src.mp4`))
        if (isHls) {
          await spawnPromise(
            ffmpegPath,
            ['-y', '-headers', ffHeaders, '-i', url, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', fullTmp],
            abortRef
          )
        } else {
          await downloadUrlToFile(url, fullTmp)
        }
        await spawnPromise(
          ffmpegPath,
          buildFfmpegVideoArgs(fullTmp, processedOut, {
            start: trimStart,
            end: validTrim ? trimEnd : null,
            validTrim,
            fastCopy,
            remoteHeaders: null,
            crop: validCrop,
            includeAudio: keepAudio,
          }),
          abortRef
        )
        method = 'download-then-process'
      }

      const dest = uniqueDestPath(targetDir.fullPath, filename, 'mp4', Boolean(overwrite))
      moveFileSafe(processedOut, dest.fullPath)
      cleanupAll()
      const stat = fs.statSync(dest.fullPath)
      const metaPath = writeSidecarMeta(dest.fullPath, targetDir.relPath, dest.filename, {
        title: title || filename,
        kind: 'video',
        source,
        sourceUrl: url,
        platform,
        tags,
        trimmed: validTrim,
        cropped: Boolean(validCrop),
        hasAudio: keepAudio,
        method,
        sizeBytes: stat.size,
        duration: validTrim ? Math.max(0, trimEnd - trimStart) : durationHint,
      })
      console.log(`[save] ✓ processed video (${method}) -> ${dest.fullPath} (${fmtSize(stat.size)})`)
      return res.json({
        ok: true,
        folder: targetDir.relPath,
        filename: dest.filename,
        savedPath: dest.fullPath,
        workspaceUrl: buildWorkspaceMediaUrl(targetDir.relPath, dest.filename),
        metaPath,
        sizeBytes: stat.size,
        sizeH: fmtSize(stat.size),
        trimmed: validTrim,
        cropped: Boolean(validCrop),
        hasAudio: keepAudio,
        method,
      })
    }

    // No trim: save full HLS or direct video/audio file
    if (isHls) {
      if (!ffmpegPath) {
        return res.status(500).json({ ok: false, error: 'FFmpeg not found — required to save HLS (.m3u8) video as MP4.' })
      }
      const hlsTmp = trackTmp(path.join(tmpDir, `${stamp}_hls.mp4`))
      await spawnPromise(
        ffmpegPath,
        ['-y', '-headers', ffHeaders, '-i', url, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', hlsTmp],
        abortRef
      )
      const dest = uniqueDestPath(targetDir.fullPath, filename, 'mp4', Boolean(overwrite))
      moveFileSafe(hlsTmp, dest.fullPath)
      cleanupAll()
      const stat = fs.statSync(dest.fullPath)
      const metaPath = writeSidecarMeta(dest.fullPath, targetDir.relPath, dest.filename, {
        title: title || filename,
        kind: 'video',
        source: 'hls',
        sourceUrl: url,
        platform,
        tags,
        trimmed: false,
        method: 'hls-remux',
        sizeBytes: stat.size,
        duration: durationHint,
      })
      return res.json({
        ok: true,
        folder: targetDir.relPath,
        filename: dest.filename,
        savedPath: dest.fullPath,
        workspaceUrl: buildWorkspaceMediaUrl(targetDir.relPath, dest.filename),
        metaPath,
        sizeBytes: stat.size,
        sizeH: fmtSize(stat.size),
        trimmed: false,
        method: 'hls-remux',
      })
    }

    const tmpOut = trackTmp(path.join(tmpDir, `${stamp}.bin`))
    const ct = await downloadUrlToFile(url, tmpOut)
    const ext = extFromContentTypeOrUrl(ct, url, kind)
    const dest = uniqueDestPath(targetDir.fullPath, filename, ext, Boolean(overwrite))
    moveFileSafe(tmpOut, dest.fullPath)
    cleanupAll()
    const stat = fs.statSync(dest.fullPath)
    const metaPath = writeSidecarMeta(dest.fullPath, targetDir.relPath, dest.filename, {
      title: title || filename,
      kind,
      source,
      sourceUrl: url,
      platform,
      tags,
      trimmed: false,
      method: 'direct-download',
      sizeBytes: stat.size,
      duration: durationHint,
    })
    console.log(`[save] ✓ media -> ${dest.fullPath} (${fmtSize(stat.size)})`)
    return res.json({
      ok: true,
      folder: targetDir.relPath,
      filename: dest.filename,
      savedPath: dest.fullPath,
      workspaceUrl: buildWorkspaceMediaUrl(targetDir.relPath, dest.filename),
      metaPath,
      sizeBytes: stat.size,
      sizeH: fmtSize(stat.size),
      trimmed: false,
      method: 'direct-download',
    })
  } catch (err) {
    console.error('[save] error:', err.message)
    cleanupAll()
    if (!res.headersSent) {
      return res.status(500).json({ ok: false, error: err.message })
    }
  }
}

module.exports = {
  listFolders,
  createFolder,
  saveMedia,
  uploadLocal,
  streamLocalFile,
  previewLocalFile,
  previewRemoteVideo,
  resolveSafeTargetDir,
  uniqueDestPath,
  scanCustomFolders,
  formatSecForYtDlp,
  normalizeCrop,
  buildCropFilter,
  EXCLUDED_ROOT_FOLDERS,
  MOTION_STUDIO_ROOT,
}
