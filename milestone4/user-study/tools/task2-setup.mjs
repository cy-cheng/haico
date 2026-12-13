#!/usr/bin/env node
// Prepares the Task 2 channel so that every participant sees the same fixed accepted Day 2 itinerary.
//   W: node task2-setup.mjs --scenario ../scenarios/S-A-kyoto.json --env /path/to/task2/.env.personas [--condition W] [--as mia]
//      adds the scenario's places as a persona (the app's place search + Add place), asks for the first plan (fixture answer 1: it must already be
//      on the server, see task2-fixture.mjs), checks that the proposal is exactly task2.baseItinerary and applies it, so version 1 is accepted.
//   B: node task2-setup.mjs --scenario ... --env /path/to/task2-B/.env.personas --condition B
//      posts the fixed itinerary as Mia's "shared plan" message (and prints it, for the shared note).
import { dateOf, dayStops, findCandidate, flags, loadScenario, openPersonas, placeByKey, placeName, placeNames, run, sameName, sameStops, showStops, UsageError } from './lib/study.mjs'

const usage = `task2-setup.mjs --scenario <file> --env <persona env file> [--condition W|B] [--as mia] [--dry-run]
  --condition   default: W when the env file has WAYMARK_URL, else B
  --as          W: the persona that adds the places, asks for the plan and applies it (default: the persona who makes the Task 2 request)
  --dry-run     B: print the shared plan message only; W: do the checks and print what would be done`

// The place's name as the chat writes it: the bracketed local name of the Google name when it has one.
function displayName(place) {
  const paren = /[(（]([^)）]*)[)）]/.exec(place.googleName)
  return (paren ? paren[1].split(/[,，、]/)[0].trim() : place.googleName) || place.query
}

function sharedPlanText(scenario) {
  const base = scenario.task2.baseItinerary
  const [, month, day] = dateOf(scenario, base.date).split('-').map(Number)
  const lines = base.stops.map(stop => `- ${stop.start}-${stop.end} ${displayName(placeByKey(scenario, stop.place))}`)
  return `共享行程（第二天，${month}/${day}）：\n\n${lines.join('\n')}`
}

