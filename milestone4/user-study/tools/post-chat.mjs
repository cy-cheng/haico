#!/usr/bin/env node
// Posts the friends' scripted chat for the day (chat.messages, 14 per day), in order, as Mia, Ben and Chloe into the channel of the
// persona env file. Run it while preparing, before the participant sits down: steps 4.1 to 4.3 start with the chat already there.
//   node post-chat.mjs --scenario ../scenarios/taipei-day1.json --env /path/to/.env.personas [--pace-ms 1500] [--way waymark|claude] [--from N] [--dry-run]
// waymark channel (the env file has WAYMARK_URL): collection is switched on first ("From now on", through the API as Mia, the same command the
// scope card's button runs), so Waymark reads the messages. claude channel: Waymark is not there, nothing but Discord is used.
import { flags, loadScenario, openPersonas, run, sleep, UsageError, wayOf } from './lib/study.mjs'

const usage = `post-chat.mjs --scenario <file> --env <persona env file> [--pace-ms 1500] [--way waymark|claude] [--from N] [--dry-run]
  --way         default: waymark when the env file has WAYMARK_URL, else claude
  --from N      continue from message number N (after an interruption; earlier messages are not posted again)
  --dry-run     print what would be posted, post nothing`

await run(usage, async () => {
  const options = flags(process.argv.slice(2), {
    scenario: { type: 'string' }, env: { type: 'string' }, 'pace-ms': { type: 'string', default: '1500' }, way: { type: 'string' },
    from: { type: 'string', default: '1' }, 'dry-run': { type: 'boolean', default: false },
  }, usage)
  const scenario = loadScenario(options.scenario)
  const personas = openPersonas(options.env)
  const way = wayOf(options.way, personas)
  const pace = Number(options['pace-ms'])
  if (!(pace >= 0)) throw new UsageError('--pace-ms must be a number of milliseconds.')
  const from = Number(options.from)
  const messages = [...scenario.chat.messages].sort((a, b) => a.n - b.n).filter(message => message.n >= from)
  if (!messages.length) throw new UsageError('No messages to post (check --from).')
  const senders = [...new Set(messages.map(message => message.from))]
  const missing = senders.filter(name => !personas.settings[`PERSONA_${name.toUpperCase()}_TOKEN`])
  if (missing.length) throw new UsageError(`${personas.path} has no PERSONA_<NAME>_TOKEN for: ${missing.join(', ')}.`)
  console.log(`${scenario.id} ${scenario.city}, ${way}: ${messages.length} messages from ${senders.join(', ')}, ${pace} ms apart.${options['dry-run'] ? ' (dry run)' : ''}`)

  if (way === 'waymark' && !options['dry-run']) {
    if (!personas.hasApi()) throw new UsageError('The waymark channel needs WAYMARK_URL, the persona sessions and the trip in the env file.')
    const asker = senders[0]
    const view = await personas.view(asker)
    if (view.collection !== 'active') {
      await personas.command(asker, () => ({ kind: 'collect', scope: { mode: 'from_now' } }))
      console.log(`Collection was ${view.collection}; it is now on (From now on).`)
    } else console.log('Collection is already on.')
  }

  const started = Date.now()
  for (const message of messages) {
    if (options['dry-run']) console.log(`#${message.n} ${message.from}: ${message.text}`)
    else {
      const id = await personas.say(message.from, message.text)
      console.log(`posted ${String(message.n).padStart(2)}/${scenario.chat.messages.length} ${message.from}${id ? ' ' + id : ''}`)
      if (message !== messages.at(-1)) await sleep(pace)
    }
  }
  console.log(`Done in ${Math.round((Date.now() - started) / 1000)} s.${way === 'waymark' ? ' Waymark now reads the messages and posts place cards; run vote.mjs when they are there.' : ''}`)
})
