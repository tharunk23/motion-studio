'use strict'

/**
 * snapController.js — Localhost Snapchat Media Extractor
 * ─────────────────────────────────────────────────────────────────
 * Handles:
 *   • Stories    (snapchat.com/t/..., t.snapchat.com/..., /@user/<storyId>)
 *   • Highlights (/@user/highlight/<uuid>)
 *   • Spotlight  (/@user/spotlight/..., snapchat.com/spotlight/...) — "Snap Reels"
 *   • Profiles   (/@username, /add/username)
 *
 * Strategy order:
 *   1. Resolve redirects (t.snapchat.com) -> fast axios fetch -> __NEXT_DATA__ & JSON-LD
 *   2. Puppeteer StoryWebPlayer DOM walker (real mouse clicks + visibility-aware video/img
 *      detection + __NEXT_DATA__ + Content-Type-tagged network capture + og:meta)
 *   3. yt-dlp fallback (spotlight / stories)
 */

const axios = require('axios')
const cheerio = require('cheerio')
const { getBrowser } = require('./browser')
const { UA_DESKTOP, UA_MOBILE, fixUrl, runYtDlpJson } = require('./tools')

const PAGE_TIMEOUT = 25000
const RENDER_WAIT = 3500
const SLIDE_WAIT = 1400
const MAX_SLIDES = 25

const SNAP_CDN = /cf-st\.sc-cdn\.net|bolt-gcdn\.sc-cdn\.net|sc-cdn\.net|ms\.sc-cdn\.net|snapchat\.com/i
const SKIP_SRC = /placeholder|spinner|icon|logo|favicon|s_logo|ghost|loading|snapcode|bitmoji/i

