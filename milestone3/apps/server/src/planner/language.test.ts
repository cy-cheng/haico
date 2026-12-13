import assert from 'node:assert/strict'
import test from 'node:test'
import type { Itinerary, PlanRequest, TripView } from '@waymark/contracts'
import { openDatabase, readTrip, seedDemo } from '../db/index.js'
import { dayLabel } from './day-label.js'
import { detectLanguage, membersLanguage, memberWords, offLanguage, english, traditionalChinese } from './language.js'
import { change, output } from './fixtures.js'
import { createPlanValidator } from './validate.js'

test('the members\' language is counted from what they wrote: English, Traditional and Simplified Chinese, Japanese, and English place names do not flip it', () => {
  assert.equal(detectLanguage(['Can we get dinner on Day 2? Check <@123456> https://maps.google.com/?q=饒河夜市 2027-04-03']).code, 'en')
  assert.equal(detectLanguage(['Day 3 可以晚一點出發嗎？10:30 再走，然後故宮不要去了']).code, 'zh-Hant')
  assert.equal(detectLanguage(['第三天可以晚一点出发吗？然后故宫不要去了，我们应该去别的地方']).code, 'zh-Hans')
  assert.equal(detectLanguage(['三日目は遅めに出発したいです。故宮には行きません']).code, 'ja')
  // Mixed with English place names: the Chinese message stays Chinese, the English one with a Chinese place name stays English.
  assert.equal(detectLanguage(['我們想去 Raohe Night Market 還有 Taipei 101 看夜景']).code, 'zh-Hant')
  assert.equal(detectLanguage(['Let\'s go to 饒河夜市 for dinner tomorrow evening']).code, 'en')
  // No letters at all, or no tell-tale forms: English, and the time zone breaks the Traditional/Simplified tie.
  assert.equal(detectLanguage(['👍 123']).code, 'en')
  assert.equal(detectLanguage(['故宮'], 'Asia/Taipei').code, 'zh-Hant')
  assert.equal(detectLanguage(['夜市'], 'Asia/Shanghai').code, 'zh-Hans')
  // The restatement added by the Discord adapter is not the members' text; only their quoted words are.
  assert.equal(memberWords('Start the day later and skip the museum\nMember\'s words: "Day 3 晚一點出發"'), 'Day 3 晚一點出發')
  const request: PlanRequest = { kind: 'revise', instruction: 'Move the museum.\nMember\'s words: "故宮改到第二天上午好嗎？"' }
  assert.equal(membersLanguage(request, [], 'Asia/Taipei').code, 'zh-Hant')
})

test('text in the wrong language is found, and a place name in another script inside a sentence is not', () => {
  assert.ok(offLanguage('Bitte prüfen Sie die Öffnungszeiten, das Museum ist am Montag nicht geöffnet.', english))
  assert.ok(offLanguage('Le musée est fermé le lundi, vérifiez que la visite est possible.', english))
  assert.ok(offLanguage('El museo está cerrado los lunes, revisa el horario.', english))
  assert.ok(offLanguage('請確認故宮博物院的營業時間是否改變', english))
  assert.ok(!offLanguage('Check the opening hours of 國立故宮博物院 before you go.', english))
  assert.ok(!offLanguage('饒河夜市', english, 'label'))
  assert.ok(!offLanguage('The museum is closed on Monday, so the visit is moved.', english))
  assert.ok(offLanguage('Please check that the museum is open on Monday before you go there.', traditionalChinese))
  assert.ok(!offLanguage('請確認 Raohe Night Market 的營業時間，週一可能休息。', traditionalChinese))
  assert.ok(!offLanguage('請確認 Taipei Night Market Shopping Center 的營業時間', traditionalChinese))
})

function setup(sources: string[]) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  const seeded = readTrip(db, 'taipei')!
  db.close()
  const view: TripView = { ...seeded, memory: { ...seeded.memory, sources: sources.map((text, index) => ({ ...seeded.memory.sources[0], id: 's' + index, text })) } }
  const request: PlanRequest = { kind: 'revise', instruction: sources.at(-1)! }
  const base: Itinerary = view.accepted!.itinerary
  const validator = () => createPlanValidator({ view, base, request, facts: new Map(), sourceIds: new Set([...seeded.memory.sources, ...view.memory.sources].map(source => source.id)), allowClarify: true })
  return { view, base, validator }
}
const warning = (message: string) => ({ code: 'CHECK', message, stopId: null })

