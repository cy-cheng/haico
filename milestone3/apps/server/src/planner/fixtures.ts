import { openRouterFixtureModels, openRouterReply, replayOpenRouter, type ReplayStep } from '../model/fixtures.js'

// The planning model's answers in the wire shape of the output schema. Synthetic: they follow the milestone scenarios.
const blank = { changes: [], days: [], question: null, options: [], reason: null, sourceIds: [], warnings: [] }
const blankChange = { date: null, candidateId: null, stopId: null, start: null, end: null, departAt: null, stopIds: null }

export const output = (value: Record<string, unknown>) => ({ kind: 'patch', ...blank, ...value })
export const change = (value: Record<string, unknown>) => ({ ...blankChange, ...value })
export const answer = (value: Record<string, unknown>): ReplayStep =>
  replayOpenRouter(openRouterReply(openRouterFixtureModels.planning, output(value)))

const day2 = (time: string) => `2026-11-21T${time}:00+08:00`

// Scenario 2: Dadaocheng in the 13:15-17:30 gap on Day 2.
export const dadaochengChanges = [
  change({ kind: 'add_stop', date: '2026-11-21', candidateId: 'bopiliao', start: day2('14:00'), end: day2('14:40') }),
  change({ kind: 'add_stop', date: '2026-11-21', candidateId: 'dihua', start: day2('15:00'), end: day2('15:45') }),
]
export const dadaocheng = answer({ kind: 'patch', changes: dadaochengChanges, sourceIds: ['ky1'] })

// Scenario 3: leave at 11:00 on Day 3 and skip Chiang Kai-shek Memorial Hall (the same change as fixtures/day3-patch.json).
export const day3Changes = [
  change({ kind: 'retime_day', date: '2026-11-22', departAt: '2026-11-22T11:00:00+08:00' }),
  change({ kind: 'remove_stop', stopId: 'sMemorial' }),
]
export const day3 = answer({ kind: 'patch', changes: day3Changes, sourceIds: ['m3'] })

export const dadaochengClarify = answer({
  kind: 'clarify', question: 'How should we spend Day 2 afternoon?',
  options: [
    { id: 'wharf', label: 'Fisherman\'s Wharf', sourceIds: ['ky2'] },
    { id: 'dadaocheng', label: 'Dadaocheng · Old-town stroll', sourceIds: ['ky1'] },
    { id: 'rest', label: 'Keep time free', sourceIds: ['ky1', 'ky2'] },
  ],
})

export const dadaochengRequest = {
  kind: 'plan', base: { planVersion: 1, memoryRevision: 4 },
  request: { kind: 'revise', instruction: '請把大稻埕散步排進第二天下午',
    context: { date: '2026-11-21', window: { start: day2('13:15'), end: day2('17:30') },
      selectedOption: { summaryId: 'sum2', pollId: 'poll2', optionId: 'dadaocheng' } } },
}

export const day3Request = {
  kind: 'plan', base: { planVersion: 1, memoryRevision: 4 },
  request: { kind: 'revise', instruction: '第三天十一點出發，跳過中正紀念堂', context: { date: '2026-11-22' } },
}