function detectSnapType(url) {
  if (/\/highlight\/[A-Za-z0-9_-]+/i.test(url)) return 'highlight'
  if (/\/spotlight\/[A-Za-z0-9_-]+/i.test(url)) return 'spotlight'
  // /add/<username>/<storyId> is a STORY, not a profile!
  if (/snapchat\.com\/add\/[^/?#]+\/[A-Za-z0-9_-]{10,}/i.test(url)) return 'story'
  if (/snapchat\.com\/add\/[^/?#]+\/?(\?.*)?$/i.test(url)) return 'profile'
  if (/snapchat\.com\/@[^/?#]+\/[A-Za-z0-9_-]{10,}/i.test(url)) return 'story'
  if (/snapchat\.com\/@[^/?#]+\/?(\?.*)?$/i.test(url)) return 'profile'
  if (/snapchat\.com\/t\/|t\.snapchat\.com/i.test(url)) return 'story'
  if (/snapchat\.com/i.test(url)) return 'story'
  return 'unknown'
}

function unwrapVal(v) {
  if (!v) return null
  if (typeof v === 'string') return v
  if (typeof v === 'object' && typeof v.value === 'string') return v.value
  return null
}

function isSnapMedia(u) {
  return Boolean(u && SNAP_CDN.test(u) && !SKIP_SRC.test(u))
}

function isImageUrl(url) {
  if (!url) return false
  const u = url.toLowerCase()
  if (/\.(jpg|jpeg|png|webp|gif|avif)(\?|$)/.test(u)) return true
  if (u.includes('.mp4') || u.includes('.webm')) return false
  const resMatch = u.match(/\.(\d+)\.(irzxsoy|aabtmha|[a-z0-9]{6,})/i)
  if (resMatch) {
    const res = parseInt(resMatch[1], 10)
    if (res <= 512) return true
    if (res >= 640) return false
  }
  if (/\/t[?/]/.test(u)) return true
  return false
}

// ── Parse Snapchat __NEXT_DATA__ and application/ld+json ─────────────────────
function parseNextData(html, snapType, originalUrl) {
  try {
    const $ = cheerio.load(html)
    const typeLabel =
      snapType === 'highlight' ? 'Highlight' : snapType === 'spotlight' ? 'Spotlight' : 'Story'

    const collected = []
    const seen = new Set()

    const addSnapObj = (s, fallbackLabel) => {
      if (!s || typeof s !== 'object') return
      const mediaUrl = fixUrl(
        unwrapVal(s.snapUrls?.mediaUrl) ||
          unwrapVal(s.mediaUrl) ||
          unwrapVal(s.videoMetadata?.contentUrl) ||
          unwrapVal(s.contentUrl) ||
          unwrapVal(s.url)
      )
      const previewUrl = fixUrl(
        unwrapVal(s.snapUrls?.mediaPreviewUrl) ||
          unwrapVal(s.mediaPreviewUrl) ||
          unwrapVal(s.thumbnailUrl) ||
          unwrapVal(s.posterUrl)
      )
      if (!mediaUrl || !isSnapMedia(mediaUrl) || seen.has(mediaUrl)) return
      seen.add(mediaUrl)
      const explicitType =
        s.snapMediaType === 1 || s.mediaType === 'VIDEO' || Boolean(s.videoMetadata)
          ? 'video'
          : s.snapMediaType === 0 || s.mediaType === 'IMAGE'
          ? 'image'
          : isImageUrl(mediaUrl)
          ? 'image'
          : 'video'

      collected.push({
        type: explicitType,
        url: mediaUrl,
        thumb: explicitType === 'video' ? previewUrl || null : mediaUrl,
        label: fallbackLabel || `${typeLabel} ${collected.length + 1}`,
        timestamp: s.timestampInSec?.value || s.timestampInSec || null,
        available_resolutions:
          explicitType === 'image'
            ? [{ width: null, height: null, label: 'Original', url: mediaUrl }]
            : previewUrl
            ? [{ width: null, height: null, label: 'Thumbnail', url: previewUrl }]
            : [],
      })
    }

    const pushList = (list, labelPrefix) => {
      if (!Array.isArray(list)) return
      list.forEach((s, idx) => addSnapObj(s, `${labelPrefix} ${idx + 1}`))
    }

    let owner = null
    let title = null
    let caption = null

    const rawNext = $('#__NEXT_DATA__').html()
    if (rawNext) {
      const data = JSON.parse(rawNext)
      const pageProps = data?.props?.pageProps || {}

      const profileInfo =
        pageProps.userProfile?.publicProfileInfo ||
        pageProps.userProfile?.userInfo ||
        pageProps.publicProfileInfo ||
        null
      if (profileInfo) {
        owner = {
          username: profileInfo.username || null,
          displayName: profileInfo.title || profileInfo.displayName || null,
          profile_pic_url:
            fixUrl(
              profileInfo.squareHeroImageUrl ||
                profileInfo.bitmoji3d?.avatarImage?.url ||
                profileInfo.snapcodeImageUrl
            ) || '',
        }
      }

      title =
        unwrapVal(pageProps.story?.storyTitle) ||
        unwrapVal(pageProps.highlight?.storyTitle) ||
        owner?.displayName ||
        null

      // Match targeted section first so a single story/highlight doesn't pull unrelated highlights
      const highlightUuid = originalUrl.match(/\/highlight\/([A-Za-z0-9_-]+)/i)?.[1] || null

      if (snapType === 'highlight') {
        if (pageProps.highlight?.snapList) pushList(pageProps.highlight.snapList, 'Highlight')
        if (collected.length === 0 && pageProps.story?.snapList) pushList(pageProps.story.snapList, 'Highlight')
        if (collected.length === 0 && Array.isArray(pageProps.curatedHighlights)) {
          const matched = highlightUuid
            ? pageProps.curatedHighlights.find(h => String(h?.storyId?.value || h?.storyId || h?.id || '') === highlightUuid)
            : null
          const targets = matched ? [matched] : pageProps.curatedHighlights
          for (const h of targets) {
            if (h?.snapList) pushList(h.snapList, 'Highlight')
          }
        }
      } else if (snapType === 'spotlight') {
        if (Array.isArray(pageProps.spotlightStoryMetadata)) {
          for (const m of pageProps.spotlightStoryMetadata) {
            if (m?.description && !caption) caption = m.description
            if (m?.videoMetadata?.contentUrl) {
              addSnapObj(
                {
                  mediaUrl: m.videoMetadata.contentUrl,
                  thumbnailUrl: m.videoMetadata.thumbnailUrl,
                  mediaType: 'VIDEO',
                },
                `Spotlight ${collected.length + 1}`
              )
            }
          }
        }
        if (collected.length === 0 && pageProps.story?.snapList) pushList(pageProps.story.snapList, 'Spotlight')
        if (collected.length === 0 && Array.isArray(pageProps.spotlightHighlights)) {
          for (const h of pageProps.spotlightHighlights) {
            if (h?.snapList) pushList(h.snapList, 'Spotlight')
          }
        }
      } else if (snapType === 'story') {
        if (pageProps.story?.snapList) pushList(pageProps.story.snapList, 'Story')
      } else if (snapType === 'profile') {
        if (pageProps.story?.snapList) pushList(pageProps.story.snapList, 'Story')
        if (Array.isArray(pageProps.curatedHighlights)) {
          for (const h of pageProps.curatedHighlights) {
            if (h?.snapList) pushList(h.snapList, 'Highlight')
          }
        }
        if (Array.isArray(pageProps.spotlightHighlights)) {
          for (const h of pageProps.spotlightHighlights) {
            if (h?.snapList) pushList(h.snapList, 'Spotlight')
          }
        }
      }

      // Deep scan fallback if targeted section was empty
      if (collected.length === 0) {
        const stack = [pageProps]
        let visited = 0
        while (stack.length && visited < 5000) {
          const obj = stack.pop()
          visited++
          if (!obj || typeof obj !== 'object') continue
          if (Array.isArray(obj.snapList) && obj.snapList.length > 0) {
            pushList(obj.snapList, typeLabel)
            continue
          }
          if (obj.snapUrls?.mediaUrl) {
            addSnapObj(obj, `${typeLabel} ${collected.length + 1}`)
            continue
          }
          if (obj.videoMetadata?.contentUrl) {
            addSnapObj(
              {
                mediaUrl: obj.videoMetadata.contentUrl,
                thumbnailUrl: obj.videoMetadata.thumbnailUrl,
                mediaType: 'VIDEO',
              },
              `${typeLabel} ${collected.length + 1}`
            )
            continue
          }
          for (const v of Object.values(obj)) {
            if (v && typeof v === 'object') stack.push(v)
          }
        }
      }
    }

    // Fallback / supplement: parse application/ld+json VideoObject (common on Spotlight!)
    if (collected.length === 0) {
      $('script[type="application/ld+json"]').each((_, el) => {
        try {
          const raw = $(el).html()
          if (!raw) return
          const ld = JSON.parse(raw)
          const list = Array.isArray(ld) ? ld : [ld]
          for (const node of list) {
            if (node?.contentUrl) {
              if (!title && node.name) title = node.name
              if (!caption && node.description) caption = node.description
              addSnapObj(
                {
                  mediaUrl: node.contentUrl,
                  thumbnailUrl: Array.isArray(node.thumbnailUrl) ? node.thumbnailUrl[0] : node.thumbnailUrl,
                  mediaType: 'VIDEO',
                },
                `${typeLabel} ${collected.length + 1}`
              )
            }
          }
        } catch (_) {}
      })
    }

    // Profile avatar fallback when profile has no public active snaps/highlights
    if (snapType === 'profile' && collected.length === 0) {
      const av =
        owner?.profile_pic_url ||
        fixUrl($('meta[property="og:image"]').attr('content'))
      if (av) {
        return {
          success: true,
          platform: 'snapchat',
          contentType: 'profile',
          type: 'image',
          title: owner?.displayName || owner?.username || 'Snapchat Profile',
          owner,
          permalink: originalUrl,
          totalItems: 1,
          totalVideos: 0,
          totalImages: 1,
          items: [
            {
              type: 'image',
              url: av,
              thumb: av,
              label: 'Profile Photo',
              available_resolutions: [{ width: null, height: null, label: 'Original', url: av }],
            },
          ],
          source: 'next_data',
        }
      }
    }

    if (collected.length === 0) return null

    const totalVideos = collected.filter(s => s.type === 'video').length
    const totalImages = collected.filter(s => s.type === 'image').length
    return {
      success: true,
      platform: 'snapchat',
      contentType: snapType,
      type: totalVideos > 0 && totalImages > 0 ? 'mixed' : totalVideos > 0 ? 'video' : 'image',
      title: title || `Snapchat ${typeLabel}`,
      caption,
      owner,
      permalink: originalUrl,
      totalItems: collected.length,
      totalVideos,
      totalImages,
      items: collected,
      ...(totalVideos > 0 ? { allVideos: collected.filter(i => i.type === 'video').map(i => i.url) } : {}),
      source: rawNext ? 'next_data' : 'ld_json',
    }
  } catch (_) {
    return null
  }
}

// ── Strategy 1: Resolve redirects + fast axios __NEXT_DATA__ / ld+json fetch ─
async function extractViaAxios(url, initialType) {
  try {
    const resp = await axios.get(url, {
      headers: {
        'User-Agent': initialType === 'spotlight' ? UA_MOBILE : UA_DESKTOP,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      timeout: 12000,
      maxRedirects: 6,
      validateStatus: () => true,
    })
    const resolvedUrl = resp.request?.res?.responseUrl || url
    const resolvedType = detectSnapType(resolvedUrl)
    const snapType = resolvedType !== 'unknown' ? resolvedType : initialType
    const html = typeof resp.data === 'string' ? resp.data : ''
    console.log(
      `[snap] axios status=${resp.status} len=${html.length} hasNextData=${html.includes('__NEXT_DATA__')} type=${snapType}`
    )
    if (resp.status >= 400 || !html) return { resolvedUrl, snapType, result: null, status: resp.status }
    const result = parseNextData(html, snapType, resolvedUrl)
    return { resolvedUrl, snapType, result, status: resp.status }
  } catch (e) {
    console.warn('[snap] axios error:', e.message)
    return { resolvedUrl: url, snapType: initialType, result: null, status: 0 }
  }
}

// ── Puppeteer helpers (visibility-aware video vs image + real mouse clicks!) ─
async function readCurrentSlide(page) {
  const raw = await page.evaluate(() => {
    const isVisible = el => {
      if (!el) return false
      const st = window.getComputedStyle(el)
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.1) return false
      const r = el.getBoundingClientRect()
      return r.width > 80 && r.height > 80
    }

    const videoEl =
      document.querySelector('video[data-testid="playerContentVideo"]') ||
      document.querySelector('video[class*="StoryWebPlayer_videoPlayer"]') ||
      document.querySelector('video[class*="StoryWebPlayer_media"]') ||
      document.querySelector('video[autoplay]') ||
      document.querySelector('video')

    const imgEl =
      document.querySelector('img[data-testid="playerContentImg"]') ||
      document.querySelector('img[alt="Snap image"]') ||
      document.querySelector('img[class*="StoryWebPlayer_media"]') ||
      document.querySelector('img[class*="StoryWebPlayer"]')

    return {
      videoVisible: isVisible(videoEl),
      videoSrc: videoEl ? videoEl.src || videoEl.currentSrc || null : null,
      posterSrc: videoEl ? videoEl.poster || null : null,
      sourceSrcs: videoEl ? [...videoEl.querySelectorAll('source')].map(s => s.src).filter(Boolean) : [],
      imgVisible: isVisible(imgEl),
      imgSrc: imgEl ? imgEl.src || imgEl.currentSrc || null : null,
    }
  })

  const cleanImg = fixUrl(raw.imgSrc)
  const cleanVideo = fixUrl(raw.videoSrc)
  const cleanPoster = fixUrl(raw.posterSrc)
  const cleanSources = raw.sourceSrcs.map(fixUrl).filter(Boolean)

  // Prefer visible <video> with a real video src (fixes poster <img> shadowing <video>!)
  if (raw.videoVisible && cleanVideo && isSnapMedia(cleanVideo) && !isImageUrl(cleanVideo)) {
    return { mediaType: 'video', src: cleanVideo, poster: cleanPoster || (cleanImg && isSnapMedia(cleanImg) ? cleanImg : null) }
  }
  for (const s of cleanSources) {
    if (raw.videoVisible && isSnapMedia(s) && !isImageUrl(s)) {
      return { mediaType: 'video', src: s, poster: cleanPoster }
    }
  }
  if (raw.imgVisible && cleanImg && isSnapMedia(cleanImg)) {
    return { mediaType: 'image', src: cleanImg, poster: null }
  }
  if (cleanVideo && isSnapMedia(cleanVideo)) {
    return {
      mediaType: isImageUrl(cleanVideo) ? 'image' : 'video',
      src: cleanVideo,
      poster: isImageUrl(cleanVideo) ? null : cleanPoster,
    }
  }
  if (cleanImg && isSnapMedia(cleanImg)) {
    return { mediaType: 'image', src: cleanImg, poster: null }
  }
  return { mediaType: null, src: null, poster: null }
}

async function advanceSlide(page) {
  const box = await page.evaluate(() => {
    const isVisible = el => {
      if (!el) return false
      const st = window.getComputedStyle(el)
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return false
      const r = el.getBoundingClientRect()
      return r.width > 4 && r.height > 4
    }
    const btn =
      document.querySelector('[data-testid="nextStoryButton"]') ||
      document.querySelector('[aria-label="Next story"]') ||
      document.querySelector('[aria-label="Next"]') ||
      document.querySelector('button[class*="nextButton"]') ||
      document.querySelector('[class*="ControlsCard_nextButton"]') ||
      document.querySelector('[class*="next"][class*="Button"]') ||
      document.querySelector('[class*="NextButton"]')
    if (btn && isVisible(btn)) {
      const r = btn.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }
    const player =
      document.querySelector('[data-testid="storyWebPlayer"]') ||
      document.querySelector('[class*="StoryWebPlayer_contentWrapper"]') ||
      document.querySelector('[class*="StoryWebPlayer"]')
    if (player && isVisible(player)) {
      const r = player.getBoundingClientRect()
      return { x: r.left + r.width * 0.82, y: r.top + r.height * 0.5 }
    }
    return null
  })

  if (!box) return false
  try {
    await page.mouse.move(box.x, box.y)
    await page.mouse.click(box.x, box.y)
    return true
  } catch (_) {
    await page.keyboard.press('ArrowRight').catch(() => {})
    return true
  }
}

// ── Strategy 2: Puppeteer StoryWebPlayer walker + Content-Type net capture ───
async function extractWithPuppeteer(url, snapType) {
  const browser = await getBrowser()
  const page = await browser.newPage()

  try {
    const netMedia = []
    const netSeen = new Set()

    // Don't enable setRequestInterception (can disrupt HTTP/2 media & players) — passive response listener is cleaner!
    page.on('response', res => {
      const ru = fixUrl(res.url())
      const st = res.status()
      if ((st === 200 || st === 206) && ru && isSnapMedia(ru) && !netSeen.has(ru)) {
        const ct = String(res.headers()['content-type'] || '').toLowerCase()
        if (ct.startsWith('text/') || ct.includes('json') || ct.includes('javascript') || ct.includes('css')) return
        const isVid = ct.startsWith('video/') ? true : ct.startsWith('image/') ? false : !isImageUrl(ru)
        netSeen.add(ru)
        netMedia.push({ url: ru, isVideo: isVid })
      }
    })

    await page.setUserAgent(snapType === 'spotlight' ? UA_MOBILE : UA_DESKTOP)
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' })
    await page.setViewport(
      snapType === 'spotlight'
        ? { width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 }
        : { width: 1280, height: 900 }
    )

    console.log(`[snap] [puppeteer] navigating to: ${url} (${snapType})`)
    const navResp = await page
      .goto(url, { waitUntil: 'networkidle2', timeout: PAGE_TIMEOUT })
      .catch(() => null)
    const navStatus = navResp ? navResp.status() : 0
    await page
      .waitForSelector(
        'video[autoplay], video, img[data-testid="playerContentImg"], img[alt="Snap image"], [class*="StoryWebPlayer_videoPlayer"], [class*="StoryWebPlayer_media"]',
        { timeout: 10000 }
      )
      .catch(() => {})
    await new Promise(r => setTimeout(r, RENDER_WAIT))

    const finalUrl = page.url()
    const finalType = detectSnapType(finalUrl)
    const activeType = finalType !== 'unknown' ? finalType : snapType

    // Try __NEXT_DATA__ / ld+json on rendered page first (captures full carousel instantly)
    const renderedHtml = await page.content()
    const nextRes = parseNextData(renderedHtml, activeType, finalUrl)
    if (nextRes?.items?.length) {
      console.log(`[snap] __NEXT_DATA__ parsed ${nextRes.items.length} item(s)`)
      return nextRes
    }

    if (!renderedHtml.includes('__NEXT_DATA__')) {
      const diag = await page
        .evaluate(() => ({
          title: document.title || '',
          body: (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 220),
          videos: document.querySelectorAll('video').length,
          imgs: document.querySelectorAll('img').length,
        }))
        .catch(() => ({ title: '', body: '', videos: 0, imgs: 0 }))
      console.warn(
        `[snap] diag: status=${navStatus} url=${finalUrl.slice(0, 90)} title="${diag.title}" videos=${diag.videos} imgs=${diag.imgs} body="${diag.body}"`
      )
    }

    // Profile avatar fallback
    if (activeType === 'profile') {
      const ogI = await page.$eval('meta[property="og:image"]', el => el.content).catch(() => null)
      const av = fixUrl(ogI)
      if (av) {
        return {
          success: true,
          platform: 'snapchat',
          contentType: 'profile',
          type: 'image',
          permalink: finalUrl,
          totalItems: 1,
          totalVideos: 0,
          totalImages: 1,
          items: [
            {
              type: 'image',
              url: av,
              thumb: av,
              label: 'Profile Photo',
              available_resolutions: [{ width: null, height: null, label: 'Original', url: av }],
            },
          ],
          source: 'puppeteer-og',
        }
      }
      return null
    }

    // Walk DOM slides
    const collected = []
    const seen = new Set()
    const tryAdd = slide => {
      if (!slide.src || !slide.mediaType || !isSnapMedia(slide.src) || seen.has(slide.src)) return false
      seen.add(slide.src)
      collected.push({
        type: slide.mediaType,
        src: slide.src,
        poster: slide.mediaType === 'video' ? slide.poster || null : slide.src,
      })
      return true
    }

    tryAdd(await readCurrentSlide(page))
    let noProgress = 0
    for (let i = 0; i < MAX_SLIDES - 1; i++) {
      const ok = await advanceSlide(page)
      if (!ok) break
      await new Promise(r => setTimeout(r, SLIDE_WAIT))
      const added = tryAdd(await readCurrentSlide(page))
      if (!added) {
        noProgress++
        if (noProgress >= 3) break
      } else {
        noProgress = 0
      }
      if (collected.length >= 2 && collected[collected.length - 1].src === collected[0].src) {
        collected.pop()
        break
      }
    }

    // og:meta fallback
    if (collected.length === 0) {
      const ogV = await page.$eval('meta[property="og:video"]', el => el.content).catch(() => null)
      const ogVs = await page.$eval('meta[property="og:video:secure_url"]', el => el.content).catch(() => null)
      const ogI = await page.$eval('meta[property="og:image"]', el => el.content).catch(() => null)
      const v = fixUrl(ogV || ogVs)
      const i = fixUrl(ogI)
      if (v && isSnapMedia(v)) collected.push({ type: 'video', src: v, poster: i })
      else if (i && isSnapMedia(i)) collected.push({ type: 'image', src: i, poster: i })
    }

    // Content-Type-tagged network capture fallback
    if (collected.length === 0 && netMedia.length > 0) {
      for (const m of netMedia.slice(0, MAX_SLIDES)) {
        collected.push({ type: m.isVideo ? 'video' : 'image', src: m.url, poster: m.isVideo ? null : m.url })
      }
    }

    console.log(`[snap] [puppeteer] dom=${collected.length} net=${netMedia.length}`)
    if (collected.length === 0) return null

    const typeLabel =
      activeType === 'highlight' ? 'Highlight' : activeType === 'spotlight' ? 'Spotlight' : 'Story'
    const totalVideos = collected.filter(s => s.type === 'video').length
    const totalImages = collected.filter(s => s.type === 'image').length

    return {
      success: true,
      platform: 'snapchat',
      contentType: activeType,
      type: totalVideos > 0 && totalImages > 0 ? 'mixed' : totalVideos > 0 ? 'video' : 'image',
      title: `Snapchat ${typeLabel}`,
      permalink: finalUrl,
      totalItems: collected.length,
      totalVideos,
      totalImages,
      items: collected.map((s, i) => ({
        type: s.type,
        url: s.src,
        label: `${typeLabel} ${i + 1}`,
        thumb: s.poster || null,
        available_resolutions:
          s.type === 'image' ? [{ width: null, height: null, label: 'Original', url: s.src }] : [],
      })),
      ...(totalVideos > 0 ? { allVideos: collected.filter(i => i.type === 'video').map(i => i.src) } : {}),
      source: 'puppeteer',
    }
  } finally {
    await page.close()
  }
}

// ── Strategy 3: yt-dlp fallback ──────────────────────────────────────────────
async function extractViaYtDlp(url, snapType) {
  const data = await runYtDlpJson(url, [], 35000, false)
  if (!data) return null
  const formats = (data.formats || []).filter(f => f.url).sort((a, b) => (b.height || 0) - (a.height || 0))
  const vUrl = fixUrl(data.url || formats[0]?.url)
  const thumb = fixUrl(data.thumbnail)
  if (!vUrl && !thumb) return null
  return {
    success: true,
    platform: 'snapchat',
    contentType: snapType,
    type: vUrl ? 'video' : 'image',
    title: data.title || 'Snapchat Video',
    permalink: url,
    totalItems: 1,
    totalVideos: vUrl ? 1 : 0,
    totalImages: vUrl ? 0 : 1,
    items: [
      {
        type: vUrl ? 'video' : 'image',
        url: vUrl || thumb,
        thumb,
        label: snapType === 'spotlight' ? 'Spotlight' : 'Snap',
      },
    ],
    source: 'yt-dlp',
  }
}

async function extractSnapchat(url) {
  const trimmed = url.trim()
  const initialType = detectSnapType(trimmed)
  if (initialType === 'unknown') {
    return { snapType: initialType, result: null, invalid: true }
  }
  console.log(`[snap] ── type=${initialType}  ${trimmed.slice(0, 90)}`)

  const ax = await extractViaAxios(trimmed, initialType)
  const snapType = ax.snapType || initialType
  const targetUrl = ax.resolvedUrl || trimmed
  let result = ax.result

  if (!result?.items?.length) {
    try {
      result = await extractWithPuppeteer(targetUrl, snapType)
    } catch (e) {
      console.warn('[snap] puppeteer failed:', e.message)
    }
  }
  if (!result?.items?.length && snapType !== 'profile') {
    try {
      result = await extractViaYtDlp(targetUrl, snapType)
    } catch (e) {
      console.warn('[snap] yt-dlp failed:', e.message.slice(0, 120))
    }
  }
  return { snapType, result, invalid: false }
}

async function extract(req, res) {
  const { url } = req.body || {}
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ success: false, error: 'url is required' })
  }
  try {
    const { snapType, result, invalid } = await extractSnapchat(url)
    if (invalid) {
      return res.status(400).json({
        success: false,
        error: 'URL not recognized. Paste a Snapchat story, spotlight, highlight, or profile link.',
      })
    }
    if (!result || !result.items?.length) {
      return res.status(422).json({
        success: false,
        platform: 'snapchat',
        contentType: snapType,
        error: 'Could not extract media. Make sure the Snapchat story/highlight/spotlight is public.',
      })
    }
    console.log(`[snap] ✓ ${result.items.length} item(s) type=${result.type}`)
    return res.json(result)
  } catch (err) {
    console.error('[snap] error:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
}

module.exports = { extract, extractSnapchat, detectSnapType, parseNextData, isImageUrl }
