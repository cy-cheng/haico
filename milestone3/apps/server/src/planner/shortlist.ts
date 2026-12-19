import { randomUUID } from 'node:crypto'
import type { Candidate, Place, Source, TripView } from '@waymark/contracts'
import { similarNames } from '../links/maps.js'
import { settleImports } from '../memory/edit.js'
import { findByPlace } from '../memory/same.js'
import { tagFromPlace } from '../places/categories.js'
import type { MemberLanguage } from './language.js'

// The planner can change the group's shortlist when a member asks it to ("把伏見稻荷從清單刪掉", "add 奈良町 to our list"). The user study:
// a place the group had dropped and city names such as "Nara" stayed on the list, and the planner could only say to skip them by hand.

export type Addition = { name: string; place: Place | null }

/** Looks up each name on Google Maps (the first result with a similar name). A name with no match is added by name and waits for a match. */
export async function findAdditions(names: readonly string[], search: ((query: string) => Promise<Place[]>) | undefined, signal?: AbortSignal): Promise<Addition[]> {
  const found: Addition[] = []
  for (const name of names.slice(0, 5)) {
    signal?.throwIfAborted()
    let place: Place | null = null
    if (search) {
      try {
        place = (await search(name)).slice(0, 5).find(result => similarNames(result.name, name)) ?? null
      } catch {
        place = null
      }
    }
    found.push({ name, place })
  }
  return found
}

/**
 * Takes the named candidates off the shortlist and puts the additions on it, in `view` (the caller saves it). A place already on the list
 * is not added twice; one the members had skipped comes back. Returns the line that tells the members what changed, or null when nothing did.
 */
export function editShortlist(view: TripView, memberId: string, remove: readonly string[], add: readonly Addition[], language: MemberLanguage): string | null {
  const removed: string[] = []
  const added: string[] = []
  for (const id of remove) {
    const candidate = view.memory.candidates.find(item => item.id === id)
    if (!candidate || candidate.state === 'excluded') continue
    candidate.state = 'excluded'
    removed.push(candidate.label)
  }
  if (removed.length) settleImports(view)
  let source: Source | null = null
  const sourceId = () => {
    source ??= { id: randomUUID(), origin: 'app', authorId: memberId, at: new Date().toISOString(), url: null,
      text: 'Asked Waymark to add to the shortlist: ' + add.map(item => item.name).join(', ') }
    return source.id
  }
  for (const { name, place } of add) {
    const same = place ? findByPlace(view.memory.candidates, place) : view.memory.candidates.find(item => !item.place && item.label === name)
    if (same) {
      if (same.state !== 'excluded') continue
      same.state = same.place ? 'resolved' : 'unresolved'
      added.push(same.label)
      continue
    }
    const created: Candidate = {
      id: randomUUID(), label: place?.name ?? name, state: place ? 'resolved' : 'unresolved', place, choices: [], sourceIds: [sourceId()], votes: [],
    }
    tagFromPlace(created, place)
    view.memory.candidates.push(created)
    added.push(created.label)
  }
  if (source) view.memory.sources.push(source)
  if (!removed.length && !added.length) return null
  view.memory.revision += 1
  const chinese = language.code === 'zh-Hant' || language.code === 'zh-Hans'
  const list = (names: string[]) => names.join(chinese || language.code === 'ja' ? '、' : ', ')
  if (chinese) return [removed.length ? `已從清單拿掉：${list(removed)}。` : '', added.length ? `已加入清單：${list(added)}。` : ''].join('')
  if (language.code === 'ja') return [removed.length ? `リストから外しました：${list(removed)}。` : '', added.length ? `リストに追加しました：${list(added)}。` : ''].join('')
  return [removed.length ? `Took ${list(removed)} off the shortlist.` : '', added.length ? `Added ${list(added)} to the shortlist.` : ''].filter(Boolean).join(' ')
}
