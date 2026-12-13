import { presentView } from '../trip/roles.js'
import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { Actor, AsyncCommand, Command, JobRef, ManualChange, Source, SyncCommand, TripView } from '@waymark/contracts'
import { readTrip, seedDemo, testDatabase } from '../db/index.js'
import { buildLocalServer } from '../http/server.js'
import { getJob, runManualJob } from '../review/manual-jobs.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { getAccepted, getProposal, memberTrip, runCommand, TripError } from '../review/service.js'
import { createReviewAdapter, type AuthenticatedReviewInteraction, type ReviewAdapterOptions, type ReviewMessageAddress } from './review-adapter.js'
import { createDiscordStore } from './store.js'
import { buildCalendarLinkNote, buildChangeProposalCard, buildVersionCard, parseReviewComponent, type ReviewMessage } from './review-cards.js'

const appOrigin = 'https://waymark.example.test'
const tripId = 'taipei'
const proposalId = 'p7'
const alex = { memberId: 'alex' }
const mia = { memberId: 'mia' }
const ben = { memberId: 'ben' }
const snowflake = () => String(randomInt(10 ** 13, 10 ** 14))
const forbidden = (error: unknown) => error instanceof TripError && error.code === 'FORBIDDEN'
const orange = 0xefa12a
const green = 0x248046
const grey = 0x4e5058
const blurple = 0x5865f2
const source = { fields: [{ name: 'Source', value: 'Mia · Start Day 3 at 11:00 and skip Chiang Kai-shek Memorial Hall.' }],
  footer: { text: 'Based on v1 · memory revision 4' } }

function setup(t: TestContext, options: { registerProposal?: boolean; adapter?: ReviewAdapterOptions } = {}) {
  const db = testDatabase()
  seedDemo(db)
  seedReviewDemo(db)
  const initial = readTrip(db, tripId)!
  const address = { channelId: initial.trip.channelId, messageId: snowflake() }
  type Sent = { address: ReviewMessageAddress; message: ReviewMessage }
  const edits: Sent[] = []
  const posts: Sent[] = []
  const replies: Sent[] = []
  const updates: { interaction: AuthenticatedReviewInteraction; message: ReviewMessage }[] = []
  const runCalls: { actor: Actor; key: string; kind: Command['kind'] }[] = []
  const channelChecks: { actor: Actor; channelId: string }[] = []
  const allowed = new Set(initial.members.map(member => member.id))
  let failNextEdit = false
  let failNextPost = false
  let waitForEdit: (() => Promise<void>) | undefined

  async function run(actor: Actor, tripId: string, command: SyncCommand, key: string): Promise<TripView>
  async function run(actor: Actor, tripId: string, command: AsyncCommand, key: string, source?: Source): Promise<JobRef>
  async function run(actor: Actor, tripId: string, command: Command, key: string): Promise<TripView | JobRef> {
    runCalls.push({ actor, key, kind: command.kind })
    assert.ok(['decide', 'confirm', 'unconfirm', 'pause'].includes(command.kind))
    return runCommand(db, tripId, actor.memberId, key, command as SyncCommand)
  }

  const make = (adapterOptions?: ReviewAdapterOptions) => createReviewAdapter({
    async forChannel(actor, channelId) {
      channelChecks.push({ actor, channelId })
      const view = readTrip(db, tripId)!
      return allowed.has(actor.memberId) && view.trip.channelId === channelId ? view.trip : null
    },
    async view(actor, id) {
      return memberTrip(db, id, actor.memberId)
    },
    async proposal(actor, id, proposal) {
      return getProposal(db, memberTrip(db, id, actor.memberId), proposal)
    },
    async acceptedVersion(actor, id, version) {
      return getAccepted(db, memberTrip(db, id, actor.memberId), version)
    },
    run,
  }, {
    async editMessage(address, message) {
      const wait = waitForEdit
      waitForEdit = undefined
      if (wait) await wait()
      if (failNextEdit) {
        failNextEdit = false
        throw new Error('Simulated Discord edit failure.')
      }
      edits.push({ address, message })
    },
    async postMessage(channelId, message) {
      if (failNextPost) {
        failNextPost = false
        throw new Error('Simulated Discord post failure.')
      }
      const posted = { channelId, messageId: snowflake() }
      posts.push({ address: posted, message })
      return posted
    },
    async replyPrivately(interaction, message) {
      const reply = { channelId: interaction.channelId, messageId: snowflake() }
      replies.push({ address: reply, message })
      return reply
    },
    async updateReply(interaction, message) {
      updates.push({ interaction, message })
    },
  }, appOrigin, adapterOptions)
  const adapter = make(options.adapter)
  if (options.registerProposal !== false) adapter.register({ ...address, tripId, proposalId })

  const alexToken = randomUUID()
  const miaToken = randomUUID()
  const expiresAt = Date.now() + 60_000
  const app = buildLocalServer(db, new Map([
    [alexToken, { ...alex, expiresAt }],
    [miaToken, { ...mia, expiresAt }],
  ]))
  t.after(async () => { await app.close(); db.close() })
  const url = `/api/v1/trips/${tripId}`
  async function readHttp(token = miaToken) {
    const response = await app.inject({ url, headers: { authorization: `Bearer ${token}` } })
    assert.equal(response.statusCode, 200, response.body)
    return response.json<TripView>()
  }
  async function postHttp(command: SyncCommand) {
    const response = await app.inject({ url: `${url}/commands`, method: 'POST',
      headers: { authorization: `Bearer ${miaToken}`, 'idempotency-key': randomUUID() }, payload: command })
    assert.equal(response.statusCode, 200, response.body)
    return response.json<TripView>()
  }
  function event(member: Actor, customId: string, at: ReviewMessageAddress = address) {
    return { ...at, ...member, id: snowflake(), customId }
  }
  function holdEdit() {
    let release!: () => void
    let started!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const inFlight = new Promise<void>(resolve => { started = resolve })
    waitForEdit = () => { started(); return blocked }
    return { inFlight, release }
  }
  // Applies p7 over HTTP and lets `member` press Confirm version on the refreshed #20.
  async function postVersionCard(member: Actor = mia) {
    await postHttp({ kind: 'decide', proposalId, action: 'apply' })
    const applied = await adapter.refresh(member, address)
    await adapter.handle(event(member, clickId(applied, 'Confirm version')))
    return { applied, version: posts.at(-1)! }
  }
  return { adapter, make, initial, address, db, edits, posts, replies, updates, allowed, runCalls, channelChecks, event, readHttp,
    postHttp, alexToken, holdEdit, postVersionCard, failEdit: () => { failNextEdit = true }, failPost: () => { failNextPost = true } }
}

function buttons(message: ReviewMessage) {
  return message.components[0]?.components ?? []
}

function labels(message: ReviewMessage) {
  return buttons(message).map(button => [button.label, button.style])
}

