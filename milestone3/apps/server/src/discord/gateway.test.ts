import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { Client } from 'discord.js'
import { loadConfig } from '../config.js'
import { TripError } from '../review/service.js'
import { startDiscordBot, toIncoming } from './bot.js'
import { createCardAdapter } from './card-adapter.js'
import {
  alex, appOrigin, channelId, demoView, fakeTransport, fakeTrips, guildId, idOf, snowflake, tripId,
} from './card-test-support.js'
import { createMessageHandler, linksIn, sourceFromMessage, type IncomingMessage } from './messages.js'
import { createDiscordTransport } from './transport.js'

const botId = '123456789012345678'

function incoming(overrides: Partial<IncomingMessage> = {}): IncomingMessage {
  return {
    id: '600000000000000020', channelId, guildId, authorId: 'mia', fromBot: false, content: 'hello', createdAt: '2026-11-18T11:14:00Z',
    url: `https://discord.com/channels/${guildId}/${channelId}/600000000000000020`, mentionsBot: false, replyToMessageId: null,
    attachments: [], embeds: [], ...overrides,
  }
}

test('a shared Reel becomes a Discord Source with the post, the jump link and its links as media', () => {
  const { source, media } = sourceFromMessage(incoming({
    content: 'How about this for lunch? https://www.instagram.com/reel/C9x2kQ/?igsh=1), and https://example.com/menu.',
    attachments: [{ url: 'https://cdn.example.test/a.png', contentType: 'image/png' }, { url: 'https://cdn.example.test/a.pdf', contentType: 'application/pdf' }],
    embeds: [{ url: 'https://www.instagram.com/reel/C9x2kQ/?igsh=1', author: 'taipei.eats', thumbnailUrl: 'https://img.example.test/t.jpg' }],
  }), 'mia')
  assert.deepEqual(source, {
    id: '600000000000000020', authorId: 'mia', text: 'How about this for lunch? https://www.instagram.com/reel/C9x2kQ/?igsh=1), and https://example.com/menu.',
    url: `https://discord.com/channels/${guildId}/${channelId}/600000000000000020`, at: '2026-11-18T11:14:00.000Z', origin: 'discord',
    sharedPost: { url: 'https://www.instagram.com/reel/C9x2kQ/?igsh=1', platform: 'Instagram Reel', author: 'taipei.eats', thumbnailUrl: 'https://img.example.test/t.jpg' },
  })
  assert.deepEqual(media, [
    { kind: 'link', url: 'https://www.instagram.com/reel/C9x2kQ/?igsh=1' }, { kind: 'link', url: 'https://example.com/menu' },
    { kind: 'image', url: 'https://cdn.example.test/a.png' },
  ])
  assert.deepEqual(linksIn('see <https://a.example/x> and not-a-link http://'), ['https://a.example/x'])
  assert.equal(sourceFromMessage(incoming({ content: 'no links here' }), 'mia').source.sharedPost, undefined)
})

test('Discord\'s preview text is kept with its link, and a Google Maps link is a shared post of its own', () => {
  const maps = 'https://maps.app.goo.gl/AbC123xyz'
  const reel = 'https://www.instagram.com/reel/C9x2kQ/'
  const { source, media } = sourceFromMessage(incoming({
    content: `${maps} then ${reel} and https://www.google.com/search?q=ramen`,
    embeds: [
      { url: reel, author: 'taipei.eats', title: '  Night   market\ncrawl ', description: 'x'.repeat(2000), siteName: 'Instagram' },
      { url: maps, title: null, description: null }, { title: 'No URL, no link', url: null },
    ],
  }), 'mia')
  assert.equal(source.sharedPost?.platform, 'Google Maps')
  assert.equal(source.sharedPost?.url, maps)
  assert.deepEqual(media[0], { kind: 'link', url: maps })
  assert.deepEqual(media[1], { kind: 'link', url: reel, title: 'Night market crawl', description: 'x'.repeat(1000), siteName: 'Instagram' })
  assert.deepEqual(media[2], { kind: 'link', url: 'https://www.google.com/search?q=ramen' })
  for (const link of ['https://www.google.com/maps/place/Taipei+101/@25.03,121.56,17z', 'https://goo.gl/maps/xyz', 'https://g.co/kgs/abc']) {
    assert.equal(sourceFromMessage(incoming({ content: link }), 'mia').source.sharedPost?.platform, 'Google Maps', link)
  }
  assert.equal(sourceFromMessage(incoming({ content: 'https://www.google.com/search?q=ramen' }), 'mia').source.sharedPost, undefined)
  const raw = toIncoming({
    id: '1', channelId, guildId, content: 'x', createdTimestamp: 1, url: 'u', system: false, author: { id: 'mia', bot: false }, reference: null, attachments: new Map(),
    embeds: [{ url: reel, title: 'T', description: 'D', provider: { name: 'Instagram' }, author: { name: 'a' }, thumbnail: null }],
  } as never, botId)
  assert.deepEqual(raw.embeds, [{ url: reel, author: 'a', thumbnailUrl: null, title: 'T', description: 'D', siteName: 'Instagram' }])
})