await run(usage, async () => {
  const options = flags(process.argv.slice(2), {
    scenario: { type: 'string' }, env: { type: 'string' }, condition: { type: 'string' }, as: { type: 'string' }, 'dry-run': { type: 'boolean', default: false },
  }, usage)
  const scenario = loadScenario(options.scenario)
  const personas = openPersonas(options.env)
  const condition = (options.condition ?? (personas.hasApi() ? 'W' : 'B')).toUpperCase()
  if (!['W', 'B'].includes(condition)) throw new UsageError('--condition is W or B.')
  const who = options.as ?? scenario.task2.request.from

  if (condition === 'B') {
    const text = sharedPlanText(scenario)
    console.log(`${scenario.id} condition B. The shared plan (also the text for the shared note):\n\n${text}\n`)
    if (options['dry-run']) return
    const id = await personas.say(who, text)
    console.log(`posted as ${who}${id ? ' ' + id : ''}. The channel is ready; the shared note should hold the same text.`)
    return
  }

  // ---------------------------------------------------------------- W
  const dry = options['dry-run']
  const api = openPersonas(options.env, { needApi: true })
  const base = scenario.task2.baseItinerary
  const day = dateOf(scenario, base.date)
  let view = await api.view(who)
  const trip = view.trip
  const mismatch = ['firstDate', 'lastDate', 'timezone'].filter(key => trip[key] !== scenario.trip[key])
  if (mismatch.length) {
    throw new Error(`The trip "${trip.name}" does not match ${scenario.id}: ${mismatch.map(key => `${key} is ${trip[key]}, the scenario says ${scenario.trip[key]}`).join('; ')}. Fix the trip's dates/time zone in the app (or create the trip again) before the setup.`)
  }
  if (trip.name !== scenario.trip.name) console.warn(`Note: the trip is named "${trip.name}", the scenario says "${scenario.trip.name}".`)
  console.log(`${scenario.id} condition W: trip ${trip.id} "${trip.name}", acting as ${who}${dry ? ' (dry run)' : ''}`)

  const done = () => {
    const found = view.accepted && dayStops(scenario, view, view.accepted.itinerary, day)
    return found && sameStops(found.stops, base.stops) && found.departAt === base.departAt ? found : null
  }
  if (view.accepted) {
    if (done()) {
      console.log(`Already set up: version ${view.accepted.version} holds the fixed Day 2 itinerary. Nothing to do.`)
      return
    }
    throw new Error(`The trip already has an accepted plan (version ${view.accepted.version}) that is not the fixed itinerary. Use a fresh trip for Task 2.`)
  }
  if (view.pending.length) throw new Error(`The trip has ${view.pending.length} pending change(s). Reject them in the app first, so the channel starts clean.`)

  if (view.collection !== 'active' && !dry) {
    await api.command(who, () => ({ kind: 'collect', scope: { mode: 'from_now' } }))
    console.log('Collection switched on (From now on), so Waymark reads Mia\'s request later.')
  }

  // 1. The places, through the app's place search and Add place.
  const unmatched = []
  for (const place of scenario.task1.places) {
    if (findCandidate(view, place)?.state === 'resolved') continue
    const queries = [place.query, placeName(place), place.googleName]
    let chosen, first
    for (const query of [...new Set(queries)]) {
      const result = await api.api(who, 'GET', `/trips/{trip}/places/search?q=${encodeURIComponent(query)}`)
      if (!result.ok) throw new Error(`Place search for "${query}" failed: HTTP ${result.status} ${result.data?.error?.message ?? ''}`)
      const found = Array.isArray(result.data) ? result.data : []
      first ??= found[0]
      chosen = found.find(item => placeNames(place).some(name => sameName(item.name, name)))
      if (chosen) break
    }
    if (!chosen) {
      if (!first) throw new Error(`No place found for ${place.key} (${place.query} / ${place.googleName}).`)
      console.warn(`WARNING: ${place.key}: no search result is named "${placeName(place)}"; taking the first result "${first.name}".`)
      unmatched.push({ key: place.key, name: first.name })
      chosen = first
    }
    if (dry) { console.log(`would add ${place.key}: ${chosen.name}`); continue }
    await api.command(who, current => findCandidate(current, place)?.state === 'resolved' ? null
      : { kind: 'edit_memory', memoryRevision: current.memory.revision, edit: { kind: 'add_place', label: chosen.name, placeId: chosen.id } })
    console.log(`added ${place.key}: ${chosen.name}${chosen.address ? ' (' + chosen.address + ')' : ''}`)
  }
  if (dry) return
  if (unmatched.length) {
    throw new Error(`The places above were added, but the scenario names them differently from the server's place data. If these are the right places, add `
      + unmatched.map(item => `"resolvedName": "${item.name}" to places[key=${item.key}]`).join(', ')
      + ' in the scenario file (task1.places), rewrite the fixture with task2-fixture.mjs, copy it to the server, and run this again (it continues where it stopped).')
  }
  view = await api.view(who)
  const missing = scenario.task1.places.filter(place => findCandidate(view, place)?.state !== 'resolved')
  if (missing.length) throw new Error(`Not resolved after adding: ${missing.map(place => place.key).join(', ')}.`)

  // 2. The first plan: the planner's draft job. With the fixture in place its answer is canned answer 1.
  console.log('Asking for the first plan (fixture answer 1; the real planning model must NOT run) ...')
  const started = await api.command(who, current => ({ kind: 'plan', base: { planVersion: current.accepted?.version ?? 0, memoryRevision: current.memory.revision }, request: { kind: 'draft' } }))
  const job = await api.waitJob(who, started.jobId)
  if (job.status !== 'succeeded' || job.result?.kind !== 'proposal') {
    throw new Error(`The plan job ${job.status}${job.error ? ': ' + (job.error.message ?? JSON.stringify(job.error)) : job.result ? ' with ' + JSON.stringify(job.result) : ''}. `
      + 'If it says the study fixture could not be applied, fix the names (a place "resolvedName" in the scenario), rewrite the fixture with task2-fixture.mjs, copy it to the server and run this again (nothing was consumed). '
      + 'If it did not mention the fixture, the fixture file is missing on the server: the real model ran. Stop and check WAYMARK_STUDY_FIXTURES and the file name.')
  }
  view = await api.view(who)
  const proposal = view.pending.find(item => item.id === job.result.proposalId)
  if (!proposal) throw new Error('The proposal is not among the trip\'s pending changes.')
  const planned = dayStops(scenario, view, proposal.preview, day)
  if (!planned || !sameStops(planned.stops, base.stops) || planned.departAt !== base.departAt) {
    throw new Error(`The proposal is NOT the fixed itinerary (the fixture was not used, or was changed):\n  got      ${planned ? showStops(planned.stops) : '(no Day 2)'}\n  expected ${showStops(base.stops)}\nIt was left pending and not applied: reject it in the app, then fix the fixture and run this again.`)
  }
  console.log('The proposal is the fixed itinerary.')

  // 3. Apply it: version 1.
  await api.command(who, () => ({ kind: 'decide', proposalId: proposal.id, action: 'apply' }))
  view = await api.view(who)
  if (!done()) throw new Error('After Apply the accepted plan is not the fixed itinerary. Check the trip in the app.')
  console.log(`Applied. Version ${view.accepted.version} is accepted: ${showStops(done().stops)}.`)
  console.log('The channel is ready for Task 2 (the welcome card and the "Itinerary v1" card). Look at it once, then run task2-trigger.mjs when Task 2 starts.')
})
