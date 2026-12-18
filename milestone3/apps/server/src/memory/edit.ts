import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Candidate, MemoryEdit, Source, TripView } from '@waymark/contracts'
import { TripError } from '../review/service.js'
import { tagFromPlace } from '../places/categories.js'
import { rememberAlias } from './aliases.js'
import { knownPlace } from './scope.js'
import { branchOf, findByPlace, mergeCandidates, recordCorrection } from './same.js'

function stale(view: TripView): never {
  throw new TripError(409, 'STALE_BASE', 'Refresh this trip and review the new version.',
    { planVersion: view.accepted?.version ?? 0, memoryRevision: view.memory.revision })
}

function candidateOf(view: TripView, id: string): Candidate {
  const candidate = view.memory.candidates.find(item => item.id === id)
  if (!candidate) throw new TripError(404, 'NOT_FOUND', 'Candidate not found.')
  return candidate
}

// An import that left a place needing details is finished once none of its places is still unresolved.
export function settleImports(view: TripView): void {
  for (const source of view.memory.sources) {
    if (source.importState?.status !== 'needs_details') continue
    const waiting = view.memory.candidates.some(candidate => candidate.state === 'unresolved' && candidate.sourceIds.includes(source.id))
    if (!waiting) source.importState = { status: 'imported', jobId: source.importState.jobId }
  }
}

function validUrl(value: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol)
  } catch {
    return false
  }
}

/**
 * Applies one member's memory edit to the snapshot. Only edits that change what a plan could use raise
 * `memory.revision`: resolving, excluding, adding a place, editing a preference or a summary note. A vote, a personal
 * candidate note and a direction vote do not, so they never make a pending proposal stale. Switching to another branch of the
 * same chain does: the place a plan would use changed. The candidate itself stays, so its votes, notes, sources and the stops of
 * the accepted itinerary stay with it; the stop shows the new branch, and its travel times are made again by the next plan.
 */
