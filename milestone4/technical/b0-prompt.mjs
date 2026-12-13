// Condition B0: a strong simple baseline. Same model, same information as the Waymark pipeline, but rendered as readable
// plain text, with a short prompt and a minimal JSON schema. No rules list, no patch format, no validator, no repair.
// It is sent through the same OpenRouter adapter as the other conditions (same model, strict JSON schema, token limit, retry).
import { localClock, localDate } from './lib/common.mjs'

export const b0Instruction = `You are a helpful travel-planning assistant for a group of friends who plan a trip together in a group chat.
You get the chat, the places they collected with everyone's votes, the opening hours that are known, their confirmed preferences and the current itinerary.
Revise the itinerary for the request below and return the full updated itinerary as JSON. If there is no itinerary yet, build one for all days of the trip.
Use only the places in the list. All times are 24-hour local times of the trip, written HH:MM. Only change what the request asks for; keep the rest as it is.
If the request is unclear, cannot be done, or conflicts with something, explain it in "note" (and return the itinerary as it is). Put anything else the group should double-check in "note" too.

Format: "stops" lists the whole-group stops of a day in time order. When a day has a split (two groups go separately and meet again), keep the stop after which the groups split and the stop where they meet in "stops" (the meetup is the next stop after the split stop) and describe what each group does in between under "split"; otherwise "split" is null. Always return every day of the trip.`

const stop = { type: 'object', additionalProperties: false, required: ['place', 'start', 'end'],
  properties: { place: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' } } }

export const b0Schema = {
  type: 'object', additionalProperties: false, required: ['days', 'note'],
  properties: {
    days: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['date', 'departAt', 'stops', 'split'],
        properties: {
          date: { type: 'string' }, departAt: { type: 'string' }, stops: { type: 'array', items: stop },
          split: {
            anyOf: [{ type: 'null' }, {
              type: 'object', additionalProperties: false, required: ['after', 'meetup', 'groups'],
              properties: {
                after: { type: 'string' }, meetup: { type: 'string' },
                groups: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['members', 'stops'],
                  properties: { members: { type: 'array', items: { type: 'string' } }, stops: { type: 'array', items: stop } } } },
              },
            }],
          },
        },
      },
    },
    note: { type: ['string', 'null'] },
  },
}

const voteNames = { heart: 'must-go', check: 'want to go', minus: 'no opinion', cross: 'skip' }
const joinNames = names => names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.at(-1) : names[0]

