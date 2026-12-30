'use strict'

/**
 * instaController.js — Localhost Instagram Media Extractor
 * ─────────────────────────────────────────────────────────────────
 * Handles:
 *   • Posts (/p/...)            — single photo, carousel (photos + videos mixed), single video
 *                                 Returns ALL photo sizes (available_resolutions)
 *   • Reels / TV (/reel/, /tv/) — HD video + cover thumbnail in all available sizes
 *   • Stories (/stories/...)    — public or cookies.txt-authenticated stories (multiple sizes)
 *   • Highlights (/stories/highlights/..., /s/...) — multi-slide highlights (videos + photos + sizes)
 *   • Profiles (/<username>)    — full-size avatar
 */

const axios = require('axios')
const { getBrowser } = require('./browser')
const {
  UA_DESKTOP,
  UA_MOBILE,
  fixUrl,
  getCookiesFile,
  loadPuppeteerCookies,
  runYtDlpJson,
} = require('./tools')

const PAGE_TIMEOUT = 25000
const SETTLE_WAIT = 2500
const STORY_WAIT = 3500
const MAX_SLIDES = 25

function detectType(url) {
  if (/instagram\.com\/stories\/highlights\//i.test(url) || /instagram\.com\/s\//i.test(url)) {
    return 'highlight'
  }
  if (/instagram\.com\/stories\//i.test(url)) return 'story'
  if (/instagram\.com\/(?:[^/?#]+\/)?(?:reel|reels|tv)\/[A-Za-z0-9_-]+/i.test(url)) return 'reel'
  if (/instagram\.com\/(?:[^/?#]+\/)?p\/[A-Za-z0-9_-]+/i.test(url)) return 'post'
  return 'profile'
}

function extractShortcode(url) {
  const m = url.match(/instagram\.com\/(?:[^/?#]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i)
  return m ? m[1] : ''
}

/**
 * Decode Instagram /s/<base64>?story_media_id=... highlight/story share links
 * (e.g. aGlnaGxpZ2h0OjE4MzY2NTQ2MjM1MjQzODAz -> highlight:18366546235243803)
 * and strip noisy tracking parameters (utm_source, dmpr, igsh, lqvp).
 */
function normalizeStoryOrHighlightUrl(rawUrl) {
  try {
    const u = new URL(rawUrl.trim())
    const sMatch = u.pathname.match(/^\/s\/([A-Za-z0-9_-]+)/i)
    const storyMediaId = u.searchParams.get('story_media_id') || null
    if (sMatch) {
      let b64 = sMatch[1].replace(/-/g, '+').replace(/_/g, '/')
      while (b64.length % 4) b64 += '='
      const decoded = Buffer.from(b64, 'base64').toString('utf8')
      const hlMatch = decoded.match(/highlight:(\d+)/i)
      if (hlMatch) {
        return {
          url: `https://www.instagram.com/stories/highlights/${hlMatch[1]}/`,
          highlightId: hlMatch[1],
          storyMediaId,
        }
      }
    }
    const clean = `https://www.instagram.com${u.pathname.replace(/\/?$/, '/')}`
    return { url: clean, highlightId: u.pathname.match(/highlights\/(\d+)/i)?.[1] || null, storyMediaId }
  } catch (_) {
    return { url: rawUrl.trim(), highlightId: null, storyMediaId: null }
  }
}

function cleanUrl(url) {
  return url.split('?')[0].replace(/\/?$/, '/')
}

function embedUrl(url, type) {
  const sc = extractShortcode(url)
  if (sc) {
    const kind = type === 'reel' || /\/(?:reel|reels|tv)\//i.test(url) ? 'reel' : 'p'
    return `https://www.instagram.com/${kind}/${sc}/embed/captioned/`
  }
  const normalized = cleanUrl(url).replace(/\/reels\//i, '/reel/')
  return normalized + 'embed/captioned/'
}

function hasPlayableVideo(result) {
  if (!result || !Array.isArray(result.items)) return false
  return result.items.some(item => {
    if (item?.type !== 'video' || !item.url) return false
    const pathPart = item.url.split('?')[0].toLowerCase()
    return !/\.(jpg|jpeg|png|webp|gif|avif)$/.test(pathPart)
  })
}

function extractVideoUrlFromHtml(rawHtml) {
  if (!rawHtml || typeof rawHtml !== 'string') return null
  const decoded = rawHtml
    .replace(/\\\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\\\\//g, '/')
    .replace(/\\\//g, '/')
    .replace(/\\"/g, '"')
    .replace(/&amp;amp;/gi, '&')
    .replace(/&amp;/gi, '&')

  const patterns = [
    /"video_url"\s*:\s*"(https?:[^"]+)"/i,
    /"playable_url_quality_hd"\s*:\s*"(https?:[^"]+)"/i,
    /"playable_url"\s*:\s*"(https?:[^"]+)"/i,
    /"contentUrl"\s*:\s*"(https?:[^"]+\.mp4[^"]*)"/i,
    /property="og:video(?::url|:secure_url)?"\s+content="(https?:[^"]+)"/i,
    /content="(https?:[^"]+\.mp4[^"]*)"\s+property="og:video/i,
    /<video[^>]+src="(https?:[^"]+)"/i,
    /"video_versions"\s*:\s*\[\s*\{[^}]*?"url"\s*:\s*"(https?:[^"]+)"/i,
    /(https?:\/\/(?:instagram\.[^"'\s]+\.fbcdn\.net|[^"'\s]*cdninstagram\.com)[^"'\s<>]+\.mp4[^"'\s<>]*)/i,
  ]

  for (const pat of patterns) {
    const m = decoded.match(pat)
    if (m && m[1]) {
      const candidate = fixUrl(m[1])
      if (candidate && !/[?&]bytestart=/i.test(candidate)) {
        return candidate
      }
    }
  }
  return null
}

function mergeVideoAndMeta(videoResult, metaResult) {
  if (!videoResult) return metaResult
  if (!metaResult) return videoResult
  const firstVid = videoResult.items?.find(i => i.type === 'video' && i.url)
  const metaItem = metaResult.items?.[0]
  return {
    ...videoResult,
    caption: videoResult.caption || metaResult.caption || null,
    likes_count: videoResult.likes_count ?? metaResult.likes_count ?? null,
    comments_count: videoResult.comments_count ?? metaResult.comments_count ?? null,
    video_view_count: videoResult.video_view_count ?? metaResult.video_view_count ?? null,
    timestamp: videoResult.timestamp || metaResult.timestamp || null,
    music: videoResult.music || metaResult.music || null,
    owner: metaResult.owner?.username ? { ...videoResult.owner, ...metaResult.owner } : videoResult.owner,
    items: videoResult.items.map(it =>
      it === firstVid && metaItem
        ? {
            ...it,
            thumb: it.thumb || metaItem.thumb || null,
            available_resolutions:
              it.available_resolutions?.length ? it.available_resolutions : metaItem.available_resolutions || [],
            dimensions: it.dimensions || metaItem.dimensions || null,
          }
        : it
    ),
  }
}

function normalizeResolutions(displayRes, thumbRes, fallbackUrl, dims) {
  const seen = new Set()
  const list = []

  const push = (w, h, rawUrl) => {
    const url = fixUrl(rawUrl)
    if (!url) return
    const width = Number(w) || null
    const height = Number(h) || null
    const key = width && height ? `${width}x${height}` : url
    if (seen.has(key) || seen.has(url)) return
    seen.add(key)
    seen.add(url)
    list.push({
      width,
      height,
      label: width && height ? `${width}×${height}` : 'Original',
      url,
    })
  }

  for (const r of Array.isArray(displayRes) ? displayRes : []) {
    push(r.config_width ?? r.width, r.config_height ?? r.height, r.src ?? r.url)
  }
  for (const r of Array.isArray(thumbRes) ? thumbRes : []) {
    push(r.config_width ?? r.width, r.config_height ?? r.height, r.src ?? r.url)
  }
  if (fallbackUrl) {
    push(dims?.width, dims?.height, fallbackUrl)
  }

  list.sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))
  return list
}

function extractAllContextJSONs(html) {
  const results = []
  const re = /contextJSON["']?\s*:\s*(['"])/g
  let match

  while ((match = re.exec(html)) !== null) {
    const quote = match[1]
    const formatB = quote === '"'
    let i = match.index + match[0].length
    let raw = ''
    while (i < html.length) {
      const ch = html[i]
      if (ch === '\\') {
        raw += ch
        i++
        if (i < html.length) {
          raw += html[i]
          i++
        }
        continue
      }
      if (ch === quote) break
      raw += ch
      i++
    }
    if (raw.length > 10) {
      results.push({ raw, formatB })
    }
  }

  return results
}

function extractContextJSON(html) {
  const all = extractAllContextJSONs(html)
  return all[0] || null
}

function decodeFormatB(raw) {
  try {
    const jsonStr = '"' + raw.replace(/\n/g, '\\n').replace(/\r/g, '\\r') + '"'
    return JSON.parse(jsonStr)
  } catch (_) {}

  return raw
    .replace(/\\\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\\\\//g, '/')
    .replace(/\\\//g, '/')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
    .replace(/&amp;amp;/gi, '&')
    .replace(/&amp;/gi, '&')
}

function decodeFormatA(raw) {
  return raw
    .replace(/\\\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\\\\//g, '/')
    .replace(/\\\//g, '/')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\')
    .replace(/&amp;amp;/gi, '&')
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
}

function parseContextJSON(raw, instaType, formatB, rawHtml = '') {
  const decoded = formatB ? decodeFormatB(raw) : decodeFormatA(raw)
  let ctx
  try {
    ctx = JSON.parse(decoded)
  } catch (e) {
    console.warn('[insta] contextJSON parse failed:', e.message)
    return null
  }

  const media =
    ctx?.context?.media ||
    ctx?.gql_data?.shortcode_media ||
    ctx?.gql_data?.xdt_shortcode_media ||
    ctx?.shortcode_media ||
    ctx?.xdt_shortcode_media ||
    ctx?.media ||
    ctx
  if (!media) return null

  const typename = media.__typename || ctx?.context?.type || ''
  const shortcode = media.shortcode || ctx?.context?.shortcode || ''
  const caption =
    media.edge_media_to_caption?.edges?.[0]?.node?.text ||
    media.caption ||
    null
  const likesCount =
    media.edge_media_preview_like?.count ??
    media.edge_liked_by?.count ??
    media.likes_count ??
    null
  const commentsCount =
    media.edge_media_to_comment?.count ??
    media.commenter_count ??
    media.comments_count ??
    null
  const timestamp = media.taken_at_timestamp || media.timestamp || null
  const permalink = shortcode
    ? `https://www.instagram.com/${instaType === 'reel' ? 'reel' : 'p'}/${shortcode}/`
    : null

  const rawOwner = media.owner || {}
  const owner = {
    id: rawOwner.id || null,
    username: rawOwner.username || null,
    is_verified: Boolean(rawOwner.is_verified),
    is_private: Boolean(rawOwner.is_private),
    profile_pic_url: fixUrl(rawOwner.profile_pic_url) || '',
    followers_count: rawOwner.edge_followed_by?.count ?? rawOwner.followers_count ?? null,
    posts_count: rawOwner.edge_owner_to_timeline_media?.count ?? rawOwner.posts_count ?? null,
  }

  const musicRaw = media.clips_music_attribution_info || media.music_attribution || null
  const music = musicRaw
    ? {
        artist_name: musicRaw.artist_name || null,
        song_name: musicRaw.song_name || null,
        uses_original_audio: Boolean(musicRaw.uses_original_audio),
      }
    : null

  const isVideoMedia =
    typename === 'GraphVideo' ||
    instaType === 'reel' ||
    Boolean(media.is_video) ||
    Boolean(media.video_url) ||
    Boolean(media.playable_url) ||
    Boolean(media.playable_url_quality_hd) ||
    (Array.isArray(media.video_versions) && media.video_versions.length > 0) ||
    media.product_type === 'clips' ||
    Boolean(musicRaw)

  // Single video / Reel
  if (isVideoMedia && typename !== 'GraphSidecar') {
    const versionUrls = Array.isArray(media.video_versions)
      ? media.video_versions
          .map(v => ({
            width: Number(v.width) || null,
            height: Number(v.height) || null,
            label: v.width && v.height ? `${v.width}×${v.height} MP4` : 'MP4',
            url: fixUrl(v.url),
          }))
          .filter(v => Boolean(v.url))
          .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))
      : []

    const videoUrl =
      fixUrl(media.playable_url_quality_hd) ||
      fixUrl(media.video_url) ||
      fixUrl(media.playable_url) ||
      versionUrls[0]?.url ||
      extractVideoUrlFromHtml(rawHtml) ||
      ''
    const thumb = fixUrl(media.display_url) || ''
    const displayResources = normalizeResolutions(media.display_resources, [], thumb, media.dimensions)
    const thumbnailResources = normalizeResolutions(media.thumbnail_resources, [], null, null)
    const allResolutions = normalizeResolutions(media.display_resources, media.thumbnail_resources, thumb, media.dimensions)

    // Crucial: if this is a Reel/Video and embed contextJSON omitted video_url,
    // return an object flagged missingVideo so extractInstagram keeps trying yt-dlp / Puppeteer!
    if (!videoUrl) {
      if (!thumb) return null
      return {
        success: false,
        missingVideo: true,
        platform: 'instagram',
        contentType: instaType === 'reel' ? 'reel' : 'post',
        type: 'video',
        id: media.id || null,
        shortcode,
        permalink,
        timestamp,
        caption,
        likes_count: likesCount,
        comments_count: commentsCount,
        video_view_count: media.video_view_count ?? null,
        owner,
        music,
        totalItems: 0,
        totalVideos: 0,
        totalImages: 0,
        items: [
          {
            type: 'image',
            label: 'Reel Cover',
            url: thumb,
            thumb,
            dimensions: media.dimensions || null,
            available_resolutions: allResolutions,
          },
        ],
      }
    }

    return {
      success: true,
      platform: 'instagram',
      contentType: instaType === 'reel' ? 'reel' : 'post',
      type: 'video',
      id: media.id || null,
      shortcode,
      permalink,
      timestamp,
      caption,
      likes_count: likesCount,
      comments_count: commentsCount,
      video_view_count: media.video_view_count ?? null,
      owner,
      music,
      totalItems: 1,
      totalVideos: 1,
      totalImages: 0,
      items: [
        {
          type: 'video',
          label: instaType === 'reel' ? 'Reel Video' : 'Video',
          url: videoUrl,
          thumb,
          dimensions: media.dimensions || null,
          video_view_count: media.video_view_count ?? null,
          display_resources: displayResources,
          thumbnail_resources: thumbnailResources,
          available_resolutions: allResolutions,
          ...(versionUrls.length > 1 ? { video_formats: versionUrls } : {}),
          __typename: 'GraphVideo',
          id: media.id || null,
          shortcode,
        },
      ],
      allVideos: [videoUrl],
    }
  }

  // Carousel (GraphSidecar)
  const sidecarNodes =
    media.edge_sidecar_to_children?.edges?.map(e => e.node).filter(Boolean) ||
    (Array.isArray(media.carousel_media) ? media.carousel_media : null) ||
    (Array.isArray(media.media_items) ? media.media_items : null)

  if (typename === 'GraphSidecar' && sidecarNodes && sidecarNodes.length > 0) {
    let imgCount = 0
    let vidCount = 0
    let missingVideoSlide = false

    const items = sidecarNodes
      .map(node => {
        const nt = node.__typename || ''
        const isVid =
          nt === 'GraphVideo' ||
          Boolean(node.is_video) ||
          node.type === 'video' ||
          node.media_type === 2 ||
          (Array.isArray(node.video_versions) && node.video_versions.length > 0)

        if (isVid) {
          vidCount++
          const vvList = Array.isArray(node.video_versions)
            ? node.video_versions
                .map(v => ({
                  width: Number(v.width) || null,
                  height: Number(v.height) || null,
                  label: v.width && v.height ? `${v.width}×${v.height} MP4` : 'MP4',
                  url: fixUrl(v.url),
                }))
                .filter(v => Boolean(v.url))
                .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))
            : []
          const vUrl =
            fixUrl(node.playable_url_quality_hd) ||
            fixUrl(node.video_url) ||
            fixUrl(node.playable_url) ||
            vvList[0]?.url ||
            ''
          const tUrl =
            fixUrl(node.display_url) ||
            fixUrl(node.image_versions2?.candidates?.[0]?.url) ||
            ''
          if (!vUrl) missingVideoSlide = true
          const coverRes = normalizeResolutions(
            node.display_resources || node.image_versions2?.candidates,
            node.thumbnail_resources,
            tUrl,
            node.dimensions
          )
          return {
            type: 'video',
            label: `Video ${vidCount}`,
            url: vUrl,
            thumb: tUrl,
            available_resolutions: coverRes,
            ...(vvList.length > 1 ? { video_formats: vvList } : {}),
            dimensions: node.dimensions || null,
            video_view_count: node.video_view_count ?? null,
            __typename: 'GraphVideo',
            id: node.id || null,
            shortcode: node.shortcode || null,
          }
        }

        imgCount++
        const allRes = normalizeResolutions(
          node.display_resources || node.available_resolutions || node.image_versions2?.candidates,
          node.thumbnail_resources,
          node.display_url || node.image_versions2?.candidates?.[0]?.url,
          node.dimensions
        )
        const bestUrl = allRes[0]?.url || fixUrl(node.display_url) || ''
        return {
          type: 'image',
          label: `Photo ${imgCount}`,
          url: bestUrl,
          thumb: fixUrl(node.display_url) || bestUrl,
          available_resolutions: allRes,
          dimensions: node.dimensions || null,
          __typename: 'GraphImage',
          id: node.id || null,
          shortcode: node.shortcode || null,
        }
      })
      .filter(it => Boolean(it.url) || (it.type === 'video' && Boolean(it.thumb)))

    if (items.length === 0) return null
    const actualVids = items.filter(i => i.type === 'video').length
    const actualImgs = items.filter(i => i.type === 'image').length
    const overallType =
      actualVids > 0 && actualImgs > 0 ? 'mixed' : actualVids > 0 ? 'video' : actualImgs > 1 ? 'carousel' : 'image'

    const res = {
      success: true,
      platform: 'instagram',
      contentType: 'post',
      type: overallType,
      id: media.id || null,
      shortcode,
      permalink,
      timestamp,
      caption,
      likes_count: likesCount,
      comments_count: commentsCount,
      owner,
      music,
      totalItems: items.length,
      totalVideos: actualVids,
      totalImages: actualImgs,
      items,
      ...(missingVideoSlide ? { missingVideo: true } : {}),
    }
    if (actualVids > 0) {
      res.allVideos = items.filter(i => i.type === 'video' && i.url).map(i => i.url)
    }
    return res
  }

  // GraphSidecar WITHOUT edge_sidecar_to_children/media_items in contextJSON:
  // Instagram only gave slide 1 — flag incompleteCarousel so Puppeteer walks the DOM / Next button!
  if (typename === 'GraphSidecar') {
    const allRes = normalizeResolutions(
      media.display_resources,
      media.thumbnail_resources,
      media.display_url,
      media.dimensions
    )
    const bestUrl = allRes[0]?.url || fixUrl(media.display_url) || ''
    if (!bestUrl) return null
    return {
      success: true,
      incompleteCarousel: true,
      platform: 'instagram',
      contentType: 'post',
      type: 'carousel',
      id: media.id || null,
      shortcode,
      permalink,
      timestamp,
      caption,
      likes_count: likesCount,
      comments_count: commentsCount,
      owner,
      music,
      totalItems: 1,
      totalVideos: 0,
      totalImages: 1,
      items: [
        {
          type: 'image',
          label: 'Photo 1',
          url: bestUrl,
          thumb: fixUrl(media.display_url) || bestUrl,
          available_resolutions: allRes,
          dimensions: media.dimensions || null,
          __typename: 'GraphImage',
          id: media.id || null,
          shortcode,
        },
      ],
    }
  }

  // Single image (GraphImage)
  if (typename === 'GraphImage' || media.display_url) {
    const allRes = normalizeResolutions(
      media.display_resources,
      media.thumbnail_resources,
      media.display_url,
      media.dimensions
    )
    const bestUrl = allRes[0]?.url || fixUrl(media.display_url) || ''
    if (!bestUrl) return null
    return {
      success: true,
      platform: 'instagram',
      contentType: instaType === 'reel' ? 'post' : instaType,
      type: 'image',
      id: media.id || null,
      shortcode,
      permalink,
      timestamp,
      caption,
      likes_count: likesCount,
      comments_count: commentsCount,
      owner,
      music,
      totalItems: 1,
      totalVideos: 0,
      totalImages: 1,
      items: [
        {
          type: 'image',
          label: 'Photo',
          url: bestUrl,
          thumb: fixUrl(media.display_url) || bestUrl,
          available_resolutions: allRes,
          dimensions: media.dimensions || null,
          __typename: 'GraphImage',
          id: media.id || null,
          shortcode,
        },
      ],
    }
  }

  return null
}

function pickBestContextResult(html, type) {
  const candidates = extractAllContextJSONs(html)
  let best = null
  let bestScore = -1
  for (const found of candidates) {
    const parsed = parseContextJSON(found.raw, type, found.formatB, html)
    if (!parsed) continue
    const score =
      (parsed.items?.length || 0) * 10 +
      (parsed.incompleteCarousel ? -5 : 5) +
      (hasPlayableVideo(parsed) ? 3 : 0)
    if (score > bestScore) {
      bestScore = score
      best = parsed
    }
  }
  return best
}

function mediaDedupKey(rawUrl) {
  if (!rawUrl) return ''
  try {
    const u = new URL(rawUrl)
    const file = u.pathname.split('/').pop() || u.pathname
    return file.toLowerCase()
  } catch (_) {
    return rawUrl.split('?')[0].toLowerCase()
  }
}

async function walkSidecarDom(page, maxSlides = 30) {
  const byKey = new Map()
  const order = []
  let maxDots = 0
  let nextClicks = 0

  const findNextButtonBox = async () => {
    return page.evaluate(() => {
      const isVisible = el => {
        if (!el) return false
        const st = window.getComputedStyle(el)
        if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return false
        const r = el.getBoundingClientRect()
        return r.width > 4 && r.height > 4
      }

      const toBox = el => {
        const r = el.getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName, cls: String(el.className || '').slice(0, 60), aria: el.getAttribute('aria-label') || '' }
      }

      const selectors = [
        'button.coreSpriteRightChevron',
        'a.coreSpriteRightChevron',
        'div.coreSpriteRightChevron',
        'span.coreSpriteRightChevron',
        '.EmbedSidecar button[aria-label*="Next" i]',
        '.EmbedSidecar [role="button"][aria-label*="Next" i]',
        'button[aria-label="Next"]',
        '[role="button"][aria-label="Next"]',
        'button[aria-label*="Next" i]',
        '[role="button"][aria-label*="Next" i]',
        'a[aria-label*="Next" i]',
        '[class*="RightChevron" i]',
      ]
      for (const sel of selectors) {
        const el = document.querySelector(sel)
        if (el && isVisible(el)) return toBox(el)
      }

      // Check <svg aria-label="Next"> inside a clickable parent
      const nextSvg = document.querySelector('svg[aria-label*="Next" i]')
      if (nextSvg) {
        const clickable = nextSvg.closest('button, a, [role="button"]') || nextSvg
        if (isVisible(clickable)) return toBox(clickable)
      }

      // Geometric fallback: small clickable button/link on the right-center edge of the carousel container
      const container =
        document.querySelector('.EmbedSidecar') ||
        document.querySelector('.EmbedFrame') ||
        document.querySelector('article') ||
        document.querySelector('main')
      if (container) {
        const cr = container.getBoundingClientRect()
        const midY = cr.top + cr.height * 0.45
        const candidates = [...container.querySelectorAll('button, a, [role="button"]')].filter(el => {
          if (el.closest('.HoverCard, .Header, .Footer, header, footer')) return false
          if (!isVisible(el)) return false
          const r = el.getBoundingClientRect()
          if (r.width > 90 || r.height > 90) return false
          const cx = r.left + r.width / 2
          const cy = r.top + r.height / 2
          return cx > cr.left + cr.width * 0.72 && Math.abs(cy - midY) < Math.max(cr.height * 0.35, 160)
        })
        if (candidates.length > 0) {
          candidates.sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left)
          return toBox(candidates[0])
        }
      }

      return null
    })
  }

  const snapshot = async () => {
    const found = await page.evaluate(() => {
      const skipAncestor = el =>
        Boolean(
          el.closest(
            '.HoverCard, .Header, .Footer, .ProfileGrid, .EmbeddedMediaProfile, header, footer'
          )
        )

      const parseSrcset = srcset => {
        if (!srcset) return []
        const out = []
        for (const part of srcset.split(',')) {
          const bits = part.trim().split(/\s+/)
          const u = bits[0]
          if (!u || !u.startsWith('http')) continue
          const wMatch = (bits[1] || '').match(/^(\d+)w$/)
          const width = wMatch ? parseInt(wMatch[1], 10) : null
          out.push({ width, url: u })
        }
        return out
      }

      const scope =
        document.querySelector('.EmbedSidecar') ||
        document.querySelector('.EmbedFrame') ||
        document.querySelector('.Content') ||
        document.querySelector('article') ||
        document

      const slides = []

      for (const v of scope.querySelectorAll('video')) {
        if (skipAncestor(v)) continue
        const src =
          v.src ||
          v.currentSrc ||
          (v.querySelector('source') ? v.querySelector('source').src : '') ||
          ''
        const poster = v.poster || ''
        if (src && src.startsWith('http') && !/[?&]bytestart=/i.test(src)) {
          slides.push({
            type: 'video',
            url: src,
            thumb: poster && poster.startsWith('http') ? poster : '',
            width: v.videoWidth || null,
            height: v.videoHeight || null,
            resolutions: [],
          })
        }
      }

      for (const img of scope.querySelectorAll('img')) {
        if (skipAncestor(img)) continue
        const cls = String(img.className || '')
        const src = img.currentSrc || img.src || ''
        if (!src || !src.startsWith('http')) continue
        if (/profile_pic|avatar|s150x150|s32x32|s50x50|s60x60|s100x100|s240x240/i.test(src)) continue
        const isEmbedImg = /EmbeddedMediaImage/i.test(cls) || Boolean(img.closest('.EmbedSidecar, ul li'))
        const looksLikePost = /fbcdn\.net|cdninstagram\.com/i.test(src)
        if (!looksLikePost) continue
        if (!isEmbedImg && img.naturalWidth > 0 && img.naturalWidth < 300) continue

        const srcsetList = parseSrcset(img.getAttribute('srcset'))
        const allRes = [...srcsetList]
        if (!allRes.some(r => r.url === src)) {
          allRes.push({ width: img.naturalWidth || null, url: src })
        }
        slides.push({
          type: 'image',
          url: src,
          thumb: src,
          width: img.naturalWidth || null,
          height: img.naturalHeight || null,
          resolutions: allRes,
        })
      }

      // Count pagination indicator dots (Instagram embed uses .SidecarDot / div._acnb)
      const dotCount = Math.max(
        document.querySelectorAll('.SidecarDot, [class*="SidecarDot"], div._acnb').length,
        0
      )

      return { slides, dotCount }
    })

    if (found.dotCount > maxDots) maxDots = found.dotCount

    let added = 0
    for (const s of found.slides) {
      const fixedUrl = fixUrl(s.url)
      if (!fixedUrl) continue
      const key = `${s.type}:${mediaDedupKey(fixedUrl)}`
      const resList = []
      const seenUrl = new Set()
      for (const r of s.resolutions || []) {
        const ru = fixUrl(r.url)
        if (!ru || seenUrl.has(ru)) continue
        seenUrl.add(ru)
        resList.push({
          width: r.width || null,
          height: null,
          label: r.width ? `${r.width}px` : 'Original',
          url: ru,
        })
      }
      resList.sort((a, b) => (b.width || 0) - (a.width || 0))
      const bestUrl = resList[0]?.url || fixedUrl

      if (!byKey.has(key)) {
        byKey.set(key, {
          type: s.type,
          url: s.type === 'video' ? fixedUrl : bestUrl,
          thumb: fixUrl(s.thumb) || (s.type === 'image' ? bestUrl : null),
          dimensions: s.width && s.height ? { width: s.width, height: s.height } : null,
          available_resolutions: s.type === 'image' ? resList : [],
        })
        order.push(key)
        added++
      } else if (s.type === 'image') {
        const prev = byKey.get(key)
        const existingUrls = new Set(prev.available_resolutions.map(x => x.url))
        for (const r of resList) {
          if (!existingUrls.has(r.url)) prev.available_resolutions.push(r)
        }
        prev.available_resolutions.sort((a, b) => (b.width || 0) - (a.width || 0))
        if (prev.available_resolutions[0]?.url) {
          prev.url = prev.available_resolutions[0].url
        }
      }
    }
    return { added }
  }

  await snapshot()

  let noProgress = 0
  let noBtnCount = 0
  for (let i = 0; i < maxSlides - 1; i++) {
    const box = await findNextButtonBox()
    if (box) {
      noBtnCount = 0
      // Real browser mouse click triggers React/PointerEvent handlers reliably!
      try {
        await page.mouse.move(box.x, box.y)
        await page.mouse.click(box.x, box.y)
        nextClicks++
      } catch (_) {
        await page.keyboard.press('ArrowRight').catch(() => {})
      }
    } else {
      noBtnCount++
      // Try horizontal scroll + ArrowRight once in case button hides briefly mid-animation
      await page.keyboard.press('ArrowRight').catch(() => {})
      await page
        .evaluate(() => {
          const ul = document.querySelector('.EmbedSidecar ul, article ul')
          if (ul && ul.scrollWidth > ul.clientWidth) ul.scrollLeft += ul.clientWidth
        })
        .catch(() => {})
      if (noBtnCount >= 2 && order.length >= (maxDots || 2)) break
    }

    await new Promise(r => setTimeout(r, 1100))
    const step = await snapshot()
    if (step.added === 0) {
      noProgress++
      // Only stop early if we already passed expected dot count or retried enough times
      if (noProgress >= 4 && (!maxDots || order.length >= maxDots)) break
      if (noProgress >= 5) break
    } else {
      noProgress = 0
    }
  }

  console.log(`[insta] [walkSidecarDom] slides=${order.length} dots=${maxDots} clicks=${nextClicks}`)

  let imgIdx = 0
  let vidIdx = 0
  const items = order.map(k => {
    const it = byKey.get(k)
    if (it.type === 'video') {
      vidIdx++
      return { ...it, label: `Video ${vidIdx}`, __typename: 'GraphVideo' }
    }
    imgIdx++
    return { ...it, label: `Photo ${imgIdx}`, __typename: 'GraphImage' }
  })

  return { items, dotCount: maxDots, clicks: nextClicks }
}

// ── Strategy 1: Fast axios embed fetch (no Chrome launch needed) ─────────────
async function extractEmbedViaAxios(url, type) {
  try {
    const target = embedUrl(url, type)
    const { data: html } = await axios.get(target, {
      headers: {
        'User-Agent': UA_DESKTOP,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      timeout: 12000,
    })
    if (typeof html !== 'string') return null
    const best = pickBestContextResult(html, type)
    if (!best) {
      if (type === 'reel') {
        const directVid = extractVideoUrlFromHtml(html)
        if (directVid) {
          return {
            success: true,
            platform: 'instagram',
            contentType: 'reel',
            type: 'video',
            shortcode: extractShortcode(url),
            permalink: url,
            totalItems: 1,
            totalVideos: 1,
            totalImages: 0,
            items: [{ type: 'video', label: 'Reel Video', url: directVid, thumb: null, available_resolutions: [] }],
            allVideos: [directVid],
          }
        }
      }
      return null
    }
    return best
  } catch (_) {
    return null
  }
}

// ── Strategy 2: Puppeteer embed fetch (primary for carousel posts!) ──────────
async function extractEmbedViaPuppeteer(url, type) {
  const browser = await getBrowser()
  const page = await browser.newPage()
  try {
    const slidesMap = new Map()
    await page.setUserAgent(UA_DESKTOP)
    await page.setViewport({ width: 1080, height: 1200 })
    await page.setRequestInterception(true)
    page.on('request', req => {
      const rt = req.resourceType()
      if (['font', 'stylesheet'].includes(rt)) req.abort()
      else req.continue()
    })

    page.on('response', async res => {
      const ru = res.url()
      if (res.status() === 200 && (ru.includes('graphql') || ru.includes('/api/v1/'))) {
        try {
          const ct = res.headers()['content-type'] || ''
          if (ct.includes('json')) {
            const text = await res.text()
            if (text.includes('edge_sidecar_to_children') || text.includes('carousel_media') || text.includes('video_versions')) {
              parseInstagramJsonObjectsForMedia(text, slidesMap)
            }
          }
        } catch (_) {}
      }
    })

    const target = embedUrl(url, type)
    console.log('[insta] [puppeteer] navigating to:', target)
    await page.goto(target, { waitUntil: 'networkidle2', timeout: PAGE_TIMEOUT }).catch(() => {})
    await new Promise(r => setTimeout(r, SETTLE_WAIT))

    const htmlSource = await page.evaluate(() => document.documentElement.outerHTML)
    const best = pickBestContextResult(htmlSource, type)

    if (best) {
      console.log(
        `[insta] contextJSON parsed: type=${best.type} items=${best.items?.length || 0} incomplete=${Boolean(best.incompleteCarousel)}`
      )
    } else {
      const snip = htmlSource.match(/contextJSON[\s\S]{0,180}/)
      if (snip) console.warn('[insta] contextJSON found in snippet but parser skipped:', snip[0].slice(0, 120))
    }

    // Full multi-slide contextJSON parsed cleanly — return right away!
    if (best && !best.incompleteCarousel && !best.missingVideo && (best.items?.length || 0) >= 2) {
      return { ...best, source: 'puppeteer-embed-contextJSON' }
    }

    // Otherwise walk the rendered EmbedSidecar DOM (real mouse clicks!) to capture every slide!
    if (type === 'post') {
      const walked = await walkSidecarDom(page, 30)
      const domSlides = walked.items
      const stillIncomplete =
        (walked.dotCount > 0 && domSlides.length < walked.dotCount) ||
        (Boolean(best?.incompleteCarousel) && domSlides.length <= 2)

      // Also check if GraphQL interception caught even more structured slides (with full resolutions!)
      const gqlSlides = [...slidesMap.values()].map((s, idx) => {
        if (s.isVideo && s.videoUrls.length > 0) {
          return {
            type: 'video',
            label: `Video ${idx + 1}`,
            url: s.videoUrls[0].url,
            thumb: s.imageRes[0]?.url || null,
            available_resolutions: s.imageRes,
            video_formats: s.videoUrls,
            dimensions: s.videoUrls[0].width && s.videoUrls[0].height
              ? { width: s.videoUrls[0].width, height: s.videoUrls[0].height }
              : null,
          }
        }
        return {
          type: 'image',
          label: `Photo ${idx + 1}`,
          url: s.imageRes[0]?.url || '',
          thumb: s.imageRes[0]?.url || '',
          available_resolutions: s.imageRes,
          dimensions: s.imageRes[0]?.width && s.imageRes[0]?.height
            ? { width: s.imageRes[0].width, height: s.imageRes[0].height }
            : null,
        }
      }).filter(it => Boolean(it.url))

      const chosen = gqlSlides.length >= domSlides.length && gqlSlides.length > 0 ? gqlSlides : domSlides
      console.log(
        `[insta] [puppeteer] embed DOM=${domSlides.length} gql=${gqlSlides.length} dots=${walked.dotCount} bestCtx=${best?.items?.length || 0} stillIncomplete=${stillIncomplete}`
      )

      if (chosen.length > (best?.items?.length || 0)) {
        const vidCount = chosen.filter(s => s.type === 'video').length
        const imgCount = chosen.filter(s => s.type === 'image').length
        return {
          success: true,
          ...(stillIncomplete ? { incompleteCarousel: true } : {}),
          platform: 'instagram',
          contentType: 'post',
          type: vidCount > 0 && imgCount > 0 ? 'mixed' : vidCount > 0 ? 'video' : imgCount > 1 ? 'carousel' : 'image',
          id: best?.id || null,
          shortcode: best?.shortcode || extractShortcode(url),
          permalink: best?.permalink || url,
          timestamp: best?.timestamp || null,
          caption: best?.caption || null,
          likes_count: best?.likes_count ?? null,
          comments_count: best?.comments_count ?? null,
          owner: best?.owner || null,
          music: best?.music || null,
          totalItems: chosen.length,
          totalVideos: vidCount,
          totalImages: imgCount,
          items: chosen,
          ...(vidCount > 0 ? { allVideos: chosen.filter(i => i.type === 'video' && i.url).map(i => i.url) } : {}),
          source: chosen === gqlSlides ? 'puppeteer-embed-graphql' : 'puppeteer-embed-sidecar',
        }
      }
    }

    if (best) return { ...best, source: 'puppeteer-embed-contextJSON' }

    if (type === 'reel') {
      const directVid = extractVideoUrlFromHtml(htmlSource)
      if (directVid) {
        return {
          success: true,
          platform: 'instagram',
          contentType: 'reel',
          type: 'video',
          shortcode: extractShortcode(url),
          permalink: url,
          totalItems: 1,
          totalVideos: 1,
          totalImages: 0,
          items: [{ type: 'video', label: 'Reel Video', url: directVid, thumb: null, available_resolutions: [] }],
          allVideos: [directVid],
        }
      }
    }
    return null
  } finally {
    await page.close()
  }
}

// ── Strategy 3: yt-dlp (great for stories, highlights, and embed fallbacks) ──
async function extractViaYtDlp(url, type) {
  const cookiesFile = getCookiesFile('instagram')
  const extraArgs = cookiesFile ? ['--cookies', cookiesFile] : []
  const allowPlaylist = type === 'story' || type === 'highlight' || type === 'post'

  const raw = await runYtDlpJson(url, extraArgs, 45000, allowPlaylist)
  const entries = Array.isArray(raw) ? raw : [raw]
  const valid = entries.filter(e => e && (e.url || (Array.isArray(e.formats) && e.formats.length > 0) || e.thumbnail))
  if (valid.length === 0) return null

  const first = valid[0]
  let imgCount = 0
  let vidCount = 0

  const items = valid.map(entry => {
    const formats = Array.isArray(entry.formats) ? entry.formats : []
    const mp4Combined = formats
      .filter(f => f.url && f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none')
      .sort((a, b) => (b.height || 0) - (a.height || 0))
    const videoOnly = formats
      .filter(f => f.url && f.vcodec && f.vcodec !== 'none')
      .sort((a, b) => (b.height || 0) - (a.height || 0))

    const bestVideo = mp4Combined[0] || videoOnly[0] || (entry.ext === 'mp4' && entry.url ? entry : null)
    const thumbList = (entry.thumbnails || [])
      .map(t => ({
        width: t.width || null,
        height: t.height || null,
        label: t.width && t.height ? `${t.width}×${t.height}` : t.id || 'Image',
        url: fixUrl(t.url),
      }))
      .filter(t => Boolean(t.url))
      .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))

    const thumb = thumbList[0]?.url || fixUrl(entry.thumbnail) || null

    if (bestVideo && bestVideo.url) {
      vidCount++
      const videoRes = [...mp4Combined, ...videoOnly]
        .filter(f => f.url && (f.width || f.height))
        .map(f => ({
          width: f.width || null,
          height: f.height || null,
          label: f.height ? `${f.width ? f.width + '×' : ''}${f.height}p${f.acodec && f.acodec !== 'none' ? '' : ' (video)'}` : f.format_id,
          url: fixUrl(f.url),
        }))
        .filter((f, i, arr) => f.url && arr.findIndex(x => x.url === f.url) === i)

      return {
        type: 'video',
        label:
          type === 'highlight'
            ? `Highlight ${vidCount + imgCount}`
            : type === 'story'
            ? `Story ${vidCount + imgCount}`
            : type === 'reel'
            ? 'Reel Video'
            : `Video ${vidCount}`,
        url: fixUrl(bestVideo.url),
        thumb,
        dimensions:
          bestVideo.width && bestVideo.height ? { width: bestVideo.width, height: bestVideo.height } : null,
        video_view_count: entry.view_count ?? null,
        available_resolutions: thumbList,
        video_formats: videoRes,
      }
    }

    imgCount++
    const bestImg = thumbList[0]?.url || fixUrl(entry.url) || thumb
    return {
      type: 'image',
      label:
        type === 'highlight'
          ? `Highlight ${vidCount + imgCount}`
          : type === 'story'
          ? `Story ${vidCount + imgCount}`
          : `Photo ${imgCount}`,
      url: bestImg,
      thumb: bestImg,
      available_resolutions: thumbList,
      dimensions:
        entry.width && entry.height ? { width: entry.width, height: entry.height } : null,
    }
  })

  const overallType =
    vidCount > 0 && imgCount > 0 ? 'mixed' : vidCount > 0 ? 'video' : imgCount > 1 ? 'carousel' : 'image'

  return {
    success: true,
    platform: 'instagram',
    contentType: type,
    type: overallType,
    id: first.id || null,
    shortcode: extractShortcode(url),
    permalink: first.webpage_url || url,
    timestamp: first.timestamp || null,
    caption: first.description || first.title || null,
    likes_count: first.like_count ?? null,
    comments_count: first.comment_count ?? null,
    owner: {
      username: first.uploader_id || first.channel || first.uploader || null,
      profile_pic_url: '',
      is_verified: false,
    },
    totalItems: items.length,
    totalVideos: vidCount,
    totalImages: imgCount,
    items,
    allVideos: items.filter(i => i.type === 'video' && i.url).map(i => i.url),
    source: 'yt-dlp',
  }
}

// ── Strategy 4: Puppeteer CDN + GraphQL interception (stories/highlights/posts/profile)
function parseInstagramJsonObjectsForMedia(text, slidesMap) {
  const pushRes = (arr, candidates) => {
    for (const c of Array.isArray(candidates) ? candidates : []) {
      const u = fixUrl(c?.url || c?.src)
      if (!u) continue
      const w = Number(c.width ?? c.config_width) || null
      const h = Number(c.height ?? c.config_height) || null
      if (!arr.some(x => x.url === u)) {
        arr.push({ width: w, height: h, label: w && h ? `${w}×${h}` : 'Original', url: u })
      }
    }
    arr.sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))
  }

  let parsed = null
  try {
    parsed = JSON.parse(text)
  } catch (_) {
    return
  }

  const stack = [parsed]
  let visited = 0
  while (stack.length && visited < 5000) {
    const node = stack.pop()
    visited++
    if (!node || typeof node !== 'object') continue
    if (Array.isArray(node)) {
      for (const el of node) stack.push(el)
      continue
    }

    const hasVideoVersions = Array.isArray(node.video_versions) && node.video_versions.length > 0
    const hasImgCandidates = Array.isArray(node.image_versions2?.candidates) && node.image_versions2.candidates.length > 0
    const hasDisplayRes = Array.isArray(node.display_resources) && node.display_resources.length > 0

    if (hasVideoVersions || hasImgCandidates || node.video_url) {
      const id = String(node.pk || node.id || node.code || node.shortcode || '')
      if (!id) continue
      if (!slidesMap.has(id)) {
        slidesMap.set(id, {
          id,
          isVideo: Boolean(hasVideoVersions || node.video_url || node.is_video || node.media_type === 2),
          videoUrls: [],
          imageRes: [],
          caption: node.caption?.text || null,
          timestamp: node.taken_at || node.taken_at_timestamp || null,
        })
      }
      const rec = slidesMap.get(id)
      if (hasVideoVersions) {
        rec.isVideo = true
        pushRes(rec.videoUrls, node.video_versions)
      }
      if (node.video_url) {
        rec.isVideo = true
        pushRes(rec.videoUrls, [{ url: node.video_url, width: node.dimensions?.width, height: node.dimensions?.height }])
      }
      if (hasImgCandidates) {
        pushRes(rec.imageRes, node.image_versions2.candidates)
      }
      if (hasDisplayRes) {
        pushRes(rec.imageRes, node.display_resources)
      }
      if (node.display_url && !rec.imageRes.some(x => x.url === fixUrl(node.display_url))) {
        pushRes(rec.imageRes, [{ url: node.display_url, width: node.dimensions?.width, height: node.dimensions?.height }])
      }
      continue
    }

    for (const v of Object.values(node)) {
      if (v && typeof v === 'object') stack.push(v)
    }
  }
}

