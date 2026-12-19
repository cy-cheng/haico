import type { DatabaseSync } from 'node:sqlite'
import type { RoutesPort } from '@waymark/contracts'
import { createOpenRouterModel } from '../model/openrouter.js'
import { transientRetry } from '../model/provider.js'
import type { ObserveProvider, ProviderFetch } from '../model/provider.js'
import type { MemoryAdapters } from '../memory/adapters.js'
import { recordProviderAttempts } from '../usage/index.js'
import type { PlannerDeps } from './handlers.js'
import { studyFixturesFromEnv } from './study-fixtures.js'

type Env = Record<string, string | undefined>

function bearer(fetcher: typeof fetch, key: string): ProviderFetch {
  return (url, init) => {
    const headers = new Headers(init.headers)
    headers.set('authorization', 'Bearer ' + key)
    return fetcher(url, { ...init, headers })
  }
}

/**
 * The planner's real services, or null when OPENROUTER_API_KEY and WAYMARK_MODEL_PLANNING are not both set. The model ID
 * comes only from the environment. Opening hours come from the memory module's Places adapter, and travel estimates from
 * Routes, when their Google keys are set (GOOGLE_PLACES_API_KEY / GOOGLE_ROUTES_API_KEY, or the shared GOOGLE_MAPS_API_KEY). Each job builds its own adapters so their usage is recorded against it.
 */
export function plannerFromEnv({ db, env, places, routes, fetcher = fetch }: {
  db: DatabaseSync
  env: Env
  places?: MemoryAdapters['places']
  routes?: (observe: ObserveProvider) => RoutesPort
  fetcher?: typeof fetch
}): PlannerDeps | null {
  const key = env.OPENROUTER_API_KEY?.trim()
  const planning = env.WAYMARK_MODEL_PLANNING?.trim()
  if (!key || !planning) {
    if (env.WAYMARK_STUDY_FIXTURES?.trim()) console.log('WAYMARK_STUDY_FIXTURES is set but the planner is off (OPENROUTER_API_KEY and WAYMARK_MODEL_PLANNING are needed), so it has no effect.')
    return null
  }
  const chatFetch = bearer(fetcher, key)
  const extraction = env.WAYMARK_MODEL_EXTRACTION?.trim() || planning
  const record = () => recordProviderAttempts(db)
  return {
    db,
    studyFixtures: studyFixturesFromEnv(env) ?? undefined,
    services: job => {
      const observe = record()(job.tripId, job.jobId)
      const hours = places?.(observe)
      return {
        // A planned day can run long, so the answer gets more room than the 4096 default.
        model: createOpenRouterModel({ fetch: chatFetch, models: { extraction, planning }, maxTokens: 6000, observe, retry: transientRetry }),
        facts: hours ? (placeId, date, zone) => hours.facts(placeId, date, zone) : undefined,
        routes: routes?.(observe),
        // Places a member asks the planner to put on the shortlist are looked up on Google Maps.
        search: hours ? query => hours.searchPlaces(job.tripId, query) : undefined,
      }
    },
  }
}