test('a mention opens #18 and is not collected, other human messages go to the trip, bots and strangers are ignored', async () => {
  const trips = fakeTrips(demoView())
  const sent = fakeTransport()
  const cards = createCardAdapter({ trips: trips.port, transport: sent.transport, appOrigin })
  const collected: unknown[] = []
  const handle = createMessageHandler({
    trips: { onMessage: async (channel, source, media) => { collected.push([channel, source.id, media.length]); return channel === channelId ? { jobId: 'j' } : null } },
    cards, memberFor: user => user === 'unknown' ? null : user,
  })
  assert.equal(await handle(incoming({ fromBot: true })), 'ignored')
  assert.equal(await handle(incoming({ authorId: 'unknown' })), 'ignored')
  assert.equal(await handle(incoming({ content: '  ' })), 'ignored')
  assert.equal(await handle(incoming({ content: 'hello' })), 'collected')
  assert.equal(await handle(incoming({ channelId: '700000000000000099', id: '600000000000000021' })), 'skipped')
  assert.deepEqual(collected, [[channelId, '600000000000000020', 0], ['700000000000000099', '600000000000000021', 0]])
  assert.equal(sent.posts.length, 0)

  assert.equal(await handle(incoming({ mentionsBot: true, content: `<@${botId}> sum up`, replyToMessageId: '600000000000000005' })), 'mention')
  assert.equal(collected.length, 2)
  assert.equal(sent.posts.length, 1)
  assert.equal(sent.posts[0].message.embeds[0].title, 'Which messages should I read?')
  assert.equal(idOf(sent.posts[0].message, /^From now on/), `wm:scope:now:${tripId}:600000000000000020`)
})

// A discord.js interaction reduced to what the transport touches.
function rawInteraction(kind: 'button' | 'modal', customId: string, at: { channelId: string; messageId: string }, userId = 'alex',
  fields: Record<string, string> = {}) {
  const calls: [string, unknown?][] = []
  const reply = () => ({ id: snowflake(), channelId: at.channelId })
  const raw = {
    id: snowflake(), customId, channelId: at.channelId, guildId, user: { id: userId }, message: { id: at.messageId },
    isButton: () => kind === 'button', isModalSubmit: () => kind === 'modal', isFromMessage: () => kind === 'modal',
    fields: { fields: new Map(Object.entries(fields).map(([key, value]) => [key, { value }])) },
    async deferUpdate() { calls.push(['deferUpdate']) },
    async deferReply(body: unknown) { calls.push(['deferReply', body]) },
    async reply(body: unknown) { calls.push(['reply', body]) },
    async fetchReply() { return reply() },
    async followUp(body: unknown) { calls.push(['followUp', body]); return reply() },
    async editReply(body: unknown) { calls.push(['editReply', body]); return reply() },
    async update(body: unknown) { calls.push(['update', body]) },
    async deleteReply() { calls.push(['deleteReply']) },
    async showModal(body: unknown) { calls.push(['showModal', body]) },
  }
  return { raw: raw as never, calls, names: () => calls.map(call => call[0]) }
}

