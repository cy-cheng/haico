import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Source, TripView } from '@waymark/contracts'
import { TripError } from '../review/service.js'
import {
  buildClarifyCard, buildErrorNote, buildGenerateCard, buildRestoreCard, buildNoTripCard, buildWelcomeCard, buildPlaceCard, buildPollCard, buildScopeCard, buildSummaryCard, buildVenueModal,
  parseCardComponent,
} from './cards.js'
import {
  alex, appOrigin, ben, buttons, channelId, demoView, description, guildId, idOf, labels, mia, places, setupCards, snowflake, stranger, tripId,
} from './card-test-support.js'
import type { ReviewMessage } from './review-cards.js'

const orange = 0xefa12a
const green = 0x248046
const grey = 0x4e5058
const blurple = 0x5865f2
const red = 0xe4573d
const amber = 0xf0b232
const pollBlue = 0x3a62d6
const react = (value: string) => `wm:place:${value}:${tripId}:tamsui`
const forbidden = (error: unknown) => error instanceof TripError && error.code === 'FORBIDDEN'
const anchor = '600000000000000010'
const replied = '600000000000000005'

const active = (scope: TripView['scope'] = { mode: 'history' }): TripView => ({ ...demoView(), collection: 'active', epoch: 1, scope })

function limits(message: ReviewMessage) {
  const embed = message.embeds[0]
  assert.ok(embed.title.length <= 256 && (embed.description ?? '').length <= 4096)
  for (const field of embed.fields ?? []) assert.ok(field.name.length <= 256 && field.value.length <= 1024 && field.name && field.value)
  const total = embed.title.length + (embed.description ?? '').length + (embed.footer?.text.length ?? 0)
    + (embed.fields ?? []).reduce((sum, field) => sum + field.name.length + field.value.length, 0)
  assert.ok(total <= 6000, String(total))
  assert.ok(message.components.length <= 5)
  for (const row of message.components) {
    assert.ok(row.components.length >= 1 && row.components.length <= 5)
    for (const item of row.components) {
      assert.ok(item.label.length >= 1 && item.label.length <= 80, item.label)
      if ('custom_id' in item) assert.ok(item.custom_id.length <= 100)
      else assert.match(item.url, /^https:\/\//)
    }
  }
  assert.deepEqual(message.allowed_mentions, { parse: [] })
}

test('button IDs are wm:{card}:{action}:{tripId}:{target} and malformed ones are rejected', () => {
  assert.deepEqual(parseCardComponent('wm:place:heart:taipei:tamsui'), { kind: 'place', action: 'heart', tripId: 'taipei', target: 'tamsui' })
  assert.deepEqual(parseCardComponent('wm:poll:vote:taipei:opt_1'), { kind: 'poll', action: 'vote', tripId: 'taipei', target: 'opt_1' })
  for (const bad of [
    'wm:place:heart:taipei', 'wm:place:heart:taipei:a:b', 'wm:place:vote:taipei:a', 'wm:summary:vote:taipei:a', 'wm:scope:now:taipei:../x', 'wm:review:apply:taipei:p1',
    'wm:unknown:now:taipei:1', 'wm:place:heart::a', `wm:place:heart:taipei:${'x'.repeat(100)}`, 'x:place:heart:taipei:a', 42, null,
  ]) assert.equal(parseCardComponent(bad), null, String(bad))
})

test('#18 first mention asks where to start, and a channel without a trip is told to create one in the app', async () => {
  const { cards, sent, trips, click } = setupCards()
  const none = await cards.onMention({ channelId: '700000000000000099', messageId: anchor, guildId, memberId: 'mia' })
  assert.equal(none.channelId, '700000000000000099')
  assert.equal(sent.posts[0].message.embeds[0].title, 'Create this trip in the app first')
  assert.deepEqual(sent.posts[0].message.components[0].components, [
    { type: 2, style: 5, label: 'Open in app', url: `${appOrigin}/trips/new?guild=${guildId}&channel=700000000000000099` },
  ])
  // Without a guild (a mention outside a server) the link still carries the channel.
  await cards.onMention({ channelId: '700000000000000098', messageId: anchor, memberId: 'mia' })
  assert.deepEqual(sent.posts[1].message.components[0].components, [
    { type: 2, style: 5, label: 'Open in app', url: `${appOrigin}/trips/new?channel=700000000000000098` },
  ])

  const address = await cards.onMention({ channelId, messageId: anchor, guildId, memberId: 'mia' })
  const card = sent.shown.get(address.messageId)!
  assert.equal(card.content, '')
  assert.equal(card.embeds[0].title, 'Which messages should I read?')
  assert.equal(card.embeds[0].color, blurple)
  assert.deepEqual(labels(card), [['Include earlier messages', 1], ['From now on · new only', 2], ['Maybe later', 2]])
  assert.equal(idOf(card, /^From now on/), `wm:scope:now:${tripId}:${anchor}`)
  limits(card)

  const press = click(mia, idOf(card, /^From now on/), address)
  assert.equal(await cards.handle(press), true)
  assert.deepEqual(trips.calls.map(call => [call.actor, call.key, call.cmd]), [['mia', press.id, { kind: 'collect', scope: { mode: 'from_now' } }]])
  const started = sent.edits.at(-1)!
  assert.deepEqual(started.address, address)
  assert.equal(started.message.embeds[0].title, '✓ From now on')
  assert.equal(started.message.embeds[0].color, green)
  assert.deepEqual(started.message.embeds[0].fields?.map(field => [field.name, field.inline]), [['Read', true], ['Scope', true], ['Other channels', true]])
  assert.deepEqual(started.message.embeds[0].fields?.map(field => field.value).filter((_, index) => index !== 1), ['New messages only', 'Don’t read'])
  assert.match(started.message.embeds[0].fields![1].value, /^from \d\d:\d\d$/)
  assert.deepEqual(labels(started.message), [['Change scope', 2], ['Open in app', 5]])

  // A replay finds collection already on and sends nothing new. Another member's older click gets a private note.
  await cards.handle(press)
  assert.equal(trips.calls.length, 1)
  await cards.handle(click(alex, idOf(card, 'Include earlier messages'), address))
  assert.equal(trips.calls.length, 1)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Already collecting')
  assert.equal(sent.replies.at(-1)!.message.flags, 64)
  await cards.handle(click(alex, idOf(card, /^From now on/), address))
  assert.equal(sent.replies.length, 1)
})

test('#18 Include earlier messages shows the count and range, Maybe later defers, and a paused trip asks again', async () => {
  const history = setupCards(demoView(), { earlierMessages: async () => ({ count: 128, capped: false, since: '2026-11-12T00:00:00Z' }) })
  const first = await history.cards.onMention({ channelId, messageId: anchor, memberId: 'alex' })
  const card = history.sent.shown.get(first.messageId)!
  assert.deepEqual(labels(card), [['Include earlier messages · 128 messages', 1], ['From now on · new only', 2], ['Maybe later', 2]])
  await history.cards.handle(history.click(alex, idOf(card, /^Include earlier/), first))
  assert.deepEqual(history.trips.calls.map(call => call.cmd), [{ kind: 'collect', scope: { mode: 'history' } }])
  const picked = history.sent.edits.at(-1)!.message
  assert.equal(picked.embeds[0].title, '✓ Include earlier messages')
  assert.deepEqual(picked.embeds[0].fields, [
    { name: 'Read', value: '128 messages', inline: true }, { name: 'Scope', value: '11/12 – now', inline: true },
    { name: 'Other channels', value: 'Don’t read', inline: true },
  ])

  // Change scope reopens the choice. Keeping the current scope closes it again without a command; a new pick sends `collect` again.
  const change = history.click(mia, idOf(picked, 'Change scope'), first)
  await history.cards.handle(change)
  assert.equal(history.sent.edits.at(-1)!.message.embeds[0].title, 'Which messages should I read?')
  assert.deepEqual(labels(history.sent.edits.at(-1)!.message).at(-1), ['Keep current scope', 2])
  await history.cards.handle(history.click(mia, idOf(card, 'Maybe later'), first))
  assert.equal(history.sent.edits.at(-1)!.message.embeds[0].title, '✓ Include earlier messages')
  await history.cards.handle(history.click(mia, idOf(picked, 'Change scope'), first))
  const now = history.click(mia, idOf(card, /^From now on/), first)
  await history.cards.handle(now)
  assert.deepEqual(history.trips.calls.map(call => [call.actor, call.key, call.cmd]).at(-1), ['mia', now.id, { kind: 'collect', scope: { mode: 'from_now' } }])
  assert.equal(history.sent.edits.at(-1)!.message.embeds[0].title, '✓ From now on')
  assert.equal(history.trips.calls.length, 2)
  await history.cards.handle(now)
  assert.equal(history.trips.calls.length, 2)

  const later = setupCards()
  const second = await later.cards.onMention({ channelId, messageId: anchor, memberId: 'alex' })
  await later.cards.handle(later.click(alex, idOf(later.sent.shown.get(second.messageId)!, 'Maybe later'), second))
  assert.deepEqual(later.sent.edits.at(-1)!.message.embeds, [{ title: 'Maybe later', color: grey, description: 'Mention Waymark again when you want to start.' }])
  assert.deepEqual(later.sent.edits.at(-1)!.message.components, [])
  assert.equal(later.trips.calls.length, 0)

  const paused = setupCards({ ...demoView(), collection: 'paused', epoch: 2, scope: { mode: 'from_now' } })
  const third = await paused.cards.onMention({ channelId, messageId: anchor, memberId: 'alex' })
  const resume = paused.sent.shown.get(third.messageId)!
  assert.equal(resume.embeds[0].title, 'Which messages should I read?')
  assert.equal(description(resume), 'Collection is paused. Pick where to start again.')
  await paused.cards.handle(paused.click(alex, idOf(resume, /^From now on/), third))
  assert.deepEqual(paused.trips.calls.map(call => call.cmd), [{ kind: 'collect', scope: { mode: 'from_now' } }])
  assert.equal(paused.trips.view.epoch, 3)
})

test('#18 a one-off summary offers From reply, Since last summary and All earlier within the authorised range', async () => {
  const { cards, sent, trips, click } = setupCards(active({ mode: 'from_message', messageId: '600000000000000008' }))
  const address = await cards.onMention({ channelId, messageId: anchor, guildId, memberId: 'alex', replyToMessageId: replied })
  const card = sent.shown.get(address.messageId)!
  assert.equal(card.embeds[0].title, 'Summarize messages')
  assert.deepEqual(labels(card), [['From reply', 2], ['Since last summary', 1], ['All earlier', 2]])
  assert.match(description(card), /Since last summary\*\* · What was said after the last summary\./)
  // The replied-to message is older than the authorised start, so From reply is disabled and refused.
  assert.equal((buttons(card)[0] as { disabled?: boolean }).disabled, true)
  assert.match(description(card), /From reply\*\* · That message is before what Waymark may read\./)
  assert.match(description(card), /Only messages from the chosen starting message on\./)
  const stale = click(alex, idOf(card, 'From reply'), address)
  await cards.handle(stale)
  assert.equal(trips.calls.length, 0)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Before what Waymark may read')

  // Nothing was said after the last summary yet: nothing to sum up, and no job.
  await cards.handle(click(alex, idOf(card, 'Since last summary'), address))
  assert.equal(trips.calls.length, 0)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Nothing new since the last summary')
  // A message after it: the summary starts there (it used to start at the mention, which left nothing to read).
  trips.view.memory.sources.push({ id: '600000000000000020', authorId: 'ben', text: 'Dadaocheng then', at: '2026-11-18T12:00:00Z', url: null, origin: 'discord' })
  const here = click(alex, idOf(card, 'Since last summary'), address)
  await cards.handle(here)
  assert.deepEqual(trips.calls.map(call => [call.key, call.cmd]), [[here.id, { kind: 'summarize', range: { mode: 'from_here', messageId: '600000000000000020' } }]])
  assert.deepEqual(trips.calls[0].source, {
    id: here.id, authorId: 'alex', text: 'Summarize since the last summary', origin: 'discord',
    url: `https://discord.com/channels/${guildId}/${channelId}/${address.messageId}`, at: trips.calls[0].source!.at,
  })
  assert.deepEqual(sent.edits.at(-1)!.message.embeds, [{
    title: 'Summarizing · Since last summary', color: orange, description: 'Requested by Alex. The summary appears below when it is ready.',
  }])
  assert.deepEqual(sent.edits.at(-1)!.message.components, [])
  // A second click, from anyone, does not start another job.
  await cards.handle(click(mia, idOf(card, 'All earlier'), address))
  assert.equal(trips.calls.length, 1)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Already summarizing')
  await cards.handle(here)
  assert.equal(trips.calls.length, 1)
  assert.equal(sent.replies.length, 3)
})

test('#18 From reply and All earlier send their ranges, and a summary job posts #12 once when it finishes', async () => {
  const reply = setupCards(active({ mode: 'history' }))
  const address = await reply.cards.onMention({ channelId, messageId: anchor, guildId, memberId: 'alex', replyToMessageId: replied })
  const card = reply.sent.shown.get(address.messageId)!
  assert.equal(idOf(card, 'From reply'), `wm:scope:reply:${tripId}:${replied}`)
  await reply.cards.handle(reply.click(alex, idOf(card, 'From reply'), address))
  assert.deepEqual(reply.trips.calls[0].cmd, { kind: 'summarize', range: { mode: 'from_reply', messageId: replied } })

  // Still running: refreshing keeps the card as it is.
  await reply.cards.refresh(alex, address)
  assert.equal(reply.sent.posts.length, 1)
  reply.trips.finish('job1', { status: 'succeeded', result: { kind: 'summary', summaryId: 's1', sourceIds: ['m1'] } })
  await reply.cards.onJobFinished('job1')
  await reply.cards.onJobFinished('job1')
  // The summary, then its direction options as a second message.
  assert.equal(reply.sent.posts.length, 3)
  assert.equal(reply.sent.posts[1].message.embeds[0].title, 'Discussion summary')
  assert.equal(reply.sent.posts[2].message.embeds[0].title, 'Day 2 afternoon')
  assert.deepEqual(reply.sent.edits.at(-1)!.message.embeds, [{
    title: '✓ Summarized · From reply', color: grey, description: 'The summary is below. Mention Waymark again for another one.',
  }])

  const all = setupCards(active({ mode: 'history' }))
  const second = await all.cards.onMention({ channelId, messageId: anchor, memberId: 'alex' })
  const noReply = all.sent.shown.get(second.messageId)!
  assert.equal((buttons(noReply)[0] as { disabled?: boolean }).disabled, true)
  assert.match(description(noReply), /Reply to a message when you mention Waymark/)
  await all.cards.handle(all.click(alex, idOf(noReply, 'From reply'), second))
  assert.equal(all.trips.calls.length, 0)
  assert.equal(all.sent.replies.at(-1)!.message.embeds[0].title, 'Reply to a message first')
  await all.cards.handle(all.click(alex, idOf(noReply, 'All earlier'), second))
  assert.deepEqual(all.trips.calls[0].cmd, { kind: 'summarize', range: { mode: 'all_earlier' } })

  // A failed job returns the chooser with the reason, so the member can try again.
  all.trips.finish('job1', { status: 'failed', error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The model did not answer.' } })
  await all.cards.onJobFinished('job1')
  const failed = all.sent.edits.at(-1)!.message
  assert.equal(failed.embeds[0].title, 'Summarize messages')
  assert.match(description(failed), /\*\*Couldn’t summarize\.\*\* The model did not answer\./)
  assert.equal(buttons(failed).length, 3)
})

test('#18 summary buttons are refused when the trip is not collecting, and a plain mention while collecting asks for a summary', async () => {
  const { cards, sent, trips, click } = setupCards(active())
  const address = await cards.onMention({ channelId, messageId: anchor, memberId: 'alex' })
  const card = sent.shown.get(address.messageId)!
  trips.view = { ...trips.view, collection: 'paused' }
  await cards.handle(click(alex, idOf(card, 'Since last summary'), address))
  assert.equal(trips.calls.length, 0)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Waymark is not collecting yet')
  assert.equal(sent.edits.at(-1)!.message.embeds[0].title, 'Which messages should I read?')
  limits(card)
})

test('#11 shows the post, sharer, map link and reactions, and each reaction sets or clears the clicker\'s vote', async () => {
  const { cards, sent, trips, click } = setupCards()
  const address = await cards.postCandidateCard(mia, tripId, 'tamsui', channelId, guildId)
  const card = sent.shown.get(address.messageId)!
  assert.equal(card.embeds[0].title, 'Tamsui Old Street')
  assert.equal(card.embeds[0].color, red)
  assert.deepEqual(card.embeds[0].thumbnail, { url: 'https://img.example.test/t.jpg' })
  assert.equal(description(card), '@taipei.eats · Instagram Reel · Shared by Mia\n`Food` `District` `New Taipei`\n'
    + 'A narrow lane packed with iron eggs and fish ball soup.\n**Address** Tamsui')
  assert.deepEqual(card.embeds[0].fields, [
    { name: 'Original post', value: 'How about this for Day 2 lunch? <https://www.instagram.com/reel/C9x2kQ>' },
    { name: 'Reactions', value: '❤️ Must go · Mia\n✅ Want to · Alex\n➖ No opinion · 0\n❌ Skip · 0' },
  ])
  // Links first, then the four reactions in the artboard's order. Each reaction button reads emoji + word + count.
  assert.deepEqual(card.components.map(row => row.components.map(item => item.label)), [['Google Maps', 'Original post'], ['Must go 1', 'Want to 1', 'No opinion 0', 'Skip 0']])
  assert.deepEqual(card.components[1].components.map(item => 'emoji' in item && item.emoji?.name), ['❤️', '✅', '➖', '❌'])
  assert.deepEqual(card.components[1].components.map(item => 'custom_id' in item && item.custom_id),
    ['heart', 'check', 'minus', 'cross'].map(react))
  assert.deepEqual(card.components[0].components.map(item => 'url' in item && item.url), [
    'https://www.google.com/maps/search/?api=1&query=25.1689%2C121.4441',
    `https://discord.com/channels/${guildId}/${channelId}/600000000000000001`,
  ])
  limits(card)

  // Ben picks Must go: the command carries the clicker, the current revision and the interaction ID.
  const vote = click(ben, react('heart'), address)
  await cards.handle(vote)
  assert.deepEqual(trips.calls.map(call => [call.actor, call.key, call.cmd]), [
    ['ben', vote.id, { kind: 'edit_memory', memoryRevision: 4, edit: { kind: 'vote', candidateId: 'tamsui', value: 'heart' } }],
  ])
  assert.match(sent.edits.at(-1)!.message.embeds[0].fields![1].value, /^❤️ Must go · Mia, Ben\n/)
  assert.deepEqual(sent.edits.at(-1)!.message.components[1].components.map(item => item.label), ['Must go 2', 'Want to 1', 'No opinion 0', 'Skip 0'])
  // Replaying the same interaction sends the same command again and does not flip the vote back.
  await cards.handle(vote)
  assert.deepEqual(trips.view.memory.candidates[0].votes.find(item => item.memberId === 'ben'), { memberId: 'ben', value: 'heart' })
  assert.equal(trips.calls.length, 1)
  // A new click on the same reaction clears it. Another reaction replaces it.
  await cards.handle(click(ben, react('heart'), address))
  assert.equal(trips.view.memory.candidates[0].votes.some(item => item.memberId === 'ben'), false)
  await cards.handle(click(ben, react('minus'), address))
  assert.deepEqual(trips.view.memory.candidates[0].votes.find(item => item.memberId === 'ben'), { memberId: 'ben', value: 'minus' })
})

test('#11 retries once on a newer memory revision and keeps replies and edits tied to the real clicker', async () => {
  const { cards, sent, trips, click } = setupCards()
  const address = await cards.postCandidateCard(mia, tripId, 'tamsui', channelId, guildId)
  trips.hooks.beforeRun = () => { trips.view.memory.revision += 1 }
  await cards.handle(click(ben, react('cross'), address))
  assert.equal(trips.hooks.attempts, 2)
  assert.deepEqual(trips.calls.map(call => call.cmd), [
    { kind: 'edit_memory', memoryRevision: 5, edit: { kind: 'vote', candidateId: 'tamsui', value: 'cross' } },
  ])
  assert.match(sent.edits.at(-1)!.message.embeds[0].fields![1].value, /❌ Skip · Ben$/)
})

test('#11 refuses copies, other cards\' buttons and non-members, and redraws a place that was removed meanwhile', async () => {
  const { cards, sent, trips, click } = setupCards()
  const address = await cards.postCandidateCard(mia, tripId, 'tamsui', channelId, guildId)
  const heart = react('heart')
  // A button on a message the bot never posted as a card, or in another channel, is not one of its cards.
  assert.equal(await cards.handle(click(ben, heart, { channelId, messageId: snowflake() })), false)
  assert.equal(await cards.handle(click(ben, heart, { channelId: '700000000000000002', messageId: address.messageId })), false)
  await assert.rejects(cards.handle(click(ben, 'wm:place:heart:other:tamsui', address)), forbidden)
  await assert.rejects(cards.handle(click(ben, `wm:place:heart:${tripId}:riverside`, address)), forbidden)
  await assert.rejects(cards.handle(click(ben, `wm:summary:memory:${tripId}:s1`, address)), forbidden)
  await assert.rejects(cards.handle(click(stranger, heart, address)), forbidden)
  assert.equal(await cards.handle(click(ben, 'wm:place:heart:taipei', address)), false)
  assert.equal(await cards.handle(click(ben, 'wm:review:apply:taipei:p1', address)), false)
  assert.equal(await cards.handle({ ...click(ben, heart, address), id: 'bad' }), false)
  assert.equal(trips.calls.length, 0)

  trips.view.memory.candidates[0].state = 'excluded'
  await cards.handle(click(ben, heart, address))
  assert.equal(trips.calls.length, 0)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'This place is no longer on the list')
  assert.deepEqual(sent.edits.at(-1)!.message.embeds[0].color, grey)
  assert.deepEqual(labels(sent.edits.at(-1)!.message), [['Open in app', 5]])

  // The member's access is checked on every click, not when the card was posted.
  trips.members.delete('ben')
  await assert.rejects(cards.handle(click(ben, heart, address)), forbidden)
})

test('#22 Needs details: Add place opens the dialog, a search shows Clarified, Add to shortlist resolves the original candidate', async () => {
  const { cards, sent, trips, click } = setupCards()
  const address = await cards.postCandidateCard(ben, tripId, 'riverside', channelId, guildId)
  const card = sent.shown.get(address.messageId)!
  assert.equal(card.embeds[0].title, 'Needs details')
  assert.equal(card.embeds[0].color, amber)
  assert.equal(description(card), 'Ben · <t:1794906000:R>\n\n**Riverside café**\n**No clear place name found**')
  assert.deepEqual(card.embeds[0].fields, [{ name: 'Source', value: 'This riverside cafe looks lovely. Saving it\\!' }])
  assert.deepEqual(labels(card), [['Add place', 1], ['Not this time', 2]])
  limits(card)

  await cards.handle(click(mia, idOf(card, 'Add place'), address))
  assert.equal(sent.modals.length, 1)
  assert.equal(sent.modals[0].modal.custom_id, `wm:clarify:find:${tripId}:riverside`)
  assert.equal(sent.modals[0].modal.title, 'Add place')
  assert.equal(sent.modals[0].modal.components[0].components[0].label, 'Place, or which one (e.g. near a landmark)')
  assert.deepEqual(buildVenueModal(tripId, trips.view.memory.candidates[1]).components[0].components[0].custom_id, 'query')

  // No match and an empty query are told privately.
  const find = (query: string, member = mia) => click(member, `wm:clarify:find:${tripId}:riverside`, address, { fields: { query } })
  await cards.handle(find('zzz'))
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'No place found')
  await cards.handle(find(' '))
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Type the venue or area')
  assert.equal(sent.edits.length, 0)

  // Two matches: a private list. Picking one shows it on the card as Clarified. Nothing is written yet.
  await cards.handle(find('riverside'))
  const picker = sent.replies.at(-1)!
  assert.equal(picker.message.flags, 64)
  assert.equal(picker.message.embeds[0].title, 'Pick the place')
  assert.deepEqual(labels(picker.message), [['1. Danshui Riverside Café', 2], ['2. Dadaocheng Riverside', 2]])
  const pick = click(mia, idOf(picker.message, /^1\./), picker.address)
  // Only the member who searched can pick, and only on their own private message.
  await assert.rejects(cards.handle({ ...pick, memberId: 'ben', id: snowflake() }), forbidden)
  await cards.handle({ ...pick, messageId: snowflake(), id: snowflake() })
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'That list has expired')
  await cards.handle(pick)
  assert.equal(trips.calls.length, 0)
  assert.deepEqual(sent.updates.at(-1)!.message.embeds, [{ title: '✓ Place picked', description: 'The card above shows it. Press Add to shortlist there.' }])
  const clarified = sent.edits.at(-1)!
  assert.deepEqual(clarified.address, address)
  assert.equal(clarified.message.embeds[0].title, '✓ Clarified')
  assert.equal(clarified.message.embeds[0].color, green)
  assert.equal(description(clarified.message), '**Riverside café**\nDanshui Riverside Café · New Taipei · Danshui · added by Mia')
  assert.deepEqual(labels(clarified.message), [['Add to shortlist', 1], ['Not this time', 2]])
  assert.equal(trips.view.memory.candidates[1].state, 'unresolved')

  const add = click(alex, idOf(clarified.message, 'Add to shortlist'), address)
  await cards.handle(add)
  assert.deepEqual(trips.calls.map(call => [call.actor, call.key, call.cmd]), [
    ['alex', add.id, { kind: 'edit_memory', memoryRevision: 4, edit: { kind: 'resolve', candidateId: 'riverside', placeId: 'pl-dadaocheng' } }],
  ])
  const added = sent.edits.at(-1)!.message
  assert.equal(added.embeds[0].title, '✓ Riverside café · added to shortlist')
  assert.equal(added.embeds[0].color, green)
  assert.deepEqual(labels(added), [['Open in app', 5]])
  assert.equal(trips.view.memory.sources.some(source => source.id === 'm2'), true)
  // A replay does nothing more; a stale Add place or Add to shortlist is told it is already done.
  await cards.handle(add)
  assert.equal(trips.calls.length, 1)
  await cards.handle(click(mia, idOf(card, 'Add place'), address))
  assert.equal(sent.modals.length, 1)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Already added')
})

