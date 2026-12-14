// Shared helpers for the session tools: the scenario file, the persona env file, posting as a persona (through persona-cli, so the Discord REST,
// rate-limit and token-scrubbing code is the one that already exists) and calling Waymark's HTTP API as a persona.
// Tokens and sessions are never printed.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const here = dirname(fileURLToPath(import.meta.url))
export const studyDir = resolve(here, '../..')
export const repoDir = resolve(studyDir, '../..')
export const liveDir = resolve(repoDir, 'milestone3/tools/discord-live')
export const personaCli = resolve(liveDir, 'persona-cli.mjs')
export const defaultScenarioDir = resolve(studyDir, 'scenarios')

export const sleep = ms => new Promise(done => setTimeout(done, ms))

export class UsageError extends Error {}

/** Runs `main`, prints a usage problem or failure without a stack, and sets the exit code (2 usage, 1 failure). */
export async function run(usage, main) {
  try {
    await main()
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message + '\n\n' + usage)
      process.exitCode = 2
    } else {
      console.error('FAILED: ' + (error?.message ?? error))
      process.exitCode = 1
    }
  }
}

export function flags(argv, options, usage) {
  try {
    const { values } = parseArgs({ args: argv, options: { help: { type: 'boolean', default: false }, ...options }, allowPositionals: false })
    if (values.help) {
      console.log(usage)
      process.exit(0)
    }
    return values
  } catch (error) {
    throw new UsageError(error.message)
  }
}

// ---------------------------------------------------------------- scenario

export function loadScenario(path) {
  if (!path) throw new UsageError('--scenario <file> is required.')
  const file = resolve(path)
  if (!existsSync(file)) throw new UsageError(`No scenario file ${file}.`)
  let scenario
  try {
    scenario = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new UsageError(`${file} is not valid JSON (${error.message}).`)
  }
  for (const path of ['trip.date', 'trip.firstDate', 'trip.lastDate', 'trip.timezone', 'chat.messages', 'chat.places', 'edit.baseItinerary', 'edit.request', 'edit.waymarkProposal', 'edit.claudeReply']) {
    if (path.split('.').reduce((value, key) => value?.[key], scenario) === undefined) throw new UsageError(`${file}: "${path}" is missing.`)
  }
  return scenario
}

/**
 * --way: "waymark" (Waymark in the channel) or "claude" (plain Discord + Claude). The old letters W and B still work.
 * Without --way: waymark when the env file has WAYMARK_URL, else claude; with no env file to go by, --way is required.
 */
export function wayOf(value, personas) {
  if (value === undefined) {
    if (!personas) throw new UsageError('--way waymark or --way claude is required.')
    return personas.hasApi() ? 'waymark' : 'claude'
  }
  const way = { waymark: 'waymark', w: 'waymark', claude: 'claude', b: 'claude' }[value.toLowerCase()]
  if (!way) throw new UsageError(`--way is waymark or claude, not "${value}".`)
  return way
}

/** A date in the scenario files; without one, the day being planned (trip.date). */
export const dateOf = (scenario, date) => date ?? scenario.trip.date

/** The name the server's place data is expected to carry for a scenario place: an optional `resolvedName` (checked by hand) beats `googleName`. */
export const placeName = place => place.resolvedName ?? place.googleName

export function placeByKey(scenario, key) {
  const place = scenario.chat.places.find(item => item.key === key)
  if (!place) throw new Error(`The scenario has no place with key "${key}" (chat.places).`)
  return place
}

const norm = text => String(text).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

/** "Kiyomizu-dera (清水寺)" also answers to "kiyomizu-dera" and to "清水寺". The same idea as the server's fixture matcher. */
export function nameVariants(text) {
  const full = norm(text)
  const out = new Set([full, norm(full.replace(/[(（][^)）]*[)）]/g, ' '))])
  for (const match of full.matchAll(/[(（]([^)）]*)[)）]/g)) for (const part of match[1].split(/[,，、]/)) out.add(norm(part))
  return [...out].filter(Boolean)
}

/** True when two place names are the same place under `nameVariants`. */
export function sameName(a, b) {
  const right = nameVariants(b)
  return nameVariants(a).some(item => right.includes(item))
}