function fakeClient() {
  const sends: unknown[] = []
  const sentIds: string[] = []
  const edits: [string, unknown][] = []
  const channel = {
    isTextBased: () => true, isSendable: () => true,
    async send(body: unknown) { sends.push(body); sentIds.push(snowflake()); return { id: sentIds.at(-1)!, channelId } },
    messages: { async edit(id: string, body: unknown) { edits.push([id, body]) } },
  }
  const emitter = new EventEmitter() as EventEmitter & { user: { id: string }; channels: unknown; destroyed: boolean; destroy(): Promise<void> }
  emitter.user = { id: botId }
  emitter.channels = { async fetch() { return channel } }
  emitter.destroyed = false
  emitter.destroy = async () => { emitter.destroyed = true }
  return { client: emitter as unknown as Client, emitter, sends, sentIds, edits }
}

test('the transport acknowledges a click at once, answers privately with follow-ups and closes unused replies', async () => {
  const { client, edits, sends } = fakeClient()
  const { transport, dispatch } = createDiscordTransport(client)
  const at = { channelId, messageId: '600000000000000030' }

  const click = rawInteraction('button', `wm:place:heart:${tripId}:tamsui`, at)
  let seen: unknown
  await dispatch(click.raw, async event => {
    seen = { ...event }
    await transport.editMessage(at, { content: '', embeds: [{ title: 'x' }], components: [], allowed_mentions: { parse: [] } })
    await transport.replyPrivately(event, { content: '', embeds: [{ title: 'note' }], components: [], allowed_mentions: { parse: [] }, flags: 64 })
  }, user => `member-${user}`)
  assert.deepEqual(click.names(), ['deferUpdate', 'followUp'])
  assert.deepEqual((click.calls[1][1] as { flags: number }).flags, 64)
  assert.deepEqual((click.calls[1][1] as { allowedMentions: unknown }).allowedMentions, { parse: [] })
  assert.equal((seen as { memberId: string }).memberId, 'member-alex')
  assert.equal((seen as { guildId: string }).guildId, guildId)
  assert.equal(edits.length, 1)
  assert.equal(sends.length, 0)

  // The dialog opener is not deferred, so the dialog can answer it.
  const add = rawInteraction('button', `wm:clarify:add:${tripId}:riverside`, at)
  await dispatch(add.raw, event => transport.openModal(event, { custom_id: 'm', title: 't', components: [{ type: 1, components: [{
    type: 4, custom_id: 'query', label: 'l', style: 1, required: true, min_length: 2, max_length: 100 }] }] }), user => user)
  assert.deepEqual(add.names(), ['showModal'])

  // A submit gets a private placeholder that the first answer replaces. The fields reach the adapter.
  const submit = rawInteraction('modal', `wm:clarify:find:${tripId}:riverside`, at, 'ben', { query: 'riverside' })
  let fields: unknown
  await dispatch(submit.raw, async event => {
    fields = event.fields
    await transport.replyPrivately(event, { content: '', embeds: [{ title: 'one' }], components: [], allowed_mentions: { parse: [] }, flags: 64 })
    await transport.replyPrivately(event, { content: '', embeds: [{ title: 'two' }], components: [], allowed_mentions: { parse: [] }, flags: 64 })
  }, user => user)
  assert.deepEqual(fields, { query: 'riverside' })
  assert.deepEqual(submit.names(), ['deferReply', 'editReply', 'followUp'])

  // Nothing said: the submit's placeholder is deleted and a plain click was already acknowledged.
  const quiet = rawInteraction('modal', `wm:clarify:find:${tripId}:riverside`, at, 'ben', { query: 'x' })
  await dispatch(quiet.raw, async () => {}, user => user)
  assert.deepEqual(quiet.names(), ['deferReply', 'deleteReply'])

  // A click on the private pick list updates that message.
  const pick = rawInteraction('button', `wm:clarify:pick:${tripId}:0`, at)
  await dispatch(pick.raw, event => transport.updateReply(event, { content: '', embeds: [{ title: 'done' }], components: [], allowed_mentions: { parse: [] } }), user => user)
  assert.deepEqual(pick.names(), ['deferUpdate', 'editReply'])

  // A refusal the member can act on (no access, out of date) is answered privately and is not a fault: nothing is thrown, so it is not logged.
  const failing = rawInteraction('button', `wm:place:heart:${tripId}:tamsui`, at)
  await dispatch(failing.raw, async () => { throw new TripError(403, 'FORBIDDEN', 'You cannot read this trip.') }, user => user)
  assert.deepEqual(failing.names(), ['deferUpdate', 'followUp'])
  assert.equal(((failing.calls[1][1] as { embeds: { title: string }[] }).embeds[0]).title, 'You do not have access to this')
  const stale = rawInteraction('button', `wm:place:heart:${tripId}:tamsui`, at)
  await dispatch(stale.raw, async () => { throw new TripError(409, 'STALE_BASE', 'Refresh this trip and review the new version.') }, user => user)
  assert.equal(((stale.calls[1][1] as { embeds: { title: string }[] }).embeds[0]).title, 'Out of date')
  // Errors that are not the member's doing are answered without exposing internals, then reported to the caller.
  const broken = rawInteraction('button', `wm:place:heart:${tripId}:tamsui`, at)
  await assert.rejects(dispatch(broken.raw, async () => { throw new TripError(500, 'INTERNAL', 'secret table name') }, user => user), /secret table name/)
  assert.doesNotMatch(JSON.stringify(broken.calls), /secret/)
  const crash = rawInteraction('button', `wm:place:heart:${tripId}:tamsui`, at)
  await assert.rejects(dispatch(crash.raw, async () => { throw new Error('secret database path') }, user => user))
  assert.doesNotMatch(JSON.stringify(crash.calls), /secret/)

  // Unknown members and foreign custom IDs never reach the adapters.
  const unlinked = rawInteraction('button', `wm:place:heart:${tripId}:tamsui`, at)
  let reached = false
  await dispatch(unlinked.raw, async () => { reached = true }, () => null)
  assert.equal(reached, false)
  assert.equal(((unlinked.calls[1][1] as { embeds: { title: string }[] }).embeds[0]).title, 'Not a Waymark member')
  const foreign = rawInteraction('button', 'other:button', at)
  await dispatch(foreign.raw, async () => { reached = true }, user => user)
  assert.deepEqual(foreign.calls, [])
  assert.equal(reached, false)
})

