#!/usr/bin/env node
// Starts step 4.4 (edit the plan) in the edit channel that edit-setup.mjs prepared.
//   waymark: Mia posts the request mentioning @Waymark. The real interpreter reads it, the real plan job runs, and (fixture answer 2 on the server)
//            the planning step returns the pre-written patch, so a real Waymark proposal card (Apply / Keep original) appears.
//   claude:  Mia posts the request, then a second message with the pre-written Claude reply.
//   node edit-trigger.mjs --scenario ../scenarios/taipei-day1.json --env /path/to/edit/.env.personas --way waymark|claude [--wait-s 180]
import { dateOf, dayStops, flags, loadScenario, openPersonas, run, sameStops, showStops, sleep, wayOf } from './lib/study.mjs'

const usage = `edit-trigger.mjs --scenario <file> --env <persona env file> --way waymark|claude [--wait-s 180] [--pace-ms 2500] [--intro "<text>"]
  --way        required here, so the request is never posted to the wrong channel by accident
  --wait-s     waymark: how long to wait for the proposal to appear and be checked (0 = post and return)
  --pace-ms    claude: pause between Mia's request and the Claude reply
  --intro      claude: the sentence before the Claude reply (default: Traditional Chinese for "I asked Claude, it gave me this:")`

await run(usage, async () => {
  const options = flags(process.argv.slice(2), {
    scenario: { type: 'string' }, env: { type: 'string' }, way: { type: 'string' }, 'wait-s': { type: 'string', default: '180' },
    'pace-ms': { type: 'string', default: '2500' }, intro: { type: 'string', default: '我問了 Claude，它給我這個：' },
  }, usage)
  const scenario = loadScenario(options.scenario)
  const way = wayOf(options.way)
  const { request, waymarkProposal, claudeReply } = scenario.edit
  const who = request.from

  if (way === 'claude') {
    const first = await personas().say(who, request.text)
    console.log(`posted Mia's request${first ? ' ' + first : ''}`)
    await sleep(Number(options['pace-ms']))
    const second = await personas().say(who, `${options.intro}\n\n${claudeReply.text}`)
    console.log(`posted the Claude reply${second ? ' ' + second : ''}. Step 4.4 has started: start the clock.`)
    return
  }

  const api = personas(true)
  const day = dateOf(scenario, waymarkProposal.resultItinerary.date)
  const before = await api.view(who)
  if (!before.accepted) throw new Error('The trip has no accepted plan. Run edit-setup.mjs first.')
  const known = new Set(before.pending.map(item => item.id))
  const id = await api.say(who, '@Waymark ' + request.text)
  console.log(`posted Mia's request with the @Waymark mention${id ? ' ' + id : ''}. Step 4.4 has started: start the clock.`)
  const wait = Number(options['wait-s']) * 1000
  if (!wait) return

  const end = Date.now() + wait
  for (;;) {
    const view = await api.view(who)
    const proposal = view.pending.find(item => !known.has(item.id))
    if (proposal) {
      const got = dayStops(scenario, view, proposal.preview, day)
      const expected = waymarkProposal.resultItinerary.stops
      if (got && sameStops(got.stops, expected)) console.log(`The proposal is there and is the pre-written one:\n  ${showStops(got.stops)}\n  changes: ${proposal.differences.join(' | ')}`)
      else console.error(`WARNING: a proposal appeared but it is NOT the pre-written result (the fixture was not used?):\n  got      ${got ? showStops(got.stops) : '(no plan for the day)'}\n  expected ${showStops(expected)}\nReject it in the app and check the server log and .used file.`)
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