test('#22 a single search result goes straight to Clarified, and a share resolved elsewhere is not overwritten', async () => {
  const { cards, sent, trips, click } = setupCards()
  const address = await cards.postCandidateCard(ben, tripId, 'riverside', channelId, guildId)
  await cards.handle(click(mia, `wm:clarify:find:${tripId}:riverside`, address, { fields: { query: 'danshui' } }))
  assert.equal(sent.replies.length, 0)
  assert.equal(sent.edits.at(-1)!.message.embeds[0].title, '✓ Clarified')
  assert.equal(trips.calls.length, 0)
  // Someone resolves it in the app first: Add to shortlist redraws the card and sends nothing.
  trips.view.memory.candidates[1] = { ...trips.view.memory.candidates[1], state: 'resolved' }
  await cards.handle(click(alex, idOf(sent.edits.at(-1)!.message, 'Add to shortlist'), address))
  assert.equal(trips.calls.length, 0)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Already added')
  assert.equal(sent.edits.at(-1)!.message.embeds[0].title, '✓ Riverside café · added to shortlist')

  // A list that was open while another member resolved the share is not used either.
  const second = setupCards()
  const other = await second.cards.postCandidateCard(ben, tripId, 'riverside', channelId, guildId)
  await second.cards.handle(second.click(mia, `wm:clarify:find:${tripId}:riverside`, other, { fields: { query: 'riverside' } }))
  const list = second.sent.replies.at(-1)!
  second.trips.view.memory.candidates[1] = { ...second.trips.view.memory.candidates[1], state: 'resolved' }
  await second.cards.handle(second.click(mia, idOf(list.message, /^2\./), list.address))
  assert.equal(second.sent.updates.at(-1)!.message.embeds[0].title, 'Already dealt with')
})

