import type { ReadScope, TripView } from '@waymark/contracts'

// What Manage says about Discord collection. Pure so the wording is tested.

export type CollectionSummary = {
  status: 'Collecting' | 'Paused' | 'Not collecting'
  /** What is going on, in a sentence. */
  line: string
}

/** What a scope means, as in the Discord scope card. */
export function scopeText(scope: ReadScope | null): string {
  if (!scope) return 'new messages only'
  if (scope.mode === 'history') return 'earlier messages included'
  if (scope.mode === 'from_message') return 'from a chosen message on'
  return 'new messages only'
}

export function collectionSummary(view: Pick<TripView, 'collection' | 'scope'>): CollectionSummary {
  switch (view.collection) {
    case 'active': return { status: 'Collecting', line: `Reading this channel: ${scopeText(view.scope)}.` }
    case 'paused': return { status: 'Paused', line: `Paused. Nothing new is read until you resume (last scope: ${scopeText(view.scope)}).` }
    default: return { status: 'Not collecting', line: 'Waymark is not reading this channel yet. Places shared in Discord will not appear until you start.' }
  }
}

/** The choices when starting or resuming, in the order Discord offers them. */
export const scopeChoices: readonly { scope: ReadScope; title: string; detail: string }[] = [
  { scope: { mode: 'from_now' }, title: 'From now on', detail: 'Only new messages and links.' },
  { scope: { mode: 'history' }, title: 'Include earlier messages', detail: 'Also read what was already posted in the channel.' },
]

/** One line on what Waymark reads and where it goes. */
export const readsNotice = 'Waymark reads the messages and links in this channel, and sends them to an AI provider to find places and plans. It reads no other channel.'
