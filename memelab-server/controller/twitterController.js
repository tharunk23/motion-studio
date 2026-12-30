'use strict'

/**
 * twitterController.js — Localhost Twitter / X Media Extractor
 * ─────────────────────────────────────────────────────────────────
 * Handles: Videos, GIFs, Photos (with all sizes!), and mixed tweets.
 *
 * Strategy order:
 *   1. api.fxtwitter.com (fastest — full metadata, all video variants & photo sizes)
 *   2. api.vxtwitter.com (fast backup API)
 *   3. Puppeteer intercepting video.twimg.com / pbs.twimg.com / GraphQL
 *   4. Nitter fallback
 */

const axios = require('axios')
const cheerio = require('cheerio')
const { getBrowser } = require('./browser')
const { UA_DESKTOP, fixUrl } = require('./tools')

const PAGE_TIMEOUT = 20000
const MEDIA_WAIT = 6000

const CDN_VIDEO = /video\.twimg\.com.*\.(mp4|m3u8)/i
const CDN_IMAGE = /pbs\.twimg\.com\/media\/[^?]+/i
const SKIP = /analytics|beacon|pixel|ads|syndication/i

function detectTweetType(url) {
  if (/twitter\.com|x\.com/i.test(url)) {
    if (/\/status\//i.test(url)) return 'tweet'
    if (/\/i\/spaces\//i.test(url)) return 'spaces'
    return 'profile'
  }
  return 'unknown'
}

function buildTwitterPhotoResolutions(rawUrl) {
  const clean = fixUrl(rawUrl)
  if (!clean) return []
  try {
    const u = new URL(clean)
    if (!u.hostname.includes('pbs.twimg.com')) {
      return [{ width: null, height: null, label: 'Original', url: clean }]
    }
    if (!u.searchParams.has('format')) {
      const extMatch = u.pathname.match(/\.(jpg|jpeg|png|webp)$/i)
      u.searchParams.set('format', extMatch ? extMatch[1].replace('jpeg', 'jpg') : 'jpg')
      u.pathname = u.pathname.replace(/\.(jpg|jpeg|png|webp)$/i, '')
    }
    const sizes = [
      { key: 'orig', label: 'Original (4K)' },
      { key: 'large', label: 'Large' },
      { key: 'medium', label: 'Medium' },
      { key: 'small', label: 'Small' },
    ]
    return sizes.map(s => {
      const su = new URL(u.toString())
      su.searchParams.set('name', s.key)
      return { width: null, height: null, label: s.label, url: su.toString() }
    })
  } catch (_) {
    return [{ width: null, height: null, label: 'Original', url: clean }]
  }
}

function upgradeImageUrl(url) {
  const sizes = buildTwitterPhotoResolutions(url)
  return sizes[0]?.url || fixUrl(url)
}

// ── Strategy 1: fxtwitter API ────────────────────────────────────────────────
async function extractViaFxTwitter(url) {
  try {
    const tweetId = url.match(/\/status\/(\d+)/)?.[1]
    if (!tweetId) return null

    const { data } = await axios.get(`https://api.fxtwitter.com/status/${tweetId}`, {
      headers: { 'User-Agent': UA_DESKTOP },
      timeout: 10000,
    })

    const tweet = data?.tweet
    if (!tweet) return null

    const items = []
    let vidCount = 0
    let imgCount = 0

    // Prefer media.all to keep original tweet order for mixed posts
    const rawAll = Array.isArray(tweet.media?.all)
      ? tweet.media.all
      : [
          ...(tweet.media?.videos || []).map(v => ({ ...v, type: v.type || 'video' })),
          ...(tweet.media?.photos || []).map(p => ({ ...p, type: 'photo' })),
        ]

    for (const m of rawAll) {
      if (m.type === 'video' || m.type === 'gif') {
        vidCount++
        const formats = (m.formats || m.variants || [])
          .filter(f => f.url && (!f.container || f.container === 'mp4' || String(f.content_type || '').includes('mp4')))
          .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))
          .map(f => ({
            label: f.bitrate ? `${Math.round(f.bitrate / 1000)} kbps` : 'MP4',
            url: fixUrl(f.url),
          }))
          .filter(f => Boolean(f.url))
        const bestUrl = fixUrl(m.url) || formats[0]?.url
        if (!bestUrl) continue
        items.push({
          type: 'video',
          label: m.type === 'gif' ? `GIF ${vidCount}` : `Video ${vidCount}`,
          url: bestUrl,
          thumb: fixUrl(m.thumbnail_url) || null,
          dimensions: m.width && m.height ? { width: m.width, height: m.height } : null,
          duration: m.duration || null,
          video_formats: formats,
          available_resolutions: m.thumbnail_url ? buildTwitterPhotoResolutions(m.thumbnail_url) : [],
        })
      } else {
        imgCount++
        const resolutions = buildTwitterPhotoResolutions(m.url)
        items.push({
          type: 'image',
          label: `Photo ${imgCount}`,
          url: resolutions[0]?.url || fixUrl(m.url),
          thumb: fixUrl(m.url),
          dimensions: m.width && m.height ? { width: m.width, height: m.height } : null,
          available_resolutions: resolutions,
        })
      }
    }

    if (items.length === 0) return null

    return {
      success: true,
      platform: 'twitter',
      contentType: 'tweet',
      type: vidCount > 0 && imgCount > 0 ? 'mixed' : vidCount > 0 ? 'video' : imgCount > 1 ? 'carousel' : 'image',
      id: tweet.id || tweetId,
      caption: tweet.text || null,
      permalink: tweet.url || url,
      likes_count: tweet.likes ?? null,
      comments_count: tweet.replies ?? null,
      retweet_count: tweet.retweets ?? null,
      video_view_count: tweet.views ?? null,
      owner: tweet.author
        ? {
            username: tweet.author.screen_name || null,
            displayName: tweet.author.name || null,
            profile_pic_url: fixUrl(tweet.author.avatar_url) || '',
            is_verified: Boolean(tweet.author.verified),
          }
        : null,
      totalItems: items.length,
      totalVideos: vidCount,
      totalImages: imgCount,
      items,
      ...(vidCount > 0 ? { allVideos: items.filter(i => i.type === 'video').map(i => i.url) } : {}),
      source: 'fxtwitter',
    }
  } catch (_) {
    return null
  }
}