export function applyMemoryEdit(db: DatabaseSync, view: TripView, memberId: string, revision: number, edit: MemoryEdit, now = Date.now()): void {
  if (view.memory.revision !== revision) stale(view)
  let planning = false
  switch (edit.kind) {
    case 'vote_option': {
      const poll = view.memory.summaries.find(summary => summary.id === edit.summaryId)?.poll
      if (!poll || poll.id !== edit.pollId || (edit.optionId !== null && !poll.options.some(option => option.id === edit.optionId))) {
        throw new TripError(422, 'INVALID_INPUT', 'Unknown poll or option.')
      }
      const changed = poll.options.some(option => option.voterIds.includes(memberId) !== (option.id === edit.optionId))
      if (!changed) return
      for (const option of poll.options) {
        option.voterIds = option.voterIds.filter(voter => voter !== memberId)
        if (option.id === edit.optionId) option.voterIds.push(memberId)
      }
      break
    }
    case 'vote': {
      const candidate = candidateOf(view, edit.candidateId)
      if ((candidate.votes.find(vote => vote.memberId === memberId)?.value ?? null) === edit.value) return
      candidate.votes = candidate.votes.filter(vote => vote.memberId !== memberId)
      if (edit.value !== null) candidate.votes.push({ memberId, value: edit.value })
      break
    }
    case 'set_candidate_note': {
      const candidate = candidateOf(view, edit.candidateId)
      if ((candidate.notes?.find(note => note.memberId === memberId)?.text ?? null) === edit.text) return
      candidate.notes = (candidate.notes ?? []).filter(note => note.memberId !== memberId)
      if (edit.text !== null) candidate.notes.push({ memberId, text: edit.text })
      break
    }
    case 'resolve': {
      const candidate = candidateOf(view, edit.candidateId)
      const place = knownPlace(db, view, edit.placeId)
      if (!place) throw new TripError(422, 'INVALID_INPUT', 'Search for the place first, then choose one of the results.')
      if (candidate.state === 'resolved' && candidate.place?.id === place.id) {
        // Matching the same place again changes nothing a plan could use, but it brings the category from Google up to date for a place
        // that was matched before categories existed.
        if (!candidate.place.types && place.types) candidate.place = place
        tagFromPlace(candidate, place)
        return
      }
      // What the member called it is how they will say it again.
      rememberAlias(db, view.trip.id, place, candidate.label)
      // Another candidate already holds this place: the two become one (their sources, votes and notes together), not two cards for it.
      const same = findByPlace(view.memory.candidates, place, candidate)
      const kept = same ? mergeCandidates(view, same, candidate) : null
      const target = kept ?? candidate
      target.state = 'resolved'
      target.place = kept && kept !== candidate ? kept.place : place
      target.choices = []
      // Branches found for the earlier place no longer describe this one.
      delete target.alternatives
      tagFromPlace(target, target.place)
      settleImports(view)
      planning = true
      break
    }
    case 'switch_branch': {
      const candidate = candidateOf(view, edit.candidateId)
      const from = candidate.place
      if (candidate.state !== 'resolved' || !from) throw new TripError(422, 'INVALID_INPUT', 'Only a place on the list has other branches.')
      // A second press of the same switch (or two members choosing the same branch) leaves it as it is.
      if (from.id === edit.placeId) return
      const branch = candidate.alternatives?.find(item => item.id === edit.placeId)
      const place = branch ? knownPlace(db, view, branch.id) : null
      if (!branch || !place) throw new TripError(422, 'INVALID_INPUT', 'That is not one of this place’s other branches.')
      const holder = findByPlace(view.memory.candidates, place, candidate)
      if (holder) throw new TripError(422, 'INVALID_INPUT', `${holder.label} is already on the list as its own place.`)
      recordCorrection(candidate, memberId, new Date(now).toISOString(), from, place)
      // The branch that was left stays one tap away. Its distance to the landmark was not kept, so it goes without one.
      candidate.alternatives = [branchOf(from), ...(candidate.alternatives ?? []).filter(item => item.id !== branch.id)]
      candidate.place = place
      candidate.label = place.name
      delete candidate.photoUrl
      tagFromPlace(candidate, place)
      planning = true
      break
    }
    case 'exclude': {
      const candidate = candidateOf(view, edit.candidateId)
      if (candidate.state === 'excluded') return
      candidate.state = 'excluded'
      settleImports(view)
      planning = true
      break
    }
    case 'restore': {
      const candidate = candidateOf(view, edit.candidateId)
      if (candidate.state !== 'excluded') return
      // Back to what it was before: a place that was matched stays matched, one that never was waits for a match again.
      candidate.state = candidate.place ? 'resolved' : 'unresolved'
      planning = true
      break
    }
    case 'add_place': {
      const label = edit.label.trim()
      if (!label) throw new TripError(422, 'INVALID_INPUT', 'Name the place.')
      if (edit.url !== undefined && !validUrl(edit.url)) throw new TripError(422, 'INVALID_INPUT', 'Use an http or https link.')
      const place = edit.placeId === undefined ? null : knownPlace(db, view, edit.placeId)
      if (edit.placeId !== undefined && !place) throw new TripError(422, 'INVALID_INPUT', 'Search for the place first, then choose one of the results.')
      const source: Source = {
        id: randomUUID(), origin: 'app', authorId: memberId, at: new Date(now).toISOString(), url: null,
        text: edit.url ? label + ' ' + edit.url : label,
        ...(edit.url && { sharedPost: { url: edit.url, platform: 'Link', author: null, thumbnailUrl: null } }),
      }
      view.memory.sources.push(source)
      const same = place ? findByPlace(view.memory.candidates, place) : undefined
      if (same) {
        same.sourceIds.push(source.id)
        if (same.state === 'excluded') same.state = 'resolved'
        tagFromPlace(same, place)
      } else {
        const created: Candidate = {
          id: randomUUID(), label: place?.name ?? label, state: place ? 'resolved' : 'unresolved',
          place, choices: [], sourceIds: [source.id], votes: [],
        }
        tagFromPlace(created, place)
        view.memory.candidates.push(created)
      }
      planning = true
      break
    }
    case 'preference': {
      const found = view.memory.preferences.find(item => item.id === edit.preferenceId)
      if (found && found.memberId !== memberId) throw new TripError(403, 'FORBIDDEN', 'Only the member a preference belongs to can change it.')
      const text = edit.text.trim()
      if (!text) throw new TripError(422, 'INVALID_INPUT', 'Describe the preference.')
      if (found) {
        if (found.text === text && found.confirmed === edit.confirmed) return
        found.text = text
        found.confirmed = edit.confirmed
      } else {
        view.memory.preferences.push({ id: edit.preferenceId, memberId, text, confirmed: edit.confirmed, sourceIds: [] })
      }
      planning = true
      break
    }
    case 'edit_note': {
      const summary = view.memory.summaries.find(item => item.id === edit.summaryId)
      const note = summary?.notes.find(item => item.id === edit.noteId)
      if (!note) throw new TripError(404, 'NOT_FOUND', 'Summary note not found.')
      const text = edit.text.trim()
      if (!text) throw new TripError(422, 'INVALID_INPUT', 'A note cannot be empty.')
      if (note.text === text) return
      note.text = text
      planning = true
      break
    }
  }
  if (planning) view.memory.revision += 1
}