function clickId(message: ReviewMessage, label: string): string {
  const button = buttons(message).find(button => button.label === label)
  assert.ok(button && 'custom_id' in button)
  return button.custom_id
}

function description(message: ReviewMessage): string {
  return message.embeds[0].description ?? ''
}

function manualProposal(db: ReturnType<typeof setup>['db'], changes: ManualChange[]) {
  const { jobId } = runManualJob(db, tripId, mia.memberId, randomUUID(), {
    kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'manual', changes },
  })
  const view = memberTrip(db, tripId, mia.memberId)
  const job = getJob(db, view, jobId)
  assert.ok(job.status === 'succeeded' && job.result.kind === 'proposal')
  return getProposal(db, view, job.result.proposalId)
}

test('the Day 3 proposal card compares v1 with the preview in trip time and links the exact proposal', async t => {
  const { adapter, address, initial } = setup(t)
  const card = await adapter.refresh(alex, address)
  assert.equal(card.content, '')
  assert.equal(card.flags, undefined)
  assert.deepEqual(card.allowed_mentions, { parse: [] })
  assert.deepEqual(card.embeds, [{
    title: 'Change proposal · Day 3', color: orange, ...source,
    description: '`~` Start ~~08:30~~ → **11:00**\n`−` ~~Chiang Kai-shek Memorial Hall~~ · Back to shortlist\n\nDay 1 and Day 2 unchanged',
  }])
  assert.doesNotMatch(JSON.stringify(card), /\d{4}-\d{2}-\d{2}T\d{2}/)
  assert.deepEqual(labels(card), [['Apply', 3], ['Keep original', 2], ['Open in app', 5]])
  assert.deepEqual(buttons(card).at(-1), {
    type: 2, style: 5, label: 'Open in app', url: `${appOrigin}/trips/taipei/proposals/p7`,
  })
  assert.throws(() => buildChangeProposalCard(initial, initial.pending[0], 'http://localhost:3000'))
  assert.throws(() => buildChangeProposalCard(initial, initial.pending[0], `${appOrigin}/base`))

  // Without the base itinerary the card lists the stored differences, still in trip time.
  const fallback = buildChangeProposalCard(initial, initial.pending[0], appOrigin, null)
  assert.equal(fallback.embeds[0].title, 'Change proposal')
  assert.equal(description(fallback),
    '• Day 3 departure 08:30 → 11:00\n• Day 3 · Remove Chiang Kai-shek Memorial Hall')
})

test('cards stay within Discord embed limits, escape member text and keep quoted links from previewing', async t => {
  const { initial } = setup(t)
  const view = structuredClone(initial)
  for (const candidate of view.memory.candidates) candidate.label = '*'.repeat(1000)
  view.members[0].name = '_'.repeat(500)
  view.memory.sources.find(item => item.id === 'm3')!.text = 'See https://example.com/a_b?x=1 **now** ' + '<'.repeat(1000)
  const preview = structuredClone(view.accepted!.itinerary)
  for (const day of preview.days) {
    day.departAt = day.departAt.replace(/T\d\d/, 'T07')
    Object.assign(day, { stops: [], legs: [], split: null })
  }
  const long = buildChangeProposalCard(view, { ...view.pending[0], preview, sourceIds: ['m3', 'missing', 'm3'],
    warnings: [{ code: 'test', message: '<'.repeat(1000) }] }, appOrigin)
  const embed = long.embeds[0]
  const fields = embed.fields ?? []
  assert.ok(embed.title.length <= 256 && (embed.description ?? '').length <= 4096)
  for (const field of fields) assert.ok(field.name.length <= 256 && field.value.length <= 1024)
  const total = embed.title.length + (embed.description ?? '').length + (embed.footer?.text.length ?? 0)
    + fields.reduce((sum, field) => sum + field.name.length + field.value.length, 0)
  assert.ok(total <= 6000, String(total))
  assert.equal(embed.title, 'Change proposal · Day 1, Day 2 and Day 3')
  assert.match(description(long), /^`~` Day 1 · Start ~~10:00~~ → \*\*07:00\*\*\n`−` Day 1 · ~~(\\\*)+…~~ · Back to shortlist\n/)
  assert.match(description(long), /\+\d+ more changes in the app(, incl\. \d+ removals?)?\.\n\n\*\*Note\*\* (\\<)+…$/)
  assert.match(fields[0].value, /^(\\_)+… · See <https:\/\/example\.com\/a_b\?x=1> \\\*\\\*now\\\*\\\* (\\<)+…\n/)
  assert.match(fields[0].value, /\nmissing · not in this snapshot\nMore sources in the app\.$/)
})

test('a proposal over two days names both and goes out of date when another version is applied', async t => {
  const { adapter, db, address, postHttp } = setup(t)
  const proposal = manualProposal(db, [
    { kind: 'retime', stopId: 's1', start: '2026-11-20T10:30:00+08:00', end: '2026-11-20T10:45:00+08:00' },
    { kind: 'add_stop', date: '2026-11-21', candidateId: 'bopiliao', start: '2026-11-21T14:00:00+08:00', end: '2026-11-21T15:00:00+08:00' },
  ])
  const second = { channelId: address.channelId, messageId: snowflake() }
  adapter.register({ ...second, tripId, proposalId: proposal.id })
  const rows = '`~` Day 1 · Taipei Main Station ~~10:00–10:15~~ → **10:30–10:45**\n`+` Day 2 · Bopiliao Historic Block **14:00–15:00**'
  const pending = await adapter.refresh(alex, second)
  assert.equal(pending.embeds[0].title, 'Change proposal · Day 1 and Day 2')
  assert.equal(description(pending), `${rows}\n\nDay 3 unchanged`)

  await postHttp({ kind: 'decide', proposalId, action: 'apply' })
  const stale = await adapter.refresh(alex, second)
  assert.equal(stale.embeds[0].title, 'Change proposal · Day 1 and Day 2')
  assert.equal(stale.embeds[0].color, grey)
  assert.equal(description(stale),
    `**Out of date:** the trip changed after this proposal (for example a place was removed). Mention Waymark to ask again.\n\nIt proposed:\n${rows}`)
  assert.deepEqual(buttons(stale), [{ type: 2, style: 5, label: 'Open in app', url: `${appOrigin}/trips/taipei/proposals/${proposal.id}` }])
})