// ── Strategy 2: vxtwitter API ────────────────────────────────────────────────
async function extractViaVxTwitter(url) {
  try {
    const tweetId = url.match(/\/status\/(\d+)/)?.[1]
    if (!tweetId) return null

    const { data } = await axios.get(`https://api.vxtwitter.com/Twitter/status/${tweetId}`, {
      headers: { 'User-Agent': UA_DESKTOP },
      timeout: 10000,
    })
    const mediaList = Array.isArray(data?.media_extended) ? data.media_extended : []
    if (mediaList.length === 0) return null

    let vidCount = 0
    let imgCount = 0
    const items = mediaList
      .map(m => {
        if (m.type === 'video' || m.type === 'gif') {
          vidCount++
          return {
            type: 'video',
            label: m.type === 'gif' ? `GIF ${vidCount}` : `Video ${vidCount}`,
            url: fixUrl(m.url),
            thumb: fixUrl(m.thumbnail_url) || null,
            dimensions: m.size ? { width: m.size.width, height: m.size.height } : null,
          }
        }
        imgCount++
        const resolutions = buildTwitterPhotoResolutions(m.url)
        return {
          type: 'image',
          label: `Photo ${imgCount}`,
          url: resolutions[0]?.url || fixUrl(m.url),
          thumb: fixUrl(m.url),
          dimensions: m.size ? { width: m.size.width, height: m.size.height } : null,
          available_resolutions: resolutions,
        }
      })
      .filter(i => Boolean(i.url))

    if (items.length === 0) return null

    return {
      success: true,
      platform: 'twitter',
      contentType: 'tweet',
      type: vidCount > 0 && imgCount > 0 ? 'mixed' : vidCount > 0 ? 'video' : imgCount > 1 ? 'carousel' : 'image',
      id: tweetId,
      caption: data.text || null,
      permalink: data.tweetURL || url,
      likes_count: data.likes ?? null,
      comments_count: data.replies ?? null,
      retweet_count: data.retweets ?? null,
      owner: {
        username: data.user_screen_name || null,
        displayName: data.user_name || null,
        profile_pic_url: fixUrl(data.user_profile_image_url) || '',
      },
      totalItems: items.length,
      totalVideos: vidCount,
      totalImages: imgCount,
      items,
      source: 'vxtwitter',
    }
  } catch (_) {
    return null
  }
}

