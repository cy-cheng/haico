import assert from 'node:assert/strict'
import test from 'node:test'
import type { Itinerary, PlanRequest, RoutesPort, TripView } from '@waymark/contracts'
import { openDatabase, readTrip, seedDemo } from '../db/index.js'
import { factsKey, type FactsMap } from './check.js'
import { change, output } from './fixtures.js'
import { japanese, simplifiedChinese, traditionalChinese } from './language.js'
import { planMessages } from './messages.js'
import { estimateTravel, mapLimit } from './travel.js'
import { createPlanValidator } from './validate.js'

const bopiliao = 'ChIJ3bYX0KipQjQR6Q_UrbthM_8'
const dihua = 'ChIJeXELiROpQjQR1REJMdOO8Xo'
const day2 = (time: string) => `2026-11-21T${time}:00+08:00`
const add = [
  change({ kind: 'add_stop', date: '2026-11-21', candidateId: 'bopiliao', start: day2('14:00'), end: day2('14:40') }),
  change({ kind: 'add_stop', date: '2026-11-21', candidateId: 'dihua', start: day2('15:00'), end: day2('15:45') }),
]

// A trip whose members write in Traditional Chinese (or English), on the seeded Taipei trip. Place names stay as the trip has them.
function setup(sources: string[], facts: FactsMap = new Map()) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  const seeded = readTrip(db, 'taipei')!
  db.close()
  const view: TripView = { ...seeded, memory: { ...seeded.memory, sources: sources.map((text, index) => ({ ...seeded.memory.sources[0], id: 's' + index, text })) } }
  const request: PlanRequest = { kind: 'revise', instruction: sources.at(-1)! }
  const base: Itinerary = view.accepted!.itinerary
  const sourceIds = new Set([...seeded.memory.sources, ...view.memory.sources].map(source => source.id))
  const validator = () => createPlanValidator({ view, base, request, facts, sourceIds, allowClarify: true })
  return { view, base, validator }
}
const chinese = ['我們想去大稻埕散步，還有故宮', '請把大稻埕散步排進第二天下午']
const english = ['We would like a walk around Dadaocheng', 'Please add the old town walk on Day 2 afternoon']
const proposalOf = (result: ReturnType<ReturnType<ReturnType<typeof setup>['validator']>>) => {
  assert.ok(result.ok, JSON.stringify(result))
  assert.equal(result.value.kind, 'proposal')
  return result.value as Extract<typeof result.value, { kind: 'proposal' }>
}
const unknown: FactsMap = new Map([[factsKey(bopiliao, '2026-11-21'), null], [factsKey(dihua, '2026-11-21'), null]])

test('HOURS_UNKNOWN is written in Traditional Chinese for a Chinese trip, with the code and the place names kept, and stays English otherwise', () => {
  const zh = proposalOf(setup(chinese, unknown).validator()(output({ kind: 'patch', changes: add, sourceIds: ['s0'] })))
  assert.deepEqual(zh.warnings, [{ code: 'HOURS_UNKNOWN', date: '2026-11-21',
    message: 'Bopiliao Historic Block、Dihua Street 於 2026-11-21 的營業時間不明，出發前請先確認。' }])
  const en = proposalOf(setup(english, unknown).validator()(output({ kind: 'patch', changes: add, sourceIds: ['s0'] })))
  assert.deepEqual(en.warnings, [{ code: 'HOURS_UNKNOWN', date: '2026-11-21',
    message: 'Opening hours are not known for Bopiliao Historic Block and Dihua Street on 2026-11-21. Check them before you go.' }])
})

test('hours conflicts are written in Traditional Chinese for a Chinese trip, and the usual-hours note follows', () => {
  const closed: FactsMap = new Map([[factsKey(bopiliao, '2026-11-21'), []]])
  const shut = setup(chinese, closed).validator()(output({ kind: 'patch', changes: add, sourceIds: ['s0'] }))
  assert.ok(!shut.ok && shut.errors.includes('Bopiliao Historic Block 於 2026-11-21 公休。'), JSON.stringify(shut))
  const regular: FactsMap = Object.assign(new Map([[factsKey(bopiliao, '2026-11-21'), [{ start: day2('09:00'), end: day2('14:30') }]]]), { regular: new Set([factsKey(bopiliao, '2026-11-21')]) })
  const open = setup(chinese, regular).validator()(output({ kind: 'patch', changes: add, sourceIds: ['s0'] }))
  assert.ok(!open.ok && open.errors.includes('Bopiliao Historic Block 於 2026-11-21 的營業時間為 09:00–14:30（依平常每週營業時間，假日可能不同），不是 14:00–14:40。'), JSON.stringify(open))
  // English is unchanged.
  const shutEn = setup(english, closed).validator()(output({ kind: 'patch', changes: add, sourceIds: ['s0'] }))
  assert.ok(!shutEn.ok && shutEn.errors.includes('Bopiliao Historic Block is closed on 2026-11-21.'), JSON.stringify(shutEn))
})