test('#22 a first result that does not look like the query is a guess: the member picks, and the dialog does not prefill it', async () => {
  const { cards, sent, trips, click } = setupCards()
  const address = await cards.postCandidateCard(ben, tripId, 'riverside', channelId, guildId)
  const agrioz = { id: 'pl-agrioz', name: 'Agrioz Cafe', coordinates: null, city: 'Penghu' }
  ;(trips.port as { searchPlaces: unknown }).searchPlaces = async () => [agrioz]
  await cards.handle(click(mia, `wm:clarify:find:${tripId}:riverside`, address, { fields: { query: '橘之鄉蜜餞形象館' } }))
  assert.equal(sent.edits.length, 0, 'nothing is shown as Clarified')
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Pick the place')
  // The same result for a query it answers is taken straight away; so is one for "chain near landmark" words.
  await cards.handle(click(mia, `wm:clarify:find:${tripId}:riverside`, address, { fields: { query: 'agrioz' } }))
  assert.equal(sent.edits.at(-1)!.message.embeds[0].title, '✓ Clarified')
  ;(trips.port as { searchPlaces: unknown }).searchPlaces = async () => [{ ...agrioz, id: 'pl-sb', name: 'Starbucks Xinyi' }]
  await cards.handle(click(mia, `wm:clarify:find:${tripId}:riverside`, address, { fields: { query: 'Starbucks near Taipei 101' } }))
  assert.equal(sent.edits.at(-1)!.message.embeds[0].title, '✓ Clarified')

  const unresolved = { ...trips.view.memory.candidates[1], label: '橘之鄉蜜餞形象館', choices: [agrioz as never] }
  assert.equal(buildVenueModal(tripId, unresolved).components[0].components[0].value, undefined)
  const alike = { ...unresolved, label: 'Agrioz' }
  assert.equal(buildVenueModal(tripId, alike).components[0].components[0].value, 'Agrioz Cafe')
})