test('Apply turns #20 into the applied summary and Confirm version posts a single #21 for v2', async t => {
  const { adapter, address, edits, posts, readHttp, event, runCalls, initial } = setup(t)
  const pending = await adapter.refresh(alex, address)
  const apply = event(alex, clickId(pending, 'Apply'))
  assert.equal(await adapter.handle(apply), true)
  const applied = edits.at(-1)!
  assert.deepEqual(applied.address, address)
  assert.deepEqual(applied.message.embeds, [{
    title: '✓ Applied · Itinerary v2', color: green, ...source,
    description: '`~` Day 3 **11:00**\n`−` Chiang Kai-shek Memorial Hall · On shortlist',
  }])
  assert.deepEqual(labels(applied.message), [['Confirm version', 1], ['Open in app', 5]])
  assert.deepEqual(buttons(applied.message).at(-1), { type: 2, style: 5, label: 'Open in app', url: `${appOrigin}/trips/taipei` })
  assert.equal(posts.length, 0)

  const view = await readHttp()
  assert.equal(view.accepted?.version, 2)
  assert.deepEqual(view.accepted?.confirmedBy, [])
  const days = view.accepted!.itinerary.days
  assert.deepEqual(days.slice(0, 2), initial.accepted!.itinerary.days.slice(0, 2))
  assert.deepEqual(days[2].split, initial.accepted!.itinerary.days[2].split)
  assert.equal(days[2].departAt, '2026-11-22T11:00:00+08:00')
  assert.ok(!days[2].stops.some(stop => stop.id === 'sMemorial'))
  assert.ok(view.memory.candidates.some(candidate => candidate.id === 'memorial'))

  const confirmVersion = event(mia, clickId(applied.message, 'Confirm version'))
  assert.equal(await adapter.handle(confirmVersion), true)
  assert.equal(posts.length, 1)
  const version = posts[0]
  assert.equal(version.address.channelId, address.channelId)
  assert.deepEqual(version.message.embeds, [{
    title: 'Itinerary v2', color: blurple,
    description: 'Day 3 starts 11:00 · Chiang Kai-shek Memorial Hall on shortlist\n\n✓ Mia ○ Alex ○ Ben ○ Yuki\n`1 / 4`',
  }])
  assert.deepEqual(labels(version.message), [['Confirm', 3], ['Unconfirm', 2], ['Save & finish', 2], ['Open in app', 5]])
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, ['mia'])

  // Replays return stored results. Confirm version redraws the existing #21 instead of posting again.
  assert.equal(await adapter.handle(apply), true)
  assert.equal(edits.at(-1)!.message.embeds[0].title, '✓ Applied · Itinerary v2')
  await adapter.handle(confirmVersion)
  await adapter.handle(event(alex, clickId(applied.message, 'Confirm version')))
  assert.equal(posts.length, 1)
  assert.deepEqual(edits.at(-1)!.address, version.address)
  assert.match(description(edits.at(-1)!.message), /\n✓ Mia ✓ Alex ○ Ben ○ Yuki\n`2 \/ 4`$/)
  assert.deepEqual(runCalls.map(call => [call.actor.memberId, call.kind, call.key]), [
    ['alex', 'decide', apply.id], ['mia', 'confirm', confirmVersion.id], ['alex', 'decide', apply.id],
    ['mia', 'confirm', confirmVersion.id], ['alex', 'confirm', runCalls.at(-1)!.key],
  ])
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, ['mia', 'alex'])
})

test('an HTTP Apply refreshes #20 and the #21 buttons record the actual clicker', async t => {
  const { adapter, address, event, postHttp, readHttp, edits, alexToken, postVersionCard } = setup(t)
  await adapter.refresh(mia, address)
  const { applied, version } = await postVersionCard(alex)
  assert.equal(applied.embeds[0].title, '✓ Applied · Itinerary v2')
  assert.deepEqual((await readHttp(alexToken)).accepted?.confirmedBy, ['alex'])
  const confirm = event(mia, clickId(version.message, 'Confirm'), version.address)
  await adapter.handle(confirm)
  await adapter.handle(confirm)
  assert.match(description(edits.at(-1)!.message), /✓ Mia ✓ Alex ○ Ben ○ Yuki\n`2 \/ 4`$/)
  await adapter.handle(event(mia, clickId(version.message, 'Unconfirm'), version.address))
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, ['alex'])
  await adapter.handle(event(alex, clickId(version.message, 'Unconfirm'), version.address))
  assert.match(description(edits.at(-1)!.message), /○ Mia ○ Alex ○ Ben ○ Yuki\n`0 \/ 4`$/)
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, [])

  // #20 and #21 accept only their own buttons.
  await assert.rejects(adapter.handle({ ...confirm, ...address, id: snowflake() }), forbidden)
  await assert.rejects(adapter.handle(event(alex, clickId(applied, 'Confirm version'), version.address)), forbidden)
  assert.throws(() => adapter.register({ ...address, tripId, proposalId, card: 'version' }), /cannot be rebound/)

  // Refreshing #20 after an app confirmation redraws the #21 below it too.
  await postHttp({ kind: 'confirm', planVersion: 2 })
  const before = edits.length
  await adapter.refresh(mia, address)
  assert.deepEqual(edits.slice(before).map(edit => edit.address), [address, version.address])
  assert.match(description(edits.at(-1)!.message), /`1 \/ 4`$/)
})

test('Confirm version repaints the existing #21 when it was registered before #20', async t => {
  const { adapter, address, posts, edits, event, postHttp } = setup(t, { registerProposal: false })
  await postHttp({ kind: 'decide', proposalId, action: 'apply' })
  // A restarted bot may re-register the #21 card first; the link must not depend on the order.
  const version = { channelId: address.channelId, messageId: snowflake() }
  adapter.register({ ...version, tripId, proposalId, card: 'version' })
  adapter.register({ ...address, tripId, proposalId })
  const applied = await adapter.refresh(mia, address)
  const before = edits.length
  assert.equal(await adapter.handle(event(mia, clickId(applied, 'Confirm version'))), true)
  assert.equal(posts.length, 0)
  assert.deepEqual(edits.slice(before).map(edit => edit.address).at(-1), version)
})

test('Keep original closes the card without writing a new version', async t => {
  const { adapter, address, edits, readHttp, event, initial } = setup(t)
  const card = await adapter.refresh(alex, address)
  await adapter.handle(event(alex, clickId(card, 'Keep original')))
  const closed = edits.at(-1)!.message
  assert.deepEqual(closed.embeds, [{ title: '✕ Kept original · still v1', color: grey, ...source }])
  assert.deepEqual(buttons(closed), [{
    type: 2, style: 5, label: 'View proposal again', url: `${appOrigin}/trips/taipei/proposals/p7`,
  }])
  assert.deepEqual((await readHttp()).accepted, initial.accepted)
  await assert.rejects(adapter.handle(event(mia, clickId(card, 'Apply'))), { code: 'ALREADY_DECIDED' })
  assert.equal(edits.at(-1)!.message.embeds[0].title, '✕ Kept original · still v1')
})