test('startDiscordBot needs a token from DISCORD_BOT_TOKEN and wires mentions and clicks to the cards', async () => {
  const trips = fakeTrips(demoView())
  const deps = { trips: { ...trips.port, onMessage: async () => null, acceptedVersion: async () => { throw new TripError(404, 'NOT_FOUND', 'none') } } as never,
    appOrigin, pollIntervalMs: 0 }
  await assert.rejects(startDiscordBot({ ...deps, env: {} }), /DISCORD_BOT_TOKEN is not set/)
  await assert.rejects(startDiscordBot({ ...deps, env: { DISCORD_BOT_TOKEN: '  ' } }), /DISCORD_BOT_TOKEN is not set/)

  const { client, emitter, sends, sentIds, edits } = fakeClient()
  const errors: unknown[] = []
  const bot = await startDiscordBot({ ...deps, client, log: (_message, error) => errors.push(error) })
  assert.equal(bot.client, client)

  // A reply that only pings the bot does not count; a typed mention does. Bot messages are ignored.
  const message = (content: string, extra: Record<string, unknown> = {}) => ({
    id: snowflake(), channelId, guildId, content, url: `https://discord.com/channels/${guildId}/${channelId}/1`, createdTimestamp: Date.now(),
    system: false, author: { id: 'alex', bot: false }, reference: null, attachments: new Map(), embeds: [], ...extra,
  })
  emitter.emit('messageCreate', message('just chatting'))
  emitter.emit('messageCreate', message(`<@${botId}> hi`, { author: { id: 'alex', bot: true } }))
  emitter.emit('messageCreate', message(`<@${botId}> let's plan`))
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(sends.length, 1)
  const card = sends[0] as { embeds: { title: string }[]; components: { components: { custom_id: string; label: string }[] }[]; allowedMentions: unknown }
  assert.equal(card.embeds[0].title, 'Which messages should I read?')
  assert.deepEqual(card.allowedMentions, { parse: [] })
  assert.deepEqual(toIncoming(message('<@!' + botId + '> x') as never, botId).mentionsBot, true)
  assert.deepEqual(toIncoming(message('<@999> x') as never, botId).mentionsBot, false)

  // Clicking From now on: acknowledged, collection started, the card redrawn through the channel.
  const posted = await bot.cards.refresh(alex, { channelId, messageId: sentIds[0] })
  assert.equal(posted.embeds[0].title, 'Which messages should I read?')
  const press = rawInteraction('button', card.components[0].components[1].custom_id, { channelId, messageId: sentIds[0] })
  emitter.emit('interactionCreate', press.raw)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(press.names(), ['deferUpdate'])
  assert.deepEqual(trips.calls.map(call => call.cmd), [{ kind: 'collect', scope: { mode: 'from_now' } }])
  assert.equal(edits.length, 2)
  assert.equal((edits.at(-1)![1] as { embeds: { title: string }[] }).embeds[0].title, '✓ From now on')

  // A button this bot does not know gets a private answer instead of a failed interaction.
  const stale = rawInteraction('button', `wm:place:heart:${tripId}:tamsui`, { channelId, messageId: '600000000000000099' })
  emitter.emit('interactionCreate', stale.raw)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(((stale.calls.find(call => call[0] === 'followUp')![1] as { embeds: { title: string }[] }).embeds[0]).title, 'This button no longer works')
  assert.equal(errors.length, 0)
  await bot.close()
})

