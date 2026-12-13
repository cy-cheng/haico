#!/usr/bin/env node
// Persona CLI: lets an AI agent play group members in a REAL Discord test channel against the Waymark bot.
// Messages are posted by persona bot accounts (Discord REST). Buttons cannot be pressed by bots, so "clicks" go through Waymark's own HTTP
// API with a session for that member (the same API the app uses). Config: tools/discord-live/.env.personas (see README.md).
// Usage: ./persona-cli.sh help
import { existsSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

const help = `Persona CLI (Discord persona bots + Waymark API sessions). Config: tools/discord-live/.env.personas (PERSONA_ENV overrides the path).

  say <name> "<text>" [--reply <messageId>]      post as that persona; "@Waymark" in the text becomes the bot mention
  channel [--last N] [--as <name>]               recent channel messages: ids, authors, embeds, buttons as [label] {custom_id}
  wait-for <regex> [--timeout s] [--existing]    wait until a Waymark message (title/content/description) matching the regex appears or is edited
  trip <name> [--json]                           the trip as that member sees it (ids you need for votes, summaries, proposals)
  api <name> <METHOD> <path> [json] [--key K]    call the Waymark HTTP API as that persona ({trip} in the path is the trip id; /api/v1 is implied)
  act <name> <messageId> <button> [--query T] [--text T] [--job J] [--api]
                                                 press a card button the only way a bot can: by running the API command it would run
  personas                                       who is configured (names, member ids, session expiry); never prints tokens
  help

Exit codes: 0 ok, 1 the action failed or timed out, 2 usage or configuration problem.
Private (ephemeral) replies and dialogs only a human sees; "needs a human click" marks buttons with no API equivalent.
`

// ------------------------------------------------------------------ config

function readEnvFile(path) {
  const out = {}
  if (!existsSync(path)) return out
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

const envPath = resolve(process.env.PERSONA_ENV ?? resolve(here, '.env.personas'))
const settings = { ...readEnvFile(envPath), ...Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PERSONA_|DISCORD_CHANNEL_ID|WAYMARK_)/.test(key))) }

function die(message, code = 2) {
  console.error(message)
  process.exit(code)
}

// PERSONA_DISCORD_API points the CLI at a fake Discord for offline tests; leave it unset for real use.
const discord = () => (settings.PERSONA_DISCORD_API ?? 'https://discord.com/api/v10').replace(/\/+$/, '')

const secrets = () => Object.entries(settings).filter(([key]) => /TOKEN/.test(key)).map(([, value]) => value).filter(value => value && value.length > 8)
function scrub(text) {
  let out = String(text)
  for (const secret of secrets()) out = out.split(secret).join('***')
  for (const person of sessions().personas) if (person.accessToken) out = out.split(person.accessToken).join('***')
  return out
}

let sessionFile
function sessions() {
  if (sessionFile) return sessionFile
  const path = resolve(here, settings.PERSONAS_FILE ?? 'out/personas.json')
  if (!existsSync(path)) return (sessionFile = { personas: [], path })
  try {
    sessionFile = { ...JSON.parse(readFileSync(path, 'utf8')), path }
  } catch {
    die(`${path} is not valid JSON. Re-run seed-personas.ts.`)
  }
  sessionFile.personas ??= []
  return sessionFile
}

const keyOf = name => 'PERSONA_' + name.toUpperCase().replace(/[^A-Z0-9]/g, '_') + '_TOKEN'
const botTokens = () => Object.keys(settings).filter(key => /^PERSONA_.+_TOKEN$/.test(key)).map(key => key.slice(8, -6))

function need(key) {
  const value = settings[key]
  if (!value) die(`Set ${key} in ${envPath} (see tools/discord-live/README.md).`)
  return value
}

const channelId = () => need('DISCORD_CHANNEL_ID')
const botId = () => need('WAYMARK_BOT_ID')
const baseUrl = () => need('WAYMARK_URL').replace(/\/+$/, '')
const tripId = () => settings.WAYMARK_TRIP_ID || sessions().tripId || die(`No trip: run seed-personas.ts (it records the trip in ${sessions().path}) or set WAYMARK_TRIP_ID.`)

