import type { DatabaseSync } from 'node:sqlite'
import type { DraftResult, Proposal } from '@waymark/contracts'
import changes from '../../../../fixtures/day3-patch.json' with { type: 'json' }
import { demoShiftDays, isDemoTrip, readTrip, saveTrip, transaction, type DemoOptions } from '../db/index.js'
import { shiftDates } from '../trip/shift.js'
import { manualPreview } from './manual.js'
import { setupReview, storeProposal } from './service.js'

export function seedReviewDemo(db: DatabaseSync, options: DemoOptions = {}): void {
  setupReview(db)
  transaction(db, () => {
    if (!isDemoTrip(db)) return
    const view = readTrip(db, 'taipei')
    if (!view?.accepted || view.accepted.version !== 1 || view.memory.revision !== 4) return
    const prior = db.prepare('SELECT 1 FROM review_proposals WHERE trip_id = ? AND id = ?').get('taipei', 'p7')
    if (prior) return
    const patch = shiftDates(changes as Extract<DraftResult, { kind: 'patch' }>, demoShiftDays(options), view.trip.timezone)
    const proposal: Proposal = {
      id: 'p7', base: { planVersion: 1, memoryRevision: 4 }, status: 'pending',
      ...manualPreview(view, view.accepted.itinerary, patch.changes), warnings: [], sourceIds: patch.sourceIds
    }
    view.memory.sources.push({ id: 'm3', origin: 'discord', authorId: 'mia',
      text: 'Start Day 3 at 11:00 and skip Chiang Kai-shek Memorial Hall.', url: null, at: '2026-11-19T21:02:00+08:00' })
    view.pending.push(proposal)
    storeProposal(db, view.trip.id, proposal)
    saveTrip(db, view)
  })
}
