import { presentView } from '../trip/roles.js'
import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { Actor, AsyncCommand, Command, JobRef, ManualChange, Source, SyncCommand, TripView } from '@waymark/contracts'
import { readTrip, saveTrip, seedDemo, testDatabase } from '../db/index.js'
import { buildLocalServer } from '../http/server.js'
import { getJob, runManualJob } from '../review/manual-jobs.js'
import { manualPreview } from '../review/manual.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { getAccepted, getProposal, memberTrip, runCommand, storeProposal, TripError } from '../review/service.js'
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
const source = { footer: { text: 'Based on v1 · memory revision 4' } }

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
    // The group acts as one: Discord never asks for a confirmation, only for decisions and for saving.
    assert.ok(['decide', 'pause'].includes(command.kind))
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
  // Applies p7 over HTTP, redraws the #20, and registers a #21 below it as the bot posted it for an app-applied version.
  async function postVersionCard(member: Actor = mia) {
    await postHttp({ kind: 'decide', proposalId, action: 'apply' })
    const applied = await adapter.refresh(member, address)
    const versionAddress = { channelId: address.channelId, messageId: snowflake() }
    adapter.register({ ...versionAddress, tripId, proposalId, card: 'version', appliedBy: member.memberId })
    return { applied, version: { address: versionAddress, message: await adapter.refresh(member, versionAddress) } }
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

// A pending proposal on top of version 1, as a planner draft is (a member's own change is applied at once, so it never waits). `replaces` closes
// another pending proposal, as a revision does.
function pendingProposal(db: ReturnType<typeof setup>['db'], changes: ManualChange[], replaces?: string) {
  const view = readTrip(db, tripId)!
  const old = replaces ? view.pending.find(item => item.id === replaces) : undefined
  const proposal = { id: randomUUID(), base: { planVersion: 1, memoryRevision: 4 }, status: 'pending' as const,
    ...manualPreview(view, view.accepted!.itinerary, changes), warnings: [], sourceIds: [] }
  if (old) {
    storeProposal(db, tripId, { ...old, status: 'stale' })
    view.pending = view.pending.filter(item => item.id !== old.id)
  }
  view.pending.push(proposal)
  storeProposal(db, tripId, proposal)
  saveTrip(db, view)
  return proposal
}

test('the Day 3 proposal card compares v1 with the preview in trip time and links the exact proposal', async t => {
  const { adapter, address, initial } = setup(t)
  const card = await adapter.refresh(alex, address)
  assert.equal(card.content, '')
  assert.equal(card.flags, undefined)
  assert.deepEqual(card.allowed_mentions, { parse: [] })
  assert.deepEqual(card.embeds, [{
    title: 'Change proposal · Day 3', color: orange, ...source,
    // What the card says first is the sentence: what changes and where. The place that leaves the plan comes before the shifted start.
    description: '**Removes 1 stop, shifts the start on Day 3**\n\n`−` ~~Chiang Kai-shek Memorial Hall~~ · Back to shortlist\n`~` Start ~~08:30~~ → **11:00**',
  }])
  assert.doesNotMatch(JSON.stringify(card), /\d{4}-\d{2}-\d{2}T\d{2}/)
  // One "Open in app" link, and the buttons of the decision: Apply, Change it (the edit dialog), Keep original.
  assert.deepEqual(labels(card), [['Apply', 3], ['Change it', 2], ['Keep original', 2], ['Open in app', 5]])
  assert.equal(buttons(card).filter(item => 'url' in item).length, 1)
  assert.equal(clickId(card, 'Change it'), `wm:generate:edit:${tripId}:${proposalId}`)
  assert.deepEqual(buttons(card).at(-1), {
    type: 2, style: 5, label: 'Open in app', url: `${appOrigin}/trips/taipei/proposals/p7`,
  })
  assert.throws(() => buildChangeProposalCard(initial, initial.pending[0], 'http://localhost:3000'))
  assert.throws(() => buildChangeProposalCard(initial, initial.pending[0], `${appOrigin}/base`))

  // Without the base itinerary the card lists the stored differences, still in trip time.
  const fallback = buildChangeProposalCard(initial, initial.pending[0], appOrigin, null)
  assert.equal(fallback.embeds[0].title, 'Change proposal')
  assert.equal(description(fallback),
    '**2 changes proposed**\n\n• Day 3 departure 08:30 → 11:00\n• Day 3 · Remove Chiang Kai-shek Memorial Hall')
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
  // The card has no source field any more: the quoted chat is in the app.
  assert.equal(embed.fields, undefined)
  assert.ok(embed.title.length <= 256 && (embed.description ?? '').length <= 4096)
  const total = embed.title.length + (embed.description ?? '').length + (embed.footer?.text.length ?? 0)
  assert.ok(total <= 6000, String(total))
  assert.equal(embed.title, 'Change proposal · Day 1, Day 2 and Day 3')
  // Seven places leave the plan and three starts shift: the sentence counts them all, and only four lines are shown, the removals first.
  assert.match(description(long), /^\*\*Removes 7 stops, shifts 3 starts on Day 1, Day 2 and Day 3\*\*\n\n`−` Day 1 · ~~(\\\*)+…~~ · Back to shortlist\n/)
  assert.equal(description(long).split('\n').filter(line => /^`[−~+]`/.test(line)).length, 4)
  // A warning is always shown, with the planner's words cut short; it is no longer a "note".
  assert.match(description(long), /\n\n• (\\<)+…$/)
})

test('a proposal over two days names both and goes out of date when another version is applied', async t => {
  const { adapter, db, address, postHttp } = setup(t)
  const proposal = pendingProposal(db, [
    { kind: 'retime', stopId: 's1', start: '2026-11-20T10:30:00+08:00', end: '2026-11-20T10:45:00+08:00' },
    { kind: 'add_stop', date: '2026-11-21', candidateId: 'bopiliao', start: '2026-11-21T14:00:00+08:00', end: '2026-11-21T15:00:00+08:00' },
  ])
  const second = { channelId: address.channelId, messageId: snowflake() }
  adapter.register({ ...second, tripId, proposalId: proposal.id })
  // The place that comes in is listed before the one that only changes time.
  const rows = '`+` Day 2 · Bopiliao Historic Block **14:00–15:00**\n`~` Day 1 · Taipei Main Station ~~10:00–10:15~~ → **10:30–10:45**'
  const pending = await adapter.refresh(alex, second)
  assert.equal(pending.embeds[0].title, 'Change proposal · Day 1 and Day 2')
  assert.equal(description(pending), `**Adds 1 stop, re-times 1 on Day 1 and Day 2**\n\n${rows}`)

  await postHttp({ kind: 'decide', proposalId, action: 'apply' })
  // A closed card shrinks to one line: no embed, no buttons.
  const stale = await adapter.refresh(alex, second)
  assert.deepEqual(stale.embeds, [])
  assert.deepEqual(stale.components, [])
  assert.equal(stale.content, '**Out of date:** the trip changed after this proposal. Mention Waymark to ask again.')
})

test('Apply turns #20 into the applied card with Save & finish, and posts nothing else: there is no Confirm', async t => {
  const { adapter, address, edits, posts, replies, readHttp, event, runCalls, initial } = setup(t)
  const pending = await adapter.refresh(alex, address)
  const apply = event(alex, clickId(pending, 'Apply'))
  assert.equal(await adapter.handle(apply), true)
  const applied = edits.at(-1)!
  assert.deepEqual(applied.address, address)
  assert.deepEqual(applied.message.embeds, [{
    title: '✓ Applied · Itinerary v2', color: green, ...source,
    // Short: who applied which version, and the one sentence. The change list is in the app.
    description: '**Applied as version 2 by Alex**\nRemoves 1 stop, shifts the start on Day 3',
  }])
  assert.deepEqual(labels(applied.message), [['Save & finish', 2], ['Open in app', 5]])
  assert.deepEqual(buttons(applied.message).at(-1), { type: 2, style: 5, label: 'Open in app', url: `${appOrigin}/trips/taipei` })
  assert.doesNotMatch(JSON.stringify(applied.message), /onfirm/)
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

  // A replay returns the stored result and draws the same card.
  assert.equal(await adapter.handle(apply), true)
  assert.equal(edits.at(-1)!.message.embeds[0].title, '✓ Applied · Itinerary v2')
  assert.equal(posts.length, 0)

  // Save & finish is on the #20 itself, for any member, and opens its dialog.
  assert.equal(await adapter.handle(event(mia, clickId(applied.message, 'Save & finish'))), true)
  assert.equal(replies.at(-1)!.message.embeds[0].title, 'Save & finish?')

  // The Confirm version button of a card posted before the group counted as one records nothing: a private note, and the card is drawn again.
  const before = edits.length
  assert.equal(await adapter.handle(event(mia, 'wm:review:version:taipei:2')), true)
  assert.equal(replies.at(-1)!.message.embeds[0].title, 'Confirming is no longer needed')
  assert.match(replies.at(-1)!.message.embeds[0].description!, /Any member's change counts for the group/)
  assert.equal(replies.at(-1)!.message.flags, 64)
  assert.equal(edits.length, before + 1)
  assert.deepEqual(labels(edits.at(-1)!.message), [['Save & finish', 2], ['Open in app', 5]])
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, [])
  assert.deepEqual(runCalls.map(call => [call.actor.memberId, call.kind, call.key]), [['alex', 'decide', apply.id], ['alex', 'decide', apply.id]])
})

test('an HTTP Apply refreshes #20; the #21 below it has Save & finish only, and old Confirm and Unconfirm buttons answer without counting', async t => {
  const { adapter, address, event, postHttp, readHttp, edits, replies, postVersionCard } = setup(t)
  await adapter.refresh(mia, address)
  const { applied, version } = await postVersionCard(alex)
  assert.equal(applied.embeds[0].title, '✓ Applied · Itinerary v2')
  assert.deepEqual(labels(version.message), [['Save & finish', 2], ['Open in app', 5]])
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, [])
  // Buttons of cards posted before: nothing is recorded and the clicker hears why, in private.
  for (const action of ['confirm', 'unconfirm']) {
    await adapter.handle(event(mia, `wm:review:${action}:taipei:2`, version.address))
    assert.equal(replies.at(-1)!.message.embeds[0].title, 'Confirming is no longer needed')
    assert.deepEqual(edits.at(-1)!.address, version.address)
  }
  assert.equal(replies.length, 2)
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, [])

  // #20 and #21 accept only their own buttons.
  await assert.rejects(adapter.handle(event(alex, 'wm:review:apply:taipei:p7', version.address)), forbidden)
  await assert.rejects(adapter.handle(event(alex, 'wm:review:confirm:taipei:2', address)), forbidden)
  assert.throws(() => adapter.register({ ...address, tripId, proposalId, card: 'version' }), /cannot be rebound/)

  // The app's confirm command still works but shows nothing: refreshing #20 redraws the #21 below it, without a count.
  await postHttp({ kind: 'confirm', planVersion: 2 })
  const before = edits.length
  await adapter.refresh(mia, address)
  assert.deepEqual(edits.slice(before).map(edit => edit.address), [address, version.address])
  assert.doesNotMatch(description(edits.at(-1)!.message), /confirm/i)
})

