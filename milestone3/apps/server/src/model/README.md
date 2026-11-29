# C1 provider handoff

The server injects a fetch function for each adapter, and that function adds the credentials. The adapters never read environment variables and never set credentials. `model/index.ts` exports `createOpenRouterModel`, `generateValidated`, `sumAttempts`, `createWhisperTranscription`, `createAnthropicModel` (kept, not wired into the server) and `ProviderError`. `places/index.ts` exports `createGooglePlaces` and `routes/index.ts` `createGoogleRoutes`.

The server builds the real adapters from the environment, and only the ones whose variables are set: `memory/adapters.ts` (`adaptersFromEnv`: chat, Places, transcription), `planner/wiring.ts` (`plannerFromEnv`: the planning chat adapter) and `routes/env.ts` (`routesFromEnv`). `apps/server/src/index.ts` registers them, and `GET /api/v1/capabilities` reports the result. No live call has been made through any of them: every test uses the replay fetches below.

## OpenRouter chat (`openrouter.ts`)

`createOpenRouterModel({ fetch, models: { extraction, planning }, maxTokens?, timeoutMs?, referer?, title?, observe? })` implements `ModelPort`. `extract`, `ground` and `summarize` use `models.extraction`. `draft` and `revise` use `models.planning`. The default per-attempt deadline is 60 s (`AbortSignal.timeout`).

Request: `POST https://openrouter.ai/api/v1/chat/completions` with a `system` message (the instruction), a `user` message (text part plus one `image_url` part per image, URL or data URI), `max_tokens`, `response_format: {type: "json_schema", json_schema: {name: "waymark_<task>", strict: true, schema}}` and `provider: {require_parameters: true}`. Optional `HTTP-Referer` and `X-OpenRouter-Title` headers. The schema must already be strict-compatible (`additionalProperties: false`, all properties required).

Response handling, all mapped to `ProviderError` (`code: "UPSTREAM_UNAVAILABLE"`):

| Condition | `reason` |
|---|---|
| Fetch rejects, deadline passes | `transport`, `timeout` |
| Non-2xx status | `http` with `httpStatus` |
| `error` at the top level or on `choices[0]` of an HTTP 200 body | `http` with `httpStatus` set to `error.code` |
| `finish_reason: "content_filter"` or non-empty `message.refusal` | `refused` |
| `finish_reason: "length"` or `"error"` | `incomplete` |
| No choices, `tool_calls`, null content, content that is not JSON | `invalid_response` |

The adapter returns the parsed JSON as `unknown`. Callers still validate schema and source IDs.

### Usage and cost

OpenRouter always returns `usage` on non-streaming responses. The `usage: {include: true}` request option is deprecated and does nothing, so the adapter does not send it. Mapped into the provider-neutral `Usage` (`provider.ts`): `prompt_tokens` to `inputTokens`, `completion_tokens` to `outputTokens`, `prompt_tokens_details.cached_tokens` to `cachedInputTokens`, `prompt_tokens_details.cache_write_tokens` to `cacheWriteInputTokens`, `cost` to `costUsd`. The docs call `cost` "credits" without stating a dollar rate. The code treats one credit as one US dollar and never estimates a cost: `costUsd` stays undefined when the provider sends none. The usage of a failed attempt (refusal, bad JSON) is still observed.

`sumAttempts(attempts: readonly ProviderAttempt[]): UsageTotals` is a pure function. Filter the persisted rows of one trip (and one `provider`, so chat, transcription and Places stay apart), then sum:

```ts
type UsageTotals = { attempts; failedAttempts; inputTokens; outputTokens; cachedInputTokens;
  cacheWriteInputTokens; audioSeconds; costUsd; costUnknownAttempts }
```

