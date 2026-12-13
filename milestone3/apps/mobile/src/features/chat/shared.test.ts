import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatEntry as Entry, ChatPage, Proposal } from '@waymark/contracts'
import type { ChatEntry } from './ChatScreen'
import {
  buildThread, chatForCache, chatFromCache, chatIsBehind, claimedJobs, earlierCursor, emptyChat, latestId, mergeNewest, mergeOlder, openClarification, pendingEchoes, proposalIdsOf,
  type SharedChat, type ThreadInput,
} from './shared'

const at = '2026-11-20T10:00:00.000Z'
const message = (id: number, memberId: string, text: string, jobId = `j${id}`, extra: object = {}): Entry => ({ id: String(id), at, kind: 'message', memberId, jobId, text, ...extra })
const working = (id: number, jobId: string): Entry => ({ id: String(id), at, kind: 'status', jobId, state: 'working', steps: ['Read 3 messages', 'Match 2 places'] })
const proposalEntry = (id: number, jobId: string, proposalId: string): Entry => ({ id: String(id), at, kind: 'proposal', jobId, proposalId })
const page = (entries: Entry[], hasMore = false, revision = entries.at(-1) ? Number(entries.at(-1)!.id) : 0): ChatPage => ({ entries, hasMore, revision })
const ids = (state: SharedChat) => state.entries.map((entry) => entry.id)

test('the first page becomes the chat; the next newest page joins it without repeating entries', () => {
  let state = mergeNewest(emptyChat, page([message(8, 'mia', 'a'), message(9, 'alex', 'b')], true))
  assert.deepEqual(ids(state), ['8', '9'])
  assert.equal(state.loaded, true)
  assert.equal(state.hasMore, true)
  state = mergeNewest(state, page([message(9, 'alex', 'b'), message(10, 'mia', 'c')], true, 10))
  assert.deepEqual(ids(state), ['8', '9', '10'])
  assert.equal(state.hasMore, true, 'older history is still there')
  assert.equal(state.revision, 10)
  assert.equal(latestId(state), 10)
})

test('a chat that was empty when first read takes the next page as it is, including whether older entries exist', () => {
  const empty = mergeNewest(emptyChat, { entries: [], hasMore: false, revision: 0 })
  assert.equal(empty.loaded, true)
  const filled = mergeNewest(empty, page([message(21, 'mia', 'a'), message(22, 'mia', 'b')], true, 22))
  assert.deepEqual(ids(filled), ['21', '22'])
  assert.equal(filled.hasMore, true)
  assert.equal(earlierCursor(filled), '21')
})

test('entries are sorted by their number, not as text', () => {
  const state = mergeNewest(emptyChat, page([message(10, 'mia', 'c'), message(9, 'mia', 'b'), message(2, 'mia', 'a')]))
  assert.deepEqual(ids(state), ['2', '9', '10'])
})

test('when more than a page arrived in between, the new page replaces the old entries so nothing connects wrongly', () => {
  const old = mergeNewest(emptyChat, page([message(1, 'mia', 'a'), message(2, 'mia', 'b')]))
  const next = mergeNewest(old, page([message(60, 'mia', 'x'), message(61, 'mia', 'y')], true, 61))
  assert.deepEqual(ids(next), ['60', '61'])
  assert.equal(next.hasMore, true)
  // A page that does reach back (no gap) keeps both.
  const joined = mergeNewest(old, page([message(2, 'mia', 'b'), message(3, 'mia', 'c')], true, 3))
  assert.deepEqual(ids(joined), ['1', '2', '3'])
})

test('older pages go in front and say whether still older ones exist', () => {
  let state = mergeNewest(emptyChat, page([message(51, 'mia', 'x'), message(52, 'mia', 'y')], true, 52))
  assert.equal(earlierCursor(state), '51')
  state = mergeOlder(state, page([message(49, 'mia', 'v'), message(50, 'mia', 'w')], true, 52))
  assert.deepEqual(ids(state), ['49', '50', '51', '52'])
  assert.equal(earlierCursor(state), '49')
  state = mergeOlder(state, page([message(48, 'mia', 'u')], false, 52))
  assert.equal(state.hasMore, false)
  assert.equal(earlierCursor(state), null)
  assert.equal(earlierCursor(emptyChat), null)
})