test('Save & finish previews what is saved, can be cancelled, then pauses collection once', async t => {
  const { adapter, event, readHttp, edits, replies, updates, runCalls, postVersionCard } = setup(t)
  const { version } = await postVersionCard(mia)
  const finish = clickId(version.message, 'Save & finish')
  const editCount = edits.length

  await adapter.handle(event(alex, finish, version.address))
  assert.equal(replies.length, 1)
  const dialog = replies[0]
  assert.equal(dialog.message.flags, 64)
  assert.deepEqual(dialog.message.embeds, [{
    title: 'Save & finish?',
    description: 'Version v2 is kept. New messages are no longer collected.\n\n'
      + '• Itinerary v2 · 3 days · 6 stops\n• Confirmed `1 / 4` · Mia\n• Trip memory · 9 places · 6 sources',
  }])
  assert.deepEqual(labels(dialog.message), [['Cancel', 2], ['Save & finish', 4]])
  assert.equal(edits.length, editCount)
  assert.equal((await readHttp()).collection, 'active')

  await adapter.handle(event(alex, clickId(dialog.message, 'Cancel'), dialog.address))
  assert.deepEqual(updates.map(update => [update.interaction.messageId, update.message.embeds[0].title]),
    [[dialog.address.messageId, 'Cancelled · nothing changed']])
  assert.deepEqual(updates[0].message.components, [])
  assert.equal((await readHttp()).collection, 'active')
  assert.ok(!runCalls.some(call => call.kind === 'pause'))

  await adapter.handle(event(alex, finish, version.address))
  const second = replies[1]
  const save = event(alex, clickId(second.message, 'Save & finish'), second.address)
  // The dialog's buttons only work on the dialog that was sent to the member.
  await assert.rejects(adapter.handle({ ...save, ...version.address }), forbidden)
  await assert.rejects(adapter.handle({ ...save, messageId: snowflake() }), forbidden)
  assert.equal(await adapter.handle(save), true)
  const view = await readHttp()
  assert.equal(view.collection, 'paused')
  assert.equal(view.accepted?.version, 2)
  const saved = edits.at(-1)!
  assert.deepEqual(saved.address, version.address)
  assert.deepEqual(saved.message.embeds, [{
    title: 'Saved · collection paused', color: grey,
    description: 'Itinerary v2 · `1 / 4` confirmed\n\n✓ Mia ○ Alex ○ Ben ○ Yuki',
  }])
  // Download .ics is a button that answers privately with a fresh signed link, not a link to a route that needs a login.
  assert.deepEqual(labels(saved.message), [['Open in app', 5], ['Download .ics', 2]])
  assert.deepEqual(buttons(saved.message).slice(0, 2).map(button => 'url' in button ? button.url : button.custom_id),
    [`${appOrigin}/trips/taipei`, 'wm:review:download:taipei:2'])
  assert.deepEqual(updates.at(-1)!.message.embeds, [{
    title: 'Saved · collection paused', color: grey, description: 'Itinerary v2 · `1 / 4` confirmed',
  }])

  // A replay reuses the stored pause, and an older Save & finish button only redraws the saved card.
  assert.equal(await adapter.handle(save), true)
  await adapter.handle(event(ben, finish, version.address))
  assert.equal(edits.at(-1)!.message.embeds[0].title, 'Saved · collection paused')
  // Ben still gets a private answer, not a silent repaint.
  assert.equal(replies.length, 3)
  assert.equal(replies[2].message.embeds[0].title, 'Already saved · collection is paused')
  assert.equal(replies[2].message.flags, 64)
  assert.deepEqual(replies[2].message.components, [])
  assert.deepEqual(runCalls.filter(call => call.kind === 'pause').map(call => call.key), [save.id, save.id])

  // Saved is final on the card: the confirmations stay as a record, with no Confirm or Unconfirm left to press.
  assert.deepEqual(buttons(edits.at(-1)!.message).map(button => button.label), ['Open in app', 'Download .ics'])
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, ['mia'])
})

test('copied buttons, revoked access, foreign plans and malformed commands cannot write', async t => {
  const { adapter, address, initial, db, edits, allowed, runCalls, event, readHttp } = setup(t)
  const card = await adapter.refresh(alex, address)
  const apply = event(alex, clickId(card, 'Apply'))
  await assert.rejects(adapter.handle({ ...apply, messageId: snowflake() }), forbidden)
  await assert.rejects(adapter.handle({ ...apply, channelId: 'another-channel' }), forbidden)
  await assert.rejects(adapter.handle({ ...apply, customId: 'wm:review:apply:other:p7' }), forbidden)
  await assert.rejects(adapter.handle({ ...apply, customId: 'wm:review:apply:taipei:p8' }), forbidden)
  // Version, #21 and dialog buttons cannot act on a pending #20.
  for (const action of ['version', 'confirm', 'unconfirm', 'finish', 'save', 'cancel']) {
    await assert.rejects(adapter.handle({ ...apply, id: snowflake(), customId: `wm:review:${action}:taipei:2` }), forbidden)
  }
  assert.throws(() => adapter.register({ ...address, tripId, proposalId: 'p8' }), /cannot be rebound/)
  allowed.delete(alex.memberId)
  await assert.rejects(adapter.handle(apply), forbidden)
  await assert.rejects(adapter.refresh(alex, address), forbidden)
  assert.equal(await adapter.handle({ ...apply, id: 'bad' }), false)
  for (const customId of [
    'wm:review:reject:taipei:p7:mia', 'wm:review:confirm:taipei:01', 'wm:review:confirm:taipei:9007199254740992',
    'wm:review:pause:taipei:2', 'wm:review:save:taipei:p7', 'wm:review:finish:taipei:0', 'wm:review:version:taipei:v2',
    'wm:review:apply:taipei:../p7', `wm:review:apply:taipei:${'x'.repeat(100)}`,
  ]) {
    assert.equal(parseReviewComponent(customId), null)
    assert.equal(await adapter.handle({ ...apply, customId }), false)
  }
  assert.deepEqual(runCalls, [])
  assert.equal(edits.length, 1)
  assert.deepEqual(await readHttp(), presentView(db, initial))
})

test('failed Discord edits and posts can replay the committed action without resetting a later HTTP confirmation', async t => {
  const { adapter, address, event, postHttp, readHttp, edits, posts, failEdit, failPost } = setup(t)
  const card = await adapter.refresh(alex, address)
  const apply = event(alex, clickId(card, 'Apply'))
  failEdit()
  await assert.rejects(adapter.handle(apply), /Simulated Discord edit failure/)
  assert.equal((await readHttp()).accepted?.version, 2)
  assert.equal(edits.length, 1)
  await postHttp({ kind: 'confirm', planVersion: 2 })
  await adapter.handle(apply)
  const applied = edits.at(-1)!.message
  assert.equal(applied.embeds[0].title, '✓ Applied · Itinerary v2')
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, ['mia'])

  const confirmVersion = event(alex, clickId(applied, 'Confirm version'))
  failPost()
  await assert.rejects(adapter.handle(confirmVersion), /Simulated Discord post failure/)
  assert.equal(posts.length, 0)
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, ['mia', 'alex'])
  await adapter.handle(confirmVersion)
  assert.equal(posts.length, 1)
  assert.match(description(posts[0].message), /\n✓ Mia ✓ Alex ○ Ben ○ Yuki\n`2 \/ 4`$/)
})

