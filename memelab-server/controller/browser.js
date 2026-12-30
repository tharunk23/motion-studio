'use strict'

/**
 * browser.js — Shared localhost Puppeteer browser singleton
 * Works on Windows, macOS, and Linux without hardcoding Render paths or
 * forcing a duplicate Chrome download.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execSync } = require('child_process')
const { IS_WIN } = require('./tools')

let puppeteer = null
try {
  puppeteer = require('puppeteer-core')
} catch (_) {
  try {
    puppeteer = require('puppeteer')
  } catch (__) {}
}

function deepScanForChrome(dir, maxDepth = 6) {
  if (maxDepth <= 0 || !fs.existsSync(dir)) return null
  const targets = IS_WIN ? new Set(['chrome.exe', 'msedge.exe']) : new Set(['chrome', 'chromium', 'google chrome for testing'])

  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch (_) {
    return null
  }

  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isFile() && targets.has(e.name.toLowerCase())) {
      try {
        if (!IS_WIN) fs.accessSync(full, fs.constants.X_OK)
        return full
      } catch (_) {}
    }
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      const hit = deepScanForChrome(path.join(dir, e.name), maxDepth - 1)
      if (hit) return hit
    }
  }
  return null
}

function findChrome() {
  // 1. Explicit environment variable override
  const env = (process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_PATH || '').trim()
  if (env && fs.existsSync(env)) return env

  // 2. Puppeteer cache (~/.cache/puppeteer — works across versions & OSes)
  const scanRoots = [
    path.join(os.homedir(), '.cache', 'puppeteer'),
    ...(IS_WIN && process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'ms-playwright')] : []),
    '/opt/render/.cache/puppeteer',
  ]
  for (const root of scanRoots) {
    const found = deepScanForChrome(root, 7)
    if (found) return found
  }

  // 3. Standard OS Chrome / Edge installations
  const systemPaths = IS_WIN
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        ...(process.env.LOCALAPPDATA
          ? [path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')]
          : []),
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ]
    : process.platform === 'darwin'
    ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      ]
    : [
        '/usr/bin/google-chrome-stable',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium-browser',
        '/usr/bin/chromium',
        '/snap/bin/chromium',
      ]

  for (const p of systemPaths) {
    try {
      if (fs.existsSync(p)) return p
    } catch (_) {}
  }

  // 4. PATH lookup
  const bins = IS_WIN
    ? ['chrome.exe', 'msedge.exe']
    : ['google-chrome-stable', 'google-chrome', 'chromium-browser', 'chromium']
  for (const bin of bins) {
    try {
      const cmd = IS_WIN ? `where.exe ${bin}` : `which ${bin}`
      const out = execSync(cmd, { timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .split(/\r?\n/)
        .map(s => s.trim())
        .find(p => p && fs.existsSync(p))
      if (out) return out
    } catch (_) {}
  }

  // 5. If full puppeteer is installed and its bundled path exists
  if (puppeteer && typeof puppeteer.executablePath === 'function') {
    try {
      const p = puppeteer.executablePath()
      if (p && fs.existsSync(p)) return p
    } catch (_) {}
  }

  return null
}

let _browser = null
let _launching = false
let _waiters = []

async function getBrowser() {
  if (!puppeteer) {
    throw new Error('puppeteer-core is not installed. Run "npm install" inside memelab-server/.')
  }
  if (_browser && _browser.connected) return _browser
  if (_browser && typeof _browser.isConnected === 'function' && _browser.isConnected()) return _browser
  if (_launching) return new Promise((resolve, reject) => _waiters.push({ resolve, reject }))

  _launching = true
  const executablePath = findChrome()
  if (!executablePath) {
    _launching = false
    const err = new Error(
      'Chrome/Edge executable not found. Install Google Chrome/Edge or set PUPPETEER_EXECUTABLE_PATH in memelab-server/.env.'
    )
    _waiters.splice(0).forEach(w => w.reject(err))
    throw err
  }

  console.log('[browser] launching:', executablePath)

  // Note: avoid --single-process and --no-zygote on Windows (causes immediate renderer crashes)
  const args = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--no-first-run',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-default-apps',
    '--disable-blink-features=AutomationControlled',
    '--mute-audio',
    ...(IS_WIN ? [] : ['--no-zygote']),
  ]

  try {
    _browser = await puppeteer.launch({
      headless: true,
      executablePath,
      args,
      timeout: 30000,
    })
    console.log('[browser] ready (pid:', _browser.process()?.pid, ')')
    _browser.on('disconnected', () => {
      console.warn('[browser] disconnected')
      _browser = null
    })
    _waiters.splice(0).forEach(w => w.resolve(_browser))
    return _browser
  } catch (err) {
    _browser = null
    _waiters.splice(0).forEach(w => w.reject(err))
    throw err
  } finally {
    _launching = false
  }
}

async function closeBrowser() {
  if (_browser) {
    try {
      await _browser.close()
    } catch (_) {}
    _browser = null
  }
}

function getBrowserStatus() {
  const exe = findChrome()
  return {
    available: Boolean(puppeteer && exe),
    executablePath: exe,
    running: Boolean(_browser && (_browser.connected || (_browser.isConnected && _browser.isConnected()))),
  }
}

process.on('exit', () => {
  if (_browser) {
    try { _browser.process()?.kill() } catch (_) {}
  }
})
process.on('SIGINT', async () => {
  await closeBrowser()
  process.exit(0)
})
process.on('SIGTERM', async () => {
  await closeBrowser()
  process.exit(0)
})

module.exports = { getBrowser, closeBrowser, findChrome, getBrowserStatus }