// ── Strategy 3: Puppeteer interception ───────────────────────────────────────
async function extractViaPuppeteer(url) {
  const browser = await getBrowser()
  const page = await browser.newPage()
  try {
    const videoUrls = new Set()
    const imageUrls = new Set()

    await page.setRequestInterception(true)
    page.on('request', req => {
      const rt = req.resourceType()
      if (['font', 'stylesheet'].includes(rt) || SKIP.test(req.url())) return req.abort()
      req.continue()
    })

    page.on('response', async response => {
      const u = fixUrl(response.url())
      const st = response.status()
      if (!u || (st !== 200 && st !== 206)) return

      if (CDN_VIDEO.test(u) && !SKIP.test(u) && !u.includes('.m3u8')) {
        videoUrls.add(u)
      } else if (CDN_IMAGE.test(u)) {
        imageUrls.add(upgradeImageUrl(u))
      } else if (u.includes('TweetDetail') || u.includes('tweet_result') || u.includes('graphql')) {
        try {
          const text = await response.text()
          for (const m of text.matchAll(/"url"\s*:\s*"(https?:\/\/video\.twimg\.com[^"]+\.mp4[^"]*)"/g)) {
            const vu = fixUrl(m[1])
            if (vu) videoUrls.add(vu)
          }
          for (const m of text.matchAll(/"(https?:\/\/pbs\.twimg\.com\/media\/[^"]+)"/g)) {
            const iu = fixUrl(m[1])
            if (iu) imageUrls.add(upgradeImageUrl(iu))
          }
        } catch (_) {}
      }
    })

    await page.setUserAgent(UA_DESKTOP)
    await page.setViewport({ width: 1280, height: 800 })
    const clean = url.replace(/twitter\.com/i, 'x.com')
    await page.goto(clean, { waitUntil: 'networkidle2', timeout: PAGE_TIMEOUT }).catch(() => {})
    await new Promise(r => setTimeout(r, MEDIA_WAIT))

    const html = await page.content()
    for (const m of html.matchAll(/https?:[^"'\s]*video\.twimg\.com[^"'\s]*\.mp4[^"'\s]*/g)) {
      const vu = fixUrl(m[0])
      if (vu) videoUrls.add(vu)
    }
    for (const m of html.matchAll(/https?:\/\/pbs\.twimg\.com\/media\/[A-Za-z0-9_-]+\?[^"'\s]*/g)) {
      const iu = fixUrl(m[0])
      if (iu) imageUrls.add(upgradeImageUrl(iu))
    }

    const videos = [...videoUrls]
    const images = [...imageUrls]
    if (!videos.length && !images.length) return null

    const items = []
    videos.slice(0, 4).forEach((v, i) => {
      items.push({ type: 'video', url: v, label: videos.length > 1 ? `Video ${i + 1}` : 'Video', thumb: images[0] || null })
    })
    images.slice(0, 4).forEach((img, i) => {
      items.push({
        type: 'image',
        url: img,
        label: `Photo ${i + 1}`,
        thumb: img,
        available_resolutions: buildTwitterPhotoResolutions(img),
      })
    })
    return {
      success: true,
      platform: 'twitter',
      contentType: 'tweet',
      type: videos.length && images.length ? 'mixed' : videos.length ? 'video' : images.length > 1 ? 'carousel' : 'image',
      permalink: url,
      totalItems: items.length,
      totalVideos: Math.min(videos.length, 4),
      totalImages: Math.min(images.length, 4),
      items,
      source: 'puppeteer',
    }
  } finally {
    await page.close()
  }
}

// ── Strategy 4: Nitter fallback ──────────────────────────────────────────────
async function extractViaNitter(url) {
  const hosts = ['nitter.poast.org', 'nitter.privacydev.net']
  for (const host of hosts) {
    try {
      const nUrl = url.replace(/(?:twitter|x)\.com/i, host)
      const { data: html } = await axios.get(nUrl, { headers: { 'User-Agent': UA_DESKTOP }, timeout: 8000 })
      const $ = cheerio.load(html)
      const items = []
      let vc = 0
      let ic = 0
      $('video source').each((_, el) => {
        const src = $(el).attr('src')
        if (!src) return
        vc++
        items.push({ type: 'video', label: `Video ${vc}`, url: src.startsWith('http') ? src : `https://${host}${src}` })
      })
      $('a.still-image img, .media-image, .gallery-row img').each((_, el) => {
        const src = $(el).attr('src')
        if (!src) return
        ic++
        const full = src.startsWith('http') ? src : `https://${host}${src}`
        items.push({ type: 'image', label: `Photo ${ic}`, url: full, thumb: full, available_resolutions: [{ width: null, height: null, label: 'Original', url: full }] })
      })
      if (items.length) {
        return {
          success: true,
          platform: 'twitter',
          contentType: 'tweet',
          type: vc && ic ? 'mixed' : vc ? 'video' : 'image',
          permalink: url,
          totalItems: items.length,
          totalVideos: vc,
          totalImages: ic,
          items,
          source: 'nitter',
        }
      }
    } catch (_) {}
  }
  return null
}

async function extractTwitter(url) {
  const trimmed = url.trim()
  const tweetType = detectTweetType(trimmed)
  if (tweetType === 'unknown') return { tweetType, result: null, invalid: true }
  console.log(`[twitter] ── type=${tweetType}  ${trimmed.slice(0, 90)}`)

  let result = await extractViaFxTwitter(trimmed)
  if (!result?.items?.length) result = await extractViaVxTwitter(trimmed)
  if (!result?.items?.length) {
    try {
      result = await extractViaPuppeteer(trimmed)
    } catch (e) {
      console.warn('[twitter] puppeteer failed:', e.message)
    }
  }
  if (!result?.items?.length) result = await extractViaNitter(trimmed)
  return { tweetType, result, invalid: false }
}

async function extract(req, res) {
  const { url } = req.body || {}
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ success: false, error: 'url is required' })
  }
  try {
    const { tweetType, result, invalid } = await extractTwitter(url)
    if (invalid) {
      return res.status(400).json({ success: false, error: 'Not a valid Twitter/X URL.' })
    }
    if (!result || !result.items?.length) {
      return res.status(422).json({
        success: false,
        platform: 'twitter',
        contentType: tweetType,
        error: 'Could not extract media. The tweet may be private, deleted, or contain no media.',
      })
    }
    console.log(`[twitter] ✓ ${result.items.length} item(s)`)
    return res.json(result)
  } catch (err) {
    console.error('[twitter] error:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
}

module.exports = { extract, extractTwitter, detectTweetType }