test('an in-flight edit cannot overtake the current confirmation count', async t => {
  const { adapter, event, postHttp, edits, holdEdit, postVersionCard } = setup(t)
  const { version } = await postVersionCard(alex)
  const { inFlight, release } = holdEdit()
  const unconfirmed = adapter.handle(event(alex, clickId(version.message, 'Unconfirm'), version.address))
  try {
    await inFlight
    await postHttp({ kind: 'confirm', planVersion: 2 })
    const refreshed = adapter.refresh(mia, version.address)
    release()
    await Promise.all([unconfirmed, refreshed])
  } finally {
    release()
  }
  assert.match(description(edits.at(-2)!.message), /`0 \/ 4`$/)
  assert.match(description(edits.at(-1)!.message), /`1 \/ 4`$/)
})

test('replaying a v2 confirmation cannot add consent or buttons for a later v3', async t => {
  const { adapter, address, db, event, postHttp, readHttp, edits, posts, replies, postVersionCard } = setup(t)
  const { applied, version } = await postVersionCard(alex)
  const confirm = event(alex, clickId(version.message, 'Confirm'), version.address)
  await adapter.handle(confirm)

  const { jobId } = runManualJob(db, tripId, mia.memberId, randomUUID(), {
    kind: 'plan', base: { planVersion: 2, memoryRevision: 4 },
    request: { kind: 'manual', changes: [{ kind: 'retime_day', date: '2026-11-22', departAt: '2026-11-22T10:30:00+08:00' }] },
  })
  const job = getJob(db, memberTrip(db, tripId, mia.memberId), jobId)
  assert.ok(job.status === 'succeeded' && job.result.kind === 'proposal')
  await postHttp({ kind: 'decide', proposalId: job.result.proposalId, action: 'apply' })
  await postHttp({ kind: 'confirm', planVersion: 3 })
  await adapter.handle(confirm)
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, ['mia'])
  const refreshed = edits.at(-1)!
  assert.deepEqual(refreshed.address, version.address)
  assert.deepEqual(refreshed.message.embeds, [{
    title: 'Itinerary v2', color: grey,
    description: '**Replaced by version 3.** Open the app to review it.\n\nDay 3 starts 11:00 · Chiang Kai-shek Memorial Hall on shortlist',
  }])
  assert.deepEqual(labels(refreshed.message), [['Open in app', 5]])
  await assert.rejects(adapter.handle(event(alex, confirm.customId, version.address)), { code: 'STALE_BASE' })
  await assert.rejects(adapter.handle({ ...confirm, id: snowflake(), customId: 'wm:review:confirm:taipei:3' }), forbidden)
  await assert.rejects(adapter.handle(event(alex, clickId(version.message, 'Save & finish'), version.address)),
    { code: 'STALE_BASE' })
  assert.equal(replies.length, 0)
  assert.equal((await readHttp()).collection, 'active')

  // #20 keeps its v1 → v2 summary and drops Confirm version.
  await assert.rejects(adapter.handle(event(mia, clickId(applied, 'Confirm version'))), { code: 'STALE_BASE' })
  const old = edits.at(-1)!
  assert.deepEqual(old.address, address)
  assert.equal(description(old.message), '**Replaced by version 3.**\n\n`~` Day 3 **11:00**\n`−` Chiang Kai-shek Memorial Hall · On shortlist')
  assert.deepEqual(labels(old.message), [['Open in app', 5]])
  assert.equal(posts.length, 1)
})

test('Download .ics answers only the clicker, with a fresh link for the version on the card, and refuses when links are off', async t => {
  const minted: unknown[][] = []
  const { adapter, event, replies, postVersionCard } = setup(t, { adapter: {
    calendarLinks: (...args) => { minted.push(args); return { url: `https://waymark.example.test/calendar/taipei.ics?n=${minted.length}`, expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() } },
  } })
  const { version } = await postVersionCard(mia)
  await adapter.handle(event(alex, clickId(version.message, 'Save & finish'), version.address))
  await adapter.handle(event(alex, clickId(replies[0].message, 'Save & finish'), replies[0].address))
  const saved = await adapter.refresh(alex, version.address)
  const download = clickId(saved, 'Download .ics')
  assert.equal(download, 'wm:review:download:taipei:2')
  const press = event(ben, download, version.address)
  assert.equal(await adapter.handle(press), true)
  assert.deepEqual(await adapter.handle(event(ben, download, version.address)), true)
  assert.deepEqual(minted.map(([trip, number, member]) => [trip, number, member]), [['taipei', 2, 'ben'], ['taipei', 2, 'ben']])
  const reply = replies.at(-1)!
  assert.equal(reply.message.flags, 64)
  assert.deepEqual(buttons(reply.message).map(button => 'url' in button && button.url), ['https://waymark.example.test/calendar/taipei.ics?n=2'])
  // A copy of the button on another message, or for a version that was never accepted, is refused.
  await assert.rejects(adapter.handle({ ...press, id: snowflake(), messageId: snowflake() }), forbidden)
  await assert.rejects(adapter.handle(event(ben, 'wm:review:download:taipei:3', version.address)), forbidden)

  const off = setup(t)
  const card = await off.postVersionCard(mia)
  await assert.rejects(off.adapter.handle(off.event(mia, 'wm:review:download:taipei:2', card.version.address)), { code: 'UNSUPPORTED_COMMAND' })
})

test('registered cards and open Save & finish dialogs come back from the store after a restart, and a dialog expires cleanly', async t => {
  const storeDb = testDatabase()
  t.after(() => storeDb.close())
  let clock = 1_000_000
  const store = createDiscordStore(storeDb, () => clock).reviews
  const options = { store, now: () => clock, dialogTtlMs: 60_000 }
  const ctx = setup(t, { adapter: options })
  const { version } = await ctx.postVersionCard(mia)
  await ctx.adapter.handle(ctx.event(alex, clickId(version.message, 'Save & finish'), version.address))
  const dialog = ctx.replies[0]
  assert.equal(store.cards().length, 2, 'the #20 and the #21 are saved')
  assert.equal(store.dialog(dialog.address)?.planVersion, 2)

  // A new adapter over the same trips and store, as after a restart. It has seen none of the clicks above.
  const restarted = ctx.make(options)
  await assert.rejects(restarted.handle(ctx.event(alex, clickId(version.message, 'Confirm'), version.address)), forbidden)
  assert.equal(restarted.restore(), 2)
  assert.equal(await restarted.handle(ctx.event(alex, clickId(version.message, 'Confirm'), version.address)), true)
  assert.deepEqual((await ctx.readHttp()).accepted?.confirmedBy, ['mia', 'alex'])
  // The dialog from before the restart still answers within its time.
  clock += 30_000
  assert.equal(await restarted.handle(ctx.event(alex, clickId(dialog.message, 'Cancel'), dialog.address)), true)
  assert.equal(ctx.updates.at(-1)!.message.embeds[0].title, 'Cancelled · nothing changed')
  // After its time it says it has expired, and nothing is paused.
  clock += 120_000
  const answers = ctx.updates.length
  assert.equal(await restarted.handle(ctx.event(alex, clickId(dialog.message, 'Save & finish'), dialog.address)), true)
  assert.equal(ctx.updates.length, answers + 1)
  assert.equal(ctx.updates.at(-1)!.message.embeds[0].title, 'This dialog has expired')
  assert.equal((await ctx.readHttp()).collection, 'active')
  // A message that was never a dialog is still refused outright.
  await assert.rejects(restarted.handle(ctx.event(alex, clickId(dialog.message, 'Cancel'), { channelId: dialog.address.channelId, messageId: snowflake() })), forbidden)
})