/** Every name the server may give a scenario place: resolvedName (one name, checked by hand), `aliases` (more names), googleName, and the chat's query. */
export const placeNames = place => [placeName(place), ...(place.aliases ?? []), place.googleName, place.query].filter(Boolean)

/** The candidate of a trip view that is this scenario place (see placeNames), or undefined. Excluded candidates do not count. */
export function findCandidate(view, place) {
  const names = placeNames(place)
  return view.memory.candidates.find(item => item.state !== 'excluded' && [item.label, item.place?.name].filter(Boolean).some(own => names.some(name => sameName(own, name))))
}

// ---------------------------------------------------------------- the persona env file

export function readEnvFile(path) {
  const out = {}
  for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const at = line.indexOf('=')
    if (at < 1) continue
    let value = line.slice(at + 1).trim()
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1)
    out[line.slice(0, at).trim()] = value
  }
  return out
}

/**
 * The persona env file (format: milestone3/tools/discord-live/README.md) as an object with `say` and API calls.
 * `say` runs persona-cli (so PERSONA_DISCORD_API in the file or the environment redirects it to a fake Discord for rehearsals).
 */
export function openPersonas(envFile, { needApi = false } = {}) {
  if (!envFile) throw new UsageError('--env <persona env file> is required (the .env.personas of the channel, see SETUP.md).')
  const path = resolve(envFile)
  if (!existsSync(path)) throw new UsageError(`No persona env file ${path}.`)
  const settings = { ...readEnvFile(path), ...Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PERSONA_|DISCORD_CHANNEL_ID|WAYMARK_)/.test(key))) }
  const secrets = Object.entries(settings).filter(([key]) => /TOKEN/.test(key)).map(([, value]) => value).filter(value => value && value.length > 8)
  const scrub = text => secrets.reduce((out, secret) => out.split(secret).join('***'), String(text))

  let sessionFile
  const sessions = () => {
    if (sessionFile) return sessionFile
    const file = resolve(liveDir, settings.PERSONAS_FILE ?? 'out/personas.json')
    if (!existsSync(file)) throw new Error(`No persona sessions at ${file}. Run seed-personas.ts (SETUP.md) or set PERSONAS_FILE in ${path}.`)
    sessionFile = { ...JSON.parse(readFileSync(file, 'utf8')), file }
    return sessionFile
  }
  const need = key => settings[key] || (() => { throw new UsageError(`Set ${key} in ${path}.`) })()
  const tripId = () => settings.WAYMARK_TRIP_ID || sessions().tripId || (() => { throw new UsageError(`No trip: set WAYMARK_TRIP_ID in ${path} or run seed-personas.ts.`) })()
  const session = name => {
    const found = sessions().personas.find(item => item.name.toLowerCase() === String(name).toLowerCase())
    if (!found) throw new UsageError(`No session for "${name}" in ${sessions().file}. Known: ${sessions().personas.map(item => item.name).join(', ')}.`)
    if (found.expiresAt && found.expiresAt < Date.now()) throw new Error(`${found.name}'s session expired ${new Date(found.expiresAt).toISOString()}. Re-run seed-personas.ts.`)
    return found
  }
  if (needApi) { need('WAYMARK_URL'); tripId(); sessions() }

  const self = {
    path, settings, tripId, scrub,
    hasApi: () => Boolean(settings.WAYMARK_URL),
    /** Posts `text` as the persona. Resolves to the Discord message id when persona-cli printed one. */
    say(name, text) {
      return new Promise((resolveSay, reject) => {
        // persona-cli needs WAYMARK_BOT_ID to turn "@Waymark" into the mention; a channel without the bot has none, and its text has no mention.
        const env = { ...process.env, PERSONA_ENV: path, ...(settings.WAYMARK_BOT_ID ? {} : { WAYMARK_BOT_ID: '0' }) }
        const child = spawn(process.execPath, [personaCli, 'say', name, text], { env, stdio: ['ignore', 'pipe', 'pipe'] })
        let out = '', err = ''
        child.stdout.on('data', chunk => { out += chunk })
        child.stderr.on('data', chunk => { err += chunk })
        child.on('error', reject)
        child.on('close', code => {
          if (code === 0) resolveSay(/message (\d+)/.exec(out)?.[1])
          else reject(new Error(scrub(`persona-cli say ${name} failed (exit ${code}): ${(err || out).trim()}`)))
        })
      })
    },
    /** A Waymark API call as the persona. Resolves to {status, ok, data}. */
    async api(name, method, apiPath, body, key) {
      const found = session(name)
      const url = need('WAYMARK_URL').replace(/\/+$/, '') + '/api/v1' + apiPath.replace(/\{trip\}/g, tripId())
      let response
      try {
        response = await fetch(url, {
          method, signal: AbortSignal.timeout(90_000),
          headers: {
            Authorization: 'Bearer ' + found.accessToken, Accept: 'application/json',
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(method === 'POST' ? { 'Idempotency-Key': key ?? randomUUID() } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        })
      } catch (error) {
        throw new Error(scrub(`Cannot reach Waymark at ${need('WAYMARK_URL')} (${error.cause?.code ?? error.message}).`))
      }
      const text = await response.text()
      let data = text
      try { data = text ? JSON.parse(text) : null } catch { /* keep the text */ }
      return { status: response.status, ok: response.ok, data }
    },
    async view(name) {
      const result = await self.api(name, 'GET', '/trips/{trip}')
      if (!result.ok) throw new Error(`GET trip as ${name} -> HTTP ${result.status} ${JSON.stringify(result.data?.error ?? result.data)}`)
      return result.data
    },
    /** Runs a command as the persona; `build(view)` gets a fresh trip view so a STALE_BASE retry is rebuilt, and may return null for "nothing to do"
     *  (then this resolves to null). Resolves to the response data (a job reference for asynchronous commands). */
    async command(name, build) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const view = await self.view(name)
        const command = build(view)
        if (command === null) return null
        const result = await self.api(name, 'POST', '/trips/{trip}/commands', command)
        if (result.ok) return result.data
        if (result.data?.error?.code === 'STALE_BASE' && attempt < 2) continue
        throw new Error(`Command as ${name} failed: HTTP ${result.status} ${result.data?.error?.code ?? ''} ${result.data?.error?.message ?? ''}`.trim())
      }
    },
    /** Waits for a job to leave the queue. Resolves to the job ({status:'succeeded', result} or {status:'failed', error}). */
    async waitJob(name, jobId, timeoutMs = 240_000) {
      const end = Date.now() + timeoutMs
      for (;;) {
        const result = await self.api(name, 'GET', `/trips/{trip}/jobs/${jobId}`)
        if (result.ok && (result.data.status === 'succeeded' || result.data.status === 'failed' || result.data.status === 'cancelled')) return result.data
        if (Date.now() > end) throw new Error(`Job ${jobId} did not finish within ${Math.round(timeoutMs / 1000)} s.`)
        await sleep(2000)
      }
    },
  }
  return self
}

