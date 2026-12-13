#!/usr/bin/env node
// REHEARSAL / TEST HELPER. Lets the session tools run against the Discord simulator (milestone3/tools/discord-sim) instead of real Discord.
// It starts a tiny fake Discord REST endpoint (only "post a message") that forwards persona-cli's `say` to the simulator's control API, and writes
// a persona env file and a sessions file for the simulator's members (needs the simulator started with --api-port). It never contacts Discord.
//   node dev/sim-bridge.mjs --sim http://127.0.0.1:4100 --out /some/dir [--port 4300]
// then:  node post-chat.mjs --scenario ... --env /some/dir/env.personas
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flags, run, UsageError } from '../lib/study.mjs'

const usage = 'sim-bridge.mjs --sim http://127.0.0.1:4100 --out <dir> [--port 4300]   (the simulator must run with --api-port)'

await run(usage, async () => {
  const options = flags(process.argv.slice(2), { sim: { type: 'string', default: 'http://127.0.0.1:4100' }, out: { type: 'string' }, port: { type: 'string', default: '4300' } }, usage)
  if (!options.out) throw new UsageError('--out <dir> is required.')
  const sim = options.sim.replace(/\/+$/, '')
  const out = resolve(options.out)
  mkdirSync(out, { recursive: true })
  const health = await fetch(sim + '/health').then(response => response.json()).catch(() => null)
  if (!health) throw new Error(`The simulator is not answering at ${sim}.`)

  const channel = (await fetch(sim + '/channel.json').then(response => response.json())).channel
  const botId = (await fetch(sim + '/channel.json').then(response => response.json())).bot.id
  const keys = ['mia', 'ben', 'chloe', 'alex']
  const personas = []
  let tripId, origin
  for (const key of keys) {
    const info = await fetch(`${sim}/session?as=${key}`).then(response => response.json())
    if (!info.ok || !info.origin) throw new Error(`No API session for ${key}: start the simulator with --api-port.`)
    tripId = info.tripId
    origin = info.origin
    const trip = await fetch(`${sim}/trip?as=${key}`).then(response => response.json())
    const member = (trip.members ?? []).find(item => item.name.toLowerCase() === key)
    personas.push({ name: info.name, memberId: member?.id ?? key, accessToken: info.session.accessToken, expiresAt: info.session.expiresAt })
  }
  const sessions = resolve(out, 'personas.json')
  writeFileSync(sessions, JSON.stringify({ tripId, channelId: channel.id, createdAt: new Date().toISOString(), personas }, null, 2) + '\n', { mode: 0o600 })
  const port = Number(options.port)
  const env = resolve(out, 'env.personas')
  writeFileSync(env, [
    `DISCORD_CHANNEL_ID=${channel.id}`, `WAYMARK_URL=${origin}`, `WAYMARK_BOT_ID=${botId}`, `PERSONAS_FILE=${sessions}`, `WAYMARK_TRIP_ID=${tripId}`,
    `PERSONA_DISCORD_API=http://127.0.0.1:${port}/api/v10`,
    ...keys.slice(0, 3).map(key => `PERSONA_${key.toUpperCase()}_TOKEN=sim-bridge-token-${key}`),
  ].join('\n') + '\n', { mode: 0o600 })

  const server = createServer((req, res) => {
    void (async () => {
      const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
      const match = /^\/api\/v10\/channels\/(\d+)\/messages$/.exec(req.url ?? '')
      const key = /^Bot sim-bridge-token-(\w+)$/.exec(req.headers.authorization ?? '')?.[1]
      if (req.method !== 'POST' || !match || !key) return send(404, { message: 'The bridge only fakes POST /channels/{id}/messages.' })
      let body = ''
      for await (const chunk of req) body += chunk
      const text = String(JSON.parse(body).content ?? '').split(`<@${botId}>`).join('@Waymark')
      const result = await fetch(sim + '/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ as: key, text }) }).then(response => response.json())
      if (!result.ok) return send(400, { message: result.error ?? 'sim refused' })
      return send(200, { id: String(result.messageId) })
    })().catch(error => { res.writeHead(500); res.end(String(error)) })
  })
  await new Promise(done => server.listen(port, '127.0.0.1', done))
  console.log(`Bridge on http://127.0.0.1:${port}; persona env file: ${env}`)
  console.log(`Trip ${tripId}, API ${origin}. Ctrl-C to stop.`)
})