test('WAYMARK_TEST_PERSONA_BOTS: listed bot accounts are read as members, everyone else who is a bot still is not', async () => {
  assert.deepEqual(loadConfig({}).discord.personaBots, [])
  assert.deepEqual(loadConfig({ WAYMARK_TEST_PERSONA_BOTS: ' 111, 222 ,,111' }).discord.personaBots, ['111', '222'])
  assert.throws(() => loadConfig({ WAYMARK_TEST_PERSONA_BOTS: 'mia' }), /WAYMARK_TEST_PERSONA_BOTS/)

  const raw = (id: string, bot: boolean, extra: Record<string, unknown> = {}) => ({
    id: snowflake(), channelId, guildId, content: 'hi', url: 'u', createdTimestamp: 1, system: false, author: { id, bot },
    reference: null, attachments: new Map(), embeds: [], ...extra,
  }) as never
  const personas = new Set(['111', botId])
  // Off by default: a bot author is a bot.
  assert.equal(toIncoming(raw('111', true), botId).fromBot, true)
  assert.equal(toIncoming(raw('111', true), botId, new Set()).fromBot, true)
  // Listed bot: a member. Unlisted bot, the Waymark bot even when listed, and system messages: still not members.
  assert.equal(toIncoming(raw('111', true), botId, personas).fromBot, false)
  assert.equal(toIncoming(raw('222', true), botId, personas).fromBot, true)
  assert.equal(toIncoming(raw(botId, true), botId, personas).fromBot, true)
  assert.equal(toIncoming(raw('111', true, { system: true }), botId, personas).fromBot, true)
  assert.equal(toIncoming(raw('111', false), botId, personas).fromBot, false)

  // Through the gateway: a persona's message is collected, and its mention opens #18; an unlisted bot's is ignored.
  const collected: string[] = []
  const trips = fakeTrips(demoView())
  const { client, emitter, sends } = fakeClient()
  const deps = { trips: { ...trips.port, onMessage: async (_channel: string, source: { authorId: string }) => { collected.push(source.authorId); return { jobId: 'j' } },
    acceptedVersion: async () => { throw new TripError(404, 'NOT_FOUND', 'none') } } as never, appOrigin, pollIntervalMs: 0, client, personaBots: ['111', botId] }
  const bot = await startDiscordBot(deps)
  emitter.emit('messageCreate', raw('111', true, { content: 'ramen tonight?' }))
  emitter.emit('messageCreate', raw('222', true, { content: 'spam' }))
  emitter.emit('messageCreate', raw(botId, true, { content: 'my own card' }))
  await bot.idle()
  assert.deepEqual(collected, ['111'])
  emitter.emit('messageCreate', raw('111', true, { content: `<@${botId}> let's plan` }))
  await bot.idle()
  assert.equal(sends.length, 1)
  await bot.close()
})