test('#22 Not this time excludes the candidate, keeps the source, and has no Undo the commands could express', async () => {
  const { cards, sent, trips, click } = setupCards()
  const address = await cards.postCandidateCard(ben, tripId, 'riverside', channelId, guildId)
  const card = sent.shown.get(address.messageId)!
  const skip = click(alex, idOf(card, 'Not this time'), address)
  await cards.handle(skip)
  assert.deepEqual(trips.calls.map(call => [call.key, call.cmd]), [
    [skip.id, { kind: 'edit_memory', memoryRevision: 4, edit: { kind: 'exclude', candidateId: 'riverside' } }],
  ])
  const closed = sent.edits.at(-1)!.message
  assert.equal(closed.embeds[0].title, '− Riverside café · skipped')
  assert.equal(closed.embeds[0].color, grey)
  assert.match(description(closed), /^Left off the shortlist\. The original share stays in trip memory\./)
  assert.doesNotMatch(description(closed), /Added places|remembered/)
  assert.deepEqual(labels(closed), [['Open in app', 5]])
  assert.equal(trips.view.memory.sources.some(source => source.id === 'm2'), true)
  await cards.handle(skip)
  assert.equal(trips.calls.length, 1)

  await cards.handle(click(mia, idOf(card, 'Add place'), address))
  assert.equal(sent.modals.length, 0)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Already skipped')
  await cards.handle(click(mia, idOf(card, 'Not this time'), address))
  assert.equal(trips.calls.length, 1)
})

test('#22 lists the candidate\'s possible places and an unresolved place card shows as Needs details', () => {
  const view = demoView()
  view.memory.candidates[1].choices = places
  const clarify = buildClarifyCard(view, view.memory.candidates[1], appOrigin)
  assert.match(description(clarify), /Could be: Danshui Riverside Café · Dadaocheng Riverside$/)
  assert.equal(buildPlaceCard(view, view.memory.candidates[1], appOrigin).embeds[0].title, 'Needs details')
  assert.equal(buildClarifyCard(view, { ...view.memory.candidates[1], state: 'resolved' }, appOrigin).embeds[0].title,
    '✓ Riverside café · added to shortlist')
})

test('#12 lists Decided and Undecided with the covered range and time; the direction options are their own message', async () => {
  const { cards, sent, trips, click } = setupCards()
  const address = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  const card = sent.shown.get(address.messageId)!
  assert.deepEqual(card.embeds, [{
    title: 'Discussion summary', color: orange,
    description: 'From Mia’s message · 23 msgs · 19:02–19:40\nSaved to trip memory · 2 new',
    fields: [
      { name: 'Decided', value: `• Day 2 lunch at Tamsui Old Street ([Mia](https://discord.com/channels/${guildId}/${channelId}/600000000000000001))` },
      { name: 'Undecided', value: '• Afternoon: Dadaocheng or Fisherman\'s Wharf?' },
    ],
  }])
  assert.deepEqual(card.components.map(row => row.components.map(item => [item.label, item.style])),
    [[['Generate plan', 1], ['Memory only', 2], ['Open in app', 5]]])
  limits(card)

  // The poll is a second, blue-bar message with lettered options and vote counts.
  assert.equal(sent.posts.length, 2)
  const poll = sent.posts[1]
  assert.deepEqual(poll.message.embeds, [{ title: 'Day 2 afternoon', color: pollBlue }])
  assert.deepEqual(poll.message.components.map(row => row.components.map(item => item.label)),
    [['A Stroll in Dadaocheng · 1 vote'], ['B Fisherman\'s Wharf · 0 votes']])
  assert.equal(idOf(poll.message, /^A /), `wm:poll:vote:${tripId}:dadaocheng`)
  limits(poll.message)

  const vote = click(mia, idOf(poll.message, /^B /), poll.address)
  await cards.handle(vote)
  assert.deepEqual(trips.calls.map(call => [call.actor, call.key, call.cmd]), [
    ['mia', vote.id, { kind: 'edit_memory', memoryRevision: 4, edit: { kind: 'vote_option', summaryId: 's1', pollId: 'poll1', optionId: 'wharf' } }],
  ])
  assert.deepEqual(sent.edits.at(-1)!.address, poll.address)
  assert.deepEqual(sent.edits.at(-1)!.message.components.map(row => row.components[0].label), ['A Stroll in Dadaocheng · 1 vote', 'B Fisherman\'s Wharf · 1 vote'])
  // A replay does not toggle the vote off. A fresh click on the same option clears it.
  await cards.handle(vote)
  assert.deepEqual(trips.view.memory.summaries[0].poll!.options[1].voterIds, ['mia'])
  await cards.handle(click(mia, idOf(poll.message, /^B /), poll.address))
  assert.deepEqual(trips.view.memory.summaries[0].poll!.options[1].voterIds, [])
  // Voting for the other option moves the vote.
  await cards.handle(click(mia, idOf(poll.message, /^A /), poll.address))
  assert.deepEqual(trips.view.memory.summaries[0].poll!.options[0].voterIds, ['alex', 'mia'])
  // A poll option that is gone redraws the card and tells the member. A vote button cannot act on the summary card.
  await cards.handle(click(mia, `wm:poll:vote:${tripId}:gone`, poll.address))
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'That option is gone')
  await assert.rejects(cards.handle(click(mia, `wm:poll:vote:${tripId}:dadaocheng`, address)), forbidden)
  assert.equal(buildPollCard(trips.view, { ...trips.view.memory.summaries[0], poll: null }), null)
})

test('#12 Memory only keeps the summary, and shows the range across days and without a poll', async () => {
  const { cards, sent, trips, click } = setupCards()
  const address = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  const card = sent.shown.get(address.messageId)!
  const memory = click(alex, idOf(card, 'Memory only'), address)
  await cards.handle(memory)
  assert.equal(trips.calls.length, 0)
  const kept = sent.edits.at(-1)!.message
  assert.equal(kept.embeds[0].color, grey)
  assert.match(description(kept), /\nSaved to trip memory only · no plan generated$/)
  assert.deepEqual(kept.components.map(row => row.components.map(item => item.label)), [['Open in app']])
  await cards.handle(memory)
  assert.equal(sent.replies.length, 0)
  // The older Generate plan button on the same card finds the decision already made.
  await cards.handle(click(mia, idOf(card, 'Generate plan'), address))
  assert.equal(trips.calls.length, 0)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Kept in memory only')

  const view = demoView()
  view.memory.summaries[0] = { ...view.memory.summaries[0], poll: null, firstAt: '2026-11-18T14:50:00Z', lastAt: '2026-11-19T01:10:00Z',
    range: { mode: 'all_earlier' }, notes: [] }
  const plain = buildSummaryCard(view, view.memory.summaries[0], appOrigin)
  assert.equal(description(plain), 'All earlier messages · 23 msgs · 11-18 22:50–11-19 09:10\nSaved to trip memory · 0 new')
  assert.deepEqual(plain.embeds[0].fields, [{ name: 'Decided', value: 'Nothing decided yet.' }, { name: 'Undecided', value: 'Nothing left open.' }])
  assert.deepEqual(plain.components.map(row => row.components.length), [3])
})