test('an emptied chat on the server empties the thread', () => {
  const state = mergeNewest(emptyChat, page([message(1, 'mia', 'a')]))
  const cleared = mergeNewest(state, { entries: [], hasMore: false, revision: 0 })
  assert.deepEqual(cleared.entries, [])
})

test('the chat is read again only when the trip\'s chatRevision is ahead', () => {
  assert.equal(chatIsBehind(emptyChat, 0), true, 'never read')
  assert.equal(chatIsBehind(emptyChat, undefined), false, 'a server without shared chat')
  const state = mergeNewest(emptyChat, page([message(4, 'mia', 'a')], false, 4))
  assert.equal(chatIsBehind(state, 4), false)
  assert.equal(chatIsBehind(state, 5), true)
  assert.equal(chatIsBehind(state, 3), false)
})

test('the latest page is kept for offline and read back only when it has the right shape', () => {
  const entries = Array.from({ length: 60 }, (_, index) => message(index + 1, 'mia', `m${index}`))
  const state = mergeNewest(emptyChat, page(entries, false, 60))
  const saved = chatForCache(state, 50)
  assert.equal(saved.entries.length, 50)
  assert.equal(saved.entries[0].id, '11')
  assert.equal(saved.hasMore, true, 'entries were left out')
  const back = chatFromCache(JSON.parse(JSON.stringify(saved)))
  assert.deepEqual(back && ids(back).slice(0, 2), ['11', '12'])
  assert.equal(back?.loaded, true)
  assert.equal(chatFromCache(null), null)
  assert.equal(chatFromCache({ entries: [{ id: 'x' }], hasMore: false, revision: 0 }), null)
  assert.equal(chatFromCache({ entries: [], hasMore: 'no', revision: 0 }), null)
  assert.equal(chatFromCache({ entries: [{ id: '1', at, kind: 'weird' }], hasMore: false, revision: 1 }), null)
})

test('the viewer\'s own message is shown at once and dropped when the server\'s entry for it arrives', () => {
  const echoes = [{ id: 'e1', text: 'Plan day 2', after: 5 }, { id: 'e2', text: 'Plan day 2', after: 5 }]
  const entries = [message(4, 'alex', 'Plan day 2'), message(6, 'alex', 'Plan day 2'), message(7, 'mia', 'Plan day 2')]
  // Entry 4 is older than the echo; 7 is somebody else's; only 6 answers one of the two identical echoes.
  assert.deepEqual(pendingEchoes(echoes, entries, 'alex').map((echo) => echo.id), ['e2'])
  assert.deepEqual(pendingEchoes(echoes, [], 'alex').length, 2)
  // The server cuts long text; the echo still matches.
  const long = 'x'.repeat(2500)
  assert.equal(pendingEchoes([{ id: 'e', text: long, after: 0 }], [message(1, 'alex', `${'x'.repeat(1999)}…`)], 'alex').length, 0)
})

// ---------------------------------------------------------------------------------------------------------------

const proposal = (id: string, status: Proposal['status'] = 'pending', planVersion = 1): Proposal => ({
  id, status, base: { planVersion, memoryRevision: 1 }, preview: { days: [] }, differences: [], warnings: [], sourceIds: [],
} as unknown as Proposal)
const people = { members: [{ id: 'alex', name: 'Alex' }, { id: 'mia', name: 'Mia' }], formerMembers: [{ id: 'ben', name: 'Ben' }] }
const base = (entries: Entry[], extra: Partial<ThreadInput> = {}): ThreadInput => ({
  entries, viewerId: 'alex', people, proposals: {}, before: () => null, detail: (option) => `From ${option.sourceIds.join(',')}`, ...extra,
})
const kinds = (thread: ChatEntry[]) => thread.map((entry) => entry.kind ?? entry.role)

test('an answer that changes nothing shows as the note, ends the running line, and is not a proposal', () => {
  const answered: Entry = { id: '3', at, kind: 'answer', jobId: 'j1', notes: ['Day 2 stays free, as you chose.'] }
  const thread = buildThread(base([message(1, 'mia', 'Keep Day 2 free', 'j1'), working(2, 'j1'), answered]))
  assert.deepEqual(kinds(thread), ['member', 'nothing'])
  assert.deepEqual(thread[1], { kind: 'nothing', id: 'nothing-j1', notes: ['Day 2 stays free, as you chose.'] })
  // A saved-poll card of this device that already owns the job shows it itself.
  assert.deepEqual(kinds(buildThread(base([message(1, 'mia', 'Keep Day 2 free', 'j1'), answered], { claimed: new Set(['j1']) }))), ['member'])
  assert.deepEqual(proposalIdsOf([answered]), [])
})