// ---------------------------------------------------------------- itineraries

/** "HH:MM" of an ISO instant in the zone. */
export function clock(iso, timezone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))
  return ['hour', 'minute'].map(key => parts.find(part => part.type === key).value).join(':')
}

/**
 * The scenario's day as [{place: key, start, end}], from a trip view's accepted or proposed day, mapped back to scenario place keys.
 * Candidates that match no scenario place keep their label as the key.
 */
export function dayStops(scenario, view, itinerary, date) {
  const day = itinerary.days.find(item => item.date === date)
  if (!day) return null
  const keyOf = candidateId => {
    const candidate = view.memory.candidates.find(item => item.id === candidateId)
    const place = candidate && scenario.chat.places.find(item => [candidate.label, candidate.place?.name].filter(Boolean).some(own => placeNames(item).some(name => sameName(own, name))))
    return place?.key ?? candidate?.label ?? candidateId
  }
  return { departAt: clock(day.departAt, view.trip.timezone), stops: day.stops.map(stop => ({ place: keyOf(stop.candidateId), start: clock(stop.start, view.trip.timezone), end: clock(stop.end, view.trip.timezone) })) }
}

export const sameStops = (a, b) => a.length === b.length && a.every((stop, index) => stop.place === b[index].place && stop.start === b[index].start && stop.end === b[index].end)
export const showStops = stops => stops.map(stop => `${stop.start}-${stop.end} ${stop.place}`).join(', ')