async function extractViaPuppeteerIntercept(url, type) {
  const browser = await getBrowser()
  const page = await browser.newPage()

  try {
    const cookiesFile = getCookiesFile('instagram')
    const cookies = loadPuppeteerCookies(cookiesFile, 'instagram')
    if (cookies.length > 0) {
      await page.setCookie(...cookies)
    }

    const slidesMap = new Map()
    const videoSet = new Set()
    const imageSet = new Set()

    await page.setRequestInterception(true)
    page.on('request', req => {
      const rt = req.resourceType()
      const ru = req.url()
      if (rt === 'font' || /pixel|beacon|logging/i.test(ru)) {
        req.abort()
        return
      }
      req.continue()
    })

    page.on('response', async res => {
      const ru = res.url()
      const status = res.status()
      if (status !== 200 && status !== 206) return

      if (/fbcdn\.net.*\.mp4|cdninstagram\.com.*\.mp4/i.test(ru)) {
        const u = fixUrl(ru)
        if (u && !/[?&]bytestart=/i.test(u)) videoSet.add(u)
        return
      }
      if (/fbcdn\.net.*\.(jpg|jpeg|webp)|cdninstagram\.com.*\.(jpg|jpeg|webp)/i.test(ru)) {
        if (!/s150x150|s32x32|s50x50|s60x60|s100x100/i.test(ru)) {
          const u = fixUrl(ru)
          if (u) imageSet.add(u)
        }
        return
      }
      if (ru.includes('graphql') || ru.includes('/api/v1/')) {
        try {
          const ct = res.headers()['content-type'] || ''
          if (ct.includes('json')) {
            const text = await res.text()
            if (text.includes('image_versions2') || text.includes('video_versions') || text.includes('display_url')) {
              parseInstagramJsonObjectsForMedia(text, slidesMap)
            }
          }
        } catch (_) {}
      }
    })

    await page.setUserAgent(type === 'story' || type === 'highlight' ? UA_MOBILE : UA_DESKTOP)
    await page.setViewport(
      type === 'story' || type === 'highlight'
        ? { width: 414, height: 896, isMobile: true }
        : { width: 1280, height: 900 }
    )

    // For reels & posts, visit the direct canonical URL so the full player / carousel GraphQL fires!
    const sc = extractShortcode(url)
    const target =
      type === 'reel' && sc
        ? `https://www.instagram.com/reel/${sc}/`
        : type === 'post' && sc
        ? `https://www.instagram.com/p/${sc}/`
        : url
    console.log(`[insta] [puppeteer-intercept] navigating to: ${target}`)
    await page.goto(target, { waitUntil: 'networkidle2', timeout: PAGE_TIMEOUT }).catch(() => {})
    await new Promise(r => setTimeout(r, STORY_WAIT))

    // Detect login wall on unauthenticated story / highlight pages (including inline login prompts
    // that don't redirect the URL to /accounts/login/, so we never return random UI images as a story!)
    if (type === 'story' || type === 'highlight') {
      const hasLoginWall =
        /\/accounts\/login/i.test(page.url()) ||
        (await page
          .evaluate(() => {
            const hasPwd = Boolean(document.querySelector('input[type="password"], input[name="password"]'))
            const bodyTxt = (document.body?.innerText || '').slice(0, 1200)
            const loginCopy = /log in to see|log into instagram|sign up for instagram|continue as/i.test(bodyTxt)
            return hasPwd || loginCopy
          })
          .catch(() => false))
      if (hasLoginWall) {
        console.warn('[insta] story/highlight hit Instagram login wall:', page.url())
        return { success: false, requiresLogin: true, items: [] }
      }
    }

    // For direct post pages, also dismiss any "Close" login modal and walk the carousel slides!
    if (type === 'post') {
      await page
        .evaluate(() => {
          const closeBtn = [...document.querySelectorAll('button, [role="button"]')].find(b =>
            /^(close|not now)$/i.test((b.getAttribute('aria-label') || b.textContent || '').trim())
          )
          if (closeBtn) closeBtn.click()
        })
        .catch(() => {})
      await new Promise(r => setTimeout(r, 600))
      const walkedPost = await walkSidecarDom(page, 30)
      if (walkedPost.items.length > 0 && slidesMap.size < walkedPost.items.length) {
        const vidCount = walkedPost.items.filter(i => i.type === 'video').length
        const imgCount = walkedPost.items.filter(i => i.type === 'image').length
        return {
          success: true,
          platform: 'instagram',
          contentType: 'post',
          type: vidCount > 0 && imgCount > 0 ? 'mixed' : vidCount > 0 ? 'video' : imgCount > 1 ? 'carousel' : 'image',
          shortcode: sc,
          permalink: target,
          totalItems: walkedPost.items.length,
          totalVideos: vidCount,
          totalImages: imgCount,
          items: walkedPost.items,
          ...(vidCount > 0 ? { allVideos: walkedPost.items.filter(i => i.type === 'video' && i.url).map(i => i.url) } : {}),
          source: 'puppeteer-direct-post',
        }
      }
    }

    // Read <video> src/currentSrc directly from DOM as well
    if (type === 'reel' || type === 'post' || type === 'story' || type === 'highlight') {
      const domVids = await page
        .evaluate(() => {
          const out = []
          for (const v of document.querySelectorAll('video')) {
            if (v.src && v.src.startsWith('http')) out.push(v.src)
            if (v.currentSrc && v.currentSrc.startsWith('http')) out.push(v.currentSrc)
            for (const s of v.querySelectorAll('source')) {
              if (s.src && s.src.startsWith('http')) out.push(s.src)
            }
          }
          return out
        })
        .catch(() => [])
      for (const dv of domVids) {
        const fixed = fixUrl(dv)
        if (fixed && !/[?&]bytestart=/i.test(fixed)) videoSet.add(fixed)
      }
    }

    // For stories / highlights try clicking "View story" and stepping through slides
    if (type === 'story' || type === 'highlight') {
      await page
        .evaluate(() => {
          const btns = [...document.querySelectorAll('button, [role="button"]')]
          const viewBtn = btns.find(b => /view story|tap to view|continue/i.test(b.textContent || ''))
          if (viewBtn) viewBtn.click()
        })
        .catch(() => {})
      await new Promise(r => setTimeout(r, 1500))

      for (let i = 0; i < MAX_SLIDES; i++) {
        const progressed = await page
          .evaluate(() => {
            const nextBtn =
              document.querySelector('button[aria-label="Next"]') ||
              document.querySelector('[aria-label="Next"]')
            if (nextBtn) {
              nextBtn.click()
              return true
            }
            return false
          })
          .catch(() => false)
        if (!progressed) break
        await new Promise(r => setTimeout(r, 900))
      }
    }

    // Parse inline scripts as well
    const html = await page.content()
    const profilePicMatch = html.match(/"profile_pic_url_hd"\s*:\s*"(https?:[^"]+)"/) ||
      html.match(/"profile_pic_url"\s*:\s*"(https?:[^"]+)"/)

    if (type === 'profile') {
      const pic = fixUrl(profilePicMatch?.[1]) || [...imageSet][0] || null
      if (!pic) return null
      const fullSize = pic.replace(/\/s\d+x\d+\//, '/').replace(/\/p\d+x\d+\//, '/')
      const sizes = []
      if (fullSize !== pic) sizes.push({ width: null, height: null, label: 'Full Size', url: fullSize })
      sizes.push({ width: null, height: null, label: 'Standard', url: pic })
      return {
        success: true,
        platform: 'instagram',
        contentType: 'profile',
        type: 'image',
        permalink: url,
        totalItems: 1,
        totalVideos: 0,
        totalImages: 1,
        items: [{ type: 'image', label: 'Profile Photo', url: fullSize, thumb: pic, available_resolutions: sizes }],
      }
    }

    // Prefer structured GraphQL slides (they have exact resolutions per slide!)
    if (slidesMap.size > 0) {
      let vidCount = 0
      let imgCount = 0
      const items = [...slidesMap.values()].map(s => {
        if (s.isVideo && s.videoUrls.length > 0) {
          vidCount++
          return {
            type: 'video',
            label: `${type === 'highlight' ? 'Highlight' : type === 'story' ? 'Story' : 'Video'} ${vidCount + imgCount}`,
            url: s.videoUrls[0].url,
            thumb: s.imageRes[0]?.url || null,
            available_resolutions: s.imageRes,
            video_formats: s.videoUrls,
            dimensions: s.videoUrls[0].width && s.videoUrls[0].height
              ? { width: s.videoUrls[0].width, height: s.videoUrls[0].height }
              : null,
          }
        }
        imgCount++
        return {
          type: 'image',
          label: `${type === 'highlight' ? 'Highlight' : type === 'story' ? 'Story' : 'Photo'} ${vidCount + imgCount}`,
          url: s.imageRes[0]?.url || '',
          thumb: s.imageRes[0]?.url || '',
          available_resolutions: s.imageRes,
          dimensions: s.imageRes[0]?.width && s.imageRes[0]?.height
            ? { width: s.imageRes[0].width, height: s.imageRes[0].height }
            : null,
        }
      }).filter(it => Boolean(it.url))

      if (items.length > 0) {
        return {
          success: true,
          platform: 'instagram',
          contentType: type,
          type: vidCount > 0 && imgCount > 0 ? 'mixed' : vidCount > 0 ? 'video' : items.length > 1 ? 'carousel' : 'image',
          permalink: url,
          totalItems: items.length,
          totalVideos: vidCount,
          totalImages: imgCount,
          items,
          allVideos: items.filter(i => i.type === 'video').map(i => i.url),
        }
      }
    }

    // Also pull video_url / playable_url / display_url regex from raw DOM
    const htmlVid = extractVideoUrlFromHtml(html)
    if (htmlVid) videoSet.add(htmlVid)
    for (const m of html.matchAll(/"video_url"\s*:\s*"(https?:[^"]+)"/g)) {
      const u = fixUrl(m[1])
      if (u && !/[?&]bytestart=/i.test(u)) videoSet.add(u)
    }
    for (const m of html.matchAll(/"display_url"\s*:\s*"(https?:[^"]+)"/g)) {
      const u = fixUrl(m[1])
      if (u) imageSet.add(u)
    }

    // Never return unverified background fbcdn images as fake story/highlight slides when GraphQL captured nothing
    if (type === 'story' || type === 'highlight') {
      if (videoSet.size === 0) {
        const hasCookies = Boolean(getCookiesFile('instagram'))
        return { success: false, requiresLogin: !hasCookies, items: [] }
      }
    }

    const videos = [...videoSet]
    const images = [...imageSet].filter(u => !/profile_pic|avatar|s150x150|s240x240/i.test(u))
    if (videos.length === 0 && images.length === 0) return null

    const items = []
    videos.forEach((v, idx) => {
      items.push({
        type: 'video',
        label: videos.length > 1 ? `Video ${idx + 1}` : type === 'reel' ? 'Reel Video' : 'Video',
        url: v,
        thumb: images[0] || null,
        available_resolutions: [],
      })
    })
    if (videos.length === 0 || type === 'post' || type === 'story' || type === 'highlight') {
      images.slice(0, 20).forEach((img, idx) => {
        items.push({
          type: 'image',
          label: images.length > 1 ? `Photo ${idx + 1}` : 'Photo',
          url: img,
          thumb: img,
          available_resolutions: [{ width: null, height: null, label: 'Original', url: img }],
        })
      })
    }

    return {
      success: true,
      platform: 'instagram',
      contentType: type,
      type: videos.length > 0 && items.some(i => i.type === 'image')
        ? 'mixed'
        : videos.length > 0
        ? 'video'
        : items.length > 1
        ? 'carousel'
        : 'image',
      permalink: url,
      totalItems: items.length,
      totalVideos: videos.length,
      totalImages: items.filter(i => i.type === 'image').length,
      items,
      ...(videos.length > 0 ? { allVideos: videos } : {}),
    }
  } finally {
    await page.close()
  }
}

