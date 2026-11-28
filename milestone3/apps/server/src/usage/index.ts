import type { DatabaseSync } from 'node:sqlite'
import type { Migration } from '../db/index.js'
import { sumAttempts } from '../model/provider.js'
import type { ObserveProvider, ProviderAttempt, UsageTotals } from '../model/provider.js'

// One row per provider attempt: every OpenRouter call (including a repair or a retry), transcription, Places and Routes request.
// Shared by the memory and planner modules. A cost column stays NULL when the provider reported none; it is never estimated.
export const usageMigration: Migration = {
  id: 'usage-v1',
  sql: `
    CREATE TABLE provider_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id TEXT NOT NULL,
      job_id TEXT,
      at INTEGER NOT NULL,
      provider TEXT NOT NULL,
      operation TEXT NOT NULL,
      requested_model TEXT,
      model TEXT,
      source_id TEXT,
      http_status INTEGER,
      status TEXT NOT NULL CHECK (status IN ('ok', 'failed')),
      reason TEXT,
      duration_ms REAL NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      cached_input_tokens INTEGER,
      cache_write_input_tokens INTEGER,
      audio_seconds REAL,
      cost_usd REAL
    ) STRICT;
    CREATE INDEX provider_attempts_trip ON provider_attempts (trip_id, provider);
    CREATE INDEX provider_attempts_job ON provider_attempts (trip_id, job_id);
  `,
}

type Row = Record<string, unknown>

const optional = (value: number | undefined) => value === undefined ? null : value

/**
 * `recordProviderAttempts(db)(tripId, jobId)` is the `observe` callback for one job. Build the adapter inside the job
 * (`createOpenRouterModel({ ..., observe })`) so every attempt lands on that trip and job. `jobId` is null for a call that
 * is not part of a job, such as a Places search from the app.
 */
export function recordProviderAttempts(db: DatabaseSync, now: () => number = Date.now) {
  const insert = db.prepare(`INSERT INTO provider_attempts (trip_id, job_id, at, provider, operation, requested_model, model,
    source_id, http_status, status, reason, duration_ms, input_tokens, output_tokens, cached_input_tokens,
    cache_write_input_tokens, audio_seconds, cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  return (tripId: string, jobId: string | null = null): ObserveProvider => attempt => {
    const usage = attempt.usage
    insert.run(tripId, jobId, now(), attempt.provider, attempt.operation,
      'requestedModel' in attempt ? attempt.requestedModel : null, attempt.model ?? null,
      'sourceId' in attempt ? attempt.sourceId : null, optional(attempt.httpStatus), attempt.status,
      attempt.status === 'failed' ? attempt.reason : null, attempt.durationMs,
      optional(usage?.inputTokens), optional(usage?.outputTokens), optional(usage?.cachedInputTokens),
      optional(usage?.cacheWriteInputTokens), optional(usage?.audioSeconds), optional(usage?.costUsd))
  }
}

function toAttempt(row: Row): ProviderAttempt {
  const number = (value: unknown) => typeof value === 'number' ? value : undefined
  const usage = {
    inputTokens: number(row.input_tokens), outputTokens: number(row.output_tokens),
    cachedInputTokens: number(row.cached_input_tokens), cacheWriteInputTokens: number(row.cache_write_input_tokens),
    audioSeconds: number(row.audio_seconds), costUsd: number(row.cost_usd),
  }
  return {
    provider: row.provider, operation: row.operation, requestedModel: row.requested_model ?? undefined,
    ...(typeof row.model === 'string' && { model: row.model }),
    ...(typeof row.http_status === 'number' && { httpStatus: row.http_status }),
    ...(Object.values(usage).some(value => value !== undefined) && { usage }),
    durationMs: Number(row.duration_ms), status: row.status, ...(row.reason ? { reason: row.reason } : {}),
  } as ProviderAttempt
}

/** The persisted attempts of one trip, optionally of one provider or one job. */
export function readAttempts(db: DatabaseSync, tripId: string, filter: { provider?: string; jobId?: string } = {}): ProviderAttempt[] {
  const rows = db.prepare(`SELECT * FROM provider_attempts WHERE trip_id = ?
    AND (? IS NULL OR provider = ?) AND (? IS NULL OR job_id = ?) ORDER BY id`)
    .all(tripId, filter.provider ?? null, filter.provider ?? null, filter.jobId ?? null, filter.jobId ?? null)
  return rows.map(toAttempt)
}

export type TripUsage = {
  /** OpenRouter (and the retained Anthropic adapter): extract, ground, summarize, draft, revise. */
  chat: UsageTotals
  /** Whisper-compatible transcription. */
  transcription: UsageTotals
  /** Google Places. */
  places: UsageTotals
  /** Google Routes: the app's route options and the planner's travel times. */
  routes: UsageTotals
}

/** Per-trip totals, kept apart by provider so chat cost can be compared with the US$2 estimate on its own. */
export function tripUsage(db: DatabaseSync, tripId: string): TripUsage {
  const attempts = readAttempts(db, tripId)
  const of = (...providers: string[]) => sumAttempts(attempts.filter(attempt => providers.includes(attempt.provider)))
  return { chat: of('openrouter', 'anthropic'), transcription: of('whisper'), places: of('google_places'), routes: of('google_routes') }
}