test('#21 says a place moved to another day once, not as a move plus an addition', () => {
  const stop = (id: string, candidateId: string, day: string, start: string) => ({
    id, candidateId, start: `${day}T${start}:00+08:00`, end: `${day}T${start.replace(/^\d\d/, h => String(Number(h) + 1).padStart(2, '0'))}:00+08:00`, sourceIds: [],
  })
  const day = (date: string, stops: ReturnType<typeof stop>[]) => ({ date, departAt: `${date}T09:00:00+08:00`, stops, legs: [], split: null })
  const base = { days: [day('2026-11-20', [stop('a', 'lunch', '2026-11-20', '12:00'), stop('b', 'mountain', '2026-11-20', '19:00')]), day('2026-11-21', [])] }
  const preview = { days: [day('2026-11-20', [stop('a', 'lunch', '2026-11-20', '13:00')]), day('2026-11-21', [stop('c', 'mountain', '2026-11-21', '19:00')])] }
  const view = {
    trip: { id: tripId, name: 'T', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-21' },
    members: [{ id: 'mia', name: 'Mia' }], collection: 'active', epoch: 1, scope: null,
    memory: { revision: 4, preferences: [], sources: [], summaries: [], candidates: [
      { id: 'lunch', label: 'Din Tai Fung', state: 'resolved', place: null, choices: [], sourceIds: [], votes: [] },
      { id: 'mountain', label: 'Elephant Mountain', state: 'resolved', place: null, choices: [], sourceIds: [], votes: [] },
    ] },
    accepted: { version: 2, itinerary: preview, confirmedBy: [] }, pending: [],
  } as unknown as TripView
  const proposal = { id: 'p', base: { planVersion: 1, memoryRevision: 4 }, status: 'accepted' as const, preview, differences: [], warnings: [], sourceIds: [] }
  const card = buildVersionCard(view, proposal, appOrigin, base)
  assert.equal(card.embeds[0].title, 'Itinerary v2')
  const summary = card.embeds[0].description!.split('\n')[0]
  assert.equal(summary, 'Din Tai Fung now 13:00–14:00 · Elephant Mountain moved to Day 2')
  assert.doesNotMatch(summary, /added/)
})

test('the Download .ics reply tells the member to press again when the link runs out', () => {
  const note = buildCalendarLinkNote(2, { url: 'https://waymark.example.test/calendar/taipei.ics?x=1', expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() })
  assert.match(note.embeds[0].description!, /^This link is only for you and works for about 15 minutes\. When it runs out, press Download \.ics again for a new link\.$/)
  assert.doesNotMatch(note.embeds[0].description!, /again for a new one/)
})

test('#21 for a version applied in the app opens with who applied it, how many confirmed and who is still missing', () => {
  const preview = { days: [{ date: '2026-11-20', departAt: '2026-11-20T09:00:00+08:00', stops: [], legs: [], split: null }] }
  const members = ['Mia', 'Alex', 'Ben', 'Yuki', 'Ann', 'Bo', 'Cy', 'Di'].map(name => ({ id: name.toLowerCase(), name }))
  const view = (confirmedBy: string[]) => ({
    trip: { id: tripId, name: 'T', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-20' },
    members, collection: 'active', epoch: 1, scope: null,
    memory: { revision: 4, preferences: [], sources: [], summaries: [], candidates: [] },
    accepted: { version: 2, itinerary: preview, confirmedBy }, pending: [],
  }) as unknown as TripView
  const proposal = { id: 'p', base: { planVersion: 1, memoryRevision: 4 }, status: 'accepted' as const, preview, differences: [], warnings: [], sourceIds: [] }
  const lead = (confirmedBy: string[], by = 'Mia') => buildVersionCard(view(confirmedBy), proposal, appOrigin, { days: [] }, by).embeds[0].description!.split('\n')[0]
  assert.equal(lead(['mia']), '**Mia applied version 2** · 1 of 8 confirmed — waiting for Alex, Ben, Yuki, Ann, Bo, Cy, 1 more')
  assert.equal(lead(['mia', 'alex', 'ben', 'yuki', 'ann', 'bo']), '**Mia applied version 2** · 6 of 8 confirmed — waiting for Cy, Di')
  assert.equal(lead(members.map(member => member.id)), '**Mia applied version 2** · everyone has confirmed ✓ (8 of 8)')
  // A name cannot break out of the bold text, and the button row is the usual one.
  assert.equal(lead([], '*x*'), '**\\*x\\* applied version 2** · 0 of 8 confirmed — waiting for Mia, Alex, Ben, Yuki, Ann, Bo, 2 more')
  const card = buildVersionCard(view([]), proposal, appOrigin, { days: [] }, 'Mia')
  assert.deepEqual(card.components[0].components.map(item => 'label' in item ? item.label : ''), ['Confirm', 'Unconfirm', 'Save & finish', 'Open in app'])
  // Without the name the card is the one Confirm version posts.
  assert.match(buildVersionCard(view([]), proposal, appOrigin, { days: [] }).embeds[0].description!, /`0 \/ 8`$/)
})

// A manual proposal on top of the current version (v2 after postVersionCard), applied over HTTP: the app's way to make v3.
async function applyAnotherVersion(ctx: ReturnType<typeof setup>, base: number, departAt: string) {
  const { jobId } = runManualJob(ctx.db, tripId, mia.memberId, randomUUID(), {
    kind: 'plan', base: { planVersion: base, memoryRevision: 4 },
    request: { kind: 'manual', changes: [{ kind: 'retime_day', date: '2026-11-22', departAt }] },
  })
  const job = getJob(ctx.db, memberTrip(ctx.db, tripId, mia.memberId), jobId)
  assert.ok(job.status === 'succeeded' && job.result.kind === 'proposal')
  await ctx.postHttp({ kind: 'decide', proposalId: job.result.proposalId, action: 'apply' })
  return job.result.proposalId
}

test('when a newer version is accepted, the earlier #20 and #21 are closed once with "Replaced by version N" and keep only Open in app', async t => {
  const storeDb = testDatabase()
  t.after(() => storeDb.close())
  const store = createDiscordStore(storeDb).reviews
  const ctx = setup(t, { adapter: { store } })
  const { applied, version } = await ctx.postVersionCard(mia)
  assert.ok(labels(applied).some(([label]) => label === 'Confirm version'))
  await ctx.adapter.settle(alex, tripId)
  assert.equal(ctx.edits.filter(edit => edit.address.messageId === version.address.messageId).length, 0, 'the current version stays as it is')

  await applyAnotherVersion(ctx, 2, '2026-11-22T10:30:00+08:00')
  const before = ctx.edits.length
  await ctx.adapter.settle(alex, tripId)
  const closed = ctx.edits.slice(before)
  assert.equal(closed.length, 2)
  const old21 = closed.find(edit => edit.address.messageId === version.address.messageId)!.message
  const old20 = closed.find(edit => edit.address.messageId === ctx.address.messageId)!.message
  assert.match(description(old21), /^\*\*Replaced by version 3\.\*\* Open the app to review it\./)
  assert.deepEqual(labels(old21), [['Open in app', 5]])
  assert.match(description(old20), /^\*\*Replaced by version 3\.\*\*\n\n/)
  assert.deepEqual(labels(old20), [['Open in app', 5]])
  assert.equal(old20.embeds[0].color, grey)

  // Idempotent, also across a restart: nothing is drawn again.
  await ctx.adapter.settle(alex, tripId)
  const restarted = ctx.make({ store })
  restarted.restore()
  await restarted.settle(alex, tripId)
  assert.equal(ctx.edits.length, before + 2)
  assert.deepEqual(restarted.openTrips(), [])
  // A failed edit is not marked closed, so the next call tries again.
  const second = setup(t, { adapter: { store: createDiscordStore(testDatabase()).reviews } })
  await second.postVersionCard(mia)
  await applyAnotherVersion(second, 2, '2026-11-22T10:30:00+08:00')
  second.failEdit()
  await assert.rejects(second.adapter.settle(alex, tripId), /Simulated Discord edit failure/)
  assert.deepEqual(second.adapter.openTrips(), [tripId])
  await second.adapter.settle(alex, tripId)
  assert.deepEqual(second.adapter.openTrips(), [])
})

test('a pending #20 whose proposal went stale is redrawn at once without Apply, saying why; a proposal kept in the app closes too', async t => {
  const { adapter, address, edits, postHttp, readHttp, event, replies, db } = setup(t)
  const pending = await adapter.refresh(alex, address)
  const applyId = clickId(pending, 'Apply')
  await adapter.settle(alex, tripId)
  assert.equal(edits.length, 1, 'a pending proposal is left alone')

  // A member removes a place in the app: the pending proposal is out of date and no new version exists.
  const view = await readHttp()
  await postHttp({ kind: 'edit_memory', memoryRevision: view.memory.revision, edit: { kind: 'exclude', candidateId: view.memory.candidates.find(item => item.state === 'resolved')!.id } })
  const proposalNow = getProposal(db, memberTrip(db, tripId, 'mia'), 'p7')
  assert.equal(proposalNow.status, 'stale')
  await adapter.settle(alex, tripId)
  const stale = edits.at(-1)!
  assert.deepEqual(stale.address, address)
  assert.match(description(stale.message), /^\*\*Out of date:\*\* the trip changed after this proposal \(for example a place was removed\)\. Mention Waymark to ask again\./)
  assert.deepEqual(labels(stale.message), [['Open in app', 5]])
  assert.equal((await readHttp()).accepted?.version, 1, 'no new version exists')
  // The old Apply button is refused, and the card was already redrawn.
  await assert.rejects(adapter.handle(event(alex, applyId)), { code: 'STALE_BASE' })
  assert.equal(replies.length, 0)
})

test('a proposal kept in the app closes its #20 at once, and #19 is told through onProposalChanged', async t => {
  const changed: string[] = []
  const { adapter, address, edits, postHttp } = setup(t, { adapter: { onProposalChanged: async (_actor, _trip, id) => { changed.push(id) } } })
  await adapter.refresh(alex, address)
  await postHttp({ kind: 'decide', proposalId, action: 'reject' })
  await adapter.settle(alex, tripId)
  assert.equal(edits.at(-1)!.message.embeds[0].title, '✕ Kept original · still v1')
  assert.deepEqual(labels(edits.at(-1)!.message), [['View proposal again', 5]])
  assert.deepEqual(changed, [proposalId])
  await adapter.settle(alex, tripId)
  assert.deepEqual(changed, [proposalId])
})

test('a proposal replaced by a newer one says so and links to the newer card when it has one', async t => {
  const { adapter, address, edits, db } = setup(t, { adapter: { guildOf: async () => '800000000000000001' } })
  await adapter.refresh(alex, address)
  // Replace p7 with a manual proposal on the same base (what Edit, or a change asked by mention, does).
  const { jobId } = runManualJob(db, tripId, mia.memberId, randomUUID(), {
    kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, replacesProposalId: proposalId,
    request: { kind: 'manual', changes: [{ kind: 'retime_day', date: '2026-11-22', departAt: '2026-11-22T10:30:00+08:00' }] },
  })
  const job = getJob(db, memberTrip(db, tripId, mia.memberId), jobId)
  assert.ok(job.status === 'succeeded' && job.result.kind === 'proposal')
  await adapter.settle(alex, tripId)
  const withoutCard = edits.at(-1)!.message
  assert.match(description(withoutCard), /^\*\*Replaced by a newer proposal\.\*\*/)
  assert.deepEqual(labels(withoutCard), [['Open newer proposal', 5]])
  assert.equal((buttons(withoutCard)[0] as { url: string }).url, `${appOrigin}/trips/taipei/proposals/${job.result.proposalId}`)
  // Once the newer proposal has its own card, a redraw links to it.
  const newer = { channelId: address.channelId, messageId: snowflake() }
  adapter.register({ ...newer, tripId, proposalId: job.result.proposalId })
  await adapter.refresh(alex, address)
  assert.deepEqual(labels(edits.at(-1)!.message), [['Jump to the newer proposal', 5], ['Open newer proposal', 5]])
  assert.equal((buttons(edits.at(-1)!.message)[0] as { url: string }).url, `https://discord.com/channels/800000000000000001/${newer.channelId}/${newer.messageId}`)
})

test('#20 shows the first three planner warnings, the ones about votes and left-out places before the routine ones, and says how many more are in the app', async t => {
  const { initial } = setup(t)
  const view = structuredClone(initial)
  const warnings = [
    { code: 'HOURS_UNKNOWN', message: 'Opening hours are not known for Bopiliao.' },
    { code: 'TRAVEL_TIGHT', message: 'Only 5 minutes between Day 1 stops.' },
    { code: 'NOTE', message: 'Lunch is a little late on Day 2.' },
    { code: 'VOTE_TIE', message: "Alex's must-go Taipei 101 was left out: it tied with Ben's pick and the day had room for one." },
    { code: 'CONSTRAINT', message: 'Yuki cannot walk far, so Day 3 stays short.' },
    { code: 'OTHER', message: 'Check the ferry timetable.' },
  ]
  const card = buildChangeProposalCard(view, { ...view.pending[0], warnings }, appOrigin)
  const text = description(card)
  assert.match(text, /\*\*Notes\*\*\n• Alex's must-go Taipei 101 was left out: it tied with Ben's pick and the day had room for one\.\n• Yuki cannot walk far, so Day 3 stays short\.\n• Lunch is a little late on Day 2\.\n\+3 more notes in the app$/)
  assert.doesNotMatch(text, /Opening hours|Only 5 minutes/)
  // One note is shown as a single line; none shows nothing.
  assert.match(description(buildChangeProposalCard(view, { ...view.pending[0], warnings: warnings.slice(3, 4) }, appOrigin)), /\n\*\*Note\*\* Alex's must-go/)
  assert.doesNotMatch(description(buildChangeProposalCard(view, { ...view.pending[0], warnings: [] }, appOrigin)), /Note/)
  // Only routine warnings still show, in the planner's order.
  assert.match(description(buildChangeProposalCard(view, { ...view.pending[0], warnings: warnings.slice(0, 2) }, appOrigin)), /• Opening hours are not known for Bopiliao\.\n• Only 5 minutes/)
  // The applied state keeps them.
  const applied = buildChangeProposalCard({ ...view, accepted: { ...view.accepted!, version: 2 } }, { ...view.pending[0], status: 'accepted', warnings }, appOrigin)
  assert.match(description(applied), /\*\*Notes\*\*\n• Alex's must-go Taipei 101 was left out/)
  // Long notes stay inside Discord's limits however many and however long.
  const huge = Array.from({ length: 8 }, (_, index) => ({ code: 'VOTE_TIE', message: `${index}` + '<'.repeat(1000) }))
  const long = buildChangeProposalCard(view, { ...view.pending[0], warnings: huge }, appOrigin)
  assert.ok((long.embeds[0].description ?? '').length <= 4096)
  assert.match(description(long), /\+5 more notes in the app$/)
})

test('a card that hides change lines says how many of the hidden ones are removals', () => {
  const stop = (n: number, start: string) => ({ id: `s${n}`, candidateId: `c${n}`, start: `2026-11-20T${start}:00+08:00`, end: `2026-11-20T${start.replace(/^\d\d/, h => String(Number(h) + 1).padStart(2, '0'))}:00+08:00`, sourceIds: [] })
  const hours = ['08', '09', '10', '11', '12', '13', '14', '15', '16', '17']
  const day = (stops: ReturnType<typeof stop>[]) => ({ date: '2026-11-20', departAt: '2026-11-20T07:00:00+08:00', stops, legs: [], split: null })
  const base = { days: [day(hours.map((hour, index) => stop(index, `${hour}:00`)))] }
  // Eight stops move half an hour later and two are dropped: the 8 shown lines are the moves, the 2 hidden are removals.
  const preview = { days: [day(hours.slice(0, 8).map((hour, index) => stop(index, `${hour}:30`)))] }
  const view = {
    trip: { id: tripId, name: 'T', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-20' },
    members: [{ id: 'mia', name: 'Mia' }], collection: 'active', epoch: 1, scope: null,
    memory: { revision: 4, preferences: [], sources: [], summaries: [], candidates: [] },
    accepted: { version: 1, itinerary: base, confirmedBy: [] }, pending: [],
  } as unknown as TripView
  const proposal = { id: 'p', base: { planVersion: 1, memoryRevision: 4 }, status: 'pending' as const, preview, differences: [], warnings: [], sourceIds: [] }
  assert.match(description(buildChangeProposalCard(view, proposal, appOrigin, base)), /\n\+2 more changes in the app, incl\. 2 removals\./)
  const one = { days: [day(hours.slice(0, 9).map((hour, index) => stop(index, `${hour}:30`)))] }
  assert.match(description(buildChangeProposalCard(view, { ...proposal, preview: one }, appOrigin, base)), /\n\+2 more changes in the app, incl\. 1 removal\./)
  // Nothing hidden that takes a place out: no removal count.
  const moves = { days: [day(hours.map((hour, index) => stop(index, `${hour}:30`)))] }
  assert.match(description(buildChangeProposalCard(view, { ...proposal, preview: moves }, appOrigin, base)), /\n\+2 more changes in the app\./)
  // The version card's one-line summary counts them too: three lines shown, seven hidden, two of them removals.
  const applied = { ...proposal, status: 'accepted' as const }
  const card = buildVersionCard({ ...view, accepted: { version: 2, itinerary: preview, confirmedBy: [] } }, applied, appOrigin, base)
  assert.match(card.embeds[0].description!.split('\n')[0], /\+7 more, incl\. 2 removals$/)
})

test('#21 shows the planner notes of the version, up to two, with the left-out places first', () => {
  const preview = { days: [{ date: '2026-11-20', departAt: '2026-11-20T09:00:00+08:00', stops: [], legs: [], split: null }] }
  const view = {
    trip: { id: tripId, name: 'T', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-20' },
    members: [{ id: 'mia', name: 'Mia' }], collection: 'active', epoch: 1, scope: null,
    memory: { revision: 4, preferences: [], sources: [], summaries: [], candidates: [] },
    accepted: { version: 2, itinerary: preview, confirmedBy: [] }, pending: [],
  } as unknown as TripView
  const warnings = [
    { code: 'HOURS_UNKNOWN', message: 'Opening hours are not known for Bopiliao.' },
    { code: 'VOTE_TIE', message: "Alex's must-go Taipei 101 was left out because of a tie." },
    { code: 'NOTE', message: 'Lunch is late.' }, { code: 'NOTE', message: 'Third.' },
  ]
  const proposal = { id: 'p', base: { planVersion: 1, memoryRevision: 4 }, status: 'accepted' as const, preview, differences: [], warnings, sourceIds: [] }
  const card = buildVersionCard(view, proposal, appOrigin, { days: [] }, 'Mia')
  assert.match(description(card), /\n\n\*\*Notes\*\*\n• Alex's must-go Taipei 101 was left out because of a tie\.\n• Lunch is late\.\n\+2 more notes in the app$/)
  assert.equal(buildVersionCard(view, { ...proposal, warnings: [] }, appOrigin, { days: [] }).embeds[0].description!.includes('Note'), false)
})