test('a #21 registered before its #20 is redrawn with it, whichever came back first after a restart', async t => {
  const { adapter, address, posts, edits, postHttp } = setup(t, { registerProposal: false })
  await postHttp({ kind: 'decide', proposalId, action: 'apply' })
  const version = { channelId: address.channelId, messageId: snowflake() }
  adapter.register({ ...version, tripId, proposalId, card: 'version' })
  adapter.register({ ...address, tripId, proposalId })
  const before = edits.length
  await adapter.refresh(mia, address)
  assert.equal(posts.length, 0)
  assert.deepEqual(edits.slice(before).map(edit => edit.address), [address, version])
})

test('Keep original closes the card without writing a new version', async t => {
  const { adapter, address, edits, readHttp, event, initial } = setup(t)
  const card = await adapter.refresh(alex, address)
  await adapter.handle(event(alex, clickId(card, 'Keep original')))
  const closed = edits.at(-1)!.message
  assert.deepEqual(closed.embeds, [])
  assert.deepEqual(closed.components, [])
  assert.equal(closed.content, '✕ Kept original · still version 1.')
  assert.deepEqual((await readHttp()).accepted, initial.accepted)
  await assert.rejects(adapter.handle(event(mia, clickId(card, 'Apply'))), { code: 'ALREADY_DECIDED' })
  assert.equal(edits.at(-1)!.message.content, '✕ Kept original · still version 1.')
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
      + '• Itinerary v2 · 3 days · 6 stops\n• Trip memory · 9 places · 6 sources',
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
    title: 'Saved · collection paused', color: grey, description: 'Itinerary v2',
  }])
  // Download .ics is a button that answers privately with a fresh signed link, not a link to a route that needs a login.
  assert.deepEqual(labels(saved.message), [['Open in app', 5], ['Download .ics', 2]])
  assert.deepEqual(buttons(saved.message).slice(0, 2).map(button => 'url' in button ? button.url : button.custom_id),
    [`${appOrigin}/trips/taipei`, 'wm:review:download:taipei:2'])
  assert.deepEqual(updates.at(-1)!.message.embeds, [{
    title: 'Saved · collection paused', color: grey, description: 'Itinerary v2',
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

  // Saved is final on the card: only the app link and the calendar file are left.
  assert.deepEqual(buttons(edits.at(-1)!.message).map(button => button.label), ['Open in app', 'Download .ics'])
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
  for (const action of ['confirm', 'unconfirm', 'finish', 'save', 'cancel']) {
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

test('a failed Discord edit replays the committed Apply, and a failed post of the version card is given back and posted once when Discord works again', async t => {
  const { adapter, address, event, readHttp, edits, failEdit } = setup(t)
  const card = await adapter.refresh(alex, address)
  const apply = event(alex, clickId(card, 'Apply'))
  failEdit()
  await assert.rejects(adapter.handle(apply), /Simulated Discord edit failure/)
  assert.equal((await readHttp()).accepted?.version, 2)
  assert.equal(edits.length, 1)
  await adapter.handle(apply)
  assert.equal(edits.at(-1)!.message.embeds[0].title, '✓ Applied · Itinerary v2')
  assert.equal((await readHttp()).accepted?.version, 2)

  // A version made in the app that has no #20: its card is claimed first, and a failed post gives the claim back.
  const app = setup(t, { registerProposal: false })
  await app.postHttp({ kind: 'decide', proposalId, action: 'apply' })
  const taken: string[] = []
  const claim = { take: () => { taken.push('take'); return true }, done: () => { taken.push('done') }, release: () => { taken.push('release') } }
  app.failPost()
  await assert.rejects(app.adapter.versionApplied(mia, tripId, proposalId, 'mia', () => claim), /Simulated Discord post failure/)
  assert.deepEqual(taken, ['take', 'release'])
  assert.equal(app.posts.length, 0)
  await app.adapter.versionApplied(mia, tripId, proposalId, 'mia', () => claim)
  assert.deepEqual(taken, ['take', 'release', 'take', 'done'])
  assert.equal(app.posts.length, 1)
  assert.match(description(app.posts[0].message), /^\*\*Mia applied version 2\*\*\n/)
  assert.deepEqual(labels(app.posts[0].message), [['Save & finish', 2], ['Open in app', 5]])
})

test('an in-flight edit cannot overtake the current version: a card drawn for v2 is followed by the redraw that says v3 replaced it', async t => {
  const ctx = setup(t)
  const { adapter, edits, holdEdit } = ctx
  const { version } = await ctx.postVersionCard(alex)
  const { inFlight, release } = holdEdit()
  const first = adapter.refresh(alex, version.address)
  try {
    await inFlight
    await applyAnotherVersion(ctx, 2, '2026-11-22T10:30:00+08:00')
    const second = adapter.refresh(mia, version.address)
    release()
    await Promise.all([first, second])
  } finally {
    release()
  }
  assert.equal(edits.at(-2)!.message.embeds[0].title, 'Itinerary v2')
  assert.equal(edits.at(-1)!.message.content, 'Itinerary v2 was replaced by version 3.')
})

test('an old Confirm press after a newer version only redraws the closed cards and answers privately; Save & finish on the old card is refused', async t => {
  const ctx = setup(t)
  const { adapter, address, event, readHttp, edits, posts, replies, postVersionCard } = ctx
  const { applied, version } = await postVersionCard(alex)
  const confirm = event(alex, 'wm:review:confirm:taipei:2', version.address)
  await adapter.handle(confirm)
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, [])

  await applyAnotherVersion(ctx, 2, '2026-11-22T10:30:00+08:00')
  await adapter.handle(event(alex, confirm.customId, version.address))
  assert.deepEqual((await readHttp()).accepted?.confirmedBy, [])
  const refreshed = edits.at(-1)!
  assert.deepEqual(refreshed.address, version.address)
  assert.deepEqual(refreshed.message.embeds, [])
  assert.equal(refreshed.message.content, 'Itinerary v2 was replaced by version 3.')
  assert.deepEqual(refreshed.message.components, [])
  assert.equal(replies.at(-1)!.message.embeds[0].title, 'Confirming is no longer needed')
  await assert.rejects(adapter.handle(event(alex, clickId(version.message, 'Save & finish'), version.address)), { code: 'STALE_BASE' })
  assert.equal((await readHttp()).collection, 'active')

  // #20 keeps its v1 → v2 summary line and drops its buttons.
  await adapter.handle(event(mia, 'wm:review:version:taipei:2'))
  const old = edits.at(-1)!
  assert.deepEqual(old.address, address)
  assert.equal(old.message.content, '✓ Applied as version 2, then replaced by version 3.')
  assert.deepEqual(old.message.embeds, [])
  assert.deepEqual(old.message.components, [])
  assert.equal(posts.length, 0)
  assert.equal(applied.embeds[0].title, '✓ Applied · Itinerary v2')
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
  await assert.rejects(restarted.handle(ctx.event(alex, clickId(version.message, 'Save & finish'), version.address)), forbidden)
  assert.equal(restarted.restore(), 2)
  const dialogs = ctx.replies.length
  assert.equal(await restarted.handle(ctx.event(alex, clickId(version.message, 'Save & finish'), version.address)), true)
  assert.equal(ctx.replies.length, dialogs + 1)
  assert.equal(ctx.replies.at(-1)!.message.embeds[0].title, 'Save & finish?')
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
  const summary = card.embeds[0].description!.split('\n')[1]
  assert.equal(summary, 'Din Tai Fung now 13:00–14:00 · Elephant Mountain moved to Day 2')
  assert.doesNotMatch(summary, /added/)
})

test('the Download .ics reply tells the member to press again when the link runs out', () => {
  const note = buildCalendarLinkNote(2, { url: 'https://waymark.example.test/calendar/taipei.ics?x=1', expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() })
  assert.match(note.embeds[0].description!, /^This link is only for you and works for about 15 minutes\. When it runs out, press Download \.ics again for a new link\.$/)
  assert.doesNotMatch(note.embeds[0].description!, /again for a new one/)
})

test('#21 for a version made in the app opens with who made it, in the words of what they did, and has nothing to confirm', () => {
  const preview = { days: [{ date: '2026-11-20', departAt: '2026-11-20T09:00:00+08:00', stops: [], legs: [], split: null }] }
  const members = ['Mia', 'Alex', 'Ben', 'Yuki', 'Ann', 'Bo', 'Cy', 'Di'].map(name => ({ id: name.toLowerCase(), name }))
  const sources = [{ id: 'edit', origin: 'app', authorId: 'mia', at: '2026-11-19T08:00:00.000Z', url: null, text: 'Manual edit: Day 1 departure 09:00 → 10:00' }]
  const view = {
    trip: { id: tripId, name: 'T', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-20' },
    members, collection: 'active', epoch: 1, scope: null,
    memory: { revision: 4, preferences: [], sources, summaries: [], candidates: [] },
    accepted: { version: 2, itinerary: preview, confirmedBy: [] }, pending: [],
  } as unknown as TripView
  const proposal = { id: 'p', base: { planVersion: 1, memoryRevision: 4 }, status: 'accepted' as const, preview, differences: [], warnings: [], sourceIds: [] }
  const lead = (by: string | undefined, changes: object = {}) => buildVersionCard(view, { ...proposal, ...changes }, appOrigin, { days: [] }, by).embeds[0].description!.split('\n')[0]
  assert.equal(lead('Mia'), '**Mia applied version 2**')
  // A member's own change, and a restore, say what they did.
  assert.equal(lead('Mia', { sourceIds: ['edit'] }), '**Mia changed the plan · version 2**')
  assert.equal(lead('Mia', { sourceIds: ['edit'], differences: ['Restore version 1'] }), '**Mia restored version 1 · now version 2**')
  // A name cannot break out of the bold text, and the version has no name when nobody is known.
  assert.equal(lead('*x*'), '**\\*x\\* applied version 2**')
  assert.equal(lead(undefined), '**Version 2**')
  // The button row: nothing to confirm, only Save & finish and the app.
  const card = buildVersionCard(view, proposal, appOrigin, { days: [] }, 'Mia')
  assert.deepEqual(card.components[0].components.map(item => 'label' in item ? item.label : ''), ['Save & finish', 'Open in app'])
  assert.doesNotMatch(JSON.stringify(card), /onfirm|waiting for|of 8/)
})

// A member's own change on top of the current version (v2 after postVersionCard): the app's way to make v3. It is applied at once.
async function applyAnotherVersion(ctx: ReturnType<typeof setup>, base: number, departAt: string) {
  const { jobId } = runManualJob(ctx.db, tripId, mia.memberId, randomUUID(), {
    kind: 'plan', base: { planVersion: base, memoryRevision: 4 },
    request: { kind: 'manual', changes: [{ kind: 'retime_day', date: '2026-11-22', departAt }] },
  })
  const job = getJob(ctx.db, memberTrip(ctx.db, tripId, mia.memberId), jobId)
  assert.ok(job.status === 'succeeded' && job.result.kind === 'proposal' && job.result.applied)
  return job.result.proposalId
}

test('when a newer version is accepted, the earlier #20 and #21 are closed once, each to one line with no buttons', async t => {
  const storeDb = testDatabase()
  t.after(() => storeDb.close())
  const store = createDiscordStore(storeDb).reviews
  const ctx = setup(t, { adapter: { store } })
  const { applied, version } = await ctx.postVersionCard(mia)
  assert.deepEqual(labels(applied), [['Save & finish', 2], ['Open in app', 5]])
  const drawn = ctx.edits.length
  await ctx.adapter.settle(alex, tripId)
  assert.equal(ctx.edits.length, drawn, 'the current version stays as it is')

  await applyAnotherVersion(ctx, 2, '2026-11-22T10:30:00+08:00')
  const before = ctx.edits.length
  await ctx.adapter.settle(alex, tripId)
  const closed = ctx.edits.slice(before)
  assert.equal(closed.length, 2)
  const old21 = closed.find(edit => edit.address.messageId === version.address.messageId)!.message
  const old20 = closed.find(edit => edit.address.messageId === ctx.address.messageId)!.message
  // Each closes to one line of text: no embed, no buttons.
  assert.equal(old21.content, 'Itinerary v2 was replaced by version 3.')
  assert.equal(old20.content, '✓ Applied as version 2, then replaced by version 3.')
  for (const old of [old20, old21]) {
    assert.deepEqual(old.embeds, [])
    assert.deepEqual(old.components, [])
  }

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
  assert.equal(stale.message.content, '**Out of date:** the trip changed after this proposal. Mention Waymark to ask again.')
  assert.deepEqual(stale.message.embeds, [])
  assert.deepEqual(stale.message.components, [])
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
  assert.equal(edits.at(-1)!.message.content, '✕ Kept original · still version 1.')
  assert.deepEqual(edits.at(-1)!.message.embeds, [])
  assert.deepEqual(edits.at(-1)!.message.components, [])
  assert.deepEqual(changed, [proposalId])
  await adapter.settle(alex, tripId)
  assert.deepEqual(changed, [proposalId])
})

test('a proposal replaced by a newer one says so and links to the newer card when it has one', async t => {
  const { adapter, address, edits, db } = setup(t, { adapter: { guildOf: async () => '800000000000000001' } })
  await adapter.refresh(alex, address)
  // Replace p7 with another pending proposal on the same base (what Edit, or a change asked by mention, does to a draft).
  const newerProposal = pendingProposal(db, [{ kind: 'retime_day', date: '2026-11-22', departAt: '2026-11-22T08:45:00+08:00' }], proposalId)
  await adapter.settle(alex, tripId)
  const withoutCard = edits.at(-1)!.message
  // Without a Discord card to jump to, the old card sends people to the newer proposal in the app.
  assert.equal(withoutCard.content, `**Replaced by a newer proposal.** Newest, in the app: <${appOrigin}/trips/taipei/proposals/${newerProposal.id}>`)
  assert.deepEqual(withoutCard.components, [])
  // Once the newer proposal has its own card, a redraw links to it.
  const newer = { channelId: address.channelId, messageId: snowflake() }
  adapter.register({ ...newer, tripId, proposalId: newerProposal.id })
  await adapter.refresh(alex, address)
  assert.equal(edits.at(-1)!.message.content,
    `**Replaced by a newer proposal.** Newest: <https://discord.com/channels/800000000000000001/${newer.channelId}/${newer.messageId}>`)
})

test('#20 always shows warnings (a broken wish first, then travel and left-out places), at most three, and at most two short notes', async t => {
  const { initial } = setup(t)
  const view = structuredClone(initial)
  const warnings = [
    { code: 'HOURS_UNKNOWN', message: 'Opening hours are not known for Bopiliao.' },
    { code: 'TRAVEL_TIGHT', message: 'Only 5 minutes between Day 1 stops.' },
    { code: 'NOTE', message: 'Lunch is a little late on Day 2.' },
    { code: 'VOTE_TIE', message: "Alex's must-go Taipei 101 was left out: it tied with Ben's pick and the day had room for one." },
    { code: 'WISH_UNMET', message: 'Yuki asked for a slow Day 3, but it has four stops.' },
    { code: 'OTHER', message: 'Check the ferry timetable.' },
    { code: 'TRAVEL_TIGHT', message: 'Only 3 minutes between Day 2 stops.' },
  ]
  const card = buildChangeProposalCard(view, { ...view.pending[0], warnings }, appOrigin)
  const text = description(card)
  // Warnings: the wish first, then the others in the planner's order, three of four, and one line that says what is left.
  assert.match(text, /\n\n⚠ Yuki asked for a slow Day 3, but it has four stops\.\n⚠ Alex's must-go Taipei 101 was left out[^\n]*\n⚠ Only 5 minutes between Day 1 stops\.\n\+1 more in the app\n/)
  // Notes: two at most, plain lines, and no count of the ones left out.
  assert.match(text, /\n\n• Lunch is a little late on Day 2\.\n• Check the ferry timetable\.$/)
  assert.doesNotMatch(text, /Opening hours|more notes|\*\*Note/)
  // Nothing to warn about shows nothing; a single warning is one line.
  assert.doesNotMatch(description(buildChangeProposalCard(view, { ...view.pending[0], warnings: [] }, appOrigin)), /⚠|•/)
  assert.match(description(buildChangeProposalCard(view, { ...view.pending[0], warnings: warnings.slice(4, 5) }, appOrigin)), /\n\n⚠ Yuki asked for a slow Day 3[^\n]*$/)
  // Only routine warnings are notes, with no warning sign and no "+N more".
  const routine = description(buildChangeProposalCard(view, { ...view.pending[0], warnings: warnings.slice(0, 1) }, appOrigin))
  assert.match(routine, /\n\n• Opening hours are not known for Bopiliao\.$/)
  assert.doesNotMatch(routine, /⚠/)
  // The applied card does not carry them: the change and its warnings are in the app.
  const applied = buildChangeProposalCard({ ...view, accepted: { ...view.accepted!, version: 2 } }, { ...view.pending[0], status: 'accepted', warnings }, appOrigin)
  assert.doesNotMatch(description(applied), /⚠|•|Yuki/)
  // Long warnings stay inside Discord's limits however many and however long.
  const huge = Array.from({ length: 8 }, (_, index) => ({ code: 'WISH_UNMET', message: `${index}` + '<'.repeat(1000) }))
  const long = buildChangeProposalCard(view, { ...view.pending[0], warnings: huge }, appOrigin)
  assert.ok((long.embeds[0].description ?? '').length <= 4096)
  assert.match(description(long), /\+5 more in the app$/)
})

test('#20 has at most four change lines, the most important first, and a sentence that counts every change', () => {
  const stop = (n: number, start: string) => ({ id: `s${n}`, candidateId: `c${n}`, start: `2026-11-20T${start}:00+08:00`, end: `2026-11-20T${start.replace(/^\d\d/, h => String(Number(h) + 1).padStart(2, '0'))}:00+08:00`, sourceIds: [] })
  const hours = ['08', '09', '10', '11', '12', '13', '14', '15', '16', '17']
  const day = (stops: ReturnType<typeof stop>[], departAt = '2026-11-20T07:00:00+08:00') => ({ date: '2026-11-20', departAt, stops, legs: [], split: null })
  const base = { days: [day(hours.map((hour, index) => stop(index, `${hour}:00`)))] }
  // Eight stops move half an hour later, two are dropped, and the day starts earlier: eleven changes.
  const preview = { days: [day(hours.slice(0, 8).map((hour, index) => stop(index, `${hour}:30`)), '2026-11-20T06:30:00+08:00')] }
  const view = {
    trip: { id: tripId, name: 'T', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-20' },
    members: [{ id: 'mia', name: 'Mia' }], collection: 'active', epoch: 1, scope: null,
    memory: { revision: 4, preferences: [], sources: [], summaries: [], candidates: [] },
    accepted: { version: 1, itinerary: base, confirmedBy: [] }, pending: [],
  } as unknown as TripView
  const proposal = { id: 'p', base: { planVersion: 1, memoryRevision: 4 }, status: 'pending' as const, preview, differences: [], warnings: [], sourceIds: [] }
  const text = description(buildChangeProposalCard(view, proposal, appOrigin, base))
  assert.equal(text.split('\n')[0], '**Removes 2 stops, re-times 8, shifts the start on Day 1**')
  const shown = text.split('\n').filter(line => /^`[−~+]`/.test(line))
  // Places leaving the plan first, then changed times; the whole-day start shift is the last thing and does not fit.
  assert.deepEqual(shown.map(line => line[1]), ['−', '−', '~', '~'])
  assert.doesNotMatch(text, /Start ~~|more changes|\+\d+ more/)
  // A place that moves to another day is told once, as a move, ahead of changed times and after additions and removals.
  const moveBase = { days: [day([stop(1, '10:00'), stop(2, '12:00')]), { ...day([stop(3, '10:00')]), date: '2026-11-21' }] }
  const moved = { days: [day([stop(2, '12:30')]), { ...day([stop(1, '14:00'), stop(3, '10:00')]), date: '2026-11-21' }] }
  const moveView = { ...view, trip: { ...view.trip, lastDate: '2026-11-21' }, accepted: { version: 1, itinerary: moveBase, confirmedBy: [] } } as unknown as TripView
  const move = description(buildChangeProposalCard(moveView, { ...proposal, preview: moved }, appOrigin, moveBase))
  assert.equal(move.split('\n')[0], '**Moves 1 stop, re-times 1 on Day 1 and Day 2**')
  assert.match(move, /\n\n`~` c1 · Day 1 → Day 2 \*\*14:00–15:00\*\*\n`~` Day 1 · c2 ~~12:00–13:00~~ → \*\*12:30–13:30\*\*$/)
  // The version card's one-line summary counts them too: three lines shown, the rest counted, two of them removals.
  const applied = { ...proposal, status: 'accepted' as const }
  const card = buildVersionCard({ ...view, accepted: { version: 2, itinerary: preview, confirmedBy: [] } }, applied, appOrigin, base)
  assert.match(card.embeds[0].description!.split('\n')[1], /\+8 more, incl\. 2 removals$/)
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

test('the applied #20 and the version card say who made the version and ask for no confirmation', () => {
  const preview = { days: [{ date: '2026-11-20', departAt: '2026-11-20T09:00:00+08:00', stops: [], legs: [], split: null }] }
  const members = ['Mia', 'Alex', 'Ben'].map(name => ({ id: name.toLowerCase(), name }))
  const view = (version: number) => ({
    trip: { id: tripId, name: 'T', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-20' },
    members, collection: 'active', epoch: 1, scope: null,
    memory: { revision: 4, preferences: [], sources: [], summaries: [], candidates: [] },
    accepted: { version, itinerary: preview, confirmedBy: [] }, pending: [],
  }) as unknown as TripView
  const proposal = (version: number) => ({ id: 'p', base: { planVersion: version - 1, memoryRevision: 4 }, status: 'accepted' as const, preview,
    differences: [], warnings: [], sourceIds: [] })
  const version = buildVersionCard(view(3), proposal(3), appOrigin, { days: [] }, 'Mia')
  assert.match(description(version), /^\*\*Mia applied version 3\*\*\n/)
  assert.doesNotMatch(description(version), /onfirm|waiting for|no longer count/)
  const applied = buildChangeProposalCard(view(3), proposal(3), appOrigin, { days: [] }, { appliedBy: 'Mia' })
  assert.match(description(applied), /^\*\*Applied as version 3 by Mia\*\*\n/)
  assert.doesNotMatch(description(applied), /onfirm|no longer count/)
  assert.deepEqual(buttons(applied).map(button => button.label), ['Save & finish', 'Open in app'])
  // The first version has nobody to name.
  assert.match(description(buildVersionCard(view(1), proposal(1), appOrigin, { days: [] })), /^\*\*Version 1\*\*/)
  // A replaced version is one line of text, with nothing to press.
  const old = buildVersionCard(view(4), proposal(3), appOrigin, { days: [] })
  assert.deepEqual([old.content, old.embeds, old.components], ['Itinerary v3 was replaced by version 4.', [], []])
})

test('#20 offers the planner’s Plan B as its own button, cut to Discord’s label limit, and links to the app only once', async t => {
  const { initial } = setup(t)
  const proposal = initial.pending[0]
  const label = 'Keep Day 2 slow and move the night market to Day 3 so nobody has to rush after dinner at all'
  const withPlanB = buildChangeProposalCard(initial, { ...proposal, alternative: { label, instruction: 'Move the night market to Day 3' } } as typeof proposal, appOrigin)
  assert.deepEqual(withPlanB.components.map(row => row.components.length), [4, 1])
  const planB = withPlanB.components[1].components[0]
  assert.ok('custom_id' in planB)
  assert.equal(planB.custom_id, `wm:generate:planb:${tripId}:${proposalId}`)
  assert.equal(planB.label.length, 80)
  assert.match(planB.label, /^Plan B: Keep Day 2 slow/)
  assert.ok(planB.label.endsWith('…'))
  assert.equal(buttons(withPlanB).filter(item => 'url' in item).length, 1)
  // No alternative, an empty one, or one of the wrong shape: no Plan B.
  for (const alternative of [undefined, { label: ' ', instruction: 'x' }, { label: 'x', instruction: '' }, { label: 1, instruction: 'x' }, 'text']) {
    const card = buildChangeProposalCard(initial, { ...proposal, alternative } as unknown as typeof proposal, appOrigin)
    assert.equal(card.components.length, 1, JSON.stringify(alternative))
  }
  // Once the proposal is decided there is no Plan B either.
  const applied = buildChangeProposalCard({ ...initial, accepted: { ...initial.accepted!, version: 2 } },
    { ...proposal, status: 'accepted', alternative: { label, instruction: 'x' } } as unknown as typeof proposal, appOrigin)
  assert.ok(!buttons(applied).some(item => /Plan B/.test(item.label)))
})
