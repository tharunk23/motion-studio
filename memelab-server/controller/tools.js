'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execSync, spawn } = require('child_process')

const UA_DESKTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const UA_MOBILE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'

const IS_WIN = process.platform === 'win32'

function whichBinary(name) {
  try {
    const cmd = IS_WIN ? `where.exe ${name}` : `which ${name}`
    const out = execSync(cmd, { timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean)
    return out.find(p => fs.existsSync(p)) || null
  } catch (_) {
    return null
  }
}

function scanPythonScripts(binName) {
  const roots = []
  if (IS_WIN) {
    const localApp = process.env.LOCALAPPDATA
    const roamingApp = process.env.APPDATA
    if (localApp) roots.push(path.join(localApp, 'Programs', 'Python'))
    if (roamingApp) roots.push(path.join(roamingApp, 'Python'))
  }
  const results = []
  for (const root of roots) {
    if (!fs.existsSync(root)) continue
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          results.push(path.join(root, entry.name, 'Scripts', binName))
        }
      }
    } catch (_) {}
  }
  return results
}

function findYtDlp() {
  const env = process.env.YTDLP_PATH
  if (env && fs.existsSync(env)) return env

  const binName = IS_WIN ? 'yt-dlp.exe' : 'yt-dlp'
  const foundPath = whichBinary(binName) || whichBinary('yt-dlp')
  if (foundPath) return foundPath

  const candidates = [
    path.join(__dirname, '..', binName),
    path.join(__dirname, '..', 'yt-dlp-bin'),
    ...scanPythonScripts(binName),
    '/usr/local/bin/yt-dlp',
    '/usr/bin/yt-dlp',
    '/opt/homebrew/bin/yt-dlp',
  ]
  for (const p of candidates) {
    if (fs.existsSync(p)) return p
  }
  return null
}

function scanWingetFfmpeg() {
  if (!IS_WIN || !process.env.LOCALAPPDATA) return []
  const pkgsRoot = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages')
  if (!fs.existsSync(pkgsRoot)) return []
  const found = []
  try {
    for (const pkg of fs.readdirSync(pkgsRoot)) {
      if (!/ffmpeg/i.test(pkg)) continue
      const pkgDir = path.join(pkgsRoot, pkg)
      const stack = [{ dir: pkgDir, depth: 0 }]
      while (stack.length) {
        const { dir, depth } = stack.pop()
        if (depth > 4) continue
        let entries = []
        try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch (_) { continue }
        for (const e of entries) {
          const full = path.join(dir, e.name)
          if (e.isFile() && e.name.toLowerCase() === 'ffmpeg.exe') found.push(full)
          else if (e.isDirectory()) stack.push({ dir: full, depth: depth + 1 })
        }
      }
    }
  } catch (_) {}
  return found
}

function findFfmpeg() {
  const env = process.env.FFMPEG_PATH
  if (env && fs.existsSync(env)) return env

  const binName = IS_WIN ? 'ffmpeg.exe' : 'ffmpeg'
  const foundPath = whichBinary(binName) || whichBinary('ffmpeg')
  if (foundPath) return foundPath

  const candidates = [
    path.join(__dirname, '..', binName),
    ...scanWingetFfmpeg(),
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
    '/usr/local/bin/ffmpeg',
    '/usr/bin/ffmpeg',
    '/opt/homebrew/bin/ffmpeg',
  ]
  for (const p of candidates) {
    if (fs.existsSync(p)) return p
  }
  return null
}

function getCookiesFile(platform) {
  const key = platform === 'instagram' ? 'INSTAGRAM_COOKIES_FILE' : 'YOUTUBE_COOKIES_FILE'
  const candidate = (process.env[key] || '').trim()
  if (candidate && fs.existsSync(candidate)) return candidate
  const localDefault = path.join(__dirname, '..', `${platform}_cookies.txt`)
  if (fs.existsSync(localDefault)) return localDefault
  return null
}

/**
 * Parse a Netscape cookies.txt file into Puppeteer cookie objects.
 */
function loadPuppeteerCookies(filePath, domainFilter) {
  if (!filePath || !fs.existsSync(filePath)) return []
  const out = []
  try {
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)
    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const parts = line.split('\t')
      if (parts.length < 7) continue
      const [domain, , cookiePath, secureFlag, expiresStr, name, value] = parts
      if (domainFilter && !domain.toLowerCase().includes(domainFilter.toLowerCase())) continue
      const expires = parseInt(expiresStr, 10)
      out.push({
        name,
        value,
        domain: domain.startsWith('.') ? domain : domain,
        path: cookiePath || '/',
        secure: String(secureFlag).toUpperCase() === 'TRUE',
        ...(Number.isFinite(expires) && expires > 0 ? { expires } : {}),
      })
    }
  } catch (_) {}
  return out
}