`costUnknownAttempts` counts attempts that got HTTP 200 but no cost. When it is above 0, `costUsd` is a lower bound. The server persists one row per attempt in `provider_attempts` (`usage/index.ts`): trip, job, `provider`, `operation`, `requestedModel`, `model`, `httpStatus`, `status`, `reason`, `durationMs` and the `Usage` fields. `recordProviderAttempts(db)(tripId, jobId)` is the `observe` callback handed to each adapter, `readAttempts(db, tripId)` reads the rows back and `tripUsage(db, tripId)` sums chat (`openrouter`, `anthropic`), transcription (`whisper`), Places (`google_places`) and Routes (`google_routes`) separately. The app's route lookups and the planner's travel times both record through it. No API or screen shows the totals.

### Validate and repair (`repair.ts`)

```ts
generateValidated<T>({ model: ModelPort, input, validate: (output: unknown) => {ok: true, value: T} | {ok: false, errors: string[]},
  retryDelayMs = 1000, sleep?, provider = 'openrouter' }): Promise<{ value: T; repairs: 0 | 1; retries: 0 | 1 }>
```

- A validation failure, or model output that is not JSON, gets one repair call. It sends the original text plus the previous answer (first 4000 characters) and the error list.
- A timeout, transport failure, HTTP 408, 429 or 5xx gets one retry in total for the whole call, after `retryDelayMs`.
- That caps a call at three model requests. Refusals, `incomplete` and other 4xx are not retried.
- A second validation failure throws `ProviderError(provider, 'invalid_response')`. Every other failure rethrows the adapter's `ProviderError`. Nothing partial is returned, so a failing job has nothing to write.

`memory/` (extract, ground, summarize) and `planner/` (draft, revise) each pass their own validator, which also checks that source, candidate and stop IDs exist in the input.

## Transcription (`whisper.ts`)

`createWhisperTranscription({ fetch, model, url?, observe? })`. `url` defaults to `OPENROUTER_TRANSCRIPTIONS_URL` (`https://openrouter.ai/api/v1/audio/transcriptions`). Pass `OPENAI_TRANSCRIPTIONS_URL` and an OpenAI model such as `whisper-1` for OpenAI. The server turns it on with `WAYMARK_TRANSCRIPTION_MODEL`, takes the URL from `WAYMARK_TRANSCRIPTION_URL`, and downloads attached audio itself (only from `cdn.discordapp.com` and `media.discordapp.net`, 25 MB at most, 30 s) before it calls the adapter. The adapter sends the OpenAI-style multipart form (`file`, `model`, `response_format=json`), which OpenRouter documents as accepted. It reads `usage.seconds`, `usage.input_tokens`, `usage.output_tokens` and `usage.cost` (USD per the OpenAPI schema). The key comes from the injected fetch.

## Environment variables

The server reads these and passes them in. The adapters do not.

| Variable | Used for |
|---|---|
| `OPENROUTER_API_KEY` | Bearer header added by the injected chat fetch |
| `WAYMARK_MODEL_EXTRACTION` | `models.extraction` (extract, ground, summarize) |
| `WAYMARK_MODEL_PLANNING` | `models.planning` (draft, revise). The planner needs this one and uses it for extraction too when `WAYMARK_MODEL_EXTRACTION` is unset |
| `WAYMARK_TRANSCRIPTION_MODEL` | `model`. Its presence turns transcription on |
| `WAYMARK_TRANSCRIPTION_URL` | `url`. Default: OpenRouter's transcription endpoint |
| `WAYMARK_TRANSCRIPTION_KEY` | Bearer header added by the injected transcription fetch. Falls back to `OPENROUTER_API_KEY` only when the URL is OpenRouter's. Separate from the chat settings because the key and provider may differ |
| `GOOGLE_PLACES_API_KEY` / `GOOGLE_ROUTES_API_KEY` (fallback `GOOGLE_MAPS_API_KEY`) | `X-Goog-Api-Key` added by the injected Places and Routes fetches |

No model name is written in code or docs. `fixtureModels` and `openRouterFixtureModels` in `fixtures.ts` are replay-only placeholders.

## Sources

