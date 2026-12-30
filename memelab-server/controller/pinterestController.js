'use strict'

/**
 * pinterestController.js — Dedicated Localhost Pinterest Media Extractor
 * ─────────────────────────────────────────────────────────────────
 * Handles:
 *   • Video Pins      (pinterest.com/pin/..., in.pinterest.com/pin/..., pin.it/...)
 *   • Photo Pins      — returns ALL resolutions (orig, 1200x, 736x, 564x, 474x, 236x)
 *   • Idea/Story Pins — multi-page mixed video + photo carousels
 *   • Carousel Pins   — all slides with resolutions
 *
 * Strategy order:
 *   1. Resolve pin.it shortlinks -> fast axios HTML parse (__PWS_DATA__, __PWS_INITIAL_PROPS__,
 *      relay-response JSON, ld+json, og:meta & pinimg.com scanner)
 *   2. yt-dlp --dump-json fallback (great for Pinterest video pins)
 *   3. Puppeteer (shared localhost browser) intercepting v1.pinimg.com / i.pinimg.com + DOM
 */

const axios = require('axios')
const cheerio = require('cheerio')
const { getBrowser } = require('./browser')
const { UA_DESKTOP, UA_MOBILE, fixUrl, runYtDlpJson } = require('./tools')

const PAGE_TIMEOUT = 25000
const SETTLE_WAIT = 3000

