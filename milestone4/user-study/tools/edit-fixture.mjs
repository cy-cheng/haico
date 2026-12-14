#!/usr/bin/env node
// Writes the canned planning-model answers for the Waymark edit trip (step 4.4) in the server's "named" fixture form
// (milestone3/apps/server/src/planner/README.md):
//   answer 1 = a drafted day equal to edit.baseItinerary (used to create version 1),
//   answer 2 = the patch of edit.waymarkProposal (what the AI "revises", identical for every participant; it leaves out one of Mia's two changes).
//   node edit-fixture.mjs --scenario ../scenarios/taipei-day1.json --out /tmp/study/taipei-day1.json [--trip <tripId>] [--host user@server]
// The file name on the server must be <tripId>.json, so give --trip once the trip exists (the printed commands then need no editing).
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { dateOf, flags, loadScenario, placeByKey, placeName, run, UsageError } from './lib/study.mjs'

const usage = `edit-fixture.mjs --scenario <file> --out <file> [--trip <tripId>] [--host user@server] [--remote-dir /opt/waymark/data/study-fixtures]
  --out         where to write the fixture (any name; it must be called <tripId>.json on the server)
  --trip        the edit trip's ID (from \`seed-personas.ts --list-trips\`), used in the commands printed at the end`

await run(usage, async () => {
  const options = flags(process.argv.slice(2), {
    scenario: { type: 'string' }, out: { type: 'string' }, trip: { type: 'string' }, host: { type: 'string', default: '<user@server>' },
    'remote-dir': { type: 'string', default: '/opt/waymark/data/study-fixtures' },
  }, usage)
  if (!options.out) throw new UsageError('--out <file> is required.')
  const scenario = loadScenario(options.scenario)
  const { baseItinerary: base, waymarkProposal, claudeReply } = scenario.edit
  const day = dateOf(scenario, base.date)
  const name = key => placeName(placeByKey(scenario, key))

  const drafted = {
    kind: 'drafted',
    days: [{ date: day, departAt: base.departAt, stops: base.stops.map(stop => ({ place: name(stop.place), start: stop.start, end: stop.end })) }],
  }

  const result = waymarkProposal.resultItinerary
  const resultOrder = result.stops.map(stop => stop.place)
  const changes = waymarkProposal.changes.map((change, index) => {
    const date = dateOf(scenario, change.date)
    switch (change.kind) {
      case 'add_stop': case 'retime': return { kind: change.kind, date, place: name(change.place), start: change.start, end: change.end }
      case 'remove_stop': return { kind: 'remove_stop', date, place: name(change.place) }
      case 'retime_day': return { kind: 'retime_day', date, departAt: change.departAt ?? change.start }
      case 'reorder': return { kind: 'reorder', date, places: (change.places ?? resultOrder).map(name) }
      default: throw new Error(`waymarkProposal.changes[${index}].kind "${change.kind}" is not add_stop, remove_stop, retime, retime_day or reorder.`)
    }
  })
  const patch = { kind: 'patch', changes }

  // Apply the patch to the base here and compare with the scenario's resultItinerary, so the file cannot drift from what the card will show.
  let stops = base.stops.map(stop => ({ ...stop }))
  let departAt = base.departAt
  for (const change of waymarkProposal.changes) {
    if (change.kind === 'add_stop') stops.push({ place: change.place, start: change.start, end: change.end })
    else if (change.kind === 'remove_stop') stops = stops.filter(stop => stop.place !== change.place)
    else if (change.kind === 'retime') stops = stops.map(stop => stop.place === change.place ? { ...stop, start: change.start, end: change.end } : stop)
    else if (change.kind === 'retime_day') departAt = change.departAt ?? change.start
    else if (change.kind === 'reorder') { const order = change.places ?? resultOrder; stops = order.map(key => stops.find(stop => stop.place === key)).filter(Boolean) }
  }
  if (!waymarkProposal.changes.some(change => change.kind === 'reorder')) stops.sort((a, b) => a.start.localeCompare(b.start))
  const shape = list => list.map(stop => `${stop.place} ${stop.start}-${stop.end}`).join(' | ')
  if (shape(stops) !== shape(result.stops) || departAt !== (result.departAt ?? base.departAt)) {
    throw new Error(`Applying waymarkProposal.changes to baseItinerary gives\n  ${shape(stops)} (depart ${departAt})\nbut waymarkProposal.resultItinerary says\n  ${shape(result.stops)} (depart ${result.departAt ?? base.departAt}).\nFix the scenario before the session.`)
  }
  if (shape(claudeReply.resultItinerary.stops) !== shape(result.stops)) {
    console.warn('WARNING: claudeReply.resultItinerary differs from waymarkProposal.resultItinerary; the two ways would not show the same plan.')
  }

  const out = resolve(options.out)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify({
    _note: `Study fixture for ${scenario.id}: canned planning answers. Study use only. Place it on the server as <tripId>.json (WAYMARK_STUDY_FIXTURES).`,
    answers: [drafted, patch],
  }, null, 2) + '\n')
  console.log(`${scenario.id}: wrote ${out}`)
  console.log(`  answer 1: drafted ${day}, ${drafted.days[0].stops.length} stops, depart ${base.departAt}`)
  console.log(`  answer 2: patch ${changes.map(change => change.kind + ' ' + (change.place ?? '')).join(', ')} (resultItinerary checked against the base: ok)`)
  console.log(`  omitted on purpose: ${scenario.edit.omitted} (${scenario.edit.omissionNote})`)
  const trip = options.trip ?? '<tripId>'
  const dir = options['remote-dir']
  console.log(`
Put it on the server (the data volume is /data in the container, ${dir.replace(/\/study-fixtures$/, '')} on the host; the server setting is WAYMARK_STUDY_FIXTURES=/data/study-fixtures):

  ssh ${options.host} 'sudo mkdir -p ${dir} && sudo chown -R 1000:1000 ${dir}'     # once; 1000 = the container's node user
  scp ${options.out} ${options.host}:${dir}/${trip}.json
  ssh ${options.host} 'sudo chown 1000:1000 ${dir}/${trip}.json'
  # before every session (a used fixture is not replayed), reset what was consumed:
  ssh ${options.host} 'sudo rm -f ${dir}/${trip}.used'
  # check what was consumed:
  ssh ${options.host} 'cat ${dir}/${trip}.used'${options.trip ? '' : '\n\nThe trip ID is not known yet: replace <tripId> (seed-personas.ts --list-trips) or run this again with --trip.'}`)
})