test('the summary card shows each point with its sources, linked to the Discord messages', () => {
  const view = demoView()
  const link = (id: string) => `https://discord.com/channels/${guildId}/${channelId}/${id}`
  view.memory.sources.push(
    { id: '600000000000000002', authorId: 'ben', text: 'Meet at Ximen at 16:00 on Day 3?', at: '2026-11-18T11:20:00Z', url: link('600000000000000002'), origin: 'discord' },
    { id: '600000000000000003', authorId: 'mia', text: 'Sounds good', at: '2026-11-18T11:21:00Z', url: link('600000000000000003'), origin: 'discord' },
    { id: '600000000000000004', authorId: 'mia', text: 'Yes', at: '2026-11-18T11:22:00Z', url: link('600000000000000004'), origin: 'discord' },
    { id: 'app1', authorId: 'alex', text: 'From the app', at: '2026-11-18T11:23:00Z', url: null, origin: 'app' },
    { id: 'gone', authorId: 'alex', text: '', at: '2026-11-18T11:24:00Z', url: link('600000000000000009'), origin: 'discord', deleted: true },
  )
  view.memory.sources[0].url = link('600000000000000001')
  const summary = { ...view.memory.summaries[0], notes: [
    { id: 'a', state: 'undecided' as const, text: 'Ben suggested meeting at Ximen Station at 16:00 on Day 3. This is not confirmed yet.', sourceIds: ['600000000000000002'] },
    { id: 'b', state: 'decided' as const, text: 'Day 2 lunch at Tamsui', sourceIds: ['m1', '600000000000000003', '600000000000000004', 'app1'] },
    { id: 'c', state: 'decided' as const, text: 'Only a deleted source', sourceIds: ['gone'] },
  ] }
  const card = buildSummaryCard(view, summary, appOrigin)
  const [decided, undecided] = card.embeds[0].fields!
  assert.equal(undecided.value, `• Ben suggested meeting at Ximen Station at 16:00 on Day 3. This is not confirmed yet. ([Ben](${link('600000000000000002')}))`)
  assert.deepEqual(decided.value.split('\n'), [
    `• Day 2 lunch at Tamsui ([Mia](${link('600000000000000001')}), [Mia 2](${link('600000000000000003')}), [Mia 3](${link('600000000000000004')}) +1)`,
    '• Only a deleted source',
  ])
  limits(card)
})

test('the summary card keeps its fields within 1024 characters and says how many notes are left in the app', () => {
  const view = demoView()
  const link = (id: string) => `https://discord.com/channels/${guildId}/${channelId}/${id}`
  const ids = ['700000000000000001', '700000000000000002', '700000000000000003']
  view.memory.sources.push(...ids.map((id): Source => ({ id, authorId: 'ben', text: 'x', at: '2026-11-18T11:20:00Z', url: link(id), origin: 'discord' })))
  const notes = Array.from({ length: 8 }, (_, index) => ({ id: 'n' + index, state: 'decided' as const, text: '[*_~|]'.repeat(40) + index, sourceIds: ids }))
  const card = buildSummaryCard(view, { ...view.memory.summaries[0], notes }, appOrigin)
  const decided = card.embeds[0].fields![0].value
  assert.ok(decided.length <= 1024, String(decided.length))
  assert.match(decided, /\n\+\d+ more in the app$/)
  limits(card)
})

test('#12 Generate plan requests one draft from the summary and posts #19 below it', async () => {
  const { cards, sent, trips, click } = setupCards()
  const address = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  const card = sent.shown.get(address.messageId)!
  const plan = click(alex, idOf(card, 'Generate plan'), address)
  await cards.handle(plan)
  assert.deepEqual(trips.calls.map(call => [call.actor, call.key, call.cmd]), [
    ['alex', plan.id, { kind: 'plan', base: { planVersion: 0, memoryRevision: 4 }, request: { kind: 'draft' } }],
  ])
  assert.equal(trips.calls[0].source?.origin, 'discord')
  assert.equal(trips.calls[0].source?.authorId, 'alex')
  const decided = sent.edits.at(-1)!.message
  assert.equal(decided.embeds[0].color, blurple)
  assert.match(description(decided), /plan requested$/)
  assert.deepEqual(decided.components.map(row => row.components.map(item => item.label)), [['Open in app']])

  const generate = sent.posts.at(-1)!
  assert.deepEqual(generate.message.embeds, [{
    title: 'Working', color: orange,
    description: 'Requested by Alex\n\n● Read 23 messages\n○ Match 2 places\n○ Build 3-day plan\n○ Check hours & travel time',
  }])
  assert.deepEqual(labels(generate.message), [['Open in app', 5]])
  limits(generate.message)

  // A replay or a second member does not start a second job.
  const posts = sent.posts.length
  await cards.handle(plan)
  await cards.handle(click(mia, idOf(card, 'Generate plan'), address))
  assert.equal(trips.calls.length, 1)
  assert.equal(sent.posts.length, posts)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Plan already requested')
})

test('#12 Generate plan retries once when a vote changed the memory revision first', async () => {
  const { cards, sent, trips, click } = setupCards()
  const address = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  trips.hooks.beforeRun = () => { trips.view.memory.revision += 1 }
  await cards.handle(click(alex, idOf(sent.shown.get(address.messageId)!, 'Generate plan'), address))
  assert.equal(trips.hooks.attempts, 2)
  assert.deepEqual((trips.calls[0].cmd as { base: unknown }).base, { planVersion: 0, memoryRevision: 5 })
})

const stop = (id: string, candidateId: string) => ({ id, candidateId, start: '2026-11-20T12:00:00+08:00', end: '2026-11-20T13:00:00+08:00', sourceIds: [] })
const draft = (id = 'p1') => ({
  id, base: { planVersion: 0, memoryRevision: 4 }, status: 'pending' as const, warnings: [], sourceIds: ['m1'],
  differences: ['Day 1: Tamsui Old Street at 12:00', 'Day 2: Riverside café'],
  preview: { days: [
    { date: '2026-11-20', departAt: '2026-11-20T09:00:00+08:00', stops: [stop('s1', 'tamsui')], legs: [], split: null },
    { date: '2026-11-21', departAt: '2026-11-21T09:00:00+08:00', stops: [stop('s2', 'riverside')], legs: [], split: null },
  ] },
})

test('#19 shows the Working steps, then the Draft itinerary linked to the #20 card the review adapter owns', async () => {
  const { cards, sent, trips, review, click } = setupCards()
  const summary = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  await cards.handle(click(alex, idOf(sent.shown.get(summary.messageId)!, 'Generate plan'), summary))
  const generate = sent.posts.at(-1)!.address

  trips.finish('job1', { status: 'running' })
  await cards.onJobFinished('job1')
  assert.match(description(sent.edits.at(-1)!.message), /\n✓ Read 23 messages\n✓ Match 2 places\n● Build 3-day plan\n○ Check hours & travel time$/)

  trips.proposals.set('p1', draft())
  trips.finish('job1', { status: 'succeeded', result: { kind: 'proposal', proposalId: 'p1' } })
  await cards.onJobFinished('job1')
  await cards.onJobFinished('job1')
  // Exactly one #20 card: posted, registered with the review adapter and refreshed by it.
  const proposalPosts = sent.posts.filter(post => post.message.embeds[0].title.startsWith('Change proposal'))
  assert.equal(proposalPosts.length, 1)
  assert.deepEqual(review.registered, [{ ...proposalPosts[0].address, tripId, proposalId: 'p1' }])
  assert.deepEqual(review.refreshed, [proposalPosts[0].address])
  const ready = sent.edits.at(-1)!
  assert.deepEqual(ready.address, generate)
  const proposalCard = proposalPosts[0].address
  // The generate card only points to the proposal card: one link, no Edit, no second "review" link to the app.
  assert.deepEqual(ready.message.embeds, [{
    title: 'Plan ready', color: orange,
    description: 'The change proposal is ready. Apply it, change it or keep the original on its card.',
  }])
  assert.deepEqual(buttons(ready.message), [
    { type: 2, style: 5, label: 'Go to proposal', url: `https://discord.com/channels/${guildId}/${channelId}/${proposalCard.messageId}` },
  ])
  limits(ready.message)

  // Change it is on the proposal card: it opens a dialog, and its submit asks for a revised draft that replaces the pending proposal.
  await cards.handle(click(mia, `wm:generate:edit:${tripId}:p1`, proposalCard))
  assert.equal(sent.modals.at(-1)!.modal.custom_id, `wm:generate:revise:${tripId}:p1`)
  assert.equal(sent.modals.at(-1)!.modal.title, 'Edit plan')
  const revise = click(mia, `wm:generate:revise:${tripId}:p1`, proposalCard, { fields: { instruction: 'Start Day 3 at 11:00 and skip Chiang Kai-shek Memorial Hall' } })
  await cards.handle(click(mia, `wm:generate:revise:${tripId}:p1`, proposalCard, { fields: { instruction: ' ' } }))
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Say what should change')
  await cards.handle(revise)
  assert.deepEqual(trips.calls.at(-1)!.cmd, {
    kind: 'plan', base: { planVersion: 0, memoryRevision: 4 }, request: { kind: 'revise', instruction: 'Start Day 3 at 11:00 and skip Chiang Kai-shek Memorial Hall' },
    replacesProposalId: 'p1',
  })
  assert.equal(trips.calls.at(-1)!.key, revise.id)
  // A new "Working" card follows the revision; the old proposal card is redrawn when the new proposal lands (see the next test).
  assert.equal(sent.posts.at(-1)!.message.embeds[0].title, 'Working')
  // A press on a card that shows another proposal, or a closed one, is refused.
  await cards.handle(click(mia, `wm:generate:edit:${tripId}:other`, proposalCard)).then(() => assert.fail('a copied button must be refused'), error => assert.ok(forbidden(error)))
  trips.proposals.set('p1', { ...draft(), status: 'stale' })
  await cards.handle(click(mia, `wm:generate:edit:${tripId}:p1`, proposalCard))
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'This proposal is closed')
  assert.equal(sent.modals.length, 1)
})