function persona(name) {
  const wanted = String(name ?? '').toLowerCase()
  if (!wanted) die('Say which persona (a name from `personas`).')
  const session = sessions().personas.find(item => item.name.toLowerCase() === wanted)
  const key = botTokens().find(item => item.toLowerCase() === wanted.replace(/[^a-z0-9]/g, '_'))
  if (!session && !key) {
    const known = [...new Set([...sessions().personas.map(item => item.name), ...botTokens()])]
    die(`Unknown persona "${name}". Known: ${known.join(', ') || 'none (run seed-personas.ts and fill .env.personas)'}.`)
  }
  return { name: session?.name ?? key, session, botToken: key ? settings[keyOf(key)] : undefined }
}

function nameOfMember(id) {
  return sessions().personas.find(item => item.memberId === id)?.name
}

// ------------------------------------------------------------------ Discord REST

const sleep = ms => new Promise(done => setTimeout(done, ms))

async function discordCall(token, method, path, body) {
  for (let attempt = 0; attempt < 6; attempt++) {
    let response
    try {
      response = await fetch(discord() + path, {
        method, signal: AbortSignal.timeout(20_000),
        headers: { Authorization: 'Bot ' + token, 'User-Agent': 'DiscordBot (waymark-persona-cli, 1)', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
    } catch (error) {
      die(scrub(`Discord could not be reached (${error.cause?.code ?? error.message}).`), 1)
    }
    if (response.status === 429) {
      const info = await response.json().catch(() => ({}))
      const wait = Math.ceil(((info.retry_after ?? Number(response.headers.get('retry-after')) ?? 1) || 1) * 1000) + 100
      console.error(`(rate limited, waiting ${(wait / 1000).toFixed(1)}s)`)
      await sleep(wait)
      continue
    }
    // Stay inside the bucket: when it is used up, wait for it to reset before the next call.
    if (response.headers.get('x-ratelimit-remaining') === '0') await sleep(Math.ceil(Number(response.headers.get('x-ratelimit-reset-after') ?? 1) * 1000) + 50)
    const text = await response.text()
    let data = null
    try { data = text ? JSON.parse(text) : null } catch { data = text }
    if (!response.ok) {
      const hint = response.status === 401 ? ' (bad bot token)' : response.status === 403 ? ' (the bot lacks View Channel / Send Messages / Read Message History here)' : response.status === 404 ? ' (unknown channel or message; is the bot in the guild?)' : ''
      die(scrub(`Discord ${method} ${path.split('?')[0]} -> ${response.status}${hint}: ${typeof data === 'string' ? data : JSON.stringify(data)}`), 1)
    }
    return data
  }
  return die('Discord kept rate limiting; try again shortly.', 1)
}

function readerToken(asName) {
  if (asName) {
    const found = persona(asName)
    return found.botToken ?? die(`No ${keyOf(asName)} in ${envPath}.`)
  }
  const first = botTokens()[0]
  return first ? settings[keyOf(first)] : die(`Need at least one PERSONA_<NAME>_TOKEN in ${envPath} to read the channel.`)
}

// ------------------------------------------------------------------ printing

const clip = (text, max) => (text.length > max ? text.slice(0, max - 1) + '…' : text)
const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim()

function buttonsOf(message) {
  const out = []
  for (const row of message.components ?? []) for (const item of row.components ?? []) if (item.type === 2) out.push(item)
  return out
}

function describeButton(item, index) {
  const label = [item.emoji?.name, item.label].filter(Boolean).join(' ') || '(no label)'
  if (item.url) return `#${index} [${label} -> ${item.url}]`
  return `#${index} [${label}]${item.disabled ? '(disabled)' : ''} {${item.custom_id}}`
}

function authorOf(message) {
  const author = message.author ?? {}
  if (author.id === settings.WAYMARK_BOT_ID) return 'Waymark'
  return nameOfMember(author.id) ?? author.global_name ?? author.username ?? author.id
}

let emptyWarning = false
function render(message) {
  const time = message.timestamp ? new Date(message.timestamp).toISOString().slice(11, 19) : ''
  const head = [`[${message.id}]`, authorOf(message), time && time + 'Z', message.edited_timestamp ? '(edited)' : '',
    message.message_reference?.message_id ? `reply-to ${message.message_reference.message_id}` : ''].filter(Boolean).join(' ')
  const lines = [head]
  if (message.content) lines.push('  ' + message.content.replace(/\n/g, '\n  '))
  for (const embed of message.embeds ?? []) {
    lines.push('  embed: ' + [embed.title && `"${oneLine(embed.title)}"`, embed.url].filter(Boolean).join(' '))
    if (embed.description) lines.push('    ' + embed.description.replace(/\n/g, '\n    '))
    for (const field of embed.fields ?? []) lines.push(`    - ${oneLine(field.name)}: ${field.value.replace(/\n/g, ' / ')}`)
    if (embed.image?.url) lines.push('    image: ' + embed.image.url)
    if (embed.thumbnail?.url) lines.push('    thumbnail: ' + embed.thumbnail.url)
    if (embed.footer?.text) lines.push('    footer: ' + oneLine(embed.footer.text))
  }
  for (const file of message.attachments ?? []) lines.push(`  attachment: ${file.filename} ${file.url}`)
  const buttons = buttonsOf(message)
  if (buttons.length) lines.push('  buttons: ' + buttons.map((item, index) => describeButton(item, index + 1)).join('  '))
  if (message.author?.id !== settings.WAYMARK_BOT_ID && !message.content && !(message.embeds ?? []).length && !(message.attachments ?? []).length && !emptyWarning) {
    emptyWarning = true
    lines.push('  (empty: Discord hides other apps\' message content from a bot without the Message Content intent. Switch it on for the reader persona in the developer portal.)')
  }
  return lines.join('\n')
}

// ------------------------------------------------------------------ args

function parse(args, valueFlags, switchFlags = []) {
  const positional = []
  const flags = {}
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg.startsWith('--') && valueFlags.includes(arg.slice(2))) {
      if (i + 1 >= args.length) die(`${arg} needs a value.`)
      flags[arg.slice(2)] = args[++i]
    } else if (arg.startsWith('--') && switchFlags.includes(arg.slice(2))) flags[arg.slice(2)] = true
    else positional.push(arg)
  }
  return { positional, flags }
}

function pattern(text) {
  const slashed = /^\/(.+)\/([a-z]*)$/s.exec(text)
  try {
    return slashed ? new RegExp(slashed[1], slashed[2].includes('i') ? slashed[2] : slashed[2] + 'i') : new RegExp(text, 'i')
  } catch {
    return die(`"${text}" is not a valid regular expression.`)
  }
}

// ------------------------------------------------------------------ commands: Discord

async function say(args) {
  const { positional, flags } = parse(args, ['reply'])
  const [name, ...words] = positional
  const found = persona(name)
  if (!found.botToken) die(`No ${keyOf(found.name)} in ${envPath}, so ${found.name} cannot post.`)
  let text = words.join(' ')
  if (!text.trim()) die('Say what? say <name> "<text>" [--reply <messageId>]')
  text = text.replace(/@waymark\b/gi, `<@${botId()}>`)
  if (text.length > 2000) die('Discord messages are at most 2000 characters.')
  const sent = await discordCall(found.botToken, 'POST', `/channels/${channelId()}/messages`, {
    content: text,
    // Never ping real people from a test: mentions render as text, and the bot's own mention still reaches the gateway.
    allowed_mentions: { parse: [], replied_user: false },
    ...(flags.reply ? { message_reference: { message_id: flags.reply, channel_id: channelId(), fail_if_not_exists: false } } : {}),
  })
  console.log(`sent ${found.name} message ${sent.id}${flags.reply ? ` (reply to ${flags.reply})` : ''}`)
}

async function fetchMessages(token, limit) {
  const found = await discordCall(token, 'GET', `/channels/${channelId()}/messages?limit=${limit}`)
  return found.reverse()
}

async function channel(args) {
  const { flags } = parse(args, ['last', 'as'])
  const limit = Math.min(Math.max(Number(flags.last ?? 10) || 10, 1), 100)
  const messages = await fetchMessages(readerToken(flags.as), limit)
  console.log(messages.length ? messages.map(render).join('\n') : '(no messages)')
}

const signature = message => JSON.stringify([message.content, message.embeds, message.components, message.edited_timestamp])
const searchable = message => [message.content, ...(message.embeds ?? []).flatMap(embed => [embed.title, embed.description])].filter(Boolean).join('\n')

async function waitFor(args) {
  const { positional, flags } = parse(args, ['timeout', 'as'], ['existing'])
  if (!positional[0]) die('wait-for <regex> [--timeout s] [--existing]')
  const regex = pattern(positional.join(' '))
  const timeout = Number(flags.timeout ?? 120) * 1000
  const token = readerToken(flags.as)
  const fromWaymark = message => message.author?.id === botId()
  const seen = new Map((await fetchMessages(token, 50)).map(message => [message.id, signature(message)]))
  if (flags.existing) seen.clear()
  const end = Date.now() + timeout
  for (;;) {
    for (const message of await fetchMessages(token, 50)) {
      if (!fromWaymark(message) || seen.get(message.id) === signature(message)) continue
      seen.set(message.id, signature(message))
      if (regex.test(searchable(message))) {
        console.log('matched:\n' + render(message))
        return
      }
    }
    if (Date.now() > end) die(`timed out after ${timeout / 1000}s waiting for /${regex.source}/ from Waymark. Run \`channel\` to see what is there.`, 1)
    await sleep(2500)
  }
}

// ------------------------------------------------------------------ commands: Waymark API

async function waymark(found, method, path, body, key) {
  if (!found.session) die(`${found.name} has no Waymark session. Run seed-personas.ts for this persona.`)
  if (found.session.expiresAt && found.session.expiresAt < Date.now()) die(`${found.name}'s session expired ${new Date(found.session.expiresAt).toISOString()}. Re-run seed-personas.ts.`)
  const url = baseUrl() + (path.startsWith('/api/') ? path : '/api/v1' + (path.startsWith('/') ? path : '/' + path))
  let response
  try {
    response = await fetch(url, {
      method, signal: AbortSignal.timeout(60_000),
      headers: {
        Authorization: 'Bearer ' + found.session.accessToken, Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(method === 'POST' ? { 'Idempotency-Key': key ?? randomUUID() } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch (error) {
    return die(scrub(`Cannot reach Waymark at ${baseUrl()} (${error.cause?.code ?? error.message}).`), 1)
  }
  const text = await response.text()
  let data = text
  try { data = text ? JSON.parse(text) : null } catch { /* leave as text */ }
  return { status: response.status, data, ok: response.ok }
}

const withTrip = path => path.replace(/\{trip\}/g, () => tripId())

async function api(args) {
  const { positional, flags } = parse(args, ['key', 'max'], ['raw'])
  const [name, method, path, json] = positional
  if (!name || !method || !path) die('api <name> <METHOD> <path> [json]   e.g. api alex GET /trips/{trip}')
  let body
  if (json !== undefined) {
    try { body = JSON.parse(json) } catch { die('The JSON body is not valid JSON.') }
  }
  const result = await waymark(persona(name), method.toUpperCase(), withTrip(path), body, flags.key)
  const text = typeof result.data === 'string' ? result.data : JSON.stringify(result.data, null, 2)
  const max = flags.raw ? Infinity : Number(flags.max ?? 6000)
  console.log(`HTTP ${result.status}`)
  console.log(text.length > max ? text.slice(0, max) + `\n… (${text.length - max} more characters; --raw or --max N)` : text)
  if (!result.ok) process.exit(1)
}

const names = (view, ids) => ids.map(id => view.members?.find(member => member.id === id)?.name ?? view.formerMembers?.find(member => member.id === id)?.name ?? id).join(', ') || '-'

function summarizeTrip(view) {
  const out = []
  out.push(`trip ${view.trip.id} "${view.trip.name}" ${view.trip.firstDate}..${view.trip.lastDate} ${view.trip.timezone}  channel ${view.trip.channelId}${view.trip.archived ? '  ARCHIVED' : ''}`)
  out.push(`members: ${view.members.map(member => `${member.name} (${member.id})`).join(', ')}`)
  out.push(`collection: ${view.collection}${view.scope ? ' scope ' + JSON.stringify(view.scope) : ''}  memoryRevision ${view.memory.revision}  planVersion ${view.accepted?.version ?? 0}`)
  out.push(`places (${view.memory.candidates.length}):`)
  for (const candidate of view.memory.candidates) {
    const votes = candidate.votes.map(vote => `${names(view, [vote.memberId])}=${vote.value}`).join(' ')
    out.push(`  ${candidate.id} [${candidate.state}] ${candidate.label}${candidate.place ? ` -> ${candidate.place.name}` : ''}${votes ? '  votes: ' + votes : ''}${candidate.choices?.length && candidate.state === 'unresolved' ? `  (${candidate.choices.length} possible)` : ''}`)
  }
  out.push(`summaries (${view.memory.summaries.length}):`)
  for (const summary of view.memory.summaries) {
    out.push(`  ${summary.id} ${summary.messageCount} messages, ${summary.notes.length} notes, last ${summary.lastAt}`)
    if (summary.poll) {
      out.push(`    poll ${summary.poll.id} "${oneLine(summary.poll.question)}"`)
      for (const option of summary.poll.options) out.push(`      ${option.id} "${oneLine(option.label)}" voters: ${names(view, option.voterIds)}`)
    }
  }
  out.push(`pending changes (${view.pending.length}):`)
  for (const proposal of view.pending) out.push(`  ${proposal.id} base v${proposal.base.planVersion}: ${proposal.differences.slice(0, 4).map(oneLine).join('; ') || '(no difference text)'}`)
  if (view.accepted) out.push(`accepted plan v${view.accepted.version}, confirmed by: ${names(view, view.accepted.confirmedBy)}`)
  else out.push('accepted plan: none yet')
  return out.join('\n')
}

async function getView(found) {
  const result = await waymark(found, 'GET', `/trips/${tripId()}`)
  if (!result.ok) die(`GET trip -> HTTP ${result.status}: ${JSON.stringify(result.data)}`, 1)
  return result.data
}

async function tripCommand(args) {
  const { positional, flags } = parse(args, [], ['json'])
  const view = await getView(persona(positional[0]))
  console.log(flags.json ? JSON.stringify(view, null, 2) : summarizeTrip(view))
}

function listPersonas() {
  const { personas, path, tripId: trip } = sessions()
  console.log(`config ${envPath}${existsSync(envPath) ? '' : ' (missing)'}; sessions ${path}${personas.length ? '' : ' (none)'}; trip ${settings.WAYMARK_TRIP_ID || trip || '?'}`)
  const all = new Set([...personas.map(item => item.name.toLowerCase()), ...botTokens().map(item => item.toLowerCase())])
  for (const lower of all) {
    const session = personas.find(item => item.name.toLowerCase() === lower)
    const hasBot = botTokens().some(item => item.toLowerCase() === lower)
    const expires = session?.expiresAt ? (session.expiresAt < Date.now() ? 'EXPIRED' : 'expires ' + new Date(session.expiresAt).toISOString()) : 'no session'
    console.log(`${session?.name ?? lower}\tmember ${session?.memberId ?? '?'}\tbot token ${hasBot ? 'yes' : 'NO'}\t${expires}`)
  }
}

// ------------------------------------------------------------------ act: card buttons -> API commands

const reactionNames = { heart: 'heart', 'must go': 'heart', check: 'check', 'want to': 'check', minus: 'minus', 'no opinion': 'minus', cross: 'cross', skip: 'cross' }
const emojiOf = { '❤️': 'heart', '❤': 'heart', '✅': 'check', '➖': 'minus', '❌': 'cross' }

function pickButton(message, query) {
  const buttons = buttonsOf(message)
  if (!buttons.length) die(`Message ${message.id} has no buttons.`)
  const lower = query.toLowerCase()
  let hits
  if (/^#\d+$/.test(query)) hits = [buttons[Number(query.slice(1)) - 1]].filter(Boolean)
  else if (/^\/.+\/[a-z]*$/.test(query)) { const regex = pattern(query); hits = buttons.filter(item => regex.test([item.label, item.emoji?.name, item.custom_id].filter(Boolean).join(' '))) }
  else {
    const same = buttons.filter(item => item.custom_id === query || item.label?.toLowerCase() === lower || (item.emoji && item.label?.replace(/\s+\d+$/, '').toLowerCase() === lower) || item.emoji?.name === query || (item.custom_id && item.custom_id.split(':')[2] === lower))
    const alias = reactionNames[lower]
    hits = same.length ? same : alias ? buttons.filter(item => item.custom_id?.startsWith('wm:place:' + alias + ':')) : buttons.filter(item => item.label?.toLowerCase().includes(lower))
  }
  if (hits.length !== 1) {
    die(`${hits.length ? 'Ambiguous' : 'No'} button "${query}" on ${message.id}. Buttons: ${buttons.map((item, index) => describeButton(item, index + 1)).join('  ')}`)
  }
  return hits[0]
}

const human = (button, why, alternative) => ({ human: true, text: `needs a human click: [${button.label ?? button.emoji?.name}] ${why}${alternative ? '\n  alternative: ' + alternative : ''}` })

// Builds what a button would do. `view` is a fresh trip view; `build` receives the newest view so a stale retry can rebuild.
async function plan(button, found, flags, view) {
  if (button.url) return { human: true, text: `link button, nothing to run: ${button.url}` }
  const [wm, kind, action, trip, target] = String(button.custom_id ?? '').split(':')
  if (wm !== 'wm' || !kind) return human(button, 'is not a Waymark button')
  const me = found.session.memberId
  const edit = (edit) => ({ summary: edit.kind, build: v => ({ kind: 'edit_memory', memoryRevision: v.memory.revision, edit }) })
  const base = v => ({ planVersion: v.accepted?.version ?? 0, memoryRevision: v.memory.revision })
  if (trip && trip !== view.trip.id) die(`This button is for trip ${trip}, not ${view.trip.id}.`)
  switch (`${kind}:${action}`) {
    case 'place:heart': case 'place:check': case 'place:minus': case 'place:cross': {
      const candidate = view.memory.candidates.find(item => item.id === target) ?? die(`No place ${target} in the trip.`)
      if (candidate.state !== 'resolved') die(`${candidate.label} is ${candidate.state}: the card no longer takes reactions.`)
      const mine = candidate.votes.find(vote => vote.memberId === me)?.value
      const next = mine === action ? null : action
      return { ...edit({ kind: 'vote', candidateId: candidate.id, value: next }), note: `${found.name} ${next ? 'reacts ' + next : 'clears the reaction'} on "${candidate.label}" (was ${mine ?? 'none'})` }
    }
    case 'poll:vote': {
      const summary = view.memory.summaries.find(item => item.poll?.options.some(option => option.id === target)) ?? die(`No poll option ${target} in the trip.`)
      const option = summary.poll.options.find(item => item.id === target)
      const next = option.voterIds.includes(me) ? null : option.id
      return { ...edit({ kind: 'vote_option', summaryId: summary.id, pollId: summary.poll.id, optionId: next }), note: `${found.name} ${next ? 'votes' : 'clears the vote for'} "${oneLine(option.label)}"` }
    }
    case 'clarify:skip':
      return { ...edit({ kind: 'exclude', candidateId: target }), note: `${found.name} skips candidate ${target} ("Not this time")` }
    case 'clarify:add': {
      const candidate = view.memory.candidates.find(item => item.id === target)
      if (!flags.query) return human(button, 'opens a search dialog', `act ${found.name} <messageId> "${button.label}" --query "<venue and area>" searches and saves the first match (the same two steps as the dialog plus Add to shortlist)`)
      const places = await searchPlaces(found, flags.query)
      if (!places.length) die(`No place found for "${flags.query}".`)
      return { ...edit({ kind: 'resolve', candidateId: target, placeId: places[0].id }), note: `${found.name} adds "${places[0].name}"${places[0].address ? ' (' + places[0].address + ')' : ''} for ${candidate?.label ?? target}; ${places.length - 1} other match(es): ${places.slice(1, 4).map(place => place.name).join('; ') || '-'}` }
    }
    case 'clarify:accept':
      return human(button, 'the place found in the dialog lives only in the bot\'s memory', `use "Add place" with --query instead`)
    case 'clarify:find': case 'clarify:pick':
      return human(button, 'belongs to a private dialog or list that bots cannot open')
    case 'scope:now': return { summary: 'collect', note: `${found.name} chooses From now on`, build: () => ({ kind: 'collect', scope: { mode: 'from_now' } }) }
    case 'scope:history': return { summary: 'collect', note: `${found.name} chooses Include earlier messages`, build: () => ({ kind: 'collect', scope: { mode: 'history' } }) }
    case 'scope:later': case 'scope:change':
      return human(button, 'only changes how the card is drawn; nothing is stored on the trip')
    case 'scope:all': return { summary: 'summarize', note: `${found.name} asks for All earlier`, build: () => ({ kind: 'summarize', range: { mode: 'all_earlier' } }) }
    case 'scope:reply': return { summary: 'summarize', note: `${found.name} asks for From reply`, build: () => ({ kind: 'summarize', range: { mode: 'from_reply', messageId: target } }) }
    case 'scope:here': return { summary: 'summarize', note: `${found.name} asks for Since last summary`, build: v => ({ kind: 'summarize', range: sinceLast(v) }) }
    case 'summary:plan': return { summary: 'plan', note: `${found.name} asks for a plan (Generate plan)`, build: v => ({ kind: 'plan', base: base(v), request: { kind: 'draft' } }) }
    case 'summary:memory': return human(button, 'only records on the card that nobody wants a plan; nothing is stored on the trip')
    case 'generate:retry': return { summary: 'plan', note: `${found.name} retries the plan`, build: v => ({ kind: 'plan', base: base(v), request: { kind: 'draft' } }) }
    case 'generate:answer': {
      const jobId = flags.job ?? await clarifyingJob(found, target)
      if (!jobId) return human(button, 'the question\'s job id is not in the shared chat', `pass --job <jobId> (from GET /trips/{trip}/chat)`)
      return { summary: 'answer', note: `${found.name} answers option ${target} for job ${jobId}`, build: () => ({ kind: 'answer', jobId, optionId: target }) }
    }
    case 'generate:edit': {
      if (!flags.text) return human(button, 'opens an edit dialog', `act ${found.name} <messageId> "${button.label}" --text "<what to change>" sends the revise request the dialog would`)
      return { summary: 'plan', note: `${found.name} asks to revise proposal ${target}: ${flags.text}`, build: v => ({ kind: 'plan', base: base(v), request: { kind: 'revise', instruction: flags.text }, replacesProposalId: target }) }
    }
    case 'generate:revise': return human(button, 'is the submit of a private dialog')
    case 'review:apply': case 'review:reject':
      return { summary: 'decide', note: `${found.name} ${action === 'apply' ? 'applies' : 'keeps the original, rejecting'} proposal ${target}`, build: () => ({ kind: 'decide', proposalId: target, action }) }
    case 'review:version': case 'review:confirm':
      return { summary: 'confirm', note: `${found.name} confirms plan version ${target}`, build: () => ({ kind: 'confirm', planVersion: Number(target) }) }
    case 'review:unconfirm':
      return { summary: 'unconfirm', note: `${found.name} withdraws the confirmation of version ${target}`, build: () => ({ kind: 'unconfirm', planVersion: Number(target) }) }
    case 'review:finish':
      if (flags.api) return { summary: 'pause', note: `${found.name} saves and finishes (pauses collection)`, build: () => ({ kind: 'pause' }) }
      return human(button, 'opens a private Save & finish dialog', `act ${found.name} <messageId> "${button.label}" --api runs the command the dialog's Save button runs ({"kind":"pause"}: stops collecting)`)
    case 'review:save': case 'review:cancel':
      return human(button, 'belongs to a private dialog that bots cannot open')
    case 'review:download':
      return human(button, 'answers privately with a signed link', `api ${found.name} GET /trips/{trip}/calendar.ics?version=${target}`)
    default: return human(button, `has no known API equivalent (${button.custom_id})`)
  }
}

function sinceLast(view) {
  const newest = view.memory.summaries.reduce((max, summary) => { const at = Date.parse(summary.lastAt); return Number.isFinite(at) && (max === null || at > max) ? at : max }, null)
  if (newest === null) return { mode: 'all_earlier' }
  const next = view.memory.sources.filter(source => !source.deleted && source.origin !== 'app' && Date.parse(source.at) > newest).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0]
  return next ? { mode: 'from_here', messageId: next.id } : { mode: 'all_earlier' }
}

async function searchPlaces(found, query) {
  const result = await waymark(found, 'GET', `/trips/${tripId()}/places/search?q=${encodeURIComponent(query)}`)
  if (!result.ok) die(`Place search -> HTTP ${result.status}: ${JSON.stringify(result.data)}`, 1)
  return Array.isArray(result.data) ? result.data : []
}

// The AI chat records each question with its options and job, which the card's button does not carry.
async function clarifyingJob(found, optionId) {
  const result = await waymark(found, 'GET', `/trips/${tripId()}/chat?limit=100`)
  if (!result.ok) return null
  return result.data.entries?.filter(entry => entry.kind === 'clarify' && entry.options?.some(option => option.id === optionId)).at(-1)?.jobId ?? null
}

async function act(args) {
  const { positional, flags } = parse(args, ['query', 'text', 'job'], ['api'])
  const [name, messageId, ...labelWords] = positional
  const query = labelWords.join(' ')
  if (!name || !messageId || !query) die('act <name> <messageId> <button label | #n | /regex/ | custom_id> [--query T] [--text T] [--job J] [--api]')
  const found = persona(name)
  if (!found.session) die(`${found.name} has no Waymark session. Run seed-personas.ts.`)
  const message = await discordCall(readerToken(), 'GET', `/channels/${channelId()}/messages/${messageId}`)
  const button = pickButton(message, query)
  let view = await getView(found)
  const chosen = await plan(button, found, flags, view)
  if (chosen.human) {
    console.log(chosen.text)
    process.exit(1)
  }
  const key = randomUUID()
  let command = chosen.build(view)
  let result = await waymark(found, 'POST', `/trips/${tripId()}/commands`, command, key)
  if (result.status === 409 && result.data?.error?.code === 'STALE_BASE') {
    view = await getView(found)
    command = chosen.build(view)
    result = await waymark(found, 'POST', `/trips/${tripId()}/commands`, command, randomUUID())
  }
  if (!result.ok) {
    console.log(`failed: ${chosen.note}\n  HTTP ${result.status} ${result.data?.error?.code ?? ''} ${result.data?.error?.message ?? JSON.stringify(result.data)}`)
    process.exit(1)
  }
  console.log(`done: ${chosen.note}\n  command ${JSON.stringify(command)}`)
  if (result.data?.jobId) console.log(`  started job ${result.data.jobId}; follow it with: wait-for "<card title>"   or   api ${found.name} GET /trips/{trip}/jobs/${result.data.jobId}`)
  console.log('  note: the card in Discord is NOT redrawn by an API action (only a Discord click or a finished job redraws it). Check the outcome with `trip` rather than the card.')
}

// ------------------------------------------------------------------ main

const [command, ...rest] = process.argv.slice(2)
try {
  switch (command) {
    case 'say': await say(rest); break
    case 'channel': await channel(rest); break
    case 'wait-for': await waitFor(rest); break
    case 'api': await api(rest); break
    case 'trip': await tripCommand(rest); break
    case 'act': await act(rest); break
    case 'personas': listPersonas(); break
    case undefined: case 'help': case '--help': process.stdout.write(help); break
    default: die(`Unknown command "${command}".\n${help}`)
  }
} catch (error) {
  die(scrub(error?.stack ?? error), 1)
}