test('the validator refuses German or Chinese sentences for an English group and accepts a Chinese place name inside an English one', () => {
  const { validator } = setup(['We want a relaxed evening on Day 1', 'Keep the evening free please'])
  const german = output({ kind: 'patch', changes: [], sourceIds: ['s0'], warnings: [warning('Bitte prüfen Sie die Öffnungszeiten, das Museum ist am Montag nicht geöffnet.')] })
  const refused = validator()(german)
  assert.equal(refused.ok, false)
  assert.deepEqual(!refused.ok && refused.errors, ["Write the warnings in English, the members' language."])
  // Asked once: a repair that is still in the wrong language is accepted, because a plan beats a failed job.
  const once = validator()
  assert.equal(once(german).ok, false)
  assert.equal(once(german).ok, true)
  const english = output({ kind: 'patch', changes: [], sourceIds: ['s0'], warnings: [warning('Nothing changes: the evening stays free. Check 國立故宮博物院 hours before you go.')] })
  assert.equal(validator()(english).ok, true)
  // A clarifying question and an infeasible reason are checked as well.
  const question = output({ kind: 'clarify', question: 'Wie möchten Sie den Abend verbringen? Das ist nicht klar.', options: [{ id: 'a', label: 'Night market', sourceIds: ['s0'] }, { id: 'b', label: 'Rest', sourceIds: ['s0'] }] })
  assert.equal(validator()(question).ok, false)
  assert.equal(validator()(output({ kind: 'infeasible', reason: 'Das Museum ist an diesem Tag nicht geöffnet.' })).ok, false)
  assert.equal(validator()(output({ kind: 'infeasible', reason: 'The museum is closed on that day.' })).ok, true)
})

test('the validator asks for Chinese text from a Chinese group', () => {
  const { validator } = setup(['第三天可以晚一點出發嗎？'])
  const sentence = output({ kind: 'patch', changes: [], sourceIds: ['s0'], warnings: [warning('Please check that the museum is open on Monday before you go there.')] })
  const refused = validator()(sentence)
  assert.equal(refused.ok, false)
  assert.deepEqual(!refused.ok && refused.errors, ["Write the warnings in Traditional Chinese, the members' language."])
  assert.equal(validator()(output({ kind: 'patch', changes: [], sourceIds: ['s0'], warnings: [warning('行程不變，請確認 Raohe Night Market 的營業時間。')] })).ok, true)
})

test('a place that is already in the itinerary is not added a second time: asked once, then accepted with a warning', () => {
  const { validator } = setup(['Dinner on Day 1 please'])
  const addTamsui = output({ kind: 'patch', changes: [change({ kind: 'add_stop', date: '2026-11-20', candidateId: 'tamsui', start: '2026-11-20T18:00:00+08:00', end: '2026-11-20T19:00:00+08:00' })], sourceIds: ['s0'] })
  const validate = validator()
  const first = validate(addTamsui)
  assert.equal(first.ok, false)
  assert.deepEqual(!first.ok && first.errors, ['Tamsui Old Street would be on 2026-11-20 and 2026-11-21. Move it instead of adding it again, unless the request asks for a second visit.'])
  assert.deepEqual(validate.lastIssues().map(issue => issue.conflict), [false])
  const repaired = validate(addTamsui)
  assert.ok(repaired.ok)
  const warnings = repaired.ok && repaired.value.kind === 'proposal' ? repaired.value.warnings : []
  assert.ok(warnings.some(item => item.code === 'DUPLICATE_PLACE' && /Tamsui Old Street is scheduled on 2026-11-20 and 2026-11-21/.test(item.message)), JSON.stringify(warnings))
})

test('moving a place, or adding another one, is not a duplicate, and a meetup stop that repeats a place of the trip is left alone', () => {
  const { validator, base } = setup(['Dinner on Day 1 please'])
  const day2 = base.days[1].stops[0]
  const move = output({ kind: 'patch', sourceIds: ['s0'], changes: [
    change({ kind: 'remove_stop', stopId: day2.id }),
    change({ kind: 'add_stop', date: '2026-11-20', candidateId: day2.candidateId, start: '2026-11-20T18:00:00+08:00', end: '2026-11-20T19:00:00+08:00' }),
  ] })
  const moved = validator()(move)
  assert.ok(moved.ok && moved.value.kind === 'proposal' && !moved.value.warnings.some(item => item.code === 'DUPLICATE_PLACE'), JSON.stringify(moved))
  // The station is the first stop of Day 1 and the meetup of Day 3 in the base; adding a different place does not count it.
  const other = output({ kind: 'patch', sourceIds: ['s0'], changes: [change({ kind: 'add_stop', date: '2026-11-20', candidateId: 'dihua', start: '2026-11-20T18:00:00+08:00', end: '2026-11-20T19:00:00+08:00' })] })
  assert.ok(validator()(other).ok)
})

test('days are labelled by number and weekday from the first date', () => {
  assert.equal(dayLabel('2027-04-02', '2027-04-02'), 'Day 1 · Fri 2027-04-02')
  assert.equal(dayLabel('2027-04-04', '2027-04-02'), 'Day 3 · Sun 2027-04-04')
})