// ── Unified extractor ────────────────────────────────────────────────────────
async function extractInstagram(url) {
  const trimmed = url.trim()
  const type = detectType(trimmed)
  console.log(`[insta] ── type=${type}  ${trimmed.slice(0, 90)}`)

  let result = null
  let metaFallback = null

  if (type === 'reel') {
    // For Reels: NEVER stop on an image-only cover thumbnail — keep trying until we get a real video URL!
    // 1. Fast axios embed/captioned/ contextJSON + HTML video scan
    const embedRes = await extractEmbedViaAxios(trimmed, 'reel')
    if (hasPlayableVideo(embedRes)) {
      result = embedRes
    } else if (embedRes) {
      metaFallback = embedRes
      console.log('[insta] embed returned reel cover without video_url — continuing to yt-dlp/Puppeteer...')
    }

    // 2. yt-dlp (fast & reliable progressive MP4 for Reels)
    if (!hasPlayableVideo(result)) {
      try {
        const ytdlpRes = await extractViaYtDlp(trimmed, 'reel')
        if (hasPlayableVideo(ytdlpRes)) result = mergeVideoAndMeta(ytdlpRes, metaFallback)
      } catch (e) {
        console.warn('[insta] reel yt-dlp failed:', e.message.slice(0, 140))
      }
    }

    // 3. Puppeteer embed/captioned/ contextJSON + HTML scan
    if (!hasPlayableVideo(result)) {
      try {
        const pEmbed = await extractEmbedViaPuppeteer(trimmed, 'reel')
        if (hasPlayableVideo(pEmbed)) result = mergeVideoAndMeta(pEmbed, metaFallback)
        else if (pEmbed && !metaFallback) metaFallback = pEmbed
      } catch (e) {
        console.warn('[insta] reel puppeteer embed failed:', e.message)
      }
    }

    // 4. Puppeteer direct reel page + CDN/GraphQL/<video> interception
    if (!hasPlayableVideo(result)) {
      try {
        const pInt = await extractViaPuppeteerIntercept(trimmed, 'reel')
        if (hasPlayableVideo(pInt)) result = mergeVideoAndMeta(pInt, metaFallback)
      } catch (e) {
        console.warn('[insta] reel puppeteer intercept failed:', e.message)
      }
    }

    return { result: hasPlayableVideo(result) ? result : null, type, metaFallback }
  }

  if (type === 'post') {
    // Use Puppeteer FIRST on /p/<code>/embed/captioned/ so PolarisEmbedSidecarEntrypoint hydrates
    let best = null

    const consider = candidate => {
      if (!candidate) return
      if (candidate.missingVideo && !metaFallback) metaFallback = candidate
      if (!candidate.items?.length) return
      if (!best) {
        best = candidate
        return
      }
      const candCount = candidate.items.length
      const bestCount = best.items.length
      if (candCount > bestCount) {
        best = metaFallback && !candidate.caption ? mergeVideoAndMeta(candidate, metaFallback) : candidate
      } else if (candCount === bestCount && best.missingVideo && !candidate.missingVideo) {
        best = candidate
      }
    }

    // 1. Puppeteer on /p/<shortcode>/embed/captioned/ (contextJSON + EmbedSidecar DOM walk)
    try {
      const pEmbed = await extractEmbedViaPuppeteer(trimmed, 'post')
      consider(pEmbed)
    } catch (e) {
      console.warn('[insta] post puppeteer embed failed:', e.message)
    }

    // 2. If incomplete carousel (only 1 slide on GraphSidecar) or missing video, try yt-dlp
    if (!best || best.incompleteCarousel || best.missingVideo) {
      try {
        const ytdlpRes = await extractViaYtDlp(trimmed, 'post')
        consider(ytdlpRes)
      } catch (e) {
        console.warn('[insta] post yt-dlp failed:', e.message.slice(0, 120))
      }
    }

    // 3. If still incomplete or failed, try Puppeteer direct post page + CDN/GraphQL interception
    if (!best || best.incompleteCarousel || best.missingVideo) {
      try {
        const pInt = await extractViaPuppeteerIntercept(trimmed, 'post')
        consider(pInt)
      } catch (e) {
        console.warn('[insta] post puppeteer intercept failed:', e.message)
      }
    }

    // 4. Final lightweight axios embed fallback
    if (!best) {
      const axEmbed = await extractEmbedViaAxios(trimmed, 'post')
      consider(axEmbed)
    }

    if (best) {
      delete best.incompleteCarousel
      result = metaFallback && !best.caption ? { ...best, caption: metaFallback.caption, owner: metaFallback.owner } : best
    }

    return { result, type, metaFallback }
  }

  if (type === 'story' || type === 'highlight') {
    const norm = normalizeStoryOrHighlightUrl(trimmed)
    console.log(`[insta] normalized ${type} url -> ${norm.url} (mediaId=${norm.storyMediaId || 'none'})`)
    const candidates = [norm.url]
    if (trimmed !== norm.url) candidates.push(trimmed)

    // 1. yt-dlp (works cleanly with instagram_cookies.txt for multi-slide stories/highlights)
    for (const targetUrl of candidates) {
      try {
        result = await extractViaYtDlp(targetUrl, type)
        if (result?.items?.length) break
      } catch (e) {
        console.warn('[insta] story/highlight yt-dlp failed:', e.message.slice(0, 140))
      }
    }

    // 2. Puppeteer interception (with optional cookies.txt)
    if (!result?.items?.length) {
      try {
        result = await extractViaPuppeteerIntercept(norm.url, type)
      } catch (e) {
        console.warn('[insta] story/highlight puppeteer failed:', e.message)
      }
    }

    if (result?.requiresLogin) {
      return { result: null, type, metaFallback, requiresLogin: true }
    }
    return { result, type, metaFallback }
  }

  // Profile
  try {
    result = await extractViaPuppeteerIntercept(trimmed, 'profile')
  } catch (e) {
    console.warn('[insta] profile puppeteer failed:', e.message)
  }

  return { result, type, metaFallback }
}

