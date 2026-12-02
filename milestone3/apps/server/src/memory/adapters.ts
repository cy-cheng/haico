import type { MemoryPort, ModelPort, TranscriptionPort } from '@waymark/contracts'
import { createOpenRouterModel } from '../model/openrouter.js'
import { transientRetry } from '../model/provider.js'
import { createWhisperTranscription, OPENROUTER_TRANSCRIPTIONS_URL } from '../model/whisper.js'
import type { ObserveProvider, ProviderFetch } from '../model/provider.js'
import { createGooglePlaces, type GooglePlaces } from '../places/index.js'
import { createLinkFetcher, type LinkFetcher } from '../links/fetch.js'

// `getPlace` and `searchNear` are what reading a Google Maps link needs. A places adapter without them still imports messages; its
// Maps links are then looked up by name alone.
type PlacesPort = Pick<MemoryPort, 'searchPlaces' | 'facts'> & Partial<Pick<GooglePlaces, 'getPlace' | 'searchNear' | 'photoUrl'>>

/**
 * The outside services the memory module calls. Each is a factory taking the job's `observe` callback, so the adapter built
 * for one job records its attempts under that trip and job (see `recordProviderAttempts`). Tests pass replay fetches.
 */
export type MemoryAdapters = {
  model?: (observe: ObserveProvider) => ModelPort
  places?: (observe: ObserveProvider) => PlacesPort
  transcription?: (observe: ObserveProvider) => TranscriptionPort
  // Downloads the bytes of an audio attachment. Without it, audio is not transcribed.
  media?: (url: string, signal: AbortSignal) => Promise<Uint8Array>
  // Reads the pages that messages link to (Google Maps short links, link previews). Without it links are read from Discord's own
  // preview and the message text only. Tests pass a fake that never touches the network.
  links?: LinkFetcher
}

type Env = Record<string, string | undefined>

const maxAudioBytes = 25 * 1024 * 1024

function withHeader(fetcher: typeof fetch, name: string, value: string): ProviderFetch {
  return (url, init) => {
    const headers = new Headers(init.headers)
    headers.set(name, value)
    return fetcher(url, { ...init, headers })
  }
}

// Discord's own attachment hosts are the only place a message's media may come from. A name check on the host alone would let a
// link in a message point the server at anything on the internet, so the allow-list is exact and refuses ports and credentials.
const mediaOrigins = new Set(['https://cdn.discordapp.com', 'https://media.discordapp.net'])
const mediaTimeoutMs = 30_000

export function isDiscordMediaUrl(url: string): boolean {
  try {
    const target = new URL(url)
    return !target.username && !target.password && mediaOrigins.has(target.origin)
  } catch {
    return false
  }
}

export function downloadMedia(fetcher: typeof fetch): NonNullable<MemoryAdapters['media']> {
  return async (url, signal) => {
    if (!isDiscordMediaUrl(url)) throw new Error('Only media hosted by Discord can be downloaded.')
    const response = await fetcher(new URL(url), { signal: AbortSignal.any([signal, AbortSignal.timeout(mediaTimeoutMs)]), redirect: 'error' })
    if (!response.ok) throw new Error('The media could not be downloaded.')
    const length = Number(response.headers.get('content-length') ?? 0)
    if (length > maxAudioBytes) throw new Error('The media is too large.')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length > maxAudioBytes) throw new Error('The media is too large.')
    return bytes
  }
}

/**
 * Builds the real adapters from the environment, but only the ones whose variables are all present:
 * chat needs OPENROUTER_API_KEY and WAYMARK_MODEL_EXTRACTION, Places needs GOOGLE_PLACES_API_KEY (or the shared GOOGLE_MAPS_API_KEY), and transcription needs
 * WAYMARK_TRANSCRIPTION_MODEL plus a key (WAYMARK_TRANSCRIPTION_KEY, else OPENROUTER_API_KEY when the URL is OpenRouter's).
 * Returns an empty object when nothing is configured. Keys stay in these closures and never reach a response.
 */
export function adaptersFromEnv(env: Env, fetcher: typeof fetch = fetch): MemoryAdapters {
  const value = (name: string) => env[name]?.trim() || undefined
  const adapters: MemoryAdapters = {}
  const openrouterKey = value('OPENROUTER_API_KEY')
  const extraction = value('WAYMARK_MODEL_EXTRACTION')
  if (openrouterKey && extraction) {
    const chatFetch = withHeader(fetcher, 'authorization', 'Bearer ' + openrouterKey)
    // Only extract, ground and summarize run here. The planner builds its own adapter with the planning model.
    const models = { extraction, planning: value('WAYMARK_MODEL_PLANNING') ?? extraction }
    adapters.model = observe => createOpenRouterModel({ fetch: chatFetch, models, observe, retry: transientRetry })
  }
  const placesKey = value('GOOGLE_PLACES_API_KEY') ?? value('GOOGLE_MAPS_API_KEY')
  if (placesKey) {
    const placesFetch = withHeader(fetcher, 'x-goog-api-key', placesKey)
    adapters.places = observe => createGooglePlaces({ fetch: placesFetch, observe, retry: transientRetry })
  }
  // Linked pages are fetched by the server itself (see links/fetch.ts). WAYMARK_LINK_FETCH=off turns that off.
  if ((adapters.model || adapters.places) && value('WAYMARK_LINK_FETCH')?.toLowerCase() !== 'off') adapters.links = createLinkFetcher()
  const transcriptionModel = value('WAYMARK_TRANSCRIPTION_MODEL')
  const transcriptionUrl = value('WAYMARK_TRANSCRIPTION_URL') ?? OPENROUTER_TRANSCRIPTIONS_URL
  const transcriptionKey = value('WAYMARK_TRANSCRIPTION_KEY') ?? (transcriptionUrl === OPENROUTER_TRANSCRIPTIONS_URL ? openrouterKey : undefined)
  if (transcriptionModel && transcriptionKey) {
    const audioFetch = withHeader(fetcher, 'authorization', 'Bearer ' + transcriptionKey)
    adapters.transcription = observe => createWhisperTranscription({ fetch: audioFetch, model: transcriptionModel, url: transcriptionUrl, observe })
    adapters.media = downloadMedia(fetcher)
  }
  return adapters
}