- Structured outputs (`response_format`, `strict`, `require_parameters`): https://openrouter.ai/docs/features/structured-outputs
- Provider routing (`provider.require_parameters` nesting): https://openrouter.ai/docs/features/provider-routing
- Usage accounting (`usage` fields, `cost`, `include` deprecated): https://openrouter.ai/docs/guides/administration/usage-accounting
- Errors (status codes, errors inside a 200, `finish_reason`, refusals): https://openrouter.ai/docs/api-reference/errors
- API overview (response types, `image_url` parts, attribution headers): https://openrouter.ai/docs/api-reference/overview
- OpenAPI document (`ChatUsage`, `ChatFinishReasonEnum`, `POST /api/v1/audio/transcriptions`, `STTUsage`): https://openrouter.ai/openapi.yaml
- Anthropic adapter: https://platform.claude.com/docs/en/api/messages/create

These were read, not run. No live call has been made. Whether a chosen model supports strict structured output is per endpoint and must be checked on its openrouter.ai model page.

## Places

Search preserves separate Google IDs for identically named businesses. `Place.city` is chosen from the address components by country (`places/index.ts`, `cityOf`): in Taiwan the level-1 area ("Taipei City", "New Taipei City", "Hualien County"), then level 2, then locality, because level 3 is a village or a district there; everywhere else a locality, then a UK postal town, then level 3, 2 and 1, so Japan and other places that have a locality are unchanged. The district is not stored separately: `Place` has no district field, only `address`. The replay fixtures carry realistic Taiwan components. `facts` returns ISO UTC intervals clipped to the requested trip-local date. `[]` means the dated hours confirm no opening interval. `null` means the hours or place timezone are missing, the period cannot be interpreted, or Google's seven-day window does not cover the whole requested date. A regular weekly schedule is not substituted for missing date-specific hours. [Text Search](https://developers.google.com/maps/documentation/places/web-service/text-search) and [Place details](https://developers.google.com/maps/documentation/places/web-service/reference/rest/v1/places).

The search field mask also asks for `places.primaryType` and `places.types`, kept on `Place` (`primaryType`, `types`, at most 12). They are Text Search **Pro** fields, in the same SKU as `displayName`, `formattedAddress`, `addressComponents` and `location`, so the search is not billed at a higher tier (opening hours, rating and the like are Enterprise and are only requested by `facts`). `places/categories.ts` maps them to the app's tags (Food, Sights, Transit, Stay, Shopping); `categoryOfPlace` reads the primary type first, then the other types in Google's order, and treats a place named "Night Market" as Food even though Google files it under `market`. Live results look like `primaryType: "market"`, `types: ["tourist_attraction","market","point_of_interest","establishment"]` for Raohe Night Market and `primaryType: "transit_station"` for Taipei Main Station.

`facts` is also used by manual itinerary changes (`review/manual-jobs.ts`, `prefetchManualFacts`): only for stops a change adds or moves, and only for days inside Google's coming week, since any other day can only come back unknown and still costs an Enterprise Place Details call. A closed place or a stop outside its hours becomes a proposal warning, never a refusal.

Transport, HTTP and invalid-response failures use `ProviderError` with `code: 'UPSTREAM_UNAVAILABLE'`. Unreadable media uses `MEDIA_UNAVAILABLE`: the import job fails with that code and the source's `importState` carries the reason. It is not an HTTP status of its own. The `observe` callback receives timing, status, requested and returned model, and usage. It never receives request text, audio, headers or raw error bodies.

## Offline replay

Inject `replayFetch(...steps)` from `model/fixtures.ts`. It checks request order, URL and method and never reaches a live service. OpenRouter fixtures: `openRouterTamsuiExtraction` (success with cost), `openRouterInvalidMentions` then `openRouterRepairedMentions`, `openRouterRefusal`, `openRouterRateLimited`, `openRouterNoCost`, `openRouterTranscript`. The sample values are synthetic, not live results or cost measurements. Use `placesFixtureNow` for the November 2026 Places schedules.

```sh
node --import tsx --test apps/server/src/model/openrouter.test.ts apps/server/src/model/providers.test.ts apps/server/src/places/places.test.ts apps/server/src/routes/routes.test.ts
```