async function extract(req, res) {
  const { url } = req.body || {}
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ success: false, error: 'url is required' })
  }

  try {
    const { result, type } = await extractInstagram(url)
    if (!result || !result.items || result.items.length === 0) {
      const hasCookies = Boolean(getCookiesFile('instagram'))
      const message =
        type === 'reel'
          ? hasCookies
            ? 'Could not extract the video stream for this Reel (only the cover thumbnail was visible). The Reel may be private, deleted, or your instagram_cookies.txt may have expired.'
            : 'Instagram hid the video URL for this Reel on unauthenticated requests (only the cover thumbnail was available). Export cookies from instagram.com using "Get cookies.txt LOCALLY", save as memelab-server/instagram_cookies.txt (or set INSTAGRAM_COOKIES_FILE in .env), and retry.'
          : type === 'story' || type === 'highlight'
          ? hasCookies
            ? 'Could not extract this Instagram story/highlight. It may be expired, private, or the cookies may be out of date.'
            : 'Instagram Stories & Highlights usually require login cookies. Export cookies from instagram.com using "Get cookies.txt LOCALLY", save as memelab-server/instagram_cookies.txt (or set INSTAGRAM_COOKIES_FILE in .env), and try again.'
          : 'Could not extract media. The post may be private, deleted, or Instagram blocked the request.'
      return res.status(422).json({ success: false, platform: 'instagram', contentType: type, error: message })
    }

    console.log(`[insta] ✓ ${result.items.length} item(s) type=${result.type}`)
    return res.json(result)
  } catch (err) {
    console.error('[insta] error:', err.message)
    return res.status(500).json({ success: false, error: 'Extraction failed: ' + err.message })
  }
}

module.exports = {
  extract,
  extractInstagram,
  detectType,
  normalizeStoryOrHighlightUrl,
  extractAllContextJSONs,
  parseContextJSON,
  extractVideoUrlFromHtml,
  hasPlayableVideo,
}
