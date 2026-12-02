#!/usr/bin/env node
// Command-line wrapper for the Discord sim's control API. Usage: ./sim-cli.sh help
// The sim must be running (see README.md). SIM_URL overrides the address (default http://127.0.0.1:4100).
const base = process.env.SIM_URL ?? `http://127.0.0.1:${process.env.SIM_PORT ?? 4100}`

const help = `Discord sim CLI. Members: the sim's cast (see --cast; the first is the organizer).

  say <member> <text...> [--reply <messageId>] [--mention] [--attach <url>]...   post a message ("@Waymark" in text mentions the bot)
  press <member> <messageId> <button> [--field key=value]...                    click a button (label, custom_id or /regex/)
  submit <member> <messageId> [customId] --field key=value ...                  submit a dialog the last press opened
  settle [timeoutMs]                                                            wait for queue + bot to go quiet (default 180000)
  channel [--last N] [--as member] [--json]                                     read the channel (with private replies)
  trip [member]                                                                 TripView from the real HTTP API
  transcript                                                                    raw transcript JSON
  log                                                                           errors the bot logged
  health                                                                        is it up?
  stop                                                                          finish, write transcript, exit
`

async function call(method, path, body) {
  let response
  try {
    response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(900_000) })
  } catch (error) {
    console.error(`Cannot reach the sim at ${base} (${error.cause?.code ?? error.message}). Is it running?`)
    process.exit(2)
  }
  const type = response.headers.get('content-type') ?? ''
  const text = await response.text()
  if (type.includes('json')) return { status: response.status, data: JSON.parse(text) }
  return { status: response.status, text }
}

function show({ status, data, text }, raw) {
  if (text !== undefined) { process.stdout.write(text); return status < 400 ? 0 : 1 }
  if (!raw && typeof data.text === 'string') {
    process.stdout.write(data.text.trimEnd() + '\n')
    if (data.modal) process.stdout.write(`(modal: ${JSON.stringify(data.modal)})\n`)
  } else process.stdout.write(JSON.stringify(data, null, 2) + '\n')
  return status < 400 && data.ok !== false ? 0 : 1
}

// Splits "--flag value" options from positional words; --mention is a switch, --field and --attach repeat.
function parse(args) {
  const positional = []
  const flags = { field: {}, attach: [] }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--mention') flags.mention = true
    else if (arg === '--json') flags.json = true
    else if (arg === '--reply') flags.reply = args[++i]
    else if (arg === '--last') flags.last = args[++i]
    else if (arg === '--as') flags.as = args[++i]
    else if (arg === '--attach') flags.attach.push(args[++i])
    else if (arg === '--field') {
      const pair = args[++i] ?? ''
      const at = pair.indexOf('=')
      if (at < 1) { console.error('--field needs key=value'); process.exit(2) }
      flags.field[pair.slice(0, at)] = pair.slice(at + 1)
    } else positional.push(arg)
  }
  return { positional, flags }
}

const [command, ...rest] = process.argv.slice(2)
const { positional, flags } = parse(rest)
const need = (count, usage) => { if (positional.length < count) { console.error('Usage: ' + usage); process.exit(2) } }
let result
switch (command) {
  case 'say':
    need(2, 'say <member> <text...> [--reply id] [--mention]')
    result = await call('POST', '/say', { as: positional[0], text: positional.slice(1).join(' '), ...(flags.reply ? { replyTo: flags.reply } : {}), ...(flags.mention ? { mentionBot: true } : {}), ...(flags.attach.length ? { attachments: flags.attach } : {}) })
    break
  case 'press':
    need(3, 'press <member> <messageId> <button> [--field key=value]...')
    result = await call('POST', '/press', { as: positional[0], messageId: positional[1], button: positional.slice(2).join(' '), ...(Object.keys(flags.field).length ? { fields: flags.field } : {}) })
    break
  case 'submit':
    need(2, 'submit <member> <messageId> [customId] --field key=value')
    result = await call('POST', '/submit', { as: positional[0], messageId: positional[1], ...(positional[2] ? { customId: positional[2] } : {}), fields: flags.field })
    break
  case 'settle':
    result = await call('POST', '/settle', positional[0] ? { timeoutMs: Number(positional[0]) } : {})
    break
  case 'channel': {
    const query = new URLSearchParams()
    if (flags.last) query.set('last', flags.last)
    if (flags.as) query.set('as', flags.as)
    result = await call('GET', `/channel${flags.json ? '.json' : ''}${query.size ? '?' + query : ''}`)
    break
  }
  case 'trip': result = await call('GET', '/trip' + (positional[0] ? `?as=${positional[0]}` : '')); break
  case 'transcript': result = await call('GET', '/transcript'); break
  case 'log': result = await call('GET', '/log'); break
  case 'health': result = await call('GET', '/health'); break
  case 'stop': result = await call('POST', '/stop'); break
  default:
    process.stdout.write(help)
    process.exit(command && command !== 'help' ? 2 : 0)
}
process.exit(show(result, flags.json))
