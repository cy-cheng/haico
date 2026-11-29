import { serverOrigin } from './api'

// Which server this build talks to.
//   phone:   EXPO_PUBLIC_API_URL, else EXPO_PUBLIC_WAYMARK_URL.
//   browser: EXPO_PUBLIC_API_URL when set (it always wins), else the page's own origin when the page is served by a Waymark server:
//            either the build says so (EXPO_PUBLIC_WEB_SAME_ORIGIN=1, set by deploy/Dockerfile) or the origin answers like one.
//            `npm run web` (the Expo dev server, no Waymark server) answers neither, and the app opens in the offline demo.

export type ApiBaseInput = {
  web: boolean
  apiUrl?: string
  waymarkUrl?: string
  sameOrigin?: boolean
  /** window.location.origin; only meaningful on web. */
  pageOrigin?: string
  http?: typeof fetch
  /** How long to wait for the probe on a page that did not say it was served by Waymark. */
  probeMs?: number
}

const capabilityNames = ['planner', 'routes', 'placeSearch', 'imports', 'summaries', 'transcription', 'discordBot', 'discordLogin']

/** A Waymark server answers /capabilities with an object of booleans. Metro's dev server or any other site does not. */
export function looksLikeCapabilities(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const entries = value as Record<string, unknown>
  return capabilityNames.some((name) => typeof entries[name] === 'boolean')
}

export async function probeWaymark(origin: string, http: typeof fetch = fetch, timeoutMs = 3_000): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await http(`${origin}/api/v1/capabilities`, { headers: { Accept: 'application/json' }, signal: controller.signal })
    if (!response.ok || !/json/i.test(response.headers.get('content-type') ?? '')) return false
    return looksLikeCapabilities(await response.json())
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** The server address to use, or '' when there is none (the app then offers only the offline demo). */
export async function resolveApiBase(input: ApiBaseInput): Promise<string> {
  const apiUrl = input.apiUrl?.trim() ?? ''
  const waymarkUrl = input.waymarkUrl?.trim() ?? ''
  if (!input.web) return apiUrl || waymarkUrl
  if (apiUrl) return apiUrl
  let origin: string
  try {
    origin = serverOrigin(input.pageOrigin ?? '')
  } catch {
    // A page on plain http over a public host, or no window: the server would refuse it as an API address too.
    return ''
  }
  if (input.sameOrigin) return origin
  return await probeWaymark(origin, input.http, input.probeMs) ? origin : ''
}
