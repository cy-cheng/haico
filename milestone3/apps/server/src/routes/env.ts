import type { DatabaseSync } from 'node:sqlite'
import { createGoogleRoutes, withGoogleKey } from './index.js'
import { createWebTravelEstimator, describePlaceFromDb, withWebTransit } from './web-estimate.js'
import type { ObserveProvider } from '../model/provider.js'
import type { ModelPort, RoutesPort } from '@waymark/contracts'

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

/**
 * Adds the web look-up (see web-estimate.ts) to a Routes factory, for places where Google returns no transit. The model is the memory
 * adapters' model factory, built with the same `observe`, so the lookup's usage and cost land on the same trip and job as the Routes calls.
 * Returns `routes` unchanged without a model, or with WAYMARK_ROUTES_WEB=off.
 */
export function withWebFallback({ db, env, routes, model }: {
  db: DatabaseSync
  env: Env
  routes: ((observe: ObserveProvider) => RoutesPort) | null
  model?: (observe: ObserveProvider) => ModelPort
}): ((observe: ObserveProvider) => RoutesPort) | null {
  if (!routes || !model || env.WAYMARK_ROUTES_WEB?.trim().toLowerCase() === 'off') return routes
  const describe = describePlaceFromDb(db)
  return observe => withWebTransit(routes(observe), createWebTravelEstimator({ db, model: model(observe) }), describe)
}
