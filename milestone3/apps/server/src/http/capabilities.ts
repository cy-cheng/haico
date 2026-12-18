import type { ServerConfig } from '../config.js'
import type { JobQueue } from '../jobs/queue.js'
import type { MemoryService } from '../memory/index.js'
import type { RouteService } from '../routes/service.js'

// What this server can do right now. Each flag follows what was registered at start-up, which in turn follows the
// environment keys: planner needs the planning model, routes and place search need the Maps key, and so on.
// The app reads it to hide or disable the features that would only answer 422 UNSUPPORTED_COMMAND or 404.
export type Capabilities = {
  /** plan draft and revise (and answering a clarifying question). */
  planner: boolean
  /** GET /trips/{t}/routes and the choose_route change. */
  routes: boolean
  /** GET /trips/{t}/places/search, so a place can be added or matched. */
  placeSearch: boolean
  /** Importing shared messages, and re-analyzing a failed one. */
  imports: boolean
  /** Summaries of the collected messages. */
  summaries: boolean
  /** The `suggest` command: places found on the web that fit the trip, added to the shortlist as suggestions. */
  suggestions: boolean
  /** Audio in shared messages is transcribed. */
  transcription: boolean
  /** The Discord bot is connected. */
  discordBot: boolean
  /** "Sign in with Discord" is configured. */
  discordLogin: boolean
}

export type CapabilityInputs = {
  config: ServerConfig
  queue: JobQueue
  memory?: MemoryService
  routes?: unknown | RouteService
  // For what only the start-up code knows (transcription adapter, gateway). Anything left out is false,
  // except `discordBot`, which falls back to "a bot token is set".
  extra?: Partial<Pick<Capabilities, 'transcription' | 'discordBot'>>
}

export function readCapabilities({ config, queue, memory, routes, extra = {} }: CapabilityInputs): Capabilities {
  return {
    planner: queue.has('plan.draft') && queue.has('plan.revise') && queue.has('answer'),
    routes: Boolean(routes),
    placeSearch: Boolean(memory?.canSearch),
    imports: queue.has('ingest') && queue.has('retry_import'),
    summaries: queue.has('summarize'),
    suggestions: queue.has('suggest'),
    transcription: extra.transcription ?? false,
    discordBot: extra.discordBot ?? Boolean(config.discord.botToken),
    discordLogin: Boolean(config.discord.clientId && config.discord.clientSecret),
  }
}
