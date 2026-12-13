#!/usr/bin/env node
// The moment the facilitator starts Task 2 (the channel was prepared with task2-setup.mjs).
//   W: Mia posts the request mentioning @Waymark. The real interpreter reads it, the real plan job runs, and (fixture answer 2 on the server)
//      the planning step returns the pre-written patch, so a real Waymark proposal card (#20, Apply / Keep original) appears.
//   B: Mia posts the request, then a second message with the pre-written chatbot reply.
//   node task2-trigger.mjs --scenario ../scenarios/S-A-kyoto.json --env /path/to/task2/.env.personas --condition W|B [--wait-s 180]
import { dateOf, dayStops, flags, loadScenario, openPersonas, placeByKey, run, sameStops, showStops, sleep, UsageError } from './lib/study.mjs'

const usage = `task2-trigger.mjs --scenario <file> --env <persona env file> --condition W|B [--wait-s 180] [--pace-ms 2500] [--intro "<text>"]
  --wait-s     W: how long to wait for the proposal to appear and be checked (0 = post and return)
  --pace-ms    B: pause between Mia's request and the chatbot message
  --intro      B: the sentence before the chatbot reply (default: Traditional Chinese for "I asked the chatbot, here is what it gave:")`

await run(usage, async () => {
  const options = flags(process.argv.slice(2), {
    scenario: { type: 'string' }, env: { type: 'string' }, condition: { type: 'string' }, 'wait-s': { type: 'string', default: '180' },
    'pace-ms': { type: 'string', default: '2500' }, intro: { type: 'string', default: '我問了聊天機器人，它給的是這樣：' },
  }, usage)
  const scenario = loadScenario(options.scenario)
  if (!options.condition || !['W', 'B'].includes(options.condition.toUpperCase())) throw new UsageError('--condition W or B is required.')
  const condition = options.condition.toUpperCase()
  const { request, proposalW, chatbotReplyB } = scenario.task2
  const who = request.from

  if (condition === 'B') {
    const first = await personas().say(who, request.text)
    console.log(`posted Mia's request${first ? ' ' + first : ''}`)
    await sleep(Number(options['pace-ms']))
    const second = await personas().say(who, `${options.intro}\n\n${chatbotReplyB.text}`)
    console.log(`posted the chatbot reply${second ? ' ' + second : ''}. Task 2 has started: start the clock.`)
    return
  }

  const api = personas(true)
  const day = dateOf(scenario, proposalW.resultItinerary.date)
  const before = await api.view(who)
  if (!before.accepted) throw new Error('The trip has no accepted plan. Run task2-setup.mjs first.')
  const known = new Set(before.pending.map(item => item.id))
  const id = await api.say(who, '@Waymark ' + request.text)
  console.log(`posted Mia's request with the @Waymark mention${id ? ' ' + id : ''}. Task 2 has started: start the clock.`)
  const wait = Number(options['wait-s']) * 1000
  if (!wait) return

  const end = Date.now() + wait
  for (;;) {
    const view = await api.view(who)
    const proposal = view.pending.find(item => !known.has(item.id))
    if (proposal) {
      const got = dayStops(scenario, view, proposal.preview, day)
      const expected = proposalW.resultItinerary.stops
      if (got && sameStops(got.stops, expected)) console.log(`The proposal is there and is the pre-written one:\n  ${showStops(got.stops)}\n  changes: ${proposal.differences.join(' | ')}`)
      else console.error(`WARNING: a proposal appeared but it is NOT the pre-written result (the fixture was not used?):\n  got      ${got ? showStops(got.stops) : '(no Day 2)'}\n  expected ${showStops(expected)}\nReject it in the app and check the server log and .used file.`)
      if (!(got && sameStops(got.stops, expected))) process.exitCode = 1
      return
    }
    if (Date.now() > end) {
      throw new Error(`No proposal appeared within ${options['wait-s']} s. Look at the channel: the interpreter may have asked a question or answered in words instead of planning. `
        + 'Nothing is consumed unless a plan job ran (cat <tripId>.used on the server). Post the request again (as Mia, with @Waymark) or press Generate/Ask AI as a persona.')
    }
    await sleep(3000)
  }

  function personas(needApi = false) { return openPersonas(options.env, { needApi }) }
})
