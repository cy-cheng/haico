#!/usr/bin/env node
// Waymark channel only. Casts each persona's votes (chat.votes) through Waymark's API, the way a person taps Must go / Want to / Skip on a place card.
//   node vote.mjs --scenario ../scenarios/taipei-day1.json --env /path/to/.env.personas [--wait-s 300] [--dry-run]
// chat.votes: [{"member":"mia","place":"<chat.places key>","vote":"must_go|want|skip"}]. Places are matched by name (googleName; a hand-checked
// "resolvedName" and "aliases" on chat.places win when the server names a place differently) against the trip's candidates. Waits until every voted place is a resolved candidate (Waymark has read the chat).
import { findCandidate, flags, loadScenario, openPersonas, placeByKey, placeName, run, sleep, UsageError } from './lib/study.mjs'

const usage = `vote.mjs --scenario <file> --env <persona env file> [--wait-s 300] [--dry-run]
  --wait-s     how long to wait for Waymark to have the places (default 300 s); 0 = do not wait
  --dry-run    print the votes that would be cast`

const reaction = { must_go: 'heart', want: 'check', skip: 'cross', no_opinion: 'minus' }

await run(usage, async () => {
  const options = flags(process.argv.slice(2), {
    scenario: { type: 'string' }, env: { type: 'string' }, 'wait-s': { type: 'string', default: '300' }, 'dry-run': { type: 'boolean', default: false },
  }, usage)
  const scenario = loadScenario(options.scenario)
  const votes = scenario.chat.votes
  if (!Array.isArray(votes) || !votes.length) {
    throw new UsageError(`${scenario.id} has no chat.votes. Add [{"member":"mia","place":"palace","vote":"must_go"}, ...] (vote: must_go, want or skip; follow what each friend says in the chat).`)
  }
  for (const vote of votes) {
    if (!reaction[vote.vote]) throw new UsageError(`Vote "${vote.vote}" (${vote.member} on ${vote.place}) is not must_go, want, skip or no_opinion.`)
    placeByKey(scenario, vote.place)
  }
  const personas = openPersonas(options.env, { needApi: true })
  const asker = votes[0].member
  const end = Date.now() + Number(options['wait-s']) * 1000

  // Wait until every place that has a vote is a resolved candidate.
  let view
  for (;;) {
    view = await personas.view(asker)
    const status = [...new Set(votes.map(vote => vote.place))].map(key => {
      const place = placeByKey(scenario, key)
      const candidate = findCandidate(view, place)
      return { place, candidate }
    })
    const waiting = status.filter(item => item.candidate?.state !== 'resolved')
    if (!waiting.length) break
    if (Date.now() > end) {
      throw new Error('Not every place is a resolved candidate yet: ' + waiting.map(item => `${item.place.key} (${placeName(item.place)}): ${item.candidate ? item.candidate.state : 'not found'}`).join('; ')
        + `. Candidates now: ${view.memory.candidates.map(item => `${item.label} [${item.state}]`).join('; ') || 'none'}. Fix the places in the app (or wait for the import), then run vote.mjs again.`)
    }
    console.log(`Waiting for ${waiting.map(item => item.place.key).join(', ')} ...`)
    await sleep(5000)
  }

  let cast = 0, kept = 0
  for (const vote of votes) {
    const place = placeByKey(scenario, vote.place)
    const label = `${vote.member} ${vote.vote} on ${vote.place}`
    if (options['dry-run']) { console.log('would cast: ' + label); continue }
    const sent = await personas.command(vote.member, current => {
      const candidate = findCandidate(current, place)
      const memberId = current.members.find(member => member.name.toLowerCase() === vote.member.toLowerCase())?.id
      if (!candidate || candidate.state !== 'resolved') throw new Error(`${placeName(place)} is not a resolved candidate.`)
      if (!memberId) throw new Error(`${vote.member} is not a member of the trip.`)
      if (candidate.votes.some(item => item.memberId === memberId && item.value === reaction[vote.vote])) return null
      return { kind: 'edit_memory', memoryRevision: current.memory.revision, edit: { kind: 'vote', candidateId: candidate.id, value: reaction[vote.vote] } }
    })
    if (sent === null) { kept++; console.log('already there: ' + label) } else { cast++; console.log('cast: ' + label) }
  }
  if (!options['dry-run']) {
    const final = await personas.view(asker)
    console.log(`\nVotes on the trip now (${cast} cast${kept ? `, ${kept} already there` : ''}):`)
    for (const candidate of final.memory.candidates) {
      const own = candidate.votes.map(item => `${final.members.find(member => member.id === item.memberId)?.name ?? item.memberId}=${item.value}`).join(' ')
      console.log(`  ${candidate.label} [${candidate.state}]  ${own || '-'}`)
    }
    console.log('\nNote: the Discord cards are NOT redrawn by API votes; they show the new counts after the first click on a card or the next finished job. The votes are in the trip, the app and the plan.')
  }
})