test('TRAVEL_TIGHT is written in Traditional Chinese for a Chinese trip, and English stays as it was', async () => {
  const routes: RoutesPort = { async options() { return [{ id: 'y', minutes: 30, fare: null, transfers: 0, estimated: true, steps: [{ mode: 'rail', label: 'Train', minutes: 30 }] }] } }
  const kit = setup(chinese)
  const preview = proposalOf(kit.validator()(output({ kind: 'patch', changes: add, sourceIds: ['s0'] }))).preview
  const zh = await estimateTravel(kit.view, kit.base, structuredClone(preview), routes, undefined, traditionalChinese)
  assert.deepEqual(zh.map(item => item.code), ['TRAVEL_TIGHT'])
  assert.equal(zh[0].message, 'Bopiliao Historic Block 到 Dihua Street 約需 30 分鐘（依平常一週的班次估計），但 2026-11-21 的 14:40 到 15:00 之間只預留了 20 分鐘。')
  const en = await estimateTravel(kit.view, kit.base, structuredClone(preview), routes, undefined)
  assert.equal(en[0].message, 'Bopiliao Historic Block to Dihua Street takes about 30 min (typical-week estimate), but 20 min are planned between 14:40 and 15:00 on 2026-11-21.')
})

test('DUPLICATE_PLACE is written in Traditional Chinese for a Chinese trip, and English stays as it was', () => {
  const addTamsui = output({ kind: 'patch', sourceIds: ['s0'], changes: [change({ kind: 'add_stop', date: '2026-11-20', candidateId: 'tamsui', start: '2026-11-20T18:00:00+08:00', end: '2026-11-20T19:00:00+08:00' })] })
  for (const [sources, expected] of [
    [chinese, 'Tamsui Old Street 排在 2026-11-20、2026-11-21。請確認是否真的要去不只一次。'],
    [english, 'Tamsui Old Street is scheduled on 2026-11-20 and 2026-11-21. Check that you want to visit it more than once.'],
  ] as const) {
    const validate = setup([...sources]).validator()
    assert.equal(validate(addTamsui).ok, false)
    const warnings = proposalOf(validate(addTamsui)).warnings
    assert.deepEqual(warnings.filter(item => item.code === 'DUPLICATE_PLACE').map(item => item.message), [expected])
  }
})

test('lookups run four at a time, in order of result, and the first failure stops the rest from starting', async () => {
  let running = 0, peak = 0
  const started: number[] = []
  const out = await mapLimit([1, 2, 3, 4, 5, 6, 7, 8], 4, async item => {
    started.push(item); running++; peak = Math.max(peak, running)
    await new Promise(resolve => setTimeout(resolve, 10 - item))
    running--
    return item * 2
  })
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12, 14, 16])
  assert.equal(peak, 4)
  const seen: number[] = []
  await assert.rejects(mapLimit([1, 2, 3, 4, 5, 6], 2, async item => { seen.push(item); if (item === 1) throw new Error('stop'); await new Promise(resolve => setTimeout(resolve, 5)) }), /stop/)
  assert.ok(seen.length < 6)
})

test('every language has a text for every builder, with the place names and numbers kept', () => {
  for (const language of [traditionalChinese, simplifiedChinese, japanese]) {
    const text = planMessages(language)
    const all = [text.hoursUnknown({ names: ['Alpha', 'Beta'], date: '2026-11-21' }), text.hoursUnknown({ names: ['A', 'B', 'C', 'D', 'E', 'F'], date: null }),
      text.closed({ name: 'Alpha', date: '2026-11-21', usual: true }), text.openOnly({ name: 'Alpha', date: '2026-11-21', usual: false, open: '09:00–12:00', when: '13:00–14:00' }),
      text.travelTight({ from: 'Alpha', to: 'Beta', minutes: 30, basis: null, gap: 20, start: '14:40', end: '15:00', date: '2026-11-21' }),
      text.duplicate({ name: 'Alpha', dates: ['2026-11-20', '2026-11-21'] }), text.duplicate({ name: 'Alpha', dates: ['2026-11-20', '2026-11-20'] }), text.nothingToChange,
      text.travelEstimated({ count: 3 }), text.travelTight({ from: 'Alpha', to: 'Beta', minutes: 30, basis: 'web', gap: 20, start: '14:40', end: '15:00', date: '2026-11-21' })]
    for (const line of all) assert.ok(/\p{Script=Han}|\p{Script=Hiragana}/u.test(line) && !/\b(is|are|the|and)\b/.test(line), `${language.code}: ${line}`)
    assert.match(all[2], /Alpha/)
    assert.match(all[4], /30.*20/)
  }
  assert.equal(planMessages(undefined).nothingToChange, planMessages({ code: 'en' }).nothingToChange)
})