test('messages carry who sent them: "You" for the viewer, the member\'s name for others, "(left)" for someone gone', () => {
  const thread = buildThread(base([message(1, 'alex', 'Plan day 2'), message(2, 'mia', 'Make it slower'), message(3, 'ben', 'Add the night market'), message(4, 'zed', 'hi')]))
  assert.deepEqual(thread.map((entry) => entry.kind ? '' : `${entry.role}:${entry.author}:${entry.text}`), [
    'you:You:Plan day 2', 'member:Mia:Make it slower', 'member:Ben (left):Add the night market', 'member:Former member:hi',
  ])
})

test('a request that is still running shows its steps once, and stops showing when its result is in', () => {
  const running = buildThread(base([message(1, 'mia', 'Plan the trip', 'j1'), working(2, 'j1')]))
  assert.deepEqual(kinds(running), ['member', 'running'])
  const card = running[1]
  assert.ok(card.kind === 'running' && card.working.steps.length === 2 && card.working.startedAt === Date.parse(at))
  const done = buildThread(base([message(1, 'mia', 'Plan the trip', 'j1'), working(2, 'j1'), proposalEntry(3, 'j1', 'p1')], { proposals: { p1: proposal('p1') } }))
  assert.deepEqual(kinds(done), ['member', 'proposal'])
  const failed = buildThread(base([message(1, 'mia', 'Plan', 'j1'), working(2, 'j1'), { id: '3', at, kind: 'status', jobId: 'j1', state: 'failed', error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The model was busy.' } }]))
  assert.deepEqual(kinds(failed), ['member', 'waymark'])
  assert.match((failed[1] as { text: string }).text, /did not finish. The model was busy./)
  const cancelled = buildThread(base([message(1, 'mia', 'Plan', 'j1'), working(2, 'j1'), { id: '3', at, kind: 'status', jobId: 'j1', state: 'cancelled' }]))
  assert.equal((cancelled[1] as { text: string }).text, 'That request was cancelled.')
})

test('a proposal card uses the proposal as read, drafts are the ones planned on version 0, and an unread proposal is left out or explained', () => {
  const entries = [message(1, 'mia', 'Plan', 'j1'), proposalEntry(2, 'j1', 'p1'), proposalEntry(3, 'j2', 'p2')]
  const thread = buildThread(base(entries, { proposals: { p1: proposal('p1', 'accepted', 0) }, before: () => null }))
  assert.deepEqual(kinds(thread), ['member', 'proposal'])
  const card = thread[1]
  assert.ok(card.kind === 'proposal' && card.card.draft && card.card.proposal.status === 'accepted')
  const explained = buildThread(base(entries, { proposals: { p1: proposal('p1') }, unavailable: new Set(['p2']) }))
  assert.deepEqual(kinds(explained), ['member', 'proposal', 'waymark'])
  assert.deepEqual(proposalIdsOf(entries), ['p1', 'p2'])
})

test('an A/B/C question, the pick that answered it and the result of that pick are one card', () => {
  const options = [{ id: 'o1', label: 'Night market', sourceIds: ['s1'] }, { id: 'o2', label: 'Museum', sourceIds: ['s2'] }]
  const entries: Entry[] = [
    message(1, 'mia', 'Plan Day 2', 'j1', { context: { date: '2026-11-21' } }), working(2, 'j1'),
    { id: '3', at, kind: 'clarify', jobId: 'j1', question: 'Which one?', options },
    { id: '4', at, kind: 'pick', memberId: 'mia', jobId: 'j2', optionId: 'o2', label: 'Museum', answers: 'j1' }, working(5, 'j2'),
    proposalEntry(6, 'j2', 'p9'),
  ]
  const thread = buildThread(base(entries, { proposals: { p9: proposal('p9') } }))
  assert.deepEqual(kinds(thread), ['member', 'choice'])
  const choice = thread[1]
  assert.ok(choice.kind === 'choice')
  assert.equal(choice.id, 'choice-j1')
  assert.equal(choice.picked, 'o2')
  assert.equal(choice.pickedBy, 'Mia', 'another member picked it')
  assert.equal(choice.card?.proposal.id, 'p9')
  assert.deepEqual(choice.context, { date: '2026-11-21' })
  assert.equal(choice.options[0].detail, 'From s1')
  assert.deepEqual(choice.origin, { kind: 'clarify', jobId: 'j1' })
  // Before the pick's result is in, the card shows the pick's progress.
  const mid = buildThread(base(entries.slice(0, 5)))
  const waiting = mid[1]
  assert.ok(waiting.kind === 'choice' && waiting.running?.steps.length === 2 && !waiting.card)
  // Nobody has picked yet: the options stand open, and the viewer's own pending pick shows at once.
  const open = buildThread(base(entries.slice(0, 3), { picks: { 'choice-j1': 'o1' } }))
  const pending = open[1]
  assert.ok(pending.kind === 'choice' && pending.picked === 'o1' && !pending.pickedBy)
})

test('a question without options is a plain AI line, and answers by free text are ordinary messages', () => {
  const entries: Entry[] = [
    message(1, 'mia', 'Plan', 'j1'), { id: '2', at, kind: 'clarify', jobId: 'j1', question: 'Which days are free?' },
    message(3, 'alex', 'Day 2 and 3', 'j2', { answers: 'j1' }),
  ]
  const thread = buildThread(base(entries))
  assert.deepEqual(thread.map((entry) => entry.kind ? entry.kind : `${entry.role}:${entry.text}`), ['member:Plan', 'waymark:Which days are free?', 'you:Day 2 and 3'])
})

test('a saved-poll pick has no question in the chat, so it shows as a line; a job another entry already shows is left out', () => {
  const entries: Entry[] = [
    { id: '1', at, kind: 'pick', memberId: 'alex', jobId: 'j1', optionId: 'o1', label: 'Hotpot', context: { date: '2026-11-21', selectedOption: { summaryId: 's', pollId: 'p', optionId: 'o1' } } },
    working(2, 'j1'), proposalEntry(3, 'j1', 'p1'),
  ]
  const alone = buildThread(base(entries, { proposals: { p1: proposal('p1') } }))
  assert.deepEqual(kinds(alone), ['you', 'proposal'])
  assert.equal((alone[0] as { text: string }).text, 'Picked “Hotpot”')
  // The device already shows that pick as its own saved-poll question, with the card inside.
  const local: ChatEntry[] = [{ kind: 'choice', id: 'poll-1', question: 'Dinner?', options: [], origin: { kind: 'poll', summaryId: 's', pollId: 'p' }, jobIds: ['j1'] }]
  const claimed = claimedJobs(local)
  assert.deepEqual([...claimed], ['j1'])
  assert.deepEqual(buildThread(base(entries, { proposals: { p1: proposal('p1') }, claimed })), [])
})

test('the viewer\'s waiting messages come last', () => {
  const thread = buildThread(base([message(1, 'mia', 'Hello')], { echoes: [{ id: 'e1', text: 'On my way', after: 1 }] }))
  assert.deepEqual(thread.map((entry) => entry.kind ? entry.kind : entry.text), ['Hello', 'On my way'])
  assert.equal((thread[1] as { key?: string }).key, 'echo-e1')
})

test('the composer answers the AI\'s newest open question, until someone answers it or the conversation moves on', () => {
  const ask: Entry = { id: '3', at, kind: 'clarify', jobId: 'j1', question: 'Which?', options: [{ id: 'o1', label: 'A', sourceIds: [] }] }
  const open = openClarification([message(1, 'mia', 'Plan', 'j1'), working(2, 'j1'), ask])
  assert.equal(open?.jobId, 'j1')
  assert.equal(open?.outcome.question, 'Which?')
  assert.equal(openClarification([message(1, 'mia', 'Plan', 'j1'), ask, { id: '4', at, kind: 'pick', memberId: 'mia', jobId: 'j2', optionId: 'o1', label: 'A', answers: 'j1' }]), null)
  assert.equal(openClarification([ask, message(4, 'mia', 'never mind', 'j3')]), null)
  assert.equal(openClarification([ask, working(4, 'j2')])?.jobId, 'j1', 'a progress line does not close the question')
  assert.equal(openClarification([]), null)
})