test('Plan B on the proposal card sends the planner’s own alternative as a revise, and only when the proposal has one', async () => {
  const { cards, sent, trips, review, click } = setupCards()
  const summary = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  await cards.handle(click(alex, idOf(sent.shown.get(summary.messageId)!, 'Generate plan'), summary))
  const alternative = { label: 'Keep Day 2 slower', instruction: 'Move Riverside café to Day 3 so Day 2 has room to rest' }
  trips.proposals.set('p1', { ...draft(), alternative } as never)
  trips.finish('job1', { status: 'succeeded', result: { kind: 'proposal', proposalId: 'p1' } })
  await cards.onJobFinished('job1')
  const proposalCard = review.registered.length ? (review.registered[0] as { channelId: string; messageId: string }) : assert.fail('no card')
  const calls = trips.calls.length
  await cards.handle(click(ben, `wm:generate:planb:${tripId}:p1`, proposalCard))
  assert.equal(trips.calls.length, calls + 1)
  assert.deepEqual(trips.calls.at(-1)!.cmd, {
    kind: 'plan', base: { planVersion: 0, memoryRevision: 4 }, request: { kind: 'revise', instruction: alternative.instruction }, replacesProposalId: 'p1',
  })
  assert.equal(trips.calls.at(-1)!.source?.text, alternative.instruction)
  assert.equal(sent.posts.at(-1)!.message.embeds[0].title, 'Working')

  // A proposal without an alternative has no Plan B: a stale or copied button is answered, nothing is sent.
  trips.proposals.set('p2', draft('p2'))
  review.registered.push({ channelId, messageId: '800000000000000001', tripId, proposalId: 'p2' })
  await cards.handle(click(ben, `wm:generate:planb:${tripId}:p2`, { channelId, messageId: '800000000000000001' }))
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Plan B is not available')
  assert.equal(trips.calls.length, calls + 1)
})

test('#19 a failed draft offers Try again once, and a planning question is answered from its options', async () => {
  const { cards, sent, trips, click } = setupCards()
  const summary = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  await cards.handle(click(alex, idOf(sent.shown.get(summary.messageId)!, 'Generate plan'), summary))
  const generate = sent.posts.at(-1)!.address

  trips.finish('job1', { status: 'failed', error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The planner did not answer.' } })
  await cards.onJobFinished('job1')
  const failed = sent.edits.at(-1)!.message
  assert.deepEqual(failed.embeds, [{ title: 'Couldn’t generate a plan', color: grey, description: 'The planner did not answer.' }])
  assert.deepEqual(labels(failed), [['Try again', 1], ['Open in app', 5]])
  assert.equal(idOf(failed, 'Try again'), `wm:generate:retry:${tripId}:job1`)

  const retry = click(mia, idOf(failed, 'Try again'), generate)
  await cards.handle(retry)
  assert.deepEqual(trips.calls.at(-1)!.cmd, { kind: 'plan', base: { planVersion: 0, memoryRevision: 4 }, request: { kind: 'draft' } })
  assert.equal(sent.edits.at(-1)!.message.embeds[0].title, 'Working')
  assert.match(description(sent.edits.at(-1)!.message), /Requested by Mia/)
  // The old Try again button now finds a newer attempt.
  await cards.handle(click(alex, idOf(failed, 'Try again'), generate))
  assert.equal(trips.calls.length, 2)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'Already retried')

  trips.finish('job2', { status: 'succeeded', result: { kind: 'clarify', question: 'Which area for Day 2 afternoon?',
    options: [{ id: 'dadaocheng', label: 'Dadaocheng', sourceIds: ['m1'] }, { id: 'wharf', label: 'Fisherman\'s Wharf', sourceIds: [] }] } })
  await cards.onJobFinished('job2')
  const question = sent.edits.at(-1)!.message
  assert.deepEqual(labels(question), [['Dadaocheng', 2], ['Fisherman\'s Wharf', 2], ['Open in app', 5]])
  const answer = click(alex, idOf(question, 'Dadaocheng'), generate)
  await cards.handle(answer)
  assert.deepEqual(trips.calls.at(-1)!.cmd, { kind: 'answer', jobId: 'job2', optionId: 'dadaocheng' })
  assert.equal(trips.calls.at(-1)!.key, answer.id)
  assert.equal(sent.edits.at(-1)!.message.embeds[0].title, 'Working')
  await cards.handle(click(ben, idOf(question, 'Fisherman\'s Wharf'), generate))
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'That question was already answered')

  trips.finish('job3', { status: 'cancelled' })
  assert.equal(buildGenerateCard(trips.view, { kind: 'cancelled' }, appOrigin).embeds[0].title, 'Plan generation cancelled')
})