function fixUrl(raw) {
  if (!raw || typeof raw !== 'string') return null
  const cleaned = raw
    .replace(/\\\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;amp;/gi, '&')
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&')
    .replace(/\\\\\//g, '/')
    .replace(/\\\//g, '/')
    .replace(/\\\\/g, '\\')
    .replace(/[<>"]/g, '')
    .trim()
  return cleaned.startsWith('http') ? cleaned : null
}

function isSafePublicUrl(target) {
  try {
    const u = new URL(target)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^0\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^fc00:|^fd[0-9a-f]{2}:|^fe80:/i.test(host)
    ) {
      return false
    }
    return true
  } catch (_) {
    return false
  }
}

function getRefererForUrl(target) {
  try {
    const host = new URL(target).hostname.toLowerCase()
    if (host.includes('fbcdn.net') || host.includes('cdninstagram.com') || host.includes('instagram.com')) {
      return 'https://www.instagram.com/'
    }
    if (host.includes('pinimg.com') || host.includes('pinterest.')) {
      return 'https://www.pinterest.com/'
    }
    if (host.includes('sc-cdn.net') || host.includes('snapchat.com')) {
      return 'https://www.snapchat.com/'
    }
    if (host.includes('twimg.com') || host.includes('twitter.com') || host.includes('x.com')) {
      return 'https://x.com/'
    }
    if (host.includes('googlevideo.com') || host.includes('youtube.com') || host.includes('ytimg.com')) {
      return 'https://www.youtube.com/'
    }
    return new URL(target).origin + '/'
  } catch (_) {
    return ''
  }
}

function sanitizeFilename(name, fallback = 'memelab-download') {
  const safe = String(name || fallback)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
  return safe || fallback
}

/**
 * Build an HTTP-safe Content-Disposition header that never throws
 * "Invalid character in header content" on emojis / Unicode filenames.
 * Includes both an ASCII fallback `filename=` and RFC 5987 `filename*=UTF-8''`.
 */
function buildContentDisposition(rawName, fallback = 'memelab-download', defaultExt = '') {
  let clean = sanitizeFilename(rawName, fallback)
  if (defaultExt && !/\.[a-z0-9]{2,5}$/i.test(clean)) {
    const ext = String(defaultExt).replace(/^\./, '')
    clean = `${clean}.${ext}`
  }
  const asciiName = clean
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/["\\;]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s._-]+|[\s._-]+$/g, '')
  const fallbackExt = defaultExt ? `.${String(defaultExt).replace(/^\./, '')}` : (clean.match(/\.[a-z0-9]{2,5}$/i)?.[0] || '')
  const safeAscii = asciiName && /\.[a-z0-9]{2,5}$/i.test(asciiName)
    ? asciiName
    : asciiName
    ? `${asciiName}${fallbackExt}`
    : `${fallback}${fallbackExt}`
  const encodedUtf8 = encodeURIComponent(clean).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodedUtf8}`
}

function fmtSize(bytes) {
  if (!bytes || !Number.isFinite(Number(bytes))) return null
  const b = Number(bytes)
  if (b >= 1e9) return `${(b / 1e9).toFixed(2)} GB`
  if (b >= 1e6) return `${(b / 1e6).toFixed(1)} MB`
  if (b >= 1e3) return `${Math.round(b / 1e3)} KB`
  return `${b} B`
}

function fmtDur(seconds) {
  const s = Math.max(0, parseInt(seconds, 10) || 0)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${m}:${String(sec).padStart(2, '0')}`
}

function fmtViews(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return null
  const v = Number(n)
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return String(v)
}

function runYtDlpJson(url, extraArgs = [], timeoutMs = 45000, allowPlaylist = false) {
  const bin = findYtDlp()
  if (!bin) {
    return Promise.reject(
      new Error('yt-dlp not found. Install it with "pip install yt-dlp" or set YTDLP_PATH in memelab-server/.env.')
    )
  }

  return new Promise((resolve, reject) => {
    const args = [
      '--dump-json',
      ...(allowPlaylist ? [] : ['--no-playlist']),
      '--no-warnings',
      '--no-check-certificates',
      ...extraArgs,
      url,
    ]
    let stdout = ''
    let stderr = ''
    const proc = spawn(bin, args, { windowsHide: true })
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL') } catch (_) {}
      reject(new Error(`yt-dlp timed out after ${Math.round(timeoutMs / 1000)}s`))
    }, timeoutMs)

    proc.stdout.on('data', chunk => { stdout += chunk.toString() })
    proc.stderr.on('data', chunk => { stderr += chunk.toString() })
    proc.on('error', err => {
      clearTimeout(timer)
      reject(new Error(`yt-dlp spawn error: ${err.message}`))
    })
    proc.on('close', code => {
      clearTimeout(timer)
      const trimmed = stdout.trim()
      if (code !== 0 || !trimmed) {
        return reject(new Error(stderr.trim() || `yt-dlp exited with code ${code}`))
      }
      try {
        if (allowPlaylist) {
          const lines = trimmed.split(/\r?\n/).filter(Boolean)
          const parsed = lines.map(l => JSON.parse(l))
          return resolve(parsed)
        }
        return resolve(JSON.parse(trimmed))
      } catch (e) {
        try {
          const firstLine = trimmed.split(/\r?\n/).filter(Boolean)[0]
          return resolve(JSON.parse(firstLine))
        } catch (_) {
          return reject(new Error(`yt-dlp JSON parse failed: ${e.message}`))
        }
      }
    })
  })
}

function getTempDir() {
  const dir = path.join(os.tmpdir(), 'memelab-server')
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  return dir
}

module.exports = {
  UA_DESKTOP,
  UA_MOBILE,
  IS_WIN,
  findYtDlp,
  findFfmpeg,
  getCookiesFile,
  loadPuppeteerCookies,
  fixUrl,
  isSafePublicUrl,
  getRefererForUrl,
  sanitizeFilename,
  buildContentDisposition,
  fmtSize,
  fmtDur,
  fmtViews,
  runYtDlpJson,
  getTempDir,
}