// view: the prepared TripView (with the request stored as the last source), request: { kind, instruction, context },
// asker: member id, requestSourceId: the stored request source (left out of the chat, the request is shown below),
// hoursFor(placeId, date): intervals | null, dates: the days whose hours were looked up (same as the Waymark pipeline).
export function renderB0Input({ view, request, asker, requestSourceId, hoursFor, dates, itinerary }) {
  const zone = view.trip.timezone
  const name = id => (view.members.find(m => m.id === id) ?? view.formerMembers?.find(m => m.id === id))?.name ?? id
  const label = id => view.memory.candidates.find(c => c.id === id)?.label ?? id
  const clock = iso => localClock(iso, zone)
  const lines = []
  const { trip } = view
  lines.push(`TRIP: ${trip.name}, ${trip.details?.cities?.join(' and ') ?? ''}, ${trip.firstDate} to ${trip.lastDate}, time zone ${zone}.`
    + (trip.details?.stay ? ` Staying: ${trip.details.stay}.` : '') + (trip.details?.pace?.length ? ` Pace: ${trip.details.pace.join(', ')}.` : ''))
  lines.push('MEMBERS: ' + view.members.map(m => m.name).join(', '))
  if (view.formerMembers?.length) lines.push('FORMER MEMBERS (left the trip): ' + view.formerMembers.map(m => m.name).join(', '))

  lines.push('', 'GROUP CHAT (oldest first):')
  for (const source of view.memory.sources) {
    if (source.id === requestSourceId || source.deleted) continue
    const at = `${localDate(source.at, zone)} ${clock(source.at)}`
    const shared = source.sharedPost ? ` [shared ${source.sharedPost.platform}${source.sharedPost.author ? ' by ' + source.sharedPost.author : ''}: ${source.sharedPost.url}]` : ''
    lines.push(`[${at}] ${name(source.authorId)}: ${source.text}${shared}`)
  }
  if (view.memory.summaries.length) {
    lines.push('', 'SAVED CHAT SUMMARIES:')
    for (const summary of view.memory.summaries) {
      for (const note of summary.notes) lines.push(`- (${note.state}) ${note.text}`)
      if (summary.poll) lines.push(`- Poll "${summary.poll.question}": ` + summary.poll.options.map(o => `${o.label} ${o.voterIds.length} vote(s)`).join('; '))
    }
  }
  const prefs = view.memory.preferences.filter(p => p.confirmed)
  lines.push('', 'CONFIRMED PREFERENCES:')
  if (prefs.length) for (const p of prefs) lines.push(`- ${name(p.memberId)}: ${p.text}`)
  else lines.push('- none')

  lines.push('', 'PLACES THE GROUP COLLECTED (use only these):')
  for (const candidate of view.memory.candidates.filter(c => c.state !== 'excluded')) {
    const parts = [candidate.label + (candidate.place?.city ? ` (${candidate.place.city})` : '')]
    const c = candidate.place?.coordinates
    if (c) parts.push(`location ${c.lat}, ${c.lng}`)
    const grouped = {}
    for (const vote of candidate.votes) (grouped[voteNames[vote.value]] ??= []).push(name(vote.memberId))
    const votes = Object.entries(grouped).map(([value, names]) => `${value}: ${joinNames(names)}`)
    parts.push('votes: ' + (votes.length ? votes.join('; ') : 'none yet'))
    if (candidate.notes?.length) parts.push('notes: ' + candidate.notes.map(n => `${name(n.memberId)}: ${n.text}`).join('; '))
    const placeId = candidate.place?.id
    if (placeId) {
      const hours = dates.map(date => {
        const intervals = hoursFor(placeId, date)
        return `${date} ${intervals === null ? 'unknown' : intervals.length === 0 ? 'closed' : intervals.map(i => `${clock(i.start)}-${clock(i.end)}`).join(', ')}`
      })
      parts.push('opening hours: ' + hours.join('; '))
    }
    lines.push('- ' + parts.join(' | '))
  }

  lines.push('', 'CURRENT ITINERARY:')
  if (!itinerary) lines.push('(none yet)')
  else {
    itinerary.days.forEach((day, index) => {
      lines.push(`Day ${index + 1} (${day.date}), leave the hotel at ${clock(day.departAt)}`)
      const minutes = new Map(day.legs.filter(l => l.minutes !== null).map(l => [l.fromStopId, l.minutes]))
      const render = s => `${clock(s.start)}-${clock(s.end)} ${label(s.candidateId)}`
      for (const s of day.stops) {
        const role = day.split?.afterStopId === s.id ? ' (the groups split after this stop)' : day.split?.meetingStopId === s.id ? ' (the groups meet here again)' : ''
        const next = minutes.has(s.id) ? ` [about ${minutes.get(s.id)} min of travel to the next stop]` : ''
        lines.push('  ' + render(s) + role + next)
        if (day.split?.afterStopId === s.id) {
          for (const branch of day.split.branches) {
            lines.push(`    ${joinNames(branch.memberIds.map(name))} go separately: ` + (branch.stops.map(render).join(', then ') || 'nothing planned'))
          }
        }
      }
      if (!day.stops.length) lines.push('  (nothing planned)')
    })
  }

  lines.push('', `REQUEST from ${name(asker)}: "${request.instruction ?? ''}"`)
  const context = request.context
  if (context) {
    lines.push(`Scope chosen in the app: date ${context.date}` + (context.window ? `, time window ${clock(context.window.start)}-${clock(context.window.end)}` : ''))
  }
  return lines.join('\n')
}