test('#19 polls its job and stops once it settles', async () => {
  const { cards, sent, trips, click } = setupCards(demoView(), { pollIntervalMs: 5 })
  const summary = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  await cards.handle(click(alex, idOf(sent.shown.get(summary.messageId)!, 'Generate plan'), summary))
  trips.finish('job1', { status: 'failed', error: { code: 'UPSTREAM_UNAVAILABLE', message: 'No answer.' } })
  const deadline = Date.now() + 2000
  while (!sent.edits.some(edit => edit.message.embeds[0].title === 'Couldn’t generate a plan') && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.ok(sent.edits.some(edit => edit.message.embeds[0].title === 'Couldn’t generate a plan'))
  const edits = sent.edits.length
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(sent.edits.length, edits)
  cards.close()
})

test('every card stays within Discord limits with long, hostile member text', () => {
  const view = demoView()
  const long = '*_`~|<>[]()#!\\'.repeat(200)
  view.members[0].name = long
  view.memory.candidates[0].label = long
  view.memory.candidates[0].description = long
  view.memory.candidates[0].tags = [long, long, long, long, long]
  view.memory.candidates[0].votes = view.members.flatMap(member => (['heart', 'check', 'minus', 'cross'] as const).map(value => ({ memberId: member.id, value })))
  view.memory.sources[0].text = `https://example.com/a_b ${long}`
  view.memory.sources[0].sharedPost!.author = long
  view.memory.candidates[1].label = long
  view.memory.candidates[1].choices = places
  const summary = view.memory.summaries[0]
  summary.notes = Array.from({ length: 12 }, (_, index) => ({ id: `n${index}`, state: index % 2 ? 'decided' as const : 'undecided' as const, text: long, sourceIds: [] }))
  summary.poll = { id: 'poll1', question: long, options: Array.from({ length: 8 }, (_, index) => ({ id: `o${index}`, label: long, voterIds: view.members.map(member => member.id) })) }
  const state = { mode: 'summary' as const, anchorMessageId: anchor, replyMessageId: replied, since: null }
  for (const message of [
    buildPlaceCard(view, view.memory.candidates[0], appOrigin), buildClarifyCard(view, view.memory.candidates[1], appOrigin),
    buildSummaryCard(view, summary, appOrigin), buildSummaryCard(view, summary, appOrigin, 'plan'), buildPollCard(view, summary)!,
    buildScopeCard({ ...view, collection: 'active', scope: { mode: 'history' } }, { ...state, failure: long }, appOrigin),
    buildScopeCard(view, state, appOrigin), buildScopeCard({ ...view, collection: 'active', scope: { mode: 'history' } }, { ...state, mode: 'first',
      earlier: { count: 100, capped: true, since: '2026-11-12T00:00:00Z' } }, appOrigin), buildNoTripCard(appOrigin, { guildId, channelId }),
    buildGenerateCard(view, { kind: 'failed', reason: long, retryJobId: 'j1' }, appOrigin),
    buildGenerateCard(view, { kind: 'clarify', question: long, options: Array.from({ length: 8 }, (_, index) => ({ id: `o${index}`, label: long })) }, appOrigin),
    buildGenerateCard(view, { kind: 'ready', reviewUrl: null, proposal: { ...draft(), differences: Array.from({ length: 9 }, () => long) } }, appOrigin),
    buildGenerateCard(view, { kind: 'working', status: 'running', by: 'mia' }, appOrigin),
  ]) limits(message)
  assert.equal(buildPollCard(view, summary)!.components.length, 5)
  assert.throws(() => buildNoTripCard('http://localhost:3000', { guildId, channelId }))
  assert.throws(() => buildNoTripCard(appOrigin, { channelId: '1/../2' }))
  assert.throws(() => buildNoTripCard(appOrigin, { channelId, guildId: 'a b' }))
})

// ---------------------------------------------------------------- fixes found by the agent runs

const cjkPoll = () => {
  const view = active()
  view.memory.summaries[0].poll = { id: 'poll1', question: '晚上要做什麼？', options: [
    { id: '象山步道看夜景', label: '象山步道看夜景', voterIds: [] }, { id: '士林夜市吃宵夜', label: '士林夜市吃宵夜', voterIds: ['alex'] },
    { id: 'night-market', label: 'Night market', voterIds: [] },
  ] }
  return view
}

test('a poll whose options have non-ASCII IDs still draws and takes votes, naming them by position', async () => {
  const { cards, sent, trips, click } = setupCards(cjkPoll())
  const address = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  const poll = sent.posts[1]
  assert.equal(poll.message.embeds[0].title, '晚上要做什麼？')
  assert.deepEqual(poll.message.components.map(row => idOf({ ...poll.message, components: [row] }, /./)),
    [`wm:poll:vote:${tripId}:_0`, `wm:poll:vote:${tripId}:_1`, `wm:poll:vote:${tripId}:night-market`])
  for (const row of poll.message.components) assert.ok(parseCardComponent(idOf({ ...poll.message, components: [row] }, /./)))
  void address
  await cards.handle(click(mia, idOf(poll.message, /^A /), poll.address))
  assert.deepEqual(trips.calls.at(-1)!.cmd, { kind: 'edit_memory', memoryRevision: 4, edit: { kind: 'vote_option', summaryId: 's1', pollId: 'poll1', optionId: '象山步道看夜景' } })
  await cards.handle(click(mia, idOf(poll.message, /^C /), poll.address))
  assert.deepEqual((trips.calls.at(-1)!.cmd as { edit: { optionId: string } }).edit.optionId, 'night-market')
  // Old cards named an option by its ID: those buttons keep working.
  await cards.handle(click(mia, `wm:poll:vote:${tripId}:night-market`, poll.address))
  assert.deepEqual(trips.view.memory.summaries[0].poll!.options[2].voterIds, [])
})

test('a planning question whose option IDs cannot go in a button still gets one button per option, and the answer carries the real ID', async () => {
  const { cards, sent, trips, click } = setupCards()
  const summary = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  await cards.handle(click(alex, idOf(sent.shown.get(summary.messageId)!, 'Generate plan'), summary))
  const generate = sent.posts.at(-1)!.address
  const long = 'a'.repeat(60)
  trips.finish('job1', { status: 'succeeded', result: { kind: 'clarify', question: '要去哪裡？',
    options: [{ id: '淡水老街', label: '淡水', sourceIds: [] }, { id: long, label: 'Long ID', sourceIds: [] }] } })
  await cards.onJobFinished('job1')
  const question = sent.edits.at(-1)!.message
  assert.deepEqual(buttons(question).filter(item => 'custom_id' in item).map(item => (item as { custom_id: string }).custom_id),
    [`wm:generate:answer:${tripId}:_0`, `wm:generate:answer:${tripId}:_1`])
  await cards.handle(click(alex, idOf(question, '淡水'), generate))
  assert.deepEqual(trips.calls.at(-1)!.cmd, { kind: 'answer', jobId: 'job1', optionId: '淡水老街' })
})

test('a summary gets one card however many times it is announced, even at the same moment', async () => {
  const { cards, sent } = setupCards()
  const [first, second] = await Promise.all([
    cards.postSummaryCard(alex, tripId, 's1', channelId, guildId), cards.postSummaryCard(mia, tripId, 's1', channelId, guildId),
  ])
  assert.deepEqual(first, second)
  const again = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  assert.deepEqual(again, first)
  assert.equal(sent.posts.filter(post => post.message.embeds[0].title === 'Discussion summary').length, 1)
  assert.equal(sent.posts.filter(post => post.message.embeds[0].title === 'Day 2 afternoon').length, 1)
})

test('#18 finishes as "Summarized" with a link to the summary, even when the summary was posted by the announcer first, and does not post it twice', async () => {
  const { cards, sent, trips, click } = setupCards(active({ mode: 'history' }))
  const address = await cards.onMention({ channelId, messageId: anchor, guildId, memberId: 'alex', replyToMessageId: null })
  await cards.handle(click(alex, idOf(sent.shown.get(address.messageId)!, 'All earlier'), address))
  trips.finish('job1', { status: 'succeeded', result: { kind: 'summary', summaryId: 's1', sourceIds: ['m1'] } })
  // The finished-job announcer posts #12 itself, while the chooser's redraws find the job done too.
  const posted = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  await Promise.all([cards.onJobFinished('job1'), cards.refresh(alex, address), cards.onJobFinished('job1')])
  assert.equal(sent.posts.filter(post => post.message.embeds[0].title === 'Discussion summary').length, 1)
  const done = sent.shown.get(address.messageId)!
  assert.equal(done.embeds[0].title, '✓ Summarized · All earlier')
  assert.deepEqual(buttons(done).map(item => [item.label, 'url' in item ? item.url : '']), [
    ['Jump to summary', `https://discord.com/channels/${guildId}/${channelId}/${posted.messageId}`], ['Open in app', `${appOrigin}/trips/${tripId}`],
  ])
})

test('#18 keeps redrawing after a Discord hiccup instead of staying on "Summarizing"', async () => {
  const { cards, sent, trips, click } = setupCards(active({ mode: 'history' }), { pollIntervalMs: 5 })
  const address = await cards.onMention({ channelId, messageId: anchor, guildId, memberId: 'alex', replyToMessageId: null })
  await cards.handle(click(alex, idOf(sent.shown.get(address.messageId)!, 'All earlier'), address))
  const original = sent.transport.editMessage
  let failures = 2
  sent.transport.editMessage = async (target, message) => {
    if (failures > 0 && message.embeds[0].title.startsWith('✓ Summarized')) { failures -= 1; throw new Error('Discord is busy') }
    return original(target, message)
  }
  trips.finish('job1', { status: 'succeeded', result: { kind: 'summary', summaryId: 's1', sourceIds: ['m1'] } })
  const deadline = Date.now() + 2000
  while (sent.shown.get(address.messageId)!.embeds[0].title !== '✓ Summarized · All earlier' && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(sent.shown.get(address.messageId)!.embeds[0].title, '✓ Summarized · All earlier')
  assert.equal(sent.posts.filter(post => post.message.embeds[0].title === 'Discussion summary').length, 1)
  cards.close()
})

test('#19 closes when its proposal is applied, kept or replaced, and then has no link at all', async () => {
  const { cards, sent, trips, click } = setupCards()
  const summary = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  await cards.handle(click(alex, idOf(sent.shown.get(summary.messageId)!, 'Generate plan'), summary))
  const generate = sent.posts.at(-1)!.address
  trips.proposals.set('p1', draft())
  trips.finish('job1', { status: 'succeeded', result: { kind: 'proposal', proposalId: 'p1' } })
  await cards.onJobFinished('job1')
  assert.equal(sent.shown.get(generate.messageId)!.embeds[0].title, 'Plan ready')
  assert.deepEqual(labels(sent.shown.get(generate.messageId)!), [['Go to proposal', 5]])

  const closeAs = async (status: 'accepted' | 'rejected' | 'stale') => {
    trips.proposals.set('p1', { ...draft(), status })
    await cards.refreshProposal(alex, tripId, 'p1')
    return sent.shown.get(generate.messageId)!
  }
  const applied = await closeAs('accepted')
  assert.equal(applied.embeds[0].title, '✓ Draft applied · Itinerary v1')
  assert.equal(applied.embeds[0].color, grey)
  assert.deepEqual(labels(applied), [])
  const kept = await closeAs('rejected')
  assert.equal(kept.embeds[0].title, '✕ Draft not used · Kept original')
  assert.deepEqual(labels(kept), [])
  const replaced = await closeAs('stale')
  assert.equal(replaced.embeds[0].title, 'Draft replaced by a newer proposal')
  assert.deepEqual(labels(replaced), [])
  limits(replaced)
})

test('#19 revising a pending draft closes the old proposal cards once the new one lands', async () => {
  const { cards, sent, trips, review, click } = setupCards()
  const summary = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  await cards.handle(click(alex, idOf(sent.shown.get(summary.messageId)!, 'Generate plan'), summary))
  const generate = sent.posts.at(-1)!.address
  trips.proposals.set('p1', draft())
  trips.finish('job1', { status: 'succeeded', result: { kind: 'proposal', proposalId: 'p1' } })
  await cards.onJobFinished('job1')
  const refreshes: string[] = []
  review.review.refreshProposal = async (_actor, _trip, proposalId) => { refreshes.push(proposalId) }
  await cards.handle(click(mia, `wm:generate:revise:${tripId}:p1`, generate, { fields: { instruction: 'Start Day 3 at 11:00' } }))
  assert.equal(sent.shown.get(generate.messageId)!.embeds[0].title, 'Working')
  // The revision finishes: p1 is replaced by p2, so the #20 card of p1 is redrawn as out of date.
  trips.proposals.set('p1', { ...draft(), status: 'stale' })
  trips.proposals.set('p2', draft('p2'))
  trips.finish('job2', { status: 'succeeded', result: { kind: 'proposal', proposalId: 'p2' } })
  await cards.onJobFinished('job2')
  assert.deepEqual(refreshes, ['p1'])
  assert.equal(sent.shown.get(generate.messageId)!.embeds[0].title, 'Plan ready')
})

test('#19 a failed request closes once a later plan was applied, and Try again refuses a stale click', async () => {
  const { cards, sent, trips, click } = setupCards()
  const summary = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  await cards.handle(click(alex, idOf(sent.shown.get(summary.messageId)!, 'Generate plan'), summary))
  const generate = sent.posts.at(-1)!.address
  trips.finish('job1', { status: 'failed', error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The planner did not answer.' } })
  await cards.onJobFinished('job1')
  const failed = sent.shown.get(generate.messageId)!
  assert.deepEqual(labels(failed), [['Try again', 1], ['Open in app', 5]])

  // Someone applied another plan since: the request is closed.
  trips.view.accepted = { version: 1, itinerary: { days: [] }, confirmedBy: [] } as unknown as TripView['accepted']
  await cards.refresh(alex, generate)
  const closed = sent.shown.get(generate.messageId)!
  assert.deepEqual(labels(closed), [['Open in app', 5]])
  assert.match(description(closed), /^The planner did not answer\.\nA newer plan has been applied since, so this request is closed\.$/)
  const calls = trips.calls.length
  await cards.handle(click(mia, idOf(failed, 'Try again'), generate))
  assert.equal(trips.calls.length, calls)
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'A newer plan was applied')
})

test('#11 reaction buttons say what they mean (emoji, word, count), keep their custom IDs, and the count follows the votes', () => {
  const view = demoView()
  const candidate = view.memory.candidates.find(item => item.id === 'tamsui')!
  candidate.votes = [{ memberId: 'mia', value: 'heart' }, { memberId: 'alex', value: 'heart' }, { memberId: 'ben', value: 'cross' }]
  const card = buildPlaceCard(view, candidate, appOrigin)
  const votes = card.components.flatMap(row => row.components).filter(item => 'custom_id' in item && item.custom_id.startsWith('wm:place:') && !/branches|switch/.test(item.custom_id))
  assert.deepEqual(votes.map(item => [item.label, 'emoji' in item ? item.emoji?.name : null, 'custom_id' in item ? item.custom_id : null]), [
    ['Must go 2', '❤️', react('heart')], ['Want to 0', '✅', react('check')], ['No opinion 0', '➖', react('minus')], ['Skip 1', '❌', react('cross')],
  ])
  // The two that testers mixed up can no longer be told apart only by their symbol.
  assert.notEqual(votes[2].label, votes[3].label)
  limits(card)
})

test('#11 for a place Waymark suggested shows the reason and up to three https sources instead of the original post', () => {
  const view = demoView()
  const candidate = view.memory.candidates.find(item => item.id === 'tamsui')!
  candidate.suggested = { by: 'mia', at: '2026-11-01T00:00:00Z', reason: 'Fills the open afternoon.', links: [
    { url: 'https://example.com/a', title: 'Guide A' }, { url: 'http://example.com/insecure', title: 'Plain http' },
    { url: 'https://example.com/b_(x)', title: 'Guide B' }, { url: 'https://example.com/c', title: 'Guide C' }, { url: 'https://example.com/d', title: 'Guide D' },
  ] }
  const card = buildPlaceCard(view, candidate, appOrigin)
  const embed = card.embeds[0]
  assert.match(embed.description!, /✨ \*\*Suggested by Waymark\*\* — Fills the open afternoon\./)
  assert.equal(embed.fields!.find(field => field.name === 'Original post'), undefined)
  const sources = embed.fields!.find(field => field.name === 'Sources')!.value
  assert.equal(sources, '[Guide A](https://example.com/a) · [Guide B](https://example.com/b_%28x%29) · [Guide C](https://example.com/c)')
  assert.ok(!card.components.flatMap(row => row.components).some(item => item.label === 'Original post'))
  assert.equal(card.components.flatMap(row => row.components).filter(item => 'custom_id' in item && item.custom_id.startsWith('wm:place:')).length, 4, 'the four votes stay')
  limits(card)
})

test('the welcome card names the trip, says the bot reads nothing until mentioned, and is public and buttonless', () => {
  const welcome = buildWelcomeCard('Taipei <b>Fall</b> Trip', '123456789')
  assert.equal(welcome.embeds[0].title, 'Hi, I\u2019m Waymark')
  assert.match(welcome.embeds[0].description!, /trip planner for \*\*Taipei .*Fall.* Trip\*\*/)
  assert.match(welcome.embeds[0].description!, /don.t read this channel until someone mentions <@123456789> and chooses which messages I may read/)
  assert.match(welcome.embeds[0].description!, /a place, a question, .summarize., or a change to the plan/)
  assert.deepEqual(welcome.components, [])
  assert.equal(welcome.flags, undefined)
  assert.deepEqual(welcome.allowed_mentions, { parse: [] })
  assert.match(buildWelcomeCard('Trip').embeds[0].description!, /mentions @Waymark/)
  assert.match(buildWelcomeCard('Trip', 'not-an-id').embeds[0].description!, /mentions @Waymark/)
  assert.ok(buildWelcomeCard('x'.repeat(5000)).embeds[0].description!.length < 4096)
})

test('#19 a planner answer that changes nothing closes the card with "Nothing to change" and the notes, and offers no buttons', async () => {
  const { cards, sent, trips, click } = setupCards()
  const summary = await cards.postSummaryCard(alex, tripId, 's1', channelId, guildId)
  await cards.handle(click(alex, idOf(sent.shown.get(summary.messageId)!, 'Generate plan'), summary))
  trips.finish('job1', { status: 'succeeded', result: { kind: 'answer', notes: ['Day 2 already has lunch at 12:00, so nothing moves.', 'Ben\'s pick stays on the shortlist.'] } })
  await cards.onJobFinished('job1')
  const answered = sent.edits.at(-1)!.message
  assert.equal(answered.embeds[0].title, 'Nothing to change')
  assert.equal(description(answered), '• Day 2 already has lunch at 12:00, so nothing moves.\n• Ben\'s pick stays on the shortlist.')
  assert.deepEqual(answered.components, [])
  assert.doesNotMatch(JSON.stringify(answered), /without a proposal|Try again/)
  // A single note is plain text; a long list is capped, with the rest left to the app.
  assert.equal(description(buildGenerateCard(trips.view, { kind: 'answered', notes: ['Stays as it is.'] }, appOrigin)), 'Stays as it is.')
  const long = buildGenerateCard(trips.view, { kind: 'answered', notes: Array.from({ length: 9 }, () => '<'.repeat(1000)) }, appOrigin)
  limits(long)
  assert.match(description(long), /\n\+3 more notes in the app$/)
})

test('a stale button answers privately without promising a new version', () => {
  const note = buildErrorNote(new TripError(409, 'STALE_BASE', 'Refresh this trip and review the new version.'))
  assert.equal(note.embeds[0].title, 'Out of date')
  assert.doesNotMatch(note.embeds[0].description!, /Refresh this trip|review the new version/)
  assert.match(note.embeds[0].description!, /mention Waymark to ask for a new proposal/)
  assert.equal(note.flags, 64)
})

test('the restore card lists the earlier versions with one button each, says it restores whole versions, and links to the version history', () => {
  const view = demoView()
  const version = (n: number, extra: object = {}) => ({ version: n, differences: [`Change ${n}`], confirmedBy: [], current: false, ...extra })
  const versions = [version(6, { current: true }), version(5, { acceptedBy: 'mia', acceptedAt: '2026-11-19T08:00:00.000Z' }), version(4), version(3), version(2), version(1)]
  const card = buildRestoreCard(view, versions, appOrigin, '我可以幫你改回舊版本，請選一個。')
  limits(card)
  assert.equal(card.embeds[0].title, 'Go back to an earlier version')
  const text = description(card)
  assert.match(text, /^我可以幫你改回舊版本，請選一個。\n\n\*\*v5\*\* · applied by Mia · <t:\d+:R> · Change 5\n\*\*v4\*\* · Change 4\n\*\*v3\*\* · Change 3\n\*\*v2\*\* · Change 2\n\n/)
  assert.match(text, /Restores every day of the version you pick; ask Waymark for a change to one day instead\.$/)
  assert.doesNotMatch(text, /v6|v1\b/)
  assert.deepEqual(labels(card).map(([label]) => label), ['Restore v5', 'Restore v4', 'Restore v3', 'Restore v2', 'Open version history'])
  assert.equal(idOf(card, 'Restore v4'), `wm:restore:propose:${tripId}:4`)
  assert.deepEqual(parseCardComponent(idOf(card, 'Restore v4')), { kind: 'restore', action: 'propose', tripId, target: '4' })
  assert.equal((buttons(card).at(-1) as { url: string }).url, `${appOrigin}/trips/${tripId}`)
  // Nothing earlier: no buttons to press, only the link.
  const only = buildRestoreCard(view, [version(1, { current: true })], appOrigin)
  assert.equal(only.embeds[0].title, 'No earlier version to go back to')
  assert.deepEqual(labels(only).map(([label]) => label), ['Open version history'])
})
