import { createGoogleRoutes, withGoogleKey } from './index.js'
import type { ObserveProvider } from '../model/provider.js'
import type { RoutesPort } from '@waymark/contracts'

type Env = Record<string, string | undefined>

/**
 * A factory for the Routes adapter, or null without a key: GOOGLE_ROUTES_API_KEY, else the shared GOOGLE_MAPS_API_KEY.
 * The key stays in this closure.
 */
export function routesFromEnv(env: Env, fetcher: typeof fetch = fetch): ((observe: ObserveProvider) => RoutesPort) | null {
  const key = env.GOOGLE_ROUTES_API_KEY?.trim() || env.GOOGLE_MAPS_API_KEY?.trim()
  if (!key) return null
  const keyed = withGoogleKey(key, fetcher)
  return observe => createGoogleRoutes({ fetch: keyed, observe })
}
