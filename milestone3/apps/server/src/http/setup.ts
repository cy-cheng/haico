import type { DatabaseSync } from 'node:sqlite'
import { authMigration } from '../auth/store.js'
import { migrate } from '../db/index.js'
import { jobsMigration } from '../jobs/queue.js'
import { setupReview } from '../review/service.js'
import { tripMigration } from '../trip/lifecycle.js'

// Creates every table the server uses. Safe to run on each start: migrations apply once and are checksummed.
export function setupServer(db: DatabaseSync): void {
  setupReview(db)
  migrate(db, [authMigration, tripMigration, jobsMigration])
}
