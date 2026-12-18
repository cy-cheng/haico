import type { DatabaseSync } from 'node:sqlite'
import { chatMigration } from '../chat/index.js'
import { authMigration, authWebReturnMigration } from '../auth/store.js'
import { migrate } from '../db/index.js'
import { jobsMigration } from '../jobs/queue.js'
import { linkPreviewMigration } from '../links/schema.js'
import { memoryAliasMigration, memoryMigration } from '../memory/schema.js'
import { setupReview } from '../review/service.js'
import { routesMigration } from '../routes/store.js'
import { routeEstimatesMigration } from '../routes/web-estimate.js'
import { inviteMigration } from '../trip/invite.js'
import { tripMigration } from '../trip/lifecycle.js'
import { usageMigration } from '../usage/index.js'

// Creates every table the server uses. Safe to run on each start: migrations apply once and are checksummed.
export function setupServer(db: DatabaseSync): void {
  setupReview(db)
  migrate(db, [authMigration, authWebReturnMigration, tripMigration, jobsMigration, routesMigration, memoryMigration, memoryAliasMigration, linkPreviewMigration, usageMigration, inviteMigration, chatMigration, routeEstimatesMigration])
}
