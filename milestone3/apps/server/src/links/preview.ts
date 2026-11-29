import type { DatabaseSync } from 'node:sqlite'
import { clean, extractPage, limits, type PagePlace } from './html.js'
import { LinkFetchError, type LinkFetcher } from './fetch.js'

export type LinkPreview = {
  title?: string
  description?: string
  siteName?: string
  author?: string
  // schema.org places the page declares (name, address, coordinates).
  places: PagePlace[]
}

// What Discord's own link preview said about a link, kept next to the link in `memory_sources.media`.
export type EmbedText = { title?: string; description?: string; siteName?: string }
export type LinkMedia = { kind: 'link'; url: string } & EmbedText

export const previewTtlMs = 3 * 24 * 3_600_000
export const failedTtlMs = 15 * 60_000
export const maxPreviews = 3
// All previews of one message are fetched together and must be done by then; whatever is late is left out.
export const previewBudgetMs = 10_000

const youtube = /(^|\.)(youtube\.com|youtu\.be)$/
const tiktok = /(^|\.)tiktok\.com$/

// What a login wall, a bot check or an error page calls itself. A page with only this title says nothing about a place.
const boilerplateTitle = /^(instagram|facebook|threads|x|twitter|youtube|tiktok(?: - make your day)?|(?:log|sign) ?in\b.*|just a moment\.*|access denied|attention required.*|403 forbidden|(?:error )?404\b.*|page not found|not found)$/i

const hasContent = (preview: LinkPreview) => Boolean(preview.title || preview.description || preview.places.length)

// The two services whose oEmbed answer is open and fixed-address. Instagram's needs an app token, so it is read as a page.
function oembedUrl(url: URL, link: string): string | null {
  const host = url.hostname.toLowerCase()
  if (youtube.test(host)) return `https://www.youtube.com/oembed?url=${encodeURIComponent(link)}&format=json`
  if (tiktok.test(host)) return `https://www.tiktok.com/oembed?url=${encodeURIComponent(link)}`
  return null
}

async function oembed(endpoint: string, fetcher: LinkFetcher, signal?: AbortSignal): Promise<LinkPreview | null> {
  const page = await fetcher(endpoint, { accept: 'json', maxRedirects: 1, maxBytes: 64 * 1024, signal })
  const body = JSON.parse(page.text) as Record<string, unknown>
  const title = clean(typeof body.title === 'string' ? body.title : undefined, limits.description)
  const author = clean(typeof body.author_name === 'string' ? body.author_name : undefined, 80)
  const siteName = clean(typeof body.provider_name === 'string' ? body.provider_name : undefined, limits.siteName)
  return title || author ? { ...(title ? { title } : {}), ...(author ? { author } : {}), ...(siteName ? { siteName } : {}), places: [] } : null
}

/** What a linked page says about itself. Null when it could not be read or said nothing. Never throws for a page that is merely unreachable. */
export async function fetchPreview(link: string, fetcher: LinkFetcher, signal?: AbortSignal): Promise<LinkPreview | null> {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  const endpoint = oembedUrl(url, link)
  if (endpoint) {
    try {
      const found = await oembed(endpoint, fetcher, signal)
      if (found) return found
    } catch {
      // The page itself is the fallback.
    }
  }
  try {
    const page = await fetcher(link, { accept: 'html', signal })
    const info = extractPage(page.text)
    const title = info.title && !boilerplateTitle.test(info.title.trim()) ? info.title : undefined
    const preview: LinkPreview = {
      ...(title ? { title } : {}), ...(info.description ? { description: info.description } : {}),
      ...(info.siteName ? { siteName: info.siteName } : {}), places: info.places,
    }
    return hasContent(preview) ? preview : null
  } catch (error) {
    if (error instanceof LinkFetchError || error instanceof SyntaxError) return null
    throw error
  }
}

const cacheKey = (link: string) => {
  const url = new URL(link)
  url.hash = ''
  return url.href
}

/**
 * Fetches previews for some links at once, at most `maxPreviews` of them and within `previewBudgetMs`, reading from and writing to the
 * `link_previews` table. A link that cannot be read is simply missing from the answer.
 */
export function createPreviewReader({ db, fetcher, now = Date.now }: { db: DatabaseSync; fetcher: LinkFetcher; now?: () => number }) {
  const read = db.prepare('SELECT fetched_at, ok, payload FROM link_previews WHERE url = ?')
  const write = db.prepare('INSERT OR REPLACE INTO link_previews (url, fetched_at, ok, payload) VALUES (?, ?, ?, ?)')
  const prune = db.prepare('DELETE FROM link_previews WHERE fetched_at < ?')

  return async function previews(links: string[], signal?: AbortSignal): Promise<Map<string, LinkPreview>> {
    const found = new Map<string, LinkPreview>()
    const budget = AbortSignal.any([AbortSignal.timeout(previewBudgetMs), ...(signal ? [signal] : [])])
    await Promise.all(links.slice(0, maxPreviews).map(async link => {
      let key: string
      try {
        key = cacheKey(link)
      } catch {
        return
      }
      const cached = read.get(key)
      if (cached) {
        const age = now() - Number(cached.fetched_at)
        if (age < (cached.ok ? previewTtlMs : failedTtlMs)) {
          if (cached.ok && cached.payload) found.set(link, JSON.parse(String(cached.payload)) as LinkPreview)
          return
        }
      }
      let preview: LinkPreview | null = null
      try {
        preview = await fetchPreview(key, fetcher, budget)
      } catch {
        return
      }
      // A fetch cut short by the caller's own cancellation says nothing about the page, so it is not remembered.
      if (signal?.aborted) return
      write.run(key, now(), preview ? 1 : 0, preview ? JSON.stringify(preview) : null)
      prune.run(now() - previewTtlMs)
      if (preview) found.set(link, preview)
    }))
    return found
  }
}

/** The text of one preview as the model will read it. Discord's own text wins over the fetched page's where both exist. */
export function mergePreview(embed: EmbedText | undefined, fetched: LinkPreview | undefined): LinkPreview | null {
  const title = embed?.title ?? fetched?.title
  const description = embed?.description ?? fetched?.description
  const siteName = embed?.siteName ?? fetched?.siteName
  const preview: LinkPreview = {
    ...(title ? { title } : {}), ...(description ? { description } : {}), ...(siteName ? { siteName } : {}),
    ...(fetched?.author ? { author: fetched.author } : {}), places: fetched?.places ?? [],
  }
  return hasContent(preview) ? preview : null
}

export function previewLines(url: string, preview: LinkPreview): string[] {
  return [
    `- ${url}`,
    ...(preview.siteName ? [`  Site: ${preview.siteName}`] : []),
    ...(preview.author ? [`  Author: ${preview.author}`] : []),
    ...(preview.title ? [`  Title: ${preview.title}`] : []),
    ...(preview.description ? [`  Description: ${preview.description}`] : []),
    ...preview.places.map(place => `  Place on the page: ${place.name}${place.address ? ', ' + place.address : ''}`),
  ]
}