const PIN_VIDEO_RE = /https?:\/\/(?:v\d*\.pinimg\.com|[^"'\s]*pinimg\.com\/videos\/)[^"'\s<>]+\.(?:mp4|m3u8)(?:\?[^"'\s<>]*)?/gi
const PIN_IMAGE_RE = /https?:\/\/i\.pinimg\.com\/(?:originals|\d+x(?:\d+)?)\/[^"'\s<>]+\.(?:jpg|jpeg|png|webp|gif)/gi

function isPinterestUrl(url) {
  return /(?:^|\/\/)(?:[a-z]{2,3}\.)?pinterest\.[a-z.]+\/|pin\.it\//i.test(String(url || ''))
}

async function resolvePinUrl(url) {
  const trimmed = url.trim()
  if (!/pin\.it\//i.test(trimmed)) return trimmed
  try {
    const resp = await axios.get(trimmed, {
      headers: { 'User-Agent': UA_DESKTOP },
      maxRedirects: 8,
      timeout: 10000,
      validateStatus: s => s >= 200 && s < 400,
    })
    return resp.request?.res?.responseUrl || resp.headers?.location || trimmed
  } catch (err) {
    const loc = err?.response?.headers?.location
    return loc || trimmed
  }
}

function buildPinImageResolutions(rawUrl) {
  const clean = fixUrl(rawUrl)
  if (!clean) return []
  const m = clean.match(/^(https?:\/\/i\.pinimg\.com)\/(originals|\d+x(?:\d+)?)\/(.+)$/i)
  if (!m) {
    return [{ width: null, height: null, label: 'Original', url: clean }]
  }
  const [, origin, currentSize, rest] = m
  const sizes = [
    { seg: 'originals', label: 'Original' },
    { seg: '1200x', label: '1200px' },
    { seg: '736x', label: '736px' },
    { seg: '564x', label: '564px' },
    { seg: '474x', label: '474px' },
    { seg: '236x', label: '236px' },
  ]
  const out = []
  const seen = new Set()
  for (const s of sizes) {
    const u = `${origin}/${s.seg}/${rest}`
    if (!seen.has(u)) {
      seen.add(u)
      out.push({ width: s.seg === 'originals' ? null : parseInt(s.seg, 10), height: null, label: s.label, url: u })
    }
  }
  if (!seen.has(clean)) {
    out.unshift({ width: null, height: null, label: currentSize, url: clean })
  }
  return out
}

function extractImagesFromMap(imagesMap) {
  if (!imagesMap || typeof imagesMap !== 'object') return []
  const list = []
  const seen = new Set()

  for (const [key, val] of Object.entries(imagesMap)) {
    if (!val || typeof val !== 'object') continue
    const u = fixUrl(val.url)
    if (!u || seen.has(u)) continue
    seen.add(u)
    const width = Number(val.width) || null
    const height = Number(val.height) || null
    list.push({
      width,
      height,
      label: key === 'orig' ? (width && height ? `Original (${width}×${height})` : 'Original') : width && height ? `${width}×${height}` : key,
      url: u,
    })
  }

  list.sort((a, b) => {
    const areaA = (a.width || 99999) * (a.height || 99999)
    const areaB = (b.width || 99999) * (b.height || 99999)
    if (a.label.startsWith('Original') && !b.label.startsWith('Original')) return -1
    if (b.label.startsWith('Original') && !a.label.startsWith('Original')) return 1
    return areaB - areaA
  })
  return list
}

function extractVideoVariants(videoListObj) {
  if (!videoListObj || typeof videoListObj !== 'object') return { best: null, formats: [], thumb: null }
  const variants = []
  let thumb = null

  for (const [key, val] of Object.entries(videoListObj)) {
    if (!val || typeof val !== 'object') continue
    const u = fixUrl(val.url)
    if (!u) continue
    if (!thumb && val.thumbnail) thumb = fixUrl(val.thumbnail)
    const isMp4 = /\.mp4(\?|$)/i.test(u)
    const isHls = /\.m3u8(\?|$)/i.test(u)
    if (!isMp4 && !isHls) continue
    const width = Number(val.width) || null
    const height = Number(val.height) || null
    variants.push({
      key,
      url: u,
      width,
      height,
      duration: val.duration ? Math.round(val.duration / 1000) : null,
      isMp4,
      isHls,
      label: `${width && height ? `${width}×${height}` : key}${isHls ? ' (HLS)' : ' MP4'}`,
    })
  }

  // Prefer MP4 over HLS, then highest pixel area
  variants.sort((a, b) => {
    if (a.isMp4 !== b.isMp4) return a.isMp4 ? -1 : 1
    return (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0)
  })

  return { best: variants[0] || null, formats: variants, thumb }
}

function extractPinObjectFromJsonScripts(html) {
  const $ = cheerio.load(html)
  const jsonBlobs = []

  $('script#__PWS_DATA__, script#__PWS_INITIAL_PROPS__, script[data-relay-response], script[type="application/json"], script[type="application/ld+json"]').each(
    (_, el) => {
      const txt = $(el).html()
      if (txt && txt.length > 20) jsonBlobs.push(txt)
    }
  )

  let bestPin = null
  let bestScore = -1
  const scorePin = obj => {
    let s = 0
    if (obj.videos?.video_list) s += 50
    if (obj.story_pin_data?.pages?.length) s += 45
    if (obj.carousel_data?.carousel_slots?.length) s += 40
    if (obj.images?.orig) s += 25
    if (obj.title || obj.grid_title) s += 5
    if (obj.description || obj.closeup_unified_description) s += 5
    if (obj.pinner) s += 5
    return s
  }

  for (const raw of jsonBlobs) {
    let parsed = null
    try {
      parsed = JSON.parse(raw)
    } catch (_) {
      continue
    }
    const stack = [parsed]
    let visited = 0
    while (stack.length && visited < 8000) {
      const node = stack.pop()
      visited++
      if (!node || typeof node !== 'object') continue
      if (Array.isArray(node)) {
        for (const item of node) stack.push(item)
        continue
      }
      if (node.videos?.video_list || node.story_pin_data?.pages || node.carousel_data?.carousel_slots || node.images?.orig) {
        const sc = scorePin(node)
        if (sc > bestScore) {
          bestScore = sc
          bestPin = node
        }
      }
      for (const v of Object.values(node)) {
        if (v && typeof v === 'object') stack.push(v)
      }
    }
  }

  return bestPin
}

function buildResultFromPin(pin, resolvedUrl, htmlFallback) {
  const items = []
  let vidCount = 0
  let imgCount = 0
  let contentType = 'image'

  const title = pin?.title || pin?.grid_title || pin?.closeup_title || null
  const caption = pin?.closeup_unified_description || pin?.description || title || null
  const pinner = pin?.pinner || pin?.native_creator || null
  const owner = pinner
    ? {
        username: pinner.username || null,
        displayName: pinner.full_name || pinner.username || null,
        profile_pic_url: fixUrl(pinner.image_medium_url || pinner.image_large_url || pinner.image_small_url) || '',
        is_verified: Boolean(pinner.is_verified_merchant || pinner.verified_identity?.verified),
      }
    : null
  const board = pin?.board?.name || null

  // 1. Story / Idea Pin (multiple pages, videos + images)
  const storyPages = pin?.story_pin_data?.pages
  if (Array.isArray(storyPages) && storyPages.length > 0) {
    contentType = 'idea'
    for (const page of storyPages) {
      const blocks = Array.isArray(page?.blocks) ? page.blocks : []
      for (const block of blocks) {
        if (block?.video?.video_list) {
          const { best, formats, thumb } = extractVideoVariants(block.video.video_list)
          if (best?.url) {
            vidCount++
            const imgRes = extractImagesFromMap(block.images)
            items.push({
              type: 'video',
              label: `Idea Video ${vidCount}`,
              url: best.url,
              thumb: thumb || imgRes[0]?.url || null,
              isHls: best.isHls,
              dimensions: best.width && best.height ? { width: best.width, height: best.height } : null,
              duration: best.duration,
              video_formats: formats,
              available_resolutions: imgRes.length ? imgRes : thumb ? buildPinImageResolutions(thumb) : [],
            })
            continue
          }
        }
        const imgRes = extractImagesFromMap(block?.image?.images || block?.images)
        if (imgRes.length > 0) {
          imgCount++
          items.push({
            type: 'image',
            label: `Idea Slide ${imgCount}`,
            url: imgRes[0].url,
            thumb: imgRes[0].url,
            dimensions: imgRes[0].width && imgRes[0].height ? { width: imgRes[0].width, height: imgRes[0].height } : null,
            available_resolutions: imgRes,
          })
        }
      }
    }
  }

  // 2. Carousel Pin
  const slots = pin?.carousel_data?.carousel_slots
  if (items.length === 0 && Array.isArray(slots) && slots.length > 0) {
    contentType = 'carousel'
    for (const slot of slots) {
      const imgRes = extractImagesFromMap(slot.images)
      if (imgRes.length > 0) {
        imgCount++
        items.push({
          type: 'image',
          label: `Slide ${imgCount}`,
          url: imgRes[0].url,
          thumb: imgRes[0].url,
          dimensions: imgRes[0].width && imgRes[0].height ? { width: imgRes[0].width, height: imgRes[0].height } : null,
          available_resolutions: imgRes,
        })
      }
    }
  }

  // 3. Single Video Pin
  if (items.length === 0 && pin?.videos?.video_list) {
    const { best, formats, thumb } = extractVideoVariants(pin.videos.video_list)
    if (best?.url) {
      contentType = 'video'
      vidCount++
      const imgRes = extractImagesFromMap(pin.images)
      const fallbackRes = imgRes.length ? imgRes : thumb ? buildPinImageResolutions(thumb) : []
      items.push({
        type: 'video',
        label: 'Pinterest Video',
        url: best.url,
        thumb: thumb || fallbackRes[0]?.url || null,
        isHls: best.isHls,
        dimensions: best.width && best.height ? { width: best.width, height: best.height } : null,
        duration: best.duration,
        video_formats: formats,
        available_resolutions: fallbackRes,
      })
    }
  }

  // 4. Single Image Pin
  if (items.length === 0 && pin?.images) {
    const imgRes = extractImagesFromMap(pin.images)
    if (imgRes.length > 0) {
      contentType = 'image'
      imgCount++
      const expanded = imgRes.length >= 2 ? imgRes : buildPinImageResolutions(imgRes[0].url)
      items.push({
        type: 'image',
        label: 'Pinterest Photo',
        url: expanded[0].url,
        thumb: expanded[0].url,
        dimensions: expanded[0].width && expanded[0].height ? { width: expanded[0].width, height: expanded[0].height } : null,
        available_resolutions: expanded,
      })
    }
  }

  // 5. Fallback to og:meta / regex scan on raw HTML
  if (items.length === 0 && htmlFallback) {
    const $ = cheerio.load(htmlFallback)
    const ogTitle = $('meta[property="og:title"]').attr('content') || null
    const ogDesc = $('meta[property="og:description"]').attr('content') || null
    const ogImage = fixUrl($('meta[property="og:image"]').attr('content'))
    const ogVideo = fixUrl($('meta[property="og:video"]').attr('content') || $('meta[property="og:video:secure_url"]').attr('content'))

    const decodedHtml = htmlFallback.replace(/\\\//g, '/').replace(/\\u0026/g, '&')
    const vidMatches = [...new Set((decodedHtml.match(PIN_VIDEO_RE) || []).map(fixUrl).filter(Boolean))]
      .sort((a, b) => (/\.mp4/i.test(b) ? 1 : 0) - (/\.mp4/i.test(a) ? 1 : 0))
    const imgMatches = [...new Set((decodedHtml.match(PIN_IMAGE_RE) || []).map(fixUrl).filter(Boolean))]
      .filter(u => !/75x75|140x140|avatars|profile/i.test(u))

    const bestVid = ogVideo || vidMatches.find(u => /\.mp4/i.test(u)) || vidMatches[0]
    if (bestVid) {
      contentType = 'video'
      vidCount++
      const thumb = ogImage || imgMatches[0] || null
      items.push({
        type: 'video',
        label: 'Pinterest Video',
        url: bestVid,
        thumb,
        isHls: /\.m3u8/i.test(bestVid),
        video_formats: vidMatches.slice(0, 6).map((u, i) => ({
          label: /\.m3u8/i.test(u) ? `HLS ${i + 1}` : `MP4 ${i + 1}`,
          url: u,
          isMp4: /\.mp4/i.test(u),
          isHls: /\.m3u8/i.test(u),
        })),
        available_resolutions: thumb ? buildPinImageResolutions(thumb) : [],
      })
    } else if (ogImage || imgMatches[0]) {
      contentType = 'image'
      imgCount++
      const bestImg = ogImage || imgMatches[0]
      const res = buildPinImageResolutions(bestImg)
      items.push({
        type: 'image',
        label: 'Pinterest Photo',
        url: res[0]?.url || bestImg,
        thumb: bestImg,
        available_resolutions: res,
      })
    }

    if (items.length > 0) {
      return {
        success: true,
        platform: 'pinterest',
        contentType,
        type: vidCount > 0 ? 'video' : 'image',
        title: title || ogTitle,
        caption: caption || ogDesc,
        board,
        owner,
        permalink: resolvedUrl,
        totalItems: items.length,
        totalVideos: vidCount,
        totalImages: imgCount,
        items,
        ...(vidCount > 0 ? { allVideos: items.filter(i => i.type === 'video').map(i => i.url) } : {}),
        source: 'html-fallback',
      }
    }
  }

  if (items.length === 0) return null

  const overallType =
    vidCount > 0 && imgCount > 0 ? 'mixed' : vidCount > 0 ? 'video' : imgCount > 1 ? 'carousel' : 'image'

  return {
    success: true,
    platform: 'pinterest',
    contentType,
    type: overallType,
    id: pin?.id || resolvedUrl.match(/\/pin\/(\d+)/)?.[1] || null,
    title,
    caption,
    board,
    owner,
    permalink: resolvedUrl,
    totalItems: items.length,
    totalVideos: vidCount,
    totalImages: imgCount,
    items,
    ...(vidCount > 0 ? { allVideos: items.filter(i => i.type === 'video').map(i => i.url) } : {}),
    source: 'pws-json',
  }
}

// ── Strategy 1: Fast axios fetch ─────────────────────────────────────────────
async function extractViaAxios(resolvedUrl) {
  try {
    const { data: html } = await axios.get(resolvedUrl, {
      headers: {
        'User-Agent': UA_DESKTOP,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      timeout: 14000,
      maxRedirects: 6,
    })
    if (typeof html !== 'string') return null
    const pinObj = extractPinObjectFromJsonScripts(html)
    return buildResultFromPin(pinObj, resolvedUrl, html)
  } catch (_) {
    return null
  }
}

// ── Strategy 2: yt-dlp fallback ──────────────────────────────────────────────
async function extractViaYtDlp(resolvedUrl) {
  const data = await runYtDlpJson(resolvedUrl, [], 35000, false)
  if (!data) return null
  const formats = (data.formats || [])
    .filter(f => f.url)
    .sort((a, b) => (a.ext === 'mp4' ? 1 : 0) - (b.ext === 'mp4' ? 1 : 0) || (b.height || 0) - (a.height || 0))
  const best = formats.find(f => f.ext === 'mp4') || formats[formats.length - 1] || (data.url ? data : null)
  const thumb = fixUrl(data.thumbnail)
  const imgRes = thumb ? buildPinImageResolutions(thumb) : []
  if (best?.url) {
    return {
      success: true,
      platform: 'pinterest',
      contentType: 'video',
      type: 'video',
      id: data.id || null,
      title: data.title || 'Pinterest Video',
      caption: data.description || null,
      permalink: resolvedUrl,
      totalItems: 1,
      totalVideos: 1,
      totalImages: 0,
      items: [
        {
          type: 'video',
          label: 'Pinterest Video',
          url: fixUrl(best.url),
          thumb,
          isHls: /\.m3u8/i.test(best.url),
          dimensions: best.width && best.height ? { width: best.width, height: best.height } : null,
          video_formats: formats.slice().reverse().map(f => ({
            label: f.height ? `${f.height}p (${f.ext || 'mp4'})` : f.format_id,
            url: fixUrl(f.url),
            isMp4: f.ext === 'mp4',
            isHls: /\.m3u8/i.test(f.url),
          })),
          available_resolutions: imgRes,
        },
      ],
      allVideos: [fixUrl(best.url)],
      source: 'yt-dlp',
    }
  }
  return null
}

// ── Strategy 3: Puppeteer fallback ───────────────────────────────────────────
async function extractViaPuppeteer(resolvedUrl) {
  const browser = await getBrowser()
  const page = await browser.newPage()
  try {
    const videoSet = new Set()
    const imageSet = new Set()

    await page.setRequestInterception(true)
    page.on('request', req => {
      const rt = req.resourceType()
      if (rt === 'font') return req.abort()
      req.continue()
    })

    page.on('response', res => {
      const ru = fixUrl(res.url())
      const st = res.status()
      if (!ru || (st !== 200 && st !== 206)) return
      if (/pinimg\.com.*\.(mp4|m3u8)/i.test(ru)) videoSet.add(ru)
      else if (/i\.pinimg\.com\/(?:originals|\d+x)/i.test(ru) && !/75x75|140x140/i.test(ru)) imageSet.add(ru)
    })

    await page.setUserAgent(UA_MOBILE)
    await page.setViewport({ width: 414, height: 896, isMobile: true })
    await page.goto(resolvedUrl, { waitUntil: 'networkidle2', timeout: PAGE_TIMEOUT }).catch(() => {})
    await new Promise(r => setTimeout(r, SETTLE_WAIT))

    const html = await page.content()
    const pinObj = extractPinObjectFromJsonScripts(html)
    const parsed = buildResultFromPin(pinObj, resolvedUrl, null)
    if (parsed?.items?.length) return parsed

    const domMedia = await page.evaluate(() => {
      const vids = [...document.querySelectorAll('video, video source')].map(v => v.src || v.currentSrc).filter(Boolean)
      const imgs = [...document.querySelectorAll('img')]
        .filter(i => i.naturalWidth >= 200 && i.src && i.src.includes('i.pinimg.com'))
        .map(i => i.src)
      return { vids, imgs }
    })

    for (const v of domMedia.vids) {
      const u = fixUrl(v)
      if (u && /pinimg\.com/i.test(u)) videoSet.add(u)
    }
    for (const i of domMedia.imgs) {
      const u = fixUrl(i)
      if (u) imageSet.add(u)
    }

    const videos = [...videoSet].sort((a, b) => (/\.mp4/i.test(b) ? 1 : 0) - (/\.mp4/i.test(a) ? 1 : 0))
    const images = [...imageSet]
    if (!videos.length && !images.length) return null

    if (videos.length > 0) {
      const thumb = images[0] || null
      return {
        success: true,
        platform: 'pinterest',
        contentType: 'video',
        type: 'video',
        permalink: resolvedUrl,
        totalItems: 1,
        totalVideos: 1,
        totalImages: 0,
        items: [
          {
            type: 'video',
            label: 'Pinterest Video',
            url: videos[0],
            thumb,
            isHls: /\.m3u8/i.test(videos[0]),
            video_formats: videos.slice(0, 5).map((u, idx) => ({
              label: /\.m3u8/i.test(u) ? `HLS ${idx + 1}` : `MP4 ${idx + 1}`,
              url: u,
              isMp4: /\.mp4/i.test(u),
              isHls: /\.m3u8/i.test(u),
            })),
            available_resolutions: thumb ? buildPinImageResolutions(thumb) : [],
          },
        ],
        allVideos: videos,
        source: 'puppeteer',
      }
    }

    const bestImgRes = buildPinImageResolutions(images[0])
    return {
      success: true,
      platform: 'pinterest',
      contentType: 'image',
      type: 'image',
      permalink: resolvedUrl,
      totalItems: 1,
      totalVideos: 0,
      totalImages: 1,
      items: [
        {
          type: 'image',
          label: 'Pinterest Photo',
          url: bestImgRes[0]?.url || images[0],
          thumb: images[0],
          available_resolutions: bestImgRes,
        },
      ],
      source: 'puppeteer',
    }
  } finally {
    await page.close()
  }
}

async function extractPinterest(url) {
  const resolvedUrl = await resolvePinUrl(url)
  console.log(`[pinterest] ── ${resolvedUrl.slice(0, 90)}`)

  let result = await extractViaAxios(resolvedUrl)
  if (!result?.items?.length) {
    try {
      result = await extractViaYtDlp(resolvedUrl)
    } catch (e) {
      console.warn('[pinterest] yt-dlp failed:', e.message.slice(0, 120))
    }
  }
  if (!result?.items?.length) {
    try {
      result = await extractViaPuppeteer(resolvedUrl)
    } catch (e) {
      console.warn('[pinterest] puppeteer failed:', e.message)
    }
  }
  return result
}

async function extract(req, res) {
  const { url } = req.body || {}
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ success: false, error: 'url is required' })
  }
  if (!isPinterestUrl(url)) {
    return res.status(400).json({ success: false, error: 'Not a valid Pinterest URL (use pinterest.com/pin/... or pin.it/...).' })
  }

  try {
    const result = await extractPinterest(url.trim())
    if (!result || !result.items?.length) {
      return res.status(422).json({
        success: false,
        platform: 'pinterest',
        error: 'Could not extract media from this Pinterest link. Make sure it is a public pin.',
      })
    }
    console.log(`[pinterest] ✓ ${result.items.length} item(s) type=${result.type}`)
    return res.json(result)
  } catch (err) {
    console.error('[pinterest] error:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
}

module.exports = { extract, extractPinterest, isPinterestUrl }
